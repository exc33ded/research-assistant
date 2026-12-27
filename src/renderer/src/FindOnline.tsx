import { type FormEvent, useRef, useState } from 'react'
import { isSameTitle } from '../../shared/title'
import type { FoundWork, Reference } from '../../shared/types'
import { useOpen } from './Dialog'
import { errorText } from './errors'
import { shortAuthors } from './References'

interface Props {
  dir: string
  /** The titles that are in the project. */
  titles: string[]
  onAdded(reference: Reference): void
  onClose(): void
}

/** Searches the online databases, and adds what the user picks to references.bib. */
export function FindOnline({ dir, titles, onAdded, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<FoundWork[]>([])
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')
  useOpen(dialog)

  async function run(what: string, action: () => Promise<void>) {
    setBusy(what)
    setMessage('')
    try {
      await action()
    } catch (e) {
      setMessage(errorText(e))
    }
    setBusy('')
  }

  function search(event: FormEvent) {
    event.preventDefault()
    if (busy || !query.trim()) return
    void run('search', async () => {
      setFound([])
      const works = await window.api.searchWorks(query.trim())
      setFound(works)
      if (works.length === 0) setMessage('Nothing was found. Try other words, or paste the DOI.')
    })
  }

  return (
    <dialog ref={dialog} className="find-online" onClose={onClose} aria-labelledby="find-online-title">
      <h2 id="find-online-title">Find papers online</h2>
      <form onSubmit={search}>
        <label htmlFor="find-online">Title, author, topic, DOI or arXiv link</label>
        <div className="find-row">
          <input id="find-online" type="search" autoFocus autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button className="primary" disabled={!!busy || !query.trim()}>
            {busy === 'search' ? 'Searching…' : 'Search'}
          </button>
        </div>
      </form>
      {message && <p role="alert">{message}</p>}
      {found.length > 0 && (
        <ul className="papers" aria-label="Found papers">
          {found.map((work) => {
            const isHere = titles.some((title) => isSameTitle(title, work.title))
            return (
              <li key={work.url || work.title}>
                <div>
                  <a className="paper" href={work.url} target="_blank" rel="noreferrer" title="Open its page online">
                    <strong>{work.title}</strong>
                    <span>{[shortAuthors(work.authors), work.year, work.source].filter(Boolean).join(', ')}</span>
                  </a>
                  {work.citedBy > 0 && <span className="muted">Cited {work.citedBy.toLocaleString()} times</span>}
                  {work.abstract && (
                    <details>
                      <summary>Abstract</summary>
                      <p>{work.abstract}</p>
                    </details>
                  )}
                </div>
                <button
                  disabled={isHere || !!busy}
                  aria-label={`Add ${work.title}`}
                  onClick={() => run(work.title, async () => onAdded(await window.api.addWork(dir, work)))}
                >
                  {isHere ? 'Added' : busy === work.title ? 'Adding…' : 'Add'}
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <div className="actions">
        <span className="spacer" />
        <button onClick={() => dialog.current?.close()}>Close</button>
      </div>
    </dialog>
  )
}
