import type { AiChoice, AiModel } from '../../shared/types'
import { isTested } from './ModelPicker'

/** Levels as services call them. One that is not here is shown as it is. */
const NAMES: Record<string, string> = { none: 'Off', xhigh: 'Extra high', '': 'Default' }
export const effortName = (effort: string) => NAMES[effort] ?? effort[0].toUpperCase() + effort.slice(1)

/** When a service does not say what a model can do. */
const USUAL = ['low', 'medium', 'high']

/** What to start with: little for checks, which run all the time, and the next level for advice. */
export function suggestEfforts(service: AiChoice['service'], { id, efforts = [] }: AiModel): Pick<AiChoice, 'effort' | 'adviceEffort'> {
  // The app was tested with these as they are.
  if (service === 'openrouter' || isTested(id) || !efforts.includes('low')) return { effort: '', adviceEffort: '' }
  return { effort: 'low', adviceEffort: efforts[efforts.indexOf('low') + 1] ?? 'low' }
}

export function Efforts({ choice, model, onChange }: {
  choice: AiChoice
  /** Missing when the service does not list it. */
  model: AiModel | undefined
  onChange(changes: Partial<AiChoice>): void
}) {
  const efforts = model?.efforts ?? USUAL
  if (!efforts.length) return <p className="muted">This model has no levels of thinking to choose from.</p>
  const usual = model?.defaultEffort ? `Default (${effortName(model.defaultEffort).toLowerCase()})` : 'Default'
  const select = (label: string, name: 'effort' | 'adviceEffort') => (
    <label>
      {label}
      <select value={choice[name]} onChange={(e) => onChange({ [name]: e.target.value })}>
        <option value="">{usual}</option>
        {/* A level from before stays visible, even when the model no longer has it. */}
        {[...new Set([...efforts, choice[name]])].filter(Boolean).map((effort) => (
          <option key={effort} value={effort}>
            {effortName(effort)}
          </option>
        ))}
      </select>
    </label>
  )
  return (
    <div className="efforts">
      {select('Thinking for checks', 'effort')}
      {select('Thinking for Analyze', 'adviceEffort')}
    </div>
  )
}
