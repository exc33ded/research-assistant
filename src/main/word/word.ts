import {
  AlignmentType, Bookmark, BorderStyle, Document, ExternalHyperlink, FootnoteReferenceRun, HeadingLevel, ImageRun,
  InternalHyperlink, LevelFormat, Packer, Paragraph, SimpleField, Table, TableCell, TableOfContents, TableRow, TextRun, VerticalAlignTable,
  type FileChild, type IParagraphOptions, type IRunOptions, type ParagraphChild,
} from 'docx'
import { Bibliography, Citation, createBibliography, type CitedSourceOptions } from 'docx/bibliography'
import { latexToMath, Math as Equation, MathParagraph } from 'docx/math'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { type BibEntry, parseBib } from '../../shared/bibtex.ts'
import { accented, isAccent, plainText, SYMBOLS, typography } from '../../shared/latexText.ts'
import { COUNTS, type Count, LABELS, printLabel, readSettings } from '../../shared/lists.ts'
import { WORD_STYLES, type WordStyle } from '../../shared/wordStyles.ts'
import { doiOf } from '../references.ts'
import { namesInText, tagOf, takeFrom, toSource } from './sources.ts'

export interface WordExport {
  bytes: Uint8Array
  /** What the user should know: everything that was left out or changed. */
  notes: string[]
}

interface Range { from: number; to: number }
/** An argument, and where the text after it starts. */
interface Argument extends Range { next: number }
type Format = Omit<IRunOptions, 'children' | 'text'>
interface TextBlock { options: IParagraphOptions; children: ParagraphChild[] }
/** What a `\label` stands for. The kind is a word such as Section, as `\autoref` prints it. */
interface Target { kind: string; number: string; bookmark: string }

const TEXT_WIDTH_PX = 624
const TEXT_HEIGHT_PX = 864
/** Word's own limit. */
const MOST_COLUMNS = 63
/** More than any real draft has. Without a limit, a hostile one could use up the stack. */
const MOST_NESTING = 100
const MISSING: Format = { highlight: 'yellow' }
const CODE = 'Consolas'

/** A comment, or anything else that prints nothing. It keeps line numbers right and does not end a paragraph. */
const NOTHING = '\u0001'
/** Where the number goes in the label of a list. */
const COUNTER = '\u0002'
// Patterns that look for an ending stop at the next beginning. Otherwise a draft with many beginnings and no ending takes forever.
const VERBATIM = String.raw`\\begin\{(?<env>verbatim\*?|Verbatim|lstlisting|minted)\}(?:(?!\\begin\{\k<env>\})[^])*?\\end\{\k<env>\}|\\verb\*?(?<quote>[^a-zA-Z\s*])[^\n]{0,1000}?\k<quote>|\\lstinline(?:\[[^[\]\n]*\])?(?:(?<mark>[^a-zA-Z\s*{[])[^\n]{0,1000}?\k<mark>|\{[^{}]*\})|\\url\s*\{[^{}]*\}`
/** The end of a line, with the extra space it may ask for. Other text in brackets is printed. */
const LINE_END = String.raw`\\\\\*?(?:\s*\[\s*(?:[-+]?[\d.]+\s*)?(?:\\[a-zA-Z]+|pt|[cm]m|in|e[mx]|bp|pc|sp)\s*\])?`
const DISPLAYED = /^(?:equation|align|gather|multline|eqnarray|displaymath|math|flalign|alignat)\*?$/
const CITE = /^(?:[Cc]ite(?:alp|alt|author|yearpar|year|p|t)?|[Aa]utocite|[Pp]arencite|[Tt]extcite|[Ff]ootcite|nocite)\*?$/
const HEADINGS: Record<string, number> = { section: 0, subsection: 1, subsubsection: 2 }
const COUNT_FORMATS: Record<Count, (typeof LevelFormat)[keyof typeof LevelFormat]> = {
  arabic: LevelFormat.DECIMAL, alph: LevelFormat.LOWER_LETTER, Alph: LevelFormat.UPPER_LETTER,
  roman: LevelFormat.LOWER_ROMAN, Roman: LevelFormat.UPPER_ROMAN,
}
const FORMATS: Record<string, Format> = {
  textbf: { bold: true }, bf: { bold: true }, bfseries: { bold: true },
  textit: { italics: true }, it: { italics: true }, itshape: { italics: true }, textsl: { italics: true },
  emph: { italics: true }, em: { italics: true },
  texttt: { font: CODE }, tt: { font: CODE }, ttfamily: { font: CODE },
  textsc: { smallCaps: true }, sc: { smallCaps: true }, scshape: { smallCaps: true },
  underline: { underline: {} }, textsuperscript: { superScript: true }, textsubscript: { subScript: true },
  textrm: {}, textsf: {}, textnormal: {}, text: {}, mbox: {},
}
/** Commands about looks, or for lists that Word makes itself, with the number of arguments they take. */
const LAYOUT: Record<string, number> = {
  centering: 0, raggedright: 0, raggedleft: 0, noindent: 0, indent: 0, smallskip: 0,
  medskip: 0, bigskip: 0, hfill: 0, vfill: 0, tiny: 0, scriptsize: 0, footnotesize: 0, small: 0, normalsize: 0, large: 0,
  Large: 0, LARGE: 0, huge: 0, Huge: 0, sloppy: 0, protect: 0, vspace: 1, hspace: 1, pagestyle: 1, thispagestyle: 1, setlength: 2,
  setcounter: 2, addtolength: 2, linespread: 1, listoffigures: 0, listoftables: 0, appendix: 0,
}
/** Commands that are used elsewhere or have no meaning in Word. */
const HANDLED: Record<string, number> = {
  title: 1, author: 1, date: 1, bibliographystyle: 1, usepackage: 1, documentclass: 1, graphicspath: 1, newtheorem: 2,
}

