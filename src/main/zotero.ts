import { createHash } from 'node:crypto'
import { type BibEntry, parseBib } from '../shared/bibtex.ts'
import { address, plainText } from '../shared/latexText.ts'
import { compactTitle, isSameTitle, isSubtitle } from '../shared/title.ts'
import { createQueue } from './bibliography.ts'
import { doiOf, isGroup, readPerson, splitNames } from './references.ts'

/** What the app reads of an item in Zotero. Everything else in it stays as it is. */
export interface ZoteroItem {
  key: string
  version: number
  itemType: string
  title: string
  creators: { lastName?: string; name?: string }[]
  date: string
  DOI?: string
  url?: string
  extra?: string
  archiveID?: string
  collections: string[]
  /** 1 when it is in the trash. */
  deleted?: number
}

/** Kept in the project. The names of the folder and the project may differ. */
export interface ZoteroLinks {
  /** Keys mean nothing in the Zotero of another computer or account. */
  server: string
  collection: string
  /** The item of each cite key. Null when the user wants the work left out. */
  items: Record<string, string | null>
}

export type Match = { item: ZoteroItem } | { ask: ZoteroItem[] } | null

// ---- Is it the same work? ----

const ARXIV = /(?:arxiv[.:/]\s*|arxiv\.org\/(?:abs|pdf)\/)(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})/i

interface Ids { doi: string; arxiv: string }

/** The DOI that arXiv gives to a preprint counts as its arXiv number. */
function idsOf(doi: string, ...others: (string | undefined)[]): Ids {
  const clean = doi.trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '').toLowerCase()
  const arxiv = [clean, ...others].map((text) => ARXIV.exec(text ?? '')?.[1]).find(Boolean)?.toLowerCase() ?? ''
  return { doi: clean.startsWith('10.48550/') ? '' : clean, arxiv }
}

function idsOfEntry(entry: BibEntry): Ids {
  const { archiveprefix, eprinttype, eprint, url, journal } = entry.fields
  const isArxiv = /arxiv/i.test(archiveprefix ?? eprinttype ?? '')
  return idsOf(doiOf(entry), isArxiv ? `arXiv:${plainText(eprint ?? '')}` : '', address(url ?? ''), journal)
}

const idsOfItem = ({ DOI, url, extra, archiveID }: ZoteroItem) =>
  idsOf(DOI || /^DOI:\s*(\S+)/im.exec(extra ?? '')?.[1] || '', archiveID, url, extra)

const yearOf = (date = '') => /\b(\d{4})\b/.exec(date)?.[1] ?? ''
const entryYear = ({ fields }: BibEntry) => yearOf(plainText(fields.year ?? fields.date ?? ''))

function firstAuthor({ fields }: BibEntry): string {
  const [first] = splitNames(fields.author ?? fields.editor)
  return first ? compactTitle(readPerson(first).lastName) : ''
}

/** Finds the item that is the same work. When that is not certain, the user is asked: a wrong match or a copy is hard to undo. */
export function findItem(entry: BibEntry, items: ZoteroItem[], collection: string): Match {
  const own = idsOfEntry(entry)
  const title = plainText(entry.fields.title ?? '')
  const live = items.filter(({ deleted }) => !deleted)
  const isSameId = (item: ZoteroItem) => {
    const { doi, arxiv } = idsOfItem(item)
    return (!!doi && doi === own.doi) || (!!arxiv && arxiv === own.arxiv)
  }
  const isSameWork = (item: ZoteroItem) => {
    const { doi, arxiv } = idsOfItem(item)
    // One with other numbers may be the preprint of a published work, or something else.
    if ((doi || arxiv) && (own.doi || own.arxiv)) return false
    const author = compactTitle(item.creators[0]?.lastName ?? item.creators[0]?.name ?? '')
    return isSameTitle(item.title, title) && author === firstAuthor(entry) && yearOf(item.date) === entryYear(entry)
  }
  for (const isSame of [isSameId, isSameWork]) {
    const same = live.filter(isSame)
    const item = same.find(({ collections }) => collections.includes(collection)) ?? (same.length === 1 ? same[0] : undefined)
    if (item) return { item }
    if (same.length > 0) return { ask: same }
  }
  const similar = live.filter((item) => isSameTitle(item.title, title) || isSubtitle(item.title, title) || isSubtitle(title, item.title))
  const trashed = items.filter((item) => item.deleted && (isSameId(item) || isSameWork(item)))
  return similar.length + trashed.length > 0 ? { ask: [...similar, ...trashed] } : null
}

// ---- A new item ----

const THESES: Record<string, string> = { phdthesis: 'PhD thesis', mastersthesis: "Master's thesis", thesis: '' }

