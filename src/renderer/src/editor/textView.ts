// The Text view: shows the draft without its LaTeX commands, and keeps the LaTeX valid while the user edits.
import {
  Annotation, type ChangeSet, type ChangeSpec, EditorSelection, EditorState, type Extension, Facet, findClusterBreak, type Range, type StateCommand, StateField, Transaction
} from '@codemirror/state'
import { isolateHistory, redoDepth, undoDepth } from '@codemirror/commands'
import { SearchQuery, setSearchQuery } from '@codemirror/search'
import { Decoration, type DecorationSet, EditorView, keymap, WidgetType } from '@codemirror/view'
import { citedTimes, hidesLatex, libraryDeleted, libraryPapers, libraryReferences, missingName, originOf, shortName } from './citations'
import { address, addressLatex, escapeText, graphicFolders } from '../../../shared/latexText'
import { LABELS, readSettings, withLabel, withResume } from '../../../shared/lists'
import {
  changeFigure, changeTable, cellsOf, type Figure, newFigure, newLabel, newTable, readFigure, readTable, type Table, type Target
} from './floats'
import { latexIn, tableIn } from './paste'
import { namesOf } from './review'
import { ALIGNMENTS, type Block, type Break, formulaBody, type Layout, layoutOf, listStart, NOTES, type Pair, type Piece, visibleText } from './layout'

export interface FormulaTarget {
  from: number
  to: number
  latex: string
  display: boolean
}

interface Options {
  onFormula(target: FormulaTarget): void
  onCard(target: CardTarget): void
  onLink(): void
  /** An image that was pasted or dropped. */
  onImage(image: File): void
  onShowLatex(at: number): void
  /** The address of the first of these images that the project has. At once if it is known, so that nothing jumps. */
  findImage(files: string[]): string | null | Promise<string | null>
}

/** Marks an edit of this file, which is valid LaTeX already. */
const checked = Annotation.define<true>()

// ---- What is shown ----

class TextWidget extends WidgetType {
  constructor(readonly text: string, readonly look = '') {
    super()
  }
  eq(other: TextWidget) {
    return other.text === this.text && other.look === this.look
  }
  toDOM() {
    const dom = document.createElement('span')
    dom.className = this.look && `tv-${this.look}`
    dom.textContent = this.text
    return dom
  }
}

let math: typeof import('./math') | undefined

function drawFormula(dom: HTMLElement, latex: string, display: boolean, view: EditorView) {
  const draw = () => {
    try {
      // MathLive escapes the text in a formula.
      dom.innerHTML = math!.convertLatexToMarkup(latex, { defaultMode: display ? 'math' : 'inline-math' })
    } catch {
      dom.textContent = latex
    }
  }
  if (math) return draw()
  dom.textContent = latex
  void import('./math').then((loaded) => {
    math = loaded
    draw()
    view.requestMeasure()
  })
}

class FormulaWidget extends WidgetType {
  constructor(readonly latex: string, readonly display: boolean, readonly number: string, readonly options: Options) {
    super()
  }
  eq(other: FormulaWidget) {
    return other.latex === this.latex && other.display === this.display && other.number === this.number
  }
  toDOM(view: EditorView) {
    const dom: HTMLElement = document.createElement(this.display ? 'div' : 'span')
    dom.className = this.display ? 'tv-formula tv-display' : 'tv-formula'
    dom.title = 'Click to edit this formula'
    const body = document.createElement('span')
    drawFormula(body, this.latex || '\\square', this.display, view)
    dom.append(body)
    if (this.number) dom.append(new TextWidget(this.number, 'formula-number').toDOM())
    dom.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return
      event.preventDefault()
      const { layout } = view.state.field(shownDraft)
      const at = view.posAtDOM(dom)
      const block = layout.blocks.findLast(({ kind, to }) => kind === 'formula' && to <= at)
      const target = layout.startingAt.get(at)?.formula ? layout.startingAt.get(at)! : block
      if (target) this.options.onFormula({ from: target.from, to: target.to, latex: this.latex, display: this.display })
    })
    return dom
  }
}

/** Something that is changed in a window of its own. */
export interface CardTarget {
  kind: 'figure' | 'table' | 'code'
  from: number
  to: number
  source: string
}

function changeable(name: string, source: string): CardTarget['kind'] | null {
  if (name === 'verbatim') return 'code'
  if (/figure$/.test(name)) return readFigure(source) && 'figure'
  return /^tab/.test(name) && readTable(source) ? 'table' : null
}

interface CitedWork {
  name: string
  /** Empty when it is missing. */
  about: string
  /** Where it came from. */
  origin: string
}

/** The works that the draft cites, in the order in which they are first cited. */
function citedWorks(state: EditorState, { citations }: Layout): CitedWork[] {
  const papers = new Map(state.facet(libraryPapers).map((paper) => [paper.citeKey, paper]))
  const references = new Map(state.facet(libraryReferences).map((reference) => [reference.key, reference]))
  return [...citedTimes(citations).keys()].map((key) => {
    const paper = papers.get(key)
    const work = paper ?? references.get(key)
    const deleted = state.facet(libraryDeleted)[key]
    if (!work) return { name: missingName(key, deleted), about: '', origin: deleted ? `${deleted.title}. Not in this project any more` : 'Not in your references' }
    return {
      name: paper ? shortName(paper) : references.get(key)!.name,
      about: [namesOf(work.authors), work.title, work.year].filter(Boolean).join('. '),
      origin: paper ? 'Your PDF' : originOf(references.get(key)!)
    }
  })
}

class CardWidget extends WidgetType {
  private readonly works: string
  constructor(
    readonly block: Pick<Block, 'name' | 'title'> & { kind: string }, readonly source: string, readonly folders: string[], readonly options: Options,
    readonly cited: CitedWork[] = []
  ) {
    super()
    this.works = JSON.stringify(cited)
  }
  eq(other: CardWidget) {
    if (other.works !== this.works) return false
    return other.source === this.source && other.block.title === this.block.title && other.folders.join() === this.folders.join()
  }
  toDOM(view: EditorView) {
    const { kind, name, title } = this.block
    const dom = document.createElement('div')
    dom.className = `tv-card tv-${kind}`
    const add = (tag: string, text: string, parent: HTMLElement = dom) => {
      const node = document.createElement(tag)
      node.textContent = text
      parent.append(node)
      return node
    }
    // The caption of a float says what it is.
    if (kind !== 'float') add('strong', title, add('p', ''))
    if (kind === 'references') {
      const list = add('ul', '')
      for (const { name, about, origin } of this.cited) {
        const item = add('li', `[${name}] `, list)
        if (about) item.append(`${about}. `)
        else item.className = 'cite-missing'
        add('span', origin, item)
      }
      add('p', this.cited.length ? 'The finished paper lists these in the order and format of its style.' : 'Your reference list appears here in the finished paper. The app makes it from your citations.')
      return dom
    }
    const images = [...this.source.matchAll(/\\includegraphics\s*(?:\[[^\]]*\]\s*)?\{([^{}]*)\}/g)].map(([, file]) => file.trim())
    const rows = cellsOf(this.source)
    if (rows.length) {
      const table = add('table', '')
      const columns = readTable(this.source)?.columns ?? ''
      for (const row of rows.slice(0, 30)) {
        const line = add('tr', '', table)
        let column = 0
        for (const { text, bold, span } of row) {
          const cell = add('td', text, line) as HTMLTableCellElement
          cell.colSpan = span
          cell.className = `${bold ? 'tv-bold ' : ''}${{ c: 'tv-center', r: 'tv-flushright' }[columns[column]] ?? ''}`
          column += span
        }
      }
      if (rows.length > 30) add('p', `And ${rows.length - 30} more rows.`)
    } else if (images.length) {
      const width = readFigure(this.source)?.width
      for (const file of images) this.drawImage(add('p', ''), file, width ?? null, view)
    } else if (!/figure$/.test(name)) add('pre', this.source.split('\n').slice(1, -1).slice(0, 12).join('\n'))

    const actions = add('div', '')
    actions.className = 'tv-actions'
    const act = (label: string, run: (from: number, to: number) => void) => {
      const button = add('button', label, actions)
      button.addEventListener('mousedown', (event) => event.preventDefault())
      button.addEventListener('click', () => {
        const { blocks, floats } = view.state.field(shownDraft).layout
        const at = view.posAtDOM(dom)
        const [own] = [...blocks, ...floats]
          .filter((other) => other.title === title && view.state.sliceDoc(other.from, other.to) === this.source)
          .sort((a, b) => Math.abs(a.to - at) - Math.abs(b.to - at))
        if (own) run(own.from, own.to)
      })
    }
    const what = changeable(name, this.source)
    if (what) act({ figure: 'Change image', table: 'Edit table', code: 'Edit code' }[what], (from, to) => this.options.onCard({ kind: what, from, to, source: this.source }))
    act('Edit in LaTeX', (from) => this.options.onShowLatex(from))
    act('Delete', (from, to) => {
      view.dispatch(removeAlone(view.state, from, to))
      view.focus()
    })
    return dom
  }
  drawImage(place: HTMLElement, file: string, width: number | null, view: EditorView) {
    place.className = 'tv-image'
    const show = (url: string | null) => {
      if (url) {
        const image = document.createElement('img')
        image.alt = `Image: ${file}`
        if (width) image.style.width = `${Math.min(width, 1) * 100}%`
        image.onload = () => view.requestMeasure()
        image.src = url
        place.replaceChildren(image)
      } else place.textContent = `The image ${file} is not in the project folder.`
      view.requestMeasure()
    }
    const found = this.options.findImage([file, ...this.folders.map((folder) => folder + file)])
    if (found instanceof Promise) {
      place.textContent = `Image: ${file}`
      void found.then(show, () => show(null))
    } else show(found)
  }
  ignoreEvent() {
    return true
  }
}

