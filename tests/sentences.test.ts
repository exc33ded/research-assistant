import { describe, expect, it } from 'vitest'
import { insertCitation } from '../src/renderer/src/editor/latex'
import { numbered, splitSentences } from '../src/renderer/src/editor/sentences'

const texts = (tex: string) => splitSentences(tex).map((s) => s.text)
const key = (tex: string) => {
  const found = splitSentences(tex)
  expect(found).toHaveLength(1)
  return found[0].key
}

const SENTENCE = 'BERT improves results on 11 tasks by 3.5 points.'

describe('fingerprints', () => {
  it.each([
    ['no full stop change', 'BERT improves results on 11 tasks by 3.5 points!'],
    ['spacing', 'BERT  improves results\n on 11 tasks by 3.5 points .'],
    ['capitals', 'Bert improves Results on 11 tasks by 3.5 points.'],
    ['a comma', 'BERT improves results, on 11 tasks, by 3.5 points.'],
    ['a citation', 'BERT~\\cite{devlin} improves results on 11 tasks by 3.5 points~\\citep[p. 5]{a, b}.'],
    ['a citation after the full stop', 'BERT improves results on 11 tasks by 3.5 points. \\cite{a}'],
    ['a comment', 'BERT improves results % check. This\non 11 tasks by 3.5 points.'],
    ['formatting', '\\textbf{BERT} improves \\emph{results} on 11 tasks by 3.5 points.']
  ])('stay the same after changing %s', (_name, changed) => expect(key(changed)).toBe(key(SENTENCE)))

  it.each([
    ['a word', 'BERT improves results on 11 datasets by 3.5 points.'],
    ['one letter', 'BERT improved results on 11 tasks by 3.5 points.'],
    ['a number', 'BERT improves results on 12 tasks by 3.5 points.'],
    ['a decimal point', 'BERT improves results on 11 tasks by 35 points.'],
    ['a formula', 'BERT improves results on 11 tasks by $3.5$ points.']
  ])('differ after changing %s', (_name, changed) => expect(key(changed)).not.toBe(key(SENTENCE)))

  it('stay the same when a paragraph moves', () => {
    const keys = (tex: string) => splitSentences(tex).map((s) => s.key).sort()
    const [a, b] = ['One short sentence stands here. Another one follows it.', 'The second paragraph says more.']
    expect(keys(`${a}\n\n${b}`)).toEqual(keys(`${b}\n\n${a}`))
  })
})