export async function texToWord(
  tex: string,
  bib: string,
  style: WordStyle,
  readImage: (file: string) => Uint8Array | null = () => null,
): Promise<WordExport> {
  const { name: styleName, inText } = WORD_STYLES[style]
  const notes = new Map<string, Set<number>>()
  // Characters that XML cannot hold would make Word refuse the file.
  const src = expandMacros(removeComments(tex.replace(/\r\n?/g, '\n').replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|\p{Cs}/gu, '')))
  // Like BibTeX, uses the first of two entries with the same key.
  const entries = new Map(parseBib(bib).reverse().map((entry) => [entry.key.toLowerCase(), entry]))
  const hasKeyless = entries.delete('')
  const parentOf = ({ fields }: BibEntry) => entries.get(fields.crossref?.toLowerCase())
  for (const entry of entries.values()) if (parentOf(entry)) takeFrom(parentOf(entry)!, entry)
  /** `level` is that of the headings a theorem is numbered by, or -1. Without a counter, it has no number. */
  const theorems = new Map<string, { title: string; counter?: string; level: number; within?: string }>()
  for (const [, star, name, shared, title, within] of src.matchAll(
    /\\newtheorem(\*?)\s*\{([^{}]*)\}\s*(?:\[([^[\]{}]*)\]\s*)?\{([^{}]*)\}(?:\s*\[([^[\]{}]*)\])?/g,
  )) {
    const own = theorems.get(shared) ?? { counter: shared ?? name, level: HEADINGS[within] ?? -1, within }
    theorems.set(name, { ...own, title: plainText(title), ...(star && { counter: undefined }) })
  }
  const labels = new Map<string, Target>()

  // Reset before each of the two passes. The first only finds what the labels refer to.
  let blocks: (TextBlock | FileChild)[] = []
  let children: ParagraphChild[] = []
  let options: IParagraphOptions = {}
  let buffer = ''
  let bufferFormat: Format = {}
  let atSpace = true
  let counters: Record<string, number> = {}
  let headings = [0, 0, 0]
  let current: Target | undefined
  let cited = new Set<string>()
  let layoutCommands = new Set<string>()
  let ownLists: { format: (typeof LevelFormat)[keyof typeof LevelFormat]; text: string; start: number }[] = []
  /** The last number of the numbered lists on each level. */
  let listNumbers: number[] = []
  /** What comes next starts on a new page. */
  let atNewPage = false
  let titled = false
  /** Only text can be written, as in a heading or a caption. */
  let textOnly = false
  let inFootnote = false

  // ---- Notes ----

  const lineAt = new Uint32Array(src.length + 1).fill(1)
  for (let i = 0; i < src.length; i++) lineAt[i + 1] = lineAt[i] + (src[i] === '\n' ? 1 : 0)
  function note(message: string, at?: number) {
    const lines = notes.get(message) ?? notes.set(message, new Set()).get(message)!
    if (at !== undefined) lines.add(lineAt[at])
  }

  // ---- Output ----

  function flushText() {
    if (buffer) children.push(new TextRun({ ...bufferFormat, text: buffer }))
    buffer = ''
  }
  function write(text: string, format: Format) {
    if (!text) return
    if (format !== bufferFormat) flushText()
    bufferFormat = format
    buffer += text
    atSpace = false
  }
  function add(child: ParagraphChild) {
    flushText()
    children.push(child)
    atSpace = false
  }
  function endParagraph() {
    if (atSpace) buffer = buffer.trimEnd()
    flushText()
    if (children.length > 0) {
      push({ options, children })
      // Further paragraphs of a list item are lined up with its text.
      if (options.numbering) options = { indent: { left: 720 * (options.numbering.level + 1) } }
    }
    children = []
    atSpace = true
  }
  function addBlock(block: TextBlock | FileChild) {
    endParagraph()
    push(block)
  }
  function push(block: TextBlock | FileChild) {
    if (atNewPage) {
      atNewPage = false
      if ('children' in block) block = { ...block, options: { ...block.options, pageBreakBefore: true } }
      else blocks.push({ options: { pageBreakBefore: true }, children: [] })
    }
    blocks.push(block)
  }
  /** What `task` writes, kept apart from the text around it. */
  function capture(task: () => void, own: IParagraphOptions = {}): (TextBlock | FileChild)[] {
    flushText()
    const saved = { blocks, children, options, atSpace }
    ;[blocks, children, options, atSpace] = [[], [], own, true]
    task()
    endParagraph()
    const result = blocks
    ;({ blocks, children, options, atSpace } = saved)
    return result
  }
  function inline(range: Range, format: Format): ParagraphChild[] {
    const outer = textOnly
    textOnly = true
    const list = capture(() => walk(range.from, range.to, format))
    textOnly = outer
    return list.flatMap((block, i) => ('children' in block ? [...(i ? [new TextRun({ break: 1 })] : []), ...block.children] : []))
  }
  const toParagraphs = (list: (TextBlock | FileChild)[]) =>
    list.map((block) => ('children' in block ? new Paragraph({ ...block.options, children: block.children }) : block))
  /** Shows LaTeX that could not be converted, so that the user can find it in the document. */
  const writeSource = (from: number, to: number) => {
    write(src.slice(from, to).replaceAll(NOTHING, '').replace(/\s+/g, ' ').trim(), MISSING)
  }

  // ---- Reading ----

  const brackets = findBrackets(src)
  /** Just past the bracket that closes the one at `open`, or -1. */
  const closing = (open: number, to: number) => (brackets[open] > 0 && brackets[open] <= to ? brackets[open] : -1)
  function matchAt(pattern: RegExp, at: number): RegExpExecArray {
    pattern.lastIndex = at
    return pattern.exec(src)!
  }
  function group(at: number, to: number, open: '{' | '['): Argument | null {
    const start = at + matchAt(/[\s\u0001]*/y, at)[0].length
    if (src[start] !== open || /\n[ \t]*\n/.test(src.slice(at, start))) return null
    const next = closing(start, to)
    return next < 0 ? null : { from: start + 1, to: next - 1, next }
  }
  /** A group, or as in `\'e` and `\textbf x`, the next letter or command. */
  function argument(at: number, to: number): Argument {
    const found = group(at, to, '{')
    if (found) return found
    const [, space, token] = matchAt(/([ \t]*\n?[ \t]*)(\\[a-zA-Z]+|\\[^]|[^\s{}\\]|)/uy, at)
    const from = at + space.length
    if (from >= to) return { from: to, to, next: to }
    return { from, to: from + token.length, next: from + token.length }
  }
  const textOf = ({ from, to }: Range) => src.slice(from, to).replaceAll(NOTHING, '')

  /** Splits at `separator` where it is not inside braces or an environment. */
  function split(from: number, to: number, separator: RegExp): Range[] {
    const token = new RegExp(String.raw`(?<split>${separator.source})|(?<open>\\begin\s*\{|\{)|(?<close>\\end\s*\{|\})|\\[^]`, 'g')
    token.lastIndex = from
    const parts: Range[] = []
    let depth = 0
    let start = from
    for (let match = token.exec(src); match && match.index < to; match = token.exec(src)) {
      const { split, open, close } = match.groups!
      if (split !== undefined && depth === 0) {
        parts.push({ from: start, to: match.index })
        start = token.lastIndex
      }
      // `\begin{` opens the environment and its own brace. The brace after `\end{` closes the environment.
      else if (open) depth += open === '{' ? 1 : 2
      else if (close === '}') depth--
    }
    return [...parts, { from: start, to }]
  }

  /** By where the content of an environment starts. */
  const environments = new Map<number, Argument>()
  const opened = new Map<string, number[]>()
  for (const { 0: token, index, groups } of src.matchAll(new RegExp(String.raw`${VERBATIM}|\\(?<tag>begin|end)\s*\{(?<name>[^{}]*)\}|\\[^]`, 'g'))) {
    const { tag, name } = groups!
    if (tag === 'begin') (opened.get(name) ?? opened.set(name, []).get(name)!).push(index + token.length)
    const from = tag === 'end' ? opened.get(name)?.pop() : undefined
    if (from !== undefined) environments.set(from, { from, to: index, next: index + token.length })
  }
  /** The end of the environment whose content starts at `from`. */
  function environmentEnd(name: string, from: number, to: number): Argument {
    const found = environments.get(from)
    if (found && found.to < to) return found
    note(`\\begin{${name}} has no matching \\end.`, from)
    return { from, to, next: to }
  }

  // ---- Text ----

  const TOKEN = new RegExp(
    [
      `(?<paragraph>[ \\t]*${NOTHING}?\\n[ \\t]*\\n[\\s${NOTHING}]*)`,
      `(?<nothing>${NOTHING}\\n?[ \\t]*)`,
      String.raw`(?<space>\s+)`,
      `(?<verbatim>${VERBATIM})`,
      String.raw`\\begin\s*\{(?<begin>[^{}]*)\}`,
      String.raw`(?<math>\$\$[^]*?\$\$|\\\[(?:[^\\]|\\[^[\]])*\\\]|\\\((?:[^\\]|\\[^()])*\\\)|\$(?:\\[^]|[^$\\\n]|\n(?![ \t]*\n))+\$)`,
      String.raw`\\(?<command>[a-zA-Z]+\*?|[^])`,
      '(?<symbol>[{}~&$])',
      `(?<text>[^\\\\{}~&$\\s${NOTHING}]+)`,
    ].join('|'),
    'gy',
  )

  let nesting = 0
  function walk(from: number, to: number, format: Format) {
    if (nesting === MOST_NESTING) {
      if (from < to) note('Text inside too many brackets or environments was not converted. It is highlighted.', from)
      return writeSource(from, to)
    }
    nesting++
    let at = from
    while (at < to) {
      TOKEN.lastIndex = at
      const token = TOKEN.exec(src)
      if (!token) break
      const { paragraph, nothing, space, verbatim, begin, math, command, symbol } = token.groups!
      const start = at
      at += token[0].length
      if (paragraph !== undefined) endParagraph()
      else if (nothing !== undefined) continue
      else if (space !== undefined) {
        if (!atSpace) write(' ', format)
        atSpace = true
      } else if (verbatim !== undefined) writeVerbatim(verbatim, start, format)
      else if (begin !== undefined) at = environment(begin, start, at, to, format)
      else if (math !== undefined) {
        const displayed = math.startsWith('$$') || math.startsWith('\\[')
        writeMath(math, start, at, displayed)
      } else if (command !== undefined) {
        const next = runCommand(command, start, at, to, format)
        if (typeof next === 'number') at = next
        else {
          format = next.format
          at = next.at
        }
      } else if (symbol === '{') {
        const end = closing(start, to)
        if (end < 0) note('A { is never closed.', start)
        else {
          walk(at, end - 1, { ...format })
          at = end
        }
      } else if (symbol === '}') note('A } has no matching {.', start)
      else if (symbol === '~') write('\u00a0', format)
      else if (symbol) {
        write(symbol, format)
        if (symbol === '$') note('A $ is never closed.', start)
      }
      // An optional argument ends at a bracket, which is ordinary text here.
      else write(typography(token[0].slice(0, to - start)), format)
    }
    nesting--
  }

  function writeVerbatim(source: string, start: number, format: Format) {
    if (source.startsWith('\\url')) return addLink(/\{([^]*)\}/.exec(source)![1], (own, url) => [new TextRun({ ...own, text: url })], start, format)
    const inline = /^\\(?:verb\*?|lstinline(?:\[[^[\]\n]*\])?)/.exec(source)
    if (inline) return write(source.slice(inline[0].length + 1, -1), { ...format, font: CODE })
    const [tag, name] = /^\\begin\{([^{}]*)\}/.exec(source)!
    const to = start + source.lastIndexOf('\\end')
    let from = start + tag.length
    const settings = !name.startsWith('verbatim') && src[from] === '[' ? group(from, to, '[') : null
    if (settings) {
      from = settings.next
      addListingCaption(settings)
    }
    if (name === 'minted') from = group(from, to, '{')?.next ?? from
    const lines = src.slice(from, to).split('\n')
    if (lines.length > 1 && !lines[0].trim()) lines.shift()
    if (lines.length > 1 && !lines.at(-1)!.trim()) lines.pop()
    for (const text of lines) addBlock({ options: { style: 'Code' }, children: [new TextRun(text)] })
  }

  function addListingCaption({ from, to }: Range) {
    const settings = src.slice(from, to)
    const found = /(?:^|,)\s*(?:caption|title)\s*=\s*/.exec(settings)
    if (!found) return
    const start = from + found.index + found[0].length
    const outer = float
    float = 'Listing'
    addCaption(group(start, to, '{') ?? { from: start, to: start + /^[^,]*/.exec(src.slice(start, to))![0].length })
    float = outer
    const label = /(?:^|,)\s*label\s*=\s*\{?([^,{}]*)/.exec(settings)
    if (label) labels.set(label[1].trim(), current!)
  }

  function addLink(source: string, label: (format: Format, url: string) => ParagraphChild[], at: number, format: Format) {
    const url = source.replace(/\\([%#&_~{}])/g, '$1').replace(/\s+/g, '')
    // Word calls the whole file damaged when an address in it is not valid.
    if (URL.canParse(url)) return add(new ExternalHyperlink({ link: new URL(url).href, children: label({ ...format, style: 'Hyperlink' }, url) }))
    for (const child of label(format, url)) add(child)
    note(`"${url}" is not a full web address, so it was left out as a link.`, at)
  }

  function runCommand(name: string, start: number, at: number, to: number, format: Format): number | { at: number; format: Format } {
    const base = name.replace(/\*$/, '')
    if (/^[a-zA-Z]/.test(name)) at += matchAt(/[ \t]*(?:\n(?![ \t]*\n)[ \t]*)?/y, at)[0].length
    if (isAccent(name)) {
      const letter = argument(at, to)
      write(accented(name, plainText(textOf(letter))), format)
      return letter.next
    }
    if (Object.hasOwn(SYMBOLS, name)) {
      if (name === ' ' || name === '\n') {
        if (!atSpace) write(' ', format)
        atSpace = true
      } else write(SYMBOLS[name], format)
      return at
    }
    if (name === '\\' || base === 'newline' || base === 'linebreak') {
      add(new TextRun({ break: 1 }))
      atSpace = true
      if (name === '\\') return start + matchAt(new RegExp(LINE_END, 'y'), start)[0].length
      return base === 'linebreak' ? (group(at, to, '[')?.next ?? at) : at
    }
    if (name === 'par') {
      endParagraph()
      return at
    }
    if (CITE.test(name)) return cite(base.toLowerCase(), start, at, to, format)
    if (Object.hasOwn(HEADINGS, base)) {
      const title = argument(group(at, to, '[')?.next ?? at, to)
      const level = HEADINGS[base]
      addHeading(title, level, base === name, format)
      return title.next
    }
    if (base === 'paragraph' || base === 'subparagraph') {
      const title = argument(at, to)
      endParagraph()
      walk(title.from, title.to, { ...format, bold: true })
      write(' ', format)
      atSpace = true
      return title.next
    }
    if (Object.hasOwn(FORMATS, name)) {
      const added = name === 'emph' || name === 'em' ? { italics: !format.italics } : FORMATS[name]
      // `\bf` and the like change everything up to the end of their group.
      if (/^(?:bf|it|em|tt|sc|\w+(?:series|shape|family))$/.test(name)) return { at, format: { ...format, ...added } }
      const content = argument(at, to)
      walk(content.from, content.to, { ...format, ...added })
      return content.next
    }
    switch (base) {
      case 'label': {
        const label = argument(at, to)
        if (current?.kind === 'Item') {
          current = target('Item', current.number)
          add(new Bookmark({ id: current.bookmark, children: [] }))
        }
        if (current) labels.set(textOf(label).trim(), current)
        return label.next
      }
      case 'ref': case 'eqref': case 'autoref': case 'cref': case 'Cref': {
        const names = argument(at, to)
        textOf(names).split(',').forEach((label, i) => {
          if (i) write(', ', format)
          writeReference(label.trim(), base, start, format)
        })
        return names.next
      }
      case 'footnote': case 'thanks': {
        const content = argument(group(at, to, '[')?.next ?? at, to)
        // Word has no footnotes in footnotes.
        if (inFootnote) {
          write(atSpace ? '(' : ' (', format)
          walk(content.from, content.to, { ...format })
          write(')', format)
          return content.next
        }
        inFootnote = true
        const text = capture(() => {
          write(' ', {})
          atSpace = true
          walk(content.from, content.to, {})
        })
        inFootnote = false
        if (atSpace && buffer) buffer = buffer.trimEnd()
        add(new FootnoteReferenceRun({ children: toParagraphs(text) as Paragraph[] }))
        return content.next
      }
      case 'href': {
        const url = argument(at, to)
        const label = argument(url.next, to)
        addLink(textOf(url), (own) => inline(label, own), start, format)
        return label.next
      }
      case 'textcolor': case 'colorbox': {
        const content = argument(argument(at, to).next, to)
        note('Text colours were left out.', start)
        walk(content.from, content.to, { ...format })
        return content.next
      }
      case 'caption': {
        const content = argument(group(at, to, '[')?.next ?? at, to)
        addCaption(content)
        return content.next
      }
      case 'includegraphics': {
        const settings = group(at, to, '[')
        const file = argument(settings?.next ?? at, to)
        addImage(textOf(file).trim(), settings ? textOf(settings) : '', start)
        return file.next
      }
      case 'today':
        write(new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }), format)
        return at
      case 'multirow': {
        const content = argument(argument(argument(at, to).next, to).next, to)
        walk(content.from, content.to, { ...format })
        note('Table cells that span several rows were not merged.', start)
        return content.next
      }
      case 'maketitle':
        addTitle()
        return at
      case 'newpage': case 'clearpage': case 'cleardoublepage': case 'pagebreak':
        endParagraph()
        atNewPage = true
        return base === 'pagebreak' ? (group(at, to, '[')?.next ?? at) : at
      case 'tableofcontents':
        addBlock({ options: { style: 'ContentsTitle' }, children: [new TextRun('Contents')] })
        addBlock(new TableOfContents('Contents', { hyperlink: true, headingStyleRange: '1-3' }))
        return at
      case 'bibliography': case 'printbibliography':
        addBlock(new Bibliography({ title: 'References' }))
        return base === 'bibliography' ? argument(at, to).next : (group(at, to, '[')?.next ?? at)
      case 'bibitem': {
        const key = argument(group(at, to, '[')?.next ?? at, to)
        endParagraph()
        write(`[${textOf(key)}] `, format)
        atSpace = true
        return key.next
      }
    }
    if (Object.hasOwn(LAYOUT, base) || Object.hasOwn(HANDLED, base)) {
      const known = LAYOUT[base] ?? HANDLED[base]
      // Figures and tables are in the middle in Word too.
      if (base in LAYOUT && !(/^(?:centering|smallskip)$/.test(base) && options.alignment === AlignmentType.CENTER)) layoutCommands.add(`\\${base}`)
      let next = at
      for (let i = 0; i < known; i++) next = argument(group(next, to, '[')?.next ?? next, to).next
      // After any other command, as in `\small [text]`, brackets are ordinary text.
      return base === 'newtheorem' ? (group(next, to, '[')?.next ?? next) : next
    }
    return unknownCommand(name, start, at, to, format)
  }

  /** Keeps the text in the arguments. Without any, the command itself is shown. */
  function unknownCommand(name: string, start: number, at: number, to: number, format: Format): number {
    let next = at
    let shown = false
    for (let part = group(next, to, '{') ?? group(next, to, '['); part; part = group(next, to, '{') ?? group(next, to, '[')) {
      if (shown) write(' ', format)
      walk(part.from, part.to, { ...format, ...MISSING })
      shown ||= part.to > part.from
      next = part.next
    }
    if (!shown) writeSource(start, next)
    note(shown ? `\\${name} is not supported. Its text was kept and highlighted.` : `\\${name} is not supported. It is highlighted.`, start)
    return next
  }

  // ---- Citations ----

  function cite(command: string, start: number, at: number, to: number, format: Format): number {
    const first = group(at, to, '[')
    const second = first && group(first.next, to, '[')
    const list = argument(second?.next ?? first?.next ?? at, to)
    const [before, after] = second ? [textOf(first), textOf(second)] : ['', first ? textOf(first) : '']
    const keys = textOf(list).split(',').map((key) => key.trim()).filter(Boolean)
    if (command === 'nocite') {
      for (const key of keys.includes('*') ? entries.keys() : keys) if (entries.has(key.toLowerCase())) cited.add(key.toLowerCase())
      if (keys.includes('*') && hasKeyless) note('An entry in the bibliography has no key, so it was left out.', start)
      return list.next
    }

    const known = keys.flatMap((key) => entries.get(key.toLowerCase()) ?? [])
    const writeMissing = () => {
      for (const key of keys.filter((key) => !entries.has(key.toLowerCase()))) {
        write(`[${key}]`, MISSING)
        note(`"${key}" is cited but is not in the bibliography. It is highlighted.`, start)
      }
    }
    const hasYear = ({ fields }: (typeof known)[number]) => Boolean(fields.year ?? fields.date)
    for (const entry of known) {
      cited.add(entry.key.toLowerCase())
      if (!hasYear(entry)) note(`"${entry.key}" has no year in the bibliography.`, start)
      const { crossref } = entry.fields
      if (crossref && !parentOf(entry)) note(`"${entry.key}" takes details from "${crossref}", which is not in the bibliography.`, start)
    }

    // Word has one place for a page number and one for any other text after the citation.
    const pages = /^\s*(?:pp?\.|pages?)[\s~]*([\w.:]+(?:\s*(?:[-–,]+)\s*[\w.:]+)*)\s*$/i.exec(after)?.[1]?.replace(/\s*[-–]+\s*/g, '-')
    const ending = after.trim() ? `, ${plainText(after)}` : ''
    const suffix = pages ? '' : ending
    const prefix = before.trim() ? `${plainText(before)} ` : ''
    // Word's IEEE style ignores any other text in a citation, so there it goes beside the citation.
    const [outsideBefore, outsideAfter] = inText === 'number' ? [prefix, suffix] : ['', '']
    // Without its year, a citation that hides the author and the title would be an empty pair of brackets.
    const sources = (yearOnly = false): CitedSourceOptions[] =>
      known.map((entry, i) => ({
        source: tagOf(entry),
        ...(yearOnly && { hideAuthor: true, hideTitle: hasYear(entry) }),
        ...(i === 0 && prefix && !outsideBefore && { prefix }),
        ...(i === known.length - 1 && { ...(pages && { pages }), ...(suffix && !outsideAfter && { suffix }) }),
      }))

    const year = (entry: (typeof known)[number]) => plainText(entry.fields.year ?? entry.fields.date?.slice(0, 4) ?? 'n.d.')
    if (command === 'citeauthor') write(known.map(namesInText).join('; '), format)
    else if (command === 'citeyear') write(known.map(year).join('; '), format)
    else if (known.length === 0) write(`${prefix}${suffix.replace(/^, /, '')}`, format)
    else if (command === 'citet' || command === 'textcite' || (command === 'citealt' && inText === 'number')) {
      sources(true).forEach((source, i) => {
        const name = namesInText(known[i])
        if (inText !== 'author') {
          write(`${i ? '; ' : outsideBefore}${name} `, format)
          return add(new Citation(source))
        }
        // MLA has no year, so without a page or a title to tell two works apart, Word would print empty brackets.
        const isShared = [...entries.values()].some((other) => other !== known[i] && namesInText(other) === name)
        const isLast = i === known.length - 1
        write(`${i ? '; ' : prefix}${name}`, format)
        if (isShared || (isLast && pages)) {
          write(' ', format)
          add(new Citation({ source: source.source, hideAuthor: true, hideTitle: !isShared, ...(isLast && pages && { pages }) }))
        }
        if (isLast) write(suffix, format)
      })
      write(outsideAfter, format)
    } else if (command === 'citeyearpar' && inText === 'author') {
      write(`(${prefix}${known.map(year).join('; ')}${ending})`, format)
    } else if (/^citeal[tp]$/.test(command) && inText !== 'number') {
      // Word always adds the brackets, so this cannot be a citation it keeps up to date.
      const labels = known.map((entry) => inText.replace(/author|year/g, (part) => (part === 'year' ? year(entry) : namesInText(entry))))
      write(`${prefix}${labels.join('; ')}${ending}`, format)
      note(`\\${command} was written as plain text, because Word cannot leave the brackets out of a citation.`, start)
    } else if (command === 'footcite' && !inFootnote) {
      const text = [new TextRun(` ${outsideBefore}`), new Citation(sources()), new TextRun(outsideAfter)]
      add(new FootnoteReferenceRun({ children: [new Paragraph({ children: text })] }))
    } else {
      write(outsideBefore, format)
      add(new Citation(command === 'citeyearpar' ? sources(true) : sources()))
      write(outsideAfter, format)
    }
    writeMissing()
    return list.next
  }

  // ---- Numbers and references ----

  const count = (name: string) => (counters[name] = (counters[name] ?? 0) + 1)
  // Word accepts at most 40 characters in the name of a bookmark.
  const target = (kind: string, number: string): Target => ({ kind, number, bookmark: `_Ref${count('bookmark')}` })

  function addHeading(title: Range, level: number, numbered: boolean, format: Format) {
    const heading = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][level]
    if (!numbered) return addBlock({ options: { heading }, children: inline(title, format) })
    headings = headings.map((number, i) => (i < level ? number : i === level ? number + 1 : 0))
    current = target('Section', headings.slice(0, level + 1).join('.'))
    const { bookmark } = current
    addBlock({
      options: { heading, numbering: { reference: 'headings', level } },
      children: [new Bookmark({ id: bookmark, children: inline(title, format) })],
    })
  }

  let float: 'Figure' | 'Table' | 'Listing' = 'Figure'
  function addCaption(content: Range) {
    const kind = float
    current = target(kind, String(count(kind)))
    const { number, bookmark } = current
    const text = inline(content, {})
    addBlock({
      options: { style: 'Caption', alignment: AlignmentType.CENTER, keepNext: kind !== 'Figure' },
      children: [
        new TextRun(`${kind} `),
        new Bookmark({ id: bookmark, children: [new SimpleField(`SEQ ${kind} \\* ARABIC`, number)] }),
        new TextRun(': '),
        ...text,
      ],
    })
  }

  function writeReference(label: string, command: string, at: number, format: Format) {
    const found = labels.get(label)
    if (!found) {
      write(`[${label}]`, MISSING)
      note(`The label "${label}" does not exist. It is highlighted.`, at)
      return
    }
    const { kind, number, bookmark } = found
    if (/^(?:autoref|cref)$/i.test(command)) write(`${kind}\u00a0`, format)
    // Word has no field for the number of an equation, and writes that of a list item differently, so these are links.
    if (kind === 'Equation' || kind === 'Item') {
      const text = command === 'ref' || kind === 'Item' ? number : `(${number})`
      add(new InternalHyperlink({ anchor: bookmark, children: [new TextRun({ ...format, text })] }))
    } else add(new SimpleField(`REF ${bookmark} ${kind === 'Section' ? '\\r ' : ''}\\h`, { ...format, text: number }))
  }

  // ---- Equations ----

  function writeMath(latex: string, from: number, to: number, displayed: boolean, target?: Target) {
    const source = latex.replaceAll(NOTHING, '')
    try {
      // The time latexToMath takes grows with the square of the length of a row.
      if (source.split('\\\\').some((row) => row.length > 3000)) throw new Error('it is too long')
      const equation = new Equation({ children: latexToMath(source) })
      if (!displayed) return add(equation)
      const shown = new MathParagraph({ children: [equation] })
      addBlock({
        options: { alignment: AlignmentType.CENTER },
        children: [target ? new Bookmark({ id: target.bookmark, children: [shown] }) : shown],
      })
    } catch (error) {
      writeSource(from, to)
      note(`An equation could not be converted and is shown as LaTeX (${(error as Error).message.replace(/^latexToMath: /, '').replace(/, at character[^]*/, '')}).`, from)
    }
  }

  /** Word does not number equations itself, so each number is written into the equation. */
  function displayedMath(name: string, start: number, body: Argument) {
    const perRow = /^(?:align|gather|eqnarray|flalign|alignat)$/.test(name)
    let first: Target | undefined
    const rows = (perRow ? split(body.from, body.to, new RegExp(LINE_END)) : [body]).map((row) => {
      const latex = textOf(row)
      if (/\*$|^(?:displaymath|math)$/.test(name) || /\\(?:nonumber|notag|tag)\b/.test(latex) || !latex.trim()) return latex
      const own = target('Equation', String(count('Equation')))
      first ??= own
      for (const [, label] of latex.matchAll(/\\label\s*\{([^{}]*)\}/g)) labels.set(label.trim(), { ...own, bookmark: first.bookmark })
      return `${latex.trimEnd()} \\tag{${own.number}}`
    })
    writeMath(`\\begin{${name}}${rows.join('\\\\')}\\end{${name}}`, start, body.next, name !== 'math', first)
  }

  // ---- Environments ----

  function environment(name: string, start: number, at: number, to: number, format: Format): number {
    const body = environmentEnd(name, at, to)
    const base = name.replace(/\*$/, '')
    const inside = (own: IParagraphOptions, from = body.from, inner = format) => {
      endParagraph()
      const outer = options
      options = own
      walk(from, body.to, { ...inner })
      endParagraph()
      options = outer
    }
    if (DISPLAYED.test(name)) displayedMath(name, start, body)
    else if (/^(?:itemize|enumerate|description)$/.test(name)) addList(name, body, format)
    else if (/^tabular[xy*]?$|^longtable$/.test(name)) addTable(name, body)
    else if (/^(?:figure|table|wrapfigure|sidewaystable|sidewaysfigure)$/.test(base)) {
      const outer = float
      float = /table/.test(base) ? 'Table' : 'Figure'
      const skipped = group(at, body.to, '[')?.next ?? at
      inside({ alignment: AlignmentType.CENTER }, base === 'wrapfigure' ? argument(argument(skipped, body.to).next, body.to).next : skipped)
      float = outer
    } else if (name === 'abstract') {
      addBlock({ options: { style: 'AbstractTitle' }, children: [new TextRun('Abstract')] })
      inside({ style: 'Abstract' })
    } else if (/^quot(?:e|ation)$|^verse$/.test(name)) inside({ style: 'Quote' })
    else if (name === 'center') inside({ alignment: AlignmentType.CENTER })
    else if (name === 'flushleft') inside({ alignment: AlignmentType.LEFT })
    else if (name === 'flushright') inside({ alignment: AlignmentType.RIGHT })
    else if (/^(?:document|minipage|adjustbox|small|footnotesize)$/.test(name)) {
      inside({}, /^(?:minipage|adjustbox)$/.test(name) ? argument(group(at, body.to, '[')?.next ?? at, body.to).next : at)
    } else if (theorems.has(name) || name === 'proof') {
      const title = group(at, body.to, '[')
      endParagraph()
      const theorem = theorems.get(name)
      write(theorem?.title ?? 'Proof', { bold: true })
      if (theorem?.counter !== undefined) {
        const section = headings.slice(0, theorem.level + 1).map((number) => `${number}.`).join('')
        if (theorem.within && theorem.level < 0) note(`The numbers of "${theorem.title}" do not include those of the ${theorem.within}.`, start)
        write(' ', { bold: true })
        current = target(theorem.title, `${section}${count(`${theorem.counter} ${section}`)}`)
        add(new Bookmark({ id: current.bookmark, children: [new TextRun({ bold: true, text: current.number })] }))
      }
      if (title) {
        write(' (', { bold: true })
        walk(title.from, title.to, { bold: true })
        write(')', { bold: true })
      }
      write('. ', { bold: true })
      atSpace = true
      walk(title?.next ?? at, body.to, theorem ? { italics: true } : {})
      endParagraph()
    } else if (name === 'thebibliography') {
      addBlock({ options: { heading: HeadingLevel.HEADING_1 }, children: [new TextRun('References')] })
      inside({}, argument(at, body.to).next)
    } else if (/^(?:tikzpicture|algorithm|algorithmic|algorithm2e|pgfpicture)$/.test(base)) {
      for (const line of src.slice(start, body.next).replaceAll(NOTHING, '').split('\n')) {
        addBlock({ options: { style: 'Code' }, children: [new TextRun({ ...MISSING, text: line })] })
      }
      note(`${name} cannot be converted. Its LaTeX is shown and highlighted.`, start)
    } else {
      inside(options)
      note(`The "${name}" environment is not supported. Its text was kept as ordinary text.`, start)
    }
    return body.next
  }

  let lists: string[] = []
  /** What a reference to an item of a nested list starts with, as in 2(b)iii. */
  let outerItems = ''
  function addList(name: string, body: Argument, format: Format) {
    endParagraph()
    const outer = options
    const level = Math.min(lists.length, 3)
    const depth = Math.min(lists.filter((list) => list === 'enumerate').length, 3)
    const [lead, ...items] = split(body.from, body.to, /\\item(?![a-zA-Z])/)
    const settings = group(lead.from, lead.to, '[')
    const given = settings ? textOf(settings) : ''
    const { label, start: first, isResumed } = readSettings(given)
    // Word's own limit.
    const start = Math.min(first ?? (isResumed ? (listNumbers[depth] ?? 0) + 1 : 1), 32_767)
    if (name !== 'description' && /(?:^|,)\s*(?:label\s*\*|ref|series)\s*(?:[=,]|$)/.test(given)) {
      note(`The list setting "${given.trim()}" was left out, so the list may be marked or numbered differently.`, lead.from)
    }
    const isNumbered = name === 'enumerate'
    let counter: Count | undefined
    const text = plainText(printLabel(label ?? LABELS[name][isNumbered ? depth : level], (count) => ((counter = count), COUNTER))).trim()
    const isOwn = isNumbered || !!label
    if (isOwn) ownLists.push({ format: isNumbered && counter ? COUNT_FORMATS[counter] : LevelFormat.BULLET, text, start })
    const reference = isOwn ? `list${ownLists.length}` : 'bullets'
    lists.push(name)
    walk(settings?.next ?? lead.from, lead.to, { ...format })
    endParagraph()
    const section = current
    const outside = outerItems
    let number = start - 1
    for (const item of items) {
      const own = group(item.from, item.to, '[')
      // As in LaTeX, an item with its own label is not counted.
      if (isNumbered && !own) {
        listNumbers[depth] = ++number
        const count = counter ? COUNTS[counter](number) : ''
        const printed = label ? text.replace(COUNTER, count) : outside + count
        current = target('Item', printed)
        outerItems = label ? printed : outside + (depth === 1 ? `(${count})` : count)
      }
      options = own ? { indent: { left: 720 * (level + 1), hanging: 360 } } : { numbering: { reference, level } }
      if (own) {
        walk(own.from, own.to, { ...format, bold: true })
        write(' ', format)
        atSpace = true
      }
      walk(own?.next ?? item.from, item.to, { ...format })
      endParagraph()
    }
    current = section
    outerItems = outside
    lists.pop()
    options = outer
  }

  function addTable(name: string, body: Argument) {
    const settings = argument(group(body.from, body.to, '[')?.next ?? body.from, body.to)
    const spec = /[xy*]$/.test(name) ? argument(settings.next, body.to) : settings
    const letters = textOf(spec)
      .replace(/\*\s*\{(\d+)\}\s*\{([^{}]*)\}/g, (_, times, columns) => columns.repeat(Math.min(times, 50)))
      .replace(/\{(?:[^{}]|\{[^{}]*\})*\}/g, '')
    const columns = letters.match(/[lcrXpmb]/g) ?? []
    const align = (letter?: string) => ({ c: AlignmentType.CENTER, r: AlignmentType.RIGHT })[letter ?? ''] ?? AlignmentType.LEFT
    const RULE = /^(?:[\s\u0001]|\\(?:hline|toprule|midrule|bottomrule|addlinespace)(?![a-zA-Z])(?:\[[^\]]*\])?|\\(?:cmidrule(?:\([a-z]*\))?|cline)\{[^{}]*\})*/
    const line = { style: BorderStyle.SINGLE, size: 6, color: '000000' }
    const none = { style: BorderStyle.NONE, size: 0, color: 'auto' }
    /** Whether the draft has a line to the left of each column, and after the last one. */
    const upright = letters.replace(/[^lcrXpmb|]/g, '').split(/[lcrXpmb]/).map((gap) => gap.includes('|'))

    const rows = split(spec.next, body.to, new RegExp(String.raw`${LINE_END}|\\tabularnewline`)).map(({ from, to }) => {
      const rules = RULE.exec(src.slice(from, to))![0]
      return { from: from + rules.length, to, ruled: /rule|line/.test(rules) }
    })
    const last = rows.at(-1)!
    // With the usual letters and margins, Word would break words and numbers in the middle to fit so many columns.
    const isWide = columns.length > 8
    const style = isWide ? { size: 14 } : {}
    const filled = rows.filter(({ from, to }) => src.slice(from, to).replaceAll(NOTHING, '').trim()).map((row) => ({
      ...row,
      cells: split(row.from, row.to, /&/).map((cell) => {
        const merged = /^[\s\u0001]*\\multicolumn/.exec(src.slice(cell.from, cell.to))
        const span = merged && argument(cell.from + merged[0].length, cell.to)
        const own = span && argument(span.next, cell.to)
        const content = own ? argument(own.next, cell.to) : { ...cell, next: cell.to }
        return {
          span: span ? Math.min(Math.max(Math.trunc(Number(textOf(span))) || 1, 1), MOST_COLUMNS) : 1,
          letter: own ? textOf(own).match(/[lcr]/)?.[0] : undefined,
          writeCell() {
            walk(content.from, content.to, style)
            walk(content.next, cell.to, style)
          },
        }
      }),
    }))
    if (textOnly) {
      return filled.forEach(({ cells }, r) => {
        if (r) add(new TextRun({ break: 1 }))
        cells.forEach(({ writeCell }, c) => {
          if (c) write('\u2003', {})
          atSpace = true
          writeCell()
        })
      })
    }
    const table = filled.map(({ cells, ruled }, r) => {
      const next = filled[r + 1] ?? last
      let column = 0
      return new TableRow({
        cantSplit: true,
        children: cells.map(({ writeCell, span, letter }) => {
          const alignment = align(letter ?? columns[column])
          const [left, right] = [upright[column], upright[column + span]].map((shown) => (shown ? line : none))
          column += span
          const paragraphs = toParagraphs(capture(writeCell, { alignment, spacing: { after: 0 } }))
          return new TableCell({
            columnSpan: span,
            verticalAlign: VerticalAlignTable.CENTER,
            margins: { left: isWide ? 40 : 100, right: isWide ? 40 : 100, top: 30, bottom: 30 },
            borders: { top: ruled ? line : none, bottom: next !== filled[r] && next.ruled ? line : none, left, right },
            children: (paragraphs.length > 0 ? paragraphs : [new Paragraph({ spacing: { after: 0 } })]) as Paragraph[],
          })
        }),
      })
    })
    if (table.length > 0) addBlock(new Table({ alignment: AlignmentType.CENTER, rows: table, borders: { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none } }))
    // Word joins two tables that touch, and needs a paragraph after one at the end of the document.
    if (table.length > 0) blocks.push({ options: { spacing: { after: 0 } }, children: [] })
  }

  // ---- Figures and title ----

  function addImage(file: string, settings: string, at: number) {
    const names = /\.\w+$/.test(file) ? [file] : ['.png', '.jpg', '.jpeg'].map((ending) => file + ending)
    let image: ReturnType<typeof imageOf> = null
    for (const path of ['', ...figureFolders].flatMap((folder) => names.map((name) => folder + name))) {
      image = imageOf(readImage(path))
      if (image && image.width > 0 && image.height > 0) break
      image = null
    }
    if (!image) {
      write(`[Figure: ${file}]`, MISSING)
      note(`The figure ${file} was not included. The project folder has no PNG, JPEG or GIF file with that name, so insert it by hand.`, at)
      return
    }
    const given = settings.replace(/\s+/g, '')
    const pixels: Record<string, number> = { cm: 96 / 2.54, mm: 96 / 25.4, in: 96, pt: 96 / 72.27, '\\textheight': TEXT_HEIGHT_PX }
    /** Undefined when it is not given, or is not a size. */
    const sizeOf = (side: string) => {
      const [, amount = 1, unit] = new RegExp(String.raw`(?:^|,)${side}=(\d+\.?\d*|\.\d+)?(\\\w+|cm|mm|in|pt)`).exec(given) ?? []
      return unit ? Number(amount) * (pixels[unit] ?? TEXT_WIDTH_PX) || undefined : undefined
    }
    const [wide, high] = [sizeOf('width'), sizeOf('height')]
    const natural = Number(/(?:^|,)scale=(\d+\.?\d*|\.\d+)/.exec(given)?.[1]) || 1
    const scales = [wide && wide / image.width, high && high / image.height].filter((scale) => scale !== undefined)
    const scale = scales.length > 0 ? Math.min(...scales) : natural
    const stretched = wide && high && !given.includes('keepaspectratio')
    const [width, height] = stretched ? [wide, high] : [image.width * scale, image.height * scale]
    const fit = Math.min(1, TEXT_WIDTH_PX / width, TEXT_HEIGHT_PX / height)
    add(
      new ImageRun({
        type: image.type,
        data: image.data,
        transformation: { width: Math.max(1, Math.round(width * fit)), height: Math.max(1, Math.round(height * fit)) },
        altText: { name: file, title: file, description: file },
      }),
    )
  }

  /** The texts given to commands such as `\title`, wherever they are. */
  const declared = (names: string) =>
    [...src.slice(0, to).matchAll(new RegExp(String.raw`${VERBATIM}|\\(?<name>${names})\*?(?![a-zA-Z])`, 'g'))].flatMap(({ 0: command, index, groups }) => {
      const { name } = groups!
      if (!name) return []
      const at = index + command.length
      const option = group(at, to, '[')
      const text = group(option?.next ?? at, to, '{')
      if (!text) note(`\\${name} has no text in closed braces, so it was left out.`, index)
      return text ? [{ name, index, option: option ? textOf(option) : '', text }] : []
    })

  /** Like LaTeX, writes the title once. */
  function addTitle() {
    if (titled) return
    titled = true
    // Elsewhere, walk() finds the commands that LaTeX does not define itself.
    const inPreamble = declared('subtitle|affil|affiliation|institute|address|email|abstract|keywords').filter(({ index }) => index < from)
    const parts = [...declared('author|date'), ...inPreamble].sort((a, b) => a.index - b.index)
    for (const { name, option, text } of [...declared('title'), ...parts]) {
      const style = name === 'title' ? 'Title' : name === 'abstract' ? 'Abstract' : 'Author'
      // The marks that show who works where, as in `\author[1]{...}`.
      const mark = name !== 'title' && /^(?:\d+|[a-z*])(?:,(?:\d+|[a-z*]))*$/.test(option) ? [new TextRun({ text: option, superScript: true })] : []
      for (const one of split(text.from, text.to, /\\and(?![a-zA-Z])/)) {
        const line = inline(one, {})
        if (line.length > 0) addBlock({ options: { style }, children: name === 'author' ? [...line, ...mark] : [...mark, ...line] })
      }
    }
  }

  const start = /\\begin\s*\{document\}/.exec(src)
  const from = start ? start.index + start[0].length : 0
  const to = start ? environmentEnd('document', from, src.length).to : src.length
  // Each figure is looked for in each folder, so a hostile draft could ask for millions of files.
  const figureFolders = declared('graphicspath').flatMap(({ text }) => [...textOf(text).matchAll(/\{([^{}]*)\}/g)].map(([, folder]) => folder.trim())).slice(0, 10)
  for (let pass = 1; pass <= 2; pass++) {
    ;[blocks, children, options, buffer, atSpace] = [[], [], {}, '', true]
    ;[counters, headings, current, cited, layoutCommands] = [{}, [0, 0, 0], undefined, new Set(), new Set()]
    ;[ownLists, listNumbers, titled, atNewPage] = [[], [], false, false]
    notes.clear()
    walk(from, to, {})
    endParagraph()
    const unprinted = capture(addTitle)
    if (unprinted.length > 0) note('The draft has no \\maketitle, so its title was put at the start.')
    blocks = [...unprinted, ...blocks]
  }
  if (cited.size > 0 && !blocks.some((block) => block instanceof Bibliography)) {
    blocks.push(new Bibliography({ title: 'References' }))
    note('The draft has no \\bibliography command, so the reference list was added at the end.')
  }
  if (cited.size === 0) blocks = blocks.filter((block) => !(block instanceof Bibliography))
  if (layoutCommands.size > 0) note(`These only change the layout or are made by Word itself, so they were left out: ${[...layoutCommands].join(', ')}.`)

  const used = [...cited].map((key) => entries.get(key)!)
  const [title] = declared('title')
  const numbered = (format: (typeof LevelFormat)[keyof typeof LevelFormat][], text: (level: number) => string, hanging = 360) =>
    format.map((one, level) => ({
      level, format: one, text: text(level), alignment: AlignmentType.LEFT,
      style: { paragraph: { indent: { left: 720 * (level + 1), hanging } } },
    }))
  const { DECIMAL, BULLET } = LevelFormat
  const heading = (size: number) => ({ run: { size, bold: true, color: '000000', font: 'Times New Roman' }, paragraph: { spacing: { before: 240, after: 120 }, keepNext: true } })
  const doc = new Document({
    title: title ? plainText(textOf(title.text).replace(/\\\\/g, ' ')) : undefined,
    creator: '',
    lastModifiedBy: '',
    ...(used.length > 0 && { bibliography: createBibliography({ style, sources: used.map(toSource) }) }),
    styles: {
      default: {
        document: { run: { font: 'Times New Roman', size: 22 }, paragraph: { spacing: { after: 120 } } },
        title: { run: { size: 34, font: 'Times New Roman' }, paragraph: { alignment: AlignmentType.CENTER, spacing: { after: 200 } } },
        heading1: heading(28), heading2: heading(24), heading3: heading(22),
        caption: { run: { italics: false, color: '000000', size: 20 }, paragraph: { spacing: { before: 80, after: 160 } } },
      },
      paragraphStyles: [
        { id: 'Author', name: 'Author', basedOn: 'Normal', paragraph: { alignment: AlignmentType.CENTER } },
        { id: 'AbstractTitle', name: 'Abstract Title', basedOn: 'Normal', run: { bold: true }, paragraph: { alignment: AlignmentType.CENTER, keepNext: true } },
        { id: 'ContentsTitle', name: 'Contents Title', basedOn: 'Normal', run: { size: 28, bold: true }, paragraph: { spacing: { before: 240, after: 120 }, keepNext: true } },
        { id: 'Abstract', name: 'Abstract', basedOn: 'Normal', paragraph: { indent: { left: 567, right: 567 } } },
        { id: 'Quote', name: 'Quote', basedOn: 'Normal', paragraph: { indent: { left: 567, right: 567 } } },
        { id: 'Code', name: 'Code', basedOn: 'Normal', run: { font: CODE, size: 18 }, paragraph: { spacing: { after: 0 } } },
      ],
    },
    numbering: {
      config: [
        { reference: 'headings', levels: numbered([DECIMAL, DECIMAL, DECIMAL], (level) => ['%1', '%1.%2', '%1.%2.%3'][level]).map((level) => ({ ...level, style: { paragraph: { indent: { left: 0, hanging: 0 } } } })) },
        // A definition for each list, so that each starts at 1.
        ...ownLists.map(({ format, text, start }, i) => {
          const levels = numbered([format, format, format, format], (level) => text.replace(COUNTER, `%${level + 1}`))
          return { reference: `list${i + 1}`, levels: levels.map((level) => ({ ...level, start })) }
        }),
        { reference: 'bullets', levels: numbered([BULLET, BULLET, BULLET, BULLET], (level) => plainText(LABELS.itemize[level])) },
      ],
    },
    sections: [{ children: toParagraphs(blocks) }],
  })
  const { bytes, references } = finish(await Packer.toBuffer(doc))
  noteUnprinted()
  const more = (hidden: number) => (hidden > 0 ? ` and ${hidden} more` : '')
  return {
    bytes,
    notes: [...notes].map(([message, lines]) =>
      message + (lines.size > 0 ? ` (line ${[...lines].slice(0, 20).join(', ')}${more(lines.size - 20)})` : ''),
    ),
  }

  /** Word's styles leave out some of what a BibTeX entry holds, so this compares the entries with the finished list. */
  function noteUnprinted() {
    const printed = references.replace(/\W+/g, '').toLowerCase()
    const names = { doi: 'DOI', url: 'web address', pages: 'pages', volume: 'volume', number: 'number', publisher: 'publisher', note: 'note', howpublished: 'how published', edition: 'edition', school: 'school', institution: 'institution' }
    const missing = Object.entries(names).flatMap(([field, name]) => {
      const keys = used.filter((entry) => {
        const value = field === 'doi' ? doiOf(entry) : plainText(entry.fields[field] ?? '')
        return value && !(field === 'url' && doiOf(entry)) && !printed.includes(value.replace(/\W+/g, '').toLowerCase())
      })
      return keys.length > 0 ? [`${name} (${keys.map(({ key }) => key).join(', ')})`] : []
    })
    if (missing.length > 0) note(`Word's ${styleName} style does not print these details in the reference list: ${missing.join('; ')}.`)
    if (references.includes('s.l.')) note(`Word's ${styleName} style prints "s.l.:s.n." where a reference has no place and no publisher. Add them in Word, or choose another style.`)
  }
}

