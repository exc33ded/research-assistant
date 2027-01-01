import { createHash, randomUUID } from 'node:crypto'
import { constants, readFileSync, realpathSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import path from 'node:path'
import { makeKey, mergeBib, parseBib, setKey } from '../shared/bibtex.ts'
import { graphicFolders } from '../shared/latexText.ts'
import { compactTitle, isSameTitle } from '../shared/title.ts'
import type { ExportedDraft, ExportFormat, ImportedDraft, Origin, Paper, Passage, PdfFile, Project, RecentProject, Reference, Review, Work } from '../shared/types.ts'
import { referenceOf } from './references.ts'

const MAX_RECENT = 10

const texFile = (dir: string) => path.join(dir, 'paper.tex')
const bibFile = (dir: string) => path.join(dir, 'references.bib')
export const libraryFile = (dir: string) => path.join(dir, '.assistant', 'library.json')
const reviewFile = (dir: string) => path.join(dir, '.assistant', 'review.json')
const originsFile = (dir: string) => path.join(dir, '.assistant', 'origins.json')
export const vectorsDir = (dir: string) => path.join(dir, '.assistant', 'vectors')
export const passagesFile = (dir: string) => path.join(dir, '.assistant', 'passages.json')

// ---- Files ----

const queues = new Map<string, Promise<unknown>>()

/** Runs tasks that share a key one after another, in the order they were requested. */
function inOrder<T>(key: string, task: () => Promise<T>): Promise<T> {
  const run = (queues.get(key) ?? Promise.resolve()).then(task)
  queues.set(
    key,
    run.catch(() => {})
  )
  return run
}

export async function pendingWrites(): Promise<void> {
  await Promise.all(queues.values())
}

const errorCode = (error: unknown) => (error as NodeJS.ErrnoException).code

export async function writeSafely(file: string, data: string | Uint8Array): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.${randomUUID()}.tmp`
  try {
    await fs.writeFile(temp, data, { flush: true })
    for (let attempt = 1; ; attempt++) {
      try {
        await fs.rename(temp, file)
        return
      } catch (error) {
        // On Windows, virus scanners and sync tools briefly lock files they are reading.
        if (attempt === 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(errorCode(error) ?? '')) throw error
        await new Promise((resolve) => setTimeout(resolve, attempt * 50))
      }
    }
  } catch (error) {
    await fs.rm(temp, { force: true })
    throw error
  }
}

/** Fails for text that is not UTF-8: reading it anyway would lose its accented letters on the next save. */
export function decodeText(bytes: Uint8Array, name: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new Error(`${name} is not saved as UTF-8. Convert it to UTF-8 and try again.`)
  }
}

/** Null when the file does not exist. */
async function readIfExists(file: string): Promise<Uint8Array | null> {
  try {
    return await fs.readFile(file)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  }
}

async function readText(file: string): Promise<string | null> {
  const bytes = await readIfExists(file)
  return bytes && decodeText(bytes, path.basename(file))
}

const timestamp = () => new Date().toISOString().replace(/[:.]/g, '-')

/** Reads a JSON list. A damaged file is kept under a new name, so the next read starts empty. */
async function readList<T>(file: string, isItem: (value: unknown) => value is T): Promise<T[]> {
  const bytes = await readIfExists(file)
  if (bytes === null) return []
  try {
    const list: unknown = JSON.parse(decodeText(bytes, file))
    if (Array.isArray(list) && list.every(isItem)) return list
  } catch {
    // Handled below, like any other damage.
  }
  const kept = `${path.basename(file, '.json')}.damaged-${timestamp()}.json`
  await fs.rename(file, path.join(path.dirname(file), kept))
  throw new Error(
    `${path.basename(file)} was damaged and has been kept as .assistant/${kept}. ` +
      'Your draft and PDFs are unchanged. Try again to continue with an empty list, then add your PDFs again.'
  )
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

export function isPaper(value: unknown): value is Paper {
  return (
    isObject(value) &&
    ['id', 'file', 'citeKey', 'title', 'year', 'bibtex'].every((field) => typeof value[field] === 'string') &&
    /^[0-9a-f]{12}$/.test(value.id as string) &&
    Array.isArray(value.authors) &&
    value.authors.every((author) => typeof author === 'string') &&
    ['confirmed', 'needs-confirmation', 'unidentified'].includes(value.status as string) &&
    typeof value.searchable === 'boolean' &&
    Number.isInteger(value.pageCount)
  )
}

export function isPassage(value: unknown): value is Passage {
  return (
    isObject(value) &&
    ['id', 'paperId', 'text'].every((field) => typeof value[field] === 'string') &&
    Number.isInteger(value.page)
  )
}

const readLibrary = (dir: string) => readList(libraryFile(dir), isPaper)
const readPassages = (dir: string) => readList(passagesFile(dir), isPassage)
const writeJson = (file: string, value: unknown) => writeSafely(file, JSON.stringify(value, null, 1))

function pdfPath(dir: string, file: string): string {
  if (/[\\/:]/.test(file) || !/.\.pdf$/i.test(file)) throw new Error(`"${file}" is not a PDF in this project.`)
  return path.join(dir, 'papers', file)
}

// ---- Projects ----

export function checkProjectName(name: string): void {
  if (!name.trim()) throw new Error('Enter a project name.')
  if (/[<>:"/\\|?*\x00-\x1f]/.test(name)) {
    throw new Error('A project name cannot contain any of these characters: < > : " / \\ | ? *')
  }
  if (/[. ]$/.test(name)) throw new Error('A project name cannot end with a dot or a space.')
  if (/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])\s*(\.|$)/i.test(name)) {
    throw new Error(`Windows does not allow a folder named "${name}". Choose another name.`)
  }
}

function newDraft(name: string): string {
  const title = name.replace(/[#$%&_{}]/g, '\\$&').replace(/[\^~]/g, '\\$&{}')
  return `\\documentclass[a4paper]{article}

\\title{${title}}
\\author{}
\\date{\\today}

\\begin{document}
\\maketitle

\\section{Introduction}



\\bibliographystyle{plain}
\\bibliography{references}
\\end{document}
`
}

export async function createProject(parent: string, name: string): Promise<Project> {
  checkProjectName(name)
  const dir = path.join(parent, name)
  const existing = await fs.readdir(dir).catch((error) => {
    if (errorCode(error) === 'ENOENT') return []
    if (errorCode(error) === 'ENOTDIR') return ['']
    throw error
  })
  if (existing.length > 0) throw new Error(`"${name}" already exists in that folder. Choose another name.`)

  await fs.mkdir(path.join(dir, 'papers'), { recursive: true })
  await writeSafely(bibFile(dir), '')
  await writeSafely(texFile(dir), newDraft(name))
  return openProject(dir)
}

export function openProject(dir: string): Promise<Project> {
  return inOrder(dir, () => readProject(dir))
}

async function readProject(dir: string): Promise<Project> {
  const name = path.basename(dir)
  const tex = await readText(texFile(dir))
  if (tex === null) throw new Error(`"${name}" is not a project folder: it has no paper.tex.`)
  const papers = await readLibrary(dir)
  const owned = new Set(papers.map((paper) => paper.citeKey))
  const review = await readReview(dir)
  const origins = await readOrigins(dir)
  // Works that were added before origins were recorded are still known from the search that found them.
  const found = new Map(Object.values(review.works ?? {}).map(({ title, source }) => [compactTitle(title), source]))
  const references = parseBib((await readText(bibFile(dir))) ?? '')
    .filter(({ key }) => !owned.has(key))
    .map((entry): Reference => {
      const reference = referenceOf(entry)
      const database = found.get(compactTitle(reference.title))
      return { ...reference, origin: origins.get(entry.key) ?? (database && { from: 'web', name: database }) }
    })
  return { dir, name, tex, papers, references, review }
}

const isOrigin = (value: unknown): value is Origin =>
  isObject(value) && (value.from === 'web' || value.from === 'file') && typeof value.name === 'string'

/** Where references without a PDF came from, by key. It is only shown, so a damaged file is simply replaced. */
async function readOrigins(dir: string): Promise<Map<string, Origin>> {
  try {
    const origins = Object.entries(JSON.parse(await fs.readFile(originsFile(dir), 'utf8')))
    return new Map(origins.filter((entry): entry is [string, Origin] => isOrigin(entry[1])))
  } catch {
    return new Map()
  }
}

async function addOrigins(dir: string, added: [key: string, Origin][]): Promise<void> {
  if (added.length > 0) await writeJson(originsFile(dir), Object.fromEntries([...(await readOrigins(dir)), ...added]))
}

export function isReview(value: unknown): value is Review {
  const isList = (list: unknown) => Array.isArray(list) && list.every((item) => typeof item === 'string')
  return isObject(value) && isObject(value.results) && isList(value.ignored) && isList(value.unreviewed) && (value.works === undefined || isObject(value.works))
}

/** Everything in it can be found again by checking the draft, so a damaged file is simply replaced. */
async function readReview(dir: string): Promise<Review> {
  try {
    const review = JSON.parse(await fs.readFile(reviewFile(dir), 'utf8'))
    if (isReview(review)) return review
  } catch {}
  return { results: {}, ignored: [], unreviewed: [] }
}

export function saveReview(dir: string, review: Review): Promise<void> {
  return inOrder(dir, () => writeJson(reviewFile(dir), review))
}

/** Without `known`, saves whatever the file holds now. See Api.saveTex. */
export function saveTex(dir: string, tex: string, known?: string[]): Promise<boolean> {
  return inOrder(dir, async () => {
    const current = known && (await readText(texFile(dir)))
    if (known && current !== null && current !== tex && !known.includes(current!)) return false
    if (current !== tex) await writeSafely(texFile(dir), tex)
    return true
  })
}

export function keepCopy(dir: string, tex: string): Promise<void> {
  return writeSafely(path.join(dir, '.assistant', 'backups', `paper-${timestamp()}.tex`), tex)
}

// ---- Papers ----

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

/** Copies PDFs into papers/ and returns those not in the library yet. */
export function addPdfs(dir: string, pdfs: { name: string; bytes: Uint8Array }[]): Promise<PdfFile[]> {
  return inOrder(dir, async () => {
    const seen = new Set((await readLibrary(dir)).map((paper) => paper.id))
    await fs.mkdir(path.join(dir, 'papers'), { recursive: true })
    const added: PdfFile[] = []
    for (const { name, bytes } of pdfs) {
      const id = hash(bytes).slice(0, 12)
      if (seen.has(id)) continue
      seen.add(id)
      added.push({ id, file: await copyIntoPapers(dir, name, bytes) })
    }
    return added
  })
}

/** Reuses a file with the same content, left behind when adding it was interrupted. */
async function copyIntoPapers(dir: string, wanted: string, bytes: Uint8Array): Promise<string> {
  const target = (file: string) => pdfPath(dir, file)
  target(wanted)
  const files = await fs.readdir(path.join(dir, 'papers'))
  for (const file of files.filter((name) => /.\.pdf$/i.test(name))) {
    if ((await fs.stat(target(file))).size !== bytes.length) continue
    if (hash(await fs.readFile(target(file))) === hash(bytes)) return file
  }
  const taken = new Set(files.map((file) => file.toLowerCase()))
  const { name, ext } = path.parse(wanted)
  let file = wanted
  for (let n = 2; taken.has(file.toLowerCase()); n++) file = `${name} (${n})${ext}`
  await writeSafely(target(file), bytes)
  return file
}

export async function readPdf(dir: string, file: string): Promise<Uint8Array> {
  return fs.readFile(pdfPath(dir, file))
}

// ---- Zotero ----

/** Where the references of a project are in Zotero. */
export interface ZoteroLinks {
  /** The Zotero of this computer. Its keys mean nothing in another. */
  server: string
  collection: string
  /** By cite key. The title tells when the user has corrected a paper, which is then another work. Without a key, it is left out of Zotero. */
  items: Record<string, { key: string; title: string }>
}

const zoteroFile = (dir: string) => path.join(dir, '.assistant', 'zotero.json')

/** A damaged file is like none: the works are found in Zotero again. */
export async function readZotero(dir: string): Promise<ZoteroLinks | null> {
  try {
    const links = JSON.parse(await fs.readFile(zoteroFile(dir), 'utf8'))
    const isLink = (link: unknown) => isObject(link) && typeof link.key === 'string' && typeof link.title === 'string'
    if (typeof links.server === 'string' && typeof links.collection === 'string' && isObject(links.items) && Object.values(links.items).every(isLink)) return links
  } catch {}
  return null
}

export const saveZotero = (dir: string, links: ZoteroLinks) => inOrder(dir, () => writeJson(zoteroFile(dir), links))
export const removeZotero = (dir: string) => inOrder(dir, () => fs.rm(zoteroFile(dir), { force: true }))

/** The references, and the name of the PDF of each that has one. */
export async function readReferences(dir: string): Promise<{ bib: string; files: Map<string, string> }> {
  const files = (await readLibrary(dir)).map(({ citeKey, file }) => [citeKey, file] as const)
  return { bib: (await readText(bibFile(dir))) ?? '', files: new Map(files) }
}

// ---- Images ----

/** The kinds that LaTeX can use, by how the file starts. */
const IMAGE_KINDS: [start: string, ending: string][] = [['\x89PNG', '.png'], ['\xff\xd8\xff', '.jpg'], ['%PDF', '.pdf']]

export function addImage(dir: string, wanted: string, bytes: Uint8Array): Promise<string> {
  return inOrder(dir, async () => {
    const start = Buffer.from(bytes.subarray(0, 4)).toString('latin1')
    const ending = IMAGE_KINDS.find(([own]) => start.startsWith(own))?.[1]
    if (!ending) throw new Error(`${wanted} is not a PNG, JPEG or PDF image. LaTeX cannot use other kinds.`)
    const name = path.parse(wanted).name.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'figure'
    for (let n = 1; ; n++) {
      const file = `figures/${name}${n > 1 ? `-${n}` : ''}${ending}`
      const existing = await readIfExists(path.join(dir, file))
      if (!existing) await writeSafely(path.join(dir, file), bytes)
      if (!existing || hash(existing) === hash(bytes)) return file
    }
  })
}

/** LaTeX lets a draft leave out the ending of a file name. */
function findImage(dir: string, file: string, endings: string[]): { file: string; bytes: Uint8Array } | null {
  const names = /\.\w+$/.test(file) ? [file] : endings.map((ending) => file + ending)
  for (const name of names) {
    const bytes = endings.includes(path.extname(name).toLowerCase()) ? readInside(dir, name) : null
    if (bytes) return { file: name, bytes }
  }
  return null
}

/** In the order in which LaTeX looks for them. */
const IMAGES = ['.pdf', '.png', '.jpg', '.jpeg', '.eps']

/** The images a draft shows, with the file of each that is in the project. */
function imagesOf(dir: string, tex: string) {
  const names = [...tex.replace(/(?<!\\)%.*/g, '').matchAll(/\\includegraphics\*?\s*(?:\[[^\]]*\]\s*)?\{([^{}]*)\}/g)].map(([, file]) => file.trim())
  return [...new Set(names)].map((name) => ({
    name,
    image: ['', ...graphicFolders(tex)].map((folder) => findImage(dir, folder + name, IMAGES)).find((found) => found)
  }))
}

export const readImage = async (dir: string, file: string): Promise<Uint8Array | null> => findImage(dir, file, IMAGES)?.bytes ?? null

const confirmed = (library: Paper[]) => library.filter((paper) => paper.status === 'confirmed')

async function updateBib(dir: string, bib: string, before: Paper[], after: Paper[]): Promise<void> {
  const next = mergeBib(
    bib,
    confirmed(after).map(({ citeKey, bibtex }) => ({ key: citeKey, bibtex })),
    confirmed(before).map((paper) => paper.citeKey)
  )
  if (next !== bib) await writeSafely(bibFile(dir), next)
}

export function savePaper(dir: string, paper: Paper, passages?: Passage[]): Promise<Paper> {
  return inOrder(dir, async () => {
    pdfPath(dir, paper.file)
    const library = await readLibrary(dir)
    const bib = (await readText(bibFile(dir))) ?? ''
    const index = library.findIndex(({ id }) => id === paper.id)

    // The draft may already use the key, so a paper keeps the first one it gets.
    let citeKey = library[index]?.citeKey ?? ''
    let { bibtex } = paper
    if (paper.status === 'confirmed') {
      const entry = parseBib(bibtex)[0]
      if (!entry) throw new Error('The BibTeX for this paper is not a valid entry.')
      const used = library.map((other) => other.citeKey)
      const entries = parseBib(bib)
      // The user may already cite this paper through an entry of their own, so that entry and its key are kept.
      const own = citeKey
        ? undefined
        : entries.find(({ key, fields }) => !used.includes(key) && fields.title && isSameTitle(fields.title, paper.title))
      citeKey ||= own?.key ?? makeKey(paper.authors, paper.year, paper.title, [...used, ...entries.map(({ key }) => key)])
      bibtex = own?.raw ?? setKey(entry.raw, citeKey)
    }
    const saved: Paper = { ...paper, citeKey, bibtex }

    const next = index < 0 ? [...library, saved] : library.with(index, saved)
    if (passages) {
      const others = (await readPassages(dir)).filter(({ paperId }) => paperId !== paper.id)
      await writeJson(passagesFile(dir), [...others, ...passages])
    }
    await writeJson(libraryFile(dir), next)
    await updateBib(dir, bib, library, next)
    return saved
  })
}

/** Adds a work without a PDF to references.bib, unless it is already there. Returns its key. */
export function addEntry(dir: string, { title, authors, year, source }: Work, bibtex: string): Promise<Reference> {
  return inOrder(dir, async () => {
    const bib = (await readText(bibFile(dir))) ?? ''
    const entries = parseBib(bib)
    const own = entries.find(({ fields }) => fields.title && isSameTitle(fields.title, title))
    if (own) return referenceOf(own)
    const taken = [...(await readLibrary(dir)).map(({ citeKey }) => citeKey), ...entries.map(({ key }) => key)]
    const key = makeKey(authors, year, title, taken)
    const entry = parseBib(bibtex)[0]
    if (!entry) throw new Error('The BibTeX for this paper is not a valid entry.')
    await writeSafely(bibFile(dir), mergeBib(bib, [{ key, bibtex: setKey(entry.raw, key) }], []))
    const origin: Origin = { from: 'web', name: source }
    await addOrigins(dir, [[key, origin]])
    return { ...referenceOf({ ...entry, key }), origin }
  })
}

export function removePaper(dir: string, paperId: string, trash: (file: string) => Promise<void>): Promise<void> {
  return inOrder(dir, async () => {
    const library = await readLibrary(dir)
    const paper = library.find(({ id }) => id === paperId)
    if (!paper) return
    const rest = library.filter((other) => other !== paper)
    const passages = await readPassages(dir)
    const bib = (await readText(bibFile(dir))) ?? ''

    const pdf = pdfPath(dir, paper.file)
    const exists = await fs.stat(pdf).then(
      () => true,
      (error) => {
        if (errorCode(error) === 'ENOENT') return false
        throw error
      }
    )
    if (exists) await trash(pdf)
    // The library goes last: until then, an interrupted removal can simply be repeated.
    await updateBib(dir, bib, library, rest)
    await writeJson(
      passagesFile(dir),
      passages.filter((passage) => passage.paperId !== paperId)
    )
    await writeJson(libraryFile(dir), rest)
    const vectors = await fs.readdir(vectorsDir(dir)).catch(() => [])
    await Promise.all(vectors.filter((file) => file.startsWith(paperId)).map((file) => fs.rm(path.join(vectorsDir(dir), file))))
  })
}

export function loadPassages(dir: string): Promise<Passage[]> {
  return inOrder(dir, () => readPassages(dir))
}

// ---- Import and export ----

/** Removes a work without a PDF from references.bib, keeping the old file in .assistant/backups. */
export function removeReference(dir: string, key: string): Promise<void> {
  return inOrder(dir, async () => {
    const bib = (await readText(bibFile(dir))) ?? ''
    if ((await readLibrary(dir)).some(({ citeKey }) => citeKey === key)) throw new Error('This reference belongs to one of your PDFs.')
    const next = mergeBib(bib, [], [key])
    if (next === bib) return
    await writeSafely(path.join(dir, '.assistant', 'backups', `references-${timestamp()}.bib`), bib)
    await writeSafely(bibFile(dir), next)
  })
}

/** Replaces the draft, keeping the old one in .assistant/backups, and merges the BibTeX. */
export function importDraft(dir: string, draft: { tex: string; bibs?: { name: string; text: string }[] }): Promise<ImportedDraft> {
  return inOrder(dir, async () => {
    const bib = (await readText(bibFile(dir))) ?? ''

    const backups = path.join(dir, '.assistant', 'backups')
    await fs.mkdir(backups, { recursive: true })
    await fs.copyFile(texFile(dir), path.join(backups, `paper-${timestamp()}.tex`), constants.COPYFILE_EXCL)

    const notes: string[] = []
    const { bibs = [] } = draft
    if (bibs.length > 0) {
      await writeSafely(bibFile(dir), addEntries(bib, bibs.map(({ text }) => text).join('\n\n')))
      const mine = new Map(parseBib(bib).map((entry) => [entry.key.toLowerCase(), entry]))
      const imported = bibs.flatMap(({ name, text }) => parseBib(text).map((entry) => ({ ...entry, name })))
      await addOrigins(dir, imported.filter(({ key }) => !mine.has(key.toLowerCase())).map(({ key, name }) => [key, { from: 'file', name }]))
      const skipped = imported.filter(({ key, raw }) => (mine.get(key.toLowerCase()) ?? { raw }).raw !== raw)
      if (skipped.length > 0) {
        notes.push(
          `These keys were already in use, so the project's own entries were kept: ${skipped.map(({ key }) => key).join(', ')}.`
        )
      }
    }
    const tex = useReferencesBib(draft.tex)
    if (tex === null) {
      notes.push('The draft has no \\bibliography command, so add \\bibliography{references} where the reference list should go.')
    }
    const missing = imagesOf(dir, draft.tex).filter(({ image }) => !image)
    if (missing.length > 0) {
      notes.push(`The draft shows images that are not in the project folder: ${missing.map(({ name }) => name).join(', ')}. Copy them to the same place in ${dir}.`)
    }
    await writeSafely(texFile(dir), tex ?? draft.tex)
    return { project: await readProject(dir), notes }
  })
}

