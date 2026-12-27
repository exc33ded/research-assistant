import { type MouseEvent, useLayoutEffect, useRef } from 'react'
import { serviceName } from '../../shared/services'
import type { AdviceKind, AiStatus, Work } from '../../shared/types'
import { ENGLISH, type English } from './editor/grammar'
import { aboutWork, ACTIONS, LABELS, type ReviewAction, type ReviewItem, signOf } from './editor/review'
import type { AdvicePoint, ReviewerState } from './editor/reviewer'
import { AiSwitch } from './AiSwitch'

interface Props {
  ai: AiStatus | null
  state: ReviewerState
  english: English | null
  onEnglish(english: English | null): void
  onAction(item: ReviewItem, action: ReviewAction): void
  onGoTo(item: { key: string }): void
  /** Without a point, all of it. */
  onDismissAdvice(point?: AdvicePoint): void
  onCheckAll(): void
  onStop(): void
  onAi(status: AiStatus): void
  onSettings(): void
  onClose(): void
}

const ADVICE_LABELS: Record<AdviceKind, string> = {
  structure: 'Structure',
  claim: 'Claim goes too far',
  missing: 'Something is missing',
  logic: 'Does not follow',
  repeated: 'Said before'
}

const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

function statusText(ai: AiStatus, { checking, error, unchecked }: ReviewerState): string {
  if (checking) return 'Checking…'
  if (ai.pausedUntil) {
    const other = ai.choices.length > 1 ? ' You can switch to another AI below.' : ''
    return `${serviceName(ai.settings)} is busy, or its limit is reached. Checks go on at ${time(ai.pausedUntil)}.${other}`
  }
  if (error) return error
  if (unchecked === 0) return 'Every finished sentence has been checked.'
  return `${unchecked} ${unchecked === 1 ? 'sentence has' : 'sentences have'} not been checked.`
}

function WorkDetails({ work }: { work: Work }) {
  const { href, byline, abstract } = aboutWork(work)
  return (
    <>
      <p>
        <a href={href} target="_blank" rel="noreferrer">
          {work.title}
        </a>
        <br />
        <span className="muted">{byline}</span>
      </p>
      <details>
        <summary>What it is about</summary>
        <p>{abstract}</p>
      </details>
    </>
  )
}

export function ReviewPanel({ ai, state, english, onEnglish, onAction, onGoTo, onDismissAdvice, onCheckAll, onStop, onAi, onSettings, onClose }: Props) {
  /** Where something was just dealt with, so that keyboard focus can move to what takes its place. */
  const handled = useRef<{ list: Element; index: number }>(undefined)
  const handle = ({ currentTarget }: MouseEvent, index: number) => {
    handled.current = { list: currentTarget.closest('ul')!, index }
  }
  useLayoutEffect(() => {
    if (!handled.current) return
    const { list, index } = handled.current
    handled.current = undefined
    const row = list.children[Math.min(index, list.children.length - 1)]
    ;(row?.querySelector('button') ?? (list as HTMLElement)).focus()
  }, [state.items, state.analysis])

  const seen = new Map<string, number>()
  const rowKey = ({ kind, key }: ReviewItem) => {
    const count = seen.get(kind + key) ?? 0
    seen.set(kind + key, count + 1)
    return `${kind} ${count} ${key}`
  }

  return (
    <section className="review" aria-label="Review">
      <div className="section-head">
        <h2>Review</h2>
        <button className="dismiss" onClick={onClose} aria-label="Close review">
          ×
        </button>
      </div>

      {ai && (
        <>
          <p role="status">{ai.isReady ? statusText(ai, state) : 'The AI is not set up yet.'}</p>
          {ai.isReady && <AiSwitch ai={ai} onAi={onAi} onSettings={onSettings} />}
          <div className="actions">
            {ai.isReady && (
              <button onClick={state.everything ? onStop : onCheckAll} disabled={!state.everything && state.unchecked === 0}>
                {state.everything ? 'Stop checking' : 'Check whole draft'}
              </button>
            )}
            {!ai.isReady && <button onClick={onSettings}>AI settings</button>}
          </div>
          {ai.isReady && (
            <p className="muted">
              Checks while you write: {ai.settings.auto ? 'on' : 'off'}. {ai.usedToday} of {ai.settings.dailyLimit} requests
              used today.
            </p>
          )}
        </>
      )}

      <label className="muted">
        Spelling and grammar{' '}
        <select value={english ?? ''} onChange={(e) => onEnglish((e.target.value || null) as English | null)}>
          {Object.keys(ENGLISH).map((name) => (
            <option key={name} value={name}>
              {name} English
            </option>
          ))}
          <option value="">Off</option>
        </select>
      </label>

      {state.analyzing && <p role="status">Reading your draft for advice. This can take a minute.</p>}
      {state.analysisError && (
        <p className="error" role="alert">
          {state.analysisError}
        </p>
      )}
      {state.analysis && (
        <section className="advice" aria-label="Advice">
          <div className="section-head">
            <h3>Advice on {state.analysis.selection ? 'the part you selected' : 'your draft'}</h3>
            <button className="dismiss" onClick={() => onDismissAdvice()} aria-label="Dismiss all advice">
              ×
            </button>
          </div>
          {state.analysis.understood && (
            <p>
              <strong>What a reader takes from it:</strong> {state.analysis.understood}
            </p>
          )}
          {state.analysis.points.length === 0 && <p className="muted">Nothing else to point out.</p>}
          <ul tabIndex={-1}>
            {state.analysis.points.map((point, index) => (
              <li key={point.key + point.advice}>
                <span className="review-label">{ADVICE_LABELS[point.kind]}</span>
                <p>{point.advice}</p>
                {point.changed ? (
                  <p className="muted">You have changed this sentence since: {point.text}</p>
                ) : (
                  <button className="review-sentence" onClick={() => onGoTo(point)} title="Show in the draft">
                    {point.text}
                  </button>
                )}
                <div className="actions">
                  <button
                    onClick={(e) => {
                      handle(e, index)
                      onDismissAdvice(point)
                    }}
                  >
                    Done
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {state.items.length > 0 && <p className="muted">These are the AI’s opinions. You decide.</p>}
      <ul tabIndex={-1} aria-label="Things to look at">
        {state.items.map((item, index) => (
          <li key={rowKey(item)}>
            <span className={`review-label review-label-${item.kind}`}>
              {item.kind !== 'cited' && <i className={`review-sign review-sign-${signOf(item.kind)}`} />} {LABELS[item.kind]}
            </span>
            <button className="review-sentence" onClick={() => onGoTo(item)} title="Show in the draft">
              {item.sentence}
            </button>
            {item.message && <p>{item.message}</p>}
            {item.paper && (
              <p>
                <strong>{item.paper.title}</strong>
                {item.source?.quote && (
                  <>
                    , page {item.source.page}: <q>{item.source.quote}</q>
                  </>
                )}
              </p>
            )}
            {item.work && <WorkDetails work={item.work} />}
            {item.reference && (
              <p>
                <strong>{item.reference.title}</strong>
              </p>
            )}
            <div className="actions">
              {ACTIONS[item.kind].map(([action, label]) => (
                <button
                  key={action}
                  onClick={(e) => {
                    if (action !== 'open') handle(e, index)
                    onAction(item, action)
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
