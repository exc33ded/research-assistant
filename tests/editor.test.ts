import { CompletionContext } from '@codemirror/autocomplete'
import { history, undo } from '@codemirror/commands'
import { EditorState, type Transaction } from '@codemirror/state'
import { type EditorView, EditorView as View, keymap } from '@codemirror/view'
import { describe, expect, it, vi } from 'vitest'
import { citationLabels, libraryPapers, libraryReferences } from '../src/renderer/src/editor/citations'
import { completeCitation } from '../src/renderer/src/editor/completion'
import { findCitations, insertCitation, isProse } from '../src/renderer/src/editor/latex'
import type { Paper } from '../src/shared/types'

const paper = (over: Partial<Paper>): Paper => ({
  id: over.citeKey ?? 'x',
  file: 'x.pdf',
  citeKey: '',
  title: '',
  authors: [],
  year: '',
  bibtex: '',
  status: 'confirmed',
  searchable: true,
  pageCount: 1,
  ...over,
})
const devlin = paper({ citeKey: 'devlin2019bert', title: 'BERT: Deep Bidirectional Transformers', authors: ['Jacob Devlin', 'Ming-Wei Chang'], year: '2019', file: 'bert.pdf' })
const vaswani = paper({ citeKey: 'vaswani2017attention', title: 'Attention Is All You Need', authors: ['Vaswani, Ashish'], year: '2017', status: 'needs-confirmation' })
const scan = paper({ title: '', file: 'scan-devlin.pdf', status: 'unidentified' })
const library = [scan, vaswani, devlin]

/** Splits "a|b" into its text and the position of the bar. */
const at = (marked: string) => ({ text: marked.replace('|', ''), pos: marked.indexOf('|') })
const keys = (text: string) => findCitations(text).map((c) => c.keys.map((k) => k.key))

describe('findCitations', () => {
  it('reports exact positions', () => {
    const text = 'See \\citep[see][p.~5]{one, two}.'
    const [c] = findCitations(text)
    expect(text.slice(c.from, c.to)).toBe('\\citep[see][p.~5]{one, two}')
    expect(c.command).toBe('citep')
    expect(c.keys.map((k) => k.key)).toEqual(['one', 'two'])
    for (const k of c.keys) expect(text.slice(k.from, k.to)).toBe(k.key)
  })

  it.each(['cite', 'citep', 'citet', 'citealp', 'autocite', 'parencite', 'textcite', 'cite*', 'citet*'])(
    'supports \\%s',
    (command) => {
      expect(findCitations(`x \\${command}{k} y`)).toEqual([
        { from: 2, to: 6 + command.length, command, keys: [{ key: 'k', from: 4 + command.length, to: 5 + command.length }] },
      ])
    },
  )

  it.each([
    ['a comment', '% \\cite{a}\n\\cite{b}', [['b']]],
    ['an escaped percent', '50\\% \\cite{a}', [['a']]],
    ['a line break command before a comment', 'x \\\\% \\cite{a}', []],
    ['verbatim', '\\begin{verbatim}\n\\cite{a}\n\\end{verbatim}\\cite{b}', [['b']]],
    ['starred verbatim', '\\begin{verbatim*}\\cite{a}\\end{verbatim}\\end{verbatim*}\\cite{b}', [['b']]],
    ['unclosed verbatim', '\\begin{lstlisting}\\cite{a}', []],
    ['a commented verbatim start', '% \\begin{verbatim}\n\\cite{a}', [['a']]],
    ['inline verbatim', '\\verb|\\cite{a}| \\cite{b}', [['b']]],
    ['a percent in an address', '\\url{http://x.org/a%20b} \\cite{a}', [['a']]],
    ['other commands', '\\citation{b} \\citestyle{c}', []],
    ['an unfinished command', '\\cite{a and \\emph{b}', []],
    ['an escaped backslash', '\\\\cite{a}', []],
    ['keys on several lines', '\\cite{a, % \nb,\n  c}', [['a', 'b', 'c']]],
    ['braces in an optional argument', '\\cite[{[x]}]{a}', [['a']]],
    ['no keys', '\\cite{}', [[]]],
    ['nothing', '', []],
  ])('handles %s', (_name, text, expected) => expect(keys(text)).toEqual(expected))
})

