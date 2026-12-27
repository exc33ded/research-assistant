import { history, isolateHistory, redo, undo } from '@codemirror/commands'
import { EditorState, Transaction, type TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reviewMarks } from '../src/renderer/src/editor/review'
import { Reviewer, type ReviewerState } from '../src/renderer/src/editor/reviewer'
import type { Finding, Paper, Reference, Review, Work } from '../src/shared/types'

const paper: Paper = {
  id: 'aaaaaaaaaaaa', file: 'a.pdf', citeKey: 'key', title: 'A Paper', authors: ['A B'], year: '2020', bibtex: '',
  status: 'confirmed', searchable: true, pageCount: 1
}
const finding = (changes: Partial<Finding> = {}): Finding => ({
  unclear: '', needsCitation: true, reason: '', mentions: '', continues: false, again: true, support: 'strong',
  source: { paperId: paper.id, page: 1, quote: 'A quote from the paper' }, ...changes
})
const NO_SOURCE = finding({ support: 'none', source: undefined })

const checkSentences = vi.fn(async (_dir: string, _paragraph: string, sentences: { text: string }[], _automatic: boolean) =>
  sentences.map(() => finding())
)
const analyzeDraft = vi.fn(async (_draft: string, _count: number) => ({
  understood: 'It works.',
  points: [{ sentence: 2, kind: 'claim' as const, advice: 'Where is this shown?' }]
}))
const WORK: Work = {
  title: 'GloVe: Global Vectors', authors: ['Jeffrey Pennington'], year: '2014', abstract: 'Word vectors.', doi: '10.1/a', arxivId: '',
  url: 'https://doi.org/10.1/a', source: 'OpenAlex'
}
const findWork = vi.fn(async (_title: string): Promise<Work | null> => WORK)
const GLOVE: Reference = { key: 'pennington2014glove', name: 'Pennington 2014', title: WORK.title, authors: WORK.authors, year: '2014', url: WORK.url }
const addWork = vi.fn(async () => GLOVE)
const onAdded = vi.fn()
const saveReview = vi.fn(async () => {})
const aiStatus = vi.fn(async () => ({ pausedUntil: 0 }))

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { api: { checkSentences, analyzeDraft, saveReview, aiStatus, findWork, addWork } })
  vi.clearAllMocks()
})
afterEach(() => vi.useRealTimers())

/** A reviewer for a draft that starts with `old` and then has `typed` added. */
function start(old: string, typed = '', review: Partial<Review> = {}) {
  let state = EditorState.create({ doc: old, extensions: [reviewMarks, history()] })
  const view = {
    get state() { return state },
    dispatch(spec: TransactionSpec | Transaction) {
      const tr = spec instanceof Transaction ? spec : state.update(spec)
      state = tr.state
      if (tr.docChanged) reviewer.wait()
      if (tr.isUserEvent('undo')) reviewer.undone()
    },
    focus() {},
    dom: { ownerDocument: { activeElement: null } },
    hasFocus: false,
    coordsAtPos: () => null
  } as unknown as EditorView
  let shown!: ReviewerState
  const reviewer: Reviewer = new Reviewer(view, {
    dir: 'd', papers: [paper], references: [], onAdded, onOpen() {}, onState: (s) => (shown = s),
    review: { results: {}, ignored: [], unreviewed: [], ...review }
  })
  if (typed) view.dispatch({ changes: { from: state.doc.length, insert: typed } })
  return { reviewer, view, text: () => state.doc.toString(), shown: () => shown }
}
const pause = () => vi.advanceTimersByTimeAsync(20_000)

it('checks a short draft that was there before, but leaves a long one until the user asks', async () => {
  const draft = (count: number) => Array.from({ length: count }, (_, i) => `This is old claim ${i}.`).join('\n\n')
  const short = start(draft(40))
  short.reviewer.setAuto(true)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(short.shown().unchecked).toBe(0)
  checkSentences.mockClear()
  const long = start(draft(41))
  long.reviewer.setAuto(true)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(checkSentences).not.toHaveBeenCalled()
  expect(long.shown().unchecked).toBe(41)
  // What is left of a long draft may be little enough.
  const results = Object.fromEntries(Object.keys(short.reviewer['review'].results).slice(0, 5).map((key) => [key, NO_SOURCE]))
  const rest = start(draft(41), '', { results })
  rest.reviewer.setAuto(true)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(rest.shown().unchecked).toBe(0)
})

