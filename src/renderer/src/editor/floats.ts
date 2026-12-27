// Figures, tables and what a draft can refer to: writes their LaTeX, and reads it back.
import { escapeText } from '../../../shared/latexText'
import { formulaBody, type Layout, layoutOf, plain } from './layout'

// ---- Figures ----

export interface Figure {
  /** Within the project folder. */
  file: string
  /** A part of the line, up to 1. Null when the image has its own size. */
  width: number | null
}

const IMAGE = /\\includegraphics\s*(?:\[([^\]]*)\])?\s*\{([^{}]*)\}/g
const WIDTH = /(?<=^|,)\s*width\s*=\s*(\d*\.?\d*)\s*\\(?:line|text|column)width/

/** Null when there are several images, or none. */
export function readFigure(source: string): Figure | null {
  const images = [...source.matchAll(IMAGE)]
  if (images.length !== 1) return null
  const width = WIDTH.exec(images[0][1] ?? '')
  return { file: images[0][2].trim(), width: width && Number(width[1] || 1) }
}

export function changeFigure(source: string, { file, width }: Figure): string {
  return source.replace(IMAGE, (_all, options: string = '') => {
    const others = options.replace(WIDTH, '').replace(/^\s*,|,\s*$/g, '')
    const all = [width && `width=${width === 1 ? '' : width}\\linewidth`, others].filter(Boolean).join(',')
    return `\\includegraphics${all && `[${all}]`}{${file}}`
  })
}

export const newFigure = (figure: Figure, label: string) =>
  changeFigure(`\\begin{figure}[ht]\n\\centering\n\\includegraphics{}\n\\caption{}\n\\label{${label}}\n\\end{figure}`, figure)

// ---- Tables ----

export interface Cell {
  text: string
  bold: boolean
  /** The text is LaTeX that has no other form here, such as a formula. */
  latex: boolean
}

export interface Table {
  /** As in LaTeX, with the lines beside them, such as `|l|`. */
  columns: string[]
  rows: Cell[][]
  /** What is above each row and below the last one, such as `\hline`. */
  rules: string[]
}

/** With a line above and below the first row, and one at the end. */
export const tableOf = (rows: Cell[][], columns: string[]): Table => ({
  columns,
  rows,
  rules: ['\\toprule', ...rows.slice(1).map((_, i) => (i ? '' : '\\midrule')), '\\bottomrule']
})

const TABULAR = /(\\begin\{tabular\}\s*(?:\[[^\]]*\]\s*)?)\{((?:[^{}]|\{[^{}]*\})*)\}([^]*?)\\end\{tabular\}/g
const NOT_SIMPLE = /(?<!\\)(?:\\\\)*%|\\(?:multicolumn|multirow|cline|cmidrule|addlinespace|specialrule|rowcolor|begin|verb|tabularnewline|newline|footnote)(?![a-zA-Z])/
const RULES = /^\s*(?:\[[^\]]*\]\s*)?(?:\\(?:hline|toprule|midrule|bottomrule)(?![a-zA-Z])\s*)*/

/** Text for one line. Twice, so that a typed -- and the – it is shown as give the same LaTeX. */
const lineOf = (text: string) => escapeText(plain(escapeText(text.replace(/\s+/g, ' ').trim())))

/** The parts between `&` or `\\`, except those within braces. */
function split(latex: string, by: '&' | '\\\\'): string[] {
  const parts = ['']
  let depth = 0
  for (const [token] of latex.matchAll(/\\[^]|[^]/g)) {
    if (token === '{') depth++
    else if (token === '}') depth--
    if (token === by && depth === 0) parts.push('')
    else parts[parts.length - 1] += token
  }
  return parts
}

export function isBalanced(latex: string): boolean {
  let depth = 0
  for (const [token] of latex.matchAll(/\\[^]|[{}]/g)) {
    depth += token === '{' ? 1 : token === '}' ? -1 : 0
    if (depth < 0) return false
  }
  return depth === 0 && !/\\$/.test(latex) && (latex.match(/(?<!\\)\$/g)?.length ?? 0) % 2 === 0
}

