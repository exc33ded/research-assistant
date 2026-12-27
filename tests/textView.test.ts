import { history, undo } from '@codemirror/commands'
import { EditorSelection, EditorState, type StateCommand, Transaction } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { layoutOf } from '../src/renderer/src/editor/layout'
import { escapeText } from '../src/shared/latexText'
import { newLabel, readFigure, readTable, changeTable, changeFigure, targetsOf, type Cell, type Table } from '../src/renderer/src/editor/floats'
import {
  clearStyles, linkAt, moveItem, putCode, putFigure, putFootnote, putFormula, putLink, putPart, putReference, putTable, resumeList, setHeading, setPlace,
  textView, toggleList, toggleStyle
} from '../src/renderer/src/editor/textView'

/** `|` is the cursor. A second one is the other end of the selection. */
function draft(marked: string, isPlain = false) {
  const anchor = isPlain ? 0 : marked.indexOf('|')
  const doc = isPlain ? marked : marked.replaceAll('|', '')
  const second = isPlain ? -1 : marked.indexOf('|', anchor + 1)
  let state = EditorState.create({
    doc,
    selection: { anchor, head: second < 0 ? anchor : second - 1 },
    extensions: [textView({ onFormula() {}, onShowLatex() {}, onCard() {}, onLink() {}, onImage() {}, findImage: () => null }), history()]
  })
  const dispatch = (tr: Transaction) => void (state = tr.state)
  const self = {
    get state() {
      return state
    },
    dispatch,
    run(command: StateCommand) {
      command({ state, dispatch })
      return self
    },
    press(key: string) {
      const shift = key.startsWith('Shift-')
      const name = key.replace('Shift-', '')
      for (const binding of state.facet(keymap).flat()) {
        if (binding.key !== name) continue
        const command = (shift ? binding.shift : binding.run) as unknown as StateCommand | undefined
        if (command?.({ state, dispatch })) return self
      }
      // What the editor does by itself.
      if (/Backspace|Delete/.test(name)) dispatch(state.update(state.replaceSelection(''), { userEvent: 'delete.selection' }))
      return self
    },
    type(text: string, userEvent = 'input.type') {
      for (const part of userEvent === 'input.type' ? text : [text]) dispatch(state.update(state.replaceSelection(part), { userEvent }))
      return self
    },
    copy() {
      const { from, to } = state.selection.main
      return state.facet(EditorView.clipboardOutputFilter).reduce((text, filter) => filter(text, state), state.sliceDoc(from, to))
    },
    select(anchor: number, head = anchor) {
      dispatch(state.update({ selection: EditorSelection.single(anchor, head), userEvent: 'select' }))
      return self
    },
    get marked() {
      const { from, to, empty } = state.selection.main
      const text = state.doc.toString()
      return text.slice(0, from) + '|' + (empty ? '' : text.slice(from, to) + '|') + text.slice(to)
    }
  }
  return self
}

