import { useState } from 'react'
import { Dialog } from './Dialog'
import type { Link } from './editor/textView'

interface Props {
  link: Link & { isNew: boolean }
  onSave(link: Link): void
  onClose(): void
}

export function LinkDialog({ link, onSave, onClose }: Props) {
  const [address, setAddress] = useState(link.address)
  const [text, setText] = useState(link.text)
  return (
    <Dialog
      title="Link"
      className="link-dialog"
      save={link.isNew ? 'Insert' : 'Save'}
      canSave={!!address.trim()}
      onSave={() => onSave({ address, text })}
      onClose={onClose}
      actions={(close) =>
        !link.isNew && (
          <button
            type="button"
            onClick={() => {
              onSave({ address: '', text: link.text })
              close()
            }}
          >
            Remove link
          </button>
        )
      }
    >
      <label>
        Address
        <input value={address} autoFocus placeholder="https://" onChange={(event) => setAddress(event.target.value)} />
      </label>
      <label>
        Text
        <input value={text} placeholder="The same as the address" onChange={(event) => setText(event.target.value)} />
      </label>
    </Dialog>
  )
}
