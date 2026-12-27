// What a LaTeX draft looks like without its commands, for the Text view. Does not depend on the editor.
import { accented, isAccent, SYMBOL_OF, SYMBOLS } from '../../../shared/latexText'
import { COUNTS, LABELS, type ListSettings, printLabel, readSettings } from '../../../shared/lists'
import { type Citation, findCitations, isFullCitation } from './latex'
import { captionIn, DISPLAYED, endOfArguments, HIDDEN } from './sentences'

type Span = [from: number, to: number]

/** A part of the draft that is not shown as it is written. */
export interface Piece {
  from: number
  to: number
  /** Shown instead. */
  text?: string
  class?: string
  /** A formula within a line, without its dollar signs. */
  formula?: { latex: string; display: boolean }
  citation?: true
  /** Where the cursor goes when it looks the same on both sides. Without it, the cursor can be on either side. */
  rest?: 'left' | 'right'
}

/** A command or environment with text inside. Its two ends are only deleted together. */
export interface Pair {
  name: string
  /**
   * `inline` is a style within a line. `group` can hold anything, such as a footnote. A `caption` has its figure or table around it.
   * A `term` is what an item of a `description` list explains.
   */
  kind: 'inline' | 'group' | 'heading' | 'caption' | 'term' | 'list' | 'environment' | 'comment'
  open: Span
  close: Span
  /** Where the `\item`s of a list are. The first belongs to `open`. */
  items: Span[]
}

/** Something that is shown between the lines and not edited there. */
export interface Block {
  kind: 'formula' | 'card' | 'references'
  from: number
  to: number
  name: string
  /** For example "Figure 2". */
  title: string
}

/** A figure or table with a caption, which is a line of text. The rest is shown above or below it. */
export interface Float {
  from: number
  to: number
  name: string
  title: string
  isAbove: boolean
}

/** The end of a line on the screen. Other line ends in the draft are shown as spaces, or not at all. */
export interface Break {
  at: number
  /** Includes the empty lines before and the indentation after. */
  from: number
  to: number
  /** It cannot be removed, since a heading, a list or something similar is next to it. */
  wall: boolean
}

export interface Layout {
  citations: Citation[]
  pieces: Piece[]
  pairs: Pair[]
  blocks: Block[]
  floats: Float[]
  breaks: Break[]
  styles: { from: number; to: number; class: string }[]
  lines: { from: number; to: number; class: string }[]
  labels: { at: number; text: string }[]
  placeholders: { at: number; text: string }[]
  /** The title and authors, in the order of the draft. */
  fields: Span[]
  /** Everything after the title. */
  body: Span
  /** The parts every draft needs, which are never deleted here. */
  fixed: Span[]
  /** Text next to these needs a line of its own. */
  blockStarts: Set<number>
  blockEnds: Set<number>
  startingAt: Map<number, Piece>
  endingAt: Map<number, Piece>
}

export const HEADINGS = ['section', 'subsection', 'subsubsection']
const LISTS = new Set(Object.keys(LABELS))
const STYLES: Record<string, string> = {
  textbf: 'bold', emph: 'italic', textit: 'italic', textsl: 'italic', underline: 'underline', texttt: 'code', textsc: 'caps',
  textsuperscript: 'super', textsubscript: 'sub', textrm: '', textsf: '', textup: '', textnormal: '', mbox: '',
  paragraph: 'bold', subparagraph: 'bold',
}
/** Environments that only place their text. Without one, LaTeX makes both sides of the text straight. */
export const ALIGNMENTS = ['flushleft', 'center', 'flushright']
export const NOTES = new Set(['footnote', 'footnotetext', 'thanks'])
const NOT_PRINTED = new Set(
  ('label noindent centering maketitle vspace hspace vfill hfill smallskip medskip bigskip index pagenumbering pagestyle ' +
    'thispagestyle setlength addtolength setcounter protect sloppy nocite phantomsection').split(' '),
)
/** Commands that take a place in the paper without being text. */
const MARKERS: Record<string, string> = {
  newpage: 'Page break', clearpage: 'Page break', pagebreak: 'Page break', tableofcontents: 'Table of contents',
  listoffigures: 'List of figures', listoftables: 'List of tables', appendix: 'Appendix starts here',
}
const REFERENCES = new Set(['ref', 'eqref', 'autoref', 'cref', 'Cref', 'pageref', 'nameref'])
const CARD_TITLES: Record<string, string> = {
  figure: 'Figure', wrapfigure: 'Figure', table: 'Table', longtable: 'Table', tabular: 'Table', tabularx: 'Table',
  algorithm: 'Algorithm', algorithmic: 'Algorithm', tikzpicture: 'Drawing', comment: 'Left out of the paper',
}
const FORMULA_NAMES = /^(?:equation|align|gather|multline|eqnarray|flalign|alignat)$/

