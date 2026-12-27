import type { Api, UpdateStatus } from '../shared/types'

declare global {
  interface Window {
    api: Api & {
      /**
       * Runs before the window closes. If it fails, the user is asked before anything is lost.
       * Returns a function that removes the callback.
       */
      onBeforeClose(callback: () => Promise<void>): () => void
      /** Only in the desktop app. */
      updates?: {
        status(): Promise<UpdateStatus>
        check(): Promise<void>
        /** Saves, installs the new version and opens it. */
        restart(): Promise<void>
        onChange(callback: (status: UpdateStatus) => void): () => void
      }
    }
  }
}