it('cites a new sentence once, and lists it for review', async () => {
  const results = { 'this one was here before': NO_SOURCE }
  const { reviewer, text, shown } = start('This one was here before. ', 'This one has just been written.', { results, ignored: ['cite|this one was here before'] })
  reviewer.setAuto(true)
  await pause()
  expect(text()).toBe('This one was here before. This one has just been written~\\cite{key}.')
  expect(checkSentences).toHaveBeenCalledExactlyOnceWith('d', expect.any(String), [{ text: 'This one has just been written.', cites: [] }], true)
  expect(shown().items.map((i) => i.kind)).toEqual(['cited'])
  reviewer.act(shown().items[0], 'remove')
  await pause()
  expect(text()).toBe('This one was here before. This one has just been written.')
  expect(shown().items).toEqual([])
  expect(checkSentences).toHaveBeenCalledOnce()
})

it('does nothing while checks are off', async () => {
  const { reviewer } = start('', 'This one has just been written.')
  reviewer.setAuto(false)
  await pause()
  expect(checkSentences).not.toHaveBeenCalled()
})

it('does not cite a sentence that changed during the check', async () => {
  let answer!: (findings: Finding[]) => void
  checkSentences.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
  const { reviewer, view, text } = start('', 'This one is now the best.')
  reviewer.setAuto(true)
  await pause()
  checkSentences.mockResolvedValueOnce([NO_SOURCE])
  view.dispatch({ changes: { from: 12, to: 15, insert: 'not' } })
  answer([finding()])
  await pause()
  expect(text()).toBe('This one is not the best.')
})

it('never cites a paper that says the opposite, and warns even if the user cited it', async () => {
  checkSentences.mockResolvedValue([finding({ support: 'opposite' })])
  const typed = 'This one has just been written.'
  const { reviewer, view, text, shown } = start('', typed)
  reviewer.setAuto(true)
  await pause()
  expect(text()).toBe(typed)
  expect(shown().items.map((i) => i.kind)).toEqual(['disputed'])
  view.dispatch({ changes: { from: typed.length - 1, insert: '~\\cite{key}' } })
  await pause()
  expect(shown().items.map((i) => i.kind)).toEqual(['disputed'])
  reviewer.act(shown().items[0], 'ignore')
  expect(shown().items).toEqual([])
  expect(checkSentences).toHaveBeenCalledOnce()
  checkSentences.mockReset().mockImplementation(async (_d, _p, sentences) => sentences.map(() => finding()))
})

it('goes on with other paragraphs while the user types, but leaves the one being written alone', async () => {
  const paragraphs = ['This is the first paragraph.', 'This is the second paragraph.', 'This one is being written.']
  const { reviewer, view } = start('', paragraphs.join('\n\n'))
  const checked = () => checkSentences.mock.calls.flatMap(([, , sentences]) => sentences.map(({ text }) => text))
  view.dispatch({ selection: { anchor: view.state.doc.length } })
  checkSentences.mockImplementationOnce(async () => {
    await new Promise((resolve) => setTimeout(resolve, 7000))
    return [NO_SOURCE]
  })
  reviewer.setAuto(true)
  await vi.advanceTimersByTimeAsync(4000)
  expect(checked()).toEqual([paragraphs[0]])
  for (let second = 0; second < 10; second++) {
    view.dispatch({ changes: { from: view.state.doc.length, insert: ' Still' }, selection: { anchor: view.state.doc.length + 6 } })
    await vi.advanceTimersByTimeAsync(1000)
  }
  expect(checked()).toEqual(paragraphs.slice(0, 2))
  await pause()
  expect(checked()).toEqual(paragraphs)
})

