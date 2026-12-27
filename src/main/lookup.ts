import * as fs from 'node:fs/promises'
import { makeKey } from '../shared/bibtex.ts'
import { isSameTitle, isSubtitle, titleWords } from '../shared/title.ts'
import type { LookupKeys, LookupSettings, LookupStatus, Reference, Work } from '../shared/types.ts'
import { bibtexOf, escapeLatex, plainText, request, requestArxiv } from './bibliography.ts'
import { dataFile } from './data.ts'
import { readKeys, saveKeys } from './keys.ts'
import { addEntry, writeSafely } from './project.ts'

const MOST_ABSTRACT_LETTERS = 4000

/** Semantic Scholar turns most requests without a key away. */
const DEFAULTS: LookupSettings = { openAlex: true, arxiv: true, semanticScholar: false }

export function isLookupSettings(value: unknown): value is LookupSettings {
  const settings = value as LookupSettings | null
  return typeof settings === 'object' && !!settings && Object.keys(DEFAULTS).every((name) => typeof settings[name as keyof LookupSettings] === 'boolean')
}

async function readSettings(): Promise<LookupSettings> {
  try {
    const saved = JSON.parse(await fs.readFile(dataFile('lookup.json'), 'utf8'))
    if (isLookupSettings(saved)) return saved
  } catch {}
  return DEFAULTS
}

export async function lookupStatus(): Promise<LookupStatus> {
  const { openAlex = '', semanticScholar = '' } = await readKeys()
  return { settings: await readSettings(), keyEnds: { openAlex: openAlex.slice(-4), semanticScholar: semanticScholar.slice(-4) } }
}

const openAlexKey = (key?: string): Record<string, string> => (key ? { Authorization: `Bearer ${key}` } : {})
const semanticScholarKey = (key?: string): Record<string, string> => (key ? { 'x-api-key': key } : {})

/** These two cost nothing. */
const TESTS = {
  openAlex: { name: 'OpenAlex', url: 'https://api.openalex.org/works/W2626778328?select=id', headers: openAlexKey },
  semanticScholar: {
    name: 'Semantic Scholar',
    url: 'https://api.semanticscholar.org/graph/v1/paper/arXiv:1706.03762?fields=title',
    headers: semanticScholarKey
  }
}

/** An empty key removes the one that was added. */
export async function saveLookup({ openAlex, arxiv, semanticScholar }: LookupSettings, keys: LookupKeys): Promise<LookupStatus> {
  const changes: LookupKeys = {}
  for (const id of ['openAlex', 'semanticScholar'] as const) {
    const key = keys[id]?.trim()
    if (key === undefined) continue
    const { name, url, headers } = TESTS[id]
    if (key) {
      const refused = new Error(`${name} did not accept this key. Copy it again, or leave it empty.`)
      if (!/^[\x21-\x7e]{8,300}$/.test(key)) throw refused
      const response = await fetch(url, { headers: headers(key), signal: AbortSignal.timeout(15_000) }).catch(() => {
        throw new Error(`${name} could not be reached to check the key. Try again later.`)
      })
      if (response.status === 401 || response.status === 403) throw refused
    }
    changes[id] = key
  }
  if (Object.keys(changes).length > 0) await saveKeys(changes)
  await writeSafely(dataFile('lookup.json'), JSON.stringify({ openAlex, arxiv, semanticScholar }))
  return lookupStatus()
}

type Hit = Work & { citedBy: number }

/** OpenAlex keeps abstracts as a list of words with their places. */
function abstractOf(index: Record<string, number[]> | null): string {
  const words: string[] = []
  for (const [word, places] of Object.entries(index ?? {})) for (const place of places) words[place] = word
  return words.filter(Boolean).join(' ')
}

interface OpenAlexWork {
  id: string
  doi: string | null
  title: string | null
  publication_year: number | null
  cited_by_count: number
  abstract_inverted_index: Record<string, number[]> | null
  authorships: { author: { display_name: string } }[]
}