describe('splitSentences', () => {
  it('ignores everything that is not prose', () => {
    const tex = String.raw`\documentclass{article}
\title{This title is not a sentence. Really it is not.}
\begin{document}
\maketitle
\section{A heading that is long. It has a stop.}
\label{sec:a}
First we describe the whole setup.
\begin{table}\caption{The caption is skipped here. Yes it is.}\end{table}
% A comment is not a sentence. It is skipped.
\begin{itemize}
\item The first item is a sentence.
\item The second item is unfinished
\end{itemize}
A footnote\footnote{This is inside the note. It is skipped.} does not split it.
\bibliography{references}
\end{document}
Nothing after the end is ever read.`
    expect(texts(tex)).toEqual([
      'First we describe the whole setup.',
      'The first item is a sentence.',
      'A footnote does not split it.'
    ])
  })

  it.each([
    ['abbreviations', 'Devlin et al. show this in Fig. 3 of the paper. It holds, e.g. for English text.', 2],
    ['decimal numbers', 'The score rises from 3.5 to 4.1 points.', 1],
    ['formulas with stops', 'We set $x = 1. Y$ for all of the runs.', 1],
    ['a displayed formula', 'The loss is given by\n\\[ L = 1. \\]\nwhere the sum is over all words.', 1],
    ['question marks and quotes', 'Does the model work well? He said “it works very well.” Then we stopped the run.', 3],
    ['escaped signs', 'It costs 50\\% of the budget \\& more time. That is \\$5 for every run.', 2],
    ['nested braces', '\\textbf{We \\emph{always} use the same seed.} Every run is repeated five times.', 2],
    ['a sentence that is still being written', 'This one is quite finished. This one is not', 1],
    ['very short sentences', 'It works. It really does work well.', 1],
    ['an unclosed brace', '\\footnote{never closed and then some more text. And more of the text here.', 2]
  ])('handles %s', (_name, tex, count) => expect(texts(tex)).toHaveLength(count))

  it.each([
    ['a comment', 'It improves accuracy by five points.% TODO', 'It improves accuracy by five points~\\cite{k}.% TODO'],
    ['a footnote', 'It improves accuracy by five points.\\footnote{A note.}', 'It improves accuracy by five points~\\cite{k}.\\footnote{A note.}'],
    ['a label', 'It improves accuracy by five points.\\label{x}', 'It improves accuracy by five points~\\cite{k}.\\label{x}'],
    ['a brace', '\\textbf{It improves accuracy a lot.} More', '\\textbf{It improves accuracy a lot~\\cite{k}.} More'],
    ['quotation marks', "They say ``it helps a lot.'' More", "They say ``it helps a lot~\\cite{k}.'' More"]
  ])('puts a citation before the full stop, not after %s', (_name, tex, expected) => {
    const { from, to, insert } = insertCitation(tex, splitSentences(tex)[0].stop, 'k')
    expect(tex.slice(0, from) + insert + tex.slice(to)).toBe(expected)
  })

  it('keeps a citation that is read as a word with its own sentence', () => {
    const [first, second] = splitSentences('Masking words helps models learn. \\citet{devlin} showed this for encoders.')
    expect(first).toMatchObject({ text: 'Masking words helps models learn.', citations: [] })
    expect(second.text).toBe('[cited work] showed this for encoders.')
    expect(second.citations.map((c) => c.key)).toEqual(['devlin'])
  })

  it('never includes comments, even inside formulas or after a stray dollar sign', () => {
    const tex = 'We sum the loss $x over all data.\n% private\nThe cost is $ five here.\n\nIt is \\begin{equation}a % private\n\\end{equation} in the end.'
    expect(JSON.stringify(splitSentences(tex))).not.toContain('private')
    const aligned = 'We then get \\begin{align}a \\\\% private\nb = 5\\% c\\end{align} in the end.'
    expect(texts(aligned)).toEqual(['We then get \\begin{align}a \\\\ b = 5\\% c\\end{align} in the end.'])
    expect(texts('The price is $5 for all runs.\n\nWe paid another $6 for the rest.')).toHaveLength(2)
  })

  it('gives positions in the original text', () => {
    const tex = '\\section{Intro}\n\nWe use \\textbf{BERT}~\\cite{a} for this task. Then we train it again~\\cite{b,c}.\r\n'
    const [first, second] = splitSentences(tex)
    expect(tex.slice(first.from, first.to)).toBe('We use \\textbf{BERT}~\\cite{a} for this task.')
    expect(tex.slice(second.from, second.to)).toBe('Then we train it again~\\cite{b,c}.')
    expect(second.citations.map((c) => [c.key, tex.slice(c.from, c.to)])).toEqual([['b', '\\cite{b,c}'], ['c', '\\cite{b,c}']])
    expect(first.paragraph).toBe('We use BERT for this task. Then we train it again.')
  })

  it('gives the same result for a text it has partly seen before', () => {
    const paragraphs = ['We use $x$ here for this. It works~\\cite{a}.', 'See i.e.\\ this one here. \\citet{b} said so before.', '% hidden\nThe last one is here.']
    const fresh = paragraphs.map((_, i) => [...paragraphs.slice(i), 'A new paragraph is here.', ...paragraphs].join('\n\n'))
    for (const tex of fresh) {
      const seen = splitSentences(tex)
      splitSentences('Something else that is not in the draft.')
      expect(seen).toEqual(splitSentences(tex))
      for (const s of seen) expect(tex.slice(s.from, s.to)).toMatch(/^\S.*[.}]$/s)
    }
    expect(texts('See i.e.\\ this one here.')).toEqual(['See i.e. this one here.'])
  })

  it('numbers sentences under their headings, without anything the author has commented out', () => {
    const tex = [
      '\\begin{document}\n\\begin{abstract}\nThis is the short version.\n\\end{abstract}',
      '% \\section{Private}\n\\begin{comment}\n\\section{Private}\n\\end{comment}\n\\section[Short]{The \\emph{first} one}% private',
      'We use a known model~\\cite{a}. It works well % private\nfor us.\n\nThis is another paragraph.'
    ].join('\n\n')
    expect(numbered(tex, splitSentences(tex))).toBe(
      '# Abstract\n[1] This is the short version.\n\n# The \\emph{first} one\n[2] We use a known model. [cited]\n[3] It works well for us.\n\n[4] This is another paragraph.'
    )
  })

  it('is fast enough for a long paper', () => {
    const tex = 'Some words about $x$ and \\emph{more} words~\\cite{a} that make a sentence. '.repeat(3000)
    const start = performance.now()
    expect(splitSentences(tex)).toHaveLength(3000)
    expect(performance.now() - start).toBeLessThan(1000)
  })
})