describe('insertCitation', () => {
  it.each([
    ['empty document', '|', '\\cite{k}'],
    ['position 0', '|Hello', '\\cite{k} Hello'],
    ['after a word', 'It works|', 'It works~\\cite{k}'],
    ['after a space', 'It works |', 'It works~\\cite{k}'],
    ['between words', 'It works | well', 'It works~\\cite{k} well'],
    ['before a word', 'It works |well', 'It works~\\cite{k} well'],
    ['before the full stop', 'It works|.', 'It works~\\cite{k}.'],
    ['after the full stop', 'It works.|', 'It works~\\cite{k}.'],
    ['after the full stop with text following', 'It works.| Next.', 'It works~\\cite{k}. Next.'],
    ['after the full stop and a space, at the end', 'It works. |', 'It works~\\cite{k}. '],
    ['start of the next sentence', 'It works. |They show', 'It works. \\cite{k} They show'],
    ['question mark', 'Does it work?|', 'Does it work~\\cite{k}?'],
    ['stray space before the stop', 'It works .|', 'It works~\\cite{k}.'],
    ['escaped percent at the end', 'It grew 5\\%.|', 'It grew 5\\%~\\cite{k}.'],
    ['decimal number', 'It is 3.|5', 'It is 3.~\\cite{k} 5'],
    ['et al.', 'By Devlin et al.|', 'By Devlin et al.~\\cite{k}'],
    ['et al. then a space', 'By Devlin et al. | show', 'By Devlin et al.~\\cite{k} show'],
    ['before the stop of et al.', 'By Devlin et~al|. show', 'By Devlin et~al.~\\cite{k} show'],
    ['e.g.', 'Models, e.g. |', 'Models, e.g.~\\cite{k}'],
    ['existing tie', 'It works~|', 'It works~\\cite{k}'],
    ['opening bracket', 'It works (|)', 'It works (\\cite{k})'],
    ['new line', 'It works.\n|', 'It works.\n\\cite{k}'],
    ['indented line', 'It works\n  |', 'It works\n  \\cite{k}'],
    ['after a command', '\\item |', '\\item \\cite{k}'],
    ['merge after', 'It works~\\cite{a}|.', 'It works~\\cite{a,k}.'],
    ['merge across the full stop', 'It works~\\cite{a}.|', 'It works~\\cite{a,k}.'],
    ['merge leaves no double space', 'It \\cite{a} | works', 'It \\cite{a,k} works'],
    ['merge keeps the space before a word', 'It \\cite{a} |works', 'It \\cite{a,k} works'],
    ['merge before', 'It works |\\cite{a}.', 'It works \\cite{a,k}.'],
    ['merge inside', 'It \\cite{a|, b} works', 'It \\cite{a, b,k} works'],
    ['merge keeps the command', 'It \\citep{a}|', 'It \\citep{a,k}'],
    ['merge into empty', 'It \\cite{}|', 'It \\cite{k}'],
    ['already cited', 'It works~\\cite{a,k}.|', 'It works~\\cite{a,k}.'],
    ['already cited, trailing space', 'It \\cite{k} | works', 'It \\cite{k} works'],
    ['already cited in a neighbour', 'It \\cite{k}\\cite{a}|', 'It \\cite{k}\\cite{a}'],
    ['a page note stays with its own paper', 'It \\cite[p. 5]{a}|.', 'It \\cite[p. 5]{a}~\\cite{k}.'],
    ['a page note between', 'It \\cite{b}\\cite[p. 5]{a} | x', 'It \\cite{b,k}\\cite[p. 5]{a} x'],
    ['a page note before, plain after', 'It \\cite[p. 5]{a} |\\cite{b}', 'It \\cite[p. 5]{a} \\cite{b,k}'],
    ['next sentence citation is not touched', 'It works.| \\cite{a} show', 'It works~\\cite{k}. \\cite{a} show'],
    ['commented citation is not merged', '% \\cite{a}\n|', '% \\cite{a}\n\\cite{k}'],
  ])('%s', (_name, marked, expected) => {
    const { text, pos } = at(marked)
    const change = insertCitation(text, pos, 'k')
    expect(text.slice(0, change.from) + change.insert + text.slice(change.to)).toBe(expected)
  })
})

function stateWith(marked: string, open = vi.fn()) {
  const { text, pos } = at(marked)
  return EditorState.create({
    doc: text,
    selection: { anchor: pos },
    extensions: [libraryPapers.of(library), citationLabels(open), history()],
  })
}