async function searchOpenAlex(title: string, fetchFn: typeof fetch, key?: string): Promise<Hit[] | null> {
  const query = new URLSearchParams({
    'search.title': title,
    'per-page': '10',
    select: 'id,doi,title,publication_year,cited_by_count,abstract_inverted_index,authorships'
  })
  const body = await request(`https://api.openalex.org/works?${query}`, fetchFn, openAlexKey(key))
  return body && JSON.parse(body).results.map((work: OpenAlexWork) => {
    const doi = work.doi?.replace(/^https?:\/\/doi\.org\//, '') ?? ''
    const arxivId = /^10\.48550\/arxiv\.(.+)$/i.exec(doi)?.[1] ?? ''
    return {
      title: work.title ?? '',
      authors: work.authorships.map(({ author }) => author.display_name),
      year: String(work.publication_year ?? ''),
      abstract: abstractOf(work.abstract_inverted_index),
      doi: arxivId ? '' : doi,
      arxivId,
      url: work.id,
      source: 'OpenAlex' as const,
      citedBy: work.cited_by_count
    }
  })
}

async function searchArxiv(title: string, fetchFn: typeof fetch): Promise<Hit[] | null> {
  const query = `search_query=${encodeURIComponent(`ti:"${titleWords(title).join(' ')}"`)}&max_results=5`
  const found = await requestArxiv(query, fetchFn)
  return found && found.map(({ title, authors, year, doi, abstract = '', arxivId = '' }) => (
    { title, authors, year, abstract, doi, arxivId, url: '', source: 'arXiv' as const, citedBy: 0 }
  ))
}

interface SemanticScholarWork {
  title: string
  year: number | null
  abstract: string | null
  url: string
  authors: { name: string }[]
  externalIds: { DOI?: string; ArXiv?: string } | null
}

async function searchSemanticScholar(title: string, fetchFn: typeof fetch, key?: string): Promise<Hit[] | null> {
  const query = new URLSearchParams({ query: title, limit: '5', fields: 'title,authors,year,abstract,externalIds,url,citationCount' })
  const body = await request(`https://api.semanticscholar.org/graph/v1/paper/search?${query}`, fetchFn, semanticScholarKey(key))
  return body && (JSON.parse(body).data ?? []).map((work: SemanticScholarWork & { citationCount?: number }) => ({
    title: work.title,
    authors: work.authors.map(({ name }) => name),
    year: String(work.year ?? ''),
    abstract: work.abstract ?? '',
    doi: work.externalIds?.DOI ?? '',
    arxivId: work.externalIds?.ArXiv ?? '',
    url: work.url,
    source: 'Semantic Scholar' as const,
    citedBy: work.citationCount ?? 0
  }))
}

/** Several works can have one title. The one that others cite is meant, and a copy without an address is of little use. */
function pick(hits: Hit[], title: string): Work | undefined {
  const exact = hits.filter((hit) => isSameTitle(hit.title, title))
  const [best] = (exact.length > 0 ? exact : hits.filter((hit) => isSubtitle(hit.title, title)))
    .sort((a, b) => Number(!!(b.doi || b.arxivId)) - Number(!!(a.doi || a.arxivId)) || b.citedBy - a.citedBy)
  if (!best) return undefined
  const { citedBy: _, ...work } = best
  return {
    ...work,
    title: plainText(work.title),
    abstract: plainText(work.abstract).slice(0, MOST_ABSTRACT_LETTERS),
    url: work.doi ? `https://doi.org/${encodeURI(work.doi)}` : work.arxivId ? `https://arxiv.org/abs/${work.arxivId}` : work.url
  }
}

/**
 * Finds a work by its full title, in the databases that the user has turned on. Null when none of them has it.
 * Fails when it was not found and one of them did not answer.
 */
export async function findWork(title: string, fetchFn: typeof fetch = fetch): Promise<Work | null> {
  const settings = await readSettings()
  const keys = await readKeys()
  const searches = [
    settings.openAlex && (() => searchOpenAlex(title, fetchFn, keys.openAlex)),
    settings.arxiv && (() => searchArxiv(title, fetchFn)),
    settings.semanticScholar && (() => searchSemanticScholar(title, fetchFn, keys.semanticScholar))
  ].filter((search) => search !== false)
  if (searches.length === 0) throw new Error('Looking up papers is turned off.')
  let failed = false
  for (const search of searches) {
    const hits = await search().catch(() => null)
    const work = hits && pick(hits, title)
    if (work) return work
    failed ||= hits === null
  }
  if (failed) throw new Error('The online paper databases could not be reached.')
  return null
}

export function isWork(value: unknown): value is Work {
  const work = value as Work | null
  return (
    typeof work === 'object' &&
    !!work?.title &&
    [work.title, work.year, work.abstract, work.doi, work.arxivId, work.url, work.source].every((field) => typeof field === 'string') &&
    Array.isArray(work.authors) &&
    work.authors.every((author) => typeof author === 'string')
  )
}

/** With only what the search said, for when no database gives an entry. */
function plainEntry({ title, authors, year, doi, arxivId, url }: Work): string {
  const fields = {
    title: escapeLatex(title),
    author: authors.map(escapeLatex).join(' and '),
    year,
    ...(doi ? { doi } : arxivId ? { eprint: arxivId, archivePrefix: 'arXiv' } : { url })
  }
  const lines = Object.entries(fields).filter(([, value]) => value).map(([name, value]) => `  ${name} = {${value.replace(/[{}]/g, '')}}`)
  return `@misc{${makeKey(authors, year, title, [])},\n${lines.join(',\n')}\n}`
}

/** Adds the work to references.bib and returns its key. */
export async function addWork(dir: string, work: Work, fetchFn: typeof fetch = fetch): Promise<Reference> {
  return addEntry(dir, work, (await bibtexOf(work, fetchFn)) ?? plainEntry(work))
}
