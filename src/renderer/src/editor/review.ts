import { type EditorState, type Extension, Facet, RangeSet, StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView, hoverTooltip, showTooltip, type Tooltip, ViewPlugin, WidgetType } from '@codemirror/view'
import type { Paper, Reference, Source, Work } from '../../../shared/types'

/** Something for the user to look at. `cited` items cover the citation, the others their sentence. */
export interface ReviewItem {
  kind: 'unclear' | 'uncited' | 'named' | 'known' | 'suggested' | 'disputed' | 'cited'
  from: number
  to: number
  /** Fingerprint of the sentence. */
  key: string
  sentence: string
  message: string
  paper?: Paper
  source?: Source
  /** For `named`: the work that the sentence names, as it was found online. */
  work?: Work
  /** For `known`: the same, when it is in references.bib already. */
  reference?: Reference
}

export type ReviewAction = 'cite' | 'add' | 'ignore' | 'keep' | 'remove' | 'open'

/** A citation whose support is known. */
interface CitedSource {
  from: number
  to: number
  citeKey: string
  source: Source
}

interface ReviewMarks {
  items: readonly ReviewItem[]
  sources: readonly CitedSource[]
}

export const ACTIONS: Record<ReviewItem['kind'], [ReviewAction, string][]> = {
  unclear: [['ignore', 'Ignore']],
  uncited: [['ignore', 'Ignore']],
  named: [
    ['add', 'Add and cite'],
    ['ignore', 'Ignore']
  ],
  known: [
    ['cite', 'Cite it'],
    ['ignore', 'Ignore']
  ],
  suggested: [
    ['cite', 'Cite it'],
    ['open', 'Open PDF'],
    ['ignore', 'Ignore']
  ],
  disputed: [
    ['open', 'Open PDF'],
    ['ignore', 'Ignore']
  ],
  cited: [
    ['keep', 'Keep'],
    ['remove', 'Remove'],
    ['open', 'Open PDF']
  ]
}

export const LABELS: Record<ReviewItem['kind'], string> = {
  unclear: 'Unclear',
  uncited: 'Citation needed',
  named: 'Not among your papers',
  known: 'In your references',
  suggested: 'Possible source',
  disputed: 'Your paper may disagree',
  cited: 'Cited for you'
}

/** What stands after a sentence: `?` when it is about a citation, and `!` when the sentence itself needs a look. */
export type Sign = 'citation' | 'warning'

export const signOf = (kind: ReviewItem['kind']): Sign => (kind === 'unclear' || kind === 'disputed' ? 'warning' : 'citation')

export const namesOf = (authors: string[]) =>
  authors.length > 4 ? `${authors.slice(0, 3).join(', ')} and ${authors.length - 3} others` : authors.join(', ')

/** The words about a work, and a safe address: the review is read from the project folder, which may come from someone else. */
export const aboutWork = ({ authors, year, abstract, url, source }: Work) => ({
  href: url.startsWith('https://') ? url : undefined,
  byline: [namesOf(authors), year, `found in ${source}`]
    .filter(Boolean)
    .join(' · '),
  abstract: abstract || 'No abstract is available.'
})

export const setReview = StateEffect.define<ReviewMarks>()

export const onReviewAction = Facet.define<(item: ReviewItem, action: ReviewAction) => void>()

const reviewField = StateField.define<ReviewMarks>({
  create: () => ({ items: [], sources: [] }),
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setReview)) return effect.value
    if (!tr.docChanged) return value
    // An edited sentence loses its marks until it has been checked again.
    const move = <T extends { from: number; to: number }>(ranges: readonly T[]) =>
      ranges
        .filter(({ from, to }) => !tr.changes.touchesRange(from + 1, to - 1))
        .map((range) => ({ ...range, from: tr.changes.mapPos(range.from, 1), to: tr.changes.mapPos(range.to, -1) }))
    return { items: move(value.items), sources: move(value.sources) }
  },
  provide: (field) =>
    EditorView.decorations.from(field, ({ items }) => {
      const shown = items.filter(({ from, to }) => from < to)
      const signs = new Map(shown.filter(({ kind }) => kind !== 'cited').map((item) => [`${signOf(item.kind)} ${item.to}`, item]))
      return RangeSet.of(
        [
          ...shown
            .filter(({ kind }) => kind === 'cited')
            // Inclusive, or the label that replaces a citation would also replace its mark.
            .map(({ from, to }) => Decoration.mark({ class: 'review-cited', inclusive: true }).range(from, to)),
          // Before the cursor, as text that is typed there comes after the sign. Its row is that of the last letter.
          ...[...signs.values()].flatMap(({ kind, to }) => [
            Decoration.mark({ class: 'review-end', inclusiveEnd: true }).range(to - 1, to),
            Decoration.widget({ widget: new SignWidget(signOf(kind), LABELS[kind]), side: signOf(kind) === 'warning' ? -2 : -1 }).range(to)
          ])
        ],
        true
      )
    })
})