/** The entry as an item of Zotero, which refuses fields that a type does not have. */
export function toItem(entry: BibEntry, collection: string): Record<string, unknown> {
  const { type } = entry
  const field = (...names: string[]) => names.map((name) => plainText(entry.fields[name] ?? '')).find(Boolean) ?? ''
  const { doi, arxiv } = idsOfEntry(entry)
  const url = address(entry.fields.url ?? '')
  const people = (names: string | undefined, creatorType: string) =>
    splitNames(names).filter((name) => name !== 'others').map((name) => {
      const { lastName, firstName, middleName } = readPerson(name)
      return isGroup(name) || !firstName ? { creatorType, name: lastName } : { creatorType, lastName, firstName: [firstName, middleName].filter(Boolean).join(' ') }
    })
  const pages = field('pages').replace(/[–—]|--/g, '-')
  const [place, publisher] = [field('address', 'location'), field('publisher', 'organization')]
  const [volume, series, edition, ISBN] = [field('volume'), field('series'), field('edition'), field('isbn')]
  const inBook = { place, publisher, volume, series, pages, ISBN }
  const own = (): [string, Record<string, string>] => {
    if (arxiv && !doi) return ['preprint', { repository: 'arXiv', archiveID: `arXiv:${arxiv}` }]
    if (type === 'article') return ['journalArticle', { publicationTitle: field('journal', 'journaltitle'), volume, issue: field('number', 'issue'), pages, ISSN: field('issn') }]
    if (type === 'inproceedings' || type === 'conference') return ['conferencePaper', { proceedingsTitle: field('booktitle'), ...inBook }]
    if (type === 'incollection' || type === 'inbook') return ['bookSection', { bookTitle: field('booktitle'), ...inBook, edition }]
    if (/book|proceedings/.test(type)) return ['book', { place, publisher, volume, series, edition, ISBN }]
    if (type in THESES) return ['thesis', { thesisType: THESES[type] || field('type'), university: field('school', 'institution'), place }]
    if (type === 'techreport' || type === 'report') return ['report', { reportNumber: field('number'), reportType: field('type'), institution: field('institution'), place, pages }]
    return url && !doi ? ['webpage', { websiteTitle: field('howpublished') }] : ['document', { publisher }]
  }
  const [itemType, fields] = own()
  const hasEditors = !['thesis', 'report', 'webpage'].includes(itemType)
  const filled = Object.fromEntries(Object.entries({
    ...fields, title: field('title'), date: field('date') || [field('year'), field('month')].filter(Boolean).join(' '), abstractNote: field('abstract'), url,
    // A web page has no place for a DOI, but then it has none.
    ...(itemType !== 'webpage' && { DOI: doi || (arxiv && `10.48550/arXiv.${arxiv}`) })
  }).filter(([, value]) => value))
  return {
    itemType, ...filled,
    creators: [...people(entry.fields.author, 'author'), ...(hasEditors ? people(entry.fields.editor, 'editor') : [])],
    collections: [collection]
  }
}

// ---- Talking to Zotero ----

const url = () => process.env.RA_ZOTERO_URL ?? 'http://127.0.0.1:23119'
const LIBRARY = '/api/users/0'

/** The first version in which other programs can write reliably. */
const OLDEST = [10, 0, 5]

export type ZoteroState = 'ready' | 'closed' | 'off' | 'old'

/** Whether Zotero runs on this computer and lets other programs in. */
export async function zoteroState(): Promise<{ state: ZoteroState; server: string }> {
  const response = await fetch(`${url()}/api/`, { signal: AbortSignal.timeout(5_000) }).catch(() => null)
  if (!response) return { state: 'closed', server: '' }
  const version = (response.headers.get('X-Zotero-Version') ?? '').split('.').map((part) => parseInt(part))
  const difference = OLDEST.map((part, i) => (version[i] || 0) - part).find((one) => one !== 0) ?? 0
  const server = response.headers.get('Zotero-Server-ID') ?? ''
  return { state: difference < 0 ? 'old' : response.ok && server ? 'ready' : 'off', server }
}

export class ZoteroError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export interface Access { server: string; key: string }

async function ask(path: string, access: Access, options: { method?: string; body?: unknown; form?: Record<string, string>; headers?: Record<string, string> } = {}) {
  const { method = options.body || options.form ? 'POST' : 'GET', body, form, headers } = options
  const response = await fetch(path.startsWith('http') ? path : url() + LIBRARY + path, {
    method,
    headers: {
      'Zotero-Server-ID': access.server,
      ...(method !== 'GET' && { 'Zotero-API-Key': access.key }),
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...headers
    },
    body: form ? new URLSearchParams(form) : body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(60_000)
  })
  if (!response.ok) throw new ZoteroError(response.status, `Zotero answered ${response.status}: ${(await response.text()).slice(0, 200)}`)
  return response
}

/** Zotero answers a request for several objects with what happened to each. */
async function create(path: string, object: Record<string, unknown>, access: Access): Promise<{ key: string; data: unknown }> {
  const { successful, failed } = await (await ask(path, access, { body: [object] })).json()
  if (!successful?.[0]) throw new ZoteroError(failed?.[0]?.code ?? 500, `Zotero refused it: ${failed?.[0]?.message ?? 'no reason given'}`)
  return successful[0]
}

