import { type ReactNode, useEffect, useRef, useState } from 'react'
import { API_SERVICES, cleanAddress, isProgram, needsKey, PROGRAMS, serviceName } from '../../shared/services'
import type { AiAccount, AiChoice, AiKey, AiModel, AiProgram, AiProgramStatus, AiService, AiStatus } from '../../shared/types'
import { Efforts, suggestEfforts } from './Efforts'
import { errorText } from './errors'
import { fullName, isTested, ModelPicker, TESTED } from './ModelPicker'

type SideName = 'cli' | 'api'

const blank = (service: AiService): AiChoice => ({
  service, address: '', model: service === 'openrouter' ? TESTED : '', modelName: '', effort: '', adviceEffort: '', backup: '', noRetention: false
})
const sideOf = ({ service }: AiChoice): SideName => (isProgram(service) ? 'cli' : 'api')
const isSame = (a: Pick<AiChoice, 'service' | 'address'>, b: Pick<AiChoice, 'service' | 'address'>) =>
  a.service === b.service && a.address === b.address

/** Who gets the text. The user reads this before anything is sent. */
export function termsOf({ service, address }: Pick<AiChoice, 'service' | 'address'>): string {
  if (service === 'claude') {
    return 'Your text goes to Anthropic, under the terms of your Claude account. This is for your own use: Anthropic does not let apps offer Claude plans to other people.'
  }
  if (service === 'codex') return 'Your text goes to OpenAI, under the terms of your ChatGPT account.'
  if (service === 'opencode') return 'Your text goes to the service that runs the model, which may keep it. OpenCode’s own free models are free for a limited time, and some use your text for training.'
  if (service === 'openrouter') return 'Whoever runs the model may keep your text, and may use it for training.'
  if (service === 'ollama') return 'Your text goes to Ollama on this computer. A model with “cloud” in its name sends it on to Ollama’s servers.'
  if (cleanAddress(address)?.startsWith('http://')) return 'Your text goes to the program at this address on your computer.'
  return `Your text goes to ${serviceName({ service, address })}, under the terms of your account there. It may keep your text.`
}