it('checks a paragraph as soon as the user has ended it, without waiting for a pause', async () => {
  const { reviewer, view } = start('', 'This paragraph is finished. It has two sentences.')
  const type = (insert: string) =>
    view.dispatch({ changes: { from: view.state.doc.length, insert }, selection: { anchor: view.state.doc.length + insert.length } })
  reviewer.setAuto(true)
  type('')
  await reviewer.run()
  expect(checkSentences).not.toHaveBeenCalled()
  type('\n\nThe next one')
  await reviewer.run()
  expect(checkSentences.mock.calls.map(([, , sentences]) => sentences.length)).toEqual([2])
})

it('undo takes along a citation only when it takes back the sentence it was for, and redo brings both back', async () => {
  const old = 'The text the user already had stays as it is.\n\n'
  const key = 'the text the user already had stays as it is'
  const { reviewer, view, text } = start(old, '', { results: { [key]: NO_SOURCE }, ignored: [`cite|${key}`] })
  const type = (insert: string, at = view.state.doc.length) =>
    view.dispatch({ changes: { from: at, insert }, userEvent: 'input', annotations: Transaction.time.of(Date.now()) })
  reviewer.setAuto(true)
  type('The model hides words at random')
  await vi.advanceTimersByTimeAsync(2000)
  type('.')
  await pause()
  const cited = `${old}The model hides words at random~\\cite{key}.`
  expect(text()).toBe(cited)

  // Edits after the citation, taken back.
  const replace = (word: string, insert: string) => {
    const from = text().indexOf(word)
    view.dispatch({ changes: { from, to: from + word.length, insert }, userEvent: 'input', annotations: isolateHistory.of('full') })
  }
  replace('hides', 'masks')
  replace('random', 'will')
  undo(view)
  expect(text()).toBe(cited.replace('hides', 'masks'))
  undo(view)
  expect(text()).toBe(cited)

  // The full stop, then the sentence, first slowly and then without a break.
  undo(view)
  await pause()
  expect(text()).toBe(`${old}The model hides words at random`)
  undo(view)
  expect(text()).toBe(old)
  redo(view)
  redo(view)
  await pause()
  reviewer.citeReady()
  expect(text()).toBe(cited)
  for (let i = 0; i < 5; i++) undo(view)
  expect(text()).toBe(old)
  expect(checkSentences).toHaveBeenCalledOnce()
})

it('waits while the user is about to press a button for the sentence', async () => {
  const { reviewer, view, text, shown } = start('', 'This one has just been written.')
  const inList = { closest: (selector: string) => (selector.includes('.review') ? {} : null) }
  Object.assign(view, { dom: { ownerDocument: { activeElement: inList } } })
  view.dispatch({ selection: { anchor: view.state.doc.length } })
  reviewer.setAuto(true)
  await pause()
  reviewer.citeReady()
  expect(text()).not.toContain('cite')
  reviewer.act(shown().items[0], 'ignore')
  Object.assign(view, { dom: { ownerDocument: { activeElement: null } } })
  reviewer.citeReady()
  expect(text()).not.toContain('cite')
})

it('stops when asked to, also while automatic checks are on', async () => {
  const paragraphs = Array.from({ length: 9 }, (_, i) => `This is paragraph ${'x'.repeat(i + 1)}.`)
  const { reviewer, shown } = start(paragraphs.join('\n\n'))
  checkSentences.mockImplementationOnce(async () => {
    await new Promise((resolve) => setTimeout(resolve, 1000))
    return [NO_SOURCE]
  })
  reviewer.setAuto(true)
  reviewer.checkEverything()
  await vi.advanceTimersByTimeAsync(500)
  reviewer.stopEverything()
  await pause()
  expect(checkSentences).toHaveBeenCalledOnce()
  expect(shown().unchecked).toBe(8)
  reviewer.checkEverything()
  await pause()
  expect(shown().unchecked).toBe(0)
})

