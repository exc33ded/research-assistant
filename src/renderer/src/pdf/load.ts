import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = workerUrl

/** The caller must destroy the returned task. pdf.js takes ownership of its data, so it gets a copy. */
export const openPdf = (bytes: Uint8Array) => getDocument({ data: bytes.slice() })
