import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { layoutOf } from '../src/renderer/src/editor/layout'
import { readSettings, withLabel, withResume } from '../src/shared/lists'

/** The draft as it is shown, with what the Text view adds in brackets. */
function shown(tex: string): string {
  const { pieces, breaks, blocks, labels, placeholders } = layoutOf(tex)
  const parts = [
    ...labels.map((l) => ({ from: l.at, to: l.at, text: `{${l.text}} `, order: 0 })),
    ...placeholders.map((p) => ({ from: p.at, to: p.at, text: `<${p.text}>`, order: 1 })),
    ...blocks.map((b) => ({ from: b.to, to: b.to, text: `{{${b.kind} ${b.title}}}`.replace(' }', '}'), order: 1 })),
    ...pieces.map((p) => ({
      from: p.from,
      to: p.to,
      text: p.citation
        ? `[${/\{([^{}]*)\}$/.exec(tex.slice(p.from, p.to))![1]}]`
        : p.formula
          ? `<${p.formula.latex}>`
          : (p.text ?? '') + (p.rest && p.text ? ' ' : ''),
      order: 2
    })),
    ...breaks.map((b) => ({ from: b.at, to: b.at + 1, text: '\n', order: 2 }))
  ].sort((a, b) => a.from - b.from || a.order - b.order)
  let done = 0
  let result = ''
  for (const { from, to, text } of parts) {
    expect(from, `Two pieces overlap at ${tex.slice(from, to)}`).toBeGreaterThanOrEqual(done)
    result += tex.slice(done, from) + text
    done = to
  }
  return (result + tex.slice(done)).replaceAll('\u00a0', ' ')
}

describe('layoutOf', () => {
  it('shows a new draft as a title, authors, a heading and an empty line', () => {
    const tex = String.raw`\documentclass{article}

\title{Cats \& dogs}
\author{}
\date{\today}

\begin{document}
\maketitle

\section{Introduction}



\bibliographystyle{plain}
\bibliography{references}
\end{document}
`
    expect(shown(tex)).toBe('Cats & dogs\n<Authors>\n1 Introduction\n{{references References}}')
  })

  it('shows a paper without its commands', () => {
    const rich = readFileSync(join(__dirname, 'samples/rich.tex'), 'utf8')
    const lines = shown(rich).split('\n')
    expect(lines.slice(0, 5)).toEqual([
      'Attention Models for Translation:↵ A Short Review & Test',
      'Ada Example[Note: Supported by nobody.] and Bo Sample',
      '{Abstract} We review the Transformer[vaswani2017attention] and measure it with \\bleu{} at 100% coverage.',
      '1 Introduction',
      'Neural translation changed quickly. The Transformer uses only attention[vaswani2017attention], while earlier work used recurrent networks [hochreiter1997long,sutskever2013training]. Not printed: a private remark'
    ])
    const from = lines.indexOf('Our contributions are:')
    expect(lines.slice(from, from + 6)).toEqual([
      'Our contributions are:',
      '• a review of attention;',
      '• a test, with',
      '1. data, and',
      '2. scores (see Section 2).',
      '• code at https://example.org/a_b%20c and our page.'
    ])
    expect(lines).toContain('Table 1 and Figure 1 show the results. Figure 2 is absent, and ?? is undefined.')
    expect(lines).toContain('Equation 3 is the second row. This one uses an unknown command: <x \\mysterysymbol y>.')
    expect(lines).toContain('{Theorem} Every even number is a number, \\somethingunknown with text inside.')
  })

  it.each([
    ['wrapped lines', 'one\ntwo\n  three', 'one two three'],
    ['paragraphs', 'one\n\n\ntwo', 'one\ntwo'],
    ['an empty paragraph', 'one\n\n\n\ntwo', 'one\n\ntwo'],
    ['a heading and its text', '\\section{A}\\label{a}\ntext', '1 A\ntext'],
    ['a label below a heading', '\\section{A}\n\\label{a}\ntext', '1 A\ntext'],
    ['a line that is not printed', 'one\n% two\nthree', 'one\nNot printed:  two\nthree'],
    ['a line end that is not printed', 'one%\n  two', 'onetwo'],
    ['cards with a line between', 'a\n\\begin{table}x\\end{table}\n\\begin{figure}y\\end{figure}\nb', 'a{{card Table}}\n{{card Figure}}\nb'],
    ['captions as text', 'a\n\\begin{table}\\caption{b $x$\\label{t}}y\\end{table}\nc\\ref{t}', 'a\nTable 1:  b <x>\nc1'],
    ['one symbol as text', '$\\leq$ $\\alpha$ ≤', '≤ α ≤'],
    ['a page break', 'a\n\n\\newpage\n\nb', 'a\nPage break\nb'],
    ['a line after the last card', 'a\n\\begin{table}x\\end{table}\n\n\\bibliography{r}\n', 'a{{card Table}}\n{{references References}}\n'],
    ['a formula within a paragraph', 'so\n\\[ x \\]\nwhere', 'so{{formula}}\nwhere'],
    ['commands without an end', '\\textbf{a', '\\textbf{a'],
    ['ends without a start', 'a} b \\end{quote}', 'a} b \\end{quote}'],
    ['mixed-up ends', '\\begin{quote}\\textbf{a\\end{quote}}', '\\textbf{a}'],
    ['a group', '{\\bf a}', '\\bf a'],
    ['a command with two arguments', '\\pair{a}{b} c', '\\pair{a}{b} c'],
    ['comparisons', 'p $<$ 0.05', 'p < 0.05']
  ])('shows %s', (_name, tex, expected) => {
    expect(shown(tex)).toBe(expected)
  })
})

