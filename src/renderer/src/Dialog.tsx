import { type ReactNode, type RefObject, useEffect, useId, useRef } from 'react'

interface Props {
  title: string
  className?: string
  /** The label of the main button. */
  save: string
  canSave?: boolean
  onSave(): void
  /** After the window has closed. */
  onClose(): void
  /** More buttons, on the left. */
  actions?: (close: () => void) => ReactNode
  children: ReactNode
}

/** A window for something that is put into the draft. Enter saves, and Esc closes it. */
export function Dialog({ title, className, save, canSave = true, onSave, onClose, actions, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  useOpen(dialog)
  const close = () => dialog.current!.close()
  return (
    <dialog ref={dialog} className={className} onClose={onClose} aria-labelledby={id}>
      <form
        method="dialog"
        onSubmit={(event) => {
          event.preventDefault()
          if (!canSave) return
          onSave()
          close()
        }}
      >
        <h2 id={id}>{title}</h2>
        {children}
        <div className="actions">
          {actions?.(close)}
          <span className="spacer" />
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={!canSave}>
            {save}
          </button>
        </div>
      </form>
    </dialog>
  )
}

export function useOpen(dialog: RefObject<HTMLDialogElement | null>) {
  useEffect(() => {
    // React's strict mode runs this twice.
    if (!dialog.current!.open) dialog.current!.showModal()
  }, [])
}
