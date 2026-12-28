import { createHash } from 'node:crypto'
import * as fs from 'node:fs/promises'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import MiniSearch from 'minisearch'
import type { Passage } from '../shared/types.ts'
import { dataFile } from './data.ts'
import { libraryFile, loadPassages, openProject, passagesFile, vectorsDir, writeSafely } from './project.ts'

const STOP_WORDS = new Set(
  `a about above after again all also although am an and any are as at be because been before being below between both but by
  can could did do does doing down during each et al e g i eg ie few for from further had has have having he her here hers him his how
  however if in into is it its itself just may me might more most must my no nor not of off on once only or other our ours out
  over own s same she should so some such t than that the their theirs them then there therefore these they this those through
  thus to too under until up us very was we were what when where whether which while who whom why will with would you your`.split(/\s+/)
)

/** Finds passages that share words with the query. */
export async function createSearch(passages: Passage[]) {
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
  // In small steps, so that the desktop app can pass on keys and clicks meanwhile.
  await index.addAllAsync(passages, { chunkSize: 50 })
  return {
    search: (query: string, limit = 12): { passage: Passage; score: number }[] =>
      index.search(query).slice(0, limit).map(({ id, score }) => ({ passage: byId.get(id)!, score }))
  }
}

// ---- Search by meaning ----

const MODEL = 'Xenova/bge-small-en-v1.5'
const SIZE = 384
/** The texts of a batch are padded to the longest one, so small batches of a similar length are twice as fast as large mixed ones. */
const BATCH = 4
/** The model was trained to expect this before a query, but not before a passage. */
const QUERY_PREFIX = 'Represent this sentence for searching relevant passages: '

export type Embed = (texts: string[]) => Promise<Float32Array>

/**
 * Runs the model in its own thread. It stops its thread for up to a second at a time, and in the
 * desktop app the main thread also passes on every key and click.
 */
const WORKER = `
const { parentPort, workerData } = require('node:worker_threads')
let model
parentPort.on('message', async ({ id, texts }) => {
  try {
    model ??= import(workerData.library).then(({ pipeline }) => pipeline('feature-extraction', workerData.model, workerData.options))
    // A failed download can then be tried again.
    model.catch(() => (model = undefined))
    const { data } = await (await model)(texts, { pooling: 'cls', normalize: true })
    parentPort.postMessage({ id, data })
  } catch (error) {
    parentPort.postMessage({ id, error: error instanceof Error ? error.message : String(error) })
  }
})`

let worker: Worker | undefined
const waiting = new Map<number, PromiseWithResolvers<Float32Array>>()
let lastId = 0

function startWorker(): Worker {
  const started = new Worker(WORKER, {
    eval: true,
    workerData: {
      library: import.meta.resolve('@huggingface/transformers'),
      model: MODEL,
      options: { dtype: 'q8', device: 'cpu', cache_dir: process.env.RA_MODEL_DIR ?? dataFile('models') }
    }
  })
  started.on('message', ({ id, data, error }: { id: number; data?: Float32Array; error?: string }) => {
    if (data) waiting.get(id)?.resolve(data)
    else waiting.get(id)?.reject(new Error(error))
    waiting.delete(id)
  })
  started.on('error', (error) => {
    worker = undefined
    for (const { reject } of waiting.values()) reject(error)
    waiting.clear()
  })
  started.unref()
  return started
}

/** One vector of length 1 per text, all in one array. */
const embedLocally: Embed = (texts) => {
  worker ??= startWorker()
  const answer = Promise.withResolvers<Float32Array>()
  waiting.set(++lastId, answer)
  worker.postMessage({ id: lastId, texts })
  return answer.promise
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

/** The ids of the papers that are not prepared for search by meaning yet. */
export async function papersToIndex(dir: string): Promise<string[]> {
  const ids: string[] = []
  for (const [paperId, passages] of await passagesByPaper(dir)) {
    if (!(await fs.stat(vectorFile(dir, paperId, passages)).catch(() => null))) ids.push(paperId)
  }
  return ids
}

export function indexPaper(dir: string, paperId: string, embed: Embed = embedLocally): Promise<void> {
  const run = indexing.then(async () => {
    const passages = (await passagesByPaper(dir)).get(paperId)
    // It may have been deleted, or prepared, while it was waiting.
    if (!passages) return
    const file = vectorFile(dir, paperId, passages)
    if (await fs.stat(file).catch(() => null)) return
    const vectors = new Float32Array(passages.length * SIZE)
    const order = [...passages.keys()].sort((a, b) => passages[a].text.length - passages[b].text.length)
    for (let i = 0; i < order.length; i += BATCH) {
      const batch = order.slice(i, i + BATCH)
      const found = await embed(batch.map((at) => passages[at].text))
      batch.forEach((at, n) => vectors.set(found.subarray(n * SIZE, (n + 1) * SIZE), at * SIZE))
    }
    await writeSafely(file, new Uint8Array(vectors.buffer))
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
    const byWords = await (citeKeys.length ? createSearch(all) : (everything ??= createSearch(all)))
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

type Finder = ReturnType<typeof createFinder>
let kept: { version: string; finder: Finder } | undefined

/** The finder of the last project, until its papers change. With 100 papers, making one takes about a second. */
export async function finderOf(dir: string, embed?: Embed): Finder {
  const files = [libraryFile(dir), passagesFile(dir), vectorsDir(dir)]
  const times = await Promise.all(files.map((file) => fs.stat(file).then(({ mtimeMs }) => mtimeMs, () => 0)))
  const version = [dir, ...times].join('|')
  if (kept?.version !== version) {
    const finder = createFinder(dir, embed)
    kept = { version, finder }
    finder.catch(() => (kept = undefined))
  }
  return kept.finder
}
