import type { MathfieldElement } from 'mathlive'
import { useEffect, useRef, useState } from 'react'
import type { FormulaTarget } from './editor/textView'

/** `#@` is what is selected or before the cursor, and `#?` an empty box. */
const PARTS: [shown: string, name: string, latex: string][] = [
  ['x⁄y', 'Fraction', '\\frac{#@}{#?}'], ['( )', 'Brackets', '\\left(#@\\right)'], ['xⁿ', 'Power', '#@^{#?}'], ['xₙ', 'Index', '#@_{#?}'], ['√', 'Square root', '\\sqrt{#0}'],
  ['∑', 'Sum', '\\sum_{#?}^{#?}'], ['∏', 'Product', '\\prod_{#?}^{#?}'], ['∫', 'Integral', '\\int_{#?}^{#?}'],
  ['α', 'Alpha', '\\alpha'], ['β', 'Beta', '\\beta'], ['θ', 'Theta', '\\theta'], ['λ', 'Lambda', '\\lambda'], ['μ', 'Mu', '\\mu'],
  ['σ', 'Sigma', '\\sigma'], ['×', 'Times', '\\times'], ['≤', 'At most', '\\leq'], ['≥', 'At least', '\\geq'], ['≠', 'Not equal', '\\neq'],
  ['≈', 'About', '\\approx'], ['∈', 'In', '\\in'], ['→', 'Arrow', '\\to'], ['∞', 'Infinity', '\\infty'],
  ['∂', 'Partial', '\\partial'], ['∇', 'Nabla', '\\nabla'], ['ℝ', 'Real numbers', '\\mathbb{R}'], ['⋯', 'Dots', '\\cdots'],
  ['x̂', 'Hat', '\\hat{#@}'], ['x̄', 'Bar', '\\bar{#@}'], ['Vec', 'Vector', '\\vec{#@}'],
  ['Matrix', 'Matrix', '\\begin{bmatrix}#? & #?\\\\ #? & #?\\end{bmatrix}'], ['Cases', 'Cases', '\\begin{cases}#? & #?\\\\ #? & #?\\end{cases}'],
  ['Lines', 'Several lines', '\\begin{aligned}#? &= #?\\\\ &= #?\\end{aligned}']
]

const ROWS = [['Add row', 'addRowAfter'], ['Add column', 'addColumnAfter'], ['Delete row', 'removeRow'], ['Delete column', 'removeColumn']] as const

interface Props {
  target?: FormulaTarget
  onSave(latex: string, display: boolean): void
  onClose(): void
}

export function FormulaDialog({ target, onSave, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const place = useRef<HTMLDivElement>(null)
  const field = useRef<MathfieldElement>(null)
  const math = useRef<typeof import('./editor/math')>(null)
  const [hasRows, setHasRows] = useState(false)
  const [isText, setIsText] = useState(false)
  const [display, setDisplay] = useState(target?.display ?? false)
  const [failed, setFailed] = useState(false)

  const save = () => {
    if (!field.current) return
    onSave(math.current!.latexOf(field.current), display)
    dialog.current!.close()
  }
  useEffect(() => {
    dialog.current!.showModal()
    let isOpen = true
    import('./editor/math').then(
      (loaded) => {
        if (!isOpen) return
        math.current = loaded
        const made = loaded.formulaField(place.current!, target?.latex ?? '')
        const look = () => setHasRows(made.value.includes('\\begin{'))
        made.addEventListener('input', look)
        look()
        made.addEventListener('mode-change', () => setIsText(made.mode === 'text'))
        made.setAttribute('aria-label', 'Formula')
        field.current = made
        made.focus()
      },
      () => setFailed(true)
    )
    return () => {
      isOpen = false
    }
  }, [])

  return (
    <dialog
      ref={dialog}
      className="formula-dialog"
      onClose={onClose}
      aria-labelledby="formula-title"
      onKeyDownCapture={(e) => {
        // The field has another use for it.
        if (e.key !== 'Escape') return
        e.preventDefault()
        e.stopPropagation()
        dialog.current!.close()
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || (e.target as Element).tagName !== 'MATH-FIELD') return
        e.preventDefault()
        save()
      }}
    >
      <h2 id="formula-title">Formula</h2>
      <p>
        Type it the way you would say it. For example, <kbd>x^2</kbd>, <kbd>1/2</kbd>, <kbd>sqrt</kbd>, <kbd>alpha</kbd> or{' '}
        <kbd>&lt;=</kbd>. The arrow keys move between the parts.
      </p>
      <div ref={place} className="formula-field" />
      {failed && (
        <p className="error" role="alert">
          The formula editor could not be loaded. Close this and try again.
        </p>
      )}
      {/* The cursor stays in the field. */}
      <div className="formula-parts" role="group" aria-label="Symbols" onMouseDown={(e) => e.preventDefault()}>
        {PARTS.map(([shown, name, latex]) => (
          <button
            key={name}
            title={name}
            aria-label={name}
            onClick={() => field.current?.insert(latex, { focus: true, selectionMode: 'placeholder' })}
          >
            {shown}
          </button>
        ))}
        <button
          title="Bold: what is selected, or the letter before the cursor"
          aria-label="Bold"
          onClick={() => {
            if (field.current!.selectionIsCollapsed) field.current!.executeCommand('extendSelectionBackward')
            field.current!.applyStyle({ variantStyle: 'bold' })
            field.current!.executeCommand('moveToNextChar')
          }}
        >
          <b>x</b>
        </button>
        <button
          title="Words, such as “if”. Click again to go on with the formula."
          aria-label="Words"
          aria-pressed={isText}
          onClick={() => {
            field.current!.executeCommand(['switchMode', isText ? 'math' : 'text'])
            field.current!.focus()
          }}
        >
          Abc
        </button>
      </div>
      {hasRows && (
        <div className="formula-parts" role="group" aria-label="Rows and columns" onMouseDown={(e) => e.preventDefault()}>
          {ROWS.map(([name, command]) => (
            <button
              key={command}
              onClick={() => {
                field.current!.executeCommand(command)
                field.current!.focus()
              }}
            >
              {name}
            </button>
          ))}
        </div>
      )}
      <label className="check">
        <input type="checkbox" checked={display} onChange={(e) => setDisplay(e.target.checked)} />
        On a line of its own
      </label>
      <div className="actions">
        {target && (
          <button
            onClick={() => {
              onSave('', display)
              dialog.current!.close()
            }}
          >
            Delete formula
          </button>
        )}
        <span className="spacer" />
        <button onClick={() => dialog.current!.close()}>Cancel</button>
        <button className="primary" onClick={save}>
          {target ? 'Save' : 'Insert'}
        </button>
      </div>
    </dialog>
  )
}
