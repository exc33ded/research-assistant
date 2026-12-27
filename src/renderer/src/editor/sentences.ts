import { ABBREVIATION, findCitations } from './latex'

export interface Sentence {
  from: number
  to: number
  /** Just after the full stop, before any closing quote, note or comment. */
  stop: number
  /** Without comments and formatting commands. Formulas are kept as LaTeX. Only citations that are read as words leave a trace. */
  text: string
  /** Same for edits that cannot change the meaning: citations, comments, spacing, capitals and punctuation. */
  key: string
  /** The text of the paragraph it belongs to. */
  paragraph: string
  citations: { key: string; from: number; to: number }[]
}

const MIN_WORDS = 4

// Stand-ins of the same length as what they hide, so positions in the draft stay correct.
const GONE = '\u0001'
const FORMULA = '\u0002'
/** A citation that is part of the sentence, as in "\citet{devlin} showed this". */
const NAMED = '\u0003'
const NAMED_TEXT = '[cited work]'
const BREAK = '\u2029'

export const HIDDEN =
  'verbatim|Verbatim|lstlisting|minted|comment|tabular|tabularx|longtable|table|figure|wrapfigure|tikzpicture|algorithm|algorithmic|thebibliography'
export const DISPLAYED = 'equation|align|gather|multline|eqnarray|displaymath|math|flalign|alignat'
const WITHOUT_PROSE =
  'documentclass|usepackage|title|author|date|affiliation|email|part|chapter|section|subsection|subsubsection|paragraph|subparagraph|' +
  'bibliography|bibliographystyle|addbibresource|printbibliography|input|include|begin|end|maketitle|tableofcontents|appendix|' +
  'item|par|newpage|clearpage|pagebreak|newcommand|renewcommand|DeclareMathOperator|graphicspath|setlength|keywords'
const WITHOUT_TEXT =
  'label|ref|eqref|autoref|cref|Cref|pageref|nameref|footnote|footnotetext|thanks|url|includegraphics|vspace|hspace|href|textcolor|color|citestyle'

// Tried in order at each position.
const TOKENS = new RegExp(
  [
    String.raw`\\begin\{(?<hidden>(?:${HIDDEN})\*?)\}[^]*?(?:\\end\{\k<hidden>\}|$)`,
    String.raw`(?<formula>\\begin\{(?<displayed>(?:${DISPLAYED})\*?)\}[^]*?(?:\\end\{\k<displayed>\}|$)|\\\[[^]*?\\\]|\\\([^]*?\\\)|\$\$[^]*?\$\$|\$(?:\\[^]|[^$\\\n]|\n(?![ \t]*\n))*\$)`,
    String.raw`(?<escaped>\\[%&#_$])`,
    String.raw`(?<comment>%.*)`,
    String.raw`\\(?<structure>${WITHOUT_PROSE})(?![a-zA-Z])\*?`,
    String.raw`\\(?<textless>${WITHOUT_TEXT})(?![a-zA-Z])\*?`,
    String.raw`(?<command>\\(?:[a-zA-Z]+\*?|[^]))`,
    '(?<symbol>[{}~])',
  ].join('|'),
  'g',
)

