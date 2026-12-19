import pLimit from 'p-limit'
import { useEffect, useRef, useState } from 'react'
import { BsFiletypePdf } from 'react-icons/bs'
import { PiSpinner } from 'react-icons/pi'

const PDF_ASSETS = '/vendor/pdfjs'
const THUMBNAIL_WIDTH = 384
const THUMBNAIL_HEIGHT = 288
const MAX_IMAGE_PIXELS = 24_000_000
const MAX_CONCURRENT_PREVIEWS = 2
const renderPreview = pLimit(MAX_CONCURRENT_PREVIEWS)

async function drawFirstPage(
  file: File,
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const pdf = await import('pdfjs-dist')
  signal.throwIfAborted()
  pdf.GlobalWorkerOptions.workerSrc = `${PDF_ASSETS}/pdf.worker.min.mjs`
  const data = await file.arrayBuffer()
  signal.throwIfAborted()
  const task = pdf.getDocument({
    data,
    cMapUrl: `${PDF_ASSETS}/cmaps/`,
    standardFontDataUrl: `${PDF_ASSETS}/standard_fonts/`,
    wasmUrl: `${PDF_ASSETS}/wasm/`,
    iccUrl: `${PDF_ASSETS}/iccs/`,
    maxImageSize: MAX_IMAGE_PIXELS,
    verbosity: pdf.VerbosityLevel.ERRORS,
  })
  const destroy = () => void task.destroy()
  signal.addEventListener('abort', destroy, { once: true })
  try {
    const document = await task.promise
    const page = await document.getPage(1)
    signal.throwIfAborted()
    const { width } = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: THUMBNAIL_WIDTH / width })
    await page.render({ canvas, viewport }).promise
  } finally {
    signal.removeEventListener('abort', destroy)
    if (!signal.aborted) await task.destroy()
  }
}

export function PdfThumbnail({
  file,
  uploading,
}: {
  file: File
  uploading?: boolean
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>(
    'loading',
  )

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void renderPreview(drawFirstPage, file, canvas.current!, signal).then(
      () => {
        if (!signal.aborted) setStatus('ready')
      },
      () => {
        if (!signal.aborted) setStatus('failed')
      },
    )
    return () => controller.abort()
  }, [file])

  return (
    <>
      <span className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-t-[inherit] bg-surface-muted">
        <canvas
          ref={canvas}
          width={THUMBNAIL_WIDTH}
          height={THUMBNAIL_HEIGHT}
          className={status === 'ready' ? 'w-full' : 'hidden'}
          aria-hidden="true"
        />
        {status === 'failed' && !uploading && (
          <BsFiletypePdf className="h-8 w-8 text-content-muted" aria-hidden />
        )}
        {(uploading || status === 'loading') && (
          <span className="absolute inset-0 flex items-center justify-center bg-surface-chat/60">
            <PiSpinner
              className="h-5 w-5 animate-spin text-content-secondary"
              aria-hidden
            />
          </span>
        )}
      </span>
      <span className="flex w-full items-center gap-1.5 px-2.5 py-2 text-xs text-content-primary">
        <BsFiletypePdf
          className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400"
          aria-hidden
        />
        <span className="truncate">{file.name}</span>
      </span>
    </>
  )
}
