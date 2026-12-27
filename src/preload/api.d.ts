import type { Api } from '../shared/types'

declare global {
  interface Window {
    api: Api & {
      /**
       * Runs before the window closes. If it fails, the user is asked before anything is lost.
       * Returns a function that removes the callback.
       */
      onBeforeClose(callback: () => Promise<void>): () => void
    }
  }
}
