import { defaultKeymap, history, historyKeymap, redo, undo } from '@codemirror/commands'
import { bracketMatching, HighlightStyle, StreamLanguage, syntaxHighlighting } from '@codemirror/language'
import { stex } from '@codemirror/legacy-modes/mode/stex'
import { openSearchPanel, search, searchKeymap } from '@codemirror/search'
import { Compartment, type EditorState, type Transaction } from '@codemirror/state'
import { closeHoverTooltips, EditorView, keymap } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { Paper, Reference, Review, Source } from '../../../shared/types'
import { CodeDialog } from '../CodeDialog'
import { FigureDialog } from '../FigureDialog'
import { FormatBar } from '../FormatBar'
import { FormulaDialog } from '../FormulaDialog'
import { imageUrls } from '../images'
import { LinkDialog } from '../LinkDialog'
import type { Preferences } from '../preferences'
import { ReferenceDialog } from '../ReferenceDialog'
import { TableDialog } from '../TableDialog'
import { citationLabels, type Deleted, libraryDeleted, libraryPapers, libraryReferences } from './citations'
import { citationPicker } from './completion'
import { focusMode } from './focus'
import { type English, languageMarks, spelling } from './grammar'
import { onReviewAction, reviewMarks } from './review'
import { Reviewer, type ReviewerState } from './reviewer'
import { readFigure, readTable, targetsOf } from './floats'
import {
  type CardTarget, type Format, formatAt, type FormulaTarget, linkAt, putCode, putFigure, putFormula, putLink, putReference, putTable, textView
} from './textView'
import './editor.css'

/** The window that is open over the draft. */
type Dialog =
  | { kind: 'formula'; target?: FormulaTarget }
  | { kind: 'figure'; target?: CardTarget; image?: File }
  | { kind: 'table' | 'code'; target?: CardTarget }
  | { kind: 'link' | 'reference' }

const papersSlot = new Compartment()
const spellingSlot = new Compartment()
const viewSlot = new Compartment()
const focusSlot = new Compartment()
const library = (papers: Paper[], references: Reference[], deleted: Deleted) => [libraryPapers.of(papers), libraryReferences.of(references), libraryDeleted.of(deleted)]

const appearance = [
  EditorView.lineWrapping,
  EditorView.contentAttributes.of({ spellcheck: 'false', 'aria-label': 'Paper draft' }),
]

const latexView = [
  StreamLanguage.define(stex),
  syntaxHighlighting(
    HighlightStyle.define([
      { tag: [tags.tagName, tags.bracket, tags.keyword], class: 'tex-command' },
      { tag: tags.comment, class: 'tex-comment' },
    ]),
  ),
  bracketMatching(),
]

