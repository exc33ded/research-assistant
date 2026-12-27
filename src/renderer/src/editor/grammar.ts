import { isolateHistory } from '@codemirror/commands'
import { EditorSelection, type EditorState, type Extension, Facet, Prec, RangeSet, StateEffect, StateField, type Text } from '@codemirror/state'
import { closeHoverTooltips, Decoration, EditorView, hoverTooltip, keymap, showTooltip, type Tooltip, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { Dialect, WorkerLinter } from 'harper.js'
import { binary } from 'harper.js/binary'
import { libraryPapers } from './citations'
import { type Prose, paragraphs } from './prose'

const PAUSE_MS = 500
const LOAD_TIMEOUT_MS = 60_000
const MOST_FIXES = 3
const IGNORED = 'ignored-language-marks'

/** Harper's rules that are wrong or unwanted in most papers. Chosen from its false alarms in three published ones. */
const OFF = [
  'LongSentences', 'OxfordComma', 'DisjointPrefixes', 'SplitWords', 'CompoundNouns', 'CondenseAllThe', 'OrthographicConsistency',
  'DiscourseMarkers', 'UseEllipsisCharacter', 'NumericRangeEnDash', 'QuoteSpacing', 'Spaces', 'FillerWords', 'MassNouns',
  'ExpandMemoryShorthands', 'LitotesDirectPositive', 'QuiteQuiet'
]

export const ENGLISH = {
  American: Dialect.American,
  British: Dialect.British,
  Indian: Dialect.Indian,
  Australian: Dialect.Australian,
  Canadian: Dialect.Canadian
}
export type English = keyof typeof ENGLISH

/** The spelling to check for. Null turns language marks off. */
export const spelling = Facet.define<English | null, English | null>({ combine: (values) => values[0] ?? null })

interface Fix {
  label: string
  insert: string
  /** Added behind the words instead of replacing them. */
  after: boolean
}

/** Something Harper found, with positions in the plain text of its paragraph. */
interface Found {
  start: number
  end: number
  rule: string
  message: string
  fixes: Fix[]
}

export interface LanguageMark extends Omit<Found, 'start' | 'end'> {
  from: number
  to: number
  words: string
}

const setMarks = StateEffect.define<readonly LanguageMark[]>()
const openCard = StateEffect.define<LanguageMark | null>()

const marksField = StateField.define<readonly LanguageMark[]>({
  create: () => [],
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setMarks)) return effect.value
    if (!tr.docChanged) return value
    // Typing only ever removes marks. New ones come after a pause.
    return value
      .filter(({ from, to }) => !tr.changes.touchesRange(from, to))
      .map((mark) => ({ ...mark, from: tr.changes.mapPos(mark.from, 1), to: tr.changes.mapPos(mark.to, -1) }))
  },
  provide: (field) =>
    // Drawn inside the lines of the review marks, which cover whole sentences.
    Prec.high(
      EditorView.decorations.from(field, (marks) =>
        RangeSet.of(marks.map(({ from, to }) => Decoration.mark({ class: 'language-mark' }).range(from, to)), true)
      )
    )
})

/** Names such as wav2vec, BLEU and mBART. */
function isTechnical(text: string, start: number): boolean {
  const word = /\S*$/.exec(text.slice(0, start))![0] + /^\S*/.exec(text.slice(start))![0]
  return /\d|\p{L}\p{Lu}/u.test(word)
}