it('asks again after a new paper only where the user has not decided', async () => {
  const sentences = ['This is one claim.', 'This is an ignored claim.', 'This is a claim the user has cited~\\cite{mine}.']
  const results = Object.fromEntries(['this is one claim', 'this is an ignored claim', 'this is a claim the user has cited'].map((key) => [key, NO_SOURCE]))
  const { reviewer } = start(sentences.join('\n\n'), '', { results, ignored: ['cite|this is an ignored claim'] })
  reviewer.setAuto(true)
  reviewer.papersAdded()
  await pause()
  expect(checkSentences.mock.calls.flatMap(([, , asked]) => asked.map(({ text }) => text))).toEqual(['This is one claim.'])
})

it('never moves the text the user is writing: a citation waits until the cursor leaves the paragraph', async () => {
  const typed = 'This one has just been written.'
  const { reviewer, view, text, shown } = start('An older paragraph.\n\n', typed)
  Object.assign(view, { hasFocus: true })
  view.dispatch({ selection: { anchor: view.state.doc.length } })
  reviewer.setAuto(true)
  await pause()
  expect(text()).not.toContain('cite')
  expect(shown().items).toMatchObject([{ kind: 'suggested', message: 'This will be cited when you leave the paragraph.' }])
  view.dispatch({ selection: { anchor: 0 } })
  reviewer.citeReady()
  expect(text()).toContain('written~\\cite{key}.')
  expect(shown().items.map((i) => i.kind)).toEqual(['cited'])
})

it('gives advice on the draft or the selected part, and says when the user has changed the sentence', async () => {
  const { reviewer, view, text, shown } = start('This is the first one. This is the second one. This is the third one.')
  await reviewer.analyze()
  expect(analyzeDraft).toHaveBeenLastCalledWith(expect.stringContaining('[3] This is the third one.'), 3)
  expect(shown().analysis).toMatchObject({ selection: false, points: [{ text: 'This is the second one.', changed: false }] })
  view.dispatch({ selection: { anchor: 23, head: text().length } })
  await reviewer.analyze()
  expect(analyzeDraft).toHaveBeenLastCalledWith('[1] This is the second one.\n[2] This is the third one.', 2)
  expect(shown().analysis).toMatchObject({ selection: true, points: [{ text: 'This is the third one.', changed: false }] })
  view.dispatch({ changes: { from: text().length - 4, insert: 'and last ' } })
  await pause()
  expect(shown().analysis!.points[0].changed).toBe(true)
  reviewer.dismissAdvice(shown().analysis!.points[0])
  expect(shown().analysis!.points).toEqual([])
  analyzeDraft.mockRejectedValueOnce(new Error('No key'))
  await reviewer.analyze()
  expect(shown()).toMatchObject({ analyzing: false, analysisError: 'No key' })
})

it('stops after a failure instead of trying every paragraph', async () => {
  checkSentences.mockRejectedValue(new Error('No key'))
  const { reviewer, shown } = start('', Array.from({ length: 12 }, (_, i) => `This is paragraph number ${i}.`).join('\n\n'))
  reviewer.setAuto(true)
  await pause()
  expect(checkSentences).toHaveBeenCalledOnce()
  expect(shown().error).toBe('No key')
  checkSentences.mockReset().mockImplementation(async (_d, _p, sentences) => sentences.map(() => finding()))
})

it('goes on by itself after a pause of the service', async () => {
  checkSentences.mockRejectedValueOnce(new Error('busy'))
  aiStatus.mockResolvedValueOnce({ pausedUntil: Date.now() + 60_000 })
  const { reviewer, text } = start('', 'This one has just been written.')
  reviewer.setAuto(true)
  await pause()
  expect(checkSentences).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(text()).toContain('\\cite{key}')
})

it('checks the whole draft on request, and stops when checks are turned off', async () => {
  const { reviewer, shown } = start('This is the first one.\n\nThis is the second one.\n\nThis is the third one.')
  let release!: () => void
  checkSentences.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => (release = resolve))
    return [NO_SOURCE]
  })
  reviewer.checkEverything()
  await pause()
  expect(shown()).toMatchObject({ everything: true, checking: true })
  reviewer.setAuto(false)
  release()
  await pause()
  expect(checkSentences).toHaveBeenCalledOnce()
  reviewer.checkEverything()
  await pause()
  expect(checkSentences).toHaveBeenCalledTimes(3)
  expect(checkSentences.mock.lastCall![3]).toBe(false)
  expect(shown()).toMatchObject({ everything: false, unchecked: 0 })
})