const TOKEN = new RegExp(
  [
    String.raw`(?<space>[ \t]*\n\s*)`,
    '(?<comment>%.*)',
    String.raw`\\begin\{(?<card>(?:${HIDDEN})\*?)\}[^]*?\\end\{\k<card>\}`,
    String.raw`(?<display>\\begin\{(?<math>(?:${DISPLAYED})\*?)\}[^]*?\\end\{\k<math>\}|\\\[[^]*?\\\]|\$\$[^]*?\$\$)`,
    String.raw`(?<formula>\\\([^]*?\\\)|\$(?:\\[^]|[^$\\\n]|\n(?![ \t]*\n))+\$)`,
    String.raw`\\begin\s*\{(?<begin>[^{}]*)\}`,
    String.raw`\\end\s*\{(?<end>[^{}]*)\}`,
    String.raw`\\(?<command>[a-zA-Z]+\*?|[^])`,
    "(?<mark>---?|``|''|`|~)",
    '(?<brace>[{}])',
    String.raw`(?<bracket>\])`,
  ].join('|'),
  'g',
)
const LINE_BREAK = '↵'
const MARKS: Record<string, string> = { '---': '—', '--': '–', '``': '“', "''": '”', '`': '‘', '~': '\u00a0' }

const matchAt = (pattern: RegExp, text: string, at: number) => {
  pattern.lastIndex = at
  return pattern.exec(text)
}
/** Whether nothing else is on the line after `at`. */
const endsLine = (tex: string, at: number) => matchAt(/[ \t]*(?:\n|$)/y, tex, at) !== null

/** The end of the text in brackets that starts at `from`, or -1. As in LaTeX, a `]` in braces does not count. */
function endOfBrackets(tex: string, from: number): number {
  let depth = 0
  for (const { 0: found, index } of tex.slice(from, from + 1000).matchAll(/\\(?:item|begin|end)(?![a-zA-Z])|\\[^]|\n[ \t]*\n|[{}\]]/g)) {
    if (found === ']' && depth === 0) return from + index
    if (found === '{') depth++
    else if ((found === '}' && --depth < 0) || /^\n|^\\[a-z]{3}/.test(found)) return -1
  }
  return -1
}

