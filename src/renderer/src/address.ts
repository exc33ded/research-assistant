/** The open project is in the address, as in `/#/My paper`. After `#`, so that it also works for a page that is opened as a file. */

export const folderOf = (dir: string) => dir.split(/[\\/]/).pop()!

/** Empty on the page with all projects. */
export function folderInAddress(): string {
  try {
    return decodeURIComponent(location.hash.replace(/^#\/?/, ''))
  } catch {
    return ''
  }
}

/** Null stands for the page with all projects. */
export function putInAddress(dir: string | null) {
  const folder = dir === null ? '' : folderOf(dir)
  if (folder === folderInAddress()) return
  history.pushState(null, '', folder ? `#/${encodeURIComponent(folder)}` : location.pathname)
}