it('keeps the mark and checks again when a paper is added', async () => {
  const old = 'This one was here before.'
  const { reviewer, text, shown } = start(old, '', { results: { 'this one was here before': NO_SOURCE } })
  await pause()
  reviewer.papersAdded()
  await vi.advanceTimersByTimeAsync(0)
  expect(shown()).toMatchObject({ unchecked: 1, items: [{ kind: 'uncited' }] })
  reviewer.setAuto(true)
  await pause()
  expect(text()).toBe('This one was here before~\\cite{key}.')
})

it('removes the citation it was asked to, and leaves keys the user added', async () => {
  const cited = 'The same words stand here~\\cite{key}.'
  const { reviewer, text, shown } = start(`${cited} Something else is said here.\n\n${cited.replace('key', 'mine, key')}`, '', {
    results: { 'the same words stand here': finding() }, unreviewed: ['the same words stand here|key']
  })
  reviewer.wait(0)
  await vi.advanceTimersByTimeAsync(0)
  expect(shown().items).toHaveLength(2)
  reviewer.act(shown().items[1], 'remove')
  expect(text()).toBe(`${cited} Something else is said here.\n\nThe same words stand here~\\cite{mine}.`)
})

it('saves nothing after it was replaced', async () => {
  const { reviewer, text } = start('', 'This one has just been written.')
  reviewer.setAuto(true)
  checkSentences.mockImplementationOnce(async () => {
    reviewer.stop()
    return [finding()]
  })
  await pause()
  expect(text()).toBe('This one has just been written.')
  expect(saveReview).not.toHaveBeenCalled()
})