function readCell(source: string): Cell {
  const latex = source.trim().replace(/\s+/g, ' ')
  const strong = /^\\textbf\{([^]*)\}$/.exec(latex)?.[1]
  const bold = strong !== undefined && isBalanced(strong)
  const inner = bold ? strong : latex.replace(/^\{([[*])\}/, '$1')
  const text = plain(inner)
  return lineOf(text) === inner ? { text, bold, latex: false } : { text: latex, bold: false, latex: true }
}

function writeCell({ text, bold, latex }: Cell): string {
  if (latex && isBalanced(text) && split(text, '&').length === 1 && split(text, '\\\\').length === 1) return text.trim()
  const line = lineOf(text)
  return bold && line ? `\\textbf{${line}}` : line
}

/** Null when it has something that would be lost, such as a cell over two columns. */
export function readTable(source: string): Table | null {
  const found = [...source.matchAll(TABULAR)]
  if (found.length !== 1) return null
  const [, , spec, body] = found[0]
  const columns = spec.replace(/\s+/g, '').match(/(?:\||@\{[^{}]*\})*(?:>\{[^{}]*\})?(?:[lcr]|[pmb]\{[^{}]*\})(?:\||@\{[^{}]*\})*/g)
  if (NOT_SIMPLE.test(body) || columns?.join('') !== spec.replace(/\s+/g, '')) return null
  const rows: Cell[][] = []
  const rules: string[] = []
  const parts = split(body, '\\\\')
  for (const [i, part] of parts.entries()) {
    const rule = RULES.exec(part)![0]
    rules.push(rule.trim().replace(/\s+/g, ' '))
    const row = part.slice(rule.length)
    if (i === parts.length - 1 && !row.trim()) break
    const cells = split(row, '&').map(readCell)
    // LaTeX lets a row stop early.
    while (cells.length < columns!.length) cells.push({ text: '', bold: false, latex: false })
    if (cells.length > columns!.length) return null
    rows.push(cells)
  }
  if (rules.length === rows.length) rules.push('')
  return rows.length ? { columns: columns!, rows, rules } : null
}

/** The letters that fit on a line, in a paper with one column and with two. */
const LINE = 69
const NARROW_LINE = 48
/** Between two columns. */
const GAP = 2.4

const lengthsOf = ({ columns, rows }: Table) => columns.map((_, i) => Math.max(...rows.map((row) => row[i].text.length)))
const total = (numbers: number[]) => numbers.reduce((sum, number) => sum + number, 0)
const widthOf = (table: Table) => total(lengthsOf(table)) + GAP * table.columns.length

/** Columns with long text get a width when the table does not fit on a line, so that LaTeX wraps them. */
function fitted(table: Table): string[] {
  const { columns } = table
  const lengths = lengthsOf(table)
  const isLong = columns.map((column, i) => /^\|*[lcr]\|*$/.test(column) && lengths[i] > (column.includes('l') ? 20 : 40))
  const free = LINE - total(lengths.map((length, i) => GAP + (isLong[i] ? 0 : length)))
  const all = total(lengths.map((length, i) => (isLong[i] ? Math.min(length, 60) : 0)))
  if (widthOf(table) <= LINE || free < 10 * isLong.filter(Boolean).length) return columns
  return columns.map((column, i) => (isLong[i] ? column.replace(/[lcr]/, `>{\\raggedright\\arraybackslash}p{${((Math.min(lengths[i], 60) / all) * (free / LINE)).toFixed(2)}\\linewidth}`) : column))
}

/** Whether it may be larger than the page. LaTeX would print past the edge. */
const mayNotFit = (table: Table) => widthOf(table) > NARROW_LINE || table.rows.length > 35
const SCALED = /\\begin\{adjustbox\}|\\(?:resizebox|scalebox)(?![a-zA-Z])/

export function changeTable(source: string, table: Table): string {
  const lines = table.rules.flatMap((rule, i) => {
    const row = table.rows[i]
    // At the start of a row, LaTeX would read these two as part of the \\ before.
    return [rule, row && `${row.map(writeCell).join(' & ').replace(/^[[*]/, '{$&}')} \\\\`].filter(Boolean)
  })
  const old = readTable(source)
  const isTooLarge = mayNotFit(table) && !(old && mayNotFit(old)) && !SCALED.test(source)
  // Makes it smaller only when it does not fit.
  const [start, end] = isTooLarge ? ['\\begin{adjustbox}{max width=\\linewidth, max totalheight=0.85\\textheight}\n', '\n\\end{adjustbox}'] : ['', '']
  return source.replace(TABULAR, (_all, begin: string) => `${start}${begin}{${fitted(table).join('')}}\n${lines.join('\n')}\n\\end{tabular}${end}`)
}

export const newTable = (table: Table, label: string, caption = '') =>
  changeTable(`\\begin{table}[ht]\n\\centering\n\\caption{${caption}}\n\\label{${label}}\n\\smallskip\n\\begin{tabular}{}\\end{tabular}\n\\end{table}`, table)

/** What is shown of any table, also of one that cannot be changed here. */
export function cellsOf(source: string): { text: string; bold: boolean; span: number }[][] {
  const body = /\\begin\{(?:tabular[x*]?|longtable)\}(?:\s*\[[^\]]*\])?((?:\s*\{(?:[^{}]|\{[^{}]*\})*\})+)([^]*?)\\end\{(?:tabular|longtable)/.exec(source)?.[2] ?? ''
  return body
    .replace(/(?<!\\)%.*/g, '')
    .replace(/\\(?:hline|toprule|midrule|bottomrule|endhead|endfoot|(?:cline|cmidrule)(?:\([^)]*\))?\s*\{[^}]*\})/g, '')
    .split(/\\\\(?:\[[^\]]*\])?/)
    .filter((row) => row.trim())
    .map((row) =>
      row.split(/(?<!\\)&/).map((cell) => {
        const wide = /\\multicolumn\s*\{(\d+)\}\s*\{[^{}]*\}\s*\{([^]*)\}/.exec(cell)
        return { text: plain((wide?.[2] ?? cell).trim()), bold: /^\s*\\textbf\{/.test(cell), span: Number(wide?.[1] ?? 1) }
      })
    )
}