/** Corrects what docx 9.21 writes differently from Word for Windows, and returns the text of the reference list. */
function finish(packed: Uint8Array): { bytes: Uint8Array; references: string } {
  const files = unzipSync(packed)
  const sources = files['customXml/item1.xml']
  const document = strFromU8(files['word/document.xml'])
  const references = !sources ? '' : document.slice(document.lastIndexOf('BIBLIOGRAPHY')).replace(/<[^>]+>|&\w+;/g, '')
  // With these overrides, Word starts headings and lists at 1 again when it lays out the page.
  files['word/numbering.xml'] = strToU8(strFromU8(files['word/numbering.xml']).replace(/<w:lvlOverride [^]*?<\/w:lvlOverride>/g, ''))
  // Moves equation numbers to the right margin.
  files['word/document.xml'] = strToU8(document.replaceAll('<m:eqArr><m:e>', '<m:eqArr><m:eqArrPr><m:maxDist m:val="1"/></m:eqArrPr><m:e>'))
  // docx writes the path as Word for Mac does. Word for Windows does not recognise it and uses its own default style.
  if (sources) files['customXml/item1.xml'] = strToU8(strFromU8(sources).replace('SelectedStyle="/', 'SelectedStyle="\\'))
  return { bytes: zipSync(files), references }
}