/** Titles and authors hold most of the names and terms that a dictionary does not know. */
function wordsOfLibrary(state: EditorState): Set<string> {
  const text = state.facet(libraryPapers).flatMap(({ title, authors }) => [title, ...authors]).join(' ')
  return new Set(text.toLowerCase().match(/[\p{L}'’]+/gu))
}

const checker = ViewPlugin.fromClass(
  class {
    private linter: Promise<WorkerLinter> | undefined
    private english: English | null = null
    private timer: ReturnType<typeof setTimeout> | undefined
    private running = false
    private stopped = false
    private read: { doc?: Text; prose: Prose[] } = { prose: [] }
    /** By the text of the paragraph, so an unchanged one is never checked again. */
    private known = new Map<string, Found[]>()
    private library: Set<string>

    constructor(readonly view: EditorView) {
      this.library = wordsOfLibrary(view.state)
      this.wait()
    }

    update({ docChanged, selectionSet, startState, state }: ViewUpdate) {
      const papersChanged = startState.facet(libraryPapers) !== state.facet(libraryPapers)
      if (papersChanged) this.library = wordsOfLibrary(state)
      // A mark that was held back for the cursor is shown once the cursor has moved on.
      if (docChanged || selectionSet || papersChanged || startState.facet(spelling) !== state.facet(spelling)) this.wait()
    }

    private wait() {
      clearTimeout(this.timer)
      this.timer = setTimeout(() => {
        this.timer = undefined
        this.show()
        void this.run()
      }, PAUSE_MS)
    }

    private prose(): Prose[] {
      const { doc } = this.view.state
      if (this.read.doc !== doc) this.read = { doc, prose: paragraphs(doc.toString()) }
      return this.read.prose
    }

    /** At the first pause, so that opening a draft does not wait for 20 MB. */
    private async load(english: English): Promise<WorkerLinter> {
      // The page and the worker each load the file. When both did so at once, one of them sometimes failed.
      await binary.setup()
      const linter = new WorkerLinter({ binary, dialect: ENGLISH[english] })
      // A worker that cannot start never answers.
      const tooLate = new Promise<never>((_, reject) => setTimeout(reject, LOAD_TIMEOUT_MS, new Error('Harper did not start.')))
      const config = await Promise.race([linter.getLintConfig(), tooLate])
      for (const rule of OFF) config[rule] = false
      await linter.setLintConfig(config)
      return linter
    }

    private unload() {
      this.linter?.then((linter) => linter.dispose(), () => {})
      this.linter = undefined
    }

    /** Checks new and changed paragraphs one by one. Stops while the user types, and the next pause starts it again. */
    private async run() {
      if (this.running) return
      this.running = true
      const english = this.view.state.facet(spelling)
      if (english !== this.english) {
        this.unload()
        this.known.clear()
        this.english = english
      }
      const goesOn = () => !this.stopped && !this.timer && this.view.state.facet(spelling) === english
      let shown = 0
      try {
        while (english && goesOn()) {
          const { from, to } = this.view.viewport
          const open = this.prose().filter(({ text }) => !this.known.has(text))
          // What the user can see comes first.
          const next = open.find((p) => p.to >= from && p.from <= to) ?? open[0]
          if (!next) {
            this.known = new Map(this.prose().map(({ text }) => [text, this.known.get(text)!]))
            break
          }
          const linter = await (this.linter ??= this.load(english))
          this.known.set(next.text, await this.check(linter, next))
          if (performance.now() - shown > PAUSE_MS) {
            this.show()
            shown = performance.now()
          }
        }
      } catch (error) {
        // The next pause tries again.
        console.error('Spelling and grammar could not be checked.', error)
        this.unload()
      }
      this.running = false
      this.show()
      // The user chose another kind of English meanwhile.
      if (!this.stopped && this.view.state.facet(spelling) !== english) this.wait()
    }

    private async check(linter: WorkerLinter, { text, standIns, gaps }: Prose): Promise<Found[]> {
      const found: Found[] = []
      for (const [rule, lints] of Object.entries(await linter.organizedLints(text, { language: 'plaintext' }))) {
        for (const lint of lints) {
          const { start, end } = lint.span()
          const isSpelling = rule === 'SpellCheck'
          const touches = (from: number, to: number) => start <= to + 1 && end >= from - 1
          // Harper does not see what was hidden, so what it says about the words around it is often wrong.
          if (standIns.some(([from, to]) => touches(from, to)) || (!isSpelling && gaps.some((gap) => touches(gap, gap)))) continue
          if (isSpelling && isTechnical(text, start)) continue
          const fixes = lint.suggestions().slice(0, MOST_FIXES).map((suggestion) => {
            const insert = suggestion.kind() === 1 ? '' : suggestion.get_replacement_text()
            return { label: insert.trim() || 'Remove', insert, after: suggestion.kind() === 2 }
          })
          found.push({ start, end, rule, message: lint.message(), fixes })
        }
      }
      return found
    }

    private show() {
      if (this.stopped || this.timer) return
      const { state } = this.view
      const { head } = state.selection.main
      const current = state.field(marksField)
      const ignored = readIgnored()
      const marks: LanguageMark[] = []
      for (const { text, at, from: base, to: last } of state.facet(spelling) ? this.prose() : []) {
        // The items of a list often go on with a sentence that starts above it.
        const isItem = /\\item\s*(?:\[[^\]]*\]\s*)?$/.test(state.sliceDoc(Math.max(0, base - 50), base))
        for (const { start, end, ...found } of this.known.get(text) ?? []) {
          if (isItem && start === 0 && found.rule === 'SentenceCapitalization') continue
          const from = base + at[start]
          const to = base + at[end - 1] + 1
          const words = text.slice(start, end)
          const isSpelling = found.rule === 'SpellCheck'
          if (ignored.has(ignoreId(found.rule, words)) || (isSpelling && this.library.has(words.toLowerCase()))) continue
          // Nothing new appears under the cursor or in the sentence that is being written.
          const isBeingWritten = base <= head && head <= last && !/[.!?]["”’)]*(\s|$)/.test(text.slice(end - 1))
          const isHeld = (from <= head && head <= to) || (isBeingWritten && !isSpelling)
          if (isHeld && !current.some((mark) => mark.from === from && mark.to === to)) continue
          // A fix must not remove a command that is inside the range, such as \textbf{...}.
          const isPlain = state.sliceDoc(from, to).replace(/\s+/g, ' ') === words
          marks.push({ ...found, fixes: isPlain ? found.fixes : [], from, to, words })
        }
      }
      marks.sort((a, b) => a.from - b.from)
      const isSame = marks.length === current.length && marks.every((m, i) => m.from === current[i].from && m.to === current[i].to)
      if (!isSame) this.view.dispatch({ effects: setMarks.of(marks) })
    }

    ignore({ rule, words }: LanguageMark) {
      localStorage.setItem(IGNORED, JSON.stringify([...readIgnored().add(ignoreId(rule, words))]))
      this.show()
    }

    destroy() {
      this.stopped = true
      clearTimeout(this.timer)
      this.unload()
    }
  }
)

/** A word is ignored however it is written. Another mark only for the same words. */
const ignoreId = (rule: string, words: string) => (rule === 'SpellCheck' ? words.toLowerCase() : `${rule}|${words}`)

/** Kept for all projects. Read each time, since another tab may have added some. */
function readIgnored(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(IGNORED) ?? '[]'))
  } catch {
    return new Set()
  }
}

