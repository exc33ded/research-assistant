// What Word, Excel, Google Docs and web pages put on the clipboard, as LaTeX that looks the same.
import { addressLatex, escapeText } from '../../../shared/latexText'
import { type Cell, isBalanced, newLabel, newTable, type Table, tableOf } from './floats'

const STYLES = ['textbf', 'emph', 'underline', 'texttt', 'textsuperscript', 'textsubscript'] as const
type Style = (typeof STYLES)[number]

/** Text that looks the same from start to end. */
interface Run {
  text: string
  styles: ReadonlySet<Style>
  href: string
  /** Is LaTeX already: a formula or a footnote. */
  latex?: boolean
}

type Part =
  | { kind: 'paragraph'; runs: Run[]; isCaption: boolean }
  | { kind: 'heading'; level: number; runs: Run[] }
  /** `depth` starts at 1. A second paragraph of an item is not `first`. */
  | { kind: 'item'; list: 'itemize' | 'enumerate'; depth: number; first: boolean; runs: Run[] }
  | { kind: 'code'; text: string }
  | { kind: 'formula'; latex: string }
  | { kind: 'table'; table: Table; caption: Run[] }

type Place =
  | { kind: 'paragraph'; isCaption?: boolean }
  | { kind: 'heading'; level: number }
  /** `isBegun` once some of its text was read. */
  | { kind: 'item'; list: 'itemize' | 'enumerate'; depth: number; isBegun: boolean }

const TAGS: Record<string, Style> = {
  B: 'textbf', STRONG: 'textbf', I: 'emph', EM: 'emph', CITE: 'emph', DFN: 'emph', VAR: 'emph', U: 'underline', INS: 'underline',
  CODE: 'texttt', KBD: 'texttt', SAMP: 'texttt', TT: 'texttt', SUP: 'textsuperscript', SUB: 'textsubscript'
}
const BLOCKS = /^(?:P|DIV|H[1-6]|LI|UL|OL|DL|DT|DD|BLOCKQUOTE|SECTION|ARTICLE|HEADER|FOOTER|MAIN|ASIDE|NAV|FIGURE|FIGCAPTION|HR|ADDRESS|TABLE|PRE|TR|FORM)$/
const SKIPPED = /^(?:SCRIPT|STYLE|HEAD|TITLE|META|LINK|TEMPLATE|SVG|BUTTON|SELECT|INPUT|TEXTAREA)$/i

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html')
/** Word writes its own settings here, which the browser does not know. */
const wordStyle = (element: Element) => element.getAttribute('style') ?? ''

function stylesOf(element: HTMLElement, outer: ReadonlySet<Style>): ReadonlySet<Style> {
  const styles = new Set(outer)
  const set = (style: Style, isOn: boolean) => (isOn ? styles.add(style) : styles.delete(style))
  if (TAGS[element.tagName]) styles.add(TAGS[element.tagName])
  const { fontWeight, fontStyle, textDecorationLine, textDecoration, verticalAlign } = element.style
  // Google Docs puts everything in a <b> that is not bold.
  if (fontWeight) set('textbf', fontWeight === 'bold' || Number(fontWeight) >= 600)
  if (fontStyle) set('emph', fontStyle === 'italic')
  if (/underline/.test(textDecorationLine || textDecoration) && !element.closest('a')) styles.add('underline')
  if (verticalAlign === 'super') styles.add('textsuperscript')
  if (verticalAlign === 'sub') styles.add('textsubscript')
  return styles
}

/** The LaTeX that a web page keeps beside a formula it shows. Null for anything else, '' for a formula without it. */
function formulaOf(element: Element): string | null {
  // Wikipedia shows a picture.
  if (element.tagName === 'IMG') return /^\{\\(?:display|text)style\s*([^]*)\}$/.exec(element.getAttribute('alt') ?? '')?.[1].trim() ?? null
  if (!element.matches('.katex, math, mjx-container')) return null
  const latex = element.querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? ''
  return latex.replace(/^\{\\(?:display|text)style\s*([^]*)\}$/, '$1').replace(/\s+/g, ' ').trim()
}
const isSafe = (latex: string) => !!latex && isBalanced(latex) && !/(?<!\\)[$%]|\\(?:begin|end)\{document\}/.test(latex)

