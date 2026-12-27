import type { StateCommand } from '@codemirror/state'
import type { ReactNode } from 'react'
import { Icon } from './Icon'
import { clearStyles, type Format, type ListName, moveItem, putFootnote, putPart, resumeList, setHeading, setPlace, type Style, toggleList, toggleStyle } from './editor/textView'

const MAC = navigator.platform.startsWith('Mac')
const key = (name: string) => (MAC ? name.replace('Ctrl+', '⌘').replace('Shift+', '⇧') : name)

const PLACES = [
  { name: 'flushleft', label: 'Align left', keys: 'Ctrl+Shift+L', lines: [12, 8, 11, 6] },
  { name: 'center', label: 'Center', keys: 'Ctrl+Shift+E', lines: [8, 12, 6, 10] },
  { name: 'flushright', label: 'Align right', keys: 'Ctrl+Shift+R', lines: [12, 8, 11, 6] },
  { name: '', label: 'Justify, as the paper does by itself', keys: 'Ctrl+Shift+J', lines: [12, 12, 12, 12] }
]
const MORE_STYLES: { style: Style; name: string; keys?: string; sample: ReactNode }[] = [
  { style: 'textsuperscript', name: 'Superscript', keys: 'Ctrl+.', sample: <>x<sup>2</sup></> },
  { style: 'textsubscript', name: 'Subscript', keys: 'Ctrl+,', sample: <>x<sub>2</sub></> },
  { style: 'textsc', name: 'Small capitals', sample: <span style={{ fontVariant: 'small-caps' }}>Ab</span> },
  { style: 'texttt', name: 'Code', sample: <code>ab</code> }
]
const LISTS: { list: ListName; label: string; name: string; sample: string }[] = [
  { list: 'itemize', label: '\\textbullet', name: 'Bullets', sample: '•' },
  { list: 'itemize', label: '--', name: 'Dashes', sample: '–' },
  { list: 'enumerate', label: '\\arabic*.', name: 'Numbers', sample: '1. 2. 3.' },
  { list: 'enumerate', label: '(\\arabic*)', name: 'Numbers in brackets', sample: '(1) (2) (3)' },
  { list: 'enumerate', label: '(\\alph*)', name: 'Letters', sample: '(a) (b) (c)' },
  { list: 'enumerate', label: '\\Alph*.', name: 'Capital letters', sample: 'A. B. C.' },
  { list: 'enumerate', label: '\\roman*.', name: 'Roman numbers', sample: 'i. ii. iii.' },
  { list: 'description', label: '', name: 'Terms with a meaning', sample: '' }
]
const SYMBOLS =
  '– — … · • ° × ÷ ± − ≤ ≥ < > ≠ ≈ ∼ ∝ ∞ → ← ↔ ⇒ ↑ ↓ ∑ ∏ ∫ √ ∂ ∇ ∈ ∅ ∩ ∪ α β γ δ ε η θ κ λ μ π ρ σ τ φ χ ψ ω Γ Δ Θ Λ Σ Φ Ω € £ § ¶ † ‡ © ® ™ ä é ö ü ß ñ ç ø å'.split(' ')

export type Insert = 'formula' | 'figure' | 'table' | 'code' | 'link' | 'reference'

interface Props {
  format: Format
  run(command: StateCommand): void
  /** Types a character. */
  type(text: string): void
  onInsert(kind: Insert): void
  onUndo(): void
  onRedo(): void
  onFind(): void
  onCite(): void
}

/** Four lines of text of these lengths, on the left, in the middle or on the right. */
const lines = (name: string, lengths: number[]) =>
  lengths.map((length, i) => `M${name === 'center' ? 8 - length / 2 : name === 'flushright' ? 14 - length : 2} ${3.5 + i * 3}h${length}`).join('')