describe('a source that was cited before', () => {
  // As the AI answers, before anything is cited.
  const answers: Record<string, Partial<Finding>> = {
    'LoRA is a way to train large models.': { mentions: 'LoRA' },
    'It freezes the weights of the model.': { continues: true, again: false },
    'It then trains two small matrices.': { continues: true, again: false },
    'It needs a third of the memory.': { continues: true, again: true },
    'Whales sing to each other at night.': { continues: false, again: false },
    'We use LoRA in all our tests.': { mentions: 'LoRA', again: false },
    'We also use GloVe in the tests.': { mentions: 'GloVe', continues: true, again: false }
  }
  const [first, second, third, number, whales, later, other] = Object.keys(answers)
  const LORA: Reference = { key: 'hu2022lora', name: 'Hu 2021', title: 'LoRA: Low-Rank Adaptation of Large Language Models', authors: ['Edward J. Hu'], year: '2021', url: '' }
  const open = async (draft: string) => {
    findWork.mockResolvedValue(null)
    checkSentences.mockImplementation(async (_dir, _paragraph, sentences) =>
      sentences.map(({ text }) => finding({ support: 'none', source: undefined, ...answers[text] }))
    )
    const made = start(draft)
    made.reviewer.setAuto(true)
    await vi.advanceTimersByTimeAsync(60_000)
    return { ...made, asked: () => made.shown().items.map(({ kind, sentence }) => [kind, sentence]) }
  }
  afterEach(() => {
    findWork.mockResolvedValue(WORK)
    checkSentences.mockImplementation(async (_dir, _paragraph, sentences) => sentences.map(() => finding()))
  })

  it('is asked for once, and again only for a claim, another work or another topic', async () => {
    const { reviewer, shown, asked, text } = await open(`${first} ${second} ${third} ${number} ${whales}\n\n${later} ${other}\n`)
    const rest = [['uncited', number], ['uncited', whales], ['uncited', other]]
    expect(asked()).toEqual([['uncited', first], ...rest])

    // The work is in references.bib now, without a PDF.
    reviewer.setPapers([paper], [LORA])
    expect(asked()).toEqual([['known', first], ...rest])
    reviewer.act(shown().items[0], 'cite')
    expect(text()).toContain('large models~\\cite{hu2022lora}. It freezes')
    expect(asked()).toEqual(rest)
  })
  it('is asked for in the next sentence when the first citation is gone', async () => {
    const { reviewer, view, asked } = await open(`${first} ${second}\n\n${later}\n`)
    expect(asked()).toEqual([['uncited', first]])
    view.dispatch({ changes: { from: 0, to: first.length + 1 } })
    reviewer.setPapers([paper], [])
    expect(asked()).toEqual([['uncited', second], ['uncited', later]])
  })
  it('is checked again in a review from before the AI was asked about it', async () => {
    const made = start(`${first} ${second}\n`)
    made.reviewer.setAuto(true)
    await vi.advanceTimersByTimeAsync(60_000)
    const saved = structuredClone((saveReview.mock.calls.at(-1) as unknown as [string, Review])[1])
    for (const result of Object.values(saved.results)) {
      delete result.again
      Object.assign(result, { support: 'none', source: undefined })
    }
    checkSentences.mockClear()
    const again = start(`${first} ${second}\n`, '', saved)
    again.reviewer.setAuto(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(checkSentences).toHaveBeenCalledTimes(1)
  })
})

describe('works that are not among the papers', () => {
  const NAMED = finding({ mentions: WORK.title, support: 'none', source: undefined })
  const DRAFT = 'We use GloVe vectors here.\n\nGloVe was trained on text.\n\nThe end is here.\n'
  const open = async (review: Partial<Review> = {}, answer = NAMED) => {
    checkSentences.mockImplementation(async (_dir, _paragraph, sentences) =>
      sentences.map(({ text }) => (text.includes('GloVe') ? answer : finding({ needsCitation: false, support: 'none', source: undefined })))
    )
    const draft = start(DRAFT, '', review)
    draft.reviewer.setAuto(true)
    await vi.advanceTimersByTimeAsync(60_000)
    return draft
  }
  afterEach(() => void checkSentences.mockImplementation(async (_dir, _paragraph, sentences) => sentences.map(() => finding())))

  it('are looked up once, and added and cited when the user says so', async () => {
    const { reviewer, shown, text, view } = await open()
    expect(findWork.mock.calls).toEqual([[WORK.title]])
    expect(shown().items.map(({ kind, work }) => [kind, work?.year])).toEqual([['named', '2014'], ['named', '2014']])
    expect(text()).toBe(DRAFT)
    reviewer.act(shown().items[1], 'add')
    reviewer.act(shown().items[1], 'add')
    await vi.advanceTimersByTimeAsync(0)
    expect(addWork.mock.calls).toEqual([['d', WORK]])
    expect(onAdded).toHaveBeenCalledWith(GLOVE)
    expect(text()).toContain('GloVe was trained on text~\\cite{pennington2014glove}.')
    expect(shown().items).toHaveLength(1)
    undo(view)
    expect(text()).toBe(DRAFT)
  })
  it('are not looked up again when the project is opened again', async () => {
    await open({ works: { gloveglobalvectors: WORK } })
    expect(findWork).not.toHaveBeenCalled()
  })
  it('stay hidden everywhere once ignored, also in a changed sentence', async () => {
    const { reviewer, shown, view } = await open({}, { ...NAMED, needsCitation: false })
    reviewer.act(shown().items[0], 'ignore')
    expect(shown().items).toEqual([])
    view.dispatch({ changes: { from: 0, to: 2, insert: 'They' } })
    await pause()
    expect(shown()).toMatchObject({ items: [], unchecked: 0 })
  })
  it('are named when they cannot be found or no database answers', async () => {
    findWork.mockResolvedValueOnce(null)
    expect((await open()).shown().items[0]).toMatchObject({ kind: 'uncited', message: `This names “${WORK.title}”, which is not among your papers. It was not found online either.` })
    findWork.mockRejectedValueOnce(new Error('No answer.'))
    expect((await open()).shown().items[0].message).toContain('No answer.')
    expect(findWork).toHaveBeenCalledTimes(2)
  })
  it('are not looked up when the paper is there, under a longer title', async () => {
    await open({}, { ...NAMED, mentions: 'A' })
    expect(findWork).not.toHaveBeenCalled()
  })
})
