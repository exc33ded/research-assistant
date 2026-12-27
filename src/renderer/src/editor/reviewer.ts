import { isolateHistory, undoDepth } from '@codemirror/commands'
import { type Text, Transaction } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { compactTitle, isSubtitle } from '../../../shared/title'
import type { Finding, Paper, Reference, Review } from '../../../shared/types'
import { insertCitation } from './latex'
import { addedCitations, citationAdded, type ReviewAction, type ReviewItem, setReview } from './review'
import { headingsOf } from './layout'
import { numbered, type Sentence, splitSentences } from './sentences'

const PAUSE_MS = 3000
/** With more in one request, free models made more mistakes. */
const MAX_SENTENCES = 4
/** About ten requests. A longer draft, such as an imported one, could use up a day's requests when it is opened. */
const MOST_UNASKED = 40

export interface ReviewerState {
  items: ReviewItem[]
  /** Finished sentences that have not been checked. */
  unchecked: number
  checking: boolean
  /** The whole draft is being checked, which the user can stop. */
  everything: boolean
  error: string
  analyzing: boolean
  analysis?: Omit<NonNullable<Review['analysis']>, 'points'> & { points: AdvicePoint[] }
  analysisError: string
}

type SavedPoint = NonNullable<Review['analysis']>['points'][number]
/** `changed` when the sentence is not in the draft any more. */
export type AdvicePoint = SavedPoint & { changed: boolean }

interface Options {
  dir: string
  review: Review
  papers: Paper[]
  references: Reference[]
  onState(state: ReviewerState): void
  onOpen(item: ReviewItem): void
  /** After a work was added to references.bib. */
  onAdded(reference: Reference): void
}

const needsSource = ({ needsCitation, mentions }: Finding) => needsCitation || mentions !== ''

/** The AI may leave out what comes after the colon of a title, or before it. */
const isNamed = (title: string, name: string) => compactTitle(title).startsWith(compactTitle(name)) || isSubtitle(title, name)

