import { cn } from '@/components/ui/utils'
import { useNearViewport } from '@/hooks/use-near-viewport'
import { logError } from '@/utils/error-handling'
import { saveDownload } from '@/utils/save-download'
import { TfBoxX, TfDownload, TfImageSlash } from '@tinfoilsh/tinfoil-icons'
import { useReducedMotion } from 'framer-motion'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { PiSpinner } from 'react-icons/pi'

import { FilePreview } from '../../components/file-preview'
import {
  UnsavedImagesNotice,
  useUnsavedImages,
} from '../../components/unsaved-images-notice'

import {
  useDocumentText,
  useOriginalFile,
  type LoadDocumentText,
} from '../../document-text-context'
import {
  attachmentToImageSrc,
  ImageLightbox,
  useImageGallery,
  type GalleryImage,
} from '../../image-gallery-context'
import type { Attachment } from '../../types'

// Number of thumbnails shown in the pile before collapsing the rest behind a
// "+N" overlay on the last visible tile.
const MAX_PILE_THUMBNAILS = 5

// The images a message's pile shows.
const pileImages = (attachments: Attachment[] | undefined) =>
  attachments
    ?.filter((attachment) => attachment.type === 'image')
    .slice(0, MAX_PILE_THUMBNAILS) ?? []

// A GIF plays in place of its still thumbnail, unless the user asks for less
// motion and there is a still to show.
const playsGif = (attachment: Attachment, reducedMotion: boolean) =>
  !!attachment.animated && !(reducedMotion && attachment.thumbnailBase64)

interface DocumentListProps {
  attachments?: Attachment[]
  // Index of the owning message within the conversation, used to key images
  // into the shared gallery so the lightbox can span the whole conversation.
  messageIndex?: number
}

