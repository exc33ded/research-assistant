import { isolateHistory } from '@codemirror/commands'
import { type EditorState, type Extension, Facet, type StateCommand, StateEffect, StateField } from '@codemirror/state'
import { type Command, Decoration, type DecorationSet, EditorView, hoverTooltip, keymap, WidgetType } from '@codemirror/view'
import type { Paper, Reference, Source } from '../../../shared/types'
import { type Citation, findCitations, isFullCitation } from './latex'
import { namesOf, sourceOf } from './review'

const NO_PAPERS: readonly Paper[] = []

export const libraryPapers = Facet.define<readonly Paper[], readonly Paper[]>({
  combine: (values) => values[0] ?? NO_PAPERS,
})

const NO_REFERENCES: readonly Reference[] = []

/** Works in references.bib without a PDF. */
export const libraryReferences = Facet.define<readonly Reference[], readonly Reference[]>({
  combine: (values) => values[0] ?? NO_REFERENCES,
})

/** Papers that were deleted from the project, by cite key, so that a citation can say what is gone. */
export type Deleted = Record<string, { name: string; title: string }>

const NONE: Deleted = {}
export const libraryDeleted = Facet.define<Deleted, Deleted>({ combine: (values) => values.at(-1) ?? NONE })

/** In the Text view, a citation stays a label when the cursor is beside it. */
export const hidesLatex = Facet.define<boolean, boolean>({ combine: (values) => values.includes(true) })

const mouseReleased = StateEffect.define<null>()

/** How often each key is cited, in the order in which they are first cited. */
export function citedTimes(citations: Citation[]): Map<string, number> {
  const times = new Map<string, number>()
  for (const { keys } of citations) {
    for (const key of new Set(keys.map((k) => k.key))) times.set(key, (times.get(key) ?? 0) + 1)
  }
  return times
}

export const originOf = ({ origin }: Reference) =>
  !origin ? 'Origin not known' : origin.from === 'zotero' ? 'From Zotero' : origin.from === 'web' ? `Found online, ${origin.name}` : `From the file ${origin.name}`

type OpenPaper = (paper: Paper, source?: Source) => void

/** A citation with the `~` that ties it to the previous word, which the label replaces too. */
interface LabelledCitation extends Citation {
  start: number
}

interface CitedKey {
  key: string
  paper: Paper | undefined
  reference: Reference | undefined
  deleted: Deleted[string] | undefined
}

function surname(author: string): string {
  const [family, given] = author.split(',')
  if (given !== undefined) return family.trim()
  return author.trim().replace(/\s+(jr|sr|ii|iii|iv)\.?$/i, '').split(/\s+/).at(-1)!
}

export function shortName(paper: Paper): string {
  const name = surname(paper.authors[0] ?? '') || paper.title || paper.file
  return `${name} ${paper.year}`.trim()
}

function element(tag: string, className: string, text = ''): HTMLElement {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  return node
}

export const missingName = (key: string, deleted?: Deleted[string]) => (deleted ? `${deleted.name}, deleted` : `not found: ${key}`)

class CitationLabel extends WidgetType {
  constructor(
    readonly cited: CitedKey[],
    readonly tied: boolean,
    readonly open: OpenPaper,
  ) {
    super()
  }

  eq(other: CitationLabel) {
    return (
      this.tied === other.tied &&
      this.cited.length === other.cited.length &&
      this.cited.every(
        (cited, i) =>
          cited.key === other.cited[i].key &&
          cited.paper === other.cited[i].paper &&
          cited.reference === other.cited[i].reference &&
          cited.deleted === other.cited[i].deleted,
      )
    )
  }

  toDOM(view: EditorView) {
    const label = element('span', 'cite-label', this.tied ? '\u00a0[' : '[')
    this.cited.forEach(({ key, paper, reference, deleted }, i) => {
      if (i) label.append('; ')
      const state = !paper ? (reference ? '' : ' cite-missing') : paper.status !== 'confirmed' ? ' cite-unconfirmed' : ''
      const name = !paper ? (reference?.name ?? missingName(key, deleted)) : shortName(paper) + (state ? ' (unconfirmed)' : '')
      const part = element('span', `cite-key${state}`, name)
      part.addEventListener('mousedown', (event) => {
        if (event.button !== 0) return
        event.preventDefault()
        if (paper) return this.open(paper, sourceOf(view.state, view.posAtDOM(label) + 1, key))
        if (reference?.url) return openPage(reference)
        view.dispatch({ selection: { anchor: view.posAtDOM(label) } })
        view.focus()
      })
      label.append(part)
    })
    label.append(']')
    return label
  }
}

const openPage = ({ url }: Reference) => void window.open(url, '_blank', 'noreferrer')

function paperCard({ key, paper, reference, deleted }: CitedKey, source?: Source): HTMLElement {
  const card = element('div', 'cite-card-paper')
  if (!paper && reference) {
    card.append(
      element('div', 'cite-card-title', reference.title),
      element('div', 'cite-card-byline', [namesOf(reference.authors), reference.year].filter(Boolean).join(' · ')),
      element('div', 'cite-card-hint', `${reference.origin ? `${originOf(reference)}. ` : ''}There is no PDF of it here, so nothing was checked against it.${reference.url ? ' Click to open its page online.' : ''}`),
    )
    return card
  }
  if (!paper) {
    if (deleted) card.append(element('div', 'cite-card-title', deleted.title))
    card.append(
      element(
        'div',
        'cite-card-warning',
        `${deleted ? 'You deleted this paper from the project.' : `This citation points to “${key}”, but no paper in this project has that name.`} Add the paper again, or delete this citation.`,
      ),
    )
    return card
  }
  card.append(element('div', 'cite-card-title', paper.title || paper.file))
  const byline = [paper.authors.join(', '), paper.year].filter(Boolean).join(' · ')
  if (byline) card.append(element('div', 'cite-card-byline', byline))
  card.append(element('div', 'cite-card-file', source ? `${paper.file}, page ${source.page}` : paper.file))
  if (source) card.append(element('div', 'cite-card-quote', `“${source.quote}”`))
  if (paper.status !== 'confirmed') {
    card.append(element('div', 'cite-card-warning', 'Details not confirmed, so it is not in references.bib yet.'))
  }
  return card
}

