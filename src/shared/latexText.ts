const COMBINING: Record<string, string> = {
  '`': '\u0300', "'": '\u0301', '^': '\u0302', '~': '\u0303', '=': '\u0304', u: '\u0306', '.': '\u0307', '"': '\u0308',
  r: '\u030a', H: '\u030b', v: '\u030c', d: '\u0323', c: '\u0327', k: '\u0328', b: '\u0331', t: '\u0361',
}

export const SYMBOLS: Record<string, string> = {
  ss: 'ß', o: 'ø', O: 'Ø', l: 'ł', L: 'Ł', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', aa: 'å', AA: 'Å', i: 'ı', j: 'ȷ',
  dh: 'ð', DH: 'Ð', th: 'þ', TH: 'Þ', dj: 'đ', DJ: 'Đ',
  S: '§', P: '¶', copyright: '©', pounds: '£', dag: '†', ddag: '‡', euro: '€', texteuro: '€', textdegree: '°',
  textregistered: '®', texttrademark: '™', textbullet: '•', textperiodcentered: '·', ldots: '…', dots: '…', textellipsis: '…',
  textbackslash: '\\', textasciitilde: '~', textasciicircum: '^', textbar: '|', textless: '<', textgreater: '>',
  textunderscore: '_', textendash: '–', textemdash: '—', textquoteleft: '‘', textquoteright: '’', textquotedblleft: '“',
  textquotedblright: '”', slash: '/', TeX: 'TeX', LaTeX: 'LaTeX', BibTeX: 'BibTeX', quad: '\u2003', qquad: '\u2003\u2003',
  ' ': ' ', '\n': ' ', ',': '\u202f', ';': '\u2005', ':': '\u2005', '!': '', '-': '\u00ad', '/': '', '@': '',
  '%': '%', '&': '&', '#': '#', _: '_', $: '$', '{': '{', '}': '}',
}

export const isAccent = (name: string) => Object.hasOwn(COMBINING, name)

/** The accented letter, for example é for the accent ' and the letter e. */
export const accented = (accent: string, letter: string) =>
  ({ ı: 'i', ȷ: 'j' }[letter] ?? (letter || ' ')).replace(/^./su, (first) => first + COMBINING[accent]).normalize('NFC')

