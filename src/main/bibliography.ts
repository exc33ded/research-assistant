import { makeKey, parseBib, protectTitle } from '../shared/bibtex.ts'
import { compactTitle, decodeEntities, isSameTitle, titleSimilarity, titleWords } from '../shared/title.ts'
import type { BibCandidate, Work } from '../shared/types.ts'

const HEADERS = { 'User-Agent': 'research-assistant/0.1' }
const TIMEOUT_MS = 15_000
const ARXIV_INTERVAL_MS = 3_000
/** Crossref allows one request at a time, five a second for single works and one a second for searches. */
const CROSSREF_WORK_INTERVAL_MS = 200
const CROSSREF_SEARCH_INTERVAL_MS = 1_000
const MAX_IDENTIFIERS = 3
/** Below this a search hit has nothing to do with the paper and is not worth showing. */
const MIN_SUGGESTION_SIMILARITY = 0.6

interface Page {
  hasText: boolean
  metadataTitle: string
  /** Lines above the abstract, where the title and the authors are. */
  head: string[]
  /** Every run of neighbouring head lines that could be a title. */
  lineRuns: string[]
  words: Set<string>
}

interface Found {
  source: BibCandidate['source']
  title: string
  subtitle: string
  authors: string[]
  surnames: string[]
  year: string
  doi: string
  preprint: boolean
  /** Only arXiv entries carry one ready made. Crossref's is fetched by DOI when needed. */
  bibtex?: string
  arxivId?: string
  abstract?: string
  citedBy?: number
}

interface CrossrefWork {
  DOI: string
  type?: string
  title?: string[]
  subtitle?: string[]
  author?: { given?: string; family?: string; name?: string }[]
  issued?: { 'date-parts'?: (number | null)[][] }
  abstract?: string
  'is-referenced-by-count'?: number
}