describe('lists', () => {
  const list = (begin: string, ...items: string[]) => `\\begin{${begin.replace(/\}?$/, begin.includes('}') ? '' : '}')}${items.map((item) => `\n\\item${item}`).join('')}\n\\end{${begin.replace(/\}.*/, '')}}`
  it.each([
    ['levels', list('enumerate', ` a\n${list('enumerate', ` b\n${list('enumerate', ` c\n${list('enumerate', ' d')}`)}`)}`), '1. a\n(a) b\ni. c\nA. d'],
    ['another label', list('enumerate}[label=(\\roman*), start=3]', ' a', '[x] b', ' c'), '(iii) a\nx b\n(iv) c'],
    ['a short label', list('enumerate}[(A)]', ' a', ' b'), '(A) a\n(B) b'],
    ['the older way', list('enumerate}[label=\\Alph{enumi})]', ' a'), 'A) a'],
    ['going on', `${list('enumerate', ' a', ' b')}\n\n${list('enumerate}[resume]', ' c')}\n\n${list('enumerate', ' d')}`, '1. a\n2. b\n3. c\n1. d'],
    ['dashes', list('itemize}[label=--]', ' a'), '– a'],
    ['terms', list('description', '[a\\cite{k}] b', '[{]}] c', ' d', '[] e'), 'a[k] b\n] c\nd\n<Term> e']
  ])('shows %s', (_, tex, text) => expect(shown(tex)).toBe(text))
  it('refers to items', () => {
    const tex = `\\section{A}${list('enumerate', ' a', `\\label{a} b${list('enumerate', '\\label{b} c')}`)}\\label{s}\\ref{a} \\ref{b} \\ref{s}`
    expect(shown(tex)).toMatch(/2 2a 1$/)
  })
  it('reads and changes the settings', () => {
    expect(readSettings('label={(\\alph*), }, start = 4')).toEqual({ label: '(\\alph*), ', start: 4, isResumed: false })
    expect(readSettings('{Claim} 1:')).toEqual({ label: 'Claim \\arabic*:', isResumed: false })
    expect(readSettings('nosep, resume')).toEqual({ label: undefined, isResumed: true })
    expect(withLabel('(a), nosep', '\\roman*.')).toBe('label=\\roman*., nosep')
    expect(withResume('start=3, nosep', true)).toBe('nosep, resume')
  })
})
