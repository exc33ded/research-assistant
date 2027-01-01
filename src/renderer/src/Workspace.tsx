import { type DragEvent, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import type { AddedPdfs, AiStatus, BibCandidate, ExportFormat, Paper, PdfFile, Project, Reference, Source, ZoteroOther } from '../../shared/types'
import { ReviewPanel } from './ReviewPanel'
import { ENGLISH, type English } from './editor/grammar'
import type { Reviewer, ReviewerState } from './editor/reviewer'
import { headingsOf } from './editor/layout'
import { citedTimes, type Deleted, shortName } from './editor/citations'
import { findCitations } from './editor/latex'
import { Editor } from './editor/Editor'
import { folderInAddress, folderOf, putInAddress } from './address'
import { errorText } from './errors'
import { Icon } from './Icon'
import { Legend } from './Legend'
import { Dialog } from './Dialog'
import { FindOnline } from './FindOnline'
import { PaperDialog } from './PaperDialog'
import { extractPdf } from './pdf/extract'
import { PdfViewer } from './pdf/PdfViewer'
import { type PreferenceProps, ThemeButton } from './preferences'
import { CitedTimes, citedWarning, isFound, PaperBox, References, shortAuthors } from './References'
import { Settings, type SettingsPart } from './Settings'
import { Tour } from './Tour'

/** Also shown while the user still chooses files, so it does not open the side bar. */
const COPYING = 'Copying your PDFs into the project'
const SAVE_DELAY = 800
const ZOTERO_DELAY = 2000

const NO_REVIEW: ReviewerState = {
  items: [], unchecked: 0, checking: false, everything: false, error: '', analyzing: false, analysisError: ''
}

const EXPORTS: { format: ExportFormat; name: string; about: string }[] = [
  { format: 'overleaf', name: 'For Overleaf', about: 'paper.tex, references.bib and your images' },
  { format: 'ieee', name: 'Word, IEEE style', about: 'Numbered citations, like [1]' },
  { format: 'apa', name: 'Word, APA style', about: 'Author and year. Word’s own APA is the 6th edition.' }
]

const OFF = 'Off'

/** Until the user chooses, follows the language of their browser. */
function readEnglish(): English | null {
  const saved = localStorage.getItem('english')
  if (saved === OFF) return null
  if (saved && Object.hasOwn(ENGLISH, saved)) return saved as English
  const byRegion: Record<string, English> = { 'en-GB': 'British', 'en-IN': 'Indian', 'en-AU': 'Australian', 'en-CA': 'Canadian' }
  return byRegion[navigator.language] ?? 'American'
}

export function Workspace({ initial, onClose, ...look }: PreferenceProps & { initial: Project; onClose(): void }) {
  const [project, setProject] = useState(initial)
  const [ai, setAi] = useState<AiStatus | null>(null)
  const [settings, setSettings] = useState<SettingsPart | null>(null)
  const [aiHint, setAiHint] = useState(() => localStorage.getItem('ai-hint') !== OFF)
  /** What the user wanted from the AI before it was set up. */
  const wanted = useRef<() => void>(undefined)
  const [focus, setFocus] = useState(false)
  const [touring, setTouring] = useState(!look.preferences.toured)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [review, setReview] = useState<ReviewerState>(NO_REVIEW)
  const [english, setEnglish] = useState(readEnglish)
  const [latex, setLatex] = useState(() => localStorage.getItem('view') === 'latex')
  /** The papers that are being prepared for search, and how many of them are ready. */
  const [indexing, setIndexing] = useState<{ done: number; ids: string[] } | null>(null)
  /** `again`: papers were added since the last look at what is left to prepare. */
  const preparing = useRef({ running: false, again: false, added: false })
  const reviewer = useRef<Reviewer>(null)
  const [draftVersion, setDraftVersion] = useState(0)
  const [papers, setPapers] = useState(initial.papers)
  const [words, setWords] = useState(() => countWords(initial.tex))
  const [headings, setHeadings] = useState(() => headingsOf(initial.tex))
  const [cited, setCited] = useState(() => citedTimes(findCitations(initial.tex)))
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'failed'>('saved')
  const [notice, setNotice] = useState('')
  const [adding, setAdding] = useState('')
  const [sideHidden, setSideHidden] = useState(() => localStorage.getItem('side-bar') === OFF)
  const [editing, setEditing] = useState<Paper | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [unwanted, setUnwanted] = useState<Reference | null>(null)
  const [query, setQuery] = useState('')
  const [finding, setFinding] = useState(false)
  const [deleted, setDeleted] = useState<Deleted>(() => JSON.parse(localStorage.getItem(`deleted ${initial.dir}`) ?? '{}'))
  const [conflict, setConflict] = useState(false)
  /** How many references may be in Zotero already. */
  const [doubts, setDoubts] = useState(0)
  const [viewer, setViewer] = useState<{ paper: Paper; source?: Source; bytes: Uint8Array } | null>(null)

  const { dir } = project
  const text = useRef(initial.tex)
  /** What paper.tex may hold: the last confirmed text, plus any whose save has not been confirmed. */
  const onDisk = useRef([initial.tex])
  const active = useRef<Promise<void>>(undefined)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  // One save at a time, and the first must start at once: closing the tab gives no second chance.
  const flush = useCallback((): Promise<void> => {
    clearTimeout(timer.current)
    if (active.current) return active.current.catch(() => {}).then(flush)
    const tex = text.current
    const known = onDisk.current
    if (known.length === 1 && known[0] === tex) return Promise.resolve()

    const save = async () => {
      setSaveState('saving')
      let saved: boolean
      try {
        onDisk.current = [...new Set([...known, tex])]
        saved = await window.api.saveTex(dir, tex, known)
      } catch (e) {
        setSaveState('failed')
        setNotice(`Your draft could not be saved: ${errorText(e)}`)
        throw e
      }
      if (!saved) {
        onDisk.current = known
        setSaveState('failed')
        setConflict(true)
        throw new Error('This draft was changed in another tab or program. Choose which version to keep.')
      }
      onDisk.current = [tex]
      setConflict(false)
      setSaveState(text.current === tex ? 'saved' : 'saving')
    }
    active.current = save().finally(() => (active.current = undefined))
    return active.current
  }, [dir])

  useEffect(() => window.api.onBeforeClose(flush), [flush])
  useEffect(() => () => clearTimeout(timer.current), [])

  const onChange = useCallback(
    (tex: string) => {
      text.current = tex
      setSaveState('saving')
      clearTimeout(timer.current)
      timer.current = setTimeout(() => {
        setWords(countWords(text.current))
        setHeadings(headingsOf(text.current))
        setCited(citedTimes(findCitations(text.current)))
        flush().catch(() => {})
      }, SAVE_DELAY)
    },
    [flush]
  )

  // The number of requests used changes with every check.
  useEffect(() => {
    window.api.aiStatus().then(setAi, (e) => setNotice(errorText(e)))
  }, [review.checking, review.analyzing])
  // Another tab may have changed the settings.
  useEffect(() => {
    const look = () => void window.api.aiStatus().then(setAi, () => {})
    window.addEventListener('focus', look)
    return () => window.removeEventListener('focus', look)
  }, [])

  const aiReady = !!ai?.isReady
  /** The first time, the user sees what is sent and who may keep it. */
  const withAi = (action: () => void) => {
    if (aiReady) return action()
    wanted.current = action
    setSettings('ai')
  }
  const auto = aiReady && ai.settings.auto
  const whichAi = JSON.stringify(ai && [ai.settings, ai.keys])
  useEffect(() => reviewer.current!.setAuto(auto), [auto, whichAi, draftVersion])

  const showLatex = (next: boolean) => {
    localStorage.setItem('view', next ? 'latex' : 'text')
    setLatex(next)
  }

  /** Prepares papers for search by meaning, then looks again for sources that were not found before. */
  const preparePapers = useCallback(
    async (added: boolean) => {
      const state = preparing.current
      state.again = true
      state.added ||= added
      if (state.running) return
      state.running = true
      try {
        while (state.again) {
          state.again = false
          const ids = await window.api.papersToIndex(dir)
          for (const [done, id] of ids.entries()) {
            setIndexing({ done, ids })
            await window.api.indexPaper(dir, id)
          }
        }
      } catch (e) {
        setNotice(`Your papers can only be searched by exact words for now: ${errorText(e)}`)
      }
      state.running = false
      setIndexing(null)
      if (!state.added) return
      state.added = false
      reviewer.current?.papersAdded()
    },
    [dir]
  )
  useEffect(() => void preparePapers(false), [preparePapers])

  // Also when the user comes back to the window, perhaps from opening Zotero.
  const works = JSON.stringify([papers.map((p) => p.status === 'confirmed' && [p.citeKey, p.title]), project.references.map(({ key }) => key)])
  useEffect(() => {
    const sync = () =>
      void window.api.syncZotero(dir).then(
        (report) => {
          if (!report) return
          setDoubts(report.doubts.length)
          if (report.problems.length) setNotice(`Not everything could be added to Zotero: ${report.problems.join('; ')}`)
        },
        (e) => setNotice(errorText(e))
      )
    // Papers often come one after another.
    const wait = setTimeout(sync, ZOTERO_DELAY)
    window.addEventListener('focus', sync)
    return () => {
      clearTimeout(wait)
      window.removeEventListener('focus', sync)
    }
  }, [dir, works])

  async function attempt(action: () => Promise<void>) {
    setNotice('')
    try {
      await action()
    } catch (e) {
      setNotice(errorText(e))
    }
  }

  /** Shows another version of the draft, which paper.tex already holds. */
  function showDraft(next: Project) {
    clearTimeout(timer.current)
    text.current = next.tex
    onDisk.current = [next.tex]
    setProject(next)
    setPapers(next.papers)
    setWords(countWords(next.tex))
    setHeadings(headingsOf(next.tex))
    setCited(citedTimes(findCitations(next.tex)))
    setSaveState('saved')
    setConflict(false)
    setDraftVersion((v) => v + 1)
  }

  const keepMine = () =>
    attempt(async () => {
      const other = await window.api.openProject(dir)
      if (!other) return
      await window.api.keepCopy(dir, other.tex)
      onDisk.current = [other.tex]
      await flush()
      setNotice('Your version was kept. The other one is in the project’s .assistant/backups folder.')
    })

  const keepOther = () =>
    attempt(async () => {
      const mine = text.current
      const other = await window.api.openProject(dir)
      if (!other) return
      await window.api.keepCopy(dir, mine)
      showDraft(other)
      setNotice('The other version was opened. Yours is in the project’s .assistant/backups folder.')
    })

  /** Reads a PDF, looks it up and saves it. A PDF that cannot be read is still listed, so it can be fixed or removed. */
  async function addPdf(pdf: PdfFile, known?: Omit<BibCandidate, 'source'>): Promise<{ paper: Paper; problem?: string }> {
    let problem: string | undefined
    // Only now, or a hundred PDFs would be in memory at once.
    const bytes = await window.api.readPdf(dir, pdf.file)
    const extracted = await extractPdf(bytes, pdf.id).catch((e) => {
      const locked = e instanceof Error && e.name === 'PasswordException'
      problem = locked ? `${pdf.file} is password-protected` : `${pdf.file} is damaged or not a real PDF`
      return { passages: [], firstPagesText: '', metadataTitle: '', pageCount: 0, searchable: false }
    })
    const found = known || problem
      ? known
      : await window.api.identify(extracted.firstPagesText, extracted.metadataTitle).catch((e) => {
          problem = `${pdf.file} was added but not looked up (${errorText(e)})`
          return null
        })
    const paper = await window.api.savePaper(
      dir,
      {
        id: pdf.id,
        file: pdf.file,
        citeKey: '',
        title: found?.title ?? pdf.file.replace(/\.pdf$/i, ''),
        authors: found?.authors ?? [],
        year: found?.year ?? '',
        bibtex: found?.bibtex ?? '',
        status: found ? (found.confident ? 'confirmed' : 'needs-confirmation') : 'unidentified',
        searchable: extracted.searchable,
        pageCount: extracted.pageCount
      },
      extracted.passages
    )
    return { paper, problem }
  }

  const addPdfs = (dropped?: File[]) =>
    attempt(async () => {
      setAdding(COPYING)
      const { added: files, failed }: AddedPdfs = dropped ? { added: [], failed: [] } : await window.api.addPdfs(dir)
      for (const [i, file] of (dropped ?? []).entries()) {
        setAdding(`Copying ${i + 1} of ${dropped!.length}: ${file.name}`)
        const copied = await window.api.addPdfs(dir, [{ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }])
        files.push(...copied.added)
        failed.push(...copied.failed)
      }
      const problems = failed.map((message) => `not added: ${message}`)
      for (const [i, pdf] of files.entries()) {
        setAdding(`Reading ${i + 1} of ${files.length}: ${pdf.file}`)
        try {
          const { paper, problem } = await addPdf(pdf)
          if (problem) problems.push(problem)
          setPapers((all) => [...all.filter((p) => p.id !== paper.id), paper])
          // Looking papers up is mostly waiting, so the first ones are prepared meanwhile.
          void preparePapers(false)
        } catch (e) {
          problems.push(`not added: ${pdf.file} (${errorText(e)})`)
        }
      }
      setAdding('')
      if (files.length) void preparePapers(true)
      if (problems.length) setNotice(`Some PDFs need attention: ${problems.join('; ')}. Use “Add details” on a listed paper to try again.`)
    }).finally(() => setAdding(''))

  const bringFromZotero = (others: ZoteroOther[]) =>
    attempt(async () => {
      const problems: string[] = []
      for (const [i, { key, title }] of others.entries()) {
        setAdding(`Bringing ${i + 1} of ${others.length} from Zotero: ${title}`)
        try {
          const { reference, pdf, isPdfMissing } = await window.api.bringFromZotero(dir, key)
          if (isPdfMissing) problems.push(`${title} came without its PDF, which is not on this computer. Open it once in Zotero, then add the PDF here`)
          if (!reference) continue
          if (!pdf) {
            addedWork(reference)
            continue
          }
          const { paper, problem } = await addPdf(pdf, { ...reference, confident: true })
          if (problem) problems.push(problem)
          setPapers((all) => [...all.filter((p) => p.id !== paper.id), paper])
          // The paper has taken over its entry.
          setProject((p) => ({ ...p, references: p.references.filter(({ key }) => key !== paper.citeKey) }))
          void preparePapers(false)
        } catch (e) {
          problems.push(`${title}: ${errorText(e)}`)
        }
      }
      void preparePapers(true)
      if (problems.length) setNotice(`Some papers need attention: ${problems.join('; ')}.`)
    }).finally(() => setAdding(''))

  /** PDFs are papers, wherever they are dropped. The browser would open them instead of the app. */
  async function dropped(event: DragEvent) {
    const files = [...event.dataTransfer.files]
    if (files.length) event.preventDefault()
    const pdfs = files.filter((file) => file.type === 'application/pdf')
    if (pdfs.length && !adding) void addPdfs(pdfs)
  }

  const openPaper = useCallback(
    async (paper: Paper, source?: Source) => {
      try {
        setViewer({ paper, source, bytes: await window.api.readPdf(dir, paper.file) })
      } catch (e) {
        setNotice(errorText(e))
      }
    },
    [dir]
  )

  const savePaper = async (paper: Paper) => {
    const saved = await window.api.savePaper(dir, paper)
    setPapers((all) => all.map((p) => (p.id === saved.id ? saved : p)))
    // Only confirmed papers are searched.
    if (papers.find((p) => p.id === saved.id)?.status !== 'confirmed') void preparePapers(true)
  }

  const lookUpAgain = async (paper: Paper) => {
    const { paper: next, problem } = await addPdf(paper)
    setPapers((all) => all.map((p) => (p.id === next.id ? next : p)))
    if (problem) throw new Error(`${problem}.`)
    if (next.status === 'unidentified') throw new Error('No online record was found for this PDF.')
    setEditing(next)
  }

  /** Its citations stay in the draft, and then say what is gone. */
  const remember = (key: string, name: string, title: string) => {
    if (!key) return
    const next = { ...deleted, [key]: { name, title } }
    localStorage.setItem(`deleted ${dir}`, JSON.stringify(next))
    setDeleted(next)
  }

  const removePaper = async (paper: Paper) => {
    await window.api.removePaper(dir, paper.id)
    remember(paper.citeKey, shortName(paper), paper.title)
    setPapers((all) => all.filter((p) => p.id !== paper.id))
    // Its entry left references.bib too, even if the user had written it.
    setProject((p) => ({ ...p, references: p.references.filter(({ key }) => key !== paper.citeKey) }))
    if (viewer?.paper.id === paper.id) setViewer(null)
  }

  const addedWork = (added: Reference) =>
    setProject((p) => (p.references.some(({ key }) => key === added.key) ? p : { ...p, references: [...p.references, added] }))

  const removeReference = ({ key, name, title }: Reference) =>
    attempt(async () => {
      await window.api.removeReference(dir, key)
      remember(key, name, title)
      setProject((p) => ({ ...p, references: p.references.filter((other) => other.key !== key) }))
    })

  const importDraft = () =>
    attempt(async () => {
      await flush()
      const imported = await window.api.importDraft(dir)
      if (!imported) return
      showDraft(imported.project)
      setNotice(['Draft imported. Your previous draft is in the project’s .assistant/backups folder.', ...imported.notes].join(' '))
    })

  const exportDraft = (format: ExportFormat) =>
    attempt(async () => {
      await flush()
      const exported = await window.api.exportDraft(dir, format)
      if (!exported) return
      const { path, notes } = exported
      const what = format === 'overleaf' ? 'paper.tex, references.bib and its images' : 'a Word document'
      setNotice([`Exported ${what} to ${path}`, ...(notes.length ? ['Please check:', ...notes.map((note) => `• ${note}`)] : [])].join('\n'))
    })

  const close = () =>
    attempt(async () => {
      try {
        await flush()
      } catch (e) {
        // The draft stays open, so the address must say so again.
        putInAddress(dir)
        throw e
      }
      onClose()
    })
  // The Back button of the browser, or another address.
  const leave = useEffectEvent(() => {
    if (folderInAddress() !== folderOf(dir)) void close()
  })
  useEffect(() => {
    const go = () => leave()
    window.addEventListener('hashchange', go)
    return () => window.removeEventListener('hashchange', go)
  }, [])

  /** The tour shows what is in the side bar, and so does a PDF that is being added. */
  const slim = sideHidden && !touring && (!adding || adding === COPYING)
  const showSide = (show: boolean) => {
    localStorage.setItem('side-bar', show ? '' : OFF)
    setSideHidden(!show)
  }

  // The state above changes while the user types. Without this, the long lists would be drawn again each time.
  const paperList = useMemo(
    () => {
      const found = papers.filter((paper) => isFound(query, paper, paper.citeKey))
      if (query && found.length === 0) return <p className="muted">No match here.</p>
      return (
        <ul className="papers">
          {found.map((paper) => (
            <li key={paper.id}>
              <button className="paper" onClick={() => openPaper(paper)} title={paper.file}>
                <strong>{paper.title}</strong>
                <span>{[shortAuthors(paper.authors), paper.year].filter(Boolean).join(', ')}</span>
              </button>
              {paper.status !== 'confirmed' ? (
                <button
                  className="chip warn"
                  onClick={() => setEditing(paper)}
                  aria-label={`${paper.status === 'unidentified' ? 'Add details' : 'Check details'} of ${paper.title}`}
                >
                  {paper.status === 'unidentified' ? 'Add details' : 'Check details'}
                </button>
              ) : (
                <button className="chip" onClick={() => setEditing(paper)} aria-label={`Details of ${paper.title}`}>
                  Details
                </button>
              )}
              <button
                className="chip danger-text"
                aria-label={`Delete ${paper.title}`}
                onClick={() => {
                  setDeleting(true)
                  setEditing(paper)
                }}
              >
                Delete
              </button>
              {(indexing?.ids.indexOf(paper.id) ?? -1) >= (indexing?.done ?? 0) && (
                <span className="chip busy">{indexing!.ids[indexing!.done] === paper.id ? 'Preparing…' : 'Waiting'}</span>
              )}
              {!paper.searchable && <span className="chip warn">No readable text</span>}
              {paper.citeKey && <CitedTimes times={cited.get(paper.citeKey)} />}
            </li>
          ))}
        </ul>
      )
    },
    [papers, openPaper, cited, query, indexing]
  )
  const referenceList = useMemo(
    () => <References references={project.references} cited={cited} query={query} onDelete={setUnwanted} onFind={() => setFinding(true)} />,
    [project.references, cited, query]
  )
  const reviewPanel = useMemo(
    () => (
      <ReviewPanel
        ai={ai}
        state={review}
        english={english}
        onEnglish={(next) => {
          localStorage.setItem('english', next ?? OFF)
          setEnglish(next)
        }}
        onAction={(item, action) => reviewer.current!.act(item, action)}
        onGoTo={(item) => reviewer.current!.goTo(item)}
        onDismissAdvice={(point) => reviewer.current!.dismissAdvice(point)}
        onStop={() => reviewer.current!.stopEverything()}
        onCheckAll={() => reviewer.current!.checkEverything()}
        onAi={setAi}
        onSettings={() => setSettings('ai')}
        onClose={() => setReviewOpen(false)}
      />
    ),
    [ai, review, english]
  )

  return (
    <div
      onDragOver={(event) => event.dataTransfer.types.includes('Files') && event.preventDefault()}
      onDrop={dropped}
      className={`workspace ${focus ? 'focused' : viewer ? 'with-viewer' : reviewOpen ? 'with-review' : ''} ${slim ? 'slim' : ''}`}
      onKeyDown={(event) => {
        // Unless it has just closed something, such as the list of papers to cite.
        if (focus && event.key === 'Escape' && !event.defaultPrevented) setFocus(false)
      }}
    >
      <aside aria-label="Papers">
        <div className="section-head">
          {!slim && (
            <button className="back" onClick={close}>
              ← All projects
            </button>
          )}
          <button
            className="side-toggle"
            aria-expanded={!slim}
            aria-label={slim ? 'Open the side bar' : 'Side bar'}
            title={slim ? 'Open the side bar' : 'Make the side bar small'}
            onClick={() => showSide(slim)}
          >
            <Icon path="M2 3h12v10H2ZM6 3v10" />
            {slim && 'Open'}
          </button>
        </div>
        {slim && (
          <div className="rail">
            <button title="All projects" onClick={close}>
              <Icon path="M7 3.5 2.5 8 7 12.5M2.5 8h11" />
              Projects
            </button>
            <button title="Open the side bar with your papers, references and headings" onClick={() => showSide(true)}>
              <Icon path="M4 2h5l3 3v9H4ZM9 2v3h3" />
              Papers {papers.length || ''}
            </button>
            <button title="You can also drop PDFs on this window" onClick={() => addPdfs()}>
              <Icon path="M8 3v10M3 8h10" />
              Add PDFs
            </button>
            <button title="Import draft" onClick={importDraft}>
              <Icon path="M8 2v8M5 7l3 3 3-3M2.5 11v2.5h11V11" />
              Import
            </button>
            <button onClick={() => setSettings('writing')}>
              <Icon path="M2 5h6M12 5h2M2 11h2M8 11h6M8 5a2 2 0 1 0 4 0a2 2 0 1 0-4 0M4 11a2 2 0 1 0 4 0a2 2 0 1 0-4 0" />
              Settings
            </button>
            <ThemeButton {...look} small />
          </div>
        )}
        <div className="aside-inside" hidden={slim}>
          <h1>{project.name}</h1>
          {headings.length > 1 && (
            <nav aria-label="Outline">
              <ul className="outline">
                {headings.map(({ title, level }, i) => (
                  <li key={i} style={{ paddingLeft: level * 14 }}>
                    <button onClick={() => reviewer.current!.goToHeading(i)}>{title || 'Heading without text'}</button>
                  </li>
                ))}
              </ul>
            </nav>
          )}
          {papers.length + project.references.length > 0 && (
            <input
              type="search"
              className="paper-search"
              placeholder="Search your papers"
              aria-label="Search your papers"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
          <div data-tour="papers">
            <PaperBox
              name="On this computer"
              count={papers.length}
              action={
                <button onClick={() => addPdfs()} disabled={!!adding} title="You can also drop PDFs on this window">
                  Add PDFs
                </button>
              }
            >
              {(adding || (indexing && papers.length > 0)) && (
                <div className="working">
                  <p role="status">
                    {adding || `Preparing ${indexing!.done + 1} of ${indexing!.ids.length} for search: ${papers.find(({ id }) => id === indexing!.ids[indexing!.done])?.title ?? ''}`}
                  </p>
                  <span className="bar" />
                  <p className="muted">You can keep writing.</p>
                </div>
              )}
              {papers.length === 0 && !adding ? (
                <p className="muted">Add the PDFs you want to cite. Then type @ in your draft to pick one.</p>
              ) : (
                paperList
              )}
            </PaperBox>
          </div>
          {referenceList}
          {doubts > 0 && (
            <button className="doubt" onClick={() => setSettings('zotero')}>
              Zotero: {doubts} {doubts === 1 ? 'paper needs' : 'papers need'} your decision
            </button>
          )}
          <div className="app-actions" data-tour="settings">
            <button onClick={importDraft}>Import draft</button>
            <button onClick={() => setSettings('writing')}>Settings</button>
            <ThemeButton {...look} />
          </div>
        </div>
      </aside>

      <section className="draft" aria-label="Draft">
        <div className="toolbar">
          <span role="status" className={saveState === 'failed' ? 'error' : 'muted'}>
            {{ saved: 'Saved', saving: 'Saving…', failed: 'Not saved' }[saveState]}
          </span>
          <span className="muted">{words.toLocaleString()} words</span>
          <span className="spacer" />
          <Legend />
          <button title="Shows only your text, without marks. Press Esc to leave." onClick={() => setFocus(true)}>
            Focus
          </button>
          <div className="switch" data-tour="view" role="group" aria-label="View">
            <button aria-pressed={!latex} title="Shows the paper as you write it" onClick={() => showLatex(false)}>
              Text
            </button>
            <button aria-pressed={latex} title="Shows the LaTeX that the paper is made of" onClick={() => showLatex(true)}>
              LaTeX
            </button>
          </div>
          <button
            data-tour="check"
            title="Get advice on the whole draft, or on the part you have selected"
            disabled={review.analyzing}
            // Keeps the selection visible while the button is pressed.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() =>
              withAi(() => {
                setReviewOpen(true)
                setViewer(null)
                void reviewer.current!.analyze()
              })
            }
          >
            {review.analyzing ? 'Analyzing…' : 'Analyze'}
          </button>
          <button
            data-tour="check"
            aria-expanded={reviewOpen && !viewer}
            onClick={() => {
              setReviewOpen(!reviewOpen || !!viewer)
              setViewer(null)
            }}
          >
            {review.checking ? 'Checking…' : aiReady && ai.pausedUntil ? 'Paused' : 'Review'}
            {review.items.length > 0 && ` (${review.items.length})`}
          </button>
          <button className="primary export" data-tour="export" popoverTarget="export-menu">
            Export
          </button>
          <div id="export-menu" className="menu" popover="auto">
            {EXPORTS.map(({ format, name, about }) => (
              <button key={format} popoverTarget="export-menu" onClick={() => exportDraft(format)}>
                <strong>{name}</strong>
                <span>{about}</span>
              </button>
            ))}
          </div>
        </div>
        {focus && (
          <div className="focus-bar">
            <span className="muted">{words.toLocaleString()} words</span>
            <button onClick={() => setFocus(false)}>Leave focus</button>
          </div>
        )}
        {ai && !aiReady && aiHint && !focus && (
          <div className="notice hint" role="status">
            <span>
              {ai.keys.length
                ? 'The AI is not checking your writing yet. Set it up to get citations and see what is unclear.'
                : 'Set up an AI to get citations while you write and see what is unclear. Everything else works without one.'}
            </span>
            <button onClick={() => withAi(() => setReviewOpen(true))}>Set up the AI</button>
            <button
              className="dismiss"
              aria-label="Do not show this again"
              onClick={() => {
                localStorage.setItem('ai-hint', OFF)
                setAiHint(false)
              }}
            >
              ×
            </button>
          </div>
        )}
        {conflict && (
          <div className="notice" role="alert">
            <span>This draft was changed in another tab or program, so your latest edits are not saved yet.</span>
            <button onClick={keepMine}>Keep mine</button>
            <button onClick={keepOther}>Use the other version</button>
          </div>
        )}
        {notice && (
          <div className="notice" role="alert">
            <span>{notice}</span>
            <button className="dismiss" onClick={() => setNotice('')} aria-label="Dismiss message">
              ×
            </button>
          </div>
        )}
        <Editor
          key={draftVersion}
          projectDir={dir}
          initialText={text.current}
          papers={papers}
          references={project.references}
          deleted={deleted}
          latex={latex}
          onShowLatex={() => showLatex(true)}
          focus={focus}
          preferences={look.preferences}
          english={english}
          review={project.review}
          onAddedWork={addedWork}
          onReview={setReview}
          onReady={(made) => (reviewer.current = made)}
          onChange={onChange}
          onOpenPaper={openPaper}
        />
      </section>

      {viewer && (
        <section className="viewer" aria-label={`PDF: ${viewer.paper.title}`}>
          <PdfViewer
            key={viewer.paper.id}
            bytes={viewer.bytes}
            page={viewer.source?.page ?? 1}
            highlight={viewer.source?.quote || undefined}
            onClose={() => setViewer(null)}
          />
        </section>
      )}

      {reviewOpen && !viewer && reviewPanel}

      {settings && (
        <Settings
          part={settings}
          project={project}
          onBring={(others) => void bringFromZotero(others)}
          onZotero={(report) => setDoubts(report?.doubts.length ?? 0)}
          {...look}
          onAi={(status) => {
            setAi(status)
            if (!status.isReady) return
            wanted.current?.()
            wanted.current = undefined
          }}
          onTour={() => {
            // It is about the buttons of the Text view.
            showLatex(false)
            setTouring(true)
          }}
          onClose={() => {
            wanted.current = undefined
            setSettings(null)
          }}
        />
      )}

      {touring && (
        <Tour
          onClose={() => {
            setTouring(false)
            look.onPreferences({ ...look.preferences, toured: true })
          }}
        />
      )}

      {finding && (
        <FindOnline
          dir={dir}
          titles={[...papers, ...project.references].map(({ title }) => title)}
          onAdded={addedWork}
          onClose={() => setFinding(false)}
        />
      )}

      {unwanted && (
        <Dialog title="Delete this paper from the project?" save="Delete" onSave={() => void removeReference(unwanted)} onClose={() => setUnwanted(null)}>
          <p>
            <strong>{unwanted.title}</strong> leaves this project and its <code>references.bib</code>. {citedWarning(cited.get(unwanted.key))}
          </p>
        </Dialog>
      )}

      {editing && (
        <PaperDialog
          key={`${editing.id} ${editing.status}`}
          paper={editing}
          citedTimes={citedTimes(findCitations(text.current)).get(editing.citeKey) ?? 0}
          deleting={deleting}
          onSave={savePaper}
          onOpenPdf={openPaper}
          onLookUp={lookUpAgain}
          onRemove={removePaper}
          onClose={() => {
            setEditing(null)
            setDeleting(false)
          }}
        />
      )}
    </div>
  )
}

function countWords(tex: string): number {
  const prose = tex
    .replace(/(?<!\\)%.*$/gm, '')
    .replace(/\\(?:cite\w*|ref|label|begin|end|usepackage|documentclass|bibliography\w*)\*?(?:\[[^\]]*\])*\{[^}]*\}/g, ' ')
    .replace(/\\[a-zA-Z]+\*?/g, ' ')
  return prose.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)?.length ?? 0
}
