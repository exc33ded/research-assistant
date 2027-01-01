import fs from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { Plugin } from 'vite'
import { identify } from '../main/bibliography.ts'
import * as ai from '../main/ai.ts'
import { programStatus } from '../main/cli.ts'
import * as lookup from '../main/lookup.ts'
import * as project from '../main/project.ts'
import { indexPaper, papersToIndex } from '../main/search.ts'
import { apiModels } from '../main/services.ts'
import * as zotero from '../main/zotero.ts'
import { isProgram } from '../shared/services.ts'

try {
  process.loadEnvFile()
} catch {
  // Without a .env file there is no AI key, and everything else still works.
}

/** Browser version: every project lives in this one folder. */
const root = path.resolve(process.env.RA_PROJECTS_DIR ?? path.join(os.homedir(), 'Documents', 'Research Assistant'))
const MAX_BODY = 200 * 1024 * 1024

function projectDir(value: unknown): string {
  if (typeof value !== 'string' || path.dirname(path.resolve(value)) !== root) throw new Error('That project was not found.')
  return path.resolve(value)
}

function text(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Expected text.')
  return value
}

async function moveToRemoved(dir: string, file: string) {
  const removed = path.join(dir, '.assistant', 'removed')
  await fs.mkdir(removed, { recursive: true })
  await fs.rename(file, path.join(removed, `${Date.now()} ${path.basename(file)}`))
}