function decorate(state: EditorState, tex: string, layout: Layout): { replaced: DecorationSet; others: DecorationSet } {
  const options = state.facet(optionsOf)
  const replaced: Range<Decoration>[] = []
  const others: Range<Decoration>[] = []
  const hidden: { from: number; to: number }[] = []
  const placeholders = new Set(layout.placeholders.map(({ at }) => at))
  for (const { from, to, text, class: look, formula, citation } of layout.pieces) {
    if (citation) continue
    if (formula) {
      replaced.push(Decoration.replace({ widget: new FormulaWidget(formula.latex, formula.display, '', options) }).range(from, to))
    } else if (text !== undefined) replaced.push(Decoration.replace({ widget: new TextWidget(text, look) }).range(from, to))
    else if (hidden.at(-1)?.to === from && !placeholders.has(from)) hidden.at(-1)!.to = to
    else hidden.push({ from, to })
  }
  for (const { from, to } of hidden) replaced.push(Decoration.replace({}).range(from, to))

  const folders = graphicFolders(tex)
  // A block is drawn below the line that its LaTeX is hidden in.
  let next = 0
  for (const block of layout.blocks) {
    while (hidden[next].to < block.to) next++
    const source = tex.slice(block.from, block.to)
    const widget =
      block.kind === 'formula'
        ? new FormulaWidget(formulaBody(source), true, block.title, options)
        : new CardWidget(block, source, folders, options, block.kind === 'references' && block.name !== 'thebibliography' ? citedWorks(state, layout) : [])
    others.push(Decoration.widget({ widget, block: true, side: 1 }).range(hidden[next].to))
  }

  const starts = [0, ...layout.breaks.map(({ at }) => at + 1)]
  for (const { from, to, name, title, isAbove } of layout.floats) {
    const widget = new CardWidget({ kind: 'float', name, title }, tex.slice(from, to), folders, options)
    const at = isAbove ? starts[lastIndex(starts, from)] : hidden.find((other) => other.to >= to)!.to
    others.push(Decoration.widget({ widget, block: true, side: isAbove ? -1 : 1 }).range(at))
  }
  const looks = new Map<number, string[]>()
  for (const { from, to, class: look } of layout.lines) {
    for (let i = lastIndex(starts, from); i < starts.length && starts[i] <= to; i++) {
      looks.set(starts[i], [...(looks.get(starts[i]) ?? []), ...look.split(' ').map((name) => `tv-${name}`)])
    }
  }
  for (const [start, names] of looks) others.push(Decoration.line({ class: names.join(' ') }).range(start))
  for (const { at, text } of layout.labels) {
    others.push(Decoration.widget({ widget: new TextWidget(text, 'label'), block: true, side: -1 }).range(starts[lastIndex(starts, at)]))
  }
  for (const { at, text } of layout.placeholders) {
    others.push(Decoration.widget({ widget: new TextWidget(text, 'placeholder'), side: 1 }).range(at))
  }
  for (const { from, to, class: look } of layout.styles) {
    if (look && to > from) others.push(Decoration.mark({ class: `tv-${look}` }).range(from, to))
  }
  return { replaced: Decoration.set(replaced, true), others: Decoration.set(others, true) }
}

/** The index of the last number that is not above `value`. */
function lastIndex(sorted: number[], value: number): number {
  let low = 0
  let high = sorted.length - 1
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (sorted[middle] <= value) low = middle
    else high = middle - 1
  }
  return low
}

const optionsOf = Facet.define<Options, Options>({ combine: (values) => values[0] })

function read(state: EditorState) {
  const tex = state.doc.toString()
  const layout = layoutOf(tex)
  return { tex, layout, ...decorate(state, tex, layout) }
}

const shownDraft = StateField.define({
  create: read,
  update(value, tr) {
    const isKnown = [libraryPapers, libraryReferences, libraryDeleted].every((facet: Facet<any, unknown>) => tr.startState.facet(facet) === tr.state.facet(facet))
    return !tr.docChanged && isKnown ? value : read(tr.state)
  },
  // Directly from a field, since a hidden part may be longer than a line.
  provide: (field) => [
    EditorView.decorations.from(field, ({ others }) => others),
    EditorView.decorations.from(field, ({ replaced }) => replaced),
    EditorView.atomicRanges.of((view) => view.state.field(field).replaced)
  ]
})

// ---- Where the cursor can be ----

/** Where the cursor belongs among positions that look the same. */
export function rest(layout: Layout, pos: number): number {
  // Between the authors and the text is only LaTeX. An edit ends there when nothing is left at the start of the text.
  const [, fieldsEnd] = layout.fields.at(-1) ?? [0, 0]
  if (fieldsEnd < pos && pos < layout.body[0]) pos = layout.body[0]
  // Usually there is nothing hidden here.
  let left = pos
  if (!layout.startingAt.has(pos) && !layout.endingAt.has(pos)) {
    const around = layout.pieces.find(({ from, to }) => from < pos && pos < to)
    if (!around) return pos
    left = around.from
  }
  for (let piece = layout.endingAt.get(left); piece?.rest; piece = layout.endingAt.get(left)) left = piece.from
  let result = left
  for (let piece = layout.startingAt.get(left); piece?.rest; piece = layout.startingAt.get(piece.to)) {
    if (piece.rest === 'right') result = piece.to
  }
  return result
}

/** Where text is put in. Beside a style, the buttons and Enter have decided whether it belongs to the style. */
function placeAt(layout: Layout, pos: number): number {
  const isBeside = ({ kind, open, close }: Pair) => (kind === 'inline' || kind === 'group') && (open[1] === pos || close[1] === pos)
  return layout.pairs.some(isBeside) ? pos : rest(layout, pos)
}

/** The next position that looks different, and what is between. */
export function step(tex: string, layout: Layout, pos: number, by: -1 | 1): { pos: number; passed: string } {
  let at = pos
  const edge = by > 0 ? layout.startingAt : layout.endingAt
  for (let piece = edge.get(at); piece; piece = edge.get(at)) {
    at = by > 0 ? piece.to : piece.from
    if (!piece.rest) return { pos: rest(layout, at), passed: piece.text ?? '' }
  }
  if (by > 0 ? at >= tex.length : at <= 0) return { pos, passed: '' }
  // ponytail: follows the order of the text. Right-to-left scripts need the view's own movement.
  const near = tex.slice(Math.max(0, at - 50), at + 50)
  const next = at - Math.min(at, 50) + findClusterBreak(near, Math.min(at, 50), by > 0)
  return { pos: rest(layout, next), passed: tex.slice(Math.min(at, next), Math.max(at, next)) }
}

function stepWord(tex: string, layout: Layout, pos: number, by: -1 | 1): number {
  let at = pos
  for (let inWord = false; ; ) {
    const next = step(tex, layout, at, by)
    const isWord = /[\p{L}\p{M}\p{N}_]/u.test(next.passed)
    if (next.pos === at || (inWord && !isWord)) return at
    inWord ||= isWord
    at = next.pos
  }
}

const breakAt = ({ breaks }: Layout, at: number): Break | undefined => breaks.find((other) => other.at === at)

/** The line on the screen, from one shown line end to the next. */
function lineAt(tex: string, { breaks }: Layout, pos: number): { from: number; to: number } {
  const before = breaks.findLast(({ at }) => at < pos)
  const after = breaks.find(({ at }) => at >= pos)
  return { from: before ? before.at + 1 : 0, to: after?.at ?? tex.length }
}

/** The text of the line, with its styles, but without what is hidden around it. */
function contentAt(tex: string, layout: Layout, pos: number): { from: number; to: number } {
  const line = lineAt(tex, layout, pos)
  const ends = new Set(layout.pairs.filter(({ kind }) => kind !== 'inline' && kind !== 'group').map(({ close }) => close[0]))
  const from = rest(layout, line.from)
  let to = from
  while (to < line.to) {
    const piece = layout.startingAt.get(to)
    if (piece?.rest && (layout.blockStarts.has(to) || ends.has(to) || !tex.slice(piece.from, piece.to).trim())) break
    to = piece?.to ?? to + 1
  }
  return { from, to }
}

/** The commands and environments around a position, from the inside out. */
const around = ({ pairs }: Layout, pos: number) =>
  pairs.filter(({ open, close }) => open[1] <= pos && pos <= close[0]).sort((a, b) => b.open[0] - a.open[0])

/** Whether a command can go around this text: nothing starts or ends in it that is not whole, or that needs its own lines. */
const canWrap = ({ pairs, blocks, breaks }: Layout, from: number, to: number) =>
  !blocks.some((block) => from < block.to && block.from < to) &&
  !pairs.some(({ kind, open, close }) => {
    const opens = from <= open[0] && open[0] < to
    const closes = from <= close[0] && close[0] < to
    if (kind !== 'inline' && kind !== 'group') return opens || closes
    return opens !== closes || (opens && breaks.some(({ at }) => open[1] <= at && at < close[0]))
  })

/** Whether one end of a command is between these positions and the other is not. */
const tears = ({ pairs }: Layout, from: number, to: number) =>
  pairs.some(({ open, close }) => (from < open[1] && open[0] < to) !== (from < close[1] && close[0] < to))

const fieldAt = ({ fields }: Layout, pos: number) => fields.find(([from, to]) => from <= pos && pos <= to)

/** The line ends to add so that a new paragraph starts at `at`. */
function missingLines(tex: string, at: number, side: 'before' | 'after'): string {
  const near = side === 'before' ? /\s*$/.exec(tex.slice(Math.max(0, at - 300), at))![0] : /^\s*/.exec(tex.slice(at, at + 300))![0]
  if (side === 'before' ? at === near.length : at + near.length === tex.length) return ''
  return '\n'.repeat(Math.max(0, 2 - near.split('\n').length + 1))
}

// ---- Keeping the LaTeX valid ----

/** What was last copied here, unless it was half a command. Other programs get the text, and the app itself gets the LaTeX back. */
let copied = { text: '', latex: '' }

interface Edit {
  changes: { from: number; to: number; insert: string }[]
  /** After the new text. */
  cursor: number
}