/** Points the draft at references.bib, the only bibliography file that is exported. Null if it has no bibliography. */
function useReferencesBib(tex: string): string | null {
  let found = false
  const next = tex.replace(
    /\\[%\\]|%.*|\\begin\{thebibliography\}|\\bibliography\s*\{[^{}]*\}|\\addbibresource\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}/g,
    (token) => {
      const command = /^\\(begin|bibliography|addbibresource)/.exec(token)?.[1]
      if (!command) return token
      const first = !found
      found = true
      if (command === 'begin') return token
      if (command === 'bibliography') return '\\bibliography{references}'
      return first ? '\\addbibresource{references.bib}' : ''
    }
  )
  return found ? next : null
}

/** Adds everything in `imported` except entries whose keys are already in use. */
function addEntries(bib: string, imported: string): string {
  if (!bib.trim()) return imported
  const keys = new Set(parseBib(bib).map((entry) => entry.key.toLowerCase()))
  const entries = parseBib(imported)
  const clashing = entries.filter((entry) => keys.has(entry.key.toLowerCase()))
  if (clashing.length === entries.length) return bib
  const added = clashing.reduce((text, entry) => text.replace(entry.raw, ''), imported)
  return `${bib.trimEnd()}\n\n${added.replace(/^\uFEFF/, '').trim()}\n`
}

