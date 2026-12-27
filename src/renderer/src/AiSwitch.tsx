import { useEffect, useState } from 'react'
import { isProgram, needsKey, serviceName } from '../../shared/services'
import type { AiChoice, AiModel, AiStatus } from '../../shared/types'
import { effortName, Efforts } from './Efforts'
import { errorText } from './errors'

const nameOf = ({ modelName, model, effort }: AiChoice) => (modelName || model) + (effort && ` · ${effortName(effort)}`)

/** Shows which AI is used, and changes to another one that is set up already. New ones are added in the settings, which say who gets the text. */
export function AiSwitch({ ai, onAi, onSettings }: { ai: AiStatus; onAi(status: AiStatus): void; onSettings(): void }) {
  const [isOpen, setIsOpen] = useState(false)
  const [models, setModels] = useState<AiModel[] | null>(null)
  const [error, setError] = useState('')
  const { settings, keys } = ai
  const { service, address } = settings
  const choices = ai.choices.filter(
    (one) => !needsKey(one.service) || keys.some((key) => key.service === one.service && key.address === one.address)
  )

  // Asked for when it is needed, so that new levels show up.
  useEffect(() => {
    setModels(null)
    if (!isOpen) return
    let isOld = false
    const found = isProgram(service) ? window.api.aiProgram(service, false).then(({ models }) => models) : window.api.aiModels(service, address)
    found.catch(() => []).then((models) => !isOld && setModels(models))
    return () => {
      isOld = true
    }
  }, [isOpen, service, address])

  const use = async (changes: Partial<AiChoice>) => {
    setError('')
    try {
      onAi(await window.api.saveAiSettings({ ...settings, ...changes }))
    } catch (e) {
      setError(errorText(e))
    }
  }

  return (
    <div className="ai-switch">
      <button className="opens" popoverTarget="ai-menu" title="Choose the AI">
        <span className="muted">AI</span> <strong>{nameOf(settings)}</strong>
        <span className="muted">{serviceName(settings)}</span>
      </button>
      <div id="ai-menu" className="menu below" popover="auto" aria-label="Choose the AI" onToggle={(e) => setIsOpen(e.newState === 'open')}>
        {choices.map((choice) => (
          <button
            key={choice.service + choice.address} popoverTarget="ai-menu" popoverTargetAction="hide"
            aria-pressed={choice.service === service && choice.address === address} onClick={() => use(choice)}
          >
            <strong>{nameOf(choice)}</strong>
            <span>{serviceName(choice)}</span>
          </button>
        ))}
        {choices.length === 1 && <p className="muted">Add another AI in the settings to switch here.</p>}
        {models ? (
          <Efforts choice={settings} model={models.find(({ id }) => id === settings.model)} onChange={use} />
        ) : (
          <p className="muted" role="status">
            Loading the levels…
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button popoverTarget="ai-menu" popoverTargetAction="hide" onClick={onSettings}>
          AI settings
        </button>
      </div>
    </div>
  )
}
