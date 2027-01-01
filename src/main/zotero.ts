import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { type BibEntry, parseBib } from '../shared/bibtex.ts'
import { address, plainText } from '../shared/latexText.ts'
import { compactTitle, isSameTitle, isSubtitle } from '../shared/title.ts'
import type { Brought, ZoteroCollection, ZoteroDoubt, ZoteroOther, ZoteroReport, ZoteroState, ZoteroStatus } from '../shared/types.ts'
import { createQueue } from './bibliography.ts'
import { readKeys, saveKeys } from './keys.ts'
import { addEntry, addPdfs, readPdf, readReferences, readZotero, removeZotero, saveZotero, type ZoteroLinks } from './project.ts'
import { doiOf, isGroup, readPerson, referenceOf, splitNames } from './references.ts'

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
  }).catch(() => {
    throw new ZoteroError(0, 'Zotero was closed, or did not answer. The rest is added when it is open again.')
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

export async function readItems(access: Access, where = '/items/top?includeTrashed=1'): Promise<ZoteroItem[]> {
  const items: { data: ZoteroItem }[] = await (await ask(where, access)).json()
  return items.map(({ data }) => complete(data)).filter(({ itemType }) => !['attachment', 'note', 'annotation'].includes(itemType))
}

/** Some types have no title or date, such as a court case. */
/** A court case, a law and an email have another name for their title. */
const complete = (item: Partial<ZoteroItem> & { caseName?: string; nameOfAct?: string; subject?: string }) =>
  ({ title: item.caseName ?? item.nameOfAct ?? item.subject ?? '', creators: [], date: '', collections: [], ...item }) as unknown as ZoteroItem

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

type ReadPdf = (citeKey: string) => Promise<{ name: string; bytes: Uint8Array } | null>

/** Makes an item of the entry. Without its PDF, the work is still in Zotero, and the user can add the PDF there. */
async function createWork(entry: BibEntry, collection: string, access: Access, readPdf: ReadPdf): Promise<{ item: ZoteroItem; problem?: string }> {
  const { key, data } = await create('/items', toItem(entry, collection), access)
  const problem = await readPdf(entry.key).then((pdf) => pdf && addPdf(key, pdf.name, pdf.bytes, access)).then(
    () => undefined,
    (error) => `${plainText(entry.fields.title)}: added without its PDF. ${error.message}`
  )
  return { item: complete(data as ZoteroItem), problem }
}

const isLinked = ({ key, fields }: BibEntry, { items }: ZoteroLinks) => items[key]?.title === compactTitle(plainText(fields.title))

/**
 * Brings the references of a project into its collection. Only ever adds: nothing in Zotero is deleted or rewritten.
 * `save` is called after each work, so that a stop halfway loses nothing. What was created just before is found again by its details.
 */
export async function syncReferences(
  bib: string, links: ZoteroLinks, access: Access, readPdf: ReadPdf,
  save: (links: ZoteroLinks) => Promise<void>
): Promise<ZoteroReport> {
  const entries = parseBib(bib).filter(({ key, fields }) => key && fields.title)
  // Another work may get the key of one that was removed.
  const linked = entries.filter((entry) => isLinked(entry, links))
  links = { ...links, items: Object.fromEntries(linked.map(({ key }) => [key, links.items[key]])) }
  const waiting = entries.filter((entry) => !linked.includes(entry))
  const doubts: ZoteroDoubt[] = []
  const problems: string[] = []
  const items = waiting.length > 0 ? await readItems(access) : []
  for (const entry of waiting) {
    const title = plainText(entry.fields.title)
    const match = findItem(entry, items, links.collection)
    if (match && 'ask' in match) {
      doubts.push({ citeKey: entry.key, title, items: match.ask.map(shown) })
      continue
    }
    try {
      let itemKey = match?.item.key
      if (itemKey) await addToCollection(itemKey, links.collection, access)
      else {
        const { item, problem } = await createWork(entry, links.collection, access, readPdf)
        itemKey = item.key
        items.push(item)
        if (problem) problems.push(problem)
      }
      links = { ...links, items: { ...links.items, [entry.key]: { key: itemKey, title: compactTitle(title) } } }
      await save(links)
    } catch (error) {
      // Without a permission or a connection, the others would fail too.
      if (!(error instanceof ZoteroError) || [0, 401, 403, 412, 428].includes(error.status)) throw error
      problems.push(`${title}: ${error.message}`)
    }
  }
  return { count: Object.values(links.items).filter(({ key }) => key).length, doubts, problems }
}

const shown = ({ key, title, creators, date, itemType, deleted }: ZoteroItem) => ({
  key, title, author: creators[0]?.lastName ?? creators[0]?.name ?? '', year: yearOf(date), kind: itemType, isTrashed: !!deleted
})

/** Null when Zotero cannot be used now, or the user has not allowed it. */
async function accessNow(): Promise<Access | null> {
  const { state, server } = await zoteroState()
  const { zotero } = await readKeys()
  return state === 'ready' && zotero?.server === server ? zotero : null
}

const isSameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

export async function zoteroStatus(dir?: string): Promise<ZoteroStatus> {
  const { state } = await zoteroState()
  const access = await accessNow()
  const links = dir ? await readZotero(dir) : null
  const status: ZoteroStatus = { state, connected: !!access, folder: null, isLost: false, sameName: null }
  if (!access || !dir) return status
  const collections = await readCollections(access)
  const folder = (links?.server === access.server && collections.find(({ key }) => key === links.collection)) || null
  return { ...status, folder, isLost: !!links && !folder, sameName: folder ? null : collections.find(({ name }) => isSameName(name, path.basename(dir))) ?? null }
}

/** Zotero shows a window of its own, and the answer comes when the user has chosen. */
export async function connectZotero(): Promise<void> {
  const { server } = await zoteroState()
  const response = await fetch(`${url()}/api/local/authorize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Zotero-Server-ID': server },
    body: JSON.stringify({ appName: 'Research Assistant' }),
    signal: AbortSignal.timeout(280_000)
  }).catch(() => {
    throw new Error('Zotero did not answer. Look for its question, which may be behind this window, or press Connect again.')
  })
  if (response.status === 429) throw new Error('Zotero was asked too often. Wait a minute and press Connect again.')
  const { key, remember } = response.ok ? await response.json() : {}
  if (!key) throw new Error('Zotero did not allow it. To connect, press Connect again and choose “Always Allow”.')
  if (!remember) throw new Error('“Allow” is only good for one change. Press Connect again and choose “Always Allow”.')
  await saveKeys({ zotero: { server, key } })
}

const syncs = createQueue()

async function worksOf(dir: string): Promise<{ bib: string; pdfOf: ReadPdf }> {
  const { bib, files } = await readReferences(dir)
  return {
    bib,
    async pdfOf(citeKey) {
      const name = files.get(citeKey)
      return name ? { name, bytes: await readPdf(dir, name) } : null
    }
  }
}

async function connectionOf(dir: string): Promise<{ links: ZoteroLinks; access: Access }> {
  const links = await readZotero(dir)
  const access = await accessNow()
  if (!links || !access || links.server !== access.server) throw new Error('Zotero is closed, or no longer lets this app in.')
  return { links, access }
}

/** It becomes part of an address. */
function checkItemKey(key: string) {
  if (!/^[A-Z0-9]{8}$/.test(key)) throw new Error('That is not an item in Zotero.')
}

/** What the user says about a doubtful work: the item that it is, `new` or `skip`. */
export const decideZotero = (dir: string, citeKey: string, choice: string): Promise<void> =>
  syncs(0, async () => {
    const { links, access } = await connectionOf(dir)
    const { bib, pdfOf } = await worksOf(dir)
    const entry = parseBib(bib).find(({ key }) => key === citeKey)
    if (!entry) throw new Error('This reference is no longer in the project.')
    let key = ''
    let problem: string | undefined
    if (choice === 'new') {
      const made = await createWork(entry, links.collection, access, pdfOf)
      key = made.item.key
      problem = made.problem
    } else if (choice !== 'skip') {
      checkItemKey(choice)
      await addToCollection(choice, links.collection, access)
      key = choice
    }
    await saveZotero(dir, { ...links, items: { ...links.items, [citeKey]: { key, title: compactTitle(plainText(entry.fields.title)) } } })
    if (problem) throw new Error(problem)
  })

export const linkZotero = (dir: string, collection?: string): Promise<void> =>
  syncs(0, async () => {
    const access = await accessNow()
    if (!access) throw new Error('Zotero is closed, or no longer lets this app in.')
    if (collection && !(await readCollections(access)).some(({ key }) => key === collection)) throw new Error('That folder is no longer in Zotero.')
    await saveZotero(dir, { server: access.server, collection: collection ?? (await createCollection(path.basename(dir), access)), items: {} })
  })

export const unlinkZotero = (dir: string): Promise<void> => syncs(0, () => removeZotero(dir))

export const syncZotero = (dir: string): Promise<ZoteroReport | null> =>
  syncs(0, async () => {
    const links = await readZotero(dir)
    const access = links && (await accessNow())
    if (!access || links.server !== access.server) return null
    // Zotero would put the works nowhere.
    if (!(await readCollections(access)).some(({ key }) => key === links.collection)) return null
    const { bib, pdfOf } = await worksOf(dir)
    try {
      return await syncReferences(bib, links, access, pdfOf, (next) => saveZotero(dir, next))
    } catch (error) {
      if (!(error instanceof ZoteroError && error.status === 401)) throw error
      await saveKeys({ zotero: undefined })
      throw new Error('Zotero no longer lets this app in. Connect it again under Settings, Zotero.')
    }
  })

// ---- From Zotero into the project ----

export const zoteroOthers = (dir: string): Promise<ZoteroOther[]> =>
  syncs(0, async () => {
    const connection = await connectionOf(dir).catch(() => null)
    if (!connection) return []
    const { links, access } = connection
    const known = new Set(Object.values(links.items).map(({ key }) => key))
    const items = await readItems(access, `/collections/${links.collection}/items/top`)
    return items.filter(({ key, title }) => title && !known.has(key)).map((item) => {
      const { key, title, author, year } = shown(item)
      return { key, title, author, year }
    })
  })

/** Zotero also exports these. references.bib is for others to see: it goes to Overleaf with the draft. */
const PRIVATE = ['file', 'note', 'annote', 'keywords', 'abstract']

function publicEntry({ type, key, fields }: BibEntry): string {
  const lines = Object.entries(fields).filter(([name]) => !PRIVATE.includes(name)).map(([name, value]) => `  ${name} = {${value}}`)
  return `@${type}{${key},\n${lines.join(',\n')}\n}`
}

/** The first PDF of the item. A file that Zotero keeps only online has an address here too. */
async function pdfOfItem(itemKey: string, access: Access): Promise<{ name: string; bytes: Uint8Array } | 'missing' | null> {
  const children: { data: { key: string; contentType?: string; linkMode?: string; deleted?: number } }[] = await (await ask(`/items/${itemKey}/children`, access)).json()
  const pdf = children.find(({ data }) => data.contentType === 'application/pdf' && data.linkMode !== 'linked_url' && !data.deleted)
  if (!pdf) return null
  try {
    const file = fileURLToPath((await (await ask(`/items/${pdf.data.key}/file/view/url`, access)).text()).trim())
    return { name: `${path.parse(file).name}.pdf`, bytes: await readFile(file) }
  } catch {
    return 'missing'
  }
}

export const bringFromZotero = (dir: string, itemKey: string): Promise<Brought> =>
  syncs(0, async () => {
    checkItemKey(itemKey)
    const { links, access } = await connectionOf(dir)
    const item = complete((await (await ask(`/items/${itemKey}`, access)).json()).data)
    const { bib } = await readReferences(dir)
    const link = (key: string, title: string) => saveZotero(dir, { ...links, items: { ...links.items, [key]: { key: itemKey, title: compactTitle(title) } } })
    const own = parseBib(bib).find((entry) => entry.fields.title && 'item' in (findItem(entry, [item], links.collection) ?? {}))
    if (own) {
      await link(own.key, plainText(own.fields.title))
      return { reference: null, pdf: null, isPdfMissing: false }
    }
    const entry = parseBib(await (await ask(`/items/${itemKey}?format=bibtex`, access)).text())[0]
    if (!entry?.fields.title) throw new Error(`Zotero has no reference for “${item.title}”.`)
    const bibtex = publicEntry(entry)
    const reference = await addEntry(dir, referenceOf(entry), bibtex, { from: 'zotero', name: 'Zotero' })
    await link(reference.key, reference.title)
    const found = await pdfOfItem(itemKey, access)
    const [pdf = null] = found && found !== 'missing' ? await addPdfs(dir, [found]) : []
    return { reference: { ...reference, bibtex }, pdf, isPdfMissing: found === 'missing' }
  })
