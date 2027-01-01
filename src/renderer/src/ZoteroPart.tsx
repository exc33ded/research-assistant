import { useCallback, useEffect, useEffectEvent, useState } from 'react'
import type { ZoteroOther, ZoteroReport, ZoteroState, ZoteroStatus } from '../../shared/types'
import { errorText } from './errors'

/** What to do first, as long as Zotero cannot be used. */
const STEPS: Record<Exclude<ZoteroState, 'ready'>, React.ReactNode> = {
  closed: (
    <>
      Open Zotero on this computer, then press <strong>Check again</strong>. If you do not have it, it is free at{' '}
      <a href="https://www.zotero.org/download/" target="_blank" rel="noreferrer">zotero.org</a>.
    </>
  ),
  off: (
    <>
      Zotero does not let other programs in yet. In Zotero, open <strong>Edit</strong>, <strong>Settings</strong>, <strong>Advanced</strong>, and
      tick <strong>Allow other applications on this computer to communicate with Zotero</strong>. Then press <strong>Check again</strong>.
    </>
  ),
  old: (
    <>
      Your Zotero is too old: the app needs version 10.0.5 or newer. In Zotero, open <strong>Help</strong>, <strong>Check for Updates</strong>.
      Then press <strong>Check again</strong>.
    </>
  )
}