export async function readItems(access: Access): Promise<ZoteroItem[]> {
  const items: { data: ZoteroItem }[] = await (await ask('/items/top?includeTrashed=1', access)).json()
  return items.map(({ data }) => complete(data)).filter(({ itemType }) => !['attachment', 'note', 'annotation'].includes(itemType))
}

/** Some types have no title or date, such as a court case. */
const complete = (item: Partial<ZoteroItem>) => ({ title: '', creators: [], date: '', collections: [], ...item }) as unknown as ZoteroItem

export interface ZoteroCollection { key: string; name: string }

export async function readCollections(access: Access): Promise<ZoteroCollection[]> {
  const found: { data: ZoteroCollection & { deleted?: boolean } }[] = await (await ask('/collections', access)).json()
  return found.filter(({ data }) => !data.deleted).map(({ data: { key, name } }) => ({ key, name }))
}

export const createCollection = async (name: string, access: Access) => (await create('/collections', { name }, access)).key

const changes = createQueue()

/** Puts the item into one more collection. It is read again first, so that it stays in all the others. */
export const addToCollection = (itemKey: string, collection: string, access: Access): Promise<void> =>
  // Zotero refuses a change that is based on an old version, but not when two arrive in the same few milliseconds.
  changes(0, () => addNow(itemKey, collection, access))

async function addNow(itemKey: string, collection: string, access: Access): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const { data, version } = await (await ask(`/items/${itemKey}`, access)).json()
    if (data.collections.includes(collection)) return
    try {
      await ask(`/items/${itemKey}`, access, {
        method: 'PATCH', body: { collections: [...data.collections, collection] }, headers: { 'If-Unmodified-Since-Version': String(version) }
      })
      return
    } catch (error) {
      // The user changed it in the meantime.
      if (!(error instanceof ZoteroError && error.status === 412 && attempt < 3)) throw error
    }
  }
}

export async function addPdf(parentItem: string, filename: string, bytes: Uint8Array, access: Access): Promise<void> {
  const { key } = await create('/items', {
    itemType: 'attachment', linkMode: 'imported_file', parentItem, title: 'PDF', filename, contentType: 'application/pdf'
  }, access)
  const file = `/items/${key}/file`
  const headers = { 'If-None-Match': '*' }
  const md5 = createHash('md5').update(bytes).digest('hex')
  const started = await (await ask(file, access, { form: { md5, filename, filesize: String(bytes.length), mtime: String(Date.now()) }, headers })).json()
  if (started.exists) return
  const sent = await fetch(started.url, { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: new Uint8Array(bytes), signal: AbortSignal.timeout(60_000) })
  if (!sent.ok) throw new ZoteroError(sent.status, `Zotero did not take the PDF (${sent.status}).`)
  await ask(file, access, { form: { upload: started.uploadKey }, headers })
}

// ---- A project ----

export interface Doubt { citeKey: string; title: string; items: ZoteroItem[] }

export interface SyncResult { added: string[]; reused: string[]; doubts: Doubt[]; problems: string[] }

/**
 * Brings the references of a project into its collection. Only ever adds: nothing in Zotero is deleted or rewritten.
 * `save` is called after each work, so that a stop halfway loses nothing. What was created just before is found again by its details.
 */
export async function syncReferences(
  bib: string, links: ZoteroLinks, access: Access,
  readPdf: (citeKey: string) => Promise<{ name: string; bytes: Uint8Array } | null>,
  save: (links: ZoteroLinks) => Promise<void>
): Promise<SyncResult> {
  const result: SyncResult = { added: [], reused: [], doubts: [], problems: [] }
  const waiting = parseBib(bib).filter(({ key, fields }) => key && fields.title && !(key in links.items))
  if (waiting.length === 0) return result
  const items = await readItems(access)
  for (const entry of waiting) {
    const title = plainText(entry.fields.title)
    const match = findItem(entry, items, links.collection)
    if (match && 'ask' in match) {
      result.doubts.push({ citeKey: entry.key, title, items: match.ask })
      continue
    }
    try {
      let itemKey = match?.item.key
      if (itemKey) await addToCollection(itemKey, links.collection, access)
      else {
        const { key, data } = await create('/items', toItem(entry, links.collection), access)
        itemKey = key
        items.push(complete(data as ZoteroItem))
        const pdf = await readPdf(entry.key)
        if (pdf) await addPdf(key, pdf.name, pdf.bytes, access).catch((error) => result.problems.push(`${title}: added without its PDF. ${error.message}`))
      }
      links = { ...links, items: { ...links.items, [entry.key]: itemKey } }
      await save(links)
      result[match ? 'reused' : 'added'].push(entry.key)
    } catch (error) {
      // Without a key or a connection, the others would fail too.
      if (!(error instanceof ZoteroError) || [401, 403, 428].includes(error.status)) throw error
      result.problems.push(`${title}: ${error.message}`)
    }
  }
  return result
}
