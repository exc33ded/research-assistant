import type { ReactNode } from 'react'
import { foldText } from '../../shared/title'
import type { Reference } from '../../shared/types'

/** A longer list, such as an imported file with hundreds of entries, starts closed. */
const MOST_OPEN = 10

export const CitedTimes = ({ times = 0 }: { times?: number }) => (
  <span className={times ? 'cited' : 'cited none'}>{times === 0 ? 'Not cited yet' : times === 1 ? 'Cited once' : `Cited ${times} times`}</span>
)

export const citedWarning = (times = 0) =>
  times > 0 ? `Your draft cites it ${times === 1 ? 'once' : `${times} times`}. Those places will say that the paper was deleted, until you add it again or delete the citation.` : ''

export const shortAuthors = (authors: string[]) => (authors.length > 2 ? `${authors[0]} et al.` : authors.join(' and '))

/** Whether every word that was typed is in the title, the authors, the year or the cite key. */
export function isFound(query: string, { title, authors, year }: { title: string; authors: string[]; year: string }, key: string): boolean {
  const text = foldText([title, ...authors, year, key].join(' '))
  return foldText(query).split(/\s+/).every((word) => text.includes(word))
}

/** One place that papers come from, with its own way to add them. */
export function PaperBox({ name, count, action, children }: { name: string; count: number; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="paper-box" aria-label={name}>
      <div className="section-head">
        <h2>
          {name} {count > 0 && <span className="muted">{count}</span>}
        </h2>
        {action}
      </div>
      {children}
    </section>
  )
}

interface Props {
  references: Reference[]
  cited: Map<string, number>
  query: string
  onDelete(reference: Reference): void
}

function ReferenceList({ references, cited, query, onDelete }: Props) {
  const found = references.filter((reference) => isFound(query, reference, reference.key))
  if (found.length === 0) return <p className="muted">No match here.</p>
  return (
    <ul className="papers">
      {found.map((reference) => {
        const { key, title, authors, year, url, origin } = reference
        const about = (
          <>
            <strong>{title}</strong>
            <span>{[shortAuthors(authors), year].filter(Boolean).join(', ')}</span>
          </>
        )
        return (
          <li key={key}>
            {url ? (
              <a className="paper" href={url} target="_blank" rel="noreferrer" title="Open its page online">
                {about}
              </a>
            ) : (
              <div className="paper">{about}</div>
            )}
            {origin && <span className="origin">{origin.name} · </span>}
            <CitedTimes times={cited.get(key)} />
            <button className="chip danger-text" aria-label={`Delete ${title}`} onClick={() => onDelete(reference)}>
              Delete
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/** The works in references.bib without a PDF: those that were found online, and those from Zotero or an imported file. */
export function References({ onFind, ...props }: Props & { onFind(): void }) {
  const online = props.references.filter(({ origin }) => origin?.from === 'web')
  const fromZotero = props.references.filter(({ origin }) => origin?.from === 'zotero')
  const others = props.references.filter((reference) => !online.includes(reference) && !fromZotero.includes(reference))
  return (
    <>
      <PaperBox name="Found online" count={online.length} action={<button onClick={onFind}>Find online</button>}>
        <p className="muted">
          {online.length > 0 ? 'Without a PDF, your text cannot be checked against these.' : 'Search for a paper when you do not have its PDF.'}
        </p>
        {online.length > 0 && <ReferenceList {...props} references={online} />}
      </PaperBox>
      {[{ name: 'From Zotero, without a PDF', references: fromZotero }, { name: 'From your .bib file', references: others }].map(
        ({ name, references }) =>
          references.length > 0 && (
            <PaperBox key={name} name={name} count={references.length}>
              <details key={String(!!props.query)} open={!!props.query || references.length <= MOST_OPEN}>
                <summary>Show the list</summary>
                <ReferenceList {...props} references={references} />
              </details>
            </PaperBox>
          )
      )}
    </>
  )
}
