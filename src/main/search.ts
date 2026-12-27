import { createHash } from 'node:crypto'
import * as fs from 'node:fs/promises'
import path from 'node:path'
import type { FeatureExtractionPipeline } from '@huggingface/transformers'
import MiniSearch from 'minisearch'
import type { Passage } from '../shared/types.ts'
import { dataFile } from './data.ts'
import { loadPassages, openProject, vectorsDir, writeSafely } from './project.ts'

const STOP_WORDS = new Set(
  `a about above after again all also although am an and any are as at be because been before being below between both but by
  can could did do does doing down during each et al e g i eg ie few for from further had has have having he her here hers him his how
  however if in into is it its itself just may me might more most must my no nor not of off on once only or other our ours out
  over own s same she should so some such t than that the their theirs them then there therefore these they this those through
  thus to too under until up us very was we were what when where whether which while who whom why will with would you your`.split(/\s+/)
)

/** Finds passages that share words with the query. */
export function createSearch(passages: Passage[]) {
  const byId = new Map(passages.map((passage) => [passage.id, passage]))
  const index = new MiniSearch<Passage>({
    fields: ['text'],
    processTerm: (term) => {
      const word = term.toLowerCase()
      return STOP_WORDS.has(word) ? null : word
    },
    // Lets "improves" find "improved" and "transformer" find "transformers", below exact matches.
    searchOptions: { prefix: (term) => term.length > 3, fuzzy: (term) => term.length > 5 && 0.2, maxFuzzy: 1 }
  })
  index.addAll(passages)
  return {
    search: (query: string, limit = 12): { passage: Passage; score: number }[] =>
      index.search(query).slice(0, limit).map(({ id, score }) => ({ passage: byId.get(id)!, score }))
  }
}

// ---- Search by meaning ----

const MODEL = 'Xenova/bge-small-en-v1.5'
const SIZE = 384
const BATCH = 16
/** The model was trained to expect this before a query, but not before a passage. */
const QUERY_PREFIX = 'Represent this sentence for searching relevant passages: '

export type Embed = (texts: string[]) => Promise<Float32Array>

let model: Promise<FeatureExtractionPipeline> | undefined

/** One vector of length 1 per text, all in one array. */
const embedLocally: Embed = async (texts) => {
  model ??= import('@huggingface/transformers').then(({ pipeline }) =>
    pipeline('feature-extraction', MODEL, {
      dtype: 'q8',
      device: 'cpu',
      cache_dir: process.env.RA_MODEL_DIR ?? dataFile('models')
    })
  )
  // A failed download can then be tried again.
  model.catch(() => (model = undefined))
  const output = await (await model)(texts, { pooling: 'cls', normalize: true })
  return output.data as Float32Array
}

/** Named after its content, so a paper whose text or model changes is indexed again. */
function vectorFile(dir: string, paperId: string, passages: Passage[]): string {
  const hash = createHash('sha256').update(MODEL)
  for (const { text } of passages) hash.update('\0').update(text)
  return path.join(vectorsDir(dir), `${paperId}-${hash.digest('hex').slice(0, 12)}.bin`)
}

async function passagesByPaper(dir: string): Promise<Map<string, Passage[]>> {
  return Map.groupBy(await loadPassages(dir), (passage) => passage.paperId)
}

let indexing: Promise<unknown> = Promise.resolve()

export function indexPapers(dir: string, embed: Embed = embedLocally): Promise<void> {
  const run = indexing.then(async () => {
    for (const [paperId, passages] of await passagesByPaper(dir)) {
      const file = vectorFile(dir, paperId, passages)
      if (await fs.stat(file).catch(() => null)) continue
      const vectors = new Float32Array(passages.length * SIZE)
      for (let i = 0; i < passages.length; i += BATCH) {
        vectors.set(await embed(passages.slice(i, i + BATCH).map(({ text }) => text)), i * SIZE)
      }
      await writeSafely(file, new Uint8Array(vectors.buffer))
    }
  })
  indexing = run.catch(() => {})
  return run
}

async function readVectors(file: string, count: number): Promise<Float32Array | null> {
  const bytes = await fs.readFile(file).catch(() => null)
  if (bytes?.length !== count * SIZE * 4) return null
  return new Float32Array(new Uint8Array(bytes).buffer)
}

/**
 * Searches the confirmed papers by words and by meaning, and merges the two rankings. Papers that are
 * not indexed yet are found by words only.
 * ponytail: compares every vector, about 90 ms for 1,000 papers. Use a vector database beyond that.
 */
export async function createFinder(dir: string, embed: Embed = embedLocally) {
  const papers = (await openProject(dir)).papers.filter((paper) => paper.status === 'confirmed')
  const byPaper = await passagesByPaper(dir)
  const library = await Promise.all(
    papers.map(async ({ id, citeKey }) => {
      const passages = byPaper.get(id) ?? []
      return { citeKey, passages, vectors: await readVectors(vectorFile(dir, id, passages), passages.length) }
    })
  )

  // Building it takes longer than searching, so it is kept for the next sentence.
  let everything: ReturnType<typeof createSearch> | undefined

  return async function find(query: string, citeKeys: string[], limit: number): Promise<Passage[]> {
    const searched = citeKeys.length ? library.filter(({ citeKey }) => citeKeys.includes(citeKey)) : library
    const all = searched.flatMap(({ passages }) => passages)
    const byWords = citeKeys.length ? createSearch(all) : (everything ??= createSearch(all))
    const rankings = [byWords.search(query, all.length).map(({ passage }) => passage)]

    const vector = searched.some(({ vectors, passages }) => vectors && passages.length)
      ? await embed([QUERY_PREFIX + query]).catch(() => null)
      : null
    if (vector) {
      const scored = searched.flatMap(({ passages, vectors }) =>
        vectors
          ? passages.map((passage, i) => {
              let score = 0
              for (let j = 0; j < SIZE; j++) score += vectors[i * SIZE + j] * vector[j]
              return { passage, score }
            })
          : []
      )
      rankings.push(scored.sort((a, b) => b.score - a.score).map(({ passage }) => passage))
    }

    // Reciprocal rank fusion, with its usual constant.
    const scores = new Map<Passage, number>()
    for (const ranking of rankings) {
      ranking.forEach((passage, rank) => scores.set(passage, (scores.get(passage) ?? 0) + 1 / (60 + rank)))
    }
    return [...scores].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([passage]) => passage)
  }
}
