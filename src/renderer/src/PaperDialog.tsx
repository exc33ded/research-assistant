import { useEffect, useRef, useState } from 'react'
import { parseBib } from '../../shared/bibtex'
import type { Paper } from '../../shared/types'
import { errorText } from './errors'
import { inBrowser } from './platform'
import { citedWarning } from './References'

interface Props {
  paper: Paper
  citedTimes: number
  /** Asks at once whether to delete it. */
  deleting: boolean
  onSave(paper: Paper): Promise<void>
  onRemove(paper: Paper): Promise<void>
  onOpenPdf(paper: Paper): void
  /** Fails with a message when nothing better was found. */
  onLookUp(paper: Paper): Promise<void>
  onClose(): void
}

export function PaperDialog({ paper, citedTimes, deleting, onSave, onRemove, onOpenPdf, onLookUp, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [bibtex, setBibtex] = useState(paper.bibtex)
  const [removing, setRemoving] = useState(deleting)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (e) {
      setError(errorText(e))
    }
    setBusy(false)
  }

  const save = () =>
    run(async () => {
      const entries = parseBib(bibtex)
      if (entries.length !== 1) throw new Error('Paste exactly one BibTeX entry, starting with @.')
      const { title, author, year, date } = entries[0].fields
      if (!title) throw new Error('This BibTeX entry has no title.')
      await onSave({
        ...paper,
        bibtex,
        title: plain(title),
        authors: author ? author.split(/\s+and\s+/i).map(displayName) : [],
        year: plain(year ?? date ?? '').slice(0, 4),
        status: 'confirmed'
      })
      dialog.current?.close()
    })

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="paper-dialog-title">
      <h2 id="paper-dialog-title">
        {deleting ? 'Delete this paper from the project?' : paper.status === 'needs-confirmation' ? 'Is this the right paper?' : 'Paper details'}
      </h2>
      <div className="section-head">
        <span className="muted">{paper.file}</span>
        <button
          onClick={() => {
            dialog.current?.close()
            onOpenPdf(paper)
          }}
        >
          Open PDF
        </button>
      </div>

      {deleting && <strong>{paper.title}</strong>}
      {!deleting && paper.status === 'needs-confirmation' && (
        <p>
          The closest match was <strong>{paper.title}</strong>
          {paper.authors.length > 0 && <> by {paper.authors.join(', ')}</>}
          {paper.year && <> ({paper.year})</>}. It may not be the PDF you added, so please check it.
        </p>
      )}
      {!deleting && paper.status === 'unidentified' && (
        <p>This paper has no details yet. Look it up again, or paste its BibTeX, for example from Google Scholar.</p>
      )}
      {!deleting && paper.status === 'unidentified' && paper.pageCount > 0 && (
        <div className="actions">
          <button disabled={busy} onClick={() => run(() => onLookUp(paper))}>
            {busy ? 'Working…' : 'Look it up again'}
          </button>
        </div>
      )}
      {!deleting && paper.citeKey && (
        <p>
          Cite key: <code>{paper.citeKey}</code>
        </p>
      )}

      {!deleting && (
        <>
          <label htmlFor="bibtex">BibTeX</label>
          <textarea id="bibtex" rows={11} spellCheck={false} value={bibtex} onChange={(e) => setBibtex(e.target.value)} />
        </>
      )}

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {removing ? (
        <div className="confirm" role="alert">
          <p>
            {!deleting && 'Delete this paper from the project? '}Only the project’s own copy of the PDF goes, to{' '}
            {inBrowser ? 'the project’s .assistant/removed folder' : 'the recycle bin'}. The file you added stays where it is.
            {' ' + citedWarning(citedTimes)}
          </p>
          <div className="actions">
            <button autoFocus onClick={() => (deleting ? dialog.current?.close() : setRemoving(false))}>
              Keep it
            </button>
            <button
              className="danger"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await onRemove(paper)
                  dialog.current?.close()
                })
              }
            >
              Delete paper
            </button>
          </div>
        </div>
      ) : (
        <div className="actions">
          <button className="danger-text" onClick={() => setRemoving(true)}>
            Delete…
          </button>
          <span className="spacer" />
          <button onClick={() => dialog.current?.close()}>Cancel</button>
          <button className="primary" disabled={busy || !bibtex.trim()} onClick={save}>
            {paper.status === 'needs-confirmation' ? 'Yes, use this' : 'Save'}
          </button>
        </div>
      )}
    </dialog>
  )
}

function plain(value: string): string {
  return value.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim()
}

function displayName(name: string): string {
  const [last, first] = plain(name).split(/,\s*/)
  return first ? `${first} ${last}` : last
}