export const DocumentList = memo(function DocumentList({
  attachments,
  messageIndex,
}: DocumentListProps) {
  const gallery = useImageGallery()
  const loadText = useDocumentText()
  const loadOriginal = useOriginalFile()
  const imagesUnsaved = useUnsavedImages()
  const reducedMotion = !!useReducedMotion()
  const [modalOpen, setModalOpen] = useState(false)
  // The open document's uploaded file, as it downloads.
  const [originalDownload, setOriginalDownload] = useState<
    'idle' | 'loading' | 'failed'
  >('idle')
  const [modalContent, setModalContent] = useState<{
    attachment: Attachment
    content: string
    status: 'ready' | 'loading' | 'failed'
  } | null>(null)
  // Text read for documents whose message does not carry it, each read once
  // unless it fails.
  const [loadedTexts, setLoadedTexts] = useState<Record<string, string>>({})
  const textReads = useRef(new Map<string, Promise<string>>())
  const textRequest = useRef(0)
  // Local fallback lightbox for render contexts without a gallery provider
  // (e.g. shared/printable views); scoped to this message's images.
  const [localLightboxOpen, setLocalLightboxOpen] = useState(false)
  const [localLightboxIndex, setLocalLightboxIndex] = useState(0)

  useEffect(() => {
    if (!modalOpen) return

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        setModalOpen(false)
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [modalOpen])

  const readText = useCallback(
    (attachment: Attachment, load: LoadDocumentText) => {
      const known = textReads.current.get(attachment.id)
      if (known) return known
      const reading = load(attachment)
      textReads.current.set(attachment.id, reading)
      reading.then(
        (text) =>
          setLoadedTexts((previous) => ({
            ...previous,
            [attachment.id]: text,
          })),
        () => {
          if (textReads.current.get(attachment.id) === reading)
            textReads.current.delete(attachment.id)
        },
      )
      return reading
    },
    [],
  )

  // A document's chip previews its text, which is read once as the chip
  // shows; opening the document tries a failed read again.
  const previewed = useRef(new Set<string>())
  useEffect(() => {
    if (!loadText) return
    for (const attachment of attachments ?? []) {
      if (
        attachment.type !== 'document' ||
        attachment.textContent !== undefined ||
        previewed.current.has(attachment.id)
      )
        continue
      previewed.current.add(attachment.id)
      readText(attachment, loadText).catch((error) =>
        logError('Failed to load document text', error, {
          component: 'DocumentList',
          action: 'previewDocument',
        }),
      )
    }
  }, [attachments, loadText, readText])

  // A GIF's animation can be large, so it loads only once the pile comes
  // near the view, or as the gallery opens it.
  const pile = useRef<HTMLDivElement>(null)
  const pileNear = useNearViewport(
    pile,
    !!gallery &&
      messageIndex !== undefined &&
      pileImages(attachments).some(
        (attachment) =>
          playsGif(attachment, reducedMotion) && !attachment.base64,
      ),
  )

  // An image shown without a thumbnail loads its full copy instead.
  useEffect(() => {
    if (!gallery || messageIndex === undefined) return
    pileImages(attachments).forEach((attachment, imageIndex) => {
      if (
        !attachment.base64 &&
        (playsGif(attachment, reducedMotion)
          ? pileNear
          : !attachment.thumbnailBase64)
      )
        gallery.show(`${messageIndex}:${imageIndex}`)
    })
  }, [attachments, gallery, messageIndex, pileNear, reducedMotion])

  if (!attachments?.length) {
    return null
  }

  const imageAttachments = attachments.filter((a) => a.type === 'image')
  const docAttachments = attachments.filter((a) => a.type === 'document')

  const textOf = (attachment: Attachment) =>
    attachment.textContent ?? loadedTexts[attachment.id]

  // Saves the file a document was uploaded as, under the document's name
  // and type.
  const downloadOriginal = async (attachment: Attachment) => {
    if (!loadOriginal || originalDownload === 'loading') return
    const request = textRequest.current
    setOriginalDownload('loading')
    try {
      const file = await loadOriginal(attachment)
      saveDownload(
        new Blob([file], {
          type: attachment.originalMimeType ?? attachment.mimeType,
        }),
        attachment.originalFileName ?? attachment.fileName,
      )
      if (request === textRequest.current) setOriginalDownload('idle')
    } catch (error) {
      logError('Failed to download an uploaded file', error, {
        component: 'DocumentList',
        action: 'downloadOriginal',
      })
      if (request === textRequest.current) setOriginalDownload('failed')
    }
  }

  const openModal = (attachment: Attachment) => {
    setOriginalDownload('idle')
    const request = ++textRequest.current
    const known = textOf(attachment)
    if (known !== undefined) {
      setModalContent({ attachment, content: known.trim(), status: 'ready' })
      setModalOpen(true)
      return
    }
    if (!loadText) return
    setModalContent({ attachment, content: '', status: 'loading' })
    setModalOpen(true)
    readText(attachment, loadText)
      .then((text) => {
        if (request === textRequest.current)
          setModalContent({ attachment, content: text.trim(), status: 'ready' })
      })
      .catch((error) => {
        logError('Failed to load document text', error, {
          component: 'DocumentList',
          action: 'openModal',
        })
        if (request === textRequest.current)
          setModalContent({ attachment, content: '', status: 'failed' })
      })
  }

  const localImages: GalleryImage[] = imageAttachments.map((attachment, i) => {
    const src = attachmentToImageSrc(attachment) ?? undefined
    return {
      key: String(i),
      src,
      alt: attachment.fileName || 'Image',
      failed: !src,
    }
  })

  const openImage = (imageIndex: number) => {
    if (gallery && messageIndex !== undefined) {
      gallery.openByKey(`${messageIndex}:${imageIndex}`)
      return
    }
    setLocalLightboxIndex(imageIndex)
    setLocalLightboxOpen(true)
  }

  const visibleImages = imageAttachments.slice(0, MAX_PILE_THUMBNAILS)
  const hiddenImageCount = imageAttachments.length - visibleImages.length

  return (
    <>
      {imageAttachments.length > 0 && (
        <div ref={pile} className="group/pile mb-2 flex justify-end px-4">
          <div className="flex items-center">
            {visibleImages.map((attachment, i) => {
              const thumb =
                !playsGif(attachment, reducedMotion) &&
                attachment.thumbnailBase64
              const full =
                thumb || !gallery || messageIndex === undefined
                  ? undefined
                  : gallery.imageByKey(`${messageIndex}:${i}`)
              const src = thumb
                ? `data:${attachment.mimeType || 'image/jpeg'};base64,${thumb}`
                : (full?.src ?? attachmentToImageSrc(attachment))
              const failed = !src && (!full || !!full.failed)
              const isLastVisible = i === visibleImages.length - 1
              const overflowBadge =
                isLastVisible && hiddenImageCount > 0 ? hiddenImageCount : 0
              return (
                <button
                  key={attachment.id}
                  type="button"
                  onClick={() => openImage(i)}
                  aria-label={
                    failed
                      ? `Image ${attachment.fileName} could not be loaded`
                      : `View image ${attachment.fileName}`
                  }
                  aria-busy={(!src && !failed) || undefined}
                  style={{ zIndex: visibleImages.length - i }}
                  className={cn(
                    'bg-surface-secondary relative h-24 w-24 flex-none overflow-hidden rounded-lg border-2 border-surface-chat shadow-md transition-all duration-200 ease-out hover:z-10 hover:-translate-y-1',
                    i > 0 && '-ml-14 group-hover/pile:ml-1',
                  )}
                >
                  {src ? (
                    <img
                      src={src}
                      alt={attachment.fileName}
                      className="h-full w-full object-cover"
                      loading="lazy"
                    />
                  ) : failed ? (
                    <div className="flex h-full w-full items-center justify-center text-content-muted">
                      <TfImageSlash className="h-5 w-5" aria-hidden="true" />
                    </div>
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      <PiSpinner
                        className="text-content-tertiary h-5 w-5 animate-spin"
                        aria-hidden="true"
                      />
                    </div>
                  )}
                  {overflowBadge > 0 && (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/55 text-lg font-semibold text-white">
                      +{overflowBadge}
                    </div>
                  )}
                </button>
              )
            })}
          </div>
        </div>
      )}
      {imageAttachments.length > 0 && imagesUnsaved && (
        <div className="mb-2 flex justify-end px-4">
          <UnsavedImagesNotice />
        </div>
      )}
      {docAttachments.length > 0 && (
        <div className="mb-2 flex flex-wrap justify-end gap-2 px-4">
          {docAttachments.map((attachment) => {
            const text = textOf(attachment)
            const preview = text
              ? text
                  .split('\n')
                  .filter((l) => l.trim() && !l.trim().startsWith('# '))
                  .slice(0, 2)
                  .join('\n') || null
              : null

            return (
              <button
                key={attachment.id}
                type="button"
                onClick={() => openModal(attachment)}
                className="flex min-w-[200px] max-w-[300px] cursor-pointer flex-col rounded-lg bg-surface-message-user/90 p-3 text-left shadow-sm backdrop-blur-sm transition-colors hover:bg-surface-message-user"
              >
                <span className="flex items-center gap-2">
                  <FilePreview
                    filename={attachment.fileName}
                    textContent={text}
                  />
                  <span className="truncate text-sm font-medium text-content-primary">
                    {attachment.fileName}
                  </span>
                </span>

                {preview && (
                  <span className="mt-2 line-clamp-2 text-xs text-content-muted">
                    {preview}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}

      {!gallery && (
        <ImageLightbox
          images={localImages}
          index={localLightboxIndex}
          open={localLightboxOpen}
          onClose={() => setLocalLightboxOpen(false)}
          onIndexChange={setLocalLightboxIndex}
        />
      )}

      {modalOpen &&
        modalContent &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center"
            onClick={() => setModalOpen(false)}
          >
            <div className="fixed inset-0 bg-black/50" />

            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="document-modal-title"
              className="relative z-10 flex h-[80vh] w-[90vw] max-w-4xl flex-col rounded-site-lg border border-border-subtle bg-surface-card shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-border-subtle px-6 py-4">
                <div className="flex items-center gap-3">
                  <FilePreview
                    filename={modalContent.attachment.fileName}
                    textContent={modalContent.content}
                  />
                  <h2
                    id="document-modal-title"
                    className="text-lg font-semibold text-content-primary"
                  >
                    {modalContent.attachment.fileName}
                  </h2>
                </div>
                <button
                  onClick={() => setModalOpen(false)}
                  aria-label="Close"
                  className="rounded-lg p-1.5 text-content-secondary transition-colors hover:bg-surface-chat"
                >
                  <TfBoxX className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              <div className="flex-1 overflow-auto p-6">
                {modalContent.status === 'loading' ? (
                  <div
                    role="status"
                    className="flex h-full items-center justify-center gap-2 text-sm text-content-secondary"
                  >
                    <PiSpinner
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                    Loading document…
                  </div>
                ) : modalContent.status === 'failed' ? (
                  <div
                    role="alert"
                    className="flex h-full flex-col items-center justify-center gap-3 text-sm text-content-secondary"
                  >
                    This document could not be loaded.
                    <button
                      onClick={() => openModal(modalContent.attachment)}
                      className="rounded-lg border border-border-subtle bg-surface-chat px-4 py-2 text-sm font-medium text-content-primary transition-colors hover:bg-surface-chat/80"
                    >
                      Try again
                    </button>
                  </div>
                ) : modalContent.content ? (
                  <pre className="whitespace-pre-wrap font-mono text-sm text-content-primary">
                    {modalContent.content}
                  </pre>
                ) : (
                  <p className="text-sm text-content-secondary">
                    No text was extracted from this document.
                  </p>
                )}
              </div>

              <div className="flex items-center justify-end gap-3 border-t border-border-subtle px-6 py-4">
                {modalContent.attachment.hasOriginal && loadOriginal && (
                  <>
                    {originalDownload === 'failed' && (
                      <p
                        role="alert"
                        className="text-sm text-content-secondary"
                      >
                        The original file could not be downloaded.
                      </p>
                    )}
                    <button
                      onClick={() =>
                        void downloadOriginal(modalContent.attachment)
                      }
                      disabled={originalDownload === 'loading'}
                      className="flex items-center gap-2 rounded-lg border border-border-subtle bg-surface-chat px-4 py-2 text-sm font-medium text-content-primary transition-colors hover:bg-surface-chat/80 disabled:cursor-default disabled:opacity-60"
                    >
                      <TfDownload className="h-4 w-4" aria-hidden="true" />
                      Download original
                    </button>
                  </>
                )}
                <button
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-border-subtle bg-surface-chat px-4 py-2 text-sm font-medium text-content-primary transition-colors hover:bg-surface-chat/80"
                >
                  Close
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  )
})