/** The buttons above the draft in the Text view. */
export function FormatBar({ format, run, type, onInsert, onUndo, onRedo, onFind, onCite }: Props) {
  const { styles, heading, list, place } = format
  const toggle = (style: Style, name: string, keys: string, sample: ReactNode) => (
    <button aria-pressed={styles.includes(style)} aria-label={name} title={`${name} (${key(keys)})`} onClick={() => run(toggleStyle(style))}>
      {sample}
    </button>
  )
  const icon = (label: string, path: string, onClick: () => void, more: { disabled?: boolean; pressed?: boolean; keys?: string } = {}) => (
    <button
      key={label}
      className="icon"
      aria-label={label}
      aria-pressed={more.pressed}
      disabled={more.disabled}
      title={label + (more.keys ? ` (${key(more.keys)})` : '')}
      onClick={onClick}
    >
      <Icon path={path} />
    </button>
  )
  /** An entry of a menu, which closes when it is chosen. */
  const item = (menu: string, name: string, about: string, onClick: () => void, disabled = false) => (
    <button key={name} popoverTarget={menu} popoverTargetAction="hide" disabled={disabled} onClick={onClick}>
      <strong>{name}</strong>
      <span>{about}</span>
    </button>
  )

  return (
    <div
      className="format-bar"
      role="group"
      aria-label="Format"
      // Keeps the selection in the draft while a button is pressed.
      onMouseDown={(event) => (event.target as Element).closest('button') && event.preventDefault()}
    >
      <div>
        {icon('Undo', 'M5 3 2 6l3 3M2 6h7.5a4 4 0 0 1 0 8H6', onUndo, { disabled: !format.canUndo, keys: 'Ctrl+Z' })}
        {icon('Redo', 'm11 3 3 3-3 3M14 6H6.5a4 4 0 0 0 0 8H10', onRedo, { disabled: !format.canRedo, keys: 'Ctrl+Y' })}
      </div>
      <div data-tour="headings">
        <select
          aria-label="Paragraph style"
          value={place === 'quote' ? 'quote' : heading}
          onChange={(e) => run(e.target.value === 'quote' || place === 'quote' ? setPlace(e.target.value === 'quote' ? 'quote' : '') : setHeading(e.target.value))}
        >
          <option value="">Text</option>
          <option value="section">Heading</option>
          <option value="subsection">Subheading</option>
          <option value="subsubsection">Small heading</option>
          <option value="quote">Quote</option>
        </select>
      </div>
      <div data-tour="styles">
        {toggle('textbf', 'Bold', 'Ctrl+B', <b>B</b>)}
        {toggle('emph', 'Italic', 'Ctrl+I', <i>I</i>)}
        {toggle('underline', 'Underline', 'Ctrl+U', <u>U</u>)}
        <button className="opens" popoverTarget="style-menu" aria-label="More styles" title="More styles" aria-pressed={MORE_STYLES.some(({ style }) => styles.includes(style))}>
          x<sup>2</sup>
        </button>
        <div id="style-menu" className="menu below" popover="auto">
          {MORE_STYLES.map(({ style, name, keys, sample }) => (
            <button key={style} popoverTarget="style-menu" aria-pressed={styles.includes(style)} onClick={() => run(toggleStyle(style))}>
              <span className="sample">{sample}</span> {name} {keys && <kbd>{key(keys)}</kbd>}
            </button>
          ))}
          <button popoverTarget="style-menu" onClick={() => run(clearStyles)}>
            <span className="sample">T</span> No styles <kbd>{key('Ctrl+\\')}</kbd>
          </button>
        </div>
      </div>
      <div>
        {PLACES.map(({ name, label, keys, lines: lengths }) =>
          icon(label, lines(name, lengths), () => run(setPlace(name)), { pressed: place === name, keys })
        )}
      </div>
      <div data-tour="lists">
        {icon('Bulleted list', 'M6 4h8M6 8h8M6 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01', () => run(toggleList('itemize')), { pressed: list === 'itemize', keys: 'Ctrl+Shift+8' })}
        {icon('Numbered list', 'M7 4h7M7 8h7M7 12h7M2 3l1-.7V6M2 10.2c0-1 1.8-1 1.8.1 0 .8-1.8 1.4-1.8 2.7h2', () => run(toggleList('enumerate')), { pressed: list === 'enumerate', keys: 'Ctrl+Shift+7' })}
        <button className="opens" popoverTarget="list-menu" aria-label="Kinds of lists" title="Kinds of lists" aria-pressed={list === 'description'} />
        <div id="list-menu" className="menu below" popover="auto">
          {LISTS.map(({ list: kind, label, name, sample }) => (
            <button key={name} popoverTarget="list-menu" aria-pressed={list === kind && format.label === label} onClick={() => run(toggleList(kind, label))}>
              {sample ? <span className="sample">{sample}</span> : <strong className="sample">Term</strong>} {name}
            </button>
          ))}
          <button popoverTarget="list-menu" aria-pressed={format.isResumed} disabled={list !== 'enumerate'} onClick={() => run(resumeList)}>
            <span className="sample">4. 5.</span> Continue the numbers above
          </button>
          <p className="muted">You can also type “- ” or “1. ” to start a list.</p>
        </div>
        {icon('One level up', 'M8 4h6M8 8h6M8 12h6M5 5.5 2.5 8 5 10.5', () => run(moveItem(-1)), { disabled: !list, keys: 'Shift+Tab' })}
        {icon('One level deeper', 'M8 4h6M8 8h6M8 12h6M2.5 5.5 5 8l-2.5 2.5', () => run(moveItem(1)), { disabled: !list, keys: 'Tab' })}
      </div>
      <div>
        <button data-tour="cite" title="Pick a paper to cite. You can also type @ in the text." onClick={onCite}>
          Cite
        </button>
        <button data-tour="insert" onClick={() => onInsert('formula')}>Formula</button>
        <button className="opens" data-tour="insert" popoverTarget="insert-menu">
          Insert
        </button>
        <div id="insert-menu" className="menu below wide" popover="auto">
          {item('insert-menu', 'Image', 'With a caption. You can also paste or drop one.', () => onInsert('figure'))}
          {item('insert-menu', 'Table', 'Type the cells, or paste them from Excel', () => onInsert('table'))}
          {item('insert-menu', 'Reference', '“Figure 2” or “Section 3”, always with the right number', () => onInsert('reference'))}
          {item('insert-menu', format.isLink ? 'Change link' : 'Link', key('Ctrl+K'), () => onInsert('link'))}
          {item('insert-menu', 'Footnote', key('Ctrl+Alt+F'), () => run(putFootnote), !format.canNote)}
          {item('insert-menu', 'Code', 'Printed exactly as written', () => onInsert('code'))}
          {item('insert-menu', 'Abstract', 'At the start of the paper', () => run(putPart('abstract')))}
          {item('insert-menu', 'Table of contents', 'Below the title and abstract', () => run(putPart('tableofcontents')))}
          {item('insert-menu', 'Page break', 'What follows starts on a new page', () => run(putPart('newpage')))}
          {item('insert-menu', 'Note to yourself', 'Not printed in the paper', () => run(putPart('comment')))}
        </div>
        <button className="opens" popoverTarget="symbol-menu" aria-label="Symbol" title="Symbol">
          Ω
        </button>
        <div id="symbol-menu" className="menu below symbols" popover="auto" role="group" aria-label="Symbols">
          {SYMBOLS.map((symbol) => (
            <button key={symbol} onClick={() => type(symbol)}>
              {symbol}
            </button>
          ))}
        </div>
      </div>
      <div>{icon('Find and replace', 'M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10ZM10.7 10.7 14 14', onFind, { keys: 'Ctrl+F' })}</div>
    </div>
  )
}