describe('kinds of lists', () => {
  const list = (begin: string, ...lines: string[]) => [`\\begin{${begin.replace(/\}?$/, begin.includes('}') ? '' : '}')}`, ...lines, `\\end{${begin.replace(/\}.*/, '')}}`].join('\n')
  const letters = '(\\alph*)'
  const preamble = (more = '') => `\\documentclass{article}\n${more}\\begin{document}\n`
  it.each([
    ['letters', toggleList('enumerate', letters), 'a|', list('enumerate}[label=(\\alph*)]', '\\item a|')],
    ['what LaTeX does by itself', toggleList('enumerate', '\\arabic*.'), 'a|', list('enumerate', '\\item a|')],
    ['another label', toggleList('enumerate', '\\roman*.'), list('enumerate}[(a), nosep]', '\\item a|'), list('enumerate}[label=\\roman*., nosep]', '\\item a|')],
    ['the default label', toggleList('enumerate', '\\arabic*.'), list('enumerate}[label=(\\alph*), start=3]', '\\item a|'), list('enumerate}[start=3]', '\\item a|')],
    ['the same label is off', toggleList('enumerate', letters), list('enumerate}[label=(\\alph*)]', '\\item a|'), 'a|\n'],
    ['any label is off', toggleList('enumerate'), list('enumerate}[label=(\\alph*)]', '\\item a|'), 'a|\n'],
    ['bullets', toggleList('itemize'), list('enumerate}[label=(\\alph*), start=3]', '\\item a|'), list('itemize', '\\item a|')],
    ['on', resumeList, list('enumerate}[start=3]', '\\item a|'), list('enumerate}[resume]', '\\item a|')],
    ['from the start', resumeList, list('enumerate}[resume]', '\\item a|'), list('enumerate', '\\item a|')],
    ['terms', toggleList('description'), 'a\n\n|', `a\n\n${list('description', '\\item[|] ')}`],
    ['paragraphs with terms', toggleList('description'), '|\\textbf{a} b\n\nc|', list('description', '\\item[] |\\textbf{a} b', '\\item[] c|')],
    ['terms from bullets', toggleList('description'), list('itemize', '\\item a|', '\\item[x] b', '\\item  \\textbf{c}  d'), list('description', '\\item[] a|', '\\item[x] b', '\\item[c] d')],
    ['bullets from terms', toggleList('itemize'), list('description', '\\item[a] b|', '\\item[] c'), list('itemize', '\\item \\textbf{a} b|', '\\item c')],
    ['no terms', toggleList('description'), list('description', '\\item[a] b|'), '\\textbf{a} b|\n']
  ])('makes %s', (_, command, before, after) => {
    expect(draft(before).run(command).marked).toBe(after)
  })
  it('loads the package that the labels need', () => {
    expect(draft(`${preamble()}a|`).run(toggleList('enumerate', letters)).marked).toBe(`${preamble('\\usepackage{enumitem}\n')}${list('enumerate}[label=(\\alph*)]', '\\item a|')}`)
    expect(draft(`${preamble('\\usepackage{enumerate}\n')}|`).run(toggleList('enumerate', letters)).marked).toContain('{enumerate}\n\\usepackage[shortlabels]{enumitem}\n')
    expect(draft(`${preamble()}|`).run(toggleList('enumerate', letters)).type('x').marked).toContain('\\item x|')
    expect(draft(`${preamble()}a|`).run(toggleList('enumerate')).marked).not.toContain('enumitem')
  })
  it.each([
    ['from a term to its meaning', '\\item[a|]  b', 'Enter', '\\item[a]  |b'],
    ['to the next term', '\\item[a] b|', 'Enter', '\\item[a] b\n\\item[|] '],
    ['with the rest of the text', '\\item[a] b|c', 'Enter', '\\item[a] b\n\\item[|] c'],
    ['back into the term', '\\item[a] |b', 'Backspace', '\\item[a|] b'],
    ['out of the term', '\\item[a|] b', 'Delete', '\\item[a] |b'],
    ['to the item before', '\\item[a] b\n\\item[|] ', 'Backspace', '\\item[a] b|'],
    ['with its term', '\\item[a] b\n\\item[|c] d', 'Backspace', '\\item[a] b|\\textbf{c} d']
  ])('goes %s', (_, before, key, after) => {
    expect(draft(list('description', before)).press(key).marked).toBe(list('description', after))
  })
  it('ends a list of terms with an empty one', () => {
    expect(draft(`${list('description', '\\item[a] b', '\\item[|] ')}\n\nc`).press('Enter').marked).toBe(`${list('description', '\\item[a] b')}\n\n|\n\nc`)
    expect(draft(list('description', '\\item[a] b', '\\item[|] ', '\\item[c] d')).press('Enter').marked).toBe(
      `${list('description', '\\item[a] b')}\n\n|\n\n${list('description', '\\item[c] d')}`
    )
    expect(draft(list('description', '\\item[|a] b')).press('Backspace').marked).toBe('|\\textbf{a} b\n')
    expect(draft(list('description', '\\item[|a] b')).press('Shift-Tab').marked).toBe('|\\textbf{a} b')
  })
  it('keeps the brackets of a term whole', () => {
    expect(draft(list('description', '\\item[|] a')).type('x[1]').marked).toBe(list('description', '\\item[x[1{]}|] a'))
    expect(draft(list('description', '\\item[ab] x|y', '\\item[d|e] f')).press('Backspace').marked).toBe(list('description', '\\item[ab] x|\n\n\\item[e] f'))
    expect(draft(list('description', '\\item[a|b] x|y')).press('Backspace').marked).toBe(list('description', '\\item[a|] y'))
    const formula = draft(list('description', '\\item[a|] b'))
    formula.dispatch(putFormula(formula.state, '[0,1]', false))
    expect(formula.marked).toContain('\\item[a{$[0,1]$}|] b')
  })
  it.each([
    ['- ', list('itemize', '\\item |')],
    ['1. ', list('enumerate', '\\item |')],
    ['1) ', list('enumerate}[label=\\arabic*)]', '\\item |')],
    ['(a) ', list('enumerate}[label=(\\alph*)]', '\\item |')],
    ['2. ', '2. |'],
    ['x - ', 'x - |']
  ])('starts a list with "%s"', (typed, after) => {
    const d = draft('a\n\n|\n\nb').type(typed.slice(0, -1)).press('Space')
    if (after.startsWith('\\')) {
      expect(d.marked).toBe(`a\n\n${after}\n\nb`)
      d.run(undo)
      expect(d.marked).toBe(`a\n\n${typed}|\n\nb`)
    } else expect(d.marked).toBe(`a\n\n${after.replace(' |', '|')}\n\nb`)
  })
  it('puts a paragraph in the list that is started before it', () => {
    expect(draft('|abc').type('-').press('Space').marked).toBe(list('itemize', '\\item |abc'))
    expect(draft(list('itemize', '\\item -|')).press('Space').marked).toBe(list('itemize', '\\item -|'))
    expect(draft('\\section{-|}').press('Space').marked).toBe('\\section{-|}')
  })
  it('keeps a bracket at the start of an item as text', () => {
    expect(draft('|[1] a\n\n[2] b|').run(toggleList('itemize')).marked).toBe(list('itemize', '\\item |{[}1] a', '\\item {[}2] b|'))
    expect(draft(list('itemize', '\\item a|[b]')).press('Backspace').marked).toBe(list('itemize', '\\item |{[}b]'))
    expect(draft(list('itemize', '\\item a|[b]')).press('Enter').marked).toBe(list('itemize', '\\item a', '\\item |{[}b]'))
    expect(draft(list('itemize', '\\item[x] a|')).press('Backspace').marked).toBe(list('itemize', '\\item[x] |'))
  })
  it('keeps the label when a list is split', () => {
    const begin = 'enumerate}[label=(\\alph*), start=3]'
    expect(draft(list(begin, '\\item a', '\\item |', '\\item b')).press('Enter').marked).toBe(
      `${list(begin, '\\item a')}\n\n|\n\n${list('enumerate}[label=(\\alph*)]', '\\item b')}`
    )
    expect(draft(list(begin, '\\item |a', '\\item b')).press('Backspace').marked).toBe(`|a\n\n${list(begin, '\\item b')}`)
  })
})

