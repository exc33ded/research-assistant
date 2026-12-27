// Turns a LaTeX draft into plain paragraphs for Harper, and maps Harper's positions back to the draft.
import { mask } from './sentences'

export interface Prose {
  /** Plain text: no commands, single spaces, printed quotes and dashes. */
  text: string
  /** Where the paragraph starts and ends in the draft. */
  from: number
  to: number
  /** For each character of `text`, its position in the draft, counted from `from`. */
  at: number[]
  /** Ranges of `text` that stand in for a formula or a citation read as words. */
  standIns: [from: number, to: number][]
  /** Positions in `text` where something that is printed was hidden, such as a citation or `\LaTeX`. */
  gaps: number[]
}

const GONE = '\u0001', FORMULA = '\u0002', NAMED = '\u0003'
const PARAGRAPH_BREAK = /\u2029+|\n[ \t]*\n\s*/g
const PRINTED: Record<string, string> = { '``': '“', "''": '”', '---': '—', '--': '–', '`': '‘' }

/** The paragraphs of the last text, so that only changed ones are read again. */
let known = new Map<string, Omit<Prose, 'from' | 'to'>>()

export function paragraphs(tex: string): Prose[] {
  const masked = mask(tex, true)
  const found: Prose[] = []
  const seen: typeof known = new Map()
  let from = 0
  for (const gap of [...masked.matchAll(PARAGRAPH_BREAK), { index: masked.length, 0: '' }]) {
    const block = masked.slice(from, gap.index)
    const source = tex.slice(from, gap.index)
    const id = `${source}\0${block}`
    const prose = seen.get(id) ?? known.get(id) ?? clean(block, source)
    seen.set(id, prose)
    if (/\p{L}{2}/u.test(prose.text)) found.push({ ...prose, from, to: gap.index })
    from = gap.index + gap[0].length
  }
  known = seen
  return found
}

/** `\emph{`, a brace, or the backslash of `\%`: the words are all still there. */
const FORMATTING = /^(?:\\[a-zA-Z]+\*?\{(?!\})|[{}]|\\(?![a-zA-Z]))+$/

function clean(masked: string, source: string): Omit<Prose, 'from' | 'to'> {
  let text = ''
  const at: number[] = []
  const standIns: [number, number][] = []
  const gaps: number[] = []
  /** Something was hidden since the last character that is kept. */
  let hidden = false
  const add = (chars: string, pos: number) => {
    for (const char of chars) at.push(pos), (text += char)
  }
  for (let i = 0; i < masked.length; ) {
    const char = masked[i]
    if (char === GONE) {
      const start = i
      while (masked[i] === GONE) i++
      if (!FORMATTING.test(source.slice(start, i))) gaps.push(text.length)
      hidden = true
      continue
    }
    if (char === FORMULA || char === NAMED) {
      let end = i
      while (masked[end] === char) end++
      const start = text.length
      add(char === NAMED ? 'Smith' : 'X', i)
      standIns.push([start, text.length])
      i = end
      continue
    }
    if (/\s/.test(char)) {
      // LaTeX prints any run of spaces and line ends as one space.
      if (text && !text.endsWith(' ')) add(' ', i)
      i++
      continue
    }
    const mark = /^(?:``|''|---?|`)/.exec(masked.slice(i, i + 3))?.[0]
    // "words~\cite{key}." leaves a space before the full stop that is not printed.
    if (hidden && /[.,;:!?)]/.test(char) && text.endsWith(' ')) {
      text = text.slice(0, -1)
      at.pop()
    }
    hidden = false
    add(mark ? PRINTED[mark] : char, i)
    i += mark?.length ?? 1
  }
  return { text, at, standIns, gaps }
}
