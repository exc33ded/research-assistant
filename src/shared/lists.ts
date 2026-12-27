// How the items of a list are marked. The settings are those of LaTeX's enumitem package. For the Text view and the Word file.

const roman = (n: number): string => {
  const letters = 'm cm d cd c xc l xl x ix v iv i'.split(' ')
  const values = [1000, 900, 500, 400, 100, 90, 50, 40, 10, 9, 5, 4, 1]
  const i = values.findIndex((value) => value <= n)
  return i < 0 ? '' : letters[i] + roman(n - values[i])
}
const letter = (n: number) => String.fromCharCode(97 + ((n + 25) % 26))

export const COUNTS = {
  arabic: String,
  alph: letter,
  Alph: (n: number) => letter(n).toUpperCase(),
  roman,
  Roman: (n: number) => roman(n).toUpperCase()
}
export type Count = keyof typeof COUNTS

/** What LaTeX uses on each level by itself. */
export const LABELS: Record<string, string[]> = {
  enumerate: ['\\arabic*.', '(\\alph*)', '\\roman*.', '\\Alph*.'],
  itemize: ['\\textbullet', '--', '∗', '·'],
  description: ['', '', '', '']
}

const COUNTER = /\\(arabic|alph|Alph|roman|Roman)(?:\*|\{enum[iv]+\})/
const SHORT: Record<string, Count> = { 1: 'arabic', a: 'alph', A: 'Alph', i: 'roman', I: 'Roman' }

const entries = (given: string) => (given.match(/(?:[^,{}]|\{(?:[^{}]|\{[^{}]*\})*\})+/g) ?? []).map((entry) => entry.trim()).filter(Boolean)
/** As in `[(a)]`, which is short for `[label=(\alph*)]`. */
const isShort = (entry: string, i: number) => i === 0 && !entry.includes('=') && !/^[a-z]{4,}\*?$/.test(entry)

export interface ListSettings {
  label?: string
  start?: number
  /** Goes on counting where the list above stopped. */
  isResumed: boolean
}

/** Reads what is between the brackets after `\begin{enumerate}`. */
export function readSettings(given: string): ListSettings {
  const all = entries(given)
  const value = (name: string) => all.find((entry) => new RegExp(`^${name}\\s*=`).test(entry))?.replace(/^[^=]*=\s*/, '')
  let isCounted = false
  const short = all.find(isShort)?.replace(/\{([^{}]*)\}|[1aAiI]/g, (found, kept?: string) => {
    if (kept !== undefined || isCounted) return kept ?? found
    isCounted = true
    return `\\${SHORT[found]}*`
  })
  const start = Number(value('start') ?? NaN)
  return {
    label: value('label')?.replace(/^\{([^]*)\}$/, '$1') ?? short,
    ...(Number.isInteger(start) && { start }),
    isResumed: all.includes('resume') || all.includes('resume*')
  }
}

/** The same settings with another label, or without one. */
export const withLabel = (given: string, label: string) =>
  [...(label ? [`label=${label}`] : []), ...entries(given).filter((entry, i) => !/^label\*?\s*=/.test(entry) && !isShort(entry, i))].join(', ')

/** The same settings for a list that goes on counting, or that does not. */
export const withResume = (given: string, isResumed: boolean) =>
  [...entries(given).filter((entry) => !/^(?:resume\*?$|start\s*=)/.test(entry)), ...(isResumed ? ['resume'] : [])].join(', ')

/** The label of one item, with its number in place of the counter. */
export const printLabel = (label: string, count: (name: Count) => string) => label.replace(COUNTER, (_, name: Count) => count(name))