describe('typing', () => {
  it.each([
    ['100% of A&B_1 #2 $5', '100\\% of A\\&B\\_1 \\#2 \\$5'],
    ['{a} \\ ^ ~', '\\{a\\} \\textbackslash{} \\textasciicircum{} \\textasciitilde{}'],
    ['p < 0.05', 'p $<$ 0.05'],
    ['He said "yes" ("no")', 'He said “yes” (“no”)'],
    ['naïve – “ok”', 'naïve – “ok”']
  ])('turns %s into LaTeX', (text, latex) => {
    expect(draft('|').type(text).marked).toBe(`${latex}|`)
    expect(escapeText(text)).toBe(latex)
  })

  it('keeps text apart from a command before it', () => {
    expect(draft('a \\ldots|').type('b').marked).toBe('a \\ldots{}b|')
    expect(draft('\\begin{itemize}\n\\item |\n\\end{itemize}').type('[1]').marked).toBe('\\begin{itemize}\n\\item {[}1]|\n\\end{itemize}')
  })

  it('goes on in the same style at its end, and outside before its start', () => {
    expect(draft('a \\textbf{b}| c').select(11).type('x').marked).toBe('a \\textbf{bx|} c')
    expect(draft('a \\textbf{|b} c').select(10).type('x').marked).toBe('a x|\\textbf{b} c')
  })

  it('replaces a selection without tearing a command apart', () => {
    expect(draft('a |b \\textbf{c| d} e').type('x').marked).toBe('a x|\\textbf{ d} e')
    expect(draft('\\section{On|e}\n\ntw|o').type('x').marked).toBe('\\section{Onx|}\n\no')
    expect(draft('a|b\n\n\\section{O|ne}').type('x').marked).toBe('ax|\n\n\\section{ne}')
  })

  it('can go on after a formula or table at the end', () => {
    const end = '\\begin{table}x\\end{table}\n\n'
    expect(draft(`${end}|\\bibliography{r}`).type('a').marked).toBe(`${end}a|\n\n\\bibliography{r}`)
  })

  it('trusts the cursor when the browser reports a place beside it that looks the same', () => {
    const d = draft('a \\textbf{|} c')
    d.dispatch(d.state.update({ changes: { from: 2, insert: 'b' }, userEvent: 'input.type' }))
    expect(d.marked).toBe('a \\textbf{b|} c')
  })

  it('takes only what was typed when the browser reports the hidden part below too', () => {
    const hidden = '}\n\\begin{tabular}{l}a\\end{tabular}\\end{table}'
    const d = draft(`\\begin{table}\\caption{|${hidden}\n\nb`)
    const from = d.state.selection.main.head
    d.dispatch(d.state.update({ changes: { from, to: from + hidden.length + 1, insert: `W${hidden}` }, userEvent: 'input.type' }))
    expect(d.marked).toBe(`\\begin{table}\\caption{W|${hidden}\n\nb`)
  })
  it('leaves the changes of the app alone', () => {
    const { state } = draft('a|')
    expect(state.update({ changes: { from: 1, insert: '~\\cite{x}' } }).newDoc.toString()).toBe('a~\\cite{x}')
  })

  it('can be undone in one step', () => {
    const d = draft('a |b \\textbf{c| d} e').type('%', 'input.paste')
    undo(d)
    expect(d.state.doc.toString()).toBe('a b \\textbf{c d} e')
  })
})

describe('the cursor', () => {
  it('needs one key for each thing that is shown', () => {
    const d = draft('|a \\textbf{b}~\\cite{k}.\n\n\\section{C} \\label{c}\n\\begin{itemize}\n  \\item d\n\\end{itemize}')
    // a, space, b, the citation, the full stop, the line end, C, the line end, d
    for (const passed of ['a', 'a ', 'a b', 'k}', 'k}.', '\\section{', '{C', '\\item ', 'd']) {
      d.press('ArrowRight')
      const before = d.marked.split('|')[0].replace('\\textbf{', '')
      expect(before.endsWith(passed), `${before} ends with ${passed}`).toBe(true)
    }
    expect(d.press('ArrowRight').marked).toContain('\\item d|')
    for (let i = 0; i < 9; i++) d.press('ArrowLeft')
    expect(d.marked).toMatch(/^\|a/)
  })

  it('moves by words over hidden commands', () => {
    const d = draft('|one \\textbf{two} three')
    expect(d.press('Mod-ArrowRight').press('Mod-ArrowRight').marked).toBe('one \\textbf{two|} three')
    expect(d.press('Mod-ArrowRight').marked).toBe('one \\textbf{two} three|')
  })
})

describe('Backspace and Delete', () => {
  it.each([
    ['a letter', 'ab|', 'a|'],
    ['a symbol', '5\\%|', '5|'],
    ['the last letter of a style', 'a \\textbf{b|} c', 'a | c'],
    ['the letter before a style', 'a\\textbf{|b}', '\\textbf{|b}'],
    ['a heading', 'x\n\n\\section{|A}\ntext', 'x\n\n|A\n\ntext'],
    ['a paragraph break', 'a\n\n|b', 'a|b'],
    ['an empty paragraph', 'a\n\n|\n\nb', 'a|\n\nb'],
    ['a line end within a paragraph', 'a\n|b', 'a|b'],
    ['a line break', 'a\\\\\n|b', 'a|b'],
    ['a list with one item', 'x\n\\begin{itemize}\n\\item |a\n\\end{itemize}\ny', 'x\n\n|a\n\n\ny'],
    ['the first item', '\\begin{itemize}\n\\item |a\n\\item b\n\\end{itemize}', '|a\n\n\\begin{itemize}\n\\item b\n\\end{itemize}'],
    ['a later item', '\\begin{itemize}\n\\item a\n\\item |b\n\\end{itemize}', '\\begin{itemize}\n\\item a|b\n\\end{itemize}'],
    ['nothing after a heading', '\\section{A}\n\n|b', '\\section{A|}\n\nb'],
    ['nothing after a list', '\\begin{itemize}\n\\item a\n\\end{itemize}\n\n|b', '\\begin{itemize}\n\\item a|\n\\end{itemize}\n\nb']
  ])('Backspace removes %s', (_name, before, after) => {
    expect(draft(before).press('Backspace').marked).toBe(after)
  })

  it.each([
    ['a letter', '|ab', '|b'],
    ['a letter in a style', 'a |\\textbf{bc}', 'a |\\textbf{c}'],
    ['a paragraph break', 'a|\n\nb', 'a|b'],
    ['an empty paragraph', 'a\n\n|\n\nb', 'a\n\n|b'],
    ['nothing before a heading', 'a|\n\n\\section{B}', 'a\n\n\\section{|B}']
  ])('Delete removes %s', (_name, before, after) => {
    expect(draft(before).press('Delete').marked).toBe(after)
  })

  it('keeps what a draft needs when everything is selected', () => {
    const rich = readFileSync(join(__dirname, 'samples/rich.tex'), 'utf8')
    const d = draft(rich, true)
    d.select(0, rich.length).press('Backspace')
    expect(d.state.doc.toString()).toMatch(/^% A paper[^]*\\title\{\}\n\\author\{\}[^]*\\begin\{document\}\n\\maketitle\s+\\bibliographystyle\{plainnat\}\n\\bibliography\{references\}\n\\end\{document\}\n$/)
    d.select(d.state.doc.length).type('Old text.').press('Mod-a').type('New text.')
    expect(d.state.doc.toString()).toContain('\\maketitle\n\nNew text.\n\n\\bibliographystyle')
  })
})

it('writes in the text, and not after the authors, when everything was deleted', () => {
  const paper = (body: string) => `\\title{T}\n\\author{A}\n\\begin{document}\n\\maketitle\n\n${body}\n\n\\end{document}\n`
  for (const body of ['|One|', '|One|\n\nTwo', '\\section{A}\n\n|One|']) {
    const d = draft(paper(body)).press('Delete').type('New')
    expect(d.marked).toContain('\\author{A}\n')
    expect(d.marked.indexOf('New|')).toBeGreaterThan(d.marked.indexOf('\\maketitle'))
  }
  const all = draft(`|${paper('One.')}|`).press('Delete')
  expect(all.type('New').marked).toMatch(/\\title\{New\|\}|\\maketitle\s+New\|\s+\\end/)
})