/** The nearest edit that leaves no command without its end, and no text on the line of a heading or list. */
function safeEdit(tex: string, layout: Layout, from: number, to: number, insert: string, write = (_at: number) => insert): Edit {
  const partly = ({ from: start, to: end }: Piece, pos: number) => start < pos && pos < end
  if (from === to) {
    from = to = placeAt(layout, from)
  } else {
    from = layout.pieces.find((piece) => partly(piece, from))?.from ?? from
    to = layout.pieces.find((piece) => partly(piece, to))?.to ?? to
  }

  // What stays although it is within the selection.
  const kept = layout.fixed.filter(([start, end]) => start < to && from < end)
  for (const { kind, open, close } of from < to ? layout.pairs : []) {
    const opens = open[0] < to && from < open[1]
    const closes = close[0] < to && from < close[1]
    if (opens !== closes) kept.push(opens ? open : close)
    // The brackets of a term are nothing without their \item.
    if (kind === 'term' && opens && !closes) kept.push([layout.endingAt.get(open[0])!.from, open[1]])
  }
  kept.sort((a, b) => a[0] - b[0])
  const parts: { from: number; to: number }[] = []
  let done = from
  for (const [start, end] of kept) {
    if (start > done) parts.push({ from: done, to: start })
    done = Math.max(done, end)
  }
  if (done < to) parts.push({ from: done, to })
  // Nothing in the selection can be replaced.
  if (parts.length === 0) {
    const at = from < to ? rest(layout, from) : from
    parts.push({ from: at, to: at })
  }

  if (!insert && parts.length === 1 && from < to) {
    // A style without text is of no use.
    const [part] = parts
    for (const { kind, open, close } of [...layout.pairs].sort((a, b) => b.open[0] - a.open[0])) {
      if ((kind === 'inline' || kind === 'group') && open[1] === part.from && close[0] === part.to) {
        part.from = open[0]
        part.to = close[1]
      }
    }
  }

  let cursor = 0
  const changes = parts.map((part, i) => {
    const text = i === 0 ? write(part.from) : ''
    const startsLine = /(?:^|\n)[ \t]*$/.test(tex.slice(Math.max(0, part.from - 200), part.from))
    const endsLine = /^[ \t]*(?:\n|$)/.test(tex.slice(part.to, part.to + 200))
    const before = layout.blockEnds.has(part.from) && (text || !endsLine) ? '\n\n' : ''
    const after = layout.blockStarts.has(part.to) && (text || (!startsLine && !before)) ? '\n\n' : ''
    if (i === 0) cursor = part.from + before.length + text.length
    // The empty lines before the text do not count as text.
    if (i === 0 && !text && part.from === layout.body[0]) cursor += /^\s*/.exec(tex.slice(part.to))![0].length
    return { ...part, insert: before + text + after }
  })
  return { changes, cursor }
}

/** The same changes, but text that ends up right after an `\\item` stays text: a bracket there would be a label, and a letter part of the command. */
function keepItems(state: EditorState, changes: ChangeSpec): ChangeSet {
  const { tex, layout } = state.field(shownDraft)
  const set = state.changes(changes)
  const more: Edit['changes'] = []
  set.iterChanges((from, to, _from, _to, inserted) => {
    const [gap, next] = /^(\s*)([^]?)/.exec(tex.slice(to, to + 30))!.slice(1)
    const at = to + gap.length
    const before = (tex.slice(Math.max(0, from - 30), from) + inserted.sliceString(Math.max(0, inserted.length - 30))).slice(-30) + gap
    if (!/\\item\s*$/.test(before) || layout.startingAt.has(at) || set.touchesRange(at, at + 1) === 'cover') return
    if (next === '[') more.push({ from: at, to: at + 1, insert: '{[}' })
    else if (/[a-zA-Z]/.test(next) && /m$/.test(before)) more.push({ from: at, to: at, insert: ' ' })
  })
  return more.length ? set.compose(state.changes(more).map(set)) : set
}

