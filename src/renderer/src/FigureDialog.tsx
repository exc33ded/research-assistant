import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Dialog } from './Dialog'
import type { Figure } from './editor/floats'
import { errorText } from './errors'
import { forLatex, urlOf } from './images'

interface Props {
  dir: string
  /** The figure to change. */
  figure?: Figure
  /** An image that was pasted or dropped. */
  image?: File
  findImage(files: string[]): string | null | Promise<string | null>
  onSave(figure: Figure): void
  onClose(): void
}

export function FigureDialog({ dir, figure, image, findImage, onSave, onClose }: Props) {
  const [file, setFile] = useState(figure?.file ?? '')
  const [url, setUrl] = useState<string | null>(null)
  const [width, setWidth] = useState(Math.round((figure ? (figure.width ?? 1) : 0.8) * 100))
  const [error, setError] = useState('')
  const [adding, setAdding] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const isNew = file !== figure?.file

  const add = useEffectEvent(async (chosen: File) => {
    setAdding(true)
    setError('')
    try {
      const bytes = await forLatex(chosen)
      const shown = await urlOf(bytes)
      setFile(await window.api.addImage(dir, chosen.name, bytes))
      setUrl(shown)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setAdding(false)
    }
  })
  const start = useEffectEvent(async () => {
    if (image) await add(image)
    else if (figure) setUrl(await findImage([figure.file]))
  })
  useEffect(() => void start(), [])

  return (
    <Dialog
      title="Image"
      className="figure-dialog"
      save={figure ? 'Save' : 'Insert'}
      canSave={!!file && !adding}
      onSave={() => onSave({ file, width: !isNew && figure!.width === null && width === 100 ? null : width / 100 })}
      onClose={onClose}
    >
      <div
        className="image-place"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault()
          event.stopPropagation()
          const [dropped] = event.dataTransfer.files
          if (dropped) void add(dropped)
        }}
      >
        {url ? <img src={url} alt="" style={{ width: `${width}%` }} /> : <p className="muted">Drop an image here, or choose one.</p>}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="image-options">
        <button type="button" disabled={adding} onClick={() => input.current!.click()}>
          {adding ? 'Adding…' : file ? 'Choose another image' : 'Choose an image'}
        </button>
        <input
          ref={input}
          type="file"
          hidden
          aria-label="Image file"
          accept="image/*,.pdf"
          onChange={(event) => {
            const [chosen] = event.target.files!
            if (chosen) void add(chosen)
            event.target.value = ''
          }}
        />
        <label>
          Width <input type="range" min={10} max={100} step={5} value={width} onChange={(event) => setWidth(Number(event.target.value))} /> <span>{width}% of the text</span>
        </label>
      </div>
      <p className="muted">PNG, JPEG and PDF are used as they are. A PDF from your plotting program prints sharpest. You write the caption in the draft.</p>
    </Dialog>
  )
}