/** What `\begin{enumerate}[…]` starts with, and its settings. */
export function listStart(source: string): { length: number; name: string; settings: string } {
  const [all, name, settings = ''] = /^\\begin\s*\{([^{}]*)\}(?:\s*\[((?:[^[\]{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\])?/.exec(source)!
  return { length: all.length, name, settings }
}

/** Without the parts that only LaTeX needs. */
export const formulaBody = (latex: string) =>
  latex
    .replace(/^(?:\$\$|\\\[|\\\(|\$)|(?:\$\$|\\\]|\\\)|\$)$/g, '')
    .replace(/\\(?:begin|end)\{(?:equation|displaymath|math)\*?\}|\\label\{[^{}]*\}|\\(?:nonumber|notag)\b/g, '')
    .trim()

/** The text of a caption or something as short, without citations. */
export const plain = (latex: string) => visibleText(latex, layoutOf(latex), 0, latex.length, () => '')

export function visibleText(tex: string, layout: Layout, start: number, end: number, cite: (keys: string[]) => string): string {
  const inside = <T extends { from: number; to: number }>(all: T[]) => all.filter(({ from, to }) => start <= from && to <= end)
  const pieces = inside(layout.pieces)
  const breaks = inside(layout.breaks.map(({ at }) => ({ from: at, to: at + 1 })))
  const shown = [
    ...pieces.map(({ from, to, text, formula, citation }) => ({
      from,
      to,
      text: citation ? cite(findCitations(tex.slice(from, to))[0].keys.map(({ key }) => key)) : (formula?.latex ?? (text === LINE_BREAK ? '' : text) ?? ''),
    })),
    ...breaks.map((line) => ({ ...line, text: '\n' })),
  ].sort((a, b) => a.from - b.from)
  let result = ''
  let done = start
  for (const { from, to, text } of shown) {
    result += tex.slice(done, from) + text
    done = to
  }
  return result + tex.slice(done, end)
}

interface Open {
  kind: Pair['kind'] | 'field'
  name: string
  piece: Piece
  class?: string
  items: Span[]
  list?: {
    settings: ListSettings
    /** How deep it is in lists of its own kind, from 0. */
    depth: number
    /** Of the last item. */
    number: number
    /** What a reference to an item starts with, as in 2(b)iii, and what one to an item within it does. */
    outer: string
    inner: string
    /** What a label meant before the list. */
    before: { kind: string; number: string }
  }
}

export function layoutOf(tex: string): Layout {
  const citations = findCitations(tex)
  const layout: Layout = {
    citations, pieces: [], pairs: [], blocks: [], floats: [], breaks: [], styles: [], lines: [], labels: [], placeholders: [], fields: [], fixed: [], body: [0, tex.length],
    blockStarts: new Set(), blockEnds: new Set(), startingAt: new Map(), endingAt: new Map(),
  }
  const { pieces, pairs, blocks, floats, breaks, styles, lines, labels, placeholders, fields, fixed, blockStarts, blockEnds } = layout
  const counters: Record<string, number> = {}
  const numbers = new Map<string, { kind: string; number: string }>()
  const references: { piece: Piece; command: string; key: string }[] = []
  let current = { kind: '', number: '' }
  let stack: Open[] = []
  /** The last number of the numbered lists on each level. */
  const listNumbers: number[] = []
  /** Line ends that wait for what follows them. */
  let space: Span | null = null
  /** What comes next starts on a new line. */
  let afterBlock = false
  let afterCard = false

  const add = (from: number, to: number, look: Omit<Piece, 'from' | 'to'>): Piece => {
    const piece = { from, to, ...look }
    if (to > from) pieces.push(piece)
    return piece
  }
  const hide = (from: number, to: number, rest: 'left' | 'right' = 'left') => add(from, to, { rest })
  /** LaTeX that has no other form here is shown as it is, in one piece. */
  const raw = (from: number, to: number) => {
    const source = tex.slice(from, to).replace(/\s+/g, ' ')
    return add(from, to, { text: source.length > 60 ? `${source.slice(0, 60)}…` : source, class: 'raw' })
  }
  const count = (counter: string) => (counters[counter] = (counters[counter] ?? 0) + 1)
  const nameLabel = (key: string) => numbers.set(key, current)

  /** Decides how the line ends before `next` are shown. */
  function settle(next: 'text' | 'block' | 'card' | 'end') {
    if (!space) return
    const [gap, to] = space
    space = null
    const ends = [...tex.slice(gap, to).matchAll(/\n/g)].map(({ index }) => gap + index)
    // A space at the end of a line stays visible, since the user may have just typed it.
    const from = afterBlock ? gap : ends[0]
    const isCard = next === 'card' || next === 'end'
    if (ends.length === 1 && !isCard && next !== 'block' && !afterBlock) return add(from, to, { text: ' ' })

    // Two line ends start a paragraph, so each further two are an empty one.
    let shown = ends.filter((_, i) => (i > 0 || ends.length === 1) && (ends.length - 1 - i) % 2 === 0)
    // After a card there is always a line to write on.
    if (isCard && !afterCard) shown = shown.slice(0, -1)
    let done = from
    for (const at of shown) {
      hide(done, at)
      const last = at === shown.at(-1) && at === ends.at(-1)
      breaks.push({
        at,
        from: done,
        to: last ? to : at + 1,
        wall: (done === from && afterBlock && pieces.at(-1)?.text !== LINE_BREAK) || (last && next !== 'text'),
      })
      done = at + 1
    }
    hide(done, to, done === from || (isCard && !afterCard) ? 'left' : 'right')
  }
  function text() {
    settle('text')
    afterBlock = afterCard = false
  }
  function startBlock(at: number) {
    settle('block')
    blockStarts.add(at)
    afterBlock = afterCard = false
  }
  function endBlock(at: number) {
    blockEnds.add(at)
    afterBlock = true
    afterCard = false
  }
  function card(block: Block, isLast = false) {
    settle(isLast ? 'end' : 'card')
    blockStarts.add(block.from)
    hide(block.from, block.to)
    if (!isLast) blocks.push(block)
    endBlock(block.to)
    afterCard = !isLast && block.kind !== 'references'
  }
  function open(kind: Open['kind'], name: string, piece: Piece, style?: string) {
    stack.push({ kind, name, piece, class: style, items: [] })
  }
  /** Something that was never closed is shown as it is. */
  function abandon({ piece }: Open) {
    Object.assign(piece, { rest: undefined, class: 'raw', text: tex.slice(piece.from, piece.to).trim() })
  }

  function closeBrace(at: number): number | void {
    const top = stack.at(-1)
    if (!top || top.kind === 'list' || top.kind === 'environment' || top.kind === 'term') return void raw(at, at + 1)
    stack.pop()
    const { kind, name, piece } = top
    if (kind === 'caption') {
      const { to } = floats.at(-1)!
      hide(at, to)
      pairs.push({ name, kind, open: [piece.from, piece.to], close: [at, to], items: [] })
      lines.push({ from: piece.to, to: at, class: 'caption' })
      if (!tex.slice(piece.to, at).replace(/\\label\{[^{}]*\}/, '').trim()) placeholders.push({ at: piece.to, text: 'Write a caption' })
      endBlock(to)
      return to
    }
    const isNote = NOTES.has(name)
    add(at, at + 1, isNote ? { text: ']', class: 'note-mark' } : { rest: 'left' })
    if (top.class) styles.push({ from: piece.to, to: at, class: top.class })
    if (kind === 'field') return
    pairs.push({ name, kind, open: [piece.from, piece.to], close: [at, at + 1], items: [] })
    if (kind !== 'heading') return
    lines.push({ from: piece.to, to: at, class: `heading ${name.replace('*', '')}` })
    if (!tex.slice(piece.to, at).trim()) placeholders.push({ at: piece.to, text: 'Heading' })
    endBlock(at + 1)
  }

  function openEnvironment(name: string, from: number, end: number) {
    startBlock(from)
    const to = endOfArguments(tex, end)
    if (LISTS.has(name)) {
      const item = matchAt(/\s*\\item(?![a-zA-Z])/y, tex, to)
      if (!item) return void raw(from, to)
      const depth = stack.filter(({ kind }) => kind === 'list').length + 1
      const piece: Piece = { from, to }
      pieces.push(piece)
      const settings = readSettings(listStart(tex.slice(from, to)).settings)
      const same = stack.filter((other) => other.kind === 'list' && other.name === name)
      const number = settings.start !== undefined ? settings.start - 1 : settings.isResumed ? (listNumbers[same.length] ?? 0) : 0
      const outer = settings.label ? '' : (same.at(-1)?.list!.inner ?? '')
      open('list', name, piece, `list depth-${Math.min(depth, 4)}`)
      stack.at(-1)!.list = { settings, depth: Math.min(same.length, 3), number, outer, inner: '', before: current }
      return readItem(from, to + item[0].length)
    }
    const [gap] = matchAt(/\s*/y, tex, to)!
    // An empty one keeps the line that its text will be on.
    const isEmpty = tex.startsWith(`\\end{${name}}`, to + gap.length) && gap.split('\n').length > 2
    const start = to + (isEmpty ? gap.indexOf('\n') + 1 : gap.length)
    open('environment', name, hide(from, start, 'right'), name === 'abstract' || ALIGNMENTS.includes(name) ? name : 'inset')
    const title = /^\s*\[([^\]]*)\]/.exec(tex.slice(end, to))?.[1]
    if (!/^(?:quot|center|flush|verse|document)/.test(name)) {
      labels.push({ at: from, text: name[0]?.toUpperCase() + name.slice(1).replace('*', '') + (title ? ` (${title})` : '') })
    }
    return start
  }
  /** Reads what follows `\item` at `end`, and returns where the text of the item starts. */
  function readItem(from: number, end: number): number {
    const { piece, items, name, list } = stack.at(-1)!
    const blank = (at: number) => at + matchAt(/[ \t]*(?:\n[ \t]*(?=[^\s\\%]))?/y, tex, at)![0].length
    const bracket = end + matchAt(/[ \t]*/y, tex, end)![0].length
    const close = tex[bracket] === '[' ? endOfBrackets(tex, bracket + 1) : -1
    const isTerm = close >= 0 && name === 'description'
    const to = isTerm ? bracket : blank(close < 0 ? end : close + 1)
    const { settings, depth } = list!
    const label = settings.label ?? LABELS[name][depth]
    let text = close < 0 ? label : isTerm ? '' : tex.slice(bracket + 1, close)
    // As in LaTeX, an item with its own label is not counted.
    if (name === 'enumerate' && close < 0) {
      const number = (listNumbers[depth] = ++list!.number)
      let own = ''
      text = printLabel(label, (count) => (own = COUNTS[count](number)))
      if (settings.label) own = text
      current = { kind: 'Item', number: list!.outer + own }
      list!.inner = list!.outer + (depth === 1 ? `(${own})` : own)
    }
    if (/[\\${}~`'-]/.test(text)) text = plain(text)
    const shown = { text, class: close < 0 || isTerm ? 'bullet' : 'term', rest: 'right' as const }
    if (items.length === 0) Object.assign(piece, shown, { to })
    else add(from, to, shown)
    items.push([from, to])
    if (!isTerm) return to
    open('term', '', add(to, to + 1, { rest: 'right' }))
    return to + 1
  }
  function closeTerm(at: number): number {
    const { piece } = stack.pop()!
    const to = at + 1 + matchAt(/[ \t]*(?:\n[ \t]*(?=[^\s\\%]))?/y, tex, at + 1)![0].length
    add(at, to, { text: ' ', class: 'term-end' })
    styles.push({ from: piece.to, to: at, class: 'bold' })
    pairs.push({ name: '', kind: 'term', open: [piece.from, piece.to], close: [at, to], items: [] })
    if (!tex.slice(piece.to, at).trim()) placeholders.push({ at: piece.to, text: 'Term' })
    return to
  }
  function closeEnvironment(name: string, from: number, to: number) {
    const index = stack.findLastIndex((other) => other.name === name && (other.kind === 'list' || other.kind === 'environment'))
    if (index < 0) {
      text()
      return void raw(from, to)
    }
    stack.splice(index + 1).forEach(abandon)
    const { kind, piece, class: style, items, list } = stack.pop()!
    if (list) current = list.before
    settle('end')
    hide(from, to)
    pairs.push({ name, kind: kind as Pair['kind'], open: [piece.from, piece.to], close: [from, to], items })
    lines.push({ from: piece.from, to: from, class: style! })
    endBlock(to)
  }

  function numberFormula(name: string, source: string) {
    if (!FORMULA_NAMES.test(name)) return ''
    const rows = name === 'equation' || name === 'multline' ? [source] : source.split('\\\\')
    const own: string[] = []
    for (const row of rows) {
      if (/\\(?:nonumber|notag)\b/.test(row)) continue
      current = { kind: 'Equation', number: String(count('equation')) }
      own.push(current.number)
      for (const [, key] of row.matchAll(/\\label\{([^{}]*)\}/g)) nameLabel(key)
    }
    return own.length ? `(${own.length > 1 ? `${own[0]}–${own.at(-1)}` : own[0]})` : ''
  }

  function runCommand(name: string, from: number, end: number): number | void {
    const word = name.replace('*', '')
    const braced = matchAt(/\s*(?:\[[^\]]*\]\s*)?\{/y, tex, end)
    const contentFrom = end + (braced?.[0].length ?? 0)

    if (HEADINGS.includes(word) && braced) {
      startBlock(from)
      let number = ''
      if (!name.endsWith('*')) {
        count(word)
        for (const lower of HEADINGS.slice(HEADINGS.indexOf(word) + 1)) counters[lower] = 0
        number = HEADINGS.slice(0, HEADINGS.indexOf(word) + 1).map((level) => counters[level] ?? 0).join('.')
        current = { kind: 'Section', number }
      }
      open('heading', name, add(from, contentFrom, { rest: 'right', ...(number && { text: number, class: 'number' }) }))
      return contentFrom
    }
    if (word === 'item' && stack.at(-1)?.kind === 'list') {
      startBlock(from)
      return readItem(from, end)
    }
    if (word === 'bibliographystyle' || word === 'bibliography' || word === 'printbibliography') {
      const to = endOfArguments(tex, end)
      const block: Block = { kind: 'references', from, to, name: word, title: 'References' }
      card(block, word === 'bibliographystyle')
      fixed.push([from, to])
      return to
    }
    if (NOT_PRINTED.has(word)) {
      const to = endOfArguments(tex, end)
      if (word === 'label') nameLabel(tex.slice(contentFrom, to - 1))
      // On a line of its own it leaves no trace.
      const alone = endsLine(tex, to)
      const gap = alone && !space ? /[ \t]*$/.exec(tex.slice(pieces.at(-1)?.to ?? 0, from))![0].length : 0
      hide(from - gap, from)
      if (space && alone && (afterBlock || !/\n[ \t]*\n/.test(tex.slice(...space)))) {
        hide(...space)
        space = null
      } else if (space) settle('text')
      hide(from, to)
      return to
    }

    text()
    if (Object.hasOwn(MARKERS, word)) {
      const to = endOfArguments(tex, end)
      add(from, to, { text: MARKERS[word], class: 'marker' })
      return to
    }
    if (REFERENCES.has(word) && braced) {
      const to = endOfArguments(tex, end, 1)
      references.push({ piece: raw(from, to), command: name, key: tex.slice(contentFrom, to - 1) })
      return to
    }
    if (word === 'url' && braced) {
      const to = endOfArguments(tex, end, 1)
      add(from, to, { text: tex.slice(contentFrom, to - 1), class: 'link' })
      return to
    }
    if (word === 'includegraphics' && braced) {
      const to = endOfArguments(tex, end, 1)
      add(from, to, { text: `Image: ${tex.slice(contentFrom, to - 1)}`, class: 'raw' })
      return to
    }
    if (word === 'href' && braced) {
      const second = matchAt(/\s*\{/y, tex, endOfArguments(tex, end, 1))
      if (second) {
        const to = second.index + second[0].length
        open('inline', name, hide(from, to), 'link')
        return to
      }
    }
    if (NOTES.has(word) && braced) {
      open('group', name, add(from, contentFrom, { text: '[Note: ', class: 'note-mark' }), 'note')
      return contentFrom
    }
    if (Object.hasOwn(STYLES, word) && matchAt(/\s*\{/y, tex, end)) {
      open('inline', name, hide(from, contentFrom), STYLES[word])
      return contentFrom
    }
    if (name === '\\') {
      add(from, end, { text: LINE_BREAK, class: 'raw' })
      afterBlock = true
      return
    }
    if (name === 'and') return void add(from, end, { text: 'and', class: 'raw' })
    if (isAccent(name)) {
      const letter = matchAt(/\s*(?:\{\s*(?:\\([ij])|([^{}\\]?))\s*\}|\\([ij])(?![a-zA-Z])|(\p{L}))/uy, tex, end)
      if (letter) {
        const to = end + letter[0].length
        add(from, to, { text: accented(name, letter[1] ?? letter[2] ?? letter[3] ?? letter[4]) })
        return to
      }
    }
    if (Object.hasOwn(SYMBOLS, name)) {
      const to = /[a-zA-Z]/.test(name) ? end + matchAt(/(?:\{\}|[ \t]+)?/y, tex, end)![0].length : end
      if (SYMBOLS[name]) add(from, to, { text: SYMBOLS[name] })
      else hide(from, to)
      return to
    }

    // An unknown command with one argument shows its name and the text in it. Any other is one piece.
    const all = endOfArguments(tex, end)
    const inner = braced ? tex.slice(contentFrom, all - 1) : ''
    if (inner.trim() && all === endOfArguments(tex, end, 1) && !/\n[ \t]*\n/.test(inner)) {
      const piece = raw(from, contentFrom)
      piece.text = `\\${name} `
      open('group', name, piece)
      return contentFrom
    }
    raw(from, all)
    return all
  }

  function read(from: number, to: number) {
    let done = from
    let next = citations.findIndex((citation) => citation.from >= from)
    if (next < 0) next = citations.length
    TOKEN.lastIndex = from
    for (let token = TOKEN.exec(tex); token && token.index < to; token = TOKEN.exec(tex)) {
      const at = token.index
      let end = Math.min(at + token[0].length, to)
      const { space: gap, comment, card: cardName, display, math, formula, begin, end: ending, command, mark, brace, bracket } = token.groups!
      if (bracket && stack.at(-1)?.kind !== 'term') continue
      if (tex.slice(done, at).trim()) text()
      while (citations[next]?.from < at) next++
      const cited = citations[next]

      if (gap) {
        if (space) settle('text')
        space = [at, end]
      } else if (cited?.from === at || (mark === '~' && cited?.from === at + 1 && isFullCitation(cited) && cited.keys.length)) {
        text()
        end = cited.to
        if (isFullCitation(cited) && cited.keys.length) add(at, end, { citation: true })
        else if (cited.command === 'nocite') hide(at, end)
        else raw(at, end)
      } else if (comment) {
        const isLine = !!space || at === from
        if (isLine) startBlock(at)
        const start = at + /^%+[ \t]*/.exec(comment)![0].length
        if (start === end && !isLine) {
          // Only there to keep LaTeX from printing the line end as a space.
          end += matchAt(/(?:\n[ \t]*)?/y, tex, end)![0].length
          hide(at, end)
        } else {
          add(at, start, { text: 'Not printed: ', class: 'note-mark', ...(isLine && { rest: 'right' }) })
          styles.push({ from: start, to: end, class: 'comment' })
          if (tex[end] === '\n') {
            pairs.push({ name: '%', kind: 'comment', open: [at, start], close: [end, end + 1], items: [] })
          }
          endBlock(end)
        }
      } else if (cardName || display !== undefined) {
        const name = (cardName ?? math ?? '').replace('*', '')
        // LaTeX only numbers those with a caption.
        const counter =
          name === 'longtable' || /\\caption(?![a-zA-Z*])/.test(token[0]) ? { figure: 'Figure', wrapfigure: 'Figure', table: 'Table', longtable: 'Table' }[name] : undefined
        const caption = counter && name !== 'longtable' && endsLine(tex, end) ? captionIn(token[0]) : null
        let title = CARD_TITLES[name] ?? 'Code'
        if (counter) {
          current = { kind: counter, number: String(count(counter)) }
          title = `${counter} ${current.number}`
          for (const [, key] of token[0].matchAll(/\\label\{([^{}]*)\}/g)) nameLabel(key)
        }
        const numbered = display !== undefined ? numberFormula(math ?? '', token[0]) : ''
        if (caption) {
          startBlock(at)
          const start = at + caption[0]
          floats.push({ from: at, to: end, name, title, isAbove: /\\(?:includegraphics|begin\{tabular)/.test(token[0].slice(0, caption[0])) })
          open('caption', name, add(at, start, { text: `${title}: `, class: 'number', rest: 'right' }))
          end = start
        } else if (endsLine(tex, end)) {
          card({
            kind: cardName === 'thebibliography' ? 'references' : cardName ? 'card' : 'formula',
            from: at,
            to: end,
            name,
            title: cardName === 'thebibliography' ? 'References' : cardName ? title : numbered,
          })
        } else {
          text()
          if (cardName) raw(at, end)
          else add(at, end, { formula: { latex: formulaBody(token[0]), display: true } })
        }
      } else if (formula) {
        text()
        const latex = formulaBody(formula)
        add(at, end, SYMBOL_OF.has(latex) ? { text: SYMBOL_OF.get(latex) } : { formula: { latex, display: false } })
      } else if (begin !== undefined) end = openEnvironment(begin, at, end) ?? end
      else if (ending !== undefined) closeEnvironment(ending, at, end)
      else if (command) end = runCommand(command, at, end) ?? end
      else if (mark) {
        text()
        add(at, end, { text: MARKS[mark] })
      } else if (brace === '{') {
        text()
        open('group', '', hide(at, end))
      } else if (bracket) {
        settle('text')
        end = closeTerm(at)
      } else {
        settle('text')
        end = closeBrace(at) ?? end
      }
      done = TOKEN.lastIndex = Math.max(end, at + 1)
    }
    if (done < to) text()
    stack.forEach(abandon)
    stack = []
  }

  // ---- The parts of the draft ----

  const start = /^[^%\n]*\\begin\{document\}/m.exec(tex)
  const bodyFrom = start
    ? matchAt(/\s*(?:\\maketitle(?![a-zA-Z])\s*)?/y, tex, start.index + start[0].length)!.index +
      matchAt(/\s*(?:\\maketitle(?![a-zA-Z])\s*)?/y, tex, start.index + start[0].length)![0].length
    : 0
  const stop = tex.indexOf('\\end{document}', bodyFrom)
  const bodyTo = stop < 0 ? tex.length : stop

  let done = 0
  if (start) {
    for (const field of tex.slice(0, start.index).matchAll(/^[^%\n]*?\\(title|author)\s*(?:\[[^\]]*\]\s*)?(?=\{)/gm)) {
      const brace = field.index + field[0].length
      const to = endOfArguments(tex, brace, 1) - 1
      const line = tex.lastIndexOf('\n', field.index + field[0].indexOf('\\'))
      if (to < brace || field.index < done || (done && line < done)) continue
      const from = brace + 1
      if (done) {
        hide(done, line)
        breaks.push({ at: line, from: done, to: from, wall: true })
        hide(line + 1, from, 'right')
      } else hide(0, from, 'right')
      fixed.push([done, from])
      const name = field[1]
      if (/\\(?!(?:and|thanks|footnote|emph|text[a-z]+|LaTeX|TeX)(?![a-zA-Z]))[a-zA-Z]{2,}/.test(tex.slice(from, to))) {
        add(from, to, { text: name === 'title' ? 'Title' : 'Authors', class: 'raw' })
        fixed.push([from, to])
      } else {
        read(from, to)
        // Line ends at the very end of a field are left over.
        if (space) hide(...(space as Span))
        space = null
        afterBlock = false
        if (!tex.slice(from, to).trim()) placeholders.push({ at: from, text: name === 'title' ? 'Title' : 'Authors' })
      }
      fields.push([from, to])
      lines.push({ from, to, class: name })
      done = to
    }
    const line = tex.lastIndexOf('\n', bodyFrom - 1)
    if (done && line >= done) {
      hide(done, line)
      breaks.push({ at: line, from: done, to: bodyFrom, wall: true })
      hide(line + 1, bodyFrom, 'right')
    } else hide(done, bodyFrom, 'right')
    fixed.push([done, bodyFrom])
  }

  layout.body = [bodyFrom, bodyTo]
  read(bodyFrom, bodyTo)
  if (stop >= 0) {
    card({ kind: 'card', from: bodyTo, to: tex.length, name: '', title: '' }, true)
    fixed.push([bodyTo, tex.length])
  } else if (space) settle('block')

  // The line ends between them stay too.
  fixed.forEach((span, i) => {
    if (i > 0 && !tex.slice(fixed[i - 1][1], span[0]).trim()) span[0] = fixed[i - 1][1]
  })

  for (const { piece, command, key } of references) {
    const target = numbers.get(key.trim())
    if (!target?.number) {
      // As in the printed paper.
      piece.text = '??'
      continue
    }
    const { kind, number } = target
    const named = /^(?:autoref|cref|Cref)/.test(command) ? `${/^c/.test(command) ? kind.toLowerCase() : kind} ` : ''
    Object.assign(piece, { class: 'link', text: command === 'eqref' ? `(${number})` : named + number })
  }
  pieces.sort((a, b) => a.from - b.from)
  for (const piece of pieces) {
    layout.startingAt.set(piece.from, piece)
    layout.endingAt.set(piece.to, piece)
  }
  return layout
}

export interface Heading {
  title: string
  /** 0 for a section. */
  level: number
  at: number
}

export const headingsOf = (tex: string): Heading[] =>
  layoutOf(tex)
    .pairs.filter(({ kind }) => kind === 'heading')
    .sort((a, b) => a.open[0] - b.open[0])
    .map(({ name, open, close }) => ({
      title: plain(tex.slice(open[1], close[0])).trim(),
      level: HEADINGS.indexOf(name.replace('*', '')),
      at: open[1]
    }))
