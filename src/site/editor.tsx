/** The app's own editor, for the end of the website. Nothing is saved or sent: there is no server behind it. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Api, Reference, Review } from '../shared/types'
import { Editor } from '../renderer/src/editor/Editor'
import { type Preferences, savePreferences } from '../renderer/src/preferences'
import '../renderer/src/styles.css'
import './editor.css'

/** The same paper as in site/index.html. */
const PAPER = String.raw`\documentclass{article}
\title{An Assistant, Not a Writer}
\author{Research Assistant}
\begin{document}
\maketitle

\section{Introduction}

When a tool offers its own sentences, much of a writer’s work turns into judging them \cite{bhat2026reactive}. Research Assistant never suggests text. It asks, and the author decides.

Writers revise more precisely when each comment points to one place in the text \cite{lou2025anchoredai}. So every remark in the app belongs to one sentence. This makes it better.

\section{Method}

A sentence can be turned into a vector, so that similar meanings lie close together \cite{reimers2019sentence}. The app searches the author’s papers by words and by meaning, and merges the two rankings:
\[ s = \frac{1}{60 + r_{\mathrm{words}}} + \frac{1}{60 + r_{\mathrm{meaning}}} \]
Most researchers check their citations by hand.

\bibliographystyle{plain}
\bibliography{references}
\end{document}
`
const arxiv = (key: string, name: string, title: string, authors: string[], id: string): Reference => (
  { key, name, title, authors, year: name.slice(-4), url: `https://arxiv.org/abs/${id}`, origin: { from: 'web', name: 'arXiv' } }
)
const REFERENCES = [
  arxiv('bhat2026reactive', 'Bhat 2026', 'Reactive Writers: How Co-Writing with AI Changes How We Engage with Ideas', ['Advait Bhat', 'Marianne Aubin Le Quéré', 'Mor Naaman', 'Maurice Jakesch'], '2603.10374'),
  arxiv('lou2025anchoredai', 'Lou 2025', 'AnchoredAI: Contextual Anchoring of AI Comments Improves Writer Agency and Ownership', ['Martin Lou', 'Jackie Crowley', 'Samuel Dodson', 'Dongwook Yoon'], '2509.16128'),
  arxiv('reimers2019sentence', 'Reimers 2019', 'Sentence-BERT: Sentence Embeddings using Siamese BERT-Networks', ['Nils Reimers', 'Iryna Gurevych'], '1908.10084')
]
const NO_REVIEW: Review = { results: {}, ignored: [], unreviewed: [] }
const NONE: never[] = []
const LOOK: Preferences = { theme: 'light', color: 'wine', size: 18, fade: true, center: true, toured: true }

const images = new Map<string, Uint8Array>()
const api: Pick<Api, 'addImage' | 'readImage' | 'saveReview'> = {
  async addImage(_dir, name, bytes) {
    const file = `figures/${images.size + 1}-${name.replace(/[^\w.-]+/g, '-')}`
    images.set(file, bytes)
    return file
  },
  readImage: async (_dir, file) => images.get(file) ?? null,
  saveReview: async () => {}
}
window.api = api as typeof window.api

function Demo() {
  const [latex, setLatex] = useState(false)
  return (
    <Editor
      projectDir="" initialText={PAPER} papers={NONE} references={REFERENCES} deleted={NONE as never} latex={latex} onShowLatex={() => setLatex(true)}
      focus={false} preferences={LOOK} english={null} review={NO_REVIEW} onChange={() => {}} onOpenPaper={() => {}} onAddedWork={() => {}} onReview={() => {}} onReady={() => {}}
    />
  )
}

try {
  savePreferences(LOOK)
} catch {
  // The browser keeps nothing for this page. It looks right without that.
}
createRoot(document.getElementById('root')!).render(<Demo />)

/** Whether something under the mouse can still scroll in this direction. */
function canScroll({ target, deltaY }: WheelEvent): boolean {
  if (document.querySelector('dialog[open], :popover-open')) return true
  for (let element = target as Element | null; element; element = element.parentElement) {
    const { scrollTop, scrollHeight, clientHeight } = element
    if (!/auto|scroll/.test(getComputedStyle(element).overflowY)) continue
    if (deltaY < 0 ? scrollTop > 0 : scrollTop + clientHeight < scrollHeight - 1) return true
  }
  return false
}

// Until the visitor writes, the wheel moves the page around the editor. After that it moves the draft, and stops at its ends.
// Only when the visitor scrolls on after a short rest does the page move again.
const REST_MS = 300
let lastWheel = -Infinity
let isForPage = true
addEventListener('wheel', (event) => {
  if (event.ctrlKey) return
  if (event.timeStamp - lastWheel > REST_MS) isForPage = !document.hasFocus() || !canScroll(event)
  lastWheel = event.timeStamp
  if (!isForPage) return
  event.preventDefault()
  parent.postMessage({ wheel: event.deltaY * [1, 40, innerHeight][event.deltaMode] }, '*')
}, { passive: false })
// After the click, so that nothing moves away under a pressed button.
for (const name of ['pointerup', 'keydown']) addEventListener(name, () => parent.postMessage('used', '*'))
// Escape first closes what is open in the editor.
addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open], :popover-open')) parent.postMessage('done', '*')
})
document.fonts.ready.then(() => requestAnimationFrame(() => parent.postMessage('ready', '*')))