const methods: Record<string, (...args: unknown[]) => Promise<unknown>> = {
  async recentProjects() {
    const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => [])
    const found = await Promise.all(
      entries
        .filter((entry) => entry.isDirectory())
        .map(async ({ name }) => {
          const dir = path.join(root, name)
          const stat = await fs.stat(path.join(dir, 'paper.tex')).catch(() => null)
          return stat && { dir, name, changed: stat.mtimeMs }
        })
    )
    return found
      .filter((p) => p !== null)
      .sort((a, b) => b.changed - a.changed)
      .map(({ dir, name }) => ({ dir, name }))
  },
  createProject: (name) => project.createProject(root, text(name)),
  openProject: (dir) => project.openProject(projectDir(dir)),
  saveTex: (dir, tex, known) => project.saveTex(projectDir(dir), text(tex), (known as unknown[]).map(text)),
  keepCopy: (dir, tex) => project.keepCopy(projectDir(dir), text(tex)),
  identify: (firstPagesText, metadataTitle) => identify(text(firstPagesText), text(metadataTitle)),
  findWork: async (title) => lookup.findWork(text(title)),
  searchWorks: async (query) => lookup.searchWorks(text(query)),
  async addWork(dir, work) {
    if (!lookup.isWork(work)) throw new Error('The details of this paper are not valid.')
    return lookup.addWork(projectDir(dir), work)
  },
  lookupStatus: () => lookup.lookupStatus(),
  async saveLookup(settings, keys) {
    if (!lookup.isLookupSettings(settings)) throw new Error('These settings are not valid.')
    return lookup.saveLookup(settings, lookup.readLookupKeys(keys))
  },
  async savePaper(dir, paper, passages) {
    if (!project.isPaper(paper)) throw new Error('The paper details are not valid.')
    if (passages === undefined || passages === null) return project.savePaper(projectDir(dir), paper)
    if (!Array.isArray(passages) || !passages.every((p) => project.isPassage(p) && p.paperId === paper.id)) {
      throw new Error('The paper text is not valid.')
    }
    return project.savePaper(projectDir(dir), paper, passages)
  },
  async removePaper(dir, paperId) {
    const target = projectDir(dir)
    await project.removePaper(target, text(paperId), (file) => moveToRemoved(target, file))
  },
  removeReference: (dir, key) => project.removeReference(projectDir(dir), text(key)),
  papersToIndex: (dir) => papersToIndex(projectDir(dir)),
  indexPaper: (dir, paperId) => indexPaper(projectDir(dir), text(paperId)),
  async saveReview(dir, review) {
    if (!project.isReview(review)) throw new Error('The review is not valid.')
    await project.saveReview(projectDir(dir), review)
  },
  aiStatus: ai.aiStatus,
  async saveAiSettings(settings) {
    if (!ai.isSettings(settings)) throw new Error('These AI settings are not valid.')
    return ai.saveAiSettings(settings)
  },
  saveAiKey: async (service, address, key) => {
    if (!ai.isService(service)) throw new Error('Unknown AI service.')
    return ai.saveAiKey(service, text(address), text(key))
  },
  aiAccount: () => ai.aiAccount(),
  async testAi(settings) {
    if (!ai.isSettings(settings)) throw new Error('These AI settings are not valid.')
    return ai.testAi(settings)
  },
  aiModels: async (service, address) => {
    if (!ai.isService(service)) throw new Error('Unknown AI service.')
    return apiModels({ service, address: text(address) })
  },
  aiProgram: async (program, again) => {
    if (!ai.isService(program) || !isProgram(program)) throw new Error('Unknown AI program.')
    return programStatus(program, again === true)
  },
  async checkSentences(dir, paragraph, sentences, automatic) {
    if (!ai.areSentences(sentences)) throw new Error('The sentences are not valid.')
    return ai.checkSentences(projectDir(dir), text(paragraph), sentences, automatic !== false)
  },
  analyzeDraft: (draft, count) => ai.analyzeDraft(text(draft), Number(count)),
  zoteroStatus: async (dir) => zotero.zoteroStatus(dir ? projectDir(dir) : undefined),
  connectZotero: () => zotero.connectZotero(),
  linkZotero: async (dir, collection) => zotero.linkZotero(projectDir(dir), collection ? text(collection) : undefined),
  unlinkZotero: async (dir) => zotero.unlinkZotero(projectDir(dir)),
  decideZotero: async (dir, citeKey, choice) => zotero.decideZotero(projectDir(dir), text(citeKey), text(choice)),
  zoteroOthers: async (dir) => zotero.zoteroOthers(projectDir(dir)),
  bringFromZotero: async (dir, itemKey) => zotero.bringFromZotero(projectDir(dir), text(itemKey)),
  syncZotero: async (dir) => zotero.syncZotero(projectDir(dir)),
  importDraft: (dir, tex, bibs) =>
    project.importDraft(projectDir(dir), {
      tex: text(tex),
      bibs: (Array.isArray(bibs) ? bibs : []).map((bib) => ({ name: text(bib?.name), text: text(bib?.text) }))
    }),
  async exportDraft(dir, format) {
    if (!project.isExportFormat(format)) throw new Error('Unknown export format.')
    const exports = path.join(root, 'Exports')
    await fs.mkdir(exports, { recursive: true })
    return project.exportDraft(projectDir(dir), exports, format)
  }
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY) throw new Error('That file is too large (over 200 MB).')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const method = url.pathname.slice(1)
  // Other websites open in the same browser must not be able to use this server.
  // A custom header cannot be sent across origins without permission, which is never given.
  const { origin, host } = req.headers
  if (req.method !== 'POST' || !req.headers['x-research-assistant'] || (origin && new URL(origin).host !== host)) {
    res.writeHead(403).end()
    return
  }
  try {
    const body = await readBody(req)
    if (method === 'readPdf') {
      const [dir, file] = JSON.parse(body.toString())
      // Read before the headers are sent, since after that an error could not be reported.
      const pdf = await project.readPdf(projectDir(dir), text(file))
      res.writeHead(200, { 'Content-Type': 'application/pdf' }).end(pdf)
      return
    }
    if (method === 'readImage') {
      const [dir, file] = JSON.parse(body.toString())
      const image = await project.readImage(projectDir(dir), text(file))
      // Never shown as a page of its own, whatever is in the file.
      res.writeHead(image ? 200 : 204, { 'Content-Type': 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' }).end(image)
      return
    }
    let result: unknown
    if (method === 'addImage') {
      result = await project.addImage(projectDir(url.searchParams.get('dir')), text(url.searchParams.get('name')), body)
    } else if (method === 'addPdf') {
      const dir = projectDir(url.searchParams.get('dir'))
      const [added] = await project.addPdfs(dir, [{ name: text(url.searchParams.get('name')), bytes: body }])
      result = added ? { id: added.id, file: added.file } : null
    } else if (Object.hasOwn(methods, method)) {
      result = await methods[method](...JSON.parse(body.toString()))
    } else {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result ?? null))
  } catch (error) {
    res.writeHead(400, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }))
  }
}

/** An address that cannot be read, which any website can send, must not stop the server. */
const answer = (req: IncomingMessage, res: ServerResponse) => void handle(req, res).catch(() => res.destroy())

export const projectServer: Plugin = {
  name: 'project-server',
  configureServer: (server) => void server.middlewares.use('/api', answer),
  configurePreviewServer: (server) => void server.middlewares.use('/api', answer)
}