function imageOf(data: Uint8Array | null) {
  if (!data || data.length < 24) return null
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (view.getUint32(0) === 0x89504e47) return { type: 'png' as const, data, width: view.getUint32(16), height: view.getUint32(20) }
  if (view.getUint32(0) === 0x47494638) return { type: 'gif' as const, data, width: view.getUint16(6, true), height: view.getUint16(8, true) }
  if (view.getUint16(0) !== 0xffd8) return null
  for (let at = 2; at + 9 < data.length; at += 2 + view.getUint16(at + 2)) {
    // The frame header holds the size. C4, C8 and CC are other segments.
    if (/^c[0-35-79-bd-f]$/.test(data[at + 1].toString(16))) return { type: 'jpg' as const, data, width: view.getUint16(at + 7), height: view.getUint16(at + 5) }
  }
  return null
}

/** For each { and [, the position just past the bracket that closes it. 0 when it is never closed. */
function findBrackets(text: string): Uint32Array {
  const ends = new Uint32Array(text.length)
  const open: number[] = []
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === '\\') i++
    else if (char === '{' || char === '[') open.push(i)
    else if (char === '}') {
      while (text[open.at(-1)!] === '[') open.pop()
      if (open.length > 0) ends[open.pop()!] = i + 1
    } else if (char === ']' && text[open.at(-1)!] === '[') ends[open.pop()!] = i + 1
  }
  return ends
}