const NEEDS_LINES = /\n[ \t]*\n|(?<!\\)(?:\\\\)*%|\$\$|\\\[|\\(?:begin|item|(?:sub)*section)/

const ONE_LIST = /^\\begin\{(itemize|enumerate)\}\n\\item ((?:(?!\n\\end\{\1\}\n)[^])*)\n\\end\{\1\}$/

/** The LaTeX for text that is typed or pasted between `at` and `end`. */
function toLatex(tex: string, layout: Layout, at: number, end: number, text: string, isPasted: boolean): string {
  const before = tex.slice(Math.max(0, at - 30), at)
  const outer = around(layout, at)
  const inTerm = outer[0]?.kind === 'term'
  const onOneLine = inTerm || !!fieldAt(layout, at) || outer.some(({ kind }) => ['inline', 'heading', 'caption', 'comment'].includes(kind))
  const inList = outer.some(({ kind }) => kind === 'list')
  const isOwn =
    isPasted && !!text && text === copied.text && !(onOneLine && NEEDS_LINES.test(copied.latex)) && !(inTerm && copied.latex.includes(']')) &&
    // LaTeX has neither within an item.
    !(inList && /\\(?:sub)*section|\\begin\{(?:table|figure)/.test(copied.latex))
  let latex = !isOwn ? escapeText(text, before) : onOneLine ? copied.latex.replace(/\s*\n\s*/g, ' ') : copied.latex
  if (isOwn && !onOneLine) {
    // The items of a list go into the list with the cursor.
    if (inList) latex = ONE_LIST.exec(latex)?.[2] ?? latex
    const last = latex.slice(latex.lastIndexOf('\n') + 1)
    const isAlone = /\\end\{\w+\*?\}$|^\\(?:sub)*section\*?\{.*\}$/.test(last)
    if (/^\\(?:begin\{|(?:sub)*section)/.test(latex)) latex = missingLines(tex, at, 'before') + latex
    // There is always a line to go on writing.
    if (isAlone) latex += (isLastPart(tex, layout, end) && !inList ? '\n\n' : '') + missingLines(tex, end, 'after')
  }
  if (!isOwn && text.includes('\n')) {
    latex = latex.replace(/\s+$/, (space) => space.replace(/\n[^]*/, ''))
    if (onOneLine) latex = latex.replace(/\s*\n\s*/g, ' ')
    // In most programs each line is a paragraph. Where empty lines separate them, the others only wrap the text.
    else if (!/\n[ \t]*\n/.test(latex)) latex = latex.replace(/\n/g, '\n\n')
  }
  // Would end the term.
  if (inTerm && !isOwn) latex = latex.replaceAll(']', '{]}')
  // Would become part of the command before.
  if (/\\[a-zA-Z]+$/.test(before) && /^[a-zA-Z]/.test(latex)) return `{}${latex}`
  if (/\\(?:item|\\)\s*$/.test(before) && latex.startsWith('[')) return `{[}${latex.slice(1)}`
  return latex
}

/**
 * What was typed at the cursor. On a line with a formula or table below it, CodeMirror 6.44 misses the line end when it reads
 * the page. It then reports everything that is hidden there as new text.
 */
function onlyTyped(tex: string, start: number, end: number, text: string): [end: number, text: string] {
  const old = tex.slice(start, end).replace(/\n$/, '')
  return start < end && text.endsWith(old) && text.length > old.length ? [start, text.slice(0, text.length - old.length)] : [end, text]
}

const guard = EditorState.transactionFilter.of((tr) => {
  if (tr.annotation(checked)) return tr
  const { tex, layout } = tr.startState.field(shownDraft)
  if (!tr.docChanged) {
    if (!tr.selection || !tr.isUserEvent('select')) return tr
    const ranges = tr.selection.ranges.map((range) =>
      range.empty ? EditorSelection.cursor(rest(layout, range.head), range.assoc, range.bidiLevel ?? undefined, range.goalColumn) : range
    )
    const isSame = ranges.every((range, i) => range.head === tr.selection!.ranges[i].head)
    return isSame ? tr : [tr, { selection: EditorSelection.create(ranges, tr.selection.mainIndex) }]
  }
  const isPasted = tr.isUserEvent('input.paste') || tr.isUserEvent('input.drop')
  const isTyped = isPasted || tr.isUserEvent('input.type') || tr.isUserEvent('input.replace')
  const isMoved = tr.isUserEvent('move.drop')
  if (tr.isUserEvent('input.complete')) return tr
  if (!isTyped && !isMoved && !tr.isUserEvent('delete')) {
    // The app's own changes have no user event. The editor's other commands work on lines of LaTeX.
    return tr.isUserEvent('input') || tr.isUserEvent('move') ? [] : tr
  }

  const { head, empty } = tr.startState.selection.main
  const changes: Edit['changes'] = []
  let cursor = 0
  let isSame = true
  tr.changes.iterChanges((start, last, _from, _to, inserted) => {
    const [end, text] = isTyped && empty ? onlyTyped(tex, start, last, inserted.toString()) : [last, inserted.toString()]
    // The browser cannot tell the inside of an empty style from the place before it. The cursor can.
    const isAtCursor = isTyped && empty && start === end && rest(layout, start) === rest(layout, head)
    const [from, to] = isAtCursor ? [head, head] : [start, end]
    const edit = safeEdit(tex, layout, from, to, text, (at) => (isTyped && text ? toLatex(tex, layout, at, to, text, isPasted) : text))
    const moved = changes.reduce((sum, change) => sum + change.insert.length - (change.to - change.from), 0)
    cursor = edit.cursor + moved
    changes.push(...edit.changes)
    const [only] = edit.changes
    isSame &&= edit.changes.length === 1 && end === last && only.from === start && only.to === end && only.insert === text
  }, true)
  const packages = isPasted ? packagesFor(tex, changes.map(({ insert }) => insert).join('\n')) : []
  const safe = keepItems(tr.startState, [...packages, ...changes])
  if (isSame && safe.newLength === tr.newDoc.length) return tr
  cursor += packages.reduce((sum, { insert }) => sum + insert.length, 0)
  if (isMoved) return []
  return {
    changes: safe,
    selection: { anchor: cursor },
    userEvent: tr.annotation(Transaction.userEvent),
    scrollIntoView: true
  }
})

/** Whether something in the selection is not whole, or has to stay where it is. */
const isPart = (layout: Layout, from: number, to: number) =>
  tears(layout, from, to) ||
  layout.fixed.some(([start, end]) => start < to && from < end) ||
  layout.pieces.some((piece) => [from, to].some((at) => piece.from < at && at < piece.to))

/** Programs such as Excel offer a picture beside the text, and then the text is meant. */
function takeImage(event: Event, data: DataTransfer | null, state: EditorState): boolean {
  const image = [...(data?.files ?? [])].find(({ type }) => type.startsWith('image/'))
  if (!image || data!.getData('text/plain')) return false
  event.preventDefault()
  state.facet(optionsOf).onImage(image)
  return true
}

/** What was copied in Word, Excel or a web page keeps its formatting. */
function takeFormatted(event: ClipboardEvent, view: EditorView): boolean {
  const html = event.clipboardData?.getData('text/html')
  if (!html) return false
  const { state } = view
  const found = tableIn(html)
  if (found) {
    event.preventDefault()
    view.dispatch(putTable(state, found.table, undefined, found.caption))
    return true
  }
  const latex = latexIn(html, state.doc.toString())
  // The editor pastes the text, which `toLatex` then replaces.
  if (latex) copied = { text: event.clipboardData!.getData('text/plain').replace(/\r\n?/g, '\n'), latex }
  return false
}

const clipboard = [
  EditorView.clipboardOutputFilter.of((latex, state) => {
    const { from, to } = state.selection.main
    const { tex, layout } = state.field(shownDraft)
    const papers = state.facet(libraryPapers)
    const name = (key: string) => {
      const paper = papers.find(({ citeKey }) => citeKey === key)
      return paper ? shortName(paper) : key
    }
    const text = visibleText(tex, layout, from, to, (keys) => ` [${keys.map(name).join('; ')}]`) || latex
    copied = isPart(layout, from, to) ? { text: '', latex: '' } : { text, latex }
    return text
  }),
  // Without a selection the editor would copy a line of LaTeX.
  EditorView.domEventHandlers({
    paste: (event, view) => takeImage(event, event.clipboardData, view.state) || takeFormatted(event, view),
    drop(event, view) {
      const at = view.posAtCoords({ x: event.clientX, y: event.clientY })
      if (!takeImage(event, event.dataTransfer, view.state)) return false
      if (at !== null) view.dispatch({ selection: { anchor: at }, userEvent: 'select' })
      return true
    },
    copy: (_event, { state }) => state.selection.main.empty,
    cut: (_event, { state }) => state.selection.main.empty
  })
]

/** Searching finds the text, and not the commands that are hidden here. */
const onlyVisible = EditorState.transactionFilter.of((tr) => {
  const query = tr.effects.find((effect) => effect.is(setSearchQuery))?.value as SearchQuery | undefined
  if (!query || query.test === isVisible) return tr
  const { search, replace, caseSensitive, regexp, wholeWord } = query
  return [tr, { effects: setSearchQuery.of(new SearchQuery({ search, replace, caseSensitive, regexp, wholeWord, test: isVisible })) }]
})
function isVisible(_match: string, state: EditorState, from: number, to: number) {
  const { pieces } = state.field(shownDraft).layout
  return !pieces.some((piece) => piece.from < to && from < piece.to)
}

// ---- Keys and buttons ----

function draftOf(state: EditorState) {
  const shown = state.field(shownDraft)
  const { head } = state.selection.main
  return { ...shown, head: placeAt(shown.layout, head) }
}

/** An edit by one of the commands below. Without `cursor`, the cursor stays with its text. */
function change(state: EditorState, wanted: ChangeSpec, cursor?: number, userEvent = 'input'): Transaction {
  const changes = keepItems(state, wanted)
  const spec = { changes, userEvent, annotations: checked.of(true), scrollIntoView: true }
  const { anchor: start, head: end, empty } = state.selection.main
  if (cursor === undefined && !empty) {
    return state.update({ ...spec, selection: { anchor: changes.mapPos(start, start < end ? 1 : -1), head: changes.mapPos(end, start < end ? -1 : 1) } })
  }
  const tried = state.update(spec)
  const anchor = cursor ?? rest(tried.state.field(shownDraft).layout, tried.changes.mapPos(state.selection.main.head, 1))
  return state.update({ ...spec, selection: { anchor } })
}

const move =
  (by: -1 | 1, extend: boolean, words = false): StateCommand =>
  ({ state, dispatch }) => {
    const { tex, layout } = draftOf(state)
    const { main } = state.selection
    const head =
      !extend && !main.empty && !words
        ? rest(layout, by < 0 ? main.from : main.to)
        : words
          ? stepWord(tex, layout, main.head, by)
          : step(tex, layout, main.head, by).pos
    dispatch(state.update({ selection: { anchor: extend ? main.anchor : head, head }, userEvent: 'select', scrollIntoView: true }))
    return true
  }

const isEmptyLine = (layout: Layout, { from, to }: { from: number; to: number }) => {
  let at = from
  for (let piece = layout.startingAt.get(at); piece?.rest && !piece.text && at < to; piece = layout.startingAt.get(at)) at = piece.to
  return at >= to
}

/** The term of the list item whose text starts at `start`. */
const termOf = ({ pairs }: Layout, start: number) => pairs.find(({ kind, open }) => kind === 'term' && open[0] === start)

/** Makes the term of an item bold text, for when the item leaves its list. */
function dropTerm(layout: Layout, start: number) {
  const term = termOf(layout, start)
  if (!term) return []
  const { open, close } = term
  if (open[1] === close[0]) return [{ from: open[0], to: close[1], insert: '' }]
  return [{ from: open[0], to: open[1], insert: '\\textbf{' }, { from: close[0], to: close[1], insert: '} ' }]
}

/** The same for an item that stays in a list, but in one without terms. */
const dropFromItem = (tex: string, layout: Layout, start: number) =>
  termOf(layout, start) && !/\s/.test(tex[start - 1]) ? [{ from: start, to: start, insert: ' ' }, ...dropTerm(layout, start)] : dropTerm(layout, start)

/** What starts an item. The cursor goes six characters in, which is within the brackets of a term. */
const newItem = (list: string) => (list === 'description' ? '\\item[] ' : '\\item ')

/** Starts a list like this one, which counts from the start. */
function listLike(tex: string, { open }: Pair): string {
  const { name, settings } = listStart(tex.slice(...open))
  return beginList(name, withResume(settings, false))
}
const beginList = (name: string, settings: string) => `\\begin{${name}}${settings && `[${settings}]`}`

/** Turns a heading, list or environment into paragraphs. */
function unwrap(tex: string, layout: Layout, { kind, open, close, items }: Pair) {
  const lines = (at: number, side: 'before' | 'after') => missingLines(tex, at, side)
  return [
    { from: open[0], to: open[1], insert: lines(open[0], 'before') },
    ...(kind === 'list' ? items.slice(1).map(([from, to]) => ({ from, to, insert: lines(from, 'before') })) : []),
    ...(kind === 'list' ? items.flatMap(([, start]) => dropTerm(layout, start)) : []),
    { from: close[0], to: close[1], insert: lines(close[1], 'after') }
  ]
}

/** Makes the first of several items a paragraph before the list. */
function takeOutFirst(tex: string, layout: Layout, { open, items }: Pair) {
  const [next, start] = items[1]
  const begin = tex.slice(open[0], open[0] + listStart(tex.slice(...open)).length)
  return [
    { from: open[0], to: open[1], insert: missingLines(tex, open[0], 'before') },
    ...dropTerm(layout, items[0][1]),
    { from: next, to: start, insert: `${missingLines(tex, next, 'before')}${begin}\n\\item ` }
  ]
}

const erase =
  (by: -1 | 1, words = false): StateCommand =>
  ({ state, dispatch }) => {
    const { main } = state.selection
    if (!main.empty) return false
    const { tex, layout, head } = draftOf(state)
    const userEvent = `delete.${by < 0 ? 'backward' : 'forward'}`
    const remove = (from: number, to: number) => {
      dispatch(state.update({ changes: { from, to }, userEvent, scrollIntoView: true }))
      return true
    }
    const goTo = (pos: number) => {
      dispatch(state.update({ selection: { anchor: rest(layout, pos) }, scrollIntoView: true }))
      return true
    }

    let at = head
    const edge = by < 0 ? layout.endingAt : layout.startingAt
    for (let piece = edge.get(at); piece; piece = edge.get(at)) {
      const { from, to } = piece
      const pair = layout.pairs.find(({ open, close }) => open[0] === from || close[0] === from)
      const list = by < 0 && layout.pairs.find(({ items }) => items.some(([start]) => start === from))
      if (list) {
        const index = list.items.findIndex(([start]) => start === from)
        const before = breakAt(layout, layout.breaks.findLast((other) => other.at < from)?.at ?? -1)
        if (index === 0 && list.items.length === 1) dispatch(change(state, unwrap(tex, layout, list), undefined, userEvent))
        else if (index === 0) dispatch(change(state, takeOutFirst(tex, layout, list), undefined, userEvent))
        else if (!before || layout.blockEnds.has(before.from)) return goTo(before?.from ?? from)
        else dispatch(change(state, [{ from: before.from, to }, ...dropTerm(layout, to)], undefined, userEvent))
        return true
      }
      if (by < 0 && pair?.open[0] === from && (pair.kind === 'heading' || pair.kind === 'environment')) {
        dispatch(change(state, unwrap(tex, layout, pair), undefined, userEvent))
        return true
      }
      if (pair?.kind === 'term' && pair.close[0] === from) return goTo(by < 0 ? from : to)
      if (!pair && !piece.rest) return remove(from, to)
      at = by < 0 ? from : to
    }
    if (by < 0 ? at <= 0 : at >= tex.length) return true

    const lineEnd = breakAt(layout, by < 0 ? at - 1 : at)
    if (lineEnd) {
      const line = lineAt(tex, layout, head)
      const isFixed = layout.fixed.some(([from, to]) => from <= lineEnd.at && lineEnd.at < to)
      if (!isFixed && isEmptyLine(layout, line) && !tears(layout, line.from, line.to)) {
        if (by > 0) return dispatch(change(state, { from: line.from, to: lineEnd.at + 1 }, undefined, userEvent)), true
        if (/^[ \t]*\n/.test(tex.slice(line.from))) {
          return dispatch(change(state, { from: lineEnd.from, to: line.from }, undefined, userEvent)), true
        }
      }
      if (lineEnd.wall) return goTo(by < 0 ? lineEnd.from : lineEnd.to)
      const before = layout.endingAt.get(lineEnd.from)
      const isForced = before && tex.slice(before.from, before.to) === '\\\\'
      dispatch(change(state, { from: isForced ? before.from : lineEnd.from, to: lineEnd.to }, undefined, userEvent))
      return true
    }
    if (words) {
      const end = stepWord(tex, layout, head, by)
      return remove(Math.min(head, end), Math.max(head, end))
    }
    const { pos } = step(tex, layout, at, by)
    const near = Math.min(at, 50)
    const next = at - near + findClusterBreak(tex.slice(at - near, at + 50), near, by > 0)
    return pos === at ? true : remove(Math.min(at, next), Math.max(at, next))
  }

/** Starts a paragraph or a list item. */
const newLine: StateCommand = ({ state, dispatch }) => {
  if (!state.selection.main.empty) {
    const emptied = state.update({ changes: state.selection.main, userEvent: 'delete.selection' })
    dispatch(emptied)
    state = emptied.state
  }
  const { tex, layout, head } = draftOf(state)
  const note = around(layout, head)[0]
  if (NOTES.has(note?.name) && note.close[0] === head) {
    dispatch(state.update({ selection: { anchor: note.close[1] }, scrollIntoView: true }))
    return true
  }
  const field = fieldAt(layout, head)
  if (field) {
    const next = layout.breaks.find(({ at }) => at >= field[1])
    if (next) dispatch(state.update({ selection: { anchor: rest(layout, next.to) }, scrollIntoView: true }))
    return true
  }

  // At the end of a style, the new line is outside of it.
  let at = head
  let outer = around(layout, at)
  while (outer[0]?.kind === 'inline' && outer[0].close[0] === at) at = outer.shift()!.close[1]
  const styles = stylesAt(layout, at)
  const closed = styles.map(() => '}').join('')
  const opened = styles.map(({ open }) => tex.slice(...open)).reverse().join('')
  let block = outer[styles.length]
  if (block?.kind === 'term') {
    const list = outer[styles.length + 1]
    const end = list.items.find(([start]) => start > at)?.[0] ?? list.close[0]
    // From the term to its meaning. An item with neither ends the list.
    if (visibleText(tex, layout, block.open[1], end, () => '[]').trim()) {
      dispatch(state.update({ selection: { anchor: block.close[1] }, scrollIntoView: true }))
      return true
    }
    block = list
  }

  if (block?.kind === 'heading' || block?.kind === 'caption') {
    const isAtStart = head === block.open[1] && head < block.close[0]
    if (isAtStart) dispatch(change(state, { from: block.open[0], insert: '\n\n' }))
    else if (at === block.close[0] || block.kind === 'caption') {
      let end = block.close[1]
      // A label belongs to its heading.
      for (let piece = layout.startingAt.get(end); piece?.rest && tex.slice(piece.from, piece.to).trim() && !layout.blockStarts.has(end); piece = layout.startingAt.get(end)) end = piece.to
      dispatch(change(state, { from: end, insert: `\n\n${missingLines(tex, end, 'after')}` }, end + 2))
    } else {
      const insert = `${closed}}\n\n${opened}`
      dispatch(change(state, [{ from: at, insert }, { from: block.close[0], to: block.close[1] }], at + insert.length))
    }
    return true
  }
  if (block?.kind === 'list') {
    const index = block.items.findLastIndex(([, start]) => start <= at)
    const [from, start] = block.items[index]
    const end = block.items[index + 1]?.[0] ?? block.close[0]
    const isLast = index === block.items.length - 1
    if (visibleText(tex, layout, start, end, () => '[]').trim()) {
      const insert = `${closed}\n${newItem(block.name)}${opened}`
      dispatch(change(state, { from: at, insert }, at + (block.name === 'description' ? closed.length + 7 : insert.length)))
      return true
    }
    // An empty item ends the list.
    const parent = around(layout, block.open[0])[0]
    const isNested = parent?.kind === 'list'
    if (block.items.length === 1) {
      const [open, close] = [block.open[0], block.close[1]]
      const insert = isNested ? newItem(parent.name) : missingLines(tex, open, 'before')
      dispatch(change(state, { from: open, to: close, insert: insert + (isNested ? '' : missingLines(tex, close, 'after')) }, open + (isNested ? 6 : insert.length)))
    } else if (isLast) {
      const before = layout.breaks.findLast((other) => other.at < from)!
      const text = isNested ? `\n${newItem(parent.name)}` : '\n\n'
      const after = isNested ? '' : missingLines(tex, block.close[1], 'after')
      const cursor = block.close[1] - (end - before.from) + 1 + (isNested ? 7 : 2)
      dispatch(change(state, [{ from: before.from, to: end, insert: '\n' }, { from: block.close[1], insert: text + after }], cursor))
    } else if (index === 0) dispatch(change(state, takeOutFirst(tex, layout, block)))
    else if (!isNested) {
      const insert = `\\end{${block.name}}\n\n`
      dispatch(change(state, { from, to: termOf(layout, start)?.close[1] ?? start, insert: `${insert}\n\n${listLike(tex, block)}` }, from + insert.length))
    }
    return true
  }
  const insert = `${closed}\n\n${opened}`
  const lines = !styles.length && /^[ \t]*\n/.test(tex.slice(at)) ? missingLines(tex, at, 'after') : ''
  dispatch(change(state, { from: at, insert: insert + lines }, at + insert.length))
  return true
}

const lineBreak: StateCommand = ({ state, dispatch }) => {
  const { tex, layout, head } = draftOf(state)
  const { from } = contentAt(tex, layout, head)
  // These have one line.
  const hasOneLine = around(layout, head).some(({ kind }) => ['comment', 'caption', 'term'].includes(kind))
  if (!state.selection.main.empty || from >= head || hasOneLine) return true
  const lineEnd = /^[ \t]*\n/.exec(tex.slice(head))?.[0]
  dispatch(change(state, { from: head, insert: lineEnd ? '\\\\' : '\\\\\n' }, head + 2 + (lineEnd?.length ?? 1)))
  return true
}

/** Selects the title, the authors, or everything below them. */
const selectAll: StateCommand = ({ state, dispatch }) => {
  const { layout, head } = draftOf(state)
  const [from, to] = fieldAt(layout, head) ?? [rest(layout, layout.body[0]), rest(layout, layout.body[1])]
  dispatch(state.update({ selection: { anchor: from, head: to }, userEvent: 'select' }))
  return true
}

export type Style = 'textbf' | 'emph' | 'underline' | 'textsuperscript' | 'textsubscript' | 'texttt' | 'textsc'
const SAME_STYLE: Record<Style, string[]> = {
  textbf: ['textbf'], emph: ['emph', 'textit', 'textsl'], underline: ['underline'], textsuperscript: ['textsuperscript'],
  textsubscript: ['textsubscript'], texttt: ['texttt'], textsc: ['textsc']
}
const STYLES = Object.keys(SAME_STYLE) as Style[]

/** The commands that only change the look of the text at `pos`, from the inside out. */
function stylesAt(layout: Layout, pos: number): Pair[] {
  const outer = around(layout, pos)
  const end = outer.findIndex(({ kind }) => kind !== 'inline')
  return end < 0 ? outer : outer.slice(0, end)
}

/** Bold, italic and the like, on or off. */
export const toggleStyle =
  (command: Style, onlyOff = false): StateCommand =>
  ({ state, dispatch }) => {
    const { tex, layout, head } = draftOf(state)
    const { from, to, empty } = state.selection.main
    const isSame = ({ kind, name }: Pair) => kind === 'inline' && SAME_STYLE[command].includes(name)
    /** The styles up to this one, and the LaTeX that ends them and starts the inner ones again. */
    const find = (pos: number) => {
      const all = stylesAt(layout, pos)
      const inner = all.slice(0, all.findIndex(isSame))
      const reopen = inner.map(({ open }) => tex.slice(...open)).reverse().join('')
      return { pair: all.find(isSame), inner, close: '}'.repeat(inner.length + 1) + reopen, reopen }
    }
    if (empty) {
      const { pair, inner, close, reopen } = find(head)
      if (!pair && onlyOff) return true
      if (!pair) dispatch(change(state, { from: head, insert: `\\${command}{}` }, head + command.length + 2))
      else if (pair.open[1] === pair.close[0]) dispatch(change(state, { from: pair.open[0], to: pair.close[1] }, pair.open[0]))
      else if (pair.close[0] === head) dispatch(change(state, [], pair.close[1]))
      else {
        const insert = close + '}'.repeat(inner.length) + tex.slice(...pair.open) + reopen
        dispatch(change(state, { from: head, insert }, head + close.length))
      }
      return true
    }

    // The selected text, in parts that can each have a style around them.
    const parts: { from: number; to: number }[] = []
    const isWithin = (pair: Pair, other: Pair) => pair.open[1] <= other.open[0] && other.close[1] <= pair.close[0]
    const whole = layout.pairs.filter(
      (pair) =>
        pair.kind === 'inline' && !isSame(pair) && from <= pair.open[0] && pair.close[1] <= to &&
        !layout.breaks.some(({ at }) => pair.open[1] <= at && at < pair.close[0]) &&
        !layout.pairs.some((other) => isWithin(pair, other) && (other.kind !== 'inline' || isSame(other)))
    )
    const edges = new Set(layout.pairs.filter((pair) => !whole.includes(pair)).flatMap(({ open, close }) => [open[0], close[0]]))
    const inWhole = new Set(whole.flatMap(({ open, close }) => [open[0], close[0]]))
    let start = -1
    const end = (at: number) => {
      if (start >= 0 && tex.slice(start, at).trim()) parts.push({ from: start, to: at })
      start = -1
    }
    let at = layout.pieces.find((piece) => piece.from < from && from < piece.to)?.to ?? from
    while (at < to) {
      const piece = layout.startingAt.get(at)
      if (breakAt(layout, at) || edges.has(at) || (piece?.rest && !inWhole.has(at)) || (piece && piece.to > to)) end(at)
      else if (start < 0) start = at
      at = piece?.to ?? at + 1
    }
    end(at)
    for (const part of parts) {
      // All of the text in another style. The new one goes around it.
      for (const { kind, open, close } of around(layout, part.from)) {
        if (kind !== 'inline' || isSame({ kind, name: tex.slice(open[0] + 1, open[1] - 1) } as Pair)) break
        if (open[1] === part.from && close[0] === part.to) [part.from, part.to] = [open[0], close[1]]
      }
    }

    const styled = (part: { from: number }) => find(part.from).pair
    const plainParts = onlyOff ? [] : parts.filter((part) => !styled(part))
    const changes = plainParts.length
      ? plainParts.flatMap((part) => [{ from: part.from, insert: `\\${command}{` }, { from: part.to, insert: '}' }])
      : [...new Set(parts.map(styled).filter((pair) => pair !== undefined))].flatMap((pair) => {
          const { open, close } = pair
          const own = parts.filter((part) => styled(part) === pair)
          const [first, last] = [own[0].from, own.at(-1)!.to]
          const after = find(last)
          return [
            first === open[1] ? { from: open[0], to: open[1] } : { from: first, insert: find(first).close },
            last === close[0]
              ? { from: close[0], to: close[1] }
              : { from: last, insert: '}'.repeat(after.inner.length) + tex.slice(...open) + after.reopen }
          ]
        })
    if (!changes.length) return true
    const set = state.changes(changes)
    dispatch(state.update({ changes: set, selection: { anchor: set.mapPos(from, 1), head: set.mapPos(to, -1) }, userEvent: 'input', annotations: checked.of(true) }))
    return true
  }

/** Takes all styles off the selected text, in one step. */
export const clearStyles: StateCommand = ({ state, dispatch }) => {
  let now = state
  let changes = state.changes()
  for (const style of STYLES) {
    toggleStyle(style, true)({
      state: now,
      dispatch(tr) {
        changes = changes.compose(tr.changes)
        now = tr.state
      }
    })
  }
  if (now !== state) dispatch(state.update({ changes, selection: now.selection, userEvent: 'input', annotations: checked.of(true) }))
  return true
}

/** Makes the paragraph with the cursor a heading of this level, or text again. */
export const setHeading =
  (name: string): StateCommand =>
  ({ state, dispatch }) => {
    const { tex, layout, head } = draftOf(state)
    const { from, to } = contentAt(tex, layout, head)
    const outer = around(layout, from)
    const current = outer.find(({ kind }) => kind === 'heading')
    if (current && !name) dispatch(change(state, unwrap(tex, layout, current)))
    else if (current) dispatch(change(state, { from: current.open[0] + 1, to: current.open[0] + 1 + current.name.replace('*', '').length, insert: name }))
    else if (name && !fieldAt(layout, from) && !outer.length && canWrap(layout, from, to)) {
      dispatch(change(state, from === to ? { from, insert: `\\${name}{}` } : [{ from, insert: `\\${name}{` }, { from: to, insert: '}' }], from === to ? from + name.length + 2 : undefined))
    }
    return true
  }

export type ListName = 'itemize' | 'enumerate' | 'description'

/** The changes that make one kind of list another. */
function changeList(tex: string, layout: Layout, { name: old, open, items }: Pair, name: ListName) {
  if (old === name) return []
  if (old === 'description') return items.flatMap(([, start]) => dropFromItem(tex, layout, start))
  if (name !== 'description') return []
  return items.flatMap(([from, start], i) => {
    // An item can have text in brackets already.
    if (/\\item\s*\[/.test(tex.slice(i ? from : open[0], start))) return []
    const bold = layout.pairs.find((pair) => pair.kind === 'inline' && pair.name === 'textbf' && pair.open[0] === start)
    const command = start - /\s*$/.exec(tex.slice(from, start))![0].length
    if (!bold || tex.slice(bold.open[1], bold.close[0]).includes(']')) return [{ from: command, to: start, insert: '[] ' }]
    const space = /^ */.exec(tex.slice(bold.close[1]))![0].length
    return [{ from: command, to: bold.open[1], insert: '[' }, { from: bold.close[0], to: bold.close[1] + space, insert: '] ' }]
  })
}

/**
 * Makes the selected paragraphs a list, changes the kind of a list, or makes it paragraphs again.
 * The label is what each item starts with, such as `(\alph*)`. Without one, any list of this kind counts as the same.
 */
export const toggleList =
  (name: ListName, label?: string): StateCommand =>
  ({ state, dispatch }) => {
    const { tex, layout, head } = draftOf(state)
    const { main } = state.selection
    const first = contentAt(tex, layout, main.empty ? head : main.from)
    const last = main.empty ? first : contentAt(tex, layout, main.to)
    const outer = around(layout, first.from)
    const list = outer.find(({ kind }) => kind === 'list')
    const depth = Math.min(outer.filter((pair) => pair.kind === 'list' && pair !== list && pair.name === name).length, 3)
    // LaTeX does not need to be told what it does by itself.
    const own = label === LABELS[name][depth] ? '' : (label ?? '')
    const load = own ? loadPackage(tex, 'enumitem') : null
    const others = load ? [load] : []
    if (list && list.name === name && (label === undefined || label === labelOf(tex, layout, list))) dispatch(change(state, unwrap(tex, layout, list)))
    else if (list) {
      const { length, settings } = listStart(tex.slice(...list.open))
      const kept = list.name === name ? settings : withResume(settings, false)
      dispatch(
        change(state, [
          ...others,
          { from: list.open[0], to: list.open[0] + length, insert: beginList(name, withLabel(kept, own)) },
          ...changeList(tex, layout, list, name),
          { from: list.close[0], to: list.close[0] + `\\end{${list.name}}`.length, insert: `\\end{${name}}` }
        ])
      )
    } else if (!fieldAt(layout, first.from) && outer.every(({ kind }) => kind === 'environment') && canWrap(layout, first.from, last.to)) {
      const ends = layout.breaks.filter(({ at }) => first.from < at && at < last.to)
      const begin = `${beginList(name, withLabel('', own))}\n`
      const isEmpty = first.from === last.to
      dispatch(
        change(
          state,
          [
            ...others,
            { from: first.from, insert: begin + newItem(name) + (isEmpty ? `\n\\end{${name}}` : '') },
            ...ends.map(({ from, to }) => ({ from, to, insert: `\n${newItem(name)}` })),
            ...(isEmpty ? [] : [{ from: last.to, insert: `\n\\end{${name}}` }])
          ],
          isEmpty ? first.from + (load?.insert.length ?? 0) + begin.length + 6 : undefined
        )
      )
    }
    return true
  }

/** What the items of a list start with, as LaTeX. */
function labelOf(tex: string, layout: Layout, list: Pair): string {
  const depth = around(layout, list.open[0]).filter(({ kind, name }) => kind === 'list' && name === list.name).length
  return readSettings(listStart(tex.slice(...list.open)).settings).label ?? LABELS[list.name][Math.min(depth, 3)]
}

/** Makes a numbered list go on where the one above stopped, or start at 1 again. */
export const resumeList: StateCommand = ({ state, dispatch }) => {
  const { tex, layout, head } = draftOf(state)
  const list = around(layout, head).find(({ kind }) => kind === 'list')
  if (list?.name !== 'enumerate') return true
  const { length, settings } = listStart(tex.slice(...list.open))
  const isResumed = !readSettings(settings).isResumed
  const load = isResumed && loadPackage(tex, 'enumitem')
  const insert = beginList(list.name, withResume(settings, isResumed))
  dispatch(change(state, [...(load ? [load] : []), { from: list.open[0], to: list.open[0] + length, insert }]))
  return true
}

/** What starts a list when it is typed at the start of a paragraph, followed by a space. */
const LIST_STARTS: [RegExp, ListName, string][] = [
  [/^[*•-]$/, 'itemize', '\\textbullet'],
  [/^–$/, 'itemize', '--'],
  [/^1\.$/, 'enumerate', '\\arabic*.'],
  [/^1\)$/, 'enumerate', '\\arabic*)'],
  [/^\(1\)$/, 'enumerate', '(\\arabic*)'],
  [/^a\)$/, 'enumerate', '\\alph*)'],
  [/^\(a\)$/, 'enumerate', '(\\alph*)'],
  [/^i\)$/, 'enumerate', '\\roman*)'],
  [/^\(i\)$/, 'enumerate', '(\\roman*)']
]

/** Typing "- " or "1. " starts a list. Undoing once brings back what was typed. */
const startList: StateCommand = ({ state, dispatch }) => {
  if (!state.selection.main.empty) return false
  const { tex, layout, head } = draftOf(state)
  const { from } = contentAt(tex, layout, head)
  if (head - from > 20 || around(layout, head).some(({ kind }) => kind !== 'environment')) return false
  const start = visibleText(tex, layout, from, head, () => '[]')
  const found = LIST_STARTS.find(([pattern]) => pattern.test(start))
  if (!found) return false
  const typed = state.update({ changes: { from: head, insert: ' ' }, selection: { anchor: head + 1 }, userEvent: 'input.type', scrollIntoView: true })
  dispatch(typed)
  const bare = typed.state.update({ changes: { from, to: head + 1 }, annotations: checked.of(true) })
  toggleList(found[1], found[2])({
    state: bare.state,
    dispatch: (tr) =>
      dispatch(
        typed.state.update({
          changes: bare.changes.compose(tr.changes),
          selection: tr.newSelection,
          userEvent: 'input',
          annotations: [checked.of(true), isolateHistory.of('full')],
          scrollIntoView: true
        })
      )
  })
  return true
}

const PLACES = [...ALIGNMENTS, 'quote']

/** Places the selected paragraphs to the left, in the middle or to the right, or makes them a quote. An empty name makes them ordinary text. */
export const setPlace =
  (name: string): StateCommand =>
  ({ state, dispatch }) => {
    const { tex, layout, head } = draftOf(state)
    const { main } = state.selection
    const { from } = contentAt(tex, layout, main.empty ? head : main.from)
    const { to } = contentAt(tex, layout, main.empty ? head : main.to)
    const outer = around(layout, from)
    const own = outer.find((pair) => pair.kind === 'environment' && PLACES.includes(pair.name))
    if (own?.name === name || (!own && !name)) return true
    const begin = name && `\\begin{${name}}\n`
    const end = name && `\n\\end{${name}}`
    const isWhole = own && (outer[0] !== own || to > own.close[0] || !canWrap(layout, from, to))
    if (own) {
      const before = !isWhole && visibleText(tex, layout, own.open[1], from, () => '[]').trim()
      const after = !isWhole && visibleText(tex, layout, to, own.close[0], () => '[]').trim()
      const lines = (at: number, side: 'before' | 'after') => missingLines(tex, at, side)
      const [left, right] = [layout.breaks.findLast(({ at }) => at < from), breakAt(layout, layout.breaks.find(({ at }) => at >= to)?.at ?? -1)]
      dispatch(
        change(state, [
          before
            ? { from: left!.from, to: from, insert: `\n\\end{${own.name}}\n\n${begin}` }
            : { from: own.open[0], to: own.open[1], insert: lines(own.open[0], 'before') + begin },
          after
            ? { from: to, to: right!.to, insert: `${end}\n\n\\begin{${own.name}}\n` }
            : { from: own.close[0], to: own.close[1], insert: (name ? `${/\n[ \t]*$/.test(tex.slice(0, own.close[0])) ? '' : '\n'}${end.trim()}` : '') + lines(own.close[1], 'after') }
        ])
      )
    } else if (!fieldAt(layout, from) && outer.every(({ kind }) => kind === 'environment') && canWrap(layout, from, to)) {
      const isEmpty = from === to
      dispatch(change(state, isEmpty ? { from, insert: `${begin}${end}` } : [{ from, insert: begin }, { from: to, insert: end }], isEmpty ? from + begin.length : undefined))
    }
    return true
  }

/** Puts a list item one level deeper, or one level up. On the first level, up takes it out of the list. */
export const moveItem =
  (by: -1 | 1): StateCommand =>
  ({ state, dispatch }) => {
    const { tex, layout, head } = draftOf(state)
    const lists = around(layout, head).filter(({ kind }) => kind === 'list')
    const [list, parent] = lists
    if (!list) return false
    const { name, open, close, items } = list
    const index = items.findLastIndex(([, start]) => start <= head)
    const [from, start] = items[index]
    const next = items[index + 1]?.[0]
    const end = (next ?? close[0]) - /\s*$/.exec(tex.slice(start, next ?? close[0]))![0].length
    // An item can have text in brackets instead of its dot.
    const item = tex.slice(index ? from : open[0] + tex.slice(...open).lastIndexOf('\\item'), start)
    if (by > 0) {
      // LaTeX allows four levels.
      if (index === 0 || lists.length > 3) return true
      const above = layout.pairs.find((pair) => pair.kind === 'list' && pair.name === name && pair.close[1] <= from && !tex.slice(pair.close[1], from).trim())
      dispatch(
        change(state, [
          above ? { from: above.close[0], to: start, insert: item } : { from, to: start, insert: `\\begin{${name}}\n${item}` },
          { from: end, insert: `\n\\end{${name}}` }
        ])
      )
      return true
    }
    const between = parent ? '\n' : '\n\n'
    const left = parent ? item : ''
    // Only a list of terms has terms.
    const term = parent?.name === 'description' ? (/\\item\s*\[/.test(item) || termOf(layout, start) ? [] : [{ from: start, insert: '[] ' }]) : parent ? dropFromItem(tex, layout, start) : dropTerm(layout, start)
    const before = parent ? '' : missingLines(tex, open[0], 'before')
    dispatch(
      change(state, [
        index ? { from, to: start, insert: `\\end{${name}}${between}${left}` } : { from: open[0], to: open[1], insert: before + left },
        ...term,
        next === undefined
          ? { from: end, to: close[1], insert: parent ? '' : missingLines(tex, close[1], 'after') }
          : { from: end, to: next, insert: `${between}${listLike(tex, list)}\n` }
      ])
    )
    return true
  }

// ---- Putting things in ----

/** Loads a package at the end of the preamble, where it does not get in the way of the others. */
function loadPackage(tex: string, name: keyof typeof NEEDS): { from: number; insert: string } | null {
  const start = /^[^%\n]*\\begin\{document\}/m.exec(tex)
  if (!start) return null
  const load = (names: string) => new RegExp(String.raw`^[^%\n]*\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\]\s*)?\{(?:[^{}]*,)?\s*${names}\s*[,}]`, 'm').exec(tex.slice(0, start.index))
  if (load(name === 'amsmath' ? '(?:amsmath|mathtools)' : name)) return null
  // These have the same symbols, and stop with an error when amssymb comes after them.
  if (name === 'amssymb' && (load('(?:newtxmath|newpxmath|newtx|newpx|unicode-math|mathabx|kpfonts|stix2?|mathdesign|fourier)') || /^[^%\n]*\\documentclass[^{}]*\{acmart\}/m.test(tex))) return null
  // This one has to come after them.
  const at = (/hyperref|amsmath/.test(name) && load('cleveref')?.index) || start.index
  // The older package writes `[(a)]`, which this one only knows with an option.
  const option = name === 'enumitem' && load('enumerate') ? '[shortlabels]' : ''
  return { from: at, insert: `\\usepackage${option}{${name}}\n` }
}

const isLastPart = (tex: string, { fixed }: Layout, at: number) => {
  const next = at + /^\s*/.exec(tex.slice(at))![0].length
  return next === tex.length || fixed.some(([from, to]) => from <= next && next < to)
}

/** What plain LaTeX does not know, of all that is written here. */
const NEEDS = {
  graphicx: /\\includegraphics(?![a-zA-Z])/,
  array: /\\arraybackslash(?![a-zA-Z])/,
  booktabs: /\\(?:top|mid|bottom)rule(?![a-zA-Z])/,
  adjustbox: /\\begin\{adjustbox\}/,
  enumitem: /\\begin\{(?:itemize|enumerate|description)\}\s*\[/,
  amsmath: /\\(?:text|[dt]frac|binom|operatorname|boldsymbol|iint|iiint|(?:over|under)set|[lr][vV]ert)(?![a-zA-Z])|\\begin\{(?:[pbBvV]?matrix|cases|aligned|gathered|split)\}/,
  hyperref: /\\(?:href|url|autoref)(?![a-zA-Z])/,
  amssymb: /\\(?:mathbb|mathfrak|nexists|therefore|because|square|[lr]times|rightarrowtail|twoheadrightarrow|[lg]eqslant|lesssim|gtrsim|varnothing|triangleq|subsetneq)(?![a-zA-Z])/
}

/** The packages that this LaTeX needs and the draft does not load. */
const packagesFor = (tex: string, latex: string) =>
  (Object.keys(NEEDS) as (keyof typeof NEEDS)[]).flatMap((name) => (NEEDS[name].test(latex) && loadPackage(tex, name)) || [])

/** Puts in LaTeX that needs lines of its own, after the paragraph, list or table with the cursor. */
function putAlone(state: EditorState, latex: string, cursor = latex.length): Transaction {
  const { tex, layout, head } = draftOf(state)
  const outer = around(layout, head).findLast(({ kind, name }) => kind !== 'environment' || name === 'abstract' || PLACES.includes(name))
  const line = contentAt(tex, layout, head)
  const at = fieldAt(layout, head) ? layout.body[0] : outer && outer.kind !== 'inline' && outer.kind !== 'group' ? outer.close[1] : line.to
  const before = missingLines(tex, at, 'before')
  // There is always a line to go on writing.
  const after = (isLastPart(tex, layout, at) && !latex.endsWith('\n\n') ? '\n\n' : '') + missingLines(tex, at, 'after')
  const packages = packagesFor(tex, latex)
  const added = packages.reduce((sum, { insert }) => sum + insert.length, 0)
  return change(state, [...packages, { from: at, insert: before + latex + after }], at + added + before.length + cursor)
}

/** Deletes something that has lines of its own, with one of the empty lines around it. */
function removeAlone(state: EditorState, from: number, to: number): Transaction {
  const tex = state.doc.toString()
  const isBetween = /\n[ \t]*\n[ \t]*$/.test(tex.slice(0, from))
  const after = isBetween ? (/^[ \t]*\n[ \t]*\n/.exec(tex.slice(to))?.[0].length ?? 0) : 0
  return change(state, { from, to: to + after }, from, 'delete')
}

const inCaption = (latex: string) => latex.indexOf('\\caption{') + '\\caption{'.length

/** Puts in an image with a caption, or changes the one at `target`. */
export function putFigure(state: EditorState, figure: Figure, target?: CardTarget): Transaction {
  if (target) return change(state, { from: target.from, to: target.to, insert: changeFigure(target.source, figure) })
  const latex = newFigure(figure, newLabel(state.doc.toString(), 'fig', /([^/]*?)(?:\.\w+)?$/.exec(figure.file)![1]))
  return putAlone(state, latex, inCaption(latex))
}

export function putTable(state: EditorState, table: Table, target?: CardTarget, caption = ''): Transaction {
  if (target) {
    const insert = changeTable(target.source, table)
    return change(state, [...packagesFor(state.doc.toString(), insert), { from: target.from, to: target.to, insert }])
  }
  const latex = newTable(table, newLabel(state.doc.toString(), 'tab'), caption)
  return putAlone(state, latex, inCaption(latex) + caption.length)
}

export function putCode(state: EditorState, code: string, target?: CardTarget): Transaction {
  const latex = `\\begin{verbatim}\n${code.replaceAll('\\end{verbatim}', '\\end {verbatim}')}\n\\end{verbatim}`
  if (target) return change(state, { from: target.from, to: target.to, insert: latex })
  return putAlone(state, `${latex}\n\n`)
}

/** A part that every paper has once is only shown when it is there already. */
export const putPart =
  (part: 'abstract' | 'tableofcontents' | 'newpage' | 'comment'): StateCommand =>
  ({ state, dispatch }) => {
    const { tex, layout } = draftOf(state)
    if (part === 'newpage') dispatch(putAlone(state, '\\newpage\n\n'))
    else if (part === 'comment') dispatch(putAlone(state, '% '))
    else {
      const latex = part === 'abstract' ? '\\begin{abstract}\n\n\\end{abstract}' : '\\tableofcontents'
      const old = layout.pairs.find(({ name }) => name === part)?.open[1] ?? layout.pieces.find(({ from, to }) => tex.slice(from, to) === latex)?.to
      if (old !== undefined) dispatch(state.update({ selection: { anchor: rest(layout, old) }, scrollIntoView: true }))
      else {
        const abstract = layout.pairs.find(({ name }) => name === 'abstract')
        const at = part === 'tableofcontents' && abstract ? abstract.close[1] : layout.body[0]
        const before = missingLines(tex, at, 'before')
        const cursor = part === 'abstract' ? '\\begin{abstract}\n'.length : latex.length
        dispatch(change(state, { from: at, insert: `${before}${latex}${missingLines(tex, at, 'after') || (at === layout.body[0] ? '\n\n' : '')}` }, at + before.length + cursor))
      }
    }
    return true
  }

/** Puts LaTeX within a line, with the cursor at `cursor` in it. */
function putInLine(state: EditorState, latex: string, cursor = latex.length, others: { from: number; insert: string }[] = []): Transaction {
  const { tex, layout, head } = draftOf(state)
  const { from, to } = state.selection.main
  const at = from === to ? head : to
  const edit = safeEdit(tex, layout, at, at, latex)
  const before = others.reduce((sum, other) => sum + (other.from <= at ? other.insert.length : 0), 0)
  return change(state, [...others, ...edit.changes], edit.cursor - latex.length + cursor + before)
}

/** "Figure 2", which stays right when the numbers change. */
export function putReference(state: EditorState, { kind, title, label, at }: Target): Transaction {
  const own = label ?? newLabel(state.doc.toString(), ({ Section: 'sec', Figure: 'fig', Table: 'tab', Equation: 'eq' } as const)[kind], kind === 'Equation' ? '' : title)
  const text = kind === 'Equation' ? `Equation~(\\ref{${own}})` : `${kind}~\\ref{${own}}`
  return putInLine(state, text, undefined, label ? [] : [{ from: at, insert: `\\label{${own}}` }])
}

export const putFootnote: StateCommand = ({ state, dispatch }) => {
  const { layout, head } = draftOf(state)
  const command = fieldAt(layout, head) ? '\\thanks{' : '\\footnote{'
  if (!noNotes(layout, head)) dispatch(putInLine(state, `${command}}`, command.length))
  return true
}
/** LaTeX cannot print a footnote from a heading, a caption or another footnote. */
const noNotes = (layout: Layout, at: number) => around(layout, at).some(({ kind, name }) => kind === 'heading' || kind === 'caption' || NOTES.has(name))

export interface Link {
  address: string
  text: string
}

const linkPair = (layout: Layout, at: number) => around(layout, at).find(({ kind, name }) => kind === 'inline' && name === 'href')

/** The link at the cursor, or the selected text for a new one. */
export function linkAt(state: EditorState): Link & { isNew: boolean } {
  const { tex, layout, head } = draftOf(state)
  const { from, to } = state.selection.main
  const pair = linkPair(layout, head)
  if (!pair) return { address: '', text: canLink(layout, from, to) ? visibleText(tex, layout, from, to, () => '') : '', isNew: true }
  const [, latex] = /^\\href\s*(?:\[[^\]]*\]\s*)?\{([^]*)\}\s*\{$/.exec(tex.slice(...pair.open))!
  return { address: address(latex), text: visibleText(tex, layout, pair.open[1], pair.close[0], () => ''), isNew: false }
}
const canLink = (layout: Layout, from: number, to: number) =>
  from < to && !isPart(layout, from, to) && canWrap(layout, from, to) &&
  !layout.breaks.some(({ at }) => from <= at && at < to) && !layout.pairs.some(({ name, open }) => name === 'href' && from <= open[0] && open[0] < to)

/** Makes or changes the link at the cursor. Without an address, only its text stays. */
export function putLink(state: EditorState, { address: typed, text }: Link): Transaction {
  const { tex, layout, head } = draftOf(state)
  const { from, to } = state.selection.main
  const pair = linkPair(layout, head)
  const old = linkAt(state)
  const own = escapeText(text.trim() || typed.trim())
  const open = `\\href{${addressLatex(typed.trim())}}{`
  if (pair) {
    const content = text === old.text ? [] : [{ from: pair.open[1], to: pair.close[0], insert: own }]
    const ends = (insert: string, end: string) => [{ from: pair.open[0], to: pair.open[1], insert }, ...content, { from: pair.close[0], to: pair.close[1], insert: end }]
    return change(state, typed.trim() ? ends(open, '}') : ends('', ''))
  }
  if (!typed.trim()) return state.update({})
  const load = loadPackage(tex, 'hyperref')
  const others = load ? [load] : []
  if (!old.text) return putInLine(state, `${open}${own}}`, undefined, others)
  const changes = text === old.text ? [{ from, insert: open }, { from: to, insert: '}' }] : [{ from, to, insert: `${open}${own}}` }]
  const set = state.changes([...others, ...changes])
  return change(state, set, set.mapPos(to, 1))
}

/** Puts in a formula, or changes the one at `target`. An empty one is removed. */
export function putFormula(state: EditorState, latex: string, display: boolean, target?: FormulaTarget): Transaction {
  const { tex, layout, head } = draftOf(state)
  if (!latex) return target ? change(state, { from: target.from, to: target.to }, undefined, 'delete') : state.update({})
  const packages = packagesFor(tex, latex)
  const added = packages.reduce((sum, { insert }) => sum + insert.length, 0)
  const put = (changes: ChangeSpec, cursor?: number) => change(state, [...packages, changes], cursor && cursor + added)
  // A bracket would end the term.
  const isBare = around(layout, target?.from ?? head)[0]?.kind === 'term' && latex.includes(']')
  if (target && target.display === display && !isBare) {
    const source = tex.slice(target.from, target.to)
    const inner = formulaBody(source)
    const at = source.indexOf(inner)
    // Keeps its label and the kind of formula it is.
    const isWhole = inner && at >= 0
    const { from, to } = isWhole ? { from: target.from + at, to: target.from + at + inner.length } : target
    return put({ from, to, insert: isWhole ? latex : display ? `\\[\n${latex}\n\\]` : `$${latex}$` })
  }
  const from = target?.from ?? head
  const to = target?.to ?? head
  const canBeAlone = !fieldAt(layout, from) && around(layout, from).every(({ kind }) => kind === 'list' || kind === 'environment')
  if (!display || !canBeAlone) {
    const insert = isBare ? `{$${latex}$}` : `$${latex}$`
    return put({ from, to, insert }, from + insert.length)
  }
  const start = /(?:^|\n)[ \t]*$/.test(tex.slice(0, from)) ? '' : '\n'
  const text = `${start}\\begin{equation}\n${latex}\n\\end{equation}\n`
  const endsHere = !tex.slice(to, contentAt(tex, layout, from).to).trim()
  const next = to + /^\s*/.exec(tex.slice(to))![0].length
  // There is a line between it and what follows already.
  if (endsHere && (layout.blocks.some((block) => block.from === next) || layout.fixed.some(([start]) => start === next))) {
    return put({ from, to: next, insert: `${text}\n` }, from + text.length + 1)
  }
  // At the end of a paragraph, writing goes on in a new one.
  return endsHere
    ? put({ from, to, insert: `${text}\n${missingLines(tex, to, 'after')}` }, from + text.length + 1)
    : put({ from, to: to + /^[ \t]*/.exec(tex.slice(to))![0].length, insert: text }, from + text.length)
}

export interface Format {
  styles: Style[]
  heading: string
  list: string
  /** What its items start with, as LaTeX. */
  label: string
  /** Whether it goes on counting where the one above stopped. */
  isResumed: boolean
  /** How the paragraph is placed, such as `center` or `quote`. */
  place: string
  isLink: boolean
  /** Whether a footnote can be put here. */
  canNote: boolean
  canUndo: boolean
  canRedo: boolean
}

/** How the text at the cursor looks, for the buttons. */
export function formatAt(state: EditorState): Format | null {
  const shown = state.field(shownDraft, false)
  if (!shown) return null
  const { head } = state.selection.main
  const outer = around(shown.layout, head)
  const list = outer.find(({ kind }) => kind === 'list')
  return {
    styles: STYLES.filter((style) => outer.some(({ kind, name }) => kind === 'inline' && SAME_STYLE[style].includes(name))),
    heading: outer.find(({ kind }) => kind === 'heading')?.name.replace('*', '') ?? '',
    list: list?.name ?? '',
    label: list ? labelOf(shown.tex, shown.layout, list) : '',
    isResumed: !!list && readSettings(listStart(shown.tex.slice(...list.open)).settings).isResumed,
    place: outer.find(({ kind, name }) => kind === 'environment' && PLACES.includes(name))?.name ?? '',
    isLink: !!linkPair(shown.layout, head),
    canNote: !noNotes(shown.layout, head),
    canUndo: undoDepth(state) > 0,
    canRedo: redoDepth(state) > 0
  }
}

const keys = keymap.of([
  { key: 'ArrowLeft', run: move(-1, false), shift: move(-1, true) },
  { key: 'ArrowRight', run: move(1, false), shift: move(1, true) },
  { key: 'Mod-ArrowLeft', run: move(-1, false, true), shift: move(-1, true, true) },
  { key: 'Mod-ArrowRight', run: move(1, false, true), shift: move(1, true, true) },
  { key: 'Backspace', run: erase(-1), shift: erase(-1) },
  { key: 'Delete', run: erase(1) },
  { key: 'Mod-Backspace', run: erase(-1, true) },
  { key: 'Mod-Delete', run: erase(1, true) },
  { key: 'Enter', run: newLine, shift: lineBreak },
  { key: 'Mod-a', run: selectAll },
  { key: 'Mod-b', run: toggleStyle('textbf') },
  { key: 'Mod-i', run: toggleStyle('emph') },
  { key: 'Mod-u', run: toggleStyle('underline') },
  { key: 'Mod-.', run: toggleStyle('textsuperscript') },
  { key: 'Mod-,', run: toggleStyle('textsubscript') },
  { key: 'Mod-\\', run: clearStyles },
  { key: 'Mod-Alt-0', run: setHeading('') },
  { key: 'Mod-Alt-1', run: setHeading('section') },
  { key: 'Mod-Alt-2', run: setHeading('subsection') },
  { key: 'Mod-Alt-3', run: setHeading('subsubsection') },
  { key: 'Mod-Shift-7', run: toggleList('enumerate') },
  { key: 'Mod-Shift-8', run: toggleList('itemize') },
  { key: 'Space', run: startList },
  { key: 'Mod-Shift-l', run: setPlace('flushleft') },
  { key: 'Mod-Shift-e', run: setPlace('center') },
  { key: 'Mod-Shift-r', run: setPlace('flushright') },
  { key: 'Mod-Shift-j', run: setPlace('') },
  { key: 'Mod-Alt-f', run: putFootnote },
  // Outside of a list, Tab goes to the next button, so that nobody is stuck here without a mouse.
  { key: 'Tab', run: moveItem(1), shift: moveItem(-1) }
])

export const textView = (options: Options): Extension => [
  optionsOf.of(options),
  shownDraft,
  hidesLatex.of(true),
  EditorView.editorAttributes.of({ class: 'text-view' }),
  guard,
  clipboard,
  keys,
  keymap.of([{ key: 'Mod-k', run: () => (options.onLink(), true) }]),
  onlyVisible
]