/** Calls `create` with `base`, or with a number added if that name is taken, and returns the name used. */
async function withFreeName(base: string, ending: string, create: (name: string) => Promise<unknown>): Promise<string> {
  for (let n = 1; ; n++) {
    const name = `${base}${n > 1 ? ` ${n}` : ''}${ending}`
    try {
      await create(name)
      return name
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') throw error
    }
  }
}

export const isExportFormat = (value: unknown): value is ExportFormat =>
  value === 'overleaf' || value === 'ieee' || value === 'apa'

/** Writes the draft to a new folder or Word file inside `target`. */
export function exportDraft(dir: string, target: string, format: ExportFormat): Promise<ExportedDraft> {
  return inOrder(dir, async () => {
    const { tex } = await readProject(dir)
    const bib = (await readText(bibFile(dir))) ?? ''
    const base = path.join(target, path.basename(dir))
    if (format === 'overleaf') {
      const folder = await withFreeName(`${base} export`, '', (name) => fs.mkdir(name))
      await writeSafely(path.join(folder, 'paper.tex'), tex)
      await writeSafely(path.join(folder, 'references.bib'), bib)
      const missing: string[] = []
      for (const { name, image } of imagesOf(dir, tex)) {
        if (image) await writeSafely(path.join(folder, path.relative(dir, path.resolve(dir, image.file))), image.bytes)
        else missing.push(name)
      }
      const notes = missing.length ? [`These images are not in the project folder, so add them in Overleaf yourself: ${missing.join(', ')}.`] : []
      return { path: folder, notes }
    }
    const { texToWord } = await import('./word/word.ts')
    const { bytes, notes } = await texToWord(tex, bib, format, (file) => readInside(dir, file))
    return { path: await withFreeName(base, '.docx', (name) => fs.writeFile(name, bytes, { flag: 'wx' })), notes }
  })
}

