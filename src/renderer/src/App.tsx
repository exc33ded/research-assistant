import { useEffect, useEffectEvent, useLayoutEffect, useState } from 'react'
import type { Project, RecentProject } from '../../shared/types'
import { Workspace } from './Workspace'
import { folderInAddress, folderOf, putInAddress } from './address'
import { errorText } from './errors'
import { inBrowser } from './platform'
import { type PreferenceProps, readPreferences, savePreferences, ThemeButton } from './preferences'
import { Settings } from './Settings'
import { UpdateNote } from './Updates'

export function App() {
  const [project, setProject] = useState<Project | null>(null)
  const [preferences, setPreferences] = useState(readPreferences)
  useLayoutEffect(() => savePreferences(preferences), [preferences])
  const look = { preferences, onPreferences: setPreferences }
  if (project) {
    const close = () => {
      // Unless the user went to another project.
      if (folderInAddress() === folderOf(project.dir)) putInAddress(null)
      setProject(null)
    }
    return (
      <>
        <Workspace key={project.dir} initial={project} onClose={close} {...look} />
        <UpdateNote />
      </>
    )
  }
  const open = (project: Project) => {
    putInAddress(project.dir)
    setProject(project)
  }
  return (
    <>
      <Start onOpen={open} {...look} />
      <UpdateNote />
    </>
  )
}

function Start({ onOpen, ...look }: PreferenceProps & { onOpen(project: Project): void }) {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [recent, setRecent] = useState<RecentProject[]>([])
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  /** The project in the address is being opened, such as after a refresh. */
  const [opening, setOpening] = useState(folderInAddress() !== '')

  const start = useEffectEvent(async () => {
    const folder = folderInAddress()
    setOpening(folder !== '')
    setError('')
    try {
      const all = await window.api.recentProjects()
      setRecent(all)
      const known = all.find(({ dir }) => folderOf(dir) === folder)
      const project = known && (await window.api.openProject(known.dir))
      if (project) return onOpen(project)
      if (folder) setError(`There is no project called “${folder}”.`)
    } catch (e) {
      setError(errorText(e))
    }
    setOpening(false)
  })
  useEffect(() => {
    const go = () => void start()
    go()
    window.addEventListener('hashchange', go)
    return () => window.removeEventListener('hashchange', go)
  }, [])

  async function open(request: Promise<Project | null>) {
    setBusy(true)
    setError('')
    try {
      const project = await request
      if (project) onOpen(project)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  if (opening) {
    return (
      <main className="start">
        <p role="status">Opening your project…</p>
      </main>
    )
  }

  return (
    <main className="start">
      <div className="section-head">
        <h1>Research Assistant</h1>
        <div className="actions">
          <button onClick={() => setSettingsOpen(true)}>Settings</button>
          <ThemeButton {...look} />
        </div>
      </div>
      <p className="lead">Write your paper and cite from your own PDFs.</p>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim()) open(window.api.createProject(name.trim()))
        }}
      >
        <label htmlFor="project-name">New project</label>
        <div className="row">
          <input
            id="project-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Speech translation paper"
          />
          <button className="primary" disabled={busy || !name.trim()}>
            Create
          </button>
        </div>
        {!inBrowser && <p className="muted">Next, you choose the folder to create it in.</p>}
      </form>

      <section>
        <div className="section-head">
          <h2>Your projects</h2>
          {!inBrowser && (
            <button disabled={busy} onClick={() => open(window.api.openProject())}>
              Open a folder
            </button>
          )}
        </div>
        {recent.length === 0 ? (
          <p className="muted">Projects you create or open will be listed here.</p>
        ) : (
          <ul className="recent">
            {recent.map((r) => (
              <li key={r.dir}>
                <button disabled={busy} onClick={() => open(window.api.openProject(r.dir))}>
                  <strong>{r.name}</strong>
                  <span>{r.dir}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {settingsOpen && <Settings part="ai" {...look} onClose={() => setSettingsOpen(false)} />}
    </main>
  )
}
