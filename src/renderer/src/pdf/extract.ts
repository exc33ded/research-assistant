import { openPdf } from './load'
import { extractDocument } from './text'

export async function extractPdf(bytes: Uint8Array, paperId: string) {
  const task = openPdf(bytes)
  try {
    return await extractDocument(await task.promise, paperId)
  } finally {
    await task.destroy()
  }
}