/** A file the draft refers to. An imported draft must not be able to reach files outside the project. */
export function readInside(dir: string, file: string): Uint8Array | null {
  const isInside = (folder: string, target: string) => target.startsWith(folder + path.sep)
  const target = path.resolve(dir, file)
  // Checked before the disk is touched, because Windows sends the user's login to the server in a path like //server/file.
  if (!isInside(path.resolve(dir), target)) return null
  try {
    const real = realpathSync(target)
    return isInside(realpathSync(dir), real) ? readFileSync(real) : null
  } catch {
    return null
  }
}

// ---- Recent projects ----

export async function readRecent(file: string): Promise<RecentProject[]> {
  let dirs: unknown
  try {
    dirs = JSON.parse(await fs.readFile(file, 'utf8'))
  } catch {
    return []
  }
  if (!Array.isArray(dirs)) return []
  const known = dirs.filter((dir) => typeof dir === 'string')
  const exists = await Promise.all(
    known.map((dir) =>
      fs.stat(dir).then(
        (stat) => stat.isDirectory(),
        () => false
      )
    )
  )
  return known.filter((_, i) => exists[i]).map((dir) => ({ dir, name: path.basename(dir) }))
}

export function addRecent(file: string, dir: string): Promise<void> {
  return inOrder(file, async () => {
    const others = (await readRecent(file)).map((recent) => recent.dir).filter((other) => other !== dir)
    await writeJson(file, [dir, ...others].slice(0, MAX_RECENT))
  })
}
