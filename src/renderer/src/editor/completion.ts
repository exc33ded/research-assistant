import { autocompletion, type Completion, type CompletionContext, type CompletionResult, pickedCompletion } from '@codemirror/autocomplete'
import { ChangeSet, type Extension } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { foldText, titleWords } from '../../../shared/title'
import type { Paper, Reference } from '../../../shared/types'
import { libraryPapers, libraryReferences, shortName } from './citations'
import { CITE_HEAD, insertCitation, isProse } from './latex'

const MENTION = /(?<![\p{L}\p{M}\p{N}_\\@])@((?:[\p{L}\p{N}][^@\n{}\\]*)?)$/u
const INSIDE_CITE = new RegExp(String.raw`${CITE_HEAD}(?<keys>[^{}\\]*)$`)

type Apply = (view: EditorView, completion: Completion, from: number, to: number) => void

/** A paper, or a reference without a PDF. */
interface Work {
  key: string
  /** As in its label. */
  name: string
  title: string
  detail: string
  /** What it can be found by. */
  known: string
}

const ofPaper = (paper: Paper): Work => {
  const { title, authors, year, citeKey, file, status } = paper
  const name = shortName(paper)
  const detail = citeKey ? `${name} · ${citeKey}${status === 'confirmed' ? '' : ' · not confirmed'}` : 'Cannot be cited until its details are added'
  return { key: citeKey, name, title: title || file, detail, known: [title, ...authors, year, citeKey, file].join(' ') }
}

const ofReference = ({ key, name, title, authors, year }: Reference): Work =>
  ({ key, name, title, detail: `${name} · ${key} · no PDF`, known: [title, ...authors, year, key].join(' ') })

function matching(works: Work[], query: string): Work[] {
  const words = titleWords(query)
  if (!words.length) return works
  const startsWithQuery = (text: string) => foldText(text).startsWith(words[0])
  return works
    .filter(({ known }) => {
      const all = titleWords(known)
      return words.every((word) => all.some((k) => k.startsWith(word)))
    })
    .sort((a, b) => Number(startsWithQuery(b.name)) - Number(startsWithQuery(a.name)))
}

const option = ({ key, title, detail }: Work, apply: Apply): Completion =>
  key ? { label: title, detail, apply } : { label: title, detail, type: 'unavailable', apply: () => {} }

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
  // Those with a PDF first, since the text can be checked against them.
  const works = [...state.facet(libraryPapers).map(ofPaper), ...state.facet(libraryReferences).map(ofReference)]

  const inside = INSIDE_CITE.exec(state.sliceDoc(Math.max(0, pos - 1000), pos))
  if (inside) {
    const keysBefore = inside.groups!.keys.split(/[\s,]+/)
    const query = keysBefore.pop()!
    const keysAfter = /^[^\s,{}\\]*([^{}\\]*)\}/.exec(state.sliceDoc(pos, pos + 1000))?.[1].split(/[\s,]+/) ?? []
    const used = new Set([...keysBefore, ...keysAfter])
    const options = matching(works, query)
      .filter(({ key }) => !key || !used.has(key))
      .map((work) => option(work, completeKey(work.key)))
    return options.length ? { from: pos - query.length, options, filter: false } : null
  }

  const line = state.doc.lineAt(pos)
  const mention = MENTION.exec(line.text.slice(0, pos - line.from))
  if (!mention || !isProse(state.doc.toString(), pos)) return null
  const options = matching(works, mention[1]).map((work) => option(work, citeInstead(work.key)))
  return options.length ? { from: pos - mention[0].length, options, filter: false } : null
}

export const citationPicker: Extension = autocompletion({
  override: [completeCitation],
  icons: false,
  optionClass: (completion) => (completion.type === 'unavailable' ? 'cite-unavailable' : ''),
})