const KINDS: Record<string, string> = {
  preprint: 'Preprint in Zotero', journalArticle: 'Article in Zotero', conferencePaper: 'Conference paper in Zotero', book: 'Book in Zotero',
  bookSection: 'Chapter in Zotero', thesis: 'Thesis in Zotero', report: 'Report in Zotero'
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** The references of a project, also in Zotero. */
export function ZoteroPart({ project, onReport, onBring, onDone }: {
  project?: { dir: string; name: string }
  onReport?(report: ZoteroReport | null): void
  /** Brings these from Zotero into the project. */
  onBring?(others: ZoteroOther[]): void
  onDone(): void
}) {
  const [status, setStatus] = useState<ZoteroStatus | null>(null)
  const [report, setReport] = useState<ZoteroReport | null>(null)
  const [others, setOthers] = useState<ZoteroOther[]>([])
  /** Those the user does not want in the project. */
  const [unwanted, setUnwanted] = useState<string[]>([])
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const dir = project?.dir
  const tell = useEffectEvent((next: ZoteroReport | null) => {
    setReport(next)
    onReport?.(next)
  })

  const run = useCallback(
    async (what: string, action?: () => Promise<void>) => {
      setBusy(what)
      setError('')
      try {
        await action?.()
        const now = await window.api.zoteroStatus(dir)
        setStatus(now)
        if (dir && now.folder) {
          setBusy('Comparing your references with Zotero…')
          tell(await window.api.syncZotero(dir))
          setOthers(await window.api.zoteroOthers(dir))
        } else {
          tell(null)
          setOthers([])
        }
      } catch (e) {
        setError(errorText(e))
      }
      setBusy('')
    },
    [dir]
  )
  useEffect(() => void run('Looking for Zotero…'), [run])

  const link = (collection?: string) => run('Making the folder ready…', () => window.api.linkZotero(dir!, collection))
  const decide = (citeKey: string, choice: string) => run('Saving your choice…', () => window.api.decideZotero(dir!, citeKey, choice))
  const wanted = others.filter(({ key }) => !unwanted.includes(key))
  const { state, connected, folder, isLost, sameName } = status ?? {}

  return (
    <>
      <p>
        Keep the papers of each project in a Zotero folder of their own. A paper that you already have in Zotero is put into that folder
        too, not copied. The app never deletes anything in Zotero or changes the details of a paper.
      </p>
      {state && state !== 'ready' && <p>{STEPS[state]}</p>}
      {state === 'ready' && !connected && (
        <p>
          Press <strong>Connect</strong>. Zotero then asks whether Research Assistant may make changes. Choose <strong>Always Allow</strong>.
        </p>
      )}
      {connected && !project && <p>Zotero is connected. Open a project to give it a folder.</p>}
      {connected && project && !folder && (
        <>
          {isLost && <p>The Zotero folder of this project is gone, or it is in the Zotero of another computer. Choose one again.</p>}
          {sameName ? (
            <p>
              Zotero already has a folder named <strong>{sameName.name}</strong>. Use it for this project, or make a second one with that name?
            </p>
          ) : (
            <p>
              The app makes a folder named <strong>{project.name}</strong> in Zotero, and adds your references to it, now and when you add more.
              New ones go in with their PDF. If you sync files with Zotero, they use your storage there.
            </p>
          )}
        </>
      )}
      {folder && (
        <p>
          The Zotero folder of this project is <strong>{folder.name}</strong>.{report && ` ${count(report.count, 'reference')} of this project ${report.count === 1 ? 'is' : 'are'} in Zotero.`}
        </p>
      )}
      {folder && report && report.doubts.length > 0 && (
        <>
          <p>{count(report.doubts.length, 'paper')} may be in Zotero already. Is {report.doubts.length === 1 ? 'it' : 'each'} the same as the one below it?</p>
          <ul className="doubts">
            {report.doubts.map(({ citeKey, title, items }) => (
              <li key={citeKey}>
                <strong>{title}</strong>
                {items.map((item) => (
                  <div key={item.key} className="row">
                    <span className="muted">
                      {KINDS[item.kind] ?? 'In Zotero'}: {[item.title, item.author, item.year].filter(Boolean).join(', ')}
                      {item.isTrashed && '. It is in the trash. To use it, restore it in Zotero and press Check again.'}
                    </span>
                    {!item.isTrashed && (
                      <button disabled={!!busy} aria-label={`Use ${item.title}, ${item.year}`} onClick={() => decide(citeKey, item.key)}>
                        Use this one
                      </button>
                    )}
                  </div>
                ))}
                <div className="row">
                  <button disabled={!!busy} aria-label={`Add ${title} as new`} onClick={() => decide(citeKey, 'new')}>
                    No, add as new
                  </button>
                  <button disabled={!!busy} aria-label={`Leave out ${title}`} onClick={() => decide(citeKey, 'skip')}>
                    Leave out of Zotero
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {folder && onBring && others.length > 0 && (
        <details open={others.length <= 8}>
          <summary>
            {others.length === 1 ? '1 paper in this folder is' : `${others.length} papers in this folder are`} not in your project
          </summary>
          <fieldset>
            {others.map(({ key, title, author, year }) => (
              <label className="check" key={key}>
                <input
                  type="checkbox"
                  checked={!unwanted.includes(key)}
                  onChange={(e) => setUnwanted(e.target.checked ? unwanted.filter((other) => other !== key) : [...unwanted, key])}
                />
                <span>
                  {title} <span className="muted">{[author, year].filter(Boolean).join(', ')}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <p>
            <button disabled={!!busy || wanted.length === 0} onClick={() => onBring(wanted)}>
              Bring {count(wanted.length, 'paper')} into the project
            </button>
          </p>
        </details>
      )}
      {(error || (report && report.problems.length > 0)) && (
        <p className="error" role="alert">
          {[error, ...(report?.problems ?? [])].filter(Boolean).join('\n')}
        </p>
      )}
      {busy && <p role="status">{busy}</p>}
      <div className="actions">
        {folder && (
          <button
            disabled={!!busy}
            onClick={() => {
              void run('Disconnecting…', () => window.api.unlinkZotero(dir!))
            }}
          >
            Stop using this folder
          </button>
        )}
        <span className="spacer" />
        {state && (state !== 'ready' || folder || error) && (
          <button disabled={!!busy} onClick={() => run('Looking for Zotero…')}>
            Check again
          </button>
        )}
        {state === 'ready' && !connected && (
          <button className="primary" disabled={!!busy} onClick={() => run('Zotero is asking you. Its question may be behind this window.', window.api.connectZotero)}>
            Connect
          </button>
        )}
        {connected && project && !folder && (
          <>
            <button className={sameName ? undefined : 'primary'} disabled={!!busy} onClick={() => link()}>
              Make a new folder
            </button>
            {sameName && (
              <button className="primary" disabled={!!busy} onClick={() => link(sameName.key)}>
                Use that folder
              </button>
            )}
          </>
        )}
        <button onClick={onDone}>Done</button>
      </div>
    </>
  )
}