export function Editor(props: {
  projectDir: string
  initialText: string
  papers: Paper[]
  references: Reference[]
  deleted: Deleted
  /** Shows the LaTeX itself. */
  latex: boolean
  onShowLatex(): void
  /** Shows only the draft. */
  focus: boolean
  preferences: Preferences
  /** Null turns spelling and grammar marks off. */
  english: English | null
  /** Read once, when the draft is shown. */
  review: Review
  onChange(text: string): void
  onOpenPaper(paper: Paper, source?: Source): void
  /** A work without a PDF is now in references.bib. */
  onAddedWork(reference: Reference): void
  onReview(state: ReviewerState): void
  /** Gives the reviewer of the shown draft. */
  onReady(reviewer: Reviewer): void
}) {
  const { projectDir, initialText, papers, references, deleted, english, latex, focus, preferences } = props
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<EditorView>(null)
  const changed = useEffectEvent((text: string) => props.onChange(text))
  const reviewer = useRef<Reviewer>(null)
  const openPaper = useEffectEvent((paper: Paper, source?: Source) => {
    // The card would stay in front of the quote in the PDF.
    editor.current!.dispatch({ effects: closeHoverTooltips })
    props.onOpenPaper(paper, source)
  })
  const added = useEffectEvent((reference: Reference) => props.onAddedWork(reference))
  const reviewed = useEffectEvent((state: ReviewerState) => props.onReview(state))
  const ready = useEffectEvent((made: Reviewer) => props.onReady(made))
  const showLatex = useEffectEvent(() => props.onShowLatex())
  const [format, setFormat] = useState<Format | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [findImage] = useState(() => imageUrls(projectDir))
  const [viewOf] = useState(() => (latex: boolean) =>
    latex
      ? latexView
      : textView({
          onFormula: (target) => setDialog({ kind: 'formula', target }),
          onCard: (target) => setDialog({ kind: target.kind, target }),
          onLink: () => setDialog({ kind: 'link' }),
          onImage: (image) => setDialog({ kind: 'figure', image }),
          findImage,
          onShowLatex(at) {
            editor.current!.dispatch({ selection: { anchor: at } })
            showLatex()
          }
        })
  )

  useEffect(() => {
    // CodeMirror keeps lines without their endings, so a Windows file needs its own put back.
    const windowsFile = initialText.includes('\r\n')
    // The editor cannot be changed during an update.
    const citeSoon = () => setTimeout(() => reviewer.current!.citeReady())
    const view = new EditorView({
      parent: host.current!,
      dispatchTransactions(transactions, view) {
        view.update(transactions)
        // At once, so that another undo cannot come first.
        if (transactions.some((tr) => tr.isUserEvent('undo'))) reviewer.current!.undone()
      },
      doc: initialText,
      extensions: [
        papersSlot.of(library(papers, references, deleted)),
        citationLabels((paper, source) => openPaper(paper, source)),
        spellingSlot.of(spelling.of(english)),
        languageMarks,
        reviewMarks,
        onReviewAction.of((item, action) => reviewer.current!.act(item, action)),
        citationPicker,
        viewSlot.of(viewOf(latex)),
        focusSlot.of([]),
        history(),
        search({ top: true }),
        keymap.of([...searchKeymap, ...historyKeymap, ...defaultKeymap]),
        appearance,
        EditorView.updateListener.of((update) => {
          // Only a different format draws the buttons again.
          setFormat((old) => {
            const next = formatAt(update.state)
            return JSON.stringify(next) === JSON.stringify(old) ? old : next
          })
          if (!update.docChanged) {
            if (update.selectionSet) citeSoon()
            return
          }
          const text = update.state.doc.toString()
          changed(windowsFile ? text.replaceAll('\n', '\r\n') : text)
          reviewer.current!.wait()
          let newLine = false
          update.changes.iterChanges((_fromA, _toA, _fromB, _toB, inserted) => (newLine ||= inserted.lines > 1))
          if (!newLine) return
          citeSoon()
          setTimeout(() => reviewer.current!.run())
        }),
      ],
    })
    editor.current = view
    const made = new Reviewer(view, {
      dir: projectDir,
      review: props.review,
      papers,
      references,
      onState: (state) => reviewed(state),
      onOpen: (item) => openPaper(item.paper!, item.source),
      onAdded: (reference) => added(reference),
    })
    reviewer.current = made
    ready(made)
    document.addEventListener('focusout', citeSoon)
    return () => {
      document.removeEventListener('focusout', citeSoon)
      made.stop()
      view.destroy()
    }
  }, [projectDir])

  useEffect(() => {
    editor.current!.dispatch({ effects: papersSlot.reconfigure(library(papers, references, deleted)) })
    reviewer.current!.setPapers(papers, references)
  }, [papers, references, deleted, projectDir])

  useEffect(() => {
    editor.current!.dispatch({ effects: spellingSlot.reconfigure(spelling.of(english)) })
  }, [english])

  const { fade, center, size } = preferences
  useEffect(() => {
    const view = editor.current!
    view.dispatch({ effects: focusSlot.reconfigure(focus ? focusMode(fade, center) : []) })
    if (focus) view.focus()
  }, [focus, fade, center, projectDir])

  // The editor cannot see that the letters have changed.
  useEffect(() => editor.current!.requestMeasure(), [size])

  const shownLatex = useRef(latex)
  useEffect(() => {
    if (shownLatex.current === latex) return
    shownLatex.current = latex
    const view = editor.current!
    view.dispatch({ effects: viewSlot.reconfigure(viewOf(latex)) })
    view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: 'center' }) })
    view.focus()
  }, [latex, projectDir])

  /** Makes the change that was chosen in a window. */
  const put = (make: (state: EditorState) => Transaction) => {
    editor.current!.dispatch(make(editor.current!.state))
    // The window closes right after this, and the browser then puts the cursor at the start of the line. Its close event comes
    // too late for a key that is pressed at once.
    queueMicrotask(() => editor.current!.focus())
  }
  const close = () => {
    setDialog(null)
    editor.current!.focus()
  }
  const target = dialog && 'target' in dialog ? dialog.target : undefined

  return (
    <div className="editor">
      {format && (
        <FormatBar
          format={format}
          run={(command) => {
            command(editor.current!)
            editor.current!.focus()
          }}
          type={(text) => {
            const view = editor.current!
            view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.type', scrollIntoView: true })
            view.focus()
          }}
          onInsert={(kind) => setDialog({ kind })}
          onUndo={() => undo(editor.current!)}
          onRedo={() => redo(editor.current!)}
          onFind={() => openSearchPanel(editor.current!)}
          onCite={() => {
            const view = editor.current!
            const { head } = view.state.selection.main
            const insert = /[\p{L}\p{N}_\\@]$/u.test(view.state.sliceDoc(Math.max(0, head - 1), head)) ? ' @' : '@'
            view.focus()
            view.dispatch({ changes: { from: head, insert }, selection: { anchor: head + insert.length }, userEvent: 'input.type' })
          }}
        />
      )}
      <div className="tex-editor" data-tour="draft" ref={host} />
      {dialog?.kind === 'formula' && (
        <FormulaDialog target={dialog.target} onSave={(source, display) => put((state) => putFormula(state, source, display, dialog.target))} onClose={close} />
      )}
      {dialog?.kind === 'figure' && (
        <FigureDialog
          dir={projectDir}
          figure={target ? readFigure((target as CardTarget).source)! : undefined}
          image={dialog.image}
          findImage={findImage}
          onSave={(figure) => put((state) => putFigure(state, figure, dialog.target))}
          onClose={close}
        />
      )}
      {dialog?.kind === 'table' && (
        <TableDialog
          table={dialog.target && readTable(dialog.target.source)!}
          onSave={(table) => put((state) => putTable(state, table, dialog.target))}
          onClose={close}
        />
      )}
      {dialog?.kind === 'code' && (
        <CodeDialog
          code={dialog.target?.source.replace(/^\\begin\{verbatim\}\n?|\n?\\end\{verbatim\}$/g, '')}
          onSave={(code) => put((state) => putCode(state, code, dialog.target))}
          onClose={close}
        />
      )}
      {dialog?.kind === 'link' && <LinkDialog link={linkAt(editor.current!.state)} onSave={(link) => put((state) => putLink(state, link))} onClose={close} />}
      {dialog?.kind === 'reference' && (
        <ReferenceDialog
          targets={targetsOf(editor.current!.state.doc.toString())}
          onChoose={(chosen) => put((state) => putReference(state, chosen))}
          onClose={close}
        />
      )}
    </div>
  )
}