/** Enough of a view to run commands and completions without a DOM. */
function fakeView(state: EditorState) {
  const view = {
    state,
    dispatch(spec: Transaction | Parameters<EditorState['update']>[0]) {
      view.state = ('startState' in spec ? (spec as Transaction) : view.state.update(spec)).state
    },
  }
  return view
}

const complete = (marked: string) => {
  const state = stateWith(marked)
  return completeCitation(new CompletionContext(state, state.selection.main.head, false))
}

function choose(marked: string, title: string): string {
  const view = fakeView(stateWith(marked))
  const result = complete(marked)!
  const option = result.options.find((o) => o.label.startsWith(title))!
  const apply = option.apply as (v: EditorView, c: typeof option, from: number, to: number) => void
  apply(view as unknown as EditorView, option, result.from, view.state.selection.main.head)
  const doc = view.state.doc.toString()
  const { head } = view.state.selection.main
  return `${doc.slice(0, head)}|${doc.slice(head)}`
}

describe('citation picker', () => {
  it.each(['@|', 'text @|', '(@dev|', 'It works. @devlin 2019|', 'x~@bert|', 'text @ming|', '@DEVLIN|', '@transf|'])(
    'opens for %s',
    (marked) => expect(complete(marked)).not.toBeNull(),
  )

  it.each([
    'me@|', 'jacob.devlin@dev|', 'a1@dev|', 'é@dev|', '\\@|', '@ dev|', '@zzz|', '% @dev|', '@dev\n|', 'text|',
    '\\begin{verbatim}\n@dev|', '\\url{@dev|}', '@@dev|',
  ])('stays closed for %s', (marked) => expect(complete(marked)).toBeNull())

  it('offers references without a PDF after the papers, and cites them', () => {
    const reference = { key: 'devlin2014fast', name: 'Devlin 2014', title: 'Fast and Robust Models', authors: ['Jacob Devlin'], year: '2014', url: '' }
    const { text, pos } = at('So. @devlin|')
    const state = EditorState.create({ doc: text, selection: { anchor: pos }, extensions: [libraryPapers.of(library), libraryReferences.of([reference])] })
    const { options, from } = completeCitation(new CompletionContext(state, state.selection.main.head, false))!
    expect(options.map((o) => o.label)).toEqual([devlin.title, reference.title, 'scan-devlin.pdf'])
    expect(options[1].detail).toBe('Devlin 2014 · devlin2014fast · no PDF')
    const view = fakeView(state)
    ;(options[1].apply as (v: EditorView, c: unknown, from: number, to: number) => void)(view as unknown as EditorView, options[1], from, state.selection.main.head)
    expect(view.state.doc.toString()).toBe('So~\\cite{devlin2014fast}. ')
  })

  it('puts the author match first and explains papers that cannot be cited', () => {
    const options = complete('@devlin|')!.options
    expect(options.map((o) => o.label)).toEqual([devlin.title, 'scan-devlin.pdf'])
    expect(options[1].detail).toContain('Cannot be cited')
    expect(choose('x @devlin|', 'scan')).toBe('x @devlin|')
  })

  it.each([
    ['It works @dev|', 'It works~\\cite{devlin2019bert}|'],
    ['It works. @dev|', 'It works~\\cite{devlin2019bert}. |'],
    ['It works.@dev|', 'It works~\\cite{devlin2019bert}.|'],
    ['It works @dev| well', 'It works~\\cite{devlin2019bert}| well'],
    ['It works~\\cite{a} @dev|.', 'It works~\\cite{a,devlin2019bert}|.'],
    ['\\cite{devlin2019bert}. @dev|', '\\cite{devlin2019bert}. |'],
  ])('%s becomes %s', (marked, expected) => expect(choose(marked, 'BERT')).toBe(expected))

  it.each([
    ['\\cite{|', '\\cite{devlin2019bert|'],
    ['\\citep[p. 5]{dev|}', '\\citep[p. 5]{devlin2019bert|}'],
    ['\\cite{a,|}', '\\cite{a,devlin2019bert|}'],
    ['\\cite{a,\n  ber|, c}', '\\cite{a,\n  devlin2019bert|, c}'],
    ['\\cite{dev|xx}', '\\cite{devlin2019bert|}'],
  ])('completes keys: %s', (marked, expected) => expect(choose(marked, 'BERT')).toBe(expected))

  it('does not offer a key the command already has', () => {
    expect(complete('\\cite{devlin2019bert, |}')!.options.map((o) => o.label)).not.toContain(devlin.title)
  })
})

