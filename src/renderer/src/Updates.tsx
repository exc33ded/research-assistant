import { useEffect, useState } from 'react'
import type { UpdateStatus } from '../../shared/types'

/** Null in the browser version, which is updated by hand. */
function useUpdate(): UpdateStatus | null {
  const [status, setStatus] = useState<UpdateStatus | null>(null)
  useEffect(() => {
    void window.api.updates?.status().then(setStatus)
    return window.api.updates?.onChange(setStatus)
  }, [])
  return status
}

/** Tells the user that a new version can be installed. */
export function UpdateNote() {
  const update = useUpdate()
  const [later, setLater] = useState(false)
  if (update?.state !== 'ready' || later) return null
  return (
    <div className="update-note" role="status">
      <p>
        <strong>Version {update.next} is ready.</strong> Your work is saved before the restart.
      </p>
      <div className="actions">
        <button onClick={() => setLater(true)} title="Installs it when you close the app">
          Later
        </button>
        <button className="primary" onClick={() => window.api.updates?.restart()}>
          Restart now
        </button>
      </div>
    </div>
  )
}

export function VersionLine() {
  const update = useUpdate()
  if (!update) return null
  const { state, version, next, percent } = update
  const news = {
    idle: '',
    checking: 'Looking for a newer version…',
    latest: 'This is the newest version.',
    downloading: `Downloading version ${next}: ${percent}%`,
    ready: `Version ${next} is ready. It is installed when you close the app.`,
    failed: `Could not get an update from GitHub.${navigator.onLine ? ' Try again later.' : ' You are offline.'}`
  }[state]
  return (
    <div className="version-line">
      <p className="muted" role="status">
        Version {version}. {news}
      </p>
      {state === 'ready' ? (
        <button onClick={() => window.api.updates?.restart()}>Restart now</button>
      ) : (
        <button disabled={state === 'checking' || state === 'downloading'} onClick={() => window.api.updates?.check()}>
          Check for updates
        </button>
      )}
    </div>
  )
}