export function AiPart({ onAi, onDone }: { onAi?(status: AiStatus): void; onDone(): void }) {
  const [status, setStatus] = useState<AiStatus | null>(null)
  /** Null until the user has chosen: then both sides are half open. */
  const [side, setSide] = useState<SideName | null>(null)
  /** Each side keeps its own, so that going back and forth loses nothing. */
  const [drafts, setDrafts] = useState<{ cli: AiChoice | null; api: AiChoice }>({ cli: null, api: blank('openrouter') })
  /** No service offers the chosen model without keeping the text. */
  const [isImpossible, setIsImpossible] = useState(false)
  const [auto, setAuto] = useState(true)
  const [dailyLimit, setDailyLimit] = useState(50)
  const [error, setError] = useState('')

  useEffect(() => {
    window.api.aiStatus().then((now) => {
      setStatus(now)
      setAuto(now.settings.auto)
      setDailyLimit(now.settings.dailyLimit)
      setDrafts({
        cli: now.choices.find((choice) => sideOf(choice) === 'cli') ?? null,
        api: now.choices.find((choice) => sideOf(choice) === 'api') ?? blank('openrouter')
      })
      if (now.isSetUp) setSide(sideOf(now.settings))
    }, (e) => setError(errorText(e)))
  }, [])

  if (!status) return <p role="status">{error || 'Loading…'}</p>

  const choice = side && drafts[side]
  const change = (side: SideName) => (choice: AiChoice) => setDrafts((now) => ({ ...now, [side]: choice }))
  /** What was saved for a service comes back with it. */
  const start = (service: AiService) => status.choices.find((saved) => saved.service === service) ?? blank(service)
  const settings = choice && { ...choice, auto, dailyLimit }

  async function save() {
    try {
      onAi?.(await window.api.saveAiSettings(settings!))
      onDone()
    } catch (e) {
      setError(errorText(e))
    }
  }

  return (
    <>
      <p>The AI cites from your papers, marks unclear sentences and gives advice. It never writes for you.</p>
      <div className="split" data-side={side ?? 'none'}>
        <Side
          title="CLI" about="Claude Code, Codex or OpenCode on this computer, with your own plan. No key needed."
          isOpen={side === 'cli'} isClosed={side === 'api'} onOpen={() => setSide('cli')}
        >
          <CliSide choice={drafts.cli} isOpen={side === 'cli'} start={start} dailyLimit={dailyLimit} onChange={change('cli')} onUseKey={() => setSide('api')} />
        </Side>
        <div className="split-line" />
        <Side
          title="API key" about="OpenRouter, DeepSeek, NVIDIA, Kimi, Z.AI, OpenAI or another service, with your own key. Or Ollama on this computer, without one."
          isOpen={side === 'api'} isClosed={side === 'cli'} onOpen={() => setSide('api')}
        >
          <ApiSide
            choice={drafts.api} isOpen={side === 'api'} start={start} dailyLimit={dailyLimit} keys={status.keys} onChange={change('api')} onImpossible={setIsImpossible}
            onAccount={({ freeLimit }) => !status.isSetUp && setDailyLimit(freeLimit)}
            onStatus={(now) => {
              setStatus(now)
              onAi?.(now)
            }}
          />
        </Side>
      </div>

      <h3>Checks</h3>
      <label className="check">
        <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
        Check my sentences when I pause
      </label>
      <label htmlFor="ai-limit">Most requests in a day</label>
      <input
        id="ai-limit"
        type="number"
        min={0}
        value={dailyLimit}
        onChange={(e) => setDailyLimit(Math.max(0, Math.floor(e.target.valueAsNumber) || 0))}
      />
      <p className="muted">
        Sentences that are already in a draft are checked too, unless there are more than 40. Writing a paragraph usually takes
        about five requests. A check sends the sentences you wrote, their paragraph, the
        titles of your papers and matching extracts from your PDFs. <strong>Analyze</strong> sends the headings and sentences of your
        draft. Your PDF files and the comments in your draft are never sent.
      </p>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <span className="spacer" />
        <button onClick={onDone}>Cancel</button>
        <button className="primary" disabled={!choice?.model || (side === 'api' && isImpossible) || (choice.service === 'other' && !cleanAddress(choice.address))} onClick={save}>
          Save
        </button>
      </div>
    </>
  )
}

