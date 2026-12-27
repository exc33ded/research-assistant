import { expect, it } from 'vitest'
import { paragraphs } from '../src/renderer/src/editor/prose'

const read = (tex: string) => paragraphs(tex).map(({ text }) => text)

it('gives the text as it is printed, without gaps where something was hidden', () => {
  expect(read('Models~\\cite{a} help~\\citep[p. 2]{b}. A \\textbf{bold} word,\nand ``quotes\'\' --- i.e.\\ more.')).toEqual([
    'Models help. A bold word, and “quotes” — i.e. more.'
  ])
  expect(read('\\section{Heading}\n\\citet{a} show that $x^2$ grows.\n\n% a comment\nNext one.')).toEqual(['Smith show that X grows.', 'Next one.'])
})

it('reads the captions of figures and tables, and nothing else in them', () => {
  const tex = 'One.\n\n\\begin{table}[ht]\n\\centering\n\\caption{The scors of \\emph{both} models~\\cite{a}.\\label{tab:a}}\n\\begin{tabular}{l}\nCell \\\\\n\\end{tabular}\n\\end{table}\n\nTwo.'
  expect(read(tex)).toEqual(['One.', 'The scors of both models.', 'Two.'])
  const caption = paragraphs(tex)[1]
  expect(tex.slice(caption.from + caption.at[4], caption.from + caption.at[9])).toBe('scors')
})

it('maps every character back to the draft, also after an edit above', () => {
  const tex = 'First one.\n\nWe use~\\cite{a} teh \\emph{model}.'
  for (const draft of [tex, `New words. ${tex}`]) {
    const { text, at, from } = paragraphs(draft)[1]
    const start = text.indexOf('teh')
    expect(draft.slice(from + at[start], from + at[start + 2] + 1)).toBe('teh')
  }
})

it('knows where printed words are missing, which formatting does not cause', () => {
  const [{ text, gaps }] = paragraphs('The \\emph{first} 5\\% of {it} is in Figure~\\ref{f} and \\LaTeX{} works.')
  expect(gaps.map((gap) => text.slice(0, gap))).toEqual(['The first 5% of it is in Figure ', 'The first 5% of it is in Figure and '])
})