// ---- References ----

/** A label that the draft does not have yet, such as fig:model-size. */
export function newLabel(tex: string, kind: 'fig' | 'tab' | 'sec' | 'eq', name = ''): string {
  const taken = new Set([...tex.matchAll(/\\label\{([^{}]*)\}/g)].map(([, label]) => label))
  const words = name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30).replace(/^-|-$/g, '')
  const label = (n: number) => `${kind}:${words}${words && n > 1 ? '-' : ''}${words && n === 1 ? '' : n}`
  let n = 1
  while (taken.has(label(n))) n++
  return label(n)
}

/** Something with a number, which the text can refer to. */
export interface Target {
  kind: 'Section' | 'Figure' | 'Table' | 'Equation'
  number: string
  /** For an equation, its LaTeX. */
  title: string
  label?: string
  /** Where a label can be put in. */
  at: number
}

export function targetsOf(tex: string, layout: Layout = layoutOf(tex)): Target[] {
  const labelIn = (from: number, to: number) => /\\label\{([^{}]*)\}/.exec(tex.slice(from, to))?.[1]
  const textOf = (from: number, to: number) => plain(tex.slice(from, to)).trim()
  const targets: Target[] = []
  for (const { kind, open, close } of layout.pairs) {
    const number = /[\d.]*\d/.exec(layout.startingAt.get(open[0])?.text ?? '')?.[0]
    if (!number || (kind !== 'heading' && kind !== 'caption')) continue
    const isFloat = kind === 'caption'
    const own = isFloat ? close[1] : close[1] + (/^\s*\\label\{[^{}]*\}/.exec(tex.slice(close[1], close[1] + 300))?.[0].length ?? 0)
    targets.push({
      kind: isFloat ? (layout.floats.find(({ from }) => from === open[0])!.title.split(' ')[0] as Target['kind']) : 'Section',
      number,
      title: textOf(open[1], close[0]),
      label: labelIn(open[0], own),
      at: close[0] + 1
    })
  }
  for (const { from, to, title } of layout.blocks) {
    const float = /^(Figure|Table) (\d+)$/.exec(title)
    const caption = float && /\\caption\*?(?:\[[^\]]*\])?\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}/.exec(tex.slice(from, to))
    if (caption) {
      const at = from + caption.index + caption[0].length
      targets.push({ kind: float![1] as Target['kind'], number: float![2], title: plain(caption[1]), label: labelIn(from, to), at })
    } else if (/^\(\d+\)$/.test(title)) {
      const at = from + /^\\begin\{[^{}]*\}/.exec(tex.slice(from, to))![0].length
      targets.push({ kind: 'Equation', number: title.slice(1, -1), title: formulaBody(tex.slice(from, to)), label: labelIn(from, to), at })
    }
  }
  return targets.sort((a, b) => a.at - b.at)
}
