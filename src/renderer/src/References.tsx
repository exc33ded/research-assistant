import type { Origin, Reference } from '../../shared/types'

/** Longer groups, such as an imported file with hundreds of entries, start closed. */
const MOST_OPEN = 10

const GROUPS: { from?: Origin['from']; name: string }[] = [
  { from: 'web', name: 'Found online' },
  { from: 'file', name: 'From a file' },
  { name: 'Origin not known' }
]

export const CitedTimes = ({ times = 0 }: { times?: number }) => (
  <span className={times ? 'cited' : 'cited none'}>{times === 0 ? 'Not cited yet' : times === 1 ? 'Cited once' : `Cited ${times} times`}</span>
)

export const shortAuthors = (authors: string[]) => (authors.length > 2 ? `${authors[0]} et al.` : authors.join(' and '))

/** The works in references.bib without a PDF, by where they came from. */
export function References({ references, cited }: { references: Reference[]; cited: Map<string, number> }) {
  if (references.length === 0) return null
  return (
    <section className="references" aria-label="References without a PDF">
      <h2>
        References <span className="muted">{references.length}</span>
      </h2>
      <p className="muted">There is no PDF of these, so your text cannot be checked against them.</p>
      {GROUPS.map(({ from, name }) => {
        const group = references.filter(({ origin }) => origin?.from === from)
        if (group.length === 0) return null
        return (
          <details key={name} open={group.length <= MOST_OPEN}>
            <summary>
              {name} <span className="muted">{group.length}</span>
            </summary>
            <ul className="papers">
              {group.map(({ key, title, authors, year, url, origin }) => {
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
                  </li>
                )
              })}
            </ul>
          </details>
        )
      })}
    </section>
  )
}
