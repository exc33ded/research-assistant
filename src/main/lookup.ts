import * as fs from 'node:fs/promises'
import { makeKey } from '../shared/bibtex.ts'
import { compactTitle, isSameTitle, isSubtitle, titleWords } from '../shared/title.ts'
import type { FoundWork, LookupKeys, LookupSettings, LookupStatus, Reference, Work } from '../shared/types.ts'
import { bibtexOf, createQueue, doiPath, escapeLatex, plainText, request, requestArxiv, requestCrossref } from './bibliography.ts'
import { dataFile } from './data.ts'
import { readKeys, saveKeys } from './keys.ts'
import { addEntry, writeSafely } from './project.ts'

const MOST_ABSTRACT_LETTERS = 4000

/** Semantic Scholar and CORE turn many requests without a key away, and PubMed is for one field. */
const DEFAULTS: LookupSettings = { openAlex: true, arxiv: true, crossref: true, pubmed: false, semanticScholar: false, core: false }
const DATABASES = Object.keys(DEFAULTS) as (keyof LookupSettings)[]

export function isLookupSettings(value: unknown): value is LookupSettings {
  const settings = value as LookupSettings | null
  return typeof settings === 'object' && !!settings && DATABASES.every((name) => typeof settings[name] === 'boolean')
}

async function readSettings(): Promise<LookupSettings> {
  try {
    // Those that did not exist yet when it was saved stay off: nobody has agreed to them.
    const saved = { crossref: false, pubmed: false, core: false, ...JSON.parse(await fs.readFile(dataFile('lookup.json'), 'utf8')) }
    if (isLookupSettings(saved)) return saved
  } catch {}
  return DEFAULTS
}

export async function lookupStatus(): Promise<LookupStatus> {
  const keys = await readKeys()
  const end = (id: keyof LookupKeys) => keys[id]?.slice(-4) ?? ''
  return { settings: await readSettings(), keyEnds: { openAlex: end('openAlex'), pubmed: end('pubmed'), semanticScholar: end('semanticScholar'), core: end('core') } }
}

const bearer = (key?: string): Record<string, string> => (key ? { Authorization: `Bearer ${key}` } : {})
const semanticScholarKey = (key?: string): Record<string, string> => (key ? { 'x-api-key': key } : {})

const PUBMED = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils'
/** PubMed takes its key only in the address. */
const pubmedKey = (key?: string) => (key ? `&api_key=${encodeURIComponent(key)}` : '')

/** These cost nothing, or one search. */
const TESTS: Record<keyof LookupKeys, { name: string; url(key: string): string; headers(key: string): Record<string, string> }> = {
  openAlex: { name: 'OpenAlex', url: () => 'https://api.openalex.org/works/W2626778328?select=id', headers: bearer },
  pubmed: { name: 'PubMed', url: (key) => `${PUBMED}/esearch.fcgi?db=pubmed&retmax=0&term=paper${pubmedKey(key)}`, headers: () => ({}) },
  semanticScholar: {
    name: 'Semantic Scholar',
    url: () => 'https://api.semanticscholar.org/graph/v1/paper/arXiv:1706.03762?fields=title',
    headers: semanticScholarKey
  },
  core: { name: 'CORE', url: () => 'https://api.core.ac.uk/v3/search/works/?q=paper&limit=1', headers: bearer }
}
const WITH_KEY = Object.keys(TESTS) as (keyof LookupKeys)[]

/** Only what is a key of a known database. */
export function readLookupKeys(value: unknown): LookupKeys {
  const keys = (value ?? {}) as Record<string, unknown>
  return Object.fromEntries(WITH_KEY.filter((id) => keys[id] !== undefined).map((id) => {
    if (typeof keys[id] !== 'string') throw new TypeError('This key is not valid.')
    return [id, keys[id]]
  }))
}

/** An empty key removes the one that was added. */
export async function saveLookup(settings: LookupSettings, keys: LookupKeys): Promise<LookupStatus> {
  const changes: LookupKeys = {}
  for (const id of WITH_KEY) {
    const key = keys[id]?.trim()
    if (key === undefined) continue
    const { name, url, headers } = TESTS[id]
    if (key) {
      const refused = new Error(`${name} did not accept this key. Copy it again, or leave it empty.`)
      if (!/^[\x21-\x7e]{8,300}$/.test(key)) throw refused
      const response = await fetch(url(key), { headers: headers(key), signal: AbortSignal.timeout(15_000) }).catch(() => {
        throw new Error(`${name} could not be reached to check the key. Try again later.`)
      })
      // PubMed says 400.
      if ([400, 401, 403].includes(response.status)) throw refused
    }
    changes[id] = key
  }
  if (Object.keys(changes).length > 0) await saveKeys(changes)
  await writeSafely(dataFile('lookup.json'), JSON.stringify(Object.fromEntries(DATABASES.map((id) => [id, settings[id]]))))
  return lookupStatus()
}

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

