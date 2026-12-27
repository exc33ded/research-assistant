import { useState } from 'react'
import { Dialog } from './Dialog'

interface Props {
  code?: string
  onSave(code: string): void
  onClose(): void
}

export function CodeDialog({ code, onSave, onClose }: Props) {
  const [text, setText] = useState(code ?? '')
  return (
    <Dialog title="Code" className="code-dialog" save={code === undefined ? 'Insert' : 'Save'} canSave={!!text.trim()} onSave={() => onSave(text.replace(/\s+$/, ''))} onClose={onClose}>
      <p>It is printed exactly as you write it here. LaTeX does not wrap long lines, so keep them under about 80 characters.</p>
      <textarea aria-label="Code" autoFocus spellCheck={false} rows={12} value={text} onChange={(event) => setText(event.target.value)} />
    </Dialog>
  )
}