/** Replaces comments, keeping every line break. */
function removeComments(tex: string): string {
  const blank = (text: string) => text.replace(/[^\n]+/g, NOTHING)
  return tex.replace(new RegExp(String.raw`\\begin\{comment\}(?:(?!\\begin\{comment\})[^])*?\\end\{comment\}|${VERBATIM}|\\href\s*\{[^{}]*\}|\\[^]|%.*`, 'g'), (token) =>
    token[0] === '%' || token.startsWith('\\begin{comment}') ? blank(token) : token,
  )
}

/** Replaces the user's own commands with what they stand for. */
function expandMacros(tex: string): string {
  /** Every second part is the number of an argument. */
  const macros = new Map<string, { count: number; fallback?: string; parts: string[] }>()
  const spacesAt = (text: string, at: number) => {
    const spaces = /\s*/y
    spaces.lastIndex = at
    return spaces.exec(text)![0].length
  }
  const definition = new RegExp(
    String.raw`${VERBATIM}|\\(?:(?:(?:re)?new|provide)command\*?|def|DeclareMathOperator(?<star>\*?))\s*(?:\{\s*)?\\(?<name>[a-zA-Z]+)\s*(?:\}\s*)?(?:\[(?<count>\d)\]\s*)?`,
    'g',
  )
  const brackets = findBrackets(tex)
  let text = ''
  let done = 0
  for (let match = definition.exec(tex); match; match = definition.exec(tex)) {
    const { name, count, star } = match.groups!
    let at = definition.lastIndex
    const fallback = tex[at] === '[' && brackets[at] ? tex.slice(at + 1, brackets[at] - 1) : undefined
    if (fallback !== undefined) at = brackets[at] + spacesAt(tex, brackets[at])
    if (!name || tex[at] !== '{' || !brackets[at]) continue
    const body = tex.slice(at + 1, brackets[at] - 1)
    macros.set(name, { count: Number(count ?? 0), fallback, parts: (star === undefined ? body : `\\operatorname${star}{${body}}`).split(/#(\d)/) })
    text += tex.slice(done, match.index) + tex.slice(match.index, brackets[at]).replace(/[^\n]+/g, NOTHING)
    done = definition.lastIndex = brackets[at]
  }
  text += tex.slice(done)
  if (macros.size === 0) return text

  // These two limits stop a command that is defined by itself, or that grows without end. It is then left as it is.
  let left = 5 * text.length + 100_000
  function expand(source: string, depth: number): string {
    const token = new RegExp(String.raw`${VERBATIM}|\\(?:(?<name>[a-zA-Z]+)|[^])`, 'g')
    const brackets = findBrackets(source)
    let result = ''
    let done = 0
    for (let match = token.exec(source); match && left > 0 && depth < MOST_NESTING; match = token.exec(source)) {
      const macro = macros.get(match.groups!.name)
      if (!macro) continue
      let end = token.lastIndex + /^[ \t]*/.exec(source.slice(token.lastIndex))![0].length
      const values: string[] = []
      if (macro.fallback !== undefined) {
        const given = source[end] === '[' && brackets[end]
        values.push(given ? source.slice(end + 1, given - 1) : macro.fallback)
        end = given || end
      }
      while (values.length < macro.count) {
        const open = end + spacesAt(source, end)
        if (source[open] !== '{' || !brackets[open]) break
        values.push(source.slice(open + 1, brackets[open] - 1))
        end = brackets[open]
      }
      const parts = macro.parts.map((part, i) => (i % 2 ? (values[Number(part) - 1] ?? '') : part))
      left -= parts.reduce((length, part) => length + part.length, 1)
      if (left < 0) break
      const body = parts.join('')
      result += source.slice(done, match.index) + expand(body + (/\\[a-zA-Z]+$/.test(body) ? '{}' : ''), depth + 1)
      done = token.lastIndex = end
    }
    return result + source.slice(done)
  }
  return expand(text, 0)
}
