import { app, type BrowserWindow, ipcMain } from 'electron'
import updater from 'electron-updater'
import type { UpdateStatus } from '../shared/types.ts'

/** Looks on GitHub at each start, downloads a newer version, and installs it when the app closes. */
export function keepUpToDate(win: BrowserWindow): void {
  const { autoUpdater } = updater
  let status: UpdateStatus = { version: app.getVersion(), state: 'idle' }

  function set(changes: Partial<UpdateStatus>): void {
    status = { ...status, ...changes }
    if (!win.isDestroyed()) win.webContents.send('update', status)
  }

  async function check(): Promise<void> {
    if (['checking', 'downloading', 'ready'].includes(status.state)) return
    set({ state: 'checking' })
    try {
      const found = await autoUpdater.checkForUpdates()
      if (!found?.isUpdateAvailable) return set({ state: 'latest' })
      set({ state: 'downloading', next: found.updateInfo.version, percent: 0 })
      await found.downloadPromise
      set({ state: 'ready' })
    } catch (error) {
      console.error(error)
      set({ state: 'failed' })
    }
  }

  // Without a listener, a failed check would be thrown a second time.
  autoUpdater.on('error', () => {})
  autoUpdater.on('download-progress', ({ percent }) => set({ percent: Math.floor(percent) }))

  ipcMain.handle('updateStatus', () => status)
  ipcMain.handle('checkForUpdate', check)
  ipcMain.handle('restartToUpdate', () => {
    if (status.state !== 'ready') return
    // Closing saves the draft first, and the user can still stop it when that fails.
    win.once('closed', () => autoUpdater.quitAndInstall(true, true))
    win.close()
  })
  if (app.isPackaged) void check()
}