/** One half of the rectangle. When the other half is open, only its edge can be seen, like a window that was pushed aside. */
function Side({ title, about, isOpen, isClosed, onOpen, children }: {
  title: string
  about: string
  isOpen: boolean
  isClosed: boolean
  onOpen(): void
  children: ReactNode
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const pressed = useRef(false)
  // The button that was pressed is gone, so keyboard focus moves to what it opened.
  useEffect(() => {
    if (isOpen && pressed.current) heading.current?.focus({ preventScroll: true })
    pressed.current = false
  }, [isOpen])

  return (
    <section className="side" aria-label={title} data-open={isOpen}>
      {!isOpen && (
        <button
          className={isClosed ? 'side-edge' : 'side-door'}
          title={isClosed ? `Use ${title} instead` : undefined}
          onClick={() => {
            pressed.current = true
            onOpen()
          }}
        >
          <strong>{title}</strong>
          {!isClosed && <span className="muted">{about}</span>}
        </button>
      )}
      <div className="side-inside" inert={!isOpen}>
        <h3 ref={heading} tabIndex={-1}>
          {title}
        </h3>
        {children}
      </div>
    </section>
  )
}

interface SideProps<Choice> {
  choice: Choice
  isOpen: boolean
  start(service: AiService): AiChoice
  dailyLimit: number
  onChange(choice: AiChoice): void
}

const LOOKING = { state: 'looking', text: '', models: [] } as const
const ALL_PROGRAMS = Object.keys(PROGRAMS) as AiProgram[]

function CliSide({ choice, isOpen, start, dailyLimit, onChange, onUseKey }: SideProps<AiChoice | null> & { onUseKey(): void }) {
  const [found, setFound] = useState<Partial<Record<AiProgram, AiProgramStatus>>>({})
  const [times, setTimes] = useState(0)

  useEffect(() => {
    if (!isOpen) return
    let isOld = false
    setFound({})
    for (const program of ALL_PROGRAMS) {
      window.api.aiProgram(program, times > 0).catch((e): AiProgramStatus => ({ state: 'failed', text: errorText(e), models: [] })).then(
        (status) => !isOld && setFound((now) => ({ ...now, [program]: status }))
      )
    }
    return () => {
      isOld = true
    }
  }, [isOpen, times])

  const chosen = choice && found[choice.service as AiProgram]
  // The first model a program names is the one it suggests.
  const suggested = chosen?.models.find(({ id }) => isTested(id)) ?? (choice?.service === 'opencode' ? undefined : chosen?.models[0])
  useEffect(() => {
    if (choice && !choice.model && suggested) {
      onChange({ ...choice, model: suggested.id, modelName: fullName(suggested), ...suggestEfforts(choice.service, suggested) })
    }
  }, [choice, suggested])

  const isLooking = ALL_PROGRAMS.some((program) => !found[program])
  const noneWorks = !isLooking && ALL_PROGRAMS.every((program) => found[program]!.state !== 'ready')

  return (
    <>
      <fieldset className="programs">
        <legend>Program on this computer</legend>
        {ALL_PROGRAMS.map((program) => {
          const { state, text } = found[program] ?? LOOKING
          const { name, install } = PROGRAMS[program]
          return (
            <label className="check" key={program}>
              <input
                type="radio" name="ai-program" checked={choice?.service === program}
                disabled={state !== 'ready' && choice?.service !== program} onChange={() => onChange(start(program))}
              />
              <strong>{name}</strong>
              <span role="status" className={state === 'ready' ? 'works' : 'muted'}>
                {state === 'looking' && 'Looking…'}
                {state === 'ready' && 'Installed and signed in'}
                {state === 'missing' && (
                  <>
                    Not installed.{' '}
                    <a href={install} target="_blank" rel="noreferrer">
                      How to install it
                    </a>
                  </>
                )}
                {state !== 'missing' && text && <span className="muted">{state === 'ready' && '. '}{text}</span>}
              </span>
            </label>
          )
        })}
      </fieldset>
      <div className="actions">
        <button disabled={isLooking} onClick={() => setTimes(times + 1)}>
          Check again
        </button>
        {noneWorks && <button onClick={onUseKey}>Use an API key instead</button>}
      </div>
      {choice && chosen?.state === 'ready' && (
        <ModelPart key={choice.service} choice={choice} models={chosen.models} dailyLimit={dailyLimit} canTest onChange={onChange} />
      )}
    </>
  )
}

const ALL_SERVICES = Object.keys(API_SERVICES) as (keyof typeof API_SERVICES)[]

function ApiSide({ choice, isOpen, start, dailyLimit, keys, onChange, onImpossible, onStatus, onAccount }: SideProps<AiChoice> & {
  keys: AiKey[]
  onImpossible(isImpossible: boolean): void
  onStatus(status: AiStatus): void
  onAccount(account: AiAccount): void
}) {
  const [models, setModels] = useState<AiModel[]>([])
  const { service } = choice
  const address = service === 'other' ? (cleanAddress(choice.address) ?? '') : ''
  const key = keys.find((key) => isSame(key, { service, address }))
  const isPlaced = service !== 'other' || !!address

  useEffect(() => {
    if (!isOpen || !isPlaced) return
    let isOld = false
    setModels([])
    // Not for every letter of an address.
    const timer = setTimeout(() => {
      window.api.aiModels(service, address).then(
        (found) => !isOld && setModels(found),
        () => {
          // The picker says so, and a name can still be typed.
        }
      )
    }, service === 'other' ? 600 : 0)
    return () => {
      isOld = true
      clearTimeout(timer)
    }
  }, [isOpen, isPlaced, service, address, key?.end])

  return (
    <>
      <label>
        Service
        <select value={service} onChange={(e) => onChange(start(e.target.value as AiService))}>
          {ALL_SERVICES.map((id) => (
            <option key={id} value={id}>
              {API_SERVICES[id].name}
            </option>
          ))}
        </select>
      </label>
      {service === 'other' && (
        <>
          <label>
            Address
            <input
              type="url" placeholder="https://api.example.com/v1" value={choice.address} spellCheck={false}
              onChange={(e) => onChange({ ...choice, address: e.target.value })}
            />
          </label>
          <p className={choice.address && !address ? 'warning' : 'muted'} role="status">
            {choice.address && !address
              ? 'The address has to start with https://, or with http://localhost for a program on this computer.'
              : 'Any service that works like OpenAI’s, such as Mistral, Groq or Gemini, or LM Studio on this computer. Its documentation calls this the base URL.'}
          </p>
        </>
      )}
      {isPlaced && (
        <>
          {service !== 'ollama' && <KeyPart key={service + address} choice={{ service, address }} saved={key} onStatus={onStatus} onAccount={onAccount} />}
          <ModelPart key={`model ${service}`} choice={choice} models={models} dailyLimit={dailyLimit} canTest={!!key || !needsKey(service)} onChange={onChange} onImpossible={onImpossible} />
        </>
      )}
    </>
  )
}

/** The model, how much it thinks, who gets the text, and whether it all works. */
function ModelPart({ choice, models, dailyLimit, canTest, onChange, onImpossible }: {
  choice: AiChoice
  models: AiModel[]
  dailyLimit: number
  canTest: boolean
  onChange(choice: AiChoice): void
  onImpossible?(isImpossible: boolean): void
}) {
  const [test, setTest] = useState<{ state: 'running' | 'works' | 'failed'; text: string } | null>(null)
  const what = JSON.stringify(choice)
  const latest = useRef(what)
  latest.current = what
  useEffect(() => setTest(null), [what])

  const isOpenRouter = choice.service === 'openrouter'
  const find = (id: string) => models.find((model) => model.id === id)
  const impossible = choice.noRetention ? [find(choice.model), find(choice.backup)].find((model) => model && !model.noRetention) : undefined
  useEffect(() => onImpossible?.(!!impossible), [!impossible])
  const isOffered = (model: AiModel) => !choice.noRetention || model.noRetention

  async function runTest() {
    setTest({ state: 'running', text: 'Testing. This can take half a minute…' })
    const show = (state: 'works' | 'failed', text: string) => latest.current === what && setTest({ state, text })
    try {
      const { model, seconds } = await window.api.testAi({ ...choice, auto: true, dailyLimit })
      const name = find(model)?.name ?? model
      show('works', `It works. ${needsKey(choice.service) ? 'Your key is accepted, and ' : ''}${name} answered in ${Math.max(1, Math.round(seconds))} s.`)
    } catch (e) {
      show('failed', errorText(e))
    }
  }

  return (
    <>
      <h3>Model</h3>
      {choice.service === 'ollama' ? (
        <>
          <label>
            Name of the model
            <input
              list="ollama-models" placeholder="Such as qwen3:4b, or one you made" value={choice.model} spellCheck={false} autoComplete="off"
              onChange={(e) => onChange({ ...choice, model: e.target.value.trim(), modelName: e.target.value.trim() })}
            />
          </label>
          <datalist id="ollama-models">{models.map(({ id }) => <option key={id} value={id} />)}</datalist>
          <p className="muted">
            Ollama has to be running. Set its context length to 8k or more: on most computers it starts with 4k, and then it may not read all of a check.
          </p>
        </>
      ) : (
        <ModelPicker
          label="Use" value={choice.model} name={choice.modelName} models={models} isOffered={isOffered} none={choice.model ? undefined : 'Choose a model'}
          onChange={(id) => {
            const model = find(id)
            onChange({ ...choice, model: id, modelName: model ? fullName(model) : id, ...(model ? suggestEfforts(choice.service, model) : { effort: '', adviceEffort: '' }) })
          }}
        />
      )}
      {choice.model && <Efforts choice={choice} model={find(choice.model)} onChange={(changes) => onChange({ ...choice, ...changes })} />}
      {isOpenRouter && (
        <>
          <ModelPicker
            label="When it is busy" value={choice.backup} models={models} isOffered={(model) => isOffered(model) && model.id !== choice.model}
            none="Wait and try again" onChange={(backup) => onChange({ ...choice, backup })}
          />
          <label className="check">
            <input type="checkbox" checked={choice.noRetention} onChange={(e) => onChange({ ...choice, noRetention: e.target.checked })} />
            Only use services that do not keep my text
          </label>
        </>
      )}
      {impossible ? (
        <p className="warning" role="status">
          No service offers {impossible.name} without keeping your text. Choose another model, or turn this off.
        </p>
      ) : (
        !choice.noRetention && <p className="warning">{termsOf(choice)}</p>
      )}
      <div className="actions test">
        <button onClick={runTest} disabled={!canTest || !!impossible || !choice.model || test?.state === 'running'}>
          Test
        </button>
        <span role="status" className={test?.state === 'failed' ? 'error' : test?.state === 'works' ? 'works' : 'muted'}>
          {test?.text ?? (canTest ? 'Sends a made-up sentence, not your text. Uses one request.' : 'Add a key first.')}
        </span>
      </div>
    </>
  )
}

function KeyPart({ choice, saved, onStatus, onAccount }: {
  choice: Pick<AiChoice, 'service' | 'address'>
  saved: AiKey | undefined
  onStatus(status: AiStatus): void
  onAccount(account: AiAccount): void
}) {
  const [adding, setAdding] = useState(false)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [account, setAccount] = useState<AiAccount | null>(null)
  const name = serviceName(choice)
  const { keyPage } = API_SERVICES[choice.service as keyof typeof API_SERVICES]
  const isOpenRouter = choice.service === 'openrouter'

  useEffect(() => {
    setAccount(null)
    if (!saved || !isOpenRouter) return
    setError('')
    window.api.aiAccount().then((found) => {
      setAccount(found)
      onAccount(found)
    }, (e) => setError(errorText(e)))
  }, [saved?.from, saved?.end])

  async function save(value: string) {
    setBusy(true)
    setError('')
    try {
      onStatus(await window.api.saveAiKey(choice.service, choice.address, value))
      setKey('')
      setAdding(false)
    } catch (e) {
      setError(errorText(e))
    }
    setBusy(false)
  }

  return (
    <>
      <h3>Key</h3>
      {saved && !adding ? (
        <div className="actions">
          <span className="spacer">
            Your key ends in <code>{saved.end}</code>
            {saved.from === 'env' && ' and is in the .env file'}.{' '}
            {account && (
              <span className="works">
                OpenRouter accepts it: {account.freeLimit.toLocaleString()} free requests a day, {account.freeUsed.toLocaleString()} used today.
              </span>
            )}
          </span>
          <button onClick={() => setAdding(true)}>Use another key</button>
          {saved.from === 'app' && (
            <button className="danger-text" disabled={busy} onClick={() => save('')}>
              Remove
            </button>
          )}
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void save(key)
          }}
        >
          <label htmlFor="ai-key">
            {choice.service === 'other' ? 'Key, if it needs one' : `${name} key`}
          </label>
          <div className="row">
            <input id="ai-key" type="password" autoComplete="off" placeholder={isOpenRouter ? 'sk-or-…' : ''} value={key} onChange={(e) => setKey(e.target.value)} />
            <button className="primary" disabled={busy || !key.trim()}>
              {busy ? 'Checking…' : 'Add key'}
            </button>
            {adding && (
              <button type="button" onClick={() => setAdding(false)}>
                Back
              </button>
            )}
          </div>
          <p className="muted">
            {keyPage && (
              <>
                {isOpenRouter ? 'Make one for free at' : 'Make one at'}{' '}
                <a href={keyPage} target="_blank" rel="noreferrer">
                  {keyPage.slice('https://'.length)}
                </a>
                .{' '}
              </>
            )}
            It is kept in a file in your home folder on this computer, and is only sent to {name}.
          </p>
        </form>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </>
  )
}
