import { autocompletion, type Completion, type CompletionContext, type CompletionResult, pickedCompletion } from '@codemirror/autocomplete'
import { ChangeSet, type Extension } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { foldText, titleWords } from '../../../shared/title'
import type { Paper } from '../../../shared/types'
import { libraryPapers, shortName } from './citations'
import { CITE_HEAD, insertCitation, isProse } from './latex'

const MENTION = /(?<![\p{L}\p{M}\p{N}_\\@])@((?:[\p{L}\p{N}][^@\n{}\\]*)?)$/u
const INSIDE_CITE = new RegExp(String.raw`${CITE_HEAD}(?<keys>[^{}\\]*)$`)

type Apply = (view: EditorView, completion: Completion, from: number, to: number) => void

function matching(papers: readonly Paper[], query: string): Paper[] {
  const words = titleWords(query)
  if (!words.length) return [...papers]
  const startsWithQuery = (text: string) => foldText(text).startsWith(words[0])
  return papers
    .filter((paper) => {
      const { title, authors, year, citeKey, file } = paper
      const known = titleWords([title, ...authors, year, citeKey, file].join(' '))
      return words.every((word) => known.some((k) => k.startsWith(word)))
    })
    .sort((a, b) => Number(startsWithQuery(shortName(b))) - Number(startsWithQuery(shortName(a))))
}

function option(paper: Paper, apply: Apply): Completion {
  const label = paper.title || paper.file
  if (!paper.citeKey) {
    return { label, detail: 'Cannot be cited until its details are added', type: 'unavailable', apply: () => {} }
  }
  const unconfirmed = paper.status === 'confirmed' ? '' : ' · not confirmed'
  return { label, detail: `${shortName(paper)} · ${paper.citeKey}${unconfirmed}`, apply }
}

const citeInstead =
  (key: string): Apply =>
  (view, completion, from, to) => {
    const { state } = view
    const removal = state.changes({ from, to })
    const text = removal.apply(state.doc).toString()
    const citation = ChangeSet.of(insertCitation(text, from, key), text.length)
    view.dispatch({
      changes: removal.compose(citation),
      selection: { anchor: citation.mapPos(from, 1) },
      userEvent: 'input.complete',
      annotations: pickedCompletion.of(completion),
      scrollIntoView: true,
    })
  }

const completeKey =
  (key: string): Apply =>
  (view, completion, from, to) => {
    // Replaces the rest of the key too when the cursor is in the middle of one.
    const rest = /^([^\s,{}\\]*)\s*[,}]/.exec(view.state.sliceDoc(to, to + 200))?.[1].length ?? 0
    view.dispatch({
      changes: { from, to: to + rest, insert: key },
      selection: { anchor: from + key.length },
      userEvent: 'input.complete',
      annotations: pickedCompletion.of(completion),
      scrollIntoView: true,
    })
  }

export function completeCitation({ state, pos }: CompletionContext): CompletionResult | null {
  const papers = state.facet(libraryPapers)

  const inside = INSIDE_CITE.exec(state.sliceDoc(Math.max(0, pos - 1000), pos))
  if (inside) {
    const keysBefore = inside.groups!.keys.split(/[\s,]+/)
    const query = keysBefore.pop()!
    const keysAfter = /^[^\s,{}\\]*([^{}\\]*)\}/.exec(state.sliceDoc(pos, pos + 1000))?.[1].split(/[\s,]+/) ?? []
    const used = new Set([...keysBefore, ...keysAfter])
    const options = matching(papers, query)
      .filter((paper) => !paper.citeKey || !used.has(paper.citeKey))
      .map((paper) => option(paper, completeKey(paper.citeKey)))
    return options.length ? { from: pos - query.length, options, filter: false } : null
  }

  const line = state.doc.lineAt(pos)
  const mention = MENTION.exec(line.text.slice(0, pos - line.from))
  if (!mention || !isProse(state.doc.toString(), pos)) return null
  const options = matching(papers, mention[1]).map((paper) => option(paper, citeInstead(paper.citeKey)))
  return options.length ? { from: pos - mention[0].length, options, filter: false } : null
}

export const citationPicker: Extension = autocompletion({
  override: [completeCitation],
  icons: false,
  optionClass: (completion) => (completion.type === 'unavailable' ? 'cite-unavailable' : ''),
})