describe('Enter', () => {
  it.each([
    ['in a paragraph', 'a|b', 'a\n\n|b'],
    ['at the end of a paragraph', 'a|\n\nb', 'a\n\n|\n\nb'],
    ['before a heading', 'a|\n\\section{B}', 'a\n\n|\n\n\\section{B}'],
    ['within a style', '\\textbf{a|b}', '\\textbf{a}\n\n\\textbf{|b}'],
    ['at the end of a style', '\\textbf{a|}', '\\textbf{a}\n\n|'],
    ['at the end of a heading', '\\section{A|}\\label{a}\nb', '\\section{A}\\label{a}\n\n|\n\nb'],
    ['within a heading', '\\section{A|B}\n\nc', '\\section{A}\n\n|B\n\nc'],
    ['in a list', '\\begin{itemize}\n\\item a|\n\\end{itemize}', '\\begin{itemize}\n\\item a\n\\item |\n\\end{itemize}'],
    ['in an empty last item', '\\begin{itemize}\n\\item a\n\\item |\n\\end{itemize}\nb', '\\begin{itemize}\n\\item a\n\\end{itemize}\n\n|\n\nb'],
    ['in an item with only an unused style', 'a\n\n\\begin{itemize}\n\\item \\textbf{|}\n\\end{itemize}\n\nb', 'a\n\n|\n\nb'],
    ['in the only item', 'a\n\n\\begin{itemize}\n\\item |\n\\end{itemize}\n\nb', 'a\n\n|\n\nb'],
    ['in an empty first item', 'a\n\n\\begin{itemize}\n\\item |\n\\item b\n\\end{itemize}', 'a\n\n|\n\n\\begin{itemize}\n\\item b\n\\end{itemize}'],
    ['in an empty item between others', '\\begin{itemize}\n\\item a\n\\item |\n\\item b\n\\end{itemize}', '\\begin{itemize}\n\\item a\n\\end{itemize}\n\n|\n\n\\begin{itemize}\n\\item b\n\\end{itemize}']
  ])('%s', (_name, before, after) => {
    expect(draft(before).press('Enter').marked).toBe(after)
  })

  it('starts a new line in the same paragraph with Shift', () => {
    expect(draft('a|b').press('Shift-Enter').marked).toBe('a\\\\\n|b')
    expect(draft('a|\nb').press('Shift-Enter').marked).toBe('a\\\\\n|b')
    // These have one line.
    for (const alone of ['a\n\n% \\emph{b|c}\n\nd', '\\begin{description}\n\\item[a|b] c\n\\end{description}']) expect(draft(alone).press('Shift-Enter').marked).toBe(alone)
  })

  it('goes from the title to the authors and then to the text', () => {
    const d = draft('\\title{A|}\n\\author{B}\n\\begin{document}\n\\maketitle\n\nText\n\\end{document}').press('Enter')
    expect(d.marked).toContain('\\author{|B}')
    expect(d.press('Enter').marked).toContain('\\maketitle\n\n|Text')
  })
})

describe('the format buttons', () => {
  const bold = toggleStyle('textbf')
  it.each([
    ['a selection', 'a |b| c', 'a \\textbf{|b|} c'],
    ['bold text again', 'a \\textbf{|b|} c', 'a |b| c'],
    ['a part of bold text', '\\textbf{a |b| c}', '\\textbf{a }|b|\\textbf{ c}'],
    ['half of an italic text', 'a |b \\emph{c| d}', 'a \\textbf{|b }\\emph{\\textbf{c|} d}'],
    ['two paragraphs', '|a\n\nb|', '\\textbf{|a}\n\n\\textbf{b|}'],
    ['text around bold text', '|a \\textbf{b} c|', '\\textbf{|a }\\textbf{b}\\textbf{ c|}'],
    ['a heading and text', '|\\section{A}\n\nb|', '|\\section{\\textbf{A}}\n\n\\textbf{b|}'],
    ['what is typed next', 'a |', 'a \\textbf{|}'],
    ['nothing more', 'a \\textbf{b|}', 'a \\textbf{b}|'],
    ['text that is also italic', '\\textbf{\\emph{|a|}}', '\\emph{|a|}'],
    ['a part of text that is also italic', '\\textbf{a \\emph{b |c| d}}', '\\textbf{a \\emph{b }}\\emph{|c|}\\textbf{\\emph{ d}}'],
    ['a selection that ends in a hidden command', 'a |b \\cite{k|ey}', 'a \\textbf{|b }\\cite{k|ey}']
  ])('bold: %s', (_name, before, after) => {
    expect(draft(before).run(bold).marked).toBe(after)
  })

  it('writes in bold until it is turned off', () => {
    expect(draft('|').type('a ').run(bold).type('b').run(bold).type(' c').marked).toBe('a \\textbf{b} c|')
  })

  it.each([
    ['section', 'a\n\nb|c\n\nd', 'a\n\n\\section{b|c}\n\nd'],
    ['section', 'a\n\n|\n\nb', 'a\n\n\\section{|}\n\nb'],
    ['section', 'a \\textbf{b|}', '\\section{a \\textbf{b|}}'],
    ['subsection', '\\section{a|}\nb', '\\subsection{a|}\nb'],
    ['', 'x\n\\section{a|}\nb', 'x\n\na|\n\nb'],
    ['section', '\\begin{itemize}\n\\item a|\n\\end{itemize}', '\\begin{itemize}\n\\item a|\n\\end{itemize}']
  ])('heading %s: %s', (name, before, after) => {
    expect(draft(before).run(setHeading(name)).marked).toBe(after)
  })

  it.each([
    ['a paragraph', 'a\n\nb|\n\nc', 'a\n\n\\begin{itemize}\n\\item b|\n\\end{itemize}\n\nc'],
    ['an empty paragraph', 'a\n\n|', 'a\n\n\\begin{itemize}\n\\item |\n\\end{itemize}'],
    ['paragraphs', '|a\n\nb|', '\\begin{itemize}\n\\item |a\n\\item b|\n\\end{itemize}'],
    ['a numbered list', '\\begin{enumerate}\n\\item a|\n\\end{enumerate}', '\\begin{itemize}\n\\item a|\n\\end{itemize}'],
    ['a list again', '\\begin{itemize}\n\\item a\n\\item b|\n\\end{itemize}\nc', 'a\n\nb|\n\n\nc']
  ])('list: %s', (_name, before, after) => {
    expect(draft(before).run(toggleList('itemize')).marked).toBe(after)
  })

  it('puts in a formula, changes it and removes it', () => {
    const put = (marked: string, ...args: [string, boolean]) => {
      const d = draft(marked)
      d.dispatch(putFormula(d.state, ...args))
      return d.marked
    }
    expect(put('a |b', 'x^2', false)).toBe('a $x^2$|b')
    expect(put('a|\n\nb', 'x', true)).toBe('a\n\\begin{equation}\nx\n\\end{equation}\n\n|\n\nb')
    expect(put('a|\n\n\\bibliography{r}', 'x', true)).toBe('a\n\\begin{equation}\nx\n\\end{equation}\n\n|\\bibliography{r}')
    expect(put('a| b', 'x', true)).toBe('a\n\\begin{equation}\nx\n\\end{equation}\n|b')
    const d = draft('|\\begin{equation}\\label{e}\nx\n\\end{equation}')
    const target = { from: 0, to: d.state.doc.length, latex: 'x', display: true }
    expect(putFormula(d.state, 'y', true, target).newDoc.toString()).toBe('\\begin{equation}\\label{e}\ny\n\\end{equation}')
    // A package is loaded when the formula needs one, but never twice, or next to one that has the same symbols.
    const before = (preamble: string, latex: string) => {
      const tex = `${preamble}\\begin{document}\nSo x|\n\\end{document}`
      const { newDoc, newSelection } = putFormula(draft(tex).state, latex, false)
      const [start, rest] = newDoc.toString().split('\\begin{document}')
      expect(rest).toBe(`\nSo x$${latex}$\n\\end{document}`)
      expect(newDoc.sliceString(newSelection.main.head - 1, newSelection.main.head)).toBe('$')
      return start.slice(preamble.length)
    }
    expect(before('', '\\frac12\\hat{x}')).toBe('')
    expect(before('\\usepackage{a}\n', '\\mathbb{R}\\text{ if }x')).toBe('\\usepackage{amsmath}\n\\usepackage{amssymb}\n')
    expect(before('', '\\begin{pmatrix}a & b\\end{pmatrix}')).toBe('\\usepackage{amsmath}\n')
    expect(before('\\usepackage{mathtools,amssymb}\n', '\\mathbb{R}\\text{ if }x')).toBe('')
    expect(before('\\documentclass{acmart}\n', '\\mathbb{R}')).toBe('')
    expect(putFormula(d.state, '', true, target).newDoc.toString()).toBe('')
  })
})

