import { useEffect, useState } from 'react'
import type { LookupKeys, LookupSettings, LookupStatus } from '../../shared/types'
import { errorText } from './errors'

const DATABASES: { id: keyof LookupSettings; name: string; about: string; keyPage?: string }[] = [
  { id: 'openAlex', name: 'OpenAlex', about: 'Free, for about 100 searches a day. With a free key, about 1,000.', keyPage: 'openalex.org/settings/api-key' },
  { id: 'arxiv', name: 'arXiv', about: 'Free, without a key.' },
  { id: 'crossref', name: 'Crossref', about: 'Most published papers with a DOI. Free, without a key.' },
  { id: 'pubmed', name: 'PubMed', about: 'Medicine and biology. Free, and it works well without a key.', keyPage: 'account.ncbi.nlm.nih.gov/settings/' },
  {
    id: 'semanticScholar',
    name: 'Semantic Scholar',
    about:
      'Free, but without a key it is often too busy to answer. The form for a key asks for an academic or company email address. If the page shows no form, turn off your ad blocker there.',
    keyPage: 'www.semanticscholar.org/product/api#api-key-form'
  },
  { id: 'core', name: 'CORE', about: 'Open-access papers from universities. Free, but without a key it mostly refuses to answer. With a free key, about 1,000 searches a day.', keyPage: 'core.ac.uk/services/api' }
]

/** Where works are looked up that the draft names and that are not among the papers. */
export function LookupPart({ onDone }: { onDone(): void }) {
  const [status, setStatus] = useState<LookupStatus | null>(null)
  const [settings, setSettings] = useState<LookupSettings | null>(null)
  /** Only those the user has changed. */
  const [keys, setKeys] = useState<LookupKeys>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    window.api.lookupStatus().then((now) => {
      setStatus(now)
      setSettings(now.settings)
    }, (e) => setError(errorText(e)))
  }, [])

  if (!status || !settings) return <p role="status">{error || 'Loading…'}</p>

  async function save() {
    setBusy(true)
    setError('')
    try {
      await window.api.saveLookup(settings!, keys)
      onDone()
    } catch (e) {
      setError(errorText(e))
    }
    setBusy(false)
  }

  return (
    <>
      <p>
        When you name a paper that is not in your project, the app finds it by its title and shows you what it is about. Only
        the title is sent. Nothing is added until you press <strong>Add and cite</strong>.
      </p>
      {DATABASES.map(({ id, name, about, keyPage }) => {
        const end = status.keyEnds[id as keyof LookupKeys] ?? ''
        return (
          <fieldset key={id}>
            <label className="check">
              <input type="checkbox" checked={settings[id]} onChange={(e) => setSettings({ ...settings, [id]: e.target.checked })} />
              {name}
            </label>
            <p className="muted">{about}</p>
            {keyPage && settings[id] && (
              <>
                <label htmlFor={`key-${id}`}>
                  {name} key, if you have one (
                  <a href={`https://${keyPage}`} target="_blank" rel="noreferrer">
                    get one
                  </a>
                  )
                </label>
                <div className="row">
                  <input
                    id={`key-${id}`}
                    type="password"
                    autoComplete="off"
                    placeholder={end && keys[id as keyof LookupKeys] !== '' ? `Your key ends in ${end}` : ''}
                    value={keys[id as keyof LookupKeys] ?? ''}
                    onChange={(e) => setKeys({ ...keys, [id]: e.target.value || undefined })}
                  />
                  {end && keys[id as keyof LookupKeys] !== '' && (
                    <button className="danger-text" onClick={() => setKeys({ ...keys, [id]: '' })}>
                      Remove
                    </button>
                  )}
                </div>
              </>
            )}
          </fieldset>
        )
      })}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <span className="spacer" />
        <button onClick={onDone}>Cancel</button>
        <button className="primary" disabled={busy} onClick={save}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </>
  )
}