/** Decides which sentences to check and when, and turns the answers into citations and marks. */
export class Reviewer {
  private readonly review: Review
  private papers: Paper[]
  private references: Reference[]
  /** Checks run by themselves only when this is on. */
  private auto = false
  /** Sentences that wait until the user asks: those of a long draft that was opened, and those left after a stop. */
  private readonly waiting: Set<string>
  /** Not tried again until the user asks, since every failure uses up a request. */
  private readonly failed = new Set<string>()
  /** Checked before, but new papers may give a better answer. */
  private readonly outdated = new Set<string>()
  /** Sentences with a sure source, until the citation can be added without moving the text the user is writing. */
  private readonly ready = new Set<string>()
  /** Splitting is slow in a long draft, so each version is split once. */
  private split: { doc?: Text; sentences: Sentence[] } = { sentences: [] }
  /** Why a named work is not shown, by the letters of its title. Tried again when the project is opened again. */
  private readonly notFound = new Map<string, string>()
  private lookingUp = false
  /** Works being added, so that pressing twice does nothing. */
  private readonly adding = new Set<string>()
  private everything = false
  private checking = false
  private error = ''
  private analyzing = false
  private analysisError = ''
  private stopped = false
  /** Set while the service accepts no requests. */
  private pause: ReturnType<typeof setTimeout> | undefined
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly view: EditorView,
    private readonly options: Options
  ) {
    this.review = structuredClone(options.review)
    this.papers = options.papers
    this.references = options.references
    this.checkAgain(({ again }) => again === undefined)
    const old = this.unchecked()
    this.waiting = new Set(old.length > MOST_UNASKED ? old.map(({ key }) => key) : [])
  }

  stop() {
    this.stopped = true
    clearTimeout(this.timer)
    clearTimeout(this.pause)
  }

  /** Call when the AI changes too. */
  setAuto(auto: boolean) {
    this.auto = auto
    // Another AI may do what the last one could not.
    this.failed.clear()
    this.error = ''
    if (!auto) this.everything = false
    this.resume()
  }

  private resume() {
    clearTimeout(this.pause)
    this.pause = undefined
    this.wait()
  }

  setPapers(papers: Paper[], references: Reference[]) {
    this.papers = papers
    this.references = references
    this.refresh()
  }

  /** Call when the text changes. */
  wait(ms = PAUSE_MS) {
    clearTimeout(this.timer)
    if (this.stopped) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.run()
    }, ms)
  }

  checkEverything() {
    this.everything = true
    this.failed.clear()
    this.resume()
    void this.run()
  }

  /** The check that is running still finishes. */
  stopEverything() {
    this.everything = false
    for (const { key } of this.unchecked()) this.waiting.add(key)
    this.refresh()
  }

  /** Asks for advice on the selected sentences, or on the whole draft when fewer than two are selected. */
  async analyze() {
    if (this.analyzing) return
    const { doc, selection } = this.view.state
    const all = this.sentences()
    const selected = all.filter(({ from, to }) => selection.main.from <= from && to <= selection.main.to)
    const sentences = selected.length > 1 ? selected : all
    this.analyzing = true
    this.analysisError = ''
    this.refresh()
    try {
      if (sentences.length === 0) throw new Error('Write a finished sentence first.')
      const { understood, points } = await window.api.analyzeDraft(numbered(doc.toString(), sentences), sentences.length)
      this.review.analysis = {
        selection: sentences !== all,
        understood,
        points: points.map(({ kind, advice, sentence }) => {
          const { key, text } = sentences[sentence - 1]
          return { kind, advice, key, text }
        })
      }
      if (!this.stopped) this.save()
    } catch (error) {
      this.analysisError = error instanceof Error ? error.message : String(error)
    }
    this.analyzing = false
    this.refresh()
  }

  /** Without a point, removes all advice. */
  dismissAdvice(point?: SavedPoint) {
    const { analysis } = this.review
    if (!analysis) return
    analysis.points = analysis.points.filter(({ key, advice }) => point && !(key === point.key && advice === point.advice))
    if (!point) delete this.review.analysis
    this.refresh()
    this.save()
  }

  /** New papers may support sentences that had no source before. */
  papersAdded() {
    for (const key of this.checkAgain(({ source }) => !source)) this.waiting.delete(key)
    this.wait(0)
  }

  /** Those of these results that ask for a citation are checked again. */
  private checkAgain(isOld: (finding: Finding) => boolean): string[] {
    const cited = new Set(this.sentences().filter(({ citations }) => citations.length > 0).map(({ key }) => key))
    const old = Object.entries(this.review.results)
      .filter(([key, finding]) => isOld(finding) && needsSource(finding) && !cited.has(key) && !this.review.ignored.includes(`cite|${key}`))
      .map(([key]) => key)
    for (const key of old) this.outdated.add(key)
    return old
  }

  /** The sentence of an item as it is now, since the text may have changed. */
  private find({ key, from }: { key: string; from?: number }): Sentence | undefined {
    const same = this.sentences().filter((sentence) => sentence.key === key)
    return same.find((sentence) => from !== undefined && sentence.from <= from && from <= sentence.to) ?? same[0]
  }

  goTo(item: { key: string; from?: number }) {
    const sentence = this.find(item)
    if (!sentence) return this.refresh()
    this.show(sentence.from, 'center')
  }

  goToHeading(index: number) {
    const heading = headingsOf(this.view.state.doc.toString())[index]
    if (heading) this.show(heading.at, 'start')
  }

  private show(at: number, y: 'start' | 'center') {
    this.view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y, yMargin: 24 }) })
    this.view.focus()
  }

  act(item: ReviewItem, action: ReviewAction) {
    const { review, view } = this
    const reviewed = () => {
      const id = `${item.key}|${item.paper!.citeKey}`
      review.unreviewed = review.unreviewed.filter((other) => other !== id)
    }
    if (action === 'open') return this.options.onOpen(item)
    if (action === 'add') return void this.add(item)
    // Also for other sentences that name it, now and later.
    if (action === 'ignore' && item.kind === 'named') review.ignored.push(`work|${compactTitle(review.results[item.key].mentions)}`)
    if (action === 'ignore') review.ignored.push(`${item.kind === 'unclear' ? 'unclear' : 'cite'}|${item.key}`)
    if (action === 'keep') reviewed()
    if (action === 'cite' || action === 'remove') {
      const sentence = this.find(item)
      if (!sentence) return this.refresh()
      if (action === 'cite') this.cite(sentence, item.reference?.key ?? item.paper!.citeKey)
      else {
        reviewed()
        review.ignored.push(`cite|${item.key}`)
        const { citeKey } = item.paper!
        const cited = sentence.citations.find(({ key }) => key === citeKey)
        if (cited) {
          const { from, to } = cited
          const alone = sentence.citations.filter((c) => c.from === from).length === 1
          // Another key the user added to the same command stays.
          const others = view.state
            .sliceDoc(from, to)
            .replace(/\{([^{}]*)\}$/, (_, keys: string) => `{${keys.split(',').filter((key) => key.trim() !== citeKey).join(',')}}`)
          view.dispatch({
            changes: alone ? { from: this.labelStart(from), to } : { from, to, insert: others },
            annotations: isolateHistory.of('full')
          })
        }
      }
    }
    this.refresh()
    this.save()
  }

  private async add({ work, ...item }: ReviewItem) {
    const id = compactTitle(work!.title)
    if (this.adding.has(id)) return
    this.adding.add(id)
    this.refresh()
    try {
      const reference = await window.api.addWork(this.options.dir, work!)
      if (this.stopped) return
      this.options.onAdded(reference)
      const sentence = this.find(item)
      if (sentence && !sentence.citations.some(({ key }) => key === reference.key)) this.cite(sentence, reference.key)
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error)
    } finally {
      this.adding.delete(id)
    }
    this.refresh()
    this.save()
  }

  /** The title of a work that a sentence names, that is not in the project, and that the user wants to hear about. */
  private missingWork({ key, citations }: Sentence): string {
    const { results, ignored } = this.review
    if (!Object.hasOwn(results, key) || citations.length > 0 || ignored.includes(`cite|${key}`)) return ''
    const { mentions } = results[key]
    const id = compactTitle(mentions)
    const isHere = [...this.papers, ...this.references].some(({ title }) => isNamed(title, mentions))
    return !id || ignored.includes(`work|${id}`) || isHere ? '' : mentions
  }

  /** Looks up the named works, one at a time. */
  private async lookUp() {
    if (this.lookingUp) return
    this.lookingUp = true
    while (!this.stopped) {
      const works = (this.review.works ??= {})
      const isOpen = (title: string) => title && !Object.hasOwn(works, compactTitle(title)) && !this.notFound.has(compactTitle(title))
      const title = this.sentences().map((sentence) => this.missingWork(sentence)).find(isOpen)
      if (!title) break
      try {
        const work = await window.api.findWork(title)
        if (work) works[compactTitle(title)] = work
        else this.notFound.set(compactTitle(title), 'It was not found online either.')
      } catch (error) {
        this.notFound.set(compactTitle(title), error instanceof Error ? error.message : String(error))
      }
      this.refresh()
      this.save()
    }
    this.lookingUp = false
  }

  /** A citation's label also covers the `~` that ties it to the word before. */
  private labelStart(from: number): number {
    return this.view.state.sliceDoc(Math.max(0, from - 1), from) === '~' ? from - 1 : from
  }

  private sentences(): Sentence[] {
    const { doc } = this.view.state
    if (this.split.doc !== doc) this.split = { doc, sentences: splitSentences(doc.toString()) }
    return this.split.sentences
  }

  private save() {
    window.api.saveReview(this.options.dir, this.review).catch(() => {
      // Losing it costs only a repeated check.
    })
  }

  private cite({ stop }: Sentence, citeKey: string) {
    const { view } = this
    view.dispatch({
      changes: insertCitation(view.state.doc.toString(), stop, citeKey),
      annotations: isolateHistory.of('full')
    })
  }

  /** Whether the cursor is in the same paragraph. */
  private isHere({ from, to }: Sentence): boolean {
    const { doc, selection } = this.view.state
    const { head } = selection.main
    return !/\n[ \t]*\n/.test(doc.sliceString(Math.min(head, to), Math.max(head, from)))
  }

  /** While the user types, the paragraph with the cursor is left out. It is checked after the next pause. */
  private next(): Sentence[] {
    const typing = this.timer && !this.everything
    const open = this.unchecked().filter(
      (s) => (this.everything || !this.waiting.has(s.key)) && !this.failed.has(s.key) && !(typing && this.isHere(s))
    )
    const unique = [...new Map(open.filter((s) => s.paragraph === open[0].paragraph).map((s) => [s.key, s])).values()]
    return unique.slice(0, MAX_SENTENCES)
  }

  private unchecked(): Sentence[] {
    return this.sentences().filter((sentence) => this.isUnchecked(sentence))
  }

  private isUnchecked({ key }: Sentence): boolean {
    return !Object.hasOwn(this.review.results, key) || this.outdated.has(key)
  }

  /**
   * One request at a time. Edits made meanwhile are picked up by the next one.
   * Call it when the user ends a paragraph, which then need not wait for a pause.
   */
  async run() {
    if (this.checking) return this.refresh()
    if (this.auto || this.everything) void this.lookUp()
    this.checking = true
    this.error = ''
    try {
      while (!this.stopped && !this.pause && (this.everything || this.auto)) {
        const batch = this.next()
        if (batch.length === 0) {
          this.everything = false
          break
        }
        this.refresh()
        // One problem usually means that the next request would fail too, and failed requests also count.
        if (!(await this.check(batch))) break
      }
    } finally {
      this.checking = false
      this.refresh()
    }
  }

  /** False when it failed. */
  private async check(batch: Sentence[]): Promise<boolean> {
    let findings: Finding[]
    try {
      findings = await window.api.checkSentences(
        this.options.dir,
        batch[0].paragraph,
        batch.map(({ text, citations }) => ({ text, cites: citations.map(({ key }) => key) })),
        !this.everything
      )
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error)
      const { pausedUntil } = await window.api.aiStatus().catch(() => ({ pausedUntil: 0 }))
      if (this.stopped) return false
      if (pausedUntil) this.pause = setTimeout(() => this.resume(), pausedUntil - Date.now())
      else {
        this.everything = false
        for (const { key } of batch) this.failed.add(key)
      }
      return false
    }
    // Another reviewer may have taken over, with newer results.
    if (this.stopped) return false
    batch.forEach(({ key }, i) => {
      this.review.results[key] = findings[i]
      this.outdated.delete(key)
      // Only when an answer arrives, so a citation the user removes does not come back.
      this.ready.add(key)
    })
    this.save()
    this.citeReady()
    void this.lookUp()
    return true
  }

  /** Also true while the user is in a card or in the list, where a button must not change just before it is pressed. */
  private isWriting(): boolean {
    const { activeElement } = this.view.dom.ownerDocument
    return this.view.hasFocus || Boolean(activeElement?.closest('.cm-tooltip, .review'))
  }

  /** Adds the citations that are ready. In the paragraph the user is writing, they would move the text, so there they wait. */
  citeReady() {
    // While an input method composes a character, a change elsewhere could disturb it.
    if (this.stopped || this.ready.size === 0 || this.view.composing) return
    let changed = false
    for (const key of this.ready) {
      const sentence = this.sentences().find((s) => s.key === key)
      // Without it, the user has changed the sentence. An undo may bring it back.
      if (!sentence || (this.isWriting() && this.isHere(sentence))) continue
      this.ready.delete(key)
      const paper = this.surePaper(sentence)
      if (!paper) continue
      this.citeQuietly(sentence, paper.citeKey)
      this.review.unreviewed.push(`${key}|${paper.citeKey}`)
      changed = true
    }
    if (!changed) return
    this.refresh()
    this.save()
  }

  /** The paper to cite without asking the user, if there is one. */
  private surePaper(sentence: Sentence): Paper | undefined {
    const { support, source } = this.review.results[sentence.key]
    const paper = this.papers.find(({ id }) => id === source?.paperId)
    const isDecided = this.review.ignored.includes(`cite|${sentence.key}`)
    return support === 'strong' && paper?.status === 'confirmed' && !isDecided && this.wantsCitation(sentence) ? paper : undefined
  }

  /**
   * Call right after an undo. When it takes back something the user did before a citation was added, and the sentence
   * is not the one the citation was added for any more, the citation goes too. It would end up in another sentence.
   */
  undone() {
    const { state } = this.view
    const depth = undoDepth(state)
    const older = state.field(addedCitations).filter((c) => depth < c.depth && state.sliceDoc(c.from, c.to) === c.text)
    if (this.stopped || older.length === 0) return
    const sentences = this.sentences()
    const lost = older.filter((c) => !sentences.some((s) => s.key === c.key && s.from <= c.from && c.to <= s.to))
    if (lost.length === 0) return
    this.view.dispatch({ changes: lost.map(({ from, to }) => ({ from, to })), annotations: Transaction.addToHistory.of(false) })
    const ids = lost.map(({ key, citeKey }) => `${key}|${citeKey}`)
    this.review.unreviewed = this.review.unreviewed.filter((id) => !ids.includes(id))
    // Redo brings the sentence back, and then the citation should come back too.
    for (const { key } of lost) this.ready.add(key)
    this.refresh()
    this.save()
  }

  /** Undo only takes back what the user did, and the line with the cursor stays where it is on the screen. */
  private citeQuietly({ stop, key }: Sentence, citeKey: string) {
    const { view } = this
    const cursorTop = () => view.coordsAtPos(view.state.selection.main.head)?.top
    const before = cursorTop()
    const change = insertCitation(view.state.doc.toString(), stop, citeKey)
    const added = { from: change.from, to: change.from + change.insert.length, text: change.insert }
    view.dispatch({
      changes: change,
      effects: citationAdded.of({ ...added, key, citeKey, depth: undoDepth(view.state) }),
      annotations: Transaction.addToHistory.of(false)
    })
    const after = cursorTop()
    if (before !== undefined && after !== undefined) view.scrollDOM.scrollTop += after - before
  }

  private wantsCitation(sentence: Sentence, covered = this.covered()): boolean {
    const { needsCitation, mentions } = this.review.results[sentence.key]
    const isIgnored = this.review.ignored.includes(`work|${compactTitle(mentions)}`)
    return sentence.citations.length === 0 && !covered.has(sentence) && (needsCitation || (mentions !== '' && !isIgnored))
  }

  /**
   * Sentences that need no citation of their own: an earlier one cites their source, or asks for it, and the AI says that
   * they only name it or go on about it. Found anew each time, since the earlier citation may have come after the answer.
   */
  private covered(): Set<Sentence> {
    const covered = new Set<Sentence>()
    const titles = new Map([...this.papers.map((p) => [p.citeKey, p.title] as const), ...this.references.map((r) => [r.key, r.title] as const)])
    /** Titles of works that were cited or asked for so far. */
    const known = new Set<string>()
    let before: { paragraph: string; hasSource: boolean } | undefined
    for (const sentence of this.sentences()) {
      const { key, paragraph, citations } = sentence
      const finding = Object.hasOwn(this.review.results, key) ? this.review.results[key] : undefined
      const named = finding?.mentions ?? ''
      const isKnown = compactTitle(named) !== '' && [...known].some((title) => isNamed(title, named))
      const goesOn = finding?.continues && (named === '' || isKnown) && before?.paragraph === paragraph && before.hasSource
      if (citations.length === 0 && finding?.again === false && (isKnown || goesOn)) covered.add(sentence)
      before = { paragraph, hasSource: citations.length > 0 || covered.has(sentence) || (!!finding && needsSource(finding)) }
      if (named && citations.length === 0) known.add(named)
      for (const { key } of citations) if (titles.has(key)) known.add(titles.get(key)!)
    }
    return covered
  }

  /** Shows the current findings in the editor and the list. */
  private refresh() {
    if (this.stopped) return
    const { review } = this
    const items: ReviewItem[] = []
    const sources = []
    const sentences = this.sentences()
    const covered = this.covered()
    for (const sentence of sentences) {
      const { key, from, to, text } = sentence
      if (!Object.hasOwn(review.results, key)) continue
      const { unclear, reason, mentions, support, source } = review.results[key]
      const paper = source && this.papers.find(({ id }) => id === source.paperId)
      const item = { from, to, key, sentence: text }

      if (unclear && !review.ignored.includes(`unclear|${key}`)) items.push({ ...item, kind: 'unclear', message: unclear })
      if (review.ignored.includes(`cite|${key}`)) {
        // The user has decided.
      } else if (support === 'opposite' && paper) {
        items.push({ ...item, kind: 'disputed', message: 'This passage seems to say something else.', paper, source })
      } else if (this.wantsCitation(sentence, covered)) {
        const missing = this.missingWork(sentence)
        const work = missing ? review.works?.[compactTitle(missing)] : undefined
        const reference = mentions ? this.references.find(({ title }) => isNamed(title, mentions)) : undefined
        const message =
          this.ready.has(key) && this.surePaper(sentence)
            ? 'This will be cited when you leave the paragraph.'
            : work
              ? this.adding.has(compactTitle(work.title)) ? 'Adding it…' : ''
              : missing && !paper
                ? `This names “${missing}”, which is not among your papers. ${this.notFound.get(compactTitle(missing)) ?? ''}`.trim()
                : reason
        if (work) items.push({ ...item, kind: 'named', message, work })
        else if (reference) items.push({ ...item, kind: 'known', message: reason, reference })
        else if (paper?.citeKey) items.push({ ...item, kind: 'suggested', message, paper, source })
        else items.push({ ...item, kind: 'uncited', message })
      }
      const cited = paper && sentence.citations.find((c) => c.key === paper.citeKey)
      if (cited) {
        const range = { from: this.labelStart(cited.from), to: cited.to }
        if (source.quote) sources.push({ ...range, citeKey: paper.citeKey, source })
        if (review.unreviewed.includes(`${key}|${paper.citeKey}`)) {
          items.push({ ...item, ...range, kind: 'cited', message: '', paper, source })
        }
      }
    }
    this.view.dispatch({ effects: setReview.of({ items, sources }) })
    const { checking, everything, error, analyzing, analysisError } = this
    const unchecked = sentences.filter((s) => this.isUnchecked(s)).length
    const present = new Set(sentences.map(({ key }) => key))
    const analysis = review.analysis && {
      ...review.analysis,
      points: review.analysis.points.map((point) => ({ ...point, changed: !present.has(point.key) }))
    }
    this.options.onState({ items, unchecked, checking, everything, error, analyzing, analysis, analysisError })
  }
}
