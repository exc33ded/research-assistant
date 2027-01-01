import { useEffect, useRef, useState } from 'react'
import type { AiStatus, ZoteroOther, ZoteroReport } from '../../shared/types'
import { AiPart } from './AiPart'
import { LookupPart } from './LookupPart'
import type { PreferenceProps } from './preferences'
import { VersionLine } from './Updates'
import { ZoteroPart } from './ZoteroPart'

export type SettingsPart = 'writing' | 'ai' | 'papers' | 'zotero'

const THEMES = { system: 'Same as this computer', light: 'Light', dark: 'Dark' } as const
const COLORS = { wine: 'Wine red', green: 'Green', blue: 'Blue', purple: 'Purple', gray: 'Gray' } as const

export function Settings({ part: first, onAi, onTour, onClose, project, onZotero, onBring, ...look }: PreferenceProps & {
  part: SettingsPart
  /** After the key or the AI settings have changed. */
  onAi?(status: AiStatus): void
  /** Only where there is something to show around in. */
  onTour?(): void
  onClose(): void
  /** The one that is open. */
  project?: { dir: string; name: string }
  /** After its references were compared with Zotero. */
  onZotero?(report: ZoteroReport | null): void
  onBring?(others: ZoteroOther[]): void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [part, setPart] = useState(first)
  useEffect(() => dialog.current?.showModal(), [])
  const close = () => dialog.current?.close()

  return (
    <dialog ref={dialog} className="settings" onClose={onClose} aria-labelledby="settings-title">
      <div className="section-head">
        <h2 id="settings-title">Settings</h2>
        <div className="switch" role="group" aria-label="Settings">
          <button aria-pressed={part === 'writing'} onClick={() => setPart('writing')}>
            Writing
          </button>
          <button aria-pressed={part === 'ai'} onClick={() => setPart('ai')}>
            AI
          </button>
          <button aria-pressed={part === 'papers'} onClick={() => setPart('papers')}>
            Papers
          </button>
          <button aria-pressed={part === 'zotero'} onClick={() => setPart('zotero')}>
            Zotero
          </button>
        </div>
      </div>
      {/* All stay, so that looking at another part loses nothing. */}
      <div className="settings-part" hidden={part !== 'writing'}>
        <WritingPart
          {...look}
          onTour={
            onTour &&
            (() => {
              close()
              onTour()
            })
          }
          onDone={close}
        />
      </div>
      <div className="settings-part" hidden={part !== 'ai'}>
        <AiPart onAi={onAi} onDone={close} />
      </div>
      <div className="settings-part" hidden={part !== 'papers'}>
        <LookupPart onDone={close} />
      </div>
      {part === 'zotero' && (
        <div className="settings-part">
          <ZoteroPart
            project={project}
            onReport={onZotero}
            onBring={
              onBring &&
              ((others) => {
                close()
                onBring(others)
              })
            }
            onDone={close}
          />
        </div>
      )}
      <VersionLine />
      <p className="muted license">
        © 2026 Mohammed Sarim. Free under the AGPL-3.0 license, without warranty.{' '}
        <a href="https://github.com/exc33ded/research-assistant#license" target="_blank" rel="noreferrer">
          Read more on GitHub
        </a>
      </p>
    </dialog>
  )
}

function WritingPart({ preferences, onPreferences, onTour, onDone }: PreferenceProps & { onTour?(): void; onDone(): void }) {
  const change = (changes: Partial<PreferenceProps['preferences']>) => onPreferences({ ...preferences, ...changes })
  return (
    <>
      <fieldset>
        <legend>Color</legend>
        {Object.entries(COLORS).map(([color, name]) => (
          <label className="check" key={color}>
            <input
              type="radio"
              name="color"
              checked={preferences.color === color}
              onChange={() => change({ color: color as keyof typeof COLORS })}
            />
            <span className="swatch" data-color={color} />
            {name}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>Light or dark</legend>
        {Object.entries(THEMES).map(([theme, name]) => (
          <label className="check" key={theme}>
            <input
              type="radio"
              name="theme"
              checked={preferences.theme === theme}
              onChange={() => change({ theme: theme as keyof typeof THEMES })}
            />
            {name}
          </label>
        ))}
      </fieldset>
      <label htmlFor="draft-size">Text size: {preferences.size}</label>
      <input
        id="draft-size"
        type="range"
        min={15}
        max={26}
        value={preferences.size}
        onChange={(e) => change({ size: e.target.valueAsNumber })}
      />
      <p className="sample">The quick brown fox jumps over the lazy dog.</p>
      <fieldset>
        <legend>In focus mode</legend>
        <label className="check">
          <input type="checkbox" checked={preferences.fade} onChange={(e) => change({ fade: e.target.checked })} />
          Fade the paragraphs I am not writing
        </label>
        <label className="check">
          <input type="checkbox" checked={preferences.center} onChange={(e) => change({ center: e.target.checked })} />
          Keep the line I am writing in the middle of the screen
        </label>
      </fieldset>
      <div className="actions">
        {onTour && <button onClick={onTour}>Show the tour again</button>}
        <span className="spacer" />
        <button className="primary" onClick={onDone}>
          Done
        </button>
      </div>
    </>
  )
}