/** Reads the page from top to bottom. Styles can be around several paragraphs there, which LaTeX does not allow. */
function partsOf(root: Element): Part[] {
  const parts: Part[] = []
  let runs: Run[] = []
  let place: Place = { kind: 'paragraph' }

  const flush = () => {
    if (runs.some(({ text }) => text.trim())) {
      if (place.kind === 'item') {
        const { list, depth, isBegun } = place
        parts.push({ kind: 'item', list, depth, first: !isBegun, runs })
        place.isBegun = true
      } else parts.push(place.kind === 'paragraph' ? { kind: 'paragraph', isCaption: !!place.isCaption, runs } : { ...place, runs })
    }
    runs = []
  }
  const within = (inner: Place, read: () => void) => {
    flush()
    const outer = place
    place = inner
    read()
    flush()
    place = outer
  }

  const readAll = (node: Node, styles: ReadonlySet<Style>, href: string, depth: number) => node.childNodes.forEach((child) => read(child, styles, href, depth))

  function read(node: Node, styles: ReadonlySet<Style>, href: string, depth: number) {
    const add = (text: string, latex = false) => void runs.push({ text, styles, href, latex })
    if (node.nodeType === Node.TEXT_NODE) return add(node.textContent!.replace(/[\s\u00a0]+/g, ' '))
    if (node.nodeType === Node.COMMENT_NODE) {
      // Word keeps a formula in a comment, and shows other programs a picture of it.
      const formula = /^\[if gte msEquation \d+\]>([^]*)<!\[endif\]$/.exec(node.textContent!)?.[1]
      return formula && add(parse(formula).body.textContent!.replace(/\s+/g, ' '))
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const element = node as HTMLElement
    const tag = element.tagName.toUpperCase()
    const word = wordStyle(element)
    // The number or bullet that Word draws itself.
    if (SKIPPED.test(tag) || /mso-list:\s*Ignore|mso-element:\s*(?:footnote|endnote)-list|display:\s*none/i.test(word)) return
    if (element.getAttribute('aria-hidden') === 'true' && !formulaOf(element)) return

    const formula = formulaOf(element)
    if (formula !== null) {
      if (!isSafe(formula)) return add(element.querySelector('semantics > :first-child')?.textContent ?? element.textContent ?? '')
      if (!element.closest('.katex-display, math[display="block"], mjx-container[display="true"]')) return add(`$${formula}$`, true)
      flush()
      return void parts.push({ kind: 'formula', latex: formula })
    }

    const note = /mso-(?:foot|end)note-id:\s*(\w+)/i.exec(word)?.[1]
    if (note) {
      if (/^#_(?:ftn|edn)ref/.test(element.getAttribute('href') ?? '')) return
      const text = [...element.ownerDocument.querySelectorAll(`[id="${note}"]`)].flatMap(partsOf).flatMap((part) => ('runs' in part ? [write(part.runs)] : []))
      return text.length ? add(`\\footnote{${text.join(' ')}}`, true) : undefined
    }

    const inner = element.style ? stylesOf(element, styles) : styles
    const address = tag === 'A' ? (element.getAttribute('href') ?? '') : ''
    const link = /^(?:https?|mailto):/i.test(address) ? address : href

    if (tag === 'BR') return add('\n', true)
    if (tag === 'TABLE') {
      const table = readHtmlTable(element as HTMLTableElement)
      if (!table) return within(place, () => readAll(element, inner, link, depth))
      const { caption } = element as HTMLTableElement
      flush()
      return void parts.push({ kind: 'table', table, caption: caption ? runsOf(caption) : [] })
    }
    if (tag === 'PRE') {
      flush()
      const text = element.textContent!.replace(/^\n|\s+$/g, '')
      return text && void parts.push({ kind: 'code', text })
    }
    const wordList = /mso-list:[^;]*level(\d)/i.exec(word)
    if (wordList) {
      const marker = element.querySelector('[style*="mso-list:Ignore" i], [style*="mso-list: Ignore" i]')?.textContent?.trim() ?? ''
      const list = /^\(?[\p{L}\p{N}]{1,5}[.)]/u.test(marker) ? 'enumerate' : 'itemize'
      if (!/^H[1-6]$/.test(tag)) return within({ kind: 'item', list, depth: Number(wordList[1]), isBegun: false }, () => readAll(element, inner, link, depth))
    }
    if (tag === 'UL' || tag === 'OL') return within(place, () => readAll(element, inner, link, depth + 1))
    if (tag === 'LI') {
      const list = element.parentElement?.tagName === 'OL' ? 'enumerate' : 'itemize'
      return within({ kind: 'item', list, depth: Math.max(1, depth), isBegun: false }, () => readAll(element, inner, link, depth))
    }
    const heading = /^H([1-6])$/.exec(tag)
    if (heading) return within({ kind: 'heading', level: Number(heading[1]) }, () => readAll(element, styles, '', depth))
    if (/\bMsoCaption\b/.test(element.className) || tag === 'FIGCAPTION') return within({ kind: 'paragraph', isCaption: true }, () => readAll(element, inner, link, depth))
    if (BLOCKS.test(tag)) return within(place, () => readAll(element, inner, link, depth))
    readAll(element, inner, link, depth)
  }

  readAll(root, new Set(), '', 0)
  flush()
  return parts
}

/** Everything in it as one line. */
const runsOf = (element: Element): Run[] =>
  partsOf(element).flatMap((part, i) => ('runs' in part ? [...(i ? [{ text: ' ', styles: new Set<Style>(), href: '' }] : []), ...part.runs] : []))

/** The LaTeX of one paragraph. */
function write(runs: Run[], without: Style[] = []): string {
  // Neighbours that look the same become one, so that no command is written twice.
  const joined: Run[] = []
  for (const run of runs) {
    const styles = new Set(STYLES.filter((style) => run.styles.has(style) && !without.includes(style)))
    const last = joined.at(-1)
    const isSame = last && !last.latex && !run.latex && last.href === run.href && [...styles].join() === [...last.styles].join()
    // One space is enough, also between two runs.
    const text = /(?:^|\s)$/.test(last?.text ?? '') && !run.latex ? run.text.replace(/^ +/, '') : run.text
    if (isSame) last.text += text
    else if (text) joined.push({ ...run, text, styles })
  }
  let latex = ''
  for (const { text, styles, href, latex: isLatex } of joined) {
    if (text === '\n') latex = `${latex.trimEnd()} \\\\\n`
    else if (isLatex) latex += text
    else {
      // Spaces stay outside the commands.
      const [, start, inner, end] = /^(\s*)([^]*?)(\s*)$/.exec(text)!
      if (!inner) latex += text
      else {
        const styled = [...styles].reduceRight((content, style) => `\\${style}{${content}}`, escapeText(inner, latex + start))
        latex += start + (href ? `\\href{${addressLatex(href)}}{${styled}}` : styled) + end
      }
    }
  }
  return latex.trim().replace(/(?:\s*\\\\)+$/, '').replace(/^(?:\\\\\s*)+/, '')
}

const plainOf = (runs: Run[]) => runs.map(({ text }) => text).join('').replace(/\s+/g, ' ').trim()

function cellOf(element: Element): Cell {
  const runs = runsOf(element)
  const text = plainOf(runs)
  const bold = !!text && runs.every((run) => !run.text.trim() || run.styles.has('textbf'))
  // What would be another word without its command, such as x². The rest is plain text, which is easier to change.
  const needsLatex = runs.some((run) => run.latex || run.styles.has('textsuperscript') || run.styles.has('textsubscript'))
  return needsLatex ? { text: write(runs.map((run) => ({ ...run, href: '' }))).replace(/\s*\\\\\n/g, ' '), bold: false, latex: true } : { text, bold, latex: false }
}

export const NUMBER = /^[<>≤≥~≈±+\-−–]?\s*[$€£]?\d[\d.,\s]*(?:\s*(?:±|\+\/-)\s*[\d.,]+)?\s*(?:%|[a-zA-Z*†‡]{0,2})$/

/** Null for one cell, and for a table that only arranges a page. */
function readHtmlTable(element: HTMLTableElement): Table | null {
  if (element.querySelector('table')) return null
  const rows: Cell[][] = []
  const sides: string[][] = []
  const EMPTY = { text: '', bold: false, latex: false }
  ;[...element.rows].forEach((row, r) => {
    let c = 0
    for (const cell of row.cells) {
      while (rows[r]?.[c]) c++
      // The text of a merged cell goes in its first one.
      for (let down = 0; down < Math.min(cell.rowSpan || 1, element.rows.length - r); down++) {
        for (let right = 0; right < Math.min(cell.colSpan, 50); right++) (rows[r + down] ??= [])[c + right] = EMPTY
      }
      rows[r][c] = cellOf(cell)
      const aligned = [cell, ...cell.querySelectorAll<HTMLElement>('[align], [style*="text-align"]')].map((e) => e.style.textAlign || e.getAttribute('align')).find(Boolean)
      if (r > 0) (sides[c] ??= []).push(aligned === 'right' || (!aligned && NUMBER.test(rows[r][c].text)) ? 'r' : aligned === 'center' ? 'c' : rows[r][c].text ? 'l' : '')
    }
  })
  const width = Math.max(0, ...rows.map((cells) => cells?.length ?? 0))
  const full = rows.filter(Boolean).map((cells) => Array.from({ length: width }, (_, c) => cells[c] ?? EMPTY)).filter((cells) => cells.some(({ text }) => text))
  if (full.length * width < 2) return null
  // The side that all cells with text share.
  return tableOf(full, Array.from({ length: width }, (_, c) => [...new Set(sides[c]?.filter(Boolean))]).map((all) => (all.length === 1 ? all[0] : 'l')))
}

/** The table that was copied, when nothing else was. */
export function tableIn(html: string): { table: Table; caption: string } | null {
  if (!/<table/i.test(html)) return null
  const parts = partsOf(parse(html).body)
  const [only] = parts
  return parts.length === 1 && only.kind === 'table' ? { table: only.table, caption: write(only.caption) } : null
}

const isTableCaption = (part?: Part): part is Extract<Part, { kind: 'paragraph' }> => part?.kind === 'paragraph' && part.isCaption && !/^fig/i.test(plainOf(part.runs))

const HEADINGS = ['section', 'subsection', 'subsubsection']

/** Null when the text has nothing that plain text would lose. `tex` is the draft it goes into. */
export function latexIn(html: string, tex: string): string | null {
  // Code from an editor such as VS Code is plain text with colors.
  if (!html || /^(?:\s|<!--StartFragment-->|<\/?(?:html|body|meta)[^>]*>)*<div[^>]*white-space:\s*pre;/i.test(html)) return null
  const all = partsOf(parse(html).body)
  const isPlain = all.every((part) => part.kind === 'paragraph' && part.runs.every(({ styles, href, latex }) => !styles.size && !href && !latex))
  if (isPlain) return null
  // The highest heading that was copied becomes a section.
  const top = Math.min(...all.map((part) => (part.kind === 'heading' ? part.level : 9)))

  let latex = ''
  const lists: string[] = []
  const closeLists = (depth: number) => {
    while (lists.length > depth) latex += `\n\\end{${lists.pop()}}`
  }
  const alone = (text: string) => {
    closeLists(0)
    latex += (latex && '\n\n') + text
  }
  all.forEach((part, i) => {
    if (part.kind === 'item') {
      const text = write(part.runs)
      if (!part.first) return lists.length ? void (latex += `\n\n${text}`) : alone(text)
      // LaTeX allows four levels.
      const depth = Math.min(part.depth, lists.length + 1, 4)
      closeLists(depth)
      if (lists.length === depth && lists[depth - 1] !== part.list) closeLists(depth - 1)
      if (lists.length < depth) {
        latex += `${latex && (lists.length ? '\n' : '\n\n')}\\begin{${part.list}}`
        lists.push(part.list)
      }
      latex += `\n\\item ${text.replace(/^\[/, '{[}')}`
    } else if (part.kind === 'heading') {
      // LaTeX numbers them itself.
      const text = write(part.runs, ['textbf', 'underline']).replace(/^\d+(?:\.\d+)*\.\s+|^\d+(?:\.\d+)+\s+/, '').replace(/\s*\\\\\n/g, ' ')
      if (text) alone(`\\${HEADINGS[Math.min(part.level - top, 2)]}{${text}}`)
    } else if (part.kind === 'code') alone(`\\begin{verbatim}\n${part.text.replaceAll('\\end{verbatim}', '\\end {verbatim}')}\n\\end{verbatim}`)
    else if (part.kind === 'formula') alone(`\\begin{equation}\n${part.latex}\n\\end{equation}`)
    else if (part.kind === 'table') {
      // Word has the caption in a paragraph of its own.
      const beside = [all[i - 1], all[i + 1]].find(isTableCaption)
      const caption = part.caption.length || !beside ? part.caption : beside.runs
      alone(newTable(part.table, newLabel(tex + latex, 'tab'), withoutNumber(write(caption))))
    } else if (!(isTableCaption(part) && [all[i - 1], all[i + 1]].some((other) => other?.kind === 'table' && !other.caption.length))) alone(write(part.runs))
  })
  closeLists(0)
  return latex
}

const withoutNumber = (caption: string) => caption.replace(/^(?:Table|Figure)\s+\d+\s*[.:]?\s*/i, '')