function applyFix(view: EditorView, { from, to }: LanguageMark, { insert, after }: Fix) {
  view.dispatch({
    changes: after ? { from: to, insert } : { from, to, insert },
    effects: openCard.of(null),
    annotations: isolateHistory.of('full')
  })
  view.focus()
}

function card(view: EditorView, mark: LanguageMark): HTMLElement {
  const isSpelling = mark.rule === 'SpellCheck'
  const dom = document.createElement('div')
  dom.className = 'cite-card'
  const label = document.createElement('div')
  label.className = 'review-label language-label'
  label.textContent = isSpelling ? 'Spelling' : 'Grammar'
  const message = document.createElement('div')
  message.textContent = isSpelling ? `“${mark.words}” is not in the dictionary.` : mark.message.replaceAll('`', '')
  const actions = document.createElement('div')
  actions.className = 'review-actions'
  const addButton = (text: string, className: string, act: () => void) => {
    const button = document.createElement('button')
    button.textContent = text
    button.className = className
    button.addEventListener('click', act)
    actions.append(button)
  }
  const close = () => {
    view.dispatch({ effects: [openCard.of(null), closeHoverTooltips] })
    view.focus()
  }
  for (const fix of mark.fixes) addButton(fix.label, 'primary', () => applyFix(view, mark, fix))
  addButton(isSpelling ? 'Add to dictionary' : 'Ignore', '', () => {
    view.plugin(checker)!.ignore(mark)
    close()
  })
  dom.append(label, message, actions)
  dom.addEventListener('keydown', (event) => event.key === 'Escape' && close())
  return dom
}

/** The card that F8 opens. */
const cardField = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (!effect.is(openCard)) continue
      const mark = effect.value
      return (
        mark && {
          pos: mark.from,
          above: true,
          create(view) {
            const dom = card(view, mark)
            return { dom, mount: () => dom.querySelector('button')!.focus() }
          }
        }
      )
    }
    return tr.docChanged || tr.selection ? null : value
  },
  provide: (field) => showTooltip.from(field)
})

const goTo = (direction: 1 | -1) => (view: EditorView) => {
  const marks = view.state.field(marksField)
  const at = view.state.selection.main.from
  const mark =
    direction > 0
      ? (marks.find(({ from }) => from > at) ?? marks[0])
      : (marks.findLast(({ from }) => from < at) ?? marks.at(-1))
  if (!mark) return true
  view.dispatch({
    selection: EditorSelection.cursor(mark.from),
    effects: [openCard.of(mark), EditorView.scrollIntoView(mark.from, { y: 'nearest', yMargin: 80 })]
  })
  return true
}

/** Red wavy lines under words that may be wrong, with a card to fix them. Runs on this computer, in a worker. */
export const languageMarks: Extension = [
  marksField,
  checker,
  cardField,
  hoverTooltip(
    (view, pos) => {
      const mark = view.state.field(marksField).find(({ from, to }) => from <= pos && pos <= to)
      return mark ? { pos: mark.from, end: mark.to, above: true, create: () => ({ dom: card(view, mark) }) } : null
    },
    { hideOnChange: true }
  ),
  keymap.of([{ key: 'F8', run: goTo(1), shift: goTo(-1) }])
]
