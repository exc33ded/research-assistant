import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import type { Passage } from '../../../shared/types'
import { splitPassages } from './passages'

type TextItems = Awaited<ReturnType<PDFPageProxy['getTextContent']>>['items']

/** Fewer letters per page than this means a scan, perhaps with a stamp or page numbers on it. */
const MIN_LETTERS_PER_PAGE = 50

export async function extractDocument(doc: PDFDocumentProxy, paperId: string) {
  const raw: string[] = []
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n)
    raw.push(tidy(pageText((await page.getTextContent()).items)))
  }
  const pages = joinHyphenated(raw)
  const { info } = await doc.getMetadata()
  const letters = pages.join('').match(/\p{L}/gu)?.length ?? 0
  const searchable = letters >= MIN_LETTERS_PER_PAGE * doc.numPages
  const passages: Passage[] = searchable ? splitPassages(pages, paperId) : []
  return {
    passages,
    firstPagesText: pages.slice(0, 2).join('\n'),
    metadataTitle: ((info as { Title?: string }).Title ?? '').trim(),
    pageCount: doc.numPages,
    searchable
  }
}

/** pdf.js already returns columns in reading order and spaces as items, but misses some line ends. */
function pageText(items: TextItems): string {
  let text = ''
  let y = 0
  for (const item of items) {
    if (!('str' in item)) continue
    if (item.str.trim()) {
      const itemY = item.transform[5]
      if (text && !text.endsWith('\n') && Math.abs(itemY - y) > item.height) text += '\n'
      y = itemY
    }
    text += item.str
    if (item.hasEOL) text += '\n'
  }
  return text
}

const expandLigatures = (text: string) => text.replace(/[ﬀ-ﬆ]/g, (c) => c.normalize('NFKC'))

function tidy(text: string): string {
  return expandLigatures(text)
    .replace(/\u00AD(?=\s*\n)|[\u2010\u2011]/g, '-')
    .replace(/\u00AD/g, '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n[ \n]*/g, '\n')
    .trim()
}

// "pre- and post-training" is not a split word.
const SPLIT_WORD = /((?:[\p{L}\p{N}]+-)*)([\p{L}\p{N}]+)-\n(?!(?:and|or)\b)([\p{L}\p{N}]+)(\S*)\s?/gu

/**
 * Joins words split across lines. Whether the hyphen belongs to the word (fine-/tuned) or only to
 * the line break (represen-/tation) is decided by how the paper writes it elsewhere.
 */
function joinHyphenated(pages: string[]): string[] {
  const counts = new Map<string, number>()
  const add = (word: string) => counts.set(word, (counts.get(word) ?? 0) + 1)
  for (const page of pages) {
    const unbroken = page.toLowerCase().replace(SPLIT_WORD, ' ')
    for (const [word, next] of unbroken.matchAll(/[\p{L}\p{N}]+(?=(-[\p{L}\p{N}]+)?)/gu)) {
      add(word)
      if (next) add(word + next)
    }
  }
  const count = (word: string) => counts.get(word.toLowerCase()) ?? 0

  return pages.map((page) =>
    page.replace(SPLIT_WORD, (original, before: string, left: string, right: string, rest: string) => {
      const joined = count(left + right)
      const hyphenated = count(`${left}-${right}`)
      // A number here is usually a footnote or page number that follows the column.
      if (/^\p{N}/u.test(right) && !hyphenated) return original
      // Two words of their own, but not "in-directly".
      const compound = before !== '' || /^\p{Lu}/u.test(right) || (left.length > 2 && count(left) > 0 && count(right) > 0)
      const keep = joined === hyphenated ? compound : hyphenated > joined
      return `${before}${left}${keep ? '-' : ''}${right}${rest}\n`
    })
  )
}

const matchKey = (text: string) => expandLigatures(text).toLowerCase().replace(/[\s\u00AD\u2010\u2011-]/g, '')

/**
 * Finds a passage in the text pieces of a page, ignoring everything extraction may have changed:
 * line breaks, spaces, hyphens and ligatures. Offsets are within the piece; `end` is exclusive.
 */
export function locate(pieces: string[], wanted: string) {
  let key = ''
  const positions: { piece: number; start: number; end: number }[] = []
  pieces.forEach((text, piece) => {
    let start = 0
    for (const char of text) {
      const end = start + char.length
      const charKey = matchKey(char)
      key += charKey
      for (let i = 0; i < charKey.length; i++) positions.push({ piece, start, end })
      start = end
    }
  })
  const wantedKey = matchKey(wanted)
  const at = wantedKey ? key.indexOf(wantedKey) : -1
  if (at < 0) return null
  const first = positions[at]
  const last = positions[at + wantedKey.length - 1]
  return { start: { piece: first.piece, offset: first.start }, end: { piece: last.piece, offset: last.end } }
}