const cell = (text: string, bold = false) => ({ text, bold, latex: false })
const grid: Table = { columns: ['l', 'r'], rules: ['\\hline', '\\hline', '\\hline'], rows: [[cell('Model'), cell('F1 %')], [cell('LoRA', true), cell('0.9')]] }
const figure = '\\begin{figure}[ht]\n\\centering\n\\includegraphics[width=0.8\\linewidth]{figures/a.png}\n\\caption{|}\n\\label{fig:a}\n\\end{figure}'

describe('placing paragraphs', () => {
  it.each([
    ['a paragraph', 'center', 'a\n\nb|\n\nc', 'a\n\n\\begin{center}\nb|\n\\end{center}\n\nc'],
    ['two paragraphs', 'flushright', '|a\n\nb|', '\\begin{flushright}\n|a\n\nb|\n\\end{flushright}'],
    ['an empty line', 'center', 'a\n\n|\n\nb', 'a\n\n\\begin{center}\n|\n\\end{center}\n\nb'],
    ['another way', 'flushleft', '\\begin{center}\na|\n\\end{center}', '\\begin{flushleft}\na|\n\\end{flushleft}'],
    ['as usual again', '', 'x\n\n\\begin{center}\na|\n\\end{center}\n\ny', 'x\n\na|\n\n\ny'],
    ['only the last one', '', '\\begin{center}\na\n\nb|\n\\end{center}\n\nc', '\\begin{center}\na\n\\end{center}\n\nb|\n\n\nc'],
    ['only the middle one', 'quote', '\\begin{center}\na\n\nb|\n\nc\n\\end{center}', '\\begin{center}\na\n\\end{center}\n\n\\begin{quote}\nb|\n\\end{quote}\n\n\\begin{center}\nc\n\\end{center}'],
    ['a heading not', 'center', '\\section{A|}', '\\section{A|}']
  ])('%s: %s', (_name, place, before, after) => {
    expect(draft(before).run(setPlace(place)).marked).toBe(after)
  })
})

describe('levels of a list', () => {
  const list = (...lines: string[]) => ['\\begin{itemize}', ...lines, '\\end{itemize}'].join('\n')
  it.each([
    ['deeper', 1, list('\\item a', '\\item b|', '\\item c'), list('\\item a', '\\begin{itemize}', '\\item b|', '\\end{itemize}', '\\item c')],
    ['the first stays', 1, list('\\item a|', '\\item b'), list('\\item a|', '\\item b')],
    ['into the list above', 1, list('\\item a', list('\\item b'), '\\item c|'), list('\\item a', list('\\item b', '\\item c|'))],
    ['up again', -1, list('\\item a', list('\\item b|'), '\\item c'), list('\\item a', '\\item b|', '\\item c')],
    ['up with others', -1, list('\\item a', list('\\item b', '\\item c|', '\\item d')), list('\\item a', list('\\item b'), '\\item c|', list('\\item d'))],
    ['out of the list', -1, list('\\item a', '\\item b|'), '\\begin{itemize}\n\\item a\n\\end{itemize}\n\nb|'],
    ['the only one out', -1, list('\\item a|'), 'a|']
  ])('%s', (_name, by, before, after) => {
    expect(draft(before).run(moveItem(by as 1 | -1)).marked).toBe(after)
  })
})

