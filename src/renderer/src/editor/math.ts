// Loaded when a draft has its first formula, since MathLive is large.
import 'mathlive/fonts.css'
import 'mathlive/static.css'
import { convertLatexToMarkup, MathfieldElement } from 'mathlive'

// The fonts come from the stylesheet above.
MathfieldElement.fontsDirectory = null
MathfieldElement.soundsDirectory = null

/** What only MathLive knows. LaTeX would stop with an error. */
const UNKNOWN = /\\(?:differentialD|exponentialE|imaginary[IJ]|doubleprime|degree|questeq|coloneq|Colon|twoheadrightarrowtail)(?![a-zA-Z])/

/** A field in `place` to type a formula in, which only writes LaTeX that works everywhere. */
export function formulaField(place: HTMLElement, latex: string): MathfieldElement {
  const field = new MathfieldElement({ mathVirtualKeyboardPolicy: 'manual' })
  field.value = latex
  // It only takes shortcuts once it is on the page.
  place.replaceChildren(field)
  const known = Object.entries(field.inlineShortcuts).filter(([, shortcut]) => !UNKNOWN.test(typeof shortcut === 'string' ? shortcut : shortcut.value))
  field.inlineShortcuts = { ...Object.fromEntries(known), "''": '^{\\prime\\prime}' }
  return field
}

/** Without the boxes that were left empty. */
export const latexOf = (field: MathfieldElement) => field.value.replace(/\\placeholder(?:\[[^\]]*\])?\{([^{}]*)\}/g, '$1').trim()

export { convertLatexToMarkup }