/** The end of the arguments that follow a command: `[...]` and `{...}`, in any number. */
export function endOfArguments(text: string, pos: number, most = Infinity): number {
  let end = pos
  for (let taken = 0; taken < most; ) {
    const open = /^\s*([[{])/.exec(text.slice(end, end + 50))
    if (!open) return end
    const close = open[1] === '{' ? '}' : ']'
    let depth = 0
    let i = end + open[0].length - 1
    for (; i < text.length; i++) {
      if (text[i] === '\\') i++
      else if (text[i] === open[1]) depth++
      else if (text[i] === close && --depth === 0) break
    }
    if (i >= text.length) return end
    end = i + 1
    if (close === '}') taken++
  }
  return end
}

/** The text of the caption, when the figure or table has one that can be written as a line of text. */
export function captionIn(source: string): [from: number, to: number] | null {
  const all = [...source.matchAll(/\\caption\*?\s*(?:\[[^\]]*\]\s*)?(?=\{)/g)]
  if (all.length !== 1 || /\\begin\{(?:sub|mini)|\\sub(?:float|figure)/.test(source)) return null
  const from = all[0].index + all[0][0].length + 1
  const to = endOfArguments(source, from - 1, 1) - 1
  return to < from || /\n[ \t]*\n|\\(?:begin|end|item|\\)|(?<!\\)%/.test(source.slice(from, to)) ? null : [from, to]
}

/** Captions are only of use to a check that does not need whole sentences. */
export function mask(text: string, withCaptions = false): string {
  const parts: string[] = []
  let done = 0
  const fill = (from: number, to: number, char: string) => {
    if (to <= done) return
    parts.push(text.slice(done, from), char.repeat(to - Math.max(from, done)))
    done = to
  }

  const start = /^[^%\n]*\\begin\{document\}/m.exec(text)
  if (start) fill(0, start.index + start[0].length, BREAK)
  const citations = findCitations(text)
  let next = 0

  TOKENS.lastIndex = done
  for (let token = TOKENS.exec(text); token; token = TOKENS.exec(text)) {
    const from = token.index
    let to = from + token[0].length
    const { hidden, formula, escaped, structure, textless, command, symbol } = token.groups!
    while (citations[next]?.from < from) next++
    if (citations[next]?.from === from) {
      fill(from, (to = citations[next].to), /^(citet|textcite|citeauthor)/i.test(citations[next].command) ? NAMED : GONE)
    } else if (hidden) {
      const caption = withCaptions && /^(?:figure|wrapfigure|table)\*?$/.test(hidden) && captionIn(token[0])
      if (caption) {
        fill(from, from + caption[0], BREAK)
        parts.push(mask(text.slice(done, (done = from + caption[1]))))
      }
      fill(from, to, BREAK)
    }
    else if (formula) {
      // `\\%` is a line break and then a comment, but `\%` is a percent sign.
      for (const { 0: comment, index } of formula.matchAll(/(?<=(?<!\\)(?:\\\\)*)%.*/g)) {
        fill(from, from + index, FORMULA)
        fill(from + index, from + index + comment.length, GONE)
      }
      fill(from, to, FORMULA)
    }
    else if (escaped) fill(from, from + 1, GONE)
    else if (structure) {
      if (structure === 'end' && /^\{document\}/.test(text.slice(to))) {
        fill(from, text.length, BREAK)
        break
      }
      fill(from, (to = endOfArguments(text, to)), BREAK)
    } else if (textless) {
      // These two are followed by text that is printed.
      const most = textless === 'href' || textless === 'textcolor' ? 1 : Infinity
      fill(from, (to = endOfArguments(text, to, most)), GONE)
    } else if (command || symbol) fill(from, to, symbol === '~' || /^\\(?:[\\ ,;:\n]|q?quad)$/.test(command ?? '') ? ' ' : GONE)
    else fill(from, to, GONE)
    TOKENS.lastIndex = to
  }
  parts.push(text.slice(done))
  return parts.join('')
}

const HEADING = /\\(?:part|chapter|(?:sub)*section)\*?\s*(?:\[[^\]]*\])?\s*\{((?:[^{}]|\{[^{}]*\})*)\}|\\begin\{abstract\}/g

/** The sentences with their numbers, from 1, under the headings of the draft. For the AI, so without comments. */
export function numbered(text: string, sentences: readonly Sentence[]): string {
  const masked = mask(text)
  const headings = [...text.matchAll(HEADING)]
    // A heading inside a comment or a listing is hidden together with what is before it.
    .filter(({ index }) => masked[index] === BREAK && masked[index - 1] !== BREAK)
    .map(({ index, 1: title }) => ({ index, title: title?.replace(/(?<!\\)%.*\n?/g, '').replace(/\s+/g, ' ').trim() ?? 'Abstract' }))
  let next = 0
  let paragraph = ''
  let result = ''
  sentences.forEach((sentence, i) => {
    if (sentence.paragraph !== paragraph) result += '\n'
    paragraph = sentence.paragraph
    for (; headings[next]?.index < sentence.from; next++) result += `# ${headings[next].title}\n`
    result += `[${i + 1}] ${sentence.text}${sentence.citations.length > 0 ? ' [cited]' : ''}\n`
  })
  return result.trim()
}

const PARAGRAPH_BREAK = /\u2029+|\n[ \t]*\n\s*/g
const SENTENCE_END = /[.!?]+[)\]"'”’\u0001]*(?=[\s\u0001]|$)/g

function fingerprint(text: string): string {
  return text
    .replaceAll(NAMED_TEXT, '')
    .toLowerCase()
    .replace(/[.,;:!?](?!\d)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The sentences of each paragraph of the last text, with positions counted from the paragraph's start. */
let known = new Map<string, Sentence[]>()

/** Every finished sentence in the draft. One without a full stop is still being written. */
export function splitSentences(text: string): Sentence[] {
  const masked = mask(text)
  const citations = findCitations(text)
  const all: Sentence[] = []
  const seen = new Map<string, Sentence[]>()
  /** The first citation after the sentences found so far. */
  let next = 0

  const plain = (from: number, to: number) => {
    let result = ''
    for (let i = from; i < to; i++) {
      if (masked[i] === NAMED) result += masked[i - 1] === NAMED ? '' : NAMED_TEXT
      else if (masked[i] !== GONE) result += masked[i] === FORMULA ? text[i] : masked[i]
    }
    return result.replace(/\s+/g, ' ').replace(/ ([.,;:!?])/g, '$1').trim()
  }

  function addParagraph(from: number, to: number) {
    const block = masked.slice(from, to)
    const id = `${text.slice(from, to)}\0${block}`
    let sentences = seen.get(id) ?? known.get(id)
    if (!sentences) splitParagraph(from, to, block, (sentences = []))
    seen.set(id, sentences)
    for (const s of sentences) {
      const citations = s.citations.map((c) => ({ ...c, from: c.from + from, to: c.to + from }))
      all.push({ ...s, from: s.from + from, to: s.to + from, stop: s.stop + from, citations })
    }
  }

  function splitParagraph(from: number, to: number, block: string, sentences: Sentence[]) {
    let paragraph: string | undefined
    let start = 0
    for (const stop of block.matchAll(SENTENCE_END)) {
      let end = stop.index + stop[0].length
      if (end <= start) continue
      const before = block.slice(start, stop.index + 1).replaceAll(GONE, '')
      if (stop[0][0] === '.' && ABBREVIATION.test(before)) continue
      if (/^[\s\u0001]*\p{Ll}/u.test(block.slice(end))) continue
      // A citation written after the full stop belongs to the sentence it follows.
      while (citations[next] && citations[next].from < from + end) next++
      while (
        citations[next] &&
        masked[citations[next].from] === GONE &&
        /^[ ~]*$/.test(text.slice(from + end, citations[next].from))
      ) {
        end = citations[next++].to - from
      }

      const sentenceFrom = from + start + /^[\s\u0001]*/.exec(block.slice(start))![0].length
      start = end
      const lastVisible = stop.index + stop[0].replace(/\u0001+$/, '').length
      const cited = []
      for (let i = next - 1; i >= 0 && citations[i].from >= sentenceFrom; i--) cited.unshift(citations[i])
      const sentence = plain(sentenceFrom, from + end)
      if (sentence.split(' ').length < MIN_WORDS) continue
      sentences.push({
        from: sentenceFrom - from,
        to: Math.max(lastVisible, (cited.at(-1)?.to ?? 0) - from),
        stop: stop.index + /^[.!?]+/.exec(stop[0])![0].length,
        text: sentence,
        key: fingerprint(sentence),
        paragraph: (paragraph ??= plain(from, to)),
        citations: cited.flatMap((c) => c.keys.map(({ key }) => ({ key, from: c.from - from, to: c.to - from })))
      })
    }
  }

  let from = 0
  for (const gap of masked.matchAll(PARAGRAPH_BREAK)) {
    addParagraph(from, gap.index)
    from = gap.index + gap[0].length
  }
  addParagraph(from, masked.length)
  known = seen
  return all
}