describe('putting things in', () => {
  const paper = (body: string, preamble = '') => `\\title{T}\n${preamble}\\begin{document}\n\\maketitle\n\n${body}\n\n\\bibliography{r}\n\\end{document}\n`
  const run = (before: string, make: (state: EditorState) => Transaction) => {
    const d = draft(before)
    d.dispatch(make(d.state))
    return d
  }

  it('an image, with the cursor in its caption', () => {
    const d = run(paper('One.| Two.\n\nThree.'), (state) => putFigure(state, { file: 'figures/a.png', width: 0.8 }))
    expect(d.marked).toBe(paper(`One. Two.\n\n${figure}\n\nThree.`, '\\usepackage{graphicx}\n'))
    d.type('Our 5% & more').press('Enter').type('Next')
    expect(d.marked).toBe(paper(`One. Two.\n\n${figure.replace('|', 'Our 5\\% \\& more')}\n\nNext|\n\nThree.`, '\\usepackage{graphicx}\n'))
  })
  it('loads each package once, and in the right order', () => {
    const links = (preamble: string) => run(paper('a|', preamble), (state) => putLink(state, { address: 'x.org', text: 'x' })).marked.split('\\begin{document}')[0]
    expect(links('\\usepackage[a,\n b]{url, hyperref}\n')).not.toContain('{hyperref}')
    expect(links('% \\usepackage{hyperref}\n\\usepackage{cleveref}\n')).toBe('\\title{T}\n% \\usepackage{hyperref}\n\\usepackage{hyperref}\n\\usepackage{cleveref}\n')
  })
  it.each([
    ['after the title', '\\title{T|}\n\\begin{document}\n\\maketitle\n\nA\n\\end{document}', '\\maketitle\n\n% |\n\nA'],
    ['after a list', '\\begin{itemize}\n\\item a|\n\\item b\n\\end{itemize}\n\nc', '\\end{itemize}\n\n% |\n\nc'],
    ['on an empty line', '\\section{A}\n\n|\n\nb', '\\section{A}\n\n% |\n\nb']
  ])('%s', (_name, before, after) => {
    expect(draft(before).run(putPart('comment')).marked).toContain(after)
  })
  it('a table, and text goes on below it', () => {
    const d = run('a|', (state) => putTable(state, grid))
    expect(d.marked).toBe(
      'a\n\n\\begin{table}[ht]\n\\centering\n\\caption{|}\n\\label{tab:1}\n\\smallskip\n\\begin{tabular}{lr}\n\\hline\nModel & F1 \\% \\\\\n\\hline\n\\textbf{LoRA} & 0.9 \\\\\n\\hline\n\\end{tabular}\n\\end{table}\n\n'
    )
    expect(d.type('A table').press('Enter').type('b').marked).toMatch(/caption\{A table\}[^]*\\end\{table\}\n\nb\|/)
  })
  it('an abstract, a page break and code', () => {
    const d = draft(paper('One.|')).run(putPart('abstract')).type('Short.')
    expect(d.marked).toBe(paper('\\begin{abstract}\nShort.|\n\\end{abstract}\n\nOne.'))
    expect(d.run(putPart('abstract')).state.doc.toString().split('begin{abstract}')).toHaveLength(2)
    expect(draft(paper('One.|')).run(putPart('newpage')).type('Two.').marked).toBe(paper('One.\n\n\\newpage\n\nTwo.|'))
    expect(run('a|', (state) => putCode(state, 'if a % 2:\n  b')).type('c').marked).toBe('a\n\n\\begin{verbatim}\nif a % 2:\n  b\n\\end{verbatim}\n\nc|')
  })
  it('a footnote, and Enter leaves it', () => {
    expect(draft('a|').run(putFootnote).type('b').press('Enter').type(' c').marked).toBe('a\\footnote{b} c|')
    expect(draft('\\section{A|}').run(putFootnote).marked).toBe('\\section{A|}')
  })
  it('a reference, with a label where there is none', () => {
    const before = '\\section{Our Method}\n\n\\begin{equation}\nx\n\\end{equation}\n\n\\begin{figure}\\caption{An image}\\end{figure}\n\nSee |.'
    const [section, equation, image] = targetsOf(draft(before).state.doc.toString())
    expect([section, equation, image].map(({ kind, number, title }) => [kind, number, title])).toEqual([['Section', '1', 'Our Method'], ['Equation', '1', 'x'], ['Figure', '1', 'An image']])
    expect(run(before, (state) => putReference(state, section)).marked).toBe(before.replace('Method}', 'Method}\\label{sec:our-method}').replace('|', 'Section~\\ref{sec:our-method}|'))
    expect(run(before, (state) => putReference(state, equation)).marked).toBe(before.replace('{equation}\n', '{equation}\\label{eq:1}\n').replace('|', 'Equation~(\\ref{eq:1})|'))
    expect(run(before, (state) => putReference(state, image)).marked).toBe(before.replace('image}', 'image}\\label{fig:an-image}').replace('|', 'Figure~\\ref{fig:an-image}|'))
  })
  it.each([
    ['new', 'a |', { address: 'example.org/a_b?c=5%20d#e', text: '' }, 'a \\href{https://example.org/a_b?c=5\\%20d\\#e}{example.org/a\\_b?c=5\\%20d\\#e}|'],
    ['around the selection', 'a |b \\textbf{c}| d', { address: 'mailto:x@y.z', text: 'b c' }, 'a \\href{mailto:x@y.z}{b \\textbf{c}}| d'],
    ['another address', '\\href{http://a.b}{x \\emph{y|}}', { address: 'me@c.d', text: 'x y' }, '\\href{mailto:me@c.d}{x \\emph{y|}}'],
    ['removed', '\\href{http://a.b}{x| y}', { address: '', text: 'x y' }, 'x| y'],
    ['an attempt to close the command', '|', { address: 'a.b/}\\input{x}', text: 'x' }, '\\href{https://a.b/\\%7D\\%5Cinput\\%7Bx\\%7D}{x}|']
  ])('a link: %s', (_name, before, link, after) => {
    expect(run(before, (state) => putLink(state, link)).marked).toBe(after)
  })
  it('knows the link at the cursor', () => {
    expect(linkAt(draft('\\href{http://a.b/5\\%20c\\#d}{x \\emph{y|}}').state)).toEqual({ address: 'http://a.b/5%20c#d', text: 'x y', isNew: false })
  })
  it('takes all styles off', () => {
    expect(draft('|a \\textbf{b \\emph{c}} \\underline{d}| e').run(clearStyles).marked).toBe('|a b c d| e')
    expect(draft('\\textbf{a |b| c}').run(clearStyles).press('x').marked).toBe('\\textbf{a }|b|\\textbf{ c}')
  })
})