export function citationLabels(open: OpenPaper): Extension {
  const withPapers = (state: EditorState, citation: Citation): CitedKey[] =>
    citation.keys.map(({ key }) => ({
      key,
      paper: state.facet(libraryPapers).find((p) => p.citeKey === key),
      reference: state.facet(libraryReferences).find((r) => r.key === key),
      deleted: state.facet(libraryDeleted)[key],
    }))

  function scan(state: EditorState): LabelledCitation[] {
    const text = state.doc.toString()
    return findCitations(text)
      .filter((c) => c.keys.length > 0 && isFullCitation(c))
      .map((c) => ({ ...c, start: text[c.from - 1] === '~' ? c.from - 1 : c.from }))
  }

  function decorate(state: EditorState, citations: LabelledCitation[]): DecorationSet {
    return Decoration.set(
      citations
        .filter((c) => state.facet(hidesLatex) || !state.selection.ranges.some((range) => range.from <= c.to && range.to >= c.start))
        .map((c) =>
          Decoration.replace({
            widget: new CitationLabel(withPapers(state, c), c.start < c.from, open),
          }).range(c.start, c.to),
        ),
    )
  }

  // A state field rather than a view plugin: only directly provided decorations may cover a line break.
  const field = StateField.define<{ citations: LabelledCitation[]; labels: DecorationSet }>({
    create(state) {
      const citations = scan(state)
      return { citations, labels: decorate(state, citations) }
    },
    update(value, tr) {
      const papersChanged = [libraryPapers, libraryReferences, libraryDeleted, hidesLatex].some((facet: Facet<any, unknown>) => tr.startState.facet(facet) !== tr.state.facet(facet))
      const released = tr.effects.some((effect) => effect.is(mouseReleased))
      // Swapping a label for longer LaTeX while the mouse is down would move the text under the pointer.
      const selected = tr.selection && !tr.isUserEvent('select.pointer')
      if (!tr.docChanged && !selected && !papersChanged && !released) return value
      const citations = tr.docChanged ? scan(tr.state) : value.citations
      return { citations, labels: decorate(tr.state, citations) }
    },
    provide: (f) => [
      EditorView.decorations.from(f, (value) => value.labels),
      EditorView.atomicRanges.of((view) => view.state.field(f).labels),
    ],
  })

  const removeWhole =
    (edge: 'start' | 'to'): StateCommand =>
    ({ state, dispatch }) => {
      const { ranges, main } = state.selection
      const citation = state.field(field).citations.find((c) => c[edge] === main.head)
      if (ranges.length > 1 || !main.empty || !citation) return false
      dispatch(
        state.update({
          changes: { from: citation.start, to: citation.to },
          userEvent: edge === 'to' ? 'delete.backward' : 'delete.forward',
          annotations: isolateHistory.of('full'),
          scrollIntoView: true,
        }),
      )
      return true
    }
  const backward = removeWhole('to')
  const forward = removeWhole('start')

  const openAtCursor: Command = ({ state }) => {
    const { head } = state.selection.main
    const citation = state.field(field).citations.find((c) => c.start <= head && head <= c.to)
    if (!citation) return false
    const index = citation.keys.findIndex((k) => k.from <= head && head <= k.to)
    const cited = withPapers(state, citation)
    const { paper, reference } = cited[index] ?? cited.find((c) => c.paper) ?? cited[0]
    if (paper) open(paper, sourceOf(state, citation.from, paper.citeKey))
    else if (reference?.url) openPage(reference)
    return true
  }

  const revealOnRelease = EditorView.domEventObservers({
    mousedown: (_event, view) => {
      const release = () => setTimeout(() => view.dispatch({ effects: mouseReleased.of(null) }))
      view.dom.ownerDocument.addEventListener('mouseup', release, { once: true })
    },
  })

  const card = hoverTooltip(
    (view, pos, side) => {
      const citation = view.state
        .field(field)
        .citations.find((c) => (side < 0 ? c.start < pos && pos <= c.to : c.start <= pos && pos < c.to))
      if (!citation) return null
      return {
        pos: citation.start,
        end: citation.to,
        above: true,
        create() {
          const dom = element('div', 'cite-card')
          const cited = withPapers(view.state, citation)
          dom.append(...cited.map((c) => paperCard(c, sourceOf(view.state, citation.from, c.key))))
          if (cited.some((c) => c.paper)) {
            dom.append(element('div', 'cite-card-hint', 'Click to open, or press Ctrl+Enter beside it'))
          }
          return { dom }
        },
      }
    },
    { hideOnChange: true },
  )

  return [
    field,
    revealOnRelease,
    card,
    keymap.of([
      { key: 'Backspace', run: backward, shift: backward },
      { key: 'Mod-Backspace', run: backward },
      { key: 'Delete', run: forward },
      { key: 'Mod-Delete', run: forward },
      { key: 'Mod-Enter', run: openAtCursor },
    ]),
  ]
}
