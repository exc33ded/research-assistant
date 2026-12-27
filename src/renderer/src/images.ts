// Images of a project: shows them, and prepares new ones for LaTeX.
import { openPdf } from './pdf/load'

/** The first page of a PDF as a picture. */
async function drawPdf(bytes: Uint8Array): Promise<Blob> {
  const task = openPdf(bytes)
  try {
    const page = await (await task.promise).getPage(1)
    const { width } = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: 1400 / width })
    const canvas = document.createElement('canvas')
    canvas.width = viewport.width
    canvas.height = viewport.height
    await page.render({ canvas, viewport }).promise
    return await toBlob(canvas)
  } finally {
    void task.destroy()
  }
}

const toBlob = (canvas: HTMLCanvasElement, type = 'image/png') =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The image could not be read.'))), type, 0.92))

const isPdf = (bytes: Uint8Array) => String.fromCharCode(...bytes.subarray(0, 4)) === '%PDF'

/** The address of an image that the page can show. */
export const urlOf = async (bytes: Uint8Array): Promise<string> =>
  URL.createObjectURL(isPdf(bytes) ? await drawPdf(bytes) : new Blob([bytes as Uint8Array<ArrayBuffer>]))

/** Looks for the images of a project. An image that was found is given at once the next time. */
export function imageUrls(dir: string) {
  const known = new Map<string, string>()
  return (files: string[]): string | null | Promise<string | null> => {
    const found = files.find((file) => known.has(file))
    if (found) return known.get(found)!
    return (async () => {
      for (const file of files) {
        const bytes = await window.api.readImage(dir, file)
        if (!bytes) continue
        const url = known.get(file) ?? (await urlOf(bytes))
        known.set(file, url)
        return url
      }
      return null
    })()
  }
}

/** Whether a photo has a note that says which side is up. LaTeX ignores it, and would print the photo on its side. */
export function isTurned(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  try {
    let at = 2
    while (view.getUint16(at) !== 0xffe1) {
      if (view.getUint8(at) !== 0xff || view.getUint16(at) === 0xffda) return false
      at += 2 + view.getUint16(at + 2)
    }
    const start = at + 10
    const isLittle = view.getUint16(start) === 0x4949
    const list = start + view.getUint32(start + 4, isLittle)
    for (let i = 0; i < view.getUint16(list, isLittle); i++) {
      const entry = list + 2 + i * 12
      if (view.getUint16(entry, isLittle) === 0x0112) return view.getUint16(entry + 8, isLittle) > 1
    }
  } catch {
    // It ends too early, so there is no such note.
  }
  return false
}

/** The bytes of an image in a form that LaTeX can use. Others, such as WebP and SVG, become a PNG. */
export async function forLatex(file: File): Promise<Uint8Array> {
  const unreadable = () => {
    throw new Error(`${file.name} is not an image that can be read here. Use a PNG, JPEG or PDF.`)
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (isPdf(bytes)) return bytes
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode().catch(unreadable)
    const isPhoto = file.type === 'image/jpeg'
    if (file.type === 'image/png' || (isPhoto && !isTurned(bytes))) return bytes
    // A drawing without a size of its own has no pixels yet.
    const scale = file.type === 'image/svg+xml' ? Math.max(1, 1600 / (image.naturalWidth || 1600)) : 1
    const canvas = document.createElement('canvas')
    canvas.width = (image.naturalWidth || 1600) * scale
    canvas.height = (image.naturalHeight || 1000) * scale
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
    return new Uint8Array(await (await toBlob(canvas, isPhoto ? 'image/jpeg' : 'image/png')).arrayBuffer())
  } finally {
    URL.revokeObjectURL(url)
  }
}