/** Where a card belongs. One that was clicked stays until the user closes it. */
interface Place {
  sign: Sign
  /** The end of the sentence. */
  to: number
  isPinned: boolean
}

const openCard = StateEffect.define<Place | null>()

const itemsAt = (state: EditorState, { sign, to }: Place) =>
  state.field(reviewField).items.filter((item) => item.kind !== 'cited' && item.to === to && signOf(item.kind) === sign)

function cardAt(state: EditorState, place: Place): (Place & { items: ReviewItem[]; tooltip: Tooltip }) | null {
  const items = itemsAt(state, place)
  if (items.length === 0) return null
  return { ...place, items, tooltip: { pos: place.to, above: true, create: (view) => signCard(view, place, items) } }
}

/** The card of a sign. The library closes its own hover cards as soon as the pointer crosses another sentence on the way to them. */
const cardField = StateField.define<ReturnType<typeof cardAt>>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(openCard)) return effect.value && cardAt(tr.state, effect.value)
    if (!value) return null
    if (tr.docChanged || tr.selection) return null
    // Every answer of the AI brings new marks. The card stays as it is, unless its own have changed.
    return JSON.stringify(itemsAt(tr.state, value)) === JSON.stringify(value.items) ? value : cardAt(tr.state, value)
  },
  provide: (field) => [
    showTooltip.from(field, (card) => card?.tooltip ?? null),
    EditorView.decorations.from(field, (card) =>
      card ? Decoration.set(Decoration.mark({ class: `review-open review-open-${card.sign}` }).range(card.items[0].from, card.to)) : Decoration.none
    )
  ]
})

const OPENS_AFTER = 120
/** Long enough to move from the sign to the card. */
const CLOSES_AFTER = 400

const cards = ViewPlugin.fromClass(
  class {
    private timer = 0

    constructor(private readonly view: EditorView) {
      view.dom.ownerDocument.addEventListener('mousedown', this.pressed)
      view.dom.ownerDocument.addEventListener('keydown', this.typed)
    }

    destroy() {
      clearTimeout(this.timer)
      this.view.dom.ownerDocument.removeEventListener('mousedown', this.pressed)
      this.view.dom.ownerDocument.removeEventListener('keydown', this.typed)
    }

    show(place: Place | null) {
      clearTimeout(this.timer)
      this.view.dispatch({ effects: openCard.of(place) })
    }

    /** The pointer is over this sign, or over the open card. */
    enter(place?: Place) {
      clearTimeout(this.timer)
      const open = this.view.state.field(cardField)
      if (!place || open?.isPinned || (open?.sign === place.sign && open.to === place.to)) return
      this.timer = window.setTimeout(() => this.show(place), OPENS_AFTER)
    }

    leave() {
      clearTimeout(this.timer)
      const open = this.view.state.field(cardField)
      if (open && !open.isPinned) this.timer = window.setTimeout(() => this.show(null), CLOSES_AFTER)
    }

    private readonly pressed = ({ target }: MouseEvent) => {
      if (this.view.state.field(cardField) && !(target as Element).closest('.cm-tooltip, .review-sign')) this.show(null)
    }

    /** Anywhere, as a click on a sign does not put the cursor in the draft. */
    private readonly typed = ({ key, target }: KeyboardEvent) => {
      if (key !== 'Escape' || !this.view.state.field(cardField)) return
      this.show(null)
      // The button that had the focus is gone.
      if ((target as Element).closest('.cm-tooltip')) this.view.focus()
    }
  }
)

class SignWidget extends WidgetType {
  constructor(
    private readonly sign: Sign,
    private readonly label: string
  ) {
    super()
  }

  eq(other: SignWidget) {
    return this.sign === other.sign && this.label === other.label
  }

  toDOM(view: EditorView) {
    const dom = document.createElement('button')
    dom.className = `review-sign review-sign-${this.sign}`
    dom.ariaLabel = this.label
    // The same things can be reached by keyboard in the Review list.
    dom.tabIndex = -1
    const place = (isPinned: boolean): Place => ({ sign: this.sign, to: view.posAtDOM(dom), isPinned })
    dom.addEventListener('mouseenter', () => view.plugin(cards)?.enter(place(false)))
    dom.addEventListener('mouseleave', () => view.plugin(cards)?.leave())
    dom.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return
      // The cursor stays where it is.
      event.preventDefault()
      const open = view.state.field(cardField)
      const isShown = open?.isPinned && open.sign === this.sign && open.to === view.posAtDOM(dom)
      view.plugin(cards)?.show(isShown ? null : place(true))
    })
    return dom
  }
}

