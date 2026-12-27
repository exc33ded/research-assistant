import path from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, shell } from 'electron'
import { registerIpc } from './ipc.ts'
import { useCipher } from './keys.ts'
import { pendingWrites } from './project.ts'
import { keepUpToDate } from './updates.ts'

const CLOSE_TIMEOUT_MS = 3000

if (process.env.RA_TEST_USER_DATA) app.setPath('userData', process.env.RA_TEST_USER_DATA)

function openInBrowser(url: string): void {
  if (URL.parse(url)?.protocol === 'https:') void shell.openExternal(url)
}

/** Lets the window save its last edit before it closes. */
function saveBeforeClose(win: BrowserWindow): void {
  let state: 'open' | 'saving' | 'done' = 'open'
  let timer: NodeJS.Timeout

  const close = () => {
    clearTimeout(timer)
    state = 'done'
    if (!win.isDestroyed()) win.close()
  }

  win.on('close', (event) => {
    if (state === 'done') return
    event.preventDefault()
    if (state === 'saving') return
    state = 'saving'
    timer = setTimeout(close, CLOSE_TIMEOUT_MS)
    win.webContents.send('before-close')
  })

  ipcMain.on('ready-to-close', async (_event, saved: unknown) => {
    if (state !== 'saving') return
    if (saved === true) {
      await pendingWrites()
      return close()
    }
    clearTimeout(timer)
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      message: 'Your last changes could not be saved.',
      detail: 'If you close now, they will be lost.',
      buttons: ['Keep open', 'Close without saving'],
      defaultId: 0,
      cancelId: 0
    })
    if (response === 1) close()
    else state = 'open'
  })
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 640,
    webPreferences: {
      preload: path.join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })

  win.webContents.on('will-navigate', (event) => {
    // The development server reloads the page by navigating to the same address.
    if (event.url === win.webContents.getURL()) return
    event.preventDefault()
    openInBrowser(event.url)
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    openInBrowser(url)
    return { action: 'deny' }
  })

  registerIpc(win)
  saveBeforeClose(win)
  keepUpToDate(win)

  const devUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL
  if (devUrl) void win.loadURL(devUrl)
  else void win.loadFile(path.join(import.meta.dirname, '../renderer/index.html'))
  return win
}

if (app.requestSingleInstanceLock()) {
  // Chromium handles the edit shortcuts itself on Windows, so no menu is needed for them.
  Menu.setApplicationMenu(null)
  app.on('window-all-closed', () => app.quit())
  void app.whenReady().then(async () => {
    if (await safeStorage.isAsyncEncryptionAvailable()) {
      useCipher({
        encrypt: (text) => safeStorage.encryptStringAsync(text),
        decrypt: async (bytes) => (await safeStorage.decryptStringAsync(bytes)).result
      })
    } else {
      const refuse = async () => {
        throw new Error('This computer cannot encrypt keys, so the key was not saved.')
      }
      useCipher({ encrypt: refuse, decrypt: refuse })
    }
    const win = createWindow()
    app.on('second-instance', () => {
      if (win.isDestroyed()) return
      if (win.isMinimized()) win.restore()
      win.focus()
    })
  })
} else {
  app.quit()
}