/** Quotes and dashes, which LaTeX writes as runs of ASCII characters. */
export const typography = (text: string) =>
  text.replace(/---?|``|''|[`']/g, (mark) => ({ '---': '—', '--': '–', '``': '“', "''": '”', '`': '‘', "'": '’' })[mark]!)

/** A web address or DOI, in which ~, -- and quotes are ordinary characters. */
export const address = (latex: string) =>
  latex.replace(/\\(?:textasciitilde|~)(?:\{\})?|\$\\sim\$/g, '~').replace(/\\url\b|\\(?=[^a-zA-Z])|[{}\s]/g, '')

/** Plain text for a BibTeX field. The name of a command it does not know stays, so that nothing disappears. */
export const plainText = (latex: string): string =>
  latex
    .split(/\\url\s*\{([^{}]*)\}/)
    .map((part, i) => (i % 2 ? address(part) : withoutCommands(part)))
    .join('')
    .replace(/[ \n]+/g, ' ')
    .trim()

function withoutCommands(latex: string): string {
  return typography(
    latex
      .replace(/\\(?:url|href)\b/g, '')
      .replace(
        /\\([`'^"~=.]|[uvHckrdbt](?![a-zA-Z]))\s*(?:\{(?:\s*\\([ij])\s*|([^{}\\]*))\}|\\([ij])(?![a-zA-Z])|(\p{L}))/gu,
        (_, accent, i, group, j, letter) => accented(accent, i ?? group?.trim() ?? j ?? letter),
      )
      .replace(/\\(?:text(?:it|bf|tt|sc|rm|sf|up|normal|superscript|subscript)|emph|mathrm|mathbf|mathit|textcolor)(?![a-zA-Z])/g, '')
      .replace(/\\([a-zA-Z]+)\s*/g, (_, name) => (Object.hasOwn(SYMBOLS, name) ? SYMBOLS[name] : name))
      .replace(/~/g, '\u00a0')
      .replace(/(?<!\\)[{}$]/g, '')
      .replace(/\\([^a-zA-Z])/g, (_, char) => SYMBOLS[char] ?? char),
  )
}

/** Characters that LaTeX's usual setup only prints as a formula, or not as themselves. */
const FORMULAS: Record<string, string> = {
  '<': '<', '>': '>', '|': '|', '−': '-', '≤': '\\leq', '≥': '\\geq', '≠': '\\neq', '≈': '\\approx', '≡': '\\equiv', '∼': '\\sim', '∝': '\\propto',
  '×': '\\times', '÷': '\\div', '±': '\\pm', '⋅': '\\cdot', '∗': '\\ast', '∞': '\\infty', '∑': '\\sum', '∏': '\\prod', '∫': '\\int', '√': '\\surd',
  '∂': '\\partial', '∇': '\\nabla', '∈': '\\in', '∉': '\\notin', '⊂': '\\subset', '⊆': '\\subseteq', '∪': '\\cup', '∩': '\\cap', '∅': '\\emptyset',
  '∀': '\\forall', '∃': '\\exists', '∧': '\\wedge', '∨': '\\vee', '⊕': '\\oplus', '⊗': '\\otimes', '⊥': '\\perp', '∥': '\\parallel',
  '→': '\\to', '←': '\\leftarrow', '↔': '\\leftrightarrow', '⇒': '\\Rightarrow', '⇔': '\\Leftrightarrow', '↑': '\\uparrow', '↓': '\\downarrow',
  α: '\\alpha', β: '\\beta', γ: '\\gamma', δ: '\\delta', ε: '\\varepsilon', ϵ: '\\epsilon', ζ: '\\zeta', η: '\\eta', θ: '\\theta', ι: '\\iota',
  κ: '\\kappa', λ: '\\lambda', μ: '\\mu', ν: '\\nu', ξ: '\\xi', π: '\\pi', ρ: '\\rho', σ: '\\sigma', τ: '\\tau', υ: '\\upsilon', φ: '\\varphi',
  ϕ: '\\phi', χ: '\\chi', ψ: '\\psi', ω: '\\omega', Γ: '\\Gamma', Δ: '\\Delta', Θ: '\\Theta', Λ: '\\Lambda', Ξ: '\\Xi', Π: '\\Pi', Σ: '\\Sigma',
  Φ: '\\Phi', Ψ: '\\Psi', Ω: '\\Omega',
}
/** The character that a formula of one symbol is shown as. */
export const SYMBOL_OF = new Map(Object.entries(FORMULAS).map(([char, latex]) => [latex, char]))

const ESCAPED: Record<string, string> = {
  '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '%': '\\%', '&': '\\&', '#': '\\#', $: '\\$', _: '\\_',
  '^': '\\textasciicircum{}', '~': '\\textasciitilde{}', '\u00a0': '~', '\u2009': '\\,', '\u202f': '\\,', '\u2011': '-',
  // From PDFs and web pages.
  ﬀ: 'ff', ﬁ: 'fi', ﬂ: 'fl', ﬃ: 'ffi', ﬄ: 'ffl', '\u200b': '', '\u2060': '', '\ufeff': '',
  ...Object.fromEntries(Object.entries(FORMULAS).map(([char, latex]) => [char, `$${latex}$`])),
}
const TO_ESCAPE = new RegExp(`["${Object.keys(ESCAPED).map((char) => `\\u{${char.codePointAt(0)!.toString(16)}}`).join('')}]`, 'gu')

/** What the user typed or pasted, as LaTeX that prints the same. */
export function escapeText(text: string, before = ''): string {
  return text.replace(TO_ESCAPE, (char, at: number) => {
    if (char !== '"') return ESCAPED[char]
    return /(?:^|[\s([{~–—-])$/.test(at ? text.slice(0, at) : before) ? '“' : '”'
  })
}

/** An address as LaTeX. Without `https://`, a PDF reader would look for a file. */
export function addressLatex(typed: string): string {
  const url = /^[a-z][a-z+.-]*:/i.test(typed) ? typed : /^[^\s/]+@[^\s/]+$/.test(typed) ? `mailto:${typed}` : `https://${typed}`
  return url.replace(/[{}\\^\s"<>|`]/g, encodeURIComponent).replace(/[%#]/g, '\\$&')
}

/** Where a draft looks for its images, besides its own folder. */
export const graphicFolders = (tex: string): string[] =>
  [...(/^[^%\n]*\\graphicspath\s*\{((?:\s*\{[^{}]*\})*)/m.exec(tex)?.[1].matchAll(/\{([^{}]*)\}/g) ?? [])].map(([, folder]) => folder.trim()).slice(0, 10)