/** Null when there is no good answer. */
export async function request(url: string, fetchFn: typeof fetch, headers: Record<string, string> = {}): Promise<string | null> {
  try {
    const response = await fetchFn(url, {
      headers: { ...HEADERS, ...headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    return response.ok ? await response.text() : null
  } catch {
    return null
  }
}

/** Runs one task at a time, with a pause after each. */
export function createQueue() {
  let last: Promise<unknown> = Promise.resolve()
  return <T>(pauseMs: number, task: () => Promise<T>): Promise<T> => {
    const result = last.then(task)
    // After a failure, the next task still has its turn.
    last = result.catch(() => {}).then(() => new Promise((resolve) => setTimeout(resolve, pauseMs)))
    return result
  }
}

const arxivQueue = createQueue()
const crossrefQueue = createQueue()

export async function requestArxiv(query: string, fetchFn: typeof fetch): Promise<Found[] | null> {
  const url = `https://export.arxiv.org/api/query?${query}`
  const xml = await arxivQueue(ARXIV_INTERVAL_MS, () => request(url, fetchFn))
  return xml === null ? null : readArxiv(xml)
}

export async function requestCrossref(path: string, fetchFn: typeof fetch): Promise<Found[] | null> {
  const pause = path.startsWith('?') ? CROSSREF_SEARCH_INTERVAL_MS : CROSSREF_WORK_INTERVAL_MS
  const body = await crossrefQueue(pause, () => request(`https://api.crossref.org/works${path}`, fetchFn))
  if (body === null) return null
  try {
    const { message } = JSON.parse(body)
    const works: CrossrefWork[] = message.items ?? [message]
    return works.filter((work) => work.title?.[0] && work.type !== 'component').map(readCrossref)
  } catch {
    return null
  }
}

export const doiPath = (doi: string) => doi.split('/').map(encodeURIComponent).join('/')

export const plainText = (markup: string) =>
  decodeEntities(markup).replace(/<\/?[a-z][^<>]*>/gi, '').replace(/\s+/g, ' ').trim()

function readCrossref(work: CrossrefWork): Found {
  const authors = work.author ?? []
  return {
    source: 'crossref',
    title: plainText(work.title![0]),
    subtitle: plainText(work.subtitle?.[0] ?? ''),
    authors: authors.map(({ given, family, name }) => name ?? [given, family].filter(Boolean).join(' ')),
    surnames: authors.map(({ family, name }) => family ?? name ?? ''),
    year: String(work.issued?.['date-parts']?.[0]?.[0] ?? ''),
    doi: work.DOI,
    preprint: work.type === 'posted-content',
    // Often starts with a heading that only says "Abstract".
    abstract: plainText((work.abstract ?? '').replace(/<jats:title>\s*abstract\s*<\/jats:title>/i, '').replace(/<\/jats:(?:p|title)>/g, ' ')),
    citedBy: work['is-referenced-by-count'] ?? 0,
  }
}

function readArxiv(xml: string): Found[] {
  return [...xml.matchAll(/<entry>([^]*?)<\/entry>/g)].flatMap(([, entry]) => {
    const read = (pattern: RegExp) => plainText(pattern.exec(entry)?.[1] ?? '')
    const id = read(/<id>[^<]*\/abs\/([^<]+?)(?:v\d+)?<\/id>/)
    if (!id) return []
    const title = read(/<title>([^]*?)<\/title>/)
    const authors = [...entry.matchAll(/<name>([^]*?)<\/name>/g)].map(([, name]) => plainText(name))
    const year = read(/<published>(\d{4})/)
    const fields = {
      title: escapeLatex(title),
      // Braces stop BibTeX from reading a group as a person's first and last name.
      author: authors
        .map(escapeLatex)
        .map((name) => (/\b(?:collaboration|consortium|team|group)\b/i.test(name) ? `{${name}}` : name))
        .join(' and '),
      year,
      eprint: id,
      archivePrefix: 'arXiv',
      primaryClass: read(/<arxiv:primary_category[^>]*term="([^"]+)"/),
    }
    const lines = Object.entries(fields).map(([name, value]) => `  ${name} = {${value}}`)
    return {
      source: 'arxiv' as const,
      title,
      subtitle: '',
      authors,
      surnames: authors.map((author) => author.split(' ').at(-1)!),
      year,
      doi: read(/<arxiv:doi[^>]*>([^<]+)</),
      preprint: true,
      arxivId: id,
      abstract: read(/<summary>([^]*?)<\/summary>/),
      bibtex: `@misc{${makeKey(authors, year, title, [])},\n${lines.join(',\n')}\n}`,
    }
  })
}

/** Escapes what breaks LaTeX outside formulas, leaving anything already escaped. */
export function escapeLatex(text: string): string {
  return text
    .split(/(\$[^$]*\$)/)
    .map((part, i) => (i % 2 ? part : part.replace(/(?<!\\)[&%#_]/g, '\\$&')))
    .join('')
}

/** Crossref's BibTeX contains HTML tags and entities, which LaTeX cannot compile. */
function cleanBibtex(raw: string): string {
  const latex = decodeEntities(raw)
    .replace(/<(?:i|em)>/gi, '\\textit{')
    .replace(/<b>/gi, '\\textbf{')
    .replace(/<sub>/gi, '\\textsubscript{')
    .replace(/<sup>/gi, '\\textsuperscript{')
    .replace(/<\/(?:i|em|b|sub|sup)>/gi, '}')
    .replace(/<\/?[a-z][^<>]*>/gi, '')
    .replace(/\s+/g, ' ')
  const fieldsStart = latex.indexOf(',')
  return (
    latex.slice(0, fieldsStart) +
    latex
      .slice(fieldsStart)
      .split(/(\b(?:url|doi)\s*=\s*\{[^{}]*\})/i)
      .map((part, i) => (i % 2 ? part : escapeLatex(part)))
      .join('')
  )
}

function readPage(text: string, metadataTitle: string): Page {
  const lines = text
    .replace(/arXiv:\s*\S+(?:\s*\[[^\]\n]*\])?(?:\s+\d{1,2}\s+[A-Z][a-z]{2}\s+\d{4})?/gi, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 40)
  const abstract = lines.findIndex((line) => /^(?:abstract|a b s t r a c t|summary)\s*(?:$|[^\w\s])/i.test(line))
  const head = abstract < 0 ? lines : lines.slice(0, abstract)
  const lineRuns = head.flatMap((_, start) =>
    [1, 2, 3, 4, 5]
      .filter((count) => start + count <= head.length)
      .map((count) => head.slice(start, start + count).join(' ')),
  )
  return {
    hasText: text.trim() !== '',
    metadataTitle: isUsableTitle(metadataTitle) ? metadataTitle.trim() : '',
    head,
    lineRuns,
    // Affiliation marks stick to names: "Vaswani1".
    words: new Set(head.flatMap(titleWords).map((word) => word.replace(/\d+$/, ''))),
  }
}

function isUsableTitle(title: string): boolean {
  return (
    titleWords(title).length > 1 &&
    !/^\s*(?:microsoft |untitled|pii\b|doi\b|arxiv:|full title|paper title|article title)/i.test(title) &&
    !/\.(?:docx?|pdf|tex|dvi|e?ps|indd|rtf|odt|qxd)\s*$/i.test(title)
  )
}

const titlesOf = ({ title, subtitle }: Found) => (subtitle ? [`${title}: ${subtitle}`, title] : [title])

function similarityToPage(found: Found, page: Page): number {
  return Math.max(
    0,
    ...titlesOf(found).flatMap((title) =>
      [page.metadataTitle, ...page.lineRuns].map((text) => titleSimilarity(title, text)),
    ),
  )
}

/**
 * The title must fill whole lines, and the authors must be there too: "Attention Is All You Need"
 * is also the end of other papers' titles, and unrelated papers do share a title.
 */
function isThisPaper(found: Found, page: Page): boolean {
  const sameTitle = titlesOf(found).some((title) =>
    [page.metadataTitle, ...page.lineRuns].some((text) => isSameTitle(title, text)),
  )
  if (!sameTitle || !page.hasText) return sameTitle
  const present = found.surnames.filter((surname) => {
    const words = titleWords(surname)
    return words.length > 0 && words.every((word) => page.words.has(word))
  })
  return present.length > 0 && present.length >= found.surnames.length / 2
}

async function findByDoi(text: string, fetchFn: typeof fetch): Promise<Found[]> {
  const dois = [...text.matchAll(/\b10\.\d{4,9}\/[^\s"<>{}]+/g)]
    // Stops at a bracket the DOI did not open, as in "(doi: 10.1016/0167-4048(88)90643-8)".
    .map(([doi]) => /^(?:[^()]|\([^()]*\))+/.exec(doi)![0].replace(/[.,;:'\]]+$/, ''))
    .filter((doi) => !/^10\.48550\//.test(doi))
  const unique = [...new Set(dois.map((doi) => doi.toLowerCase()))].slice(0, MAX_IDENTIFIERS)
  const works = await Promise.all(unique.map((doi) => requestCrossref(`/${doiPath(doi)}`, fetchFn)))
  return works.flatMap((found) => found ?? [])
}

async function findByArxivId(text: string, fetchFn: typeof fetch): Promise<Found[]> {
  const pattern = /arxiv(?:\.org\/(?:abs|pdf)\/|[:.]\s*)(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})/gi
  const ids = [...new Set([...text.matchAll(pattern)].map(([, id]) => id))].slice(0, MAX_IDENTIFIERS)
  return (ids.length > 0 && (await requestArxiv(`id_list=${ids.join(',')}`, fetchFn))) || []
}

/** Lines that journals and conferences print above the title. */
const BANNER =
  /^(?:published|under review|preprint|accepted|proceedings|journal|vol|copyright|©|https?:|www\.|doi|issn|contents lists|available online|(?:original |research )*(?:article|paper)$)|\((?:19|20)\d\d\)|^[\d\W]+$/i

/** The first lines of the page, as one, two and three lines, since the title's length is unknown. */
function firstLines(page: Page): string[] {
  const lines = page.head.filter((line) => !BANNER.test(line))
  return [1, 2, 3].filter((count) => count <= lines.length).map((count) => lines.slice(0, count).join(' '))
}

async function findByTitle(page: Page, fetchFn: typeof fetch): Promise<{ found: Found[]; sure: boolean }> {
  const { metadataTitle } = page
  const metadataFits = page.lineRuns.some((run) => isSameTitle(run, metadataTitle))
  const guesses = metadataFits ? [] : firstLines(page)
  const queries = [metadataTitle, guesses.at(-1) ?? ''].filter(Boolean)
  if (queries.length === 0) return { found: [], sure: false }
  const phrases = [metadataTitle, ...guesses].map((title) => titleWords(title).join(' ')).filter(Boolean)
  const arxivQuery = phrases.map((phrase) => `ti:"${phrase}"`).join(' OR ')
  const [arxiv, ...crossref] = await Promise.all([
    requestArxiv(`search_query=${encodeURIComponent(arxivQuery)}&max_results=10`, fetchFn),
    ...queries.map((query) =>
      requestCrossref(`?query.bibliographic=${encodeURIComponent(query.slice(0, 300))}&rows=5`, fetchFn),
    ),
  ])
  const works = crossref.flatMap((hits) => hits ?? [])
  const found = [
    ...works.filter((work) => !work.preprint),
    ...(arxiv ?? []),
    ...works.filter((work) => work.preprint),
  ].filter((work) => similarityToPage(work, page) >= MIN_SUGGESTION_SIMILARITY)

  // Without page text only the title can be checked, so it must point to one paper in both databases.
  const firstSurnames = found
    .filter((work) => isThisPaper(work, page))
    .map(({ surnames }) => compactTitle(surnames[0] ?? ''))
  const sure = page.hasText || (arxiv !== null && !crossref.includes(null) && new Set(firstSurnames).size === 1)
  return { found, sure }
}

async function toCandidate(
  found: Found,
  confident: boolean,
  fetchFn: typeof fetch,
): Promise<BibCandidate | null> {
  if (found.source === 'arxiv' && found.doi) {
    const published = (await requestCrossref(`/${doiPath(found.doi)}`, fetchFn))?.[0]
    if (published && titlesOf(published).some((title) => isSameTitle(title, found.title))) {
      const candidate = await toCandidate(published, confident, fetchFn)
      if (candidate) return candidate
    }
  }
  let bibtex = found.bibtex
  if (!bibtex) {
    // doi.org forwards this to Crossref, so it counts towards the same limit.
    const text = await crossrefQueue(CROSSREF_WORK_INTERVAL_MS, () =>
      request(`https://doi.org/${doiPath(found.doi)}`, fetchFn, { Accept: 'application/x-bibtex' }),
    )
    const entry = parseBib(text ?? '')[0]
    if (!entry) return null
    bibtex = cleanBibtex(entry.raw)
  }
  const { authors, year, source } = found
  return { bibtex: protectTitle(bibtex), title: titlesOf(found)[0], authors, year, source, confident }
}

/** The BibTeX of a work that was found elsewhere, from arXiv or Crossref. Null when neither gives one for this title. */
export async function bibtexOf({ title, doi, arxivId }: Pick<Work, 'title' | 'doi' | 'arxivId'>, fetchFn: typeof fetch): Promise<string | null> {
  const found = doi
    ? await requestCrossref(`/${doiPath(doi)}`, fetchFn)
    : arxivId && (await requestArxiv(`id_list=${encodeURIComponent(arxivId)}`, fetchFn))
  const match = found && found.find((work) => titlesOf(work).some((own) => isSameTitle(own, title)))
  return (match && (await toCandidate(match, true, fetchFn))?.bibtex) || null
}

export async function identify(
  firstPagesText: string,
  metadataTitle: string,
  fetchFn: typeof fetch = fetch,
): Promise<BibCandidate | null> {
  let unreachable = false
  const watchedFetch: typeof fetch = async (...args) => {
    try {
      const response = await fetchFn(...args)
      if (response.status === 429 || response.status >= 500) unreachable = true
      return response
    } catch (error) {
      unreachable = true
      throw error
    }
  }
  const candidate = await lookUp(firstPagesText, metadataTitle, watchedFetch)
  if (!candidate && unreachable) throw new Error('The online paper databases could not be reached.')
  return candidate
}

async function lookUp(firstPagesText: string, metadataTitle: string, fetchFn: typeof fetch): Promise<BibCandidate | null> {
  const page = readPage(firstPagesText, metadataTitle)
  const doubtful: Found[] = []

  for (const find of [findByDoi, findByArxivId]) {
    const found = await find(firstPagesText, fetchFn)
    const match = found.find((work) => isThisPaper(work, page))
    const candidate = match && (await toCandidate(match, true, fetchFn))
    if (candidate) return candidate
    doubtful.push(...found)
  }

  const { found, sure } = await findByTitle(page, fetchFn)
  const match = sure && found.find((work) => isThisPaper(work, page))
  const candidate = match && (await toCandidate(match, true, fetchFn))
  if (candidate) return candidate
  doubtful.push(...found)

  const [best] = doubtful
    .map((work) => ({ work, similarity: similarityToPage(work, page) }))
    .sort((a, b) => b.similarity - a.similarity)
  return best ? toCandidate(best.work, false, fetchFn) : null
}
