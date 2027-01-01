import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { app, type BrowserWindow, dialog, ipcMain, type OpenDialogOptions, shell } from 'electron'
import { isProgram } from '../shared/services.ts'
import type { AddedPdfs, Api, Project } from '../shared/types.ts'
import * as ai from './ai.ts'
import { identify } from './bibliography.ts'
import { programStatus } from './cli.ts'
import * as lookup from './lookup.ts'
import * as project from './project.ts'
import { indexPaper, papersToIndex } from './search.ts'
import { apiModels } from './services.ts'
import * as zotero from './zotero.ts'

type Handlers = { [Method in keyof Api]: (...args: unknown[]) => ReturnType<Api[Method]> }

function text(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('Expected text.')
  return value
}

export function registerIpc(win: BrowserWindow): void {
  const recentFile = path.join(app.getPath('userData'), 'recent.json')
  /** The window can only touch folders that were opened or created in this session. */
  const opened = new Set<string>()

  function projectDir(value: unknown): string {
    if (typeof value !== 'string' || !opened.has(value)) throw new Error('That project is not open.')
    return value
  }

  async function remember(result: Project): Promise<Project> {
    opened.add(result.dir)
    await project.addRecent(recentFile, result.dir)
    return result
  }

  async function choose(options: OpenDialogOptions): Promise<string[]> {
    const testFile = app.isPackaged ? undefined : process.env.RA_TEST_DIALOG
    if (testFile) {
      const answers = JSON.parse(await readFile(testFile, 'utf8'))
      if (!Array.isArray(answers[0])) return answers
      await writeFile(testFile, JSON.stringify(answers.slice(1)))
      return answers[0]
    }
    return (await dialog.showOpenDialog(win, options)).filePaths
  }

  /** Where the last project is, or else the documents. */
  const usualFolder = async () => {
    const [last] = await project.readRecent(recentFile)
    return last ? path.dirname(last.dir) : app.getPath('documents')
  }

  const handlers: Handlers = {
    recentProjects: () => project.readRecent(recentFile),

    async createProject(name) {
      project.checkProjectName(text(name))
      const [parent] = await choose({
        title: `Choose where to create “${name}”`,
        buttonLabel: 'Create here',
        defaultPath: await usualFolder(),
        properties: ['openDirectory', 'createDirectory']
      })
      return parent ? remember(await project.createProject(parent, text(name))) : null
    },

    async openProject(dir) {
      if (dir !== undefined) {
        const recent = await project.readRecent(recentFile)
        if (!recent.some((known) => known.dir === dir)) throw new Error('That project folder was not found.')
        return remember(await project.openProject(text(dir)))
      }
      const [chosen] = await choose({ title: 'Open a project folder', defaultPath: await usualFolder(), properties: ['openDirectory'] })
      return chosen ? remember(await project.openProject(chosen)) : null
    },

    saveTex: (dir, tex, known) => project.saveTex(projectDir(dir), text(tex), (known as unknown[]).map(text)),

    keepCopy: (dir, tex) => project.keepCopy(projectDir(dir), text(tex)),

    async addPdfs(dir, dropped) {
      const target = projectDir(dir)
      const files: { name: string; read(): Promise<Uint8Array> }[] = dropped
        ? (dropped as { name: unknown; bytes: unknown }[]).map(({ name, bytes }) => {
            if (!(bytes instanceof Uint8Array)) throw new TypeError('Expected a PDF.')
            return { name: text(name), read: async () => bytes }
          })
        : (
            await choose({
              title: 'Add PDFs',
              filters: [{ name: 'PDF', extensions: ['pdf'] }],
              properties: ['openFile', 'multiSelections']
            })
          ).map((file) => ({ name: path.basename(file), read: () => readFile(file) }))
      const result: AddedPdfs = { added: [], failed: [] }
      for (const { name, read } of files) {
        try {
          result.added.push(...(await project.addPdfs(target, [{ name, bytes: await read() }])))
        } catch (error) {
          result.failed.push(`${name} (${error instanceof Error ? error.message : error})`)
        }
      }
      return result
    },

    readPdf: (dir, file) => project.readPdf(projectDir(dir), text(file)),

    async addImage(dir, name, bytes) {
      if (!(bytes instanceof Uint8Array)) throw new TypeError('Expected an image.')
      return project.addImage(projectDir(dir), text(name), bytes)
    },

    readImage: (dir, file) => project.readImage(projectDir(dir), text(file)),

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

    savePaper(dir, paper, passages) {
      if (!project.isPaper(paper)) throw new TypeError('The paper details are not valid.')
      if (passages === undefined) return project.savePaper(projectDir(dir), paper)
      if (!Array.isArray(passages) || !passages.every((p) => project.isPassage(p) && p.paperId === paper.id)) {
        throw new TypeError('The paper text is not valid.')
      }
      return project.savePaper(projectDir(dir), paper, passages)
    },

    removePaper: (dir, paperId) =>
      project.removePaper(projectDir(dir), text(paperId), (file) => shell.trashItem(file)),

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

    analyzeDraft: async (draft, count) => ai.analyzeDraft(text(draft), Number(count)),

    zoteroStatus: async (dir) => zotero.zoteroStatus(dir ? projectDir(dir) : undefined),
    connectZotero: () => zotero.connectZotero(),
    linkZotero: async (dir, collection) => zotero.linkZotero(projectDir(dir), collection ? text(collection) : undefined),
    unlinkZotero: async (dir) => zotero.unlinkZotero(projectDir(dir)),
    decideZotero: async (dir, citeKey, choice) => zotero.decideZotero(projectDir(dir), text(citeKey), text(choice)),
    zoteroOthers: async (dir) => zotero.zoteroOthers(projectDir(dir)),
    bringFromZotero: async (dir, itemKey) => zotero.bringFromZotero(projectDir(dir), text(itemKey)),
    syncZotero: async (dir) => zotero.syncZotero(projectDir(dir)),

    async importDraft(dir) {
      const target = projectDir(dir)
      const [tex] = await choose({
        title: 'Choose the .tex file to import',
        filters: [{ name: 'LaTeX', extensions: ['tex'] }],
        properties: ['openFile']
      })
      if (!tex) return null
      const bibs = await choose({
        title: 'Choose its .bib files, or cancel if it has none',
        filters: [{ name: 'BibTeX', extensions: ['bib'] }],
        properties: ['openFile', 'multiSelections']
      })
      const read = async (file: string) => project.decodeText(await readFile(file), path.basename(file))
      return project.importDraft(target, {
        tex: await read(tex),
        bibs: await Promise.all(bibs.map(async (file) => ({ name: path.basename(file), text: await read(file) })))
      })
    },

    async exportDraft(dir, format) {
      if (!project.isExportFormat(format)) throw new Error('Unknown export format.')
      const source = projectDir(dir)
      const [target] = await choose({
        title: 'Choose where to export',
        buttonLabel: 'Export here',
        defaultPath: app.getPath('documents'),
        properties: ['openDirectory', 'createDirectory']
      })
      return target ? project.exportDraft(source, target, format) : null
    }
  }

  for (const [method, handler] of Object.entries(handlers)) {
    ipcMain.handle(method, (_event, ...args) => handler(...args))
  }
}
