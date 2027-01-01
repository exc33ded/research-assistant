import type { AddedPdfs, ImportedDraft } from '../../shared/types'

/** Stands in for the Electron connection when the app runs in a browser. */

let saving = 0

async function request(path: string, body: BodyInit, keepalive = false): Promise<Response> {
  const response = await fetch(`/api/${path}`, { method: 'POST', headers: { 'X-Research-Assistant': '1' }, body, keepalive }).catch(() => {
    throw new Error('The app’s local server is not running. Start it again with "npm start".')
  })
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? 'The request failed.')
  return response
}

const call = async (method: string, ...args: unknown[]) => (await request(method, JSON.stringify(args))).json()

function chooseFiles(accept: string): Promise<File[]> {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true, accept })
    input.addEventListener('change', () => resolve([...(input.files ?? [])]))
    input.addEventListener('cancel', () => resolve([]))
    input.click()
  })
}

/** File.text() would silently replace letters that are not UTF-8. */
async function readText(file: File): Promise<string> {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer())
  } catch {
    throw new Error(`${file.name} is not saved as UTF-8. Convert it to UTF-8 and try again.`)
  }
}

export const webApi: Window['api'] = {
  recentProjects: () => call('recentProjects'),
  createProject: (name) => call('createProject', name),
  openProject: (dir) => call('openProject', dir),
  async saveTex(dir, tex, known) {
    saving++
    try {
      const body = JSON.stringify([dir, tex, known])
      // Goes on when the page is closed. Browsers refuse this for more than 64 KB, and a letter is at most three bytes.
      return await (await request('saveTex', body, body.length < 20_000)).json()
    } finally {
      saving--
    }
  },
  keepCopy: (dir, tex) => call('keepCopy', dir, tex),
  async addPdfs(dir, dropped) {
    const result: AddedPdfs = { added: [], failed: [] }
    for (const file of dropped ?? (await chooseFiles('.pdf'))) {
      try {
        const bytes = file instanceof File ? new Uint8Array(await file.arrayBuffer()) : file.bytes
        const saved = await (await request(`addPdf?${new URLSearchParams({ dir, name: file.name })}`, bytes as Uint8Array<ArrayBuffer>)).json()
        if (saved) result.added.push(saved)
      } catch (error) {
        result.failed.push(`${file.name} (${error instanceof Error ? error.message : error})`)
      }
    }
    return result
  },
  readPdf: async (dir, file) => new Uint8Array(await (await request('readPdf', JSON.stringify([dir, file]))).arrayBuffer()),
  addImage: async (dir, name, bytes) =>
    (await request(`addImage?${new URLSearchParams({ dir, name })}`, bytes as Uint8Array<ArrayBuffer>)).json(),
  async readImage(dir, file) {
    const response = await request('readImage', JSON.stringify([dir, file]))
    return response.status === 204 ? null : new Uint8Array(await response.arrayBuffer())
  },
  identify: (firstPagesText, metadataTitle) => call('identify', firstPagesText, metadataTitle),
  findWork: (title) => call('findWork', title),
  searchWorks: (query) => call('searchWorks', query),
  addWork: (dir, work) => call('addWork', dir, work),
  lookupStatus: () => call('lookupStatus'),
  saveLookup: (settings, keys) => call('saveLookup', settings, keys),
  zoteroStatus: (dir) => call('zoteroStatus', dir),
  connectZotero: () => call('connectZotero'),
  linkZotero: (dir, collection) => call('linkZotero', dir, collection),
  unlinkZotero: (dir) => call('unlinkZotero', dir),
  decideZotero: (dir, citeKey, choice) => call('decideZotero', dir, citeKey, choice),
  zoteroOthers: (dir) => call('zoteroOthers', dir),
  bringFromZotero: (dir, itemKey) => call('bringFromZotero', dir, itemKey),
  syncZotero: (dir) => call('syncZotero', dir),
  savePaper: (dir, paper, passages) => call('savePaper', dir, paper, passages),
  removePaper: (dir, paperId) => call('removePaper', dir, paperId),
  removeReference: (dir, key) => call('removeReference', dir, key),
  papersToIndex: (dir) => call('papersToIndex', dir),
  indexPaper: (dir, paperId) => call('indexPaper', dir, paperId),
  saveReview: (dir, review) => call('saveReview', dir, review),
  aiStatus: () => call('aiStatus'),
  saveAiSettings: (settings) => call('saveAiSettings', settings),
  saveAiKey: (service, address, key) => call('saveAiKey', service, address, key),
  aiAccount: () => call('aiAccount'),
  testAi: (settings) => call('testAi', settings),
  aiModels: (service, address) => call('aiModels', service, address),
  aiProgram: (program, again) => call('aiProgram', program, again),
  checkSentences: (dir, paragraph, sentences, automatic) => call('checkSentences', dir, paragraph, sentences, automatic),
  async importDraft(dir) {
    const files = await chooseFiles('.tex,.bib')
    if (files.length === 0) return null
    const tex = files.find((f) => /\.tex$/i.test(f.name))
    if (!tex) throw new Error('Choose a .tex file. You can select its .bib files at the same time.')
    const bibs = files.filter((f) => /\.bib$/i.test(f.name))
    const imported: ImportedDraft = await call('importDraft', dir, await readText(tex), await Promise.all(bibs.map(async (bib) => ({ name: bib.name, text: await readText(bib) }))))
    const left = files.filter((f) => f !== tex && !bibs.includes(f)).map((f) => f.name)
    if (left.length > 0) imported.notes.unshift(`Not imported: ${left.join(', ')}. Only one .tex file and its .bib files can be imported.`)
    return imported
  },
  analyzeDraft: (draft, count) => call('analyzeDraft', draft, count),
  exportDraft: (dir, format) => call('exportDraft', dir, format),
  onBeforeClose(callback) {
    const listener = (event: BeforeUnloadEvent) => {
      callback().catch(() => {})
      // The callback starts a save straight away if one is needed. Asking the user to confirm gives it time to finish.
      if (saving > 0) event.preventDefault()
    }
    window.addEventListener('beforeunload', listener)
    return () => window.removeEventListener('beforeunload', listener)
  }
}
