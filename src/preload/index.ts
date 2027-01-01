import { contextBridge, ipcRenderer } from 'electron'
import type { Api, UpdateStatus } from '../shared/types'

const methods: (keyof Api)[] = [
  'recentProjects',
  'createProject',
  'openProject',
  'saveTex',
  'keepCopy',
  'addPdfs',
  'readPdf',
  'addImage',
  'readImage',
  'identify',
  'findWork',
  'searchWorks',
  'addWork',
  'lookupStatus',
  'saveLookup',
  'zoteroStatus',
  'connectZotero',
  'linkZotero',
  'unlinkZotero',
  'decideZotero',
  'zoteroOthers',
  'bringFromZotero',
  'syncZotero',
  'savePaper',
  'removePaper',
  'removeReference',
  'papersToIndex',
  'indexPaper',
  'saveReview',
  'aiStatus',
  'saveAiSettings',
  'saveAiKey',
  'aiAccount',
  'testAi',
  'aiModels',
  'aiProgram',
  'checkSentences',
  'analyzeDraft',
  'importDraft',
  'exportDraft'
]

let beforeClose: (() => Promise<void>) | undefined

ipcRenderer.on('before-close', async () => {
  try {
    await beforeClose?.()
    ipcRenderer.send('ready-to-close', true)
  } catch {
    ipcRenderer.send('ready-to-close', false)
  }
})

contextBridge.exposeInMainWorld('api', {
  ...Object.fromEntries(
    methods.map((method) => [method, (...args: unknown[]) => ipcRenderer.invoke(method, ...args)])
  ),
  onBeforeClose(callback: () => Promise<void>) {
    beforeClose = callback
    return () => {
      if (beforeClose === callback) beforeClose = undefined
    }
  },
  updates: {
    status: () => ipcRenderer.invoke('updateStatus'),
    check: () => ipcRenderer.invoke('checkForUpdate'),
    restart: () => ipcRenderer.invoke('restartToUpdate'),
    onChange(callback: (status: UpdateStatus) => void) {
      const listen = (_event: unknown, status: UpdateStatus) => callback(status)
      ipcRenderer.on('update', listen)
      return () => ipcRenderer.off('update', listen)
    }
  }
})
