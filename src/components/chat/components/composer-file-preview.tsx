import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { cn } from '@/components/ui/utils'
import { useImageObjectURL } from '@tinfoil/chat-ui/object-url'
import { useReducedMotion } from 'framer-motion'
import type { ProcessedDocument } from '../renderers/types'
import { FilePreview, imageDataUrl } from './file-preview'
import { PdfThumbnail } from './pdf-thumbnail'

function PreviewContent({ doc }: { doc: ProcessedDocument }) {
  const { attachment } = doc
  const gif = useImageObjectURL(attachment?.pickedGif)
  if (attachment?.type === 'image') {
    const src =
      gif ??
      imageDataUrl(
        attachment.base64 || attachment.thumbnailBase64,
        attachment.mimeType,
      )
    if (src)
      return (
        <img
          src={src}
          alt={doc.name}
          className="mx-auto max-h-[70dvh] max-w-full object-contain"
        />
      )
  }
  const text = attachment?.textContent ?? doc.content
  const pages = attachment?.pages?.filter((page) => page.image)
  if (!text && !pages?.length)
    return (
      <p className="text-sm text-content-secondary">
        No preview available for this file.
      </p>
    )
  return (
    <>
      {text && (
        <pre className="whitespace-pre-wrap break-words font-mono text-sm">
          {text}
        </pre>
      )}
      {pages?.map((page) => (
        <img
          key={page.page}
          alt={`Page ${page.page}`}
          loading="lazy"
          className="mx-auto max-w-full"
          src={`data:image/png;base64,${page.image}`}
        />
      ))}
    </>
  )
}

function FileChip({ doc }: { doc: ProcessedDocument }) {
  const { attachment } = doc
  const image = attachment?.type === 'image'
  // The chip shows a GIF's still to someone who asks for less motion; the
  // preview they open plays it.
  const reducedMotion = useReducedMotion()
  const gif = useImageObjectURL(
    reducedMotion ? undefined : attachment?.pickedGif,
  )
  return (
    <>
      <FilePreview
        filename={doc.name}
        imageSrc={
          image
            ? (gif ??
              imageDataUrl(
                attachment.thumbnailBase64 ?? attachment.base64,
                attachment.mimeType,
              ))
            : null
        }
        textContent={attachment?.textContent ?? doc.content}
        isBusy={Boolean(doc.isUploading)}
      />
      <span className="flex min-w-0 flex-col">
        <span
          className={cn(
            'truncate text-sm font-medium',
            doc.isUnsupported ? 'text-red-400' : 'text-content-primary',
          )}
        >
          {doc.name}
        </span>
        {doc.isUnsupported ? (
          <span className="text-xs font-medium text-red-400">
            Unsupported format
          </span>
        ) : (
          !doc.isUploading && (
            <span className="text-xs text-content-muted">
              {image ? 'Image' : 'Document'}
            </span>
          )
        )}
      </span>
    </>
  )
}

export function ComposerFilePreview({ doc }: { doc: ProcessedDocument }) {
  return (
    <Dialog>
      <DialogTrigger
        type="button"
        disabled={doc.isUnsupported || doc.isUploading}
        aria-label={`Preview ${doc.name}`}
        title={doc.name}
        className={cn(
          'flex min-w-0 items-center rounded-2xl text-left focus-visible:outline-none enabled:hover:bg-surface-muted',
          doc.pdf
            ? 'relative flex-col focus-visible:after:absolute focus-visible:after:inset-0 focus-visible:after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring'
            : 'gap-2 p-3 pr-7 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
        )}
      >
        {doc.pdf ? (
          <PdfThumbnail file={doc.pdf} uploading={doc.isUploading} />
        ) : (
          <FileChip doc={doc} />
        )}
      </DialogTrigger>
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-[85dvh] w-[92vw] max-w-4xl flex-col gap-0 overflow-hidden rounded-site-lg border-border-subtle bg-surface-raised p-0 text-content-primary"
      >
        <DialogTitle className="break-words border-b border-border-subtle px-5 py-4 pr-12 text-base">
          {doc.name}
        </DialogTitle>
        <div className="space-y-4 overflow-auto p-5">
          <PreviewContent doc={doc} />
        </div>
      </DialogContent>
    </Dialog>
  )
}
