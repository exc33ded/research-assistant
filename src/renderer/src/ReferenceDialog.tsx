import { useEffect, useRef } from 'react'
import { useOpen } from './Dialog'
import type { Target } from './editor/floats'

interface Props {
  targets: Target[]
  onChoose(target: Target): void
  onClose(): void
}

/** Picks a section, figure, table or equation to refer to. */
export function ReferenceDialog({ targets, onChoose, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  useOpen(dialog)
  return (
    <dialog ref={dialog} className="reference-dialog" onClose={onClose} aria-labelledby="reference-title">
      <h2 id="reference-title">Refer to</h2>
      <p>The number changes by itself when you move or add something.</p>
      {targets.length === 0 && <p className="muted">There is nothing to refer to yet. Add a heading, an image, a table or a formula on a line of its own.</p>}
      <ul>
        {targets.map((target) => (
          <li key={target.at}>
            <button
              onClick={() => {
                onChoose(target)
                dialog.current!.close()
              }}
            >
              <strong>
                {target.kind} {target.number}
              </strong>{' '}
              {target.kind === 'Equation' ? <Formula latex={target.title} /> : target.title || <span className="muted">No caption yet</span>}
            </button>
          </li>
        ))}
      </ul>
      <div className="actions">
        <span className="spacer" />
        <button onClick={() => dialog.current!.close()}>Cancel</button>
      </div>
    </dialog>
  )
}

function Formula({ latex }: { latex: string }) {
  const place = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    // MathLive escapes the text in a formula.
    void import('./editor/math').then(({ convertLatexToMarkup }) => {
      if (place.current) place.current.innerHTML = convertLatexToMarkup(latex, { defaultMode: 'inline-math' })
    })
  }, [latex])
  return <span ref={place}>{latex}</span>
}
