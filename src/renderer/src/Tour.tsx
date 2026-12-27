import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useOpen } from './Dialog'
import type { Sign } from './editor/review'

/** As in the draft. */
const sign = (kind: Sign) => <i role="img" aria-label={kind === 'warning' ? 'exclamation mark' : 'question mark'} className={`review-sign review-sign-${kind}`} />

/** `at` is a `data-tour` in the window. The menu is opened while the step is shown. */
const STEPS: { at: string; title: string; text: ReactNode; menu?: string }[] = [
  { at: 'draft', title: 'Write here', text: 'Type as in any text editor. The app turns it into LaTeX behind the page, and saves while you write.' },
  { at: 'headings', title: 'Headings', text: 'Pick “Heading” here, and the line with the cursor becomes one. Its number comes by itself.' },
  { at: 'styles', title: 'Bold, italic and more', text: 'Select some words and click a button. Click it again to undo that. The small arrow opens the rest.', menu: 'style-menu' },
  {
    at: 'lists', title: 'Lists', menu: 'list-menu',
    text: 'The first two buttons turn paragraphs into a list. The arrow has letters, Roman numbers and terms. Enter makes the next item, and Tab moves it one level deeper.'
  },
  { at: 'cite', title: 'Cite a paper', text: 'Click this, or type @ in your text, and pick one of your papers. Point at a citation later to see the paper and the page.' },
  {
    at: 'insert', title: 'Images, tables, formulas…', menu: 'insert-menu',
    text: 'Everything a paper needs is in this menu. You can also paste an image, or cells from Excel. Click a formula in the text to change it.'
  },
  { at: 'papers', title: 'Your papers', text: 'Click “Add PDFs” to put in what you have read. The app finds the title and the authors, and makes the reference list for you.' },
  {
    at: 'check', title: 'Get your text checked',
    text: (
      <>
        After a sentence, {sign('citation')} is about a citation and {sign('warning')} is a warning. Click one to see why. “Review” lists them all, and “Analyze”
        gives advice on the whole draft. The app never rewrites your text.
      </>
    )
  },
  { at: 'view', title: 'Text or LaTeX', text: 'Both show the same paper. Click “LaTeX” to see or change the code, and “Text” to come back.' },
  { at: 'export', title: 'Take it with you', menu: 'export-menu', text: 'Get the files for Overleaf, or a Word document with citations that Word understands.' },
  { at: 'settings', title: 'Settings', text: 'Add your AI key and choose a model here. “Show the tour again” is in there too. Next to it is dark mode.' }
]

/** The smallest box around these elements, with a little space. */
function boxAround(elements: Iterable<Element>) {
  const places = [...elements].map((element) => element.getBoundingClientRect()).filter(({ width }) => width > 0)
  if (!places.length) return NOWHERE
  const left = Math.min(...places.map((place) => place.left)) - 6
  const top = Math.min(...places.map((place) => place.top)) - 6
  return {
    left, top,
    width: Math.max(...places.map((place) => place.right)) + 6 - left,
    height: Math.max(...places.map((place) => place.bottom)) + 6 - top
  }
}
const NOWHERE = { left: 0, top: 0, width: 0, height: 0 }

/** Shows what each part of the window does, one at a time. */
export function Tour({ onClose }: { onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [index, setIndex] = useState(0)
  const [spot, setSpot] = useState(NOWHERE)
  /** The same with the open menu. The card goes beside it. */
  const [whole, setWhole] = useState(NOWHERE)
  const step = STEPS[index]
  const isLast = index === STEPS.length - 1
  const next = useRef<HTMLButtonElement>(null)
  useOpen(dialog)
  useEffect(() => next.current!.focus(), [])

  useLayoutEffect(() => {
    const menu = step.menu ? document.getElementById(step.menu) : null
    menu?.showPopover({ source: document.querySelector<HTMLElement>(`[popovertarget="${step.menu}"]`)! })
    const measure = () => {
      const parts = document.querySelectorAll(`[data-tour~="${step.at}"]`)
      setSpot(boxAround(parts))
      setWhole(boxAround([...parts, ...(menu ? [menu] : [])]))
    }
    measure()
    // The toolbar appears a little after the window.
    const watcher = new ResizeObserver(measure)
    watcher.observe(document.body)
    for (const element of document.querySelectorAll('[data-tour]')) watcher.observe(element)
    return () => {
      watcher.disconnect()
      menu?.hidePopover()
    }
  }, [step])

  const go = (by: number) => {
    if (index + by < STEPS.length) return setIndex(Math.max(0, index + by))
    dialog.current!.close()
    document.querySelector<HTMLElement>('.tex-editor .cm-content')?.focus()
  }
  // Pressing a button closes an open menu first, and Esc would do only that.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dialog.current!.close()
      else if (event.key === 'ArrowRight' && !isLast) go(1)
      else if (event.key === 'ArrowLeft') go(-1)
    }
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  }, [index])

  return (
    <dialog ref={dialog} className={`tour ${step.at === 'draft' ? 'inside' : step.menu ? 'menu-open' : ''}`} onClose={onClose} aria-labelledby="tour-title" aria-describedby="tour-text">
      <div className="tour-spot" style={spot} />
      <div className="tour-place" style={whole} />
      <div className="tour-card">
        <div aria-live="polite">
          <h2 id="tour-title">{step.title}</h2>
          <p id="tour-text">{step.text}</p>
        </div>
        <div className="actions">
          <span className="muted">
            {index + 1} of {STEPS.length}
          </span>
          <span className="spacer" />
          {!isLast && <button onClick={() => dialog.current!.close()}>Skip</button>}
          {index > 0 && <button onClick={() => go(-1)}>Back</button>}
          <button ref={next} className="primary" onClick={() => go(1)}>
            {isLast ? 'Start writing' : 'Next'}
          </button>
        </div>
      </div>
    </dialog>
  )
}
