import { Fragment, useRef, useState } from 'react'
import type { AiModel } from '../../shared/types'

const MOST_SHOWN = 60
/** Of each service, while the models of all are shown. */
const FEW = 5
/** Measured with real papers. See docs/technical/backend/ai.md. */
export const TESTED = 'nvidia/nemotron-3.5-super-vl:free'

/** OpenCode puts the name of the service first. */
export const isTested = (id: string) => id === TESTED || id === `openrouter/${TESTED}`

/** Where it does not stand below the name of its service. */
export const fullName = ({ name, provider }: AiModel) => name + (provider ? ` · ${provider}` : '')

const price = (cost: number) => (cost < 0.01 ? 'under 1 cent' : `about $${cost.toFixed(2)}`)

function about({ id, free, cost, note, noRetention }: AiModel): string {
  if (note) return note
  return [
    free ? 'Free' : `${price(cost)} for 1,000 checks`,
    noRetention ? 'can be private' : 'may keep your text',
    ...(isTested(id) ? ['tested with this app'] : [])
  ].join(' · ')
}

/** Free models first, and among those the ones that can be held to a reply format. The rest is in the order of the service, often the newest first. */
const rank = ({ id, free, structured }: AiModel) => (isTested(id) ? 0 : 1) + (structured ? 0 : 2) + (free ? 0 : 4)

export function ModelPicker({ label, value, name, models, isOffered, none, onChange }: {
  label: string
  value: string
  /** Of the chosen model, until the list is there. */
  name?: string
  models: AiModel[]
  isOffered(model: AiModel): boolean
  /** What to call an empty choice, when one is allowed. */
  none?: string
  onChange(id: string): void
}) {
  const box = useRef<HTMLDetailsElement>(null)
  const [query, setQuery] = useState('')
  const [only, setOnly] = useState('')
  const typed = query.trim()
  const words = typed.toLowerCase().split(/\s+/)
  const found = models
    .filter((model) => isOffered(model) && words.every((word) => `${model.id} ${fullName(model)}`.toLowerCase().includes(word)))
    .sort((a, b) => rank(a) - rank(b) || a.cost - b.cost)
  const providers = [...new Set(models.flatMap(({ provider }) => provider ?? []))]
  const groups = (providers.length ? providers : [undefined])
    .filter((provider) => !only || provider === only)
    .map((provider) => ({ provider, own: found.filter((model) => model.provider === provider) }))
    .filter(({ own }) => own.length > 0)
  const most = providers.length > 1 && !only ? FEW : MOST_SHOWN
  const current = models.find(({ id }) => id === value)

  const choose = (id: string) => {
    onChange(id)
    setQuery('')
    box.current!.open = false
    box.current!.querySelector('summary')!.focus()
  }

  return (
    <details className="picker" ref={box}>
      <summary>
        <span className="muted">{label}</span>
        <strong>{current ? fullName(current) : ((name || value) || none)}</strong>
        {current && <span className="muted">{about(current)}</span>}
      </summary>
      <input
        type="search"
        aria-label={`Search: ${label}`}
        placeholder="Search by name"
        value={query}
        spellCheck={false}
        onChange={(e) => setQuery(e.target.value)}
      />
      {providers.length > 1 && (
        <div className="tags" role="group" aria-label="Show models of">
          {['', ...providers].map((provider) => (
            <button key={provider} aria-pressed={provider === only} onClick={() => setOnly(provider)}>
              {provider || 'All'}
            </button>
          ))}
        </div>
      )}
      <ul>
        {none && !typed && (
          <li>
            <button aria-pressed={!value} onClick={() => choose('')}>
              <strong>{none}</strong>
            </button>
          </li>
        )}
        {groups.map(({ provider, own }) => (
          <Fragment key={provider ?? ''}>
            {provider && (
              <li className="provider">
                {provider} <span className="muted">{own.length}</span>
              </li>
            )}
            {own.slice(0, most).map((model) => (
              <li key={model.id}>
                <button aria-pressed={model.id === value} title={model.id} onClick={() => choose(model.id)}>
                  <strong>{model.name}</strong>
                  {provider && <span className="tag">{provider}</span>}
                  <span className="muted">{about(model)}</span>
                </button>
              </li>
            ))}
            {own.length > most && (
              <li>
                {most === FEW ? (
                  <button className="link" onClick={() => setOnly(provider!)}>Show all {own.length} of {provider}</button>
                ) : (
                  <p className="muted">{own.length - most} more. Type a name to find them.</p>
                )}
              </li>
            )}
          </Fragment>
        ))}
      </ul>
      {groups.length === 0 && (
        <p className="muted">
          {models.length ? 'No model has this name.' : 'The list of models could not be loaded.'}{' '}
          {typed && !typed.includes(' ') && <button onClick={() => choose(typed)}>Use “{typed}” anyway</button>}
        </p>
      )}
    </details>
  )
}