describe('figures and tables', () => {
  it('changes the image and keeps the rest', () => {
    const source = '\\begin{figure*}\n\\includegraphics[trim=1 2 3 4, clip, width=.5\\textwidth]{a}\\caption{$x$ \\cite{b}}\\end{figure*}'
    expect(readFigure(source)).toEqual({ file: 'a', width: 0.5 })
    expect(changeFigure(source, { file: 'b$&.png', width: 1 })).toBe(source.replace('trim=1 2 3 4, clip, width=.5\\textwidth', 'width=\\linewidth,trim=1 2 3 4, clip').replace('{a}', () => '{b$&.png}'))
    expect(readFigure('\\includegraphics{a}\\includegraphics{b}')).toBeNull()
  })
  it.each([
    ['a plain one', '\\begin{tabular}{lr}\n\\hline\na & b \\\\\n\\hline\n1 & 2 \\\\\n\\hline\n\\end{tabular}'],
    ['one with formulas and other rules', '\\begin{tabular}{@{}l|c@{}}\n\\toprule\nA \\cite{k} & \\textbf{b \\& c} \\\\\n\\midrule\n$x \\& y$ & [1] \\\\\n{[}2] & {a & b} \\\\\n\\bottomrule\n\\end{tabular}'],
    ['one with extra space', '\\begin{tabular}[t]{ll}\na & b \\\\\n[2pt] \\hline\nc &  \\\\\n\\end{tabular}']
  ])('reads a table and writes the same: %s', (_name, source) => {
    expect(changeTable(source, readTable(source)!)).toBe(source)
  })
  it('keeps the text of a cell as text', () => {
    const table = { ...grid, rows: [[cell('[a] & \\b'), cell('5%')], [cell('x_1 < y -- z'), { text: '$x$ & }', bold: false, latex: true }]] }
    const written = changeTable('\\begin{tabular}{}\\end{tabular}', table)
    expect(written).toContain('{[}a] \\& \\textbackslash{}b & 5\\% \\\\\n\\hline\nx\\_1 $<$ y – z & \\$x\\$ \\& \\} \\\\')
    expect(readTable(written)!.rows[0][0].text).toBe('[a] & \\b')
  })
  it('wraps columns that are too wide for the page', () => {
    const wide = changeTable('\\begin{tabular}{}\\end{tabular}', { ...grid, rows: [[cell('word '.repeat(30)), cell('1')], [cell('a'), cell('b')]] })
    expect(wide).toMatch(/\{>\{\\raggedright\\arraybackslash\}p\{0\.\d+\\linewidth\}r\}/)
    expect(readTable(wide)!.rows[1]).toEqual([cell('a'), cell('b')])
  })
  it('shrinks a table that cannot be wrapped, once', () => {
    const numbers = (count: number) => ({ columns: Array<string>(count).fill('r'), rules: grid.rules, rows: [0, 1].map(() => Array<Cell>(count).fill(cell('27.31'))) })
    const small = changeTable('\\begin{tabular}{}\\end{tabular}', numbers(5))
    expect(small).not.toContain('adjustbox')
    const large = changeTable(small, numbers(14))
    expect(large).toMatch(/^\\begin\{adjustbox\}\{max width=\\linewidth[^]*\\end\{adjustbox\}$/)
    expect(changeTable(large, numbers(15)).match(/begin\{adjustbox/g)).toHaveLength(1)
    const d = draft('\\documentclass{article}\n\\begin{document}\na|\n\\end{document}')
    d.dispatch(putTable(d.state, numbers(14)))
    expect(d.marked).toContain('\\usepackage{adjustbox}\n\\begin{document}')
    expect(d.marked).toContain('\\caption{|}')
  })
  it.each([['\\multicolumn{2}{l}{a} \\\\'], ['a & b & c \\\\'], ['a & b % c\n\\\\'], ['\\cline{1-2} a & b \\\\']])('leaves %s to LaTeX', (body) => {
    expect(readTable(`\\begin{tabular}{ll}${body}\\end{tabular}`)).toBeNull()
  })
  it('gives each label once', () => {
    expect(newLabel('\\label{tab:1}\\label{fig:my-model}', 'tab')).toBe('tab:2')
    expect(newLabel('\\label{tab:1}\\label{fig:my-model}', 'fig', 'My Model!')).toBe('fig:my-model-2')
  })
  it('has a caption that is written like other text', () => {
    const d = draft(figure).type('a_b ').run(toggleStyle('textbf')).type('c')
    expect(d.marked).toContain('\\caption{a\\_b \\textbf{c|}}')
    // Neither end of the figure can be deleted from inside.
    for (let i = 0; i < 12; i++) d.press('Backspace')
    expect(d.marked).toBe(figure)
    expect(d.press('Delete').type('x').marked).toBe(figure.replace('|', 'x|'))
  })
})

describe('copy and paste', () => {
  it('gives other programs the text, and the app its LaTeX', () => {
    const d = draft('a |\\textbf{b} 5\\%~\\cite{k}| c')
    const text = d.copy()
    expect(text).toBe('b 5% [k]')
    expect(d.select(0).type(text, 'input.paste').marked).toBe('\\textbf{b} 5\\%~\\cite{k}|a \\textbf{b} 5\\%~\\cite{k} c')
    expect(draft('|').type('b 5% [x]', 'input.paste').marked).toBe('b 5\\% [x]|')
  })

  it('does not paste half a command', () => {
    const d = draft('\\textbf{a |b} c|')
    expect(d.select(0).type(d.copy(), 'input.paste').state.doc.toString()).not.toMatch(/^[^{]*\}/)
  })

  it('makes each pasted line a paragraph, unless empty lines do that', () => {
    expect(draft('|').type('a\nb\n', 'input.paste').marked).toBe('a\n\nb|')
    expect(draft('|').type('a\nb\n\nc', 'input.paste').marked).toBe('a\nb\n\nc|')
    expect(draft('\\section{|}').type('a\nb', 'input.paste').marked).toBe('\\section{a b|}')
    expect(draft('% \\textbf{|}\n').type('a\n\nb', 'input.paste').marked).toBe('% \\textbf{a b|}\n')
  })
})

/** What is wrong with the LaTeX, if anything. */
function problem(tex: string): string {
  const open: string[] = []
  const plain = tex.replace(/\\url\{[^{}]*\}|\\verb\|[^|]*\||\\begin\{(verbatim|tikzpicture)\}[^]*?\\end\{\1\}/g, '').replace(/(?<!\\)((?:\\\\)*)%.*/g, '$1')
  let mathOpen = false
  for (const [token, end, name] of plain.matchAll(/\\(begin|end)\{([^{}]*)\}|\\[^]|[{}$]|\n[ \t]*\n/g)) {
    if (token === '$') mathOpen = !mathOpen
    else if (token === '{') open.push('{')
    else if (token === '}') {
      if (open.pop() !== '{') return 'a } too many'
    } else if (end === 'begin') open.push(name)
    else if (end === 'end') {
      if (open.pop() !== name) return `\\end{${name}} does not match`
    } else if (/^\n/.test(token) && mathOpen) return 'a paragraph within a formula'
  }
  if (open.length || mathOpen) return `${open.join(', ') || 'a formula'} is not closed`
  if (/\\begin\{(?:itemize|enumerate|description)\}(?!(?:\[[^\]]*\])?\s*\\item\b)/.test(plain.replace(/\[label=\(\\alph\*\)/g, '['))) return 'a list that does not start with an item'
  for (const { index } of plain.matchAll(/\\item\s*\[/g)) {
    if (!/^\\item\s*\[(?:[^\\{}\]\n]|\n(?!\s*\n)|\\(?!item\b|end\b)[^]|\{(?:[^{}\\]|\\[^]|\{(?:[^{}\\]|\\[^]|\{(?:[^{}\\]|\\[^])*\})*\})*\})*\]/.test(plain.slice(index))) return 'a term is not closed'
  }
  if (/\\(?:textbf|emph|textit|section|subsection)\{(?:[^{}\\]|\\[^])*\n[ \t]*\n/.test(plain)) return 'a paragraph break within a style or heading'
  return ''
}

/** The part of the draft that an edit changed. */
function changed(before: string, after: string): string {
  let start = 0
  while (start < before.length && before[start] === after[start]) start++
  let end = 0
  while (end < Math.min(before.length, after.length) - start && before.at(-1 - end) === after.at(-1 - end)) end++
  const cut = (text: string) => text.slice(Math.max(0, start - 150), text.length - Math.max(0, end - 150))
  return `${cut(before)}\n---- became ----\n${cut(after)}\n----`
}

it('keeps the LaTeX valid whatever the user does', () => {
  const rich = readFileSync(join(__dirname, 'samples/rich.tex'), 'utf8')
  const small = '\\title{T}\n\\author{}\n\\begin{document}\n\\maketitle\n\n\\section{A}\n\n\n\n\\bibliography{r}\n\\end{document}\n'
  expect(problem(rich)).toBe('')
  const texts = ['-', '1.', 'word', ' ', '. ', '100%', 'a_b & c', '{', '}', '\\', '$', '[', '"', 'one\ntwo', 'a\n\nb', '\\end{document}', '\\textbf{x', '<']
  const keys = ['Space', 'Tab', 'Shift-Tab', 'Backspace', 'Backspace', 'Delete', 'Enter', 'Enter', 'Shift-Enter', 'Mod-Backspace', 'Mod-Delete', 'ArrowLeft', 'ArrowRight', 'Shift-ArrowRight', 'Mod-b', 'Mod-i']
  const make = (put: (state: EditorState) => Transaction): StateCommand => ({ state, dispatch }) => (dispatch(put(state)), true)
  const commands = [
    setHeading('section'), setHeading('subsection'), setHeading(''), toggleList('itemize'), toggleList('enumerate'), toggleList('description'), toggleList('description'),
    toggleList('enumerate', '(\\alph*)'), resumeList, clearStyles, putFootnote,
    toggleStyle('underline'), toggleStyle('textsuperscript'), moveItem(1), moveItem(-1), moveItem(1), moveItem(-1),
    ...['center', 'flushright', 'quote', '', ''].map(setPlace), ...(['abstract', 'tableofcontents', 'newpage', 'comment'] as const).map(putPart),
    make((state) => putFigure(state, { file: 'figures/a.png', width: 0.5 })), make((state) => putTable(state, grid)), make((state) => putCode(state, 'a {\n%')),
    make((state) => putLink(state, { address: 'a.b/5%', text: '' })), make((state) => putLink(state, { ...linkAt(state), address: 'c.d' })),
    make((state) => putFormula(state, 'x', true)),
    make((state) => {
      const targets = targetsOf(state.doc.toString())
      return targets.length ? putReference(state, targets[targets.length >> 1]) : state.update({})
    })
  ]
  let seed = 1
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  const pick = <T,>(all: T[]) => all[random(all.length)]

  const failures: string[] = []
  const [first, last] = (process.env.ROUNDS ?? '0-100').split('-').map(Number)
  for (let round = first; round < last && failures.length < 6; round++) {
    seed = round + 1
    const start = round % 3 ? small : rich
    const d = draft(start, true)
    const log: string[] = []
    let copied = ''
    for (let i = 0; i < 40; i++) {
      const before = d.marked
      const size = d.state.doc.length
      const kind = random(14)
      const act = (name: string, run: () => void) => (log.push(name), run())
      if (kind < 2) act('click', () => d.select(random(size + 1)))
      else if (kind < 4) {
        const from = random(size + 1)
        act('select', () => d.select(from, Math.min(size, from + random(200))))
      } else if (kind < 6) act('type', () => d.type(pick(texts.filter((text) => !text.includes('\n')))))
      else if (kind < 7) act('paste', () => d.type(pick(texts), 'input.paste'))
      else if (kind < 8) act('copy or paste', () => (d.state.selection.main.empty ? copied && d.type(copied, 'input.paste') : (copied = d.copy())))
      else if (kind < 11) {
        const key = pick(keys)
        act(key, () => d.press(key))
      } else act('format', () => d.run(pick(commands)))

      const tex = d.state.doc.toString()
      const isWhole = tex.startsWith(start.slice(0, start.indexOf('\\title{') + 7)) && tex.endsWith(start.slice(start.lastIndexOf('\\bibliography{')))
      const isRaw = layoutOf(tex).pieces.some(({ text }) => /^\\(?:textbf|emph|underline|section|begin|end|item|caption|footnote|href|ref|label)\b/.test(text ?? ''))
      const wrong = problem(tex) || (!isWhole && 'the preamble or the end is damaged') || (isRaw && 'a part of the structure is shown as LaTeX')
      if (!wrong) continue
      failures.push(`${wrong} in round ${round}, after ${log.slice(-3).join(', ')}:\n${changed(before, d.marked)}`)
      break
    }
  }
  expect(failures.join('\n\n')).toBe('')
}, 100_000)
