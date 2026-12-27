import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { RenderingCancelledException, TextLayer, type PDFPageProxy } from 'pdfjs-dist'
import { openPdf } from './load'
import { locate } from './text'
import './viewer.css'

interface Props {
  bytes: Uint8Array
  /** 1-based page to start at. */
  page: number
  highlight?: string
  onClose(): void
}

const HIGHLIGHT = 'pdf-passage'
const MIN_SCALE = 0.5
const MAX_SCALE = 4

export function PdfViewer({ bytes, page, highlight, onClose }: Props) {
  const scroller = useRef<HTMLDivElement>(null)
  const [pages, setPages] = useState<PDFPageProxy[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [scale, setScale] = useState(1)
  const [current, setCurrent] = useState(page)

  useEffect(() => {
    const task = openPdf(bytes)
    let closed = false
    async function load() {
      const doc = await task.promise
      const loaded = await Promise.all(Array.from({ length: doc.numPages }, (_, i) => doc.getPage(i + 1)))
      if (closed) return
      const fitWidth = (scroller.current!.clientWidth - 48) / loaded[0].getViewport({ scale: 1 }).width
      setScale(Math.min(Math.max(fitWidth, MIN_SCALE), 1.5))
      setPages(loaded)
    }
    load().catch((error) => {
      if (closed) return
      console.error(error)
      setFailed(true)
    })
    return () => {
      closed = true
      setPages(null)
      setFailed(false)
      void task.destroy()
    }
  }, [bytes])

  const goTo = useCallback((number: number) => {
    scroller.current?.children[number - 1]?.scrollIntoView()
  }, [])

  // Keeps the same text in view when zooming.
  const previousScale = useRef(scale)
  useLayoutEffect(() => {
    scroller.current!.scrollTop *= scale / previousScale.current
    previousScale.current = scale
  }, [scale])

  useLayoutEffect(() => {
    if (pages) goTo(page)
  }, [pages, page, highlight, goTo])

  useEffect(() => scroller.current!.focus(), [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  function onScroll() {
    const { scrollTop, clientHeight, children } = scroller.current!
    const middle = scrollTop + clientHeight / 2
    const above = Array.from(children).filter((child) => (child as HTMLElement).offsetTop <= middle)
    setCurrent(Math.max(above.length, 1))
  }

  const zoom = (factor: number) => setScale((s) => Math.min(Math.max(s * factor, MIN_SCALE), MAX_SCALE))
  const count = pages?.length ?? 0

  return (
    <section className="pdf-viewer" role="dialog" aria-label="PDF viewer">
      <div className="pdf-toolbar">
        <button type="button" aria-label="Previous page" disabled={current <= 1} onClick={() => goTo(current - 1)}>
          ‹
        </button>
        <span aria-live="polite">{pages ? `Page ${current} of ${count}` : ''}</span>
        <button type="button" aria-label="Next page" disabled={current >= count} onClick={() => goTo(current + 1)}>
          ›
        </button>
        <span className="pdf-toolbar-gap" />
        <button type="button" aria-label="Zoom out" disabled={scale <= MIN_SCALE} onClick={() => zoom(1 / 1.2)}>
          −
        </button>
        <span>{Math.round(scale * 100)}%</span>
        <button type="button" aria-label="Zoom in" disabled={scale >= MAX_SCALE} onClick={() => zoom(1.2)}>
          +
        </button>
        <button type="button" aria-label="Close PDF" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="pdf-pages" ref={scroller} tabIndex={0} aria-label="PDF pages" onScroll={onScroll}>
        {failed && <p role="alert">This PDF could not be opened.</p>}
        {pages?.map((pdfPage) => (
          <PdfPage
            key={pdfPage.pageNumber}
            page={pdfPage}
            scale={scale}
            highlight={pdfPage.pageNumber === page ? highlight : undefined}
          />
        ))}
      </div>
    </section>
  )
}

function PdfPage({ page, scale, highlight }: { page: PDFPageProxy; scale: number; highlight?: string }) {
  const host = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const shown = useRef<string>(undefined)
  const viewport = page.getViewport({ scale })

  useEffect(() => {
    const element = host.current!
    const observer = new IntersectionObserver((entries) => setVisible(entries.at(-1)!.isIntersecting), {
      root: element.parentElement,
      rootMargin: '50% 0px'
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const element = host.current!
    if (!visible) {
      element.replaceChildren()
      return
    }
    const canvas = document.createElement('canvas')
    const sharp = page.getViewport({ scale: scale * window.devicePixelRatio })
    canvas.width = Math.floor(sharp.width)
    canvas.height = Math.floor(sharp.height)
    const task = page.render({ canvas, viewport: sharp })
    let cancelled = false
    if (!highlight) shown.current = undefined

    async function draw() {
      const [content] = await Promise.all([page.getTextContent(), task.promise])
      const container = document.createElement('div')
      container.className = 'pdf-text'
      const layer = new TextLayer({ textContentSource: content, container, viewport: page.getViewport({ scale }) })
      await layer.render()
      if (cancelled) return
      element.replaceChildren(canvas, container)
      const range = highlight && findRange(layer, highlight)
      if (!range) return
      CSS.highlights.set(HIGHLIGHT, new Highlight(range))
      if (shown.current === highlight) return
      shown.current = highlight
      range.startContainer.parentElement!.scrollIntoView({ block: 'center' })
    }
    draw().catch((error) => {
      if (!cancelled && !(error instanceof RenderingCancelledException)) console.error(error)
    })
    return () => {
      cancelled = true
      task.cancel()
      if (highlight) CSS.highlights.delete(HIGHLIGHT)
    }
  }, [page, scale, highlight, visible])

  return (
    <div
      ref={host}
      className="pdf-page"
      style={{ width: viewport.width, height: viewport.height, '--total-scale-factor': scale } as React.CSSProperties}
    />
  )
}

function findRange(layer: TextLayer, wanted: string): Range | null {
  const found = locate(layer.textContentItemsStr, wanted)
  if (!found) return null
  const range = new Range()
  range.setStart(layer.textDivs[found.start.piece].firstChild!, found.start.offset)
  range.setEnd(layer.textDivs[found.end.piece].firstChild!, found.end.offset)
  return range
}
