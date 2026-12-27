import { type FormEvent, useRef, useState } from 'react'
import type { Reference, Work } from '../../shared/types'
import { useOpen } from './Dialog'
import { errorText } from './errors'
import { shortAuthors } from './References'

interface Props {
  dir: string
  onAdded(reference: Reference): void
  onClose(): void
}

/** Looks a work up by its title, and adds it to references.bib. */
export function FindOnline({ dir, onAdded, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [title, setTitle] = useState('')
  const [work, setWork] = useState<Work | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  useOpen(dialog)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || !title.trim()) return
    setBusy(true)
    setMessage('')
    try {
      if (work) {
        onAdded(await window.api.addWork(dir, work))
        dialog.current?.close()
      } else {
        const found = await window.api.findWork(title.trim())
        setWork(found)
        if (!found) setMessage('No paper with this title was found. Check that the title is complete.')
      }
    } catch (e) {
      setMessage(errorText(e))
    }
    setBusy(false)
  }

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="find-online-title">
      <form onSubmit={submit}>
        <h2 id="find-online-title">Find a paper online</h2>
        <label htmlFor="find-online">Title of the paper</label>
        <input
          id="find-online"
          autoFocus
          autoComplete="off"
          value={title}
          readOnly={busy}
          onChange={(e) => {
            setTitle(e.target.value)
            setWork(null)
            setMessage('')
          }}
        />
        {work && (
          <div className="found" role="status">
            <strong>{work.title}</strong>
            <p className="muted">{[shortAuthors(work.authors), work.year, work.source].filter(Boolean).join(', ')}</p>
            {work.abstract && <p className="abstract">{work.abstract}</p>}
          </div>
        )}
        {message && <p role="alert">{message}</p>}
        <div className="actions">
          <span className="spacer" />
          <button type="button" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button className="primary" disabled={busy || !title.trim()}>
            {busy ? 'Working…' : work ? 'Add' : 'Search'}
          </button>
        </div>
      </form>
    </dialog>
  )
}