function labels(state: EditorState): string[] {
  const found: string[] = []
  for (const set of state.facet(View.decorations)) {
    if (typeof set === 'function') continue
    set.between(0, state.doc.length, (from, to) => void found.push(state.sliceDoc(from, to)))
  }
  return found
}

function press(view: ReturnType<typeof fakeView>, key: string): boolean {
  const bindings = view.state.facet(keymap).flat().filter((b) => b.key === key)
  return bindings.some((b) => b.run!(view as unknown as EditorView))
}

describe('citation labels', () => {
  const doc = 'One~\\cite{devlin2019bert} two \\cite{nope,\nx} three.'

  it('covers whole citations, and shows the LaTeX where the cursor touches', () => {
    expect(labels(stateWith(`|${doc}`))).toEqual(['~\\cite{devlin2019bert}', '\\cite{nope,\nx}'])
    expect(labels(stateWith(doc.replace(' two', '| two')))).toEqual(['\\cite{nope,\nx}'])
    expect(labels(stateWith(doc.replace('~', '|~')))).toEqual(['\\cite{nope,\nx}'])
  })

  it.each([
    ['Backspace', 'One~\\cite{a}| two', 'One two'],
    ['Delete', 'One|~\\cite{a} two', 'One two'],
  ])('%s removes the whole citation and undo restores it', (key, marked, expected) => {
    const view = fakeView(stateWith(marked))
    expect(press(view, key)).toBe(true)
    expect(view.state.doc.toString()).toBe(expected)
    undo(view)
    expect(view.state.doc.toString()).toBe(at(marked).text)
  })

  it('leaves Backspace alone elsewhere', () => {
    expect(press(fakeView(stateWith('One \\cite{a|}')), 'Backspace')).toBe(false)
    expect(press(fakeView(stateWith('One| \\cite{a}')), 'Backspace')).toBe(false)
  })

  it.each([
    ['\\cite{devlin2019bert,vaswani2017att|ention}', vaswani],
    ['\\cite{nope,devlin2019bert}|', devlin],
  ])('Mod-Enter opens the paper for %s', (marked, expected) => {
    const open = vi.fn()
    expect(press(fakeView(stateWith(marked, open)), 'Mod-Enter')).toBe(true)
    expect(open).toHaveBeenCalledExactlyOnceWith(expected, undefined)
  })

  it('leaves Mod-Enter alone away from citations', () => {
    expect(press(fakeView(stateWith('One| two \\cite{a}')), 'Mod-Enter')).toBe(false)
  })
})

it('keeps a document with citations exactly as written', () => {
  const text = '\\documentclass{article}\n\t% note \\cite{x}\n\nA~\\citep[see][p.~5]{devlin2019bert, nope}.  B\u00a0\\cite{a,\n b}\n\n'
  const state = stateWith(`|${text}`)
  expect(state.doc.toString()).toBe(text)
  expect(state.update({ selection: { anchor: 60 } }).state.doc.toString()).toBe(text)
})

it('stays fast on a 30,000 word document', () => {
  const sentence = 'Encoders read the whole sentence at once and give 5\\% better results~\\cite{devlin2019bert,vaswani2017attention}. '
  const text = Array.from({ length: 2600 }, (_, i) => sentence + (i % 6 === 5 ? '\n\n' : '')).join('')
  expect(text.split(/\s+/).length).toBeGreaterThan(30000)
  let state = stateWith(`|${text}`)
  const times: number[] = []
  for (let i = 0; i < 50; i++) {
    const start = performance.now()
    state = state.update({ changes: { from: 0, insert: 'a' } }).state
    times.push(performance.now() - start)
  }
  const median = times.sort((a, b) => a - b)[25]
  console.log(`${text.length} characters, ${findCitations(text).length} citations: median ${median.toFixed(2)} ms per keystroke`)
  expect(median).toBeLessThan(50)
  expect(isProse(text, text.length)).toBe(true)
})

it('finds partial citations, but never merges a new citation into them', () => {
  const text = String.raw`\citeauthor{a} \citealt{b} \citeyearpar{c} \footcite{d} \Citet{e} \nocite{f}`
  expect(findCitations(text).flatMap((c) => c.keys.map((k) => k.key))).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
  const start = String.raw`As \citeauthor{a}`
  const { from, to, insert } = insertCitation(start, start.length, 'b')
  expect(start.slice(0, from) + insert + start.slice(to)).toBe(String.raw`As \citeauthor{a}~\cite{b}`)
})
