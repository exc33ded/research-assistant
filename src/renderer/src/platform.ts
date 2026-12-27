import { webApi } from './webApi'

/** Electron provides window.api before the page loads; a browser does not. */
export const inBrowser = !window.api
if (inBrowser) window.api = webApi