async function searchOpenAlex(what: Record<string, string>, fetchFn: typeof fetch, key?: string): Promise<FoundWork[] | null> {
  const query = new URLSearchParams({
    'per-page': '10',
    ...what,
    select: 'id,doi,title,publication_year,cited_by_count,abstract_inverted_index,authorships'
  })
  const body = await request(`https://api.openalex.org/works?${query}`, fetchFn, bearer(key))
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

async function searchArxiv(query: string, fetchFn: typeof fetch): Promise<FoundWork[] | null> {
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

async function searchSemanticScholar(title: string, fetchFn: typeof fetch, key?: string): Promise<FoundWork[] | null> {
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

/** Asking only for these makes its slow search about twice as fast. */
const CROSSREF_FIELDS = 'DOI,type,title,subtitle,author,issued,abstract,is-referenced-by-count'

async function searchCrossref(what: { doi: string } | { words: string; most: number }, fetchFn: typeof fetch): Promise<FoundWork[] | null> {
  let isUnknown = false
  const path = 'doi' in what ? `/${doiPath(what.doi)}` : `?query.bibliographic=${encodeURIComponent(what.words)}&rows=${what.most}&select=${CROSSREF_FIELDS}`
  const found = await requestCrossref(path, async (...request) => {
    const response = await fetchFn(...request)
    isUnknown = response.status === 404
    return response
  })
  if (isUnknown) return []
  return found && found.map(({ title, subtitle, authors, year, doi, abstract = '', citedBy = 0 }) => (
    { title: subtitle ? `${title}: ${subtitle}` : title, authors, year, abstract, doi, arxivId: '', url: '', source: 'Crossref' as const, citedBy }
  ))
}

/** It allows three requests a second without a key. */
const pubmedQueue = createQueue()

async function searchPubmed(term: string, fetchFn: typeof fetch, key?: string): Promise<FoundWork[] | null> {
  const ask = (path: string) => pubmedQueue(350, () => request(`${PUBMED}/${path}${pubmedKey(key)}`, fetchFn))
  const list = await ask(`esearch.fcgi?db=pubmed&retmode=json&retmax=${MOST_FOUND}&sort=relevance&term=${encodeURIComponent(term)}`)
  const ids: string[] | undefined = list && JSON.parse(list).esearchresult?.idlist
  if (!ids) return null
  if (ids.length === 0) return []
  const xml = await ask(`efetch.fcgi?db=pubmed&retmode=xml&id=${ids.join(',')}`)
  return xml === null ? null : readPubmed(xml)
}

function readPubmed(xml: string): FoundWork[] {
  return [...xml.matchAll(/<PubmedArticle>([^]*?)<\/PubmedArticle>/g)].map(([, whole]) => {
    // The works that it cites have authors and DOIs too.
    const article = whole.replace(/<ReferenceList>[^]*<\/ReferenceList>/, '')
    const read = (pattern: RegExp, text = article) => pattern.exec(text)?.[1] ?? ''
    const people = read(/<AuthorList[^>]*>([^]*?)<\/AuthorList>/).matchAll(/<Author [^>]*>([^]*?)<\/Author>/g)
    return {
      title: read(/<ArticleTitle[^>]*>([^]*?)<\/ArticleTitle>/).replace(/\.\s*$/, ''),
      authors: [...people].map(([, person]) => plainText(
        read(/<CollectiveName>([^]*?)<\/CollectiveName>/, person) || `${read(/<ForeName>([^]*?)<\/ForeName>/, person)} ${read(/<LastName>([^]*?)<\/LastName>/, person)}`)),
      year: read(/<PubDate>[^]*?((?:19|20)\d\d)[^]*?<\/PubDate>/),
      abstract: [...article.matchAll(/<AbstractText[^>]*>([^]*?)<\/AbstractText>/g)].map(([, part]) => part).join(' '),
      doi: plainText(read(/<ArticleId IdType="doi">([^<]*)</)),
      arxivId: '',
      url: `https://pubmed.ncbi.nlm.nih.gov/${read(/<PMID[^>]*>(\d+)</)}/`,
      source: 'PubMed' as const,
      citedBy: 0
    }
  })
}

interface CoreWork {
  id: number
  title: string | null
  authors: { name: string }[] | null
  yearPublished: number | null
  abstract: string | null
  doi: string | null
  arxivId: string | null
  citationCount: number | null
}

async function searchCore(query: string, fetchFn: typeof fetch, key?: string): Promise<FoundWork[] | null> {
  const body = await request(`https://api.core.ac.uk/v3/search/works/?q=${encodeURIComponent(query)}&limit=${MOST_FOUND}`, fetchFn, bearer(key))
  return body && (JSON.parse(body).results ?? []).map((work: CoreWork) => ({
    title: work.title ?? '',
    // It writes "Vaswani, Ashish".
    authors: (work.authors ?? []).map(({ name }) => name.replace(/^([^,]+), *([^,]+)$/, '$2 $1')),
    year: String(work.yearPublished ?? ''),
    abstract: work.abstract ?? '',
    doi: work.doi?.replace(/^https?:\/\/doi\.org\//, '') ?? '',
    arxivId: work.arxivId ?? '',
    url: `https://core.ac.uk/works/${work.id}`,
    source: 'CORE' as const,
    citedBy: work.citationCount ?? 0
  }))
}

/** Crossref always answers with something. Only what has every word of the search is meant. */
function hasAll(words: string[], { title, authors, year, abstract }: FoundWork): boolean {
  const own = new Set(titleWords([title, ...authors, year, abstract].join(' ')))
  return words.every((word) => own.has(word))
}

const arxivQuery = (what: string, most: number) => `search_query=${encodeURIComponent(what)}&max_results=${most}`

/** Several works can have one title. The one that others cite is meant, and a copy without an address is of little use. */
function pick(hits: FoundWork[], title: string): Work | undefined {
  const exact = hits.filter((hit) => isSameTitle(hit.title, title))
  const [best] = (exact.length > 0 ? exact : hits.filter((hit) => isSubtitle(hit.title, title)))
    .sort((a, b) => Number(!!(b.doi || b.arxivId)) - Number(!!(a.doi || a.arxivId)) || b.citedBy - a.citedBy)
  if (!best) return undefined
  const { citedBy: _, ...work } = clean(best)
  return work
}

function clean(work: FoundWork): FoundWork {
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
  const plain = titleWords(title).join(' ')
  const searches = [
    settings.openAlex && (() => searchOpenAlex({ 'search.title': title }, fetchFn, keys.openAlex)),
    settings.arxiv && (() => searchArxiv(arxivQuery(`ti:"${plain}"`, 5), fetchFn)),
    settings.crossref && (() => searchCrossref({ words: title, most: 5 }, fetchFn)),
    settings.pubmed && (() => searchPubmed(`${plain}[ti]`, fetchFn, keys.pubmed)),
    settings.semanticScholar && (() => searchSemanticScholar(title, fetchFn, keys.semanticScholar)),
    settings.core && (() => searchCore(`title:"${plain}"`, fetchFn, keys.core))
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

const MOST_FOUND = 10
/** With fewer than this, the next database is asked too. */
const ENOUGH = 5
const DOI = /\b10\.\d{4,9}\/[^\s"<>?#]+/
const ARXIV_ID = /(?:^|arxiv[.:/]\s*|\/(?:abs|pdf)\/)(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?\s*$/i

/**
 * Finds works by any words of their title, authors, year or topic, or by a DOI, an arXiv number or a link with one.
 * Fails when nothing was found and one of the databases did not answer.
 */
export async function searchWorks(query: string, fetchFn: typeof fetch = fetch): Promise<FoundWork[]> {
  const settings = await readSettings()
  const keys = await readKeys()
  const arxivId = ARXIV_ID.exec(query)?.[1]
  const doi = arxivId ? `10.48550/arxiv.${arxivId}` : DOI.exec(query)?.[0].replace(/[.,;)]+$/, '')
  const words = titleWords(query)
  const searches = [
    settings.openAlex && (() => searchOpenAlex(doi ? { filter: `doi:${doi}` } : { search: words.join(' '), 'per-page': '25' }, fetchFn, keys.openAlex)),
    settings.arxiv && (!!arxivId || !doi) && (() => searchArxiv(arxivId ? `id_list=${arxivId}` : arxivQuery(words.map((word) => `all:${word}`).join(' AND '), MOST_FOUND), fetchFn)),
    // It has no DOIs of arXiv.
    settings.crossref && !arxivId && (async () => {
      if (doi) return searchCrossref({ doi }, fetchFn)
      const hits = await searchCrossref({ words: words.join(' '), most: MOST_FOUND }, fetchFn)
      return hits && hits.filter((hit) => hasAll(words, hit))
    }),
    settings.pubmed && !arxivId && (() => searchPubmed(doi ? `${doi}[doi]` : words.join(' '), fetchFn, keys.pubmed)),
    settings.semanticScholar && !doi && (() => searchSemanticScholar(query, fetchFn, keys.semanticScholar)),
    settings.core && (() => searchCore(arxivId ? `arxivId:${arxivId}` : doi ? `doi:"${doi}"` : words.join(' AND '), fetchFn, keys.core))
  ].filter((search) => search !== false)
  if (!Object.values(settings).includes(true)) throw new Error('Looking up papers is turned off.')
  if (words.length === 0) return []
  const found = new Map<string, FoundWork & { score: number }>()
  let failed = false
  for (const search of searches) {
    const hits = await search().catch(() => null)
    failed ||= hits === null
    for (const [place, hit] of (hits ?? []).entries()) {
      const id = compactTitle(hit.title)
      // The databases put a much cited paper below others that only repeat its name more often.
      const score = Math.log10(hit.citedBy + 1) - place * 0.1
      if (id && score > (found.get(id)?.score ?? -Infinity)) found.set(id, { ...clean(hit), score })
    }
    if (found.size >= (doi ? 1 : ENOUGH)) break
  }
  if (failed && found.size === 0) throw new Error('The online paper databases could not be reached.')
  return [...found.values()].sort((a, b) => b.score - a.score).slice(0, MOST_FOUND).map(({ score: _, ...work }) => work)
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
  return addEntry(dir, work, (await bibtexOf(work, fetchFn)) ?? plainEntry(work), { from: 'web', name: work.source })
}