export function sourceOf(state: EditorState, pos: number, citeKey: string): Source | undefined {
  return state
    .field(reviewField, false)
    ?.sources.find((s) => s.from <= pos && pos <= s.to && s.citeKey === citeKey)?.source
}

/** A citation the app has added by itself. */
interface AddedCitation {
  from: number
  to: number
  text: string
  /** Fingerprint of the sentence it was added for. */
  key: string
  citeKey: string
  /** How many steps could be undone when it was added. */
  depth: number
}

export const citationAdded = StateEffect.define<AddedCitation>()

/** Undo does not know these citations, so they are followed through every change. */
export const addedCitations = StateField.define<readonly AddedCitation[]>({
  create: () => [],
  update(value, tr) {
    const moved = !tr.docChanged
      ? value
      : value
          .map((added) => ({ ...added, from: tr.changes.mapPos(added.from, 1), to: tr.changes.mapPos(added.to, -1) }))
          .filter(({ from, to }) => from < to)
    const added = tr.effects.filter((effect) => effect.is(citationAdded)).map(({ value }) => value)
    return added.length > 0 ? [...moved, ...added] : moved
  }
})

function itemCard(view: EditorView, item: ReviewItem): HTMLElement {
  const card = document.createElement('div')
  card.className = 'cite-card-paper'
  const add = (className: string, text: string) => {
    const line = document.createElement('div')
    line.className = className
    line.textContent = text
    card.append(line)
  }
  add(`review-label review-label-${item.kind}`, LABELS[item.kind])
  if (item.message) add('', item.message)
  // The citation's own card already shows its paper and quote.
  if (item.kind === 'suggested' || item.kind === 'disputed') {
    add('cite-card-title', item.paper!.title)
    if (item.source?.quote) add('cite-card-quote', `Page ${item.source.page}: “${item.source.quote}”`)
  }
  if (item.work) {
    const { href, byline, abstract } = aboutWork(item.work)
    const title = Object.assign(document.createElement('a'), { textContent: item.work.title, target: '_blank', rel: 'noreferrer' })
    title.className = 'cite-card-title'
    if (href) title.href = href
    card.append(title)
    add('cite-card-byline', byline)
    add('cite-card-abstract', abstract)
  }
  if (item.reference) {
    add('cite-card-title', item.reference.title)
    add('cite-card-byline', [namesOf(item.reference.authors), item.reference.year].filter(Boolean).join(' · '))
  }
  const actions = document.createElement('div')
  actions.className = 'review-actions'
  for (const [action, label] of ACTIONS[item.kind]) {
    const button = document.createElement('button')
    button.textContent = label
    button.addEventListener('click', () => {
      // It would stay in front of the quote in the PDF.
      if (action === 'open') view.dispatch({ effects: openCard.of(null) })
      view.state.facet(onReviewAction).forEach((act) => act(item, action))
    })
    actions.append(button)
  }
  card.append(actions)
  return card
}

function signCard(view: EditorView, { sign, to }: Place, items: ReviewItem[]) {
  const dom = document.createElement('div')
  dom.className = 'cite-card'
  dom.append(...items.map((item) => itemCard(view, item)))
  const hint = document.createElement('div')
  hint.className = 'cite-card-hint'
  hint.textContent = 'This is the AI’s opinion. You decide.'
  dom.append(hint)
  dom.addEventListener('mouseenter', () => view.plugin(cards)?.enter())
  dom.addEventListener('mouseleave', () => view.plugin(cards)?.leave())
  // At the sign itself, which may have gone to the next row.
  const getCoords = () => {
    const signs = [...view.contentDOM.querySelectorAll<HTMLElement>(`.review-sign-${sign}`)]
    return signs.find((one) => view.posAtDOM(one) === to)?.getBoundingClientRect() ?? view.coordsAtPos(to)!
  }
  return { dom, getCoords }
}

export const reviewMarks: Extension = [
  reviewField,
  addedCitations,
  cardField,
  cards,
  // A citation the app added has a card of its own already, with the paper. This adds the buttons to it.
  hoverTooltip(
    (view, pos) => {
      const items = view.state.field(reviewField).items.filter(({ kind, from, to }) => kind === 'cited' && from <= pos && pos <= to)
      if (items.length === 0) return null
      return {
        pos: Math.max(...items.map(({ from }) => from)),
        end: Math.min(...items.map(({ to }) => to)),
        above: true,
        create() {
          const dom = document.createElement('div')
          dom.className = 'cite-card'
          dom.append(...items.map((item) => itemCard(view, item)))
          return { dom }
        }
      }
    },
    { hideOnChange: true }
  )
]
