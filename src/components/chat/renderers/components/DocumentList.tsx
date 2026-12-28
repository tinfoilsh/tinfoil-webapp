import { cn } from '@/components/ui/utils'
import { useNearViewport } from '@/hooks/use-near-viewport'
import { HarnessError } from '@/services/harness/sse'
import { logError } from '@/utils/error-handling'
import { saveOriginalDownload } from '@/utils/save-download'
import {
  TfBoxCheckmark,
  TfBoxX,
  TfDocumentPlus,
  TfDownload,
  TfImageSlash,
} from '@tinfoilsh/tinfoil-icons'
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
  usePromoteAttachment,
  type LoadDocumentText,
} from '../../document-text-context'
import {
  attachmentToImageSrc,
  ImageLightbox,
  useImageGallery,
  type GalleryImage,
} from '../../image-gallery-context'
import type { Attachment } from '../../types'
import {
  parseTable,
  tableDelimiter,
  TablePreview,
  type Table,
} from './TablePreview'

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
  // Whose files these are: a user's sit on the right like the message, and
  // a reply's follow it on the left, as files the reply made for the user.
  owner?: 'user' | 'reply'
}

// What the harness previews a reply's file that is not text with: a note
// saying to download it, which the file's chip offers instead.
const isDownloadNote = (text: string | undefined) => {
  const note = text?.trim()
  return (
    !!note &&
    note.startsWith('[') &&
    note.endsWith('Download the original file to open it.]')
  )
}

export const DocumentList = memo(function DocumentList({
  attachments,
  messageIndex,
  owner = 'user',
}: DocumentListProps) {
  const fromReply = owner === 'reply'
  const justify = fromReply ? 'justify-start' : 'justify-end'
  const gallery = useImageGallery()
  const loadText = useDocumentText()
  const loadOriginal = useOriginalFile()
  const promoteAttachment = usePromoteAttachment()
  const imagesUnsaved = useUnsavedImages()
  const reducedMotion = !!useReducedMotion()
  const [modalOpen, setModalOpen] = useState(false)
  // The open document's uploaded file, as it downloads.
  const [originalDownload, setOriginalDownload] = useState<
    'idle' | 'loading' | 'failed'
  >('idle')
  // A reply's file its chip downloads directly, as it downloads.
  const [chipDownload, setChipDownload] = useState<{
    id: string
    status: 'loading' | 'failed'
  } | null>(null)
  const [promotingId, setPromotingId] = useState<string | null>(null)
  const [promotedIds, setPromotedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  const [promoteError, setPromoteError] = useState<{
    id: string
    message: string
  } | null>(null)

  const handlePromote = async (attachment: Attachment) => {
    if (
      !promoteAttachment ||
      promotingId === attachment.id ||
      promotedIds.has(attachment.id)
    )
      return
    setPromotingId(attachment.id)
    setPromoteError(null)
    try {
      await promoteAttachment(attachment)
      setPromotedIds((current) => {
        const next = new Set(current)
        next.add(attachment.id)
        return next
      })
    } catch (error) {
      logError('Failed to add attachment to project files', error, {
        component: 'DocumentList',
        action: 'promote',
      })
      setPromoteError({
        id: attachment.id,
        message:
          error instanceof HarnessError
            ? error.message
            : 'Could not add the file to project files.',
      })
    } finally {
      setPromotingId((current) => (current === attachment.id ? null : current))
    }
  }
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

  // An image shown without a thumbnail loads its full copy instead, as
  // does each of a reply's images, which show at full size.
  useEffect(() => {
    if (!fromReply || !gallery || messageIndex === undefined) return
    attachments
      ?.filter((attachment) => attachment.type === 'image')
      .forEach((attachment, imageIndex) => {
        gallery.show(`${messageIndex}:${imageIndex}`)
      })
  }, [attachments, fromReply, gallery, messageIndex])

  // A GIF's animation can be large, so it loads only once the pile comes
  // near the view, or as the gallery opens it.
  const pile = useRef<HTMLDivElement>(null)
  const pileNear = useNearViewport(
    pile,
    !fromReply &&
      !!gallery &&
      messageIndex !== undefined &&
      pileImages(attachments).some(
        (attachment) =>
          playsGif(attachment, reducedMotion) && !attachment.base64,
      ),
  )

  // An image shown without a thumbnail loads its full copy instead.
  useEffect(() => {
    if (fromReply || !gallery || messageIndex === undefined) return
    pileImages(attachments).forEach((attachment, imageIndex) => {
      if (
        !attachment.base64 &&
        (playsGif(attachment, reducedMotion)
          ? pileNear
          : !attachment.thumbnailBase64)
      )
        gallery.show(`${messageIndex}:${imageIndex}`)
    })
  }, [attachments, fromReply, gallery, messageIndex, pileNear, reducedMotion])

  if (!attachments?.length) {
    return null
  }

  const imageAttachments = attachments.filter((a) => a.type === 'image')

  const textOf = (attachment: Attachment) =>
    attachment.textContent ?? loadedTexts[attachment.id]

  // A reply's CSV or TSV previews its first rows once its text reads as a
  // table; until then, and otherwise, it shows as a chip.
  const tables = new Map<string, Table>()
  if (fromReply)
    for (const attachment of attachments) {
      const delimiter =
        attachment.type === 'document' ? tableDelimiter(attachment) : null
      const text = delimiter ? textOf(attachment) : undefined
      const table =
        delimiter && text && !isDownloadNote(text)
          ? parseTable(text, delimiter)
          : null
      if (table) tables.set(attachment.id, table)
    }
  const docAttachments = attachments.filter(
    (a) => a.type === 'document' && !tables.has(a.id),
  )

  // Saves the file a document was uploaded as, under the document's name
  // and type.
  const saveOriginal = async (attachment: Attachment) => {
    const file = await loadOriginal!(attachment)
    saveOriginalDownload(file, attachment)
  }

  const downloadOriginal = async (attachment: Attachment) => {
    if (!loadOriginal || originalDownload === 'loading') return
    const request = textRequest.current
    setOriginalDownload('loading')
    try {
      await saveOriginal(attachment)
      if (request === textRequest.current) setOriginalDownload('idle')
    } catch (error) {
      logError('Failed to download an uploaded file', error, {
        component: 'DocumentList',
        action: 'downloadOriginal',
      })
      if (request === textRequest.current) setOriginalDownload('failed')
    }
  }

  // Downloads a reply's file from its chip, as one whose preview is only the
  // note saying to download it.
  const downloadFromChip = async (attachment: Attachment) => {
    if (chipDownload?.status === 'loading') return
    setChipDownload({ id: attachment.id, status: 'loading' })
    try {
      await saveOriginal(attachment)
      setChipDownload(null)
    } catch (error) {
      logError('Failed to download a reply’s file', error, {
        component: 'DocumentList',
        action: 'downloadFromChip',
      })
      setChipDownload({ id: attachment.id, status: 'failed' })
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
      {fromReply && imageAttachments.length > 0 && (
        <div className="mb-3 flex flex-col items-start gap-3 px-4">
          {imageAttachments.map((attachment, i) => {
            const shown =
              gallery && messageIndex !== undefined
                ? gallery.imageByKey(`${messageIndex}:${i}`)
                : localImages[i]
            const src = shown?.src
            const failed = !src && (!shown || !!shown.failed)
            return (
              <figure key={attachment.id} className="max-w-[min(16rem,100%)]">
                <button
                  type="button"
                  onClick={() => openImage(i)}
                  aria-label={
                    failed
                      ? `Image ${attachment.fileName} could not be loaded`
                      : `View image ${attachment.fileName}`
                  }
                  aria-busy={(!src && !failed) || undefined}
                  className="block max-w-full overflow-hidden rounded-xl border border-border-subtle bg-surface-card transition-opacity hover:opacity-95"
                >
                  {src ? (
                    <img
                      src={src}
                      alt={attachment.fileName}
                      className="block max-h-64 w-auto max-w-[min(16rem,100%)] object-contain"
                    />
                  ) : (
                    <div className="flex h-48 w-64 max-w-full items-center justify-center text-content-muted">
                      {failed ? (
                        <TfImageSlash className="h-5 w-5" aria-hidden="true" />
                      ) : (
                        <PiSpinner
                          className="h-5 w-5 animate-spin"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                  )}
                </button>
                <figcaption className="mt-1.5 truncate text-xs text-content-muted">
                  {attachment.fileName}
                </figcaption>
              </figure>
            )
          })}
        </div>
      )}
      {!fromReply && imageAttachments.length > 0 && (
        <div ref={pile} className={cn('group/pile mb-2 flex px-4', justify)}>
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
        <div className={cn('mb-2 flex px-4', justify)}>
          <UnsavedImagesNotice />
        </div>
      )}
      {tables.size > 0 && (
        <div className="mb-3 flex flex-col gap-3 px-4">
          {attachments.flatMap((attachment) => {
            const table = tables.get(attachment.id)
            if (!table) return []
            const canDownload = !!attachment.hasOriginal && !!loadOriginal
            const canPromoteTable = fromReply && Boolean(promoteAttachment)
            const tablePromoteStatus =
              promotingId === attachment.id
                ? 'loading'
                : promotedIds.has(attachment.id)
                  ? 'saved'
                  : promoteError?.id === attachment.id
                    ? 'failed'
                    : null
            return (
              <TablePreview
                key={attachment.id}
                attachment={attachment}
                table={table}
                onDownload={
                  canDownload
                    ? () => void downloadFromChip(attachment)
                    : undefined
                }
                downloading={
                  chipDownload?.id === attachment.id
                    ? chipDownload.status
                    : null
                }
                onPromote={
                  canPromoteTable
                    ? () => void handlePromote(attachment)
                    : undefined
                }
                promoting={tablePromoteStatus}
                promoteError={
                  promoteError?.id === attachment.id
                    ? promoteError.message
                    : undefined
                }
              />
            )
          })}
        </div>
      )}
      {docAttachments.length > 0 && (
        <div className={cn('mb-2 flex flex-wrap gap-2 px-4', justify)}>
          {docAttachments.map((attachment) => {
            const text = textOf(attachment)
            const download =
              fromReply &&
              !!attachment.hasOriginal &&
              !!loadOriginal &&
              isDownloadNote(text)
            const downloading =
              chipDownload?.id === attachment.id ? chipDownload.status : null
            const preview =
              text && !download
                ? text
                    .split('\n')
                    .filter((l) => l.trim() && !l.trim().startsWith('# '))
                    .slice(0, 2)
                    .join('\n') || null
                : null

            const canPromoteChip = fromReply && Boolean(promoteAttachment)
            const chipPromoting = promotingId === attachment.id
            const chipPromoted = promotedIds.has(attachment.id)
            const chipPromoteFailure =
              promoteError?.id === attachment.id ? promoteError.message : null

            return (
              <div key={attachment.id} className="flex flex-col">
                <div className="flex items-stretch gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      download
                        ? void downloadFromChip(attachment)
                        : openModal(attachment)
                    }
                    aria-label={
                      download ? `Download ${attachment.fileName}` : undefined
                    }
                    aria-busy={downloading === 'loading' || undefined}
                    className={cn(
                      'flex min-w-[200px] max-w-[300px] cursor-pointer flex-col rounded-lg p-3 text-left shadow-sm transition-colors',
                      fromReply
                        ? 'border border-border-subtle bg-surface-card hover:bg-surface-chat'
                        : 'bg-surface-message-user/90 backdrop-blur-sm hover:bg-surface-message-user',
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <FilePreview
                        filename={attachment.fileName}
                        textContent={download ? undefined : text}
                      />
                      <span className="truncate text-sm font-medium text-content-primary">
                        {attachment.fileName}
                      </span>
                      {download &&
                        (downloading === 'loading' ? (
                          <PiSpinner
                            className="ml-auto h-4 w-4 flex-none animate-spin text-content-secondary"
                            aria-hidden="true"
                          />
                        ) : (
                          <TfDownload
                            className="ml-auto h-4 w-4 flex-none text-content-secondary"
                            aria-hidden="true"
                          />
                        ))}
                    </span>

                    {preview && (
                      <span className="mt-2 line-clamp-2 text-xs text-content-muted">
                        {preview}
                      </span>
                    )}
                    {downloading === 'failed' && (
                      <span
                        role="alert"
                        className="mt-2 text-xs text-content-muted"
                      >
                        The file could not be downloaded.
                      </span>
                    )}
                  </button>
                  {canPromoteChip && (
                    <button
                      type="button"
                      onClick={() => void handlePromote(attachment)}
                      disabled={chipPromoting || chipPromoted}
                      aria-busy={chipPromoting || undefined}
                      aria-label={
                        chipPromoted
                          ? `Added ${attachment.fileName} to project files`
                          : `Add ${attachment.fileName} to project files`
                      }
                      title={
                        chipPromoted
                          ? 'Added to project files'
                          : 'Add to project files'
                      }
                      className={cn(
                        'flex items-center justify-center rounded-lg border border-border-subtle bg-surface-card px-2.5 shadow-sm transition-colors hover:bg-surface-chat disabled:opacity-60',
                        chipPromoted
                          ? 'text-highlight'
                          : 'text-content-secondary hover:text-content-primary',
                      )}
                    >
                      {chipPromoting ? (
                        <PiSpinner
                          className="h-4 w-4 animate-spin"
                          aria-hidden="true"
                        />
                      ) : chipPromoted ? (
                        <TfBoxCheckmark
                          className="h-4 w-4"
                          aria-hidden="true"
                        />
                      ) : (
                        <TfDocumentPlus
                          className="h-4 w-4"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  )}
                </div>
                {chipPromoteFailure && (
                  <p role="alert" className="mt-1 text-xs text-content-muted">
                    {chipPromoteFailure}
                  </p>
                )}
              </div>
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
                {fromReply && promoteAttachment && (
                  <>
                    {promoteError?.id === modalContent.attachment.id && (
                      <p
                        role="alert"
                        className="text-sm text-content-secondary"
                      >
                        {promoteError.message}
                      </p>
                    )}
                    <button
                      onClick={() =>
                        void handlePromote(modalContent.attachment)
                      }
                      disabled={
                        promotingId === modalContent.attachment.id ||
                        promotedIds.has(modalContent.attachment.id)
                      }
                      className={cn(
                        'flex items-center gap-2 rounded-lg border border-border-subtle bg-surface-chat px-4 py-2 text-sm font-medium transition-colors hover:bg-surface-chat/80 disabled:cursor-default disabled:opacity-60',
                        promotedIds.has(modalContent.attachment.id)
                          ? 'text-highlight'
                          : 'text-content-primary',
                      )}
                    >
                      {promotingId === modalContent.attachment.id ? (
                        <PiSpinner
                          className="h-4 w-4 animate-spin"
                          aria-hidden="true"
                        />
                      ) : promotedIds.has(modalContent.attachment.id) ? (
                        <TfBoxCheckmark
                          className="h-4 w-4"
                          aria-hidden="true"
                        />
                      ) : (
                        <TfDocumentPlus
                          className="h-4 w-4"
                          aria-hidden="true"
                        />
                      )}
                      {promotedIds.has(modalContent.attachment.id)
                        ? 'Added to project'
                        : 'Add to project'}
                    </button>
                  </>
                )}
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
                      {fromReply ? 'Download' : 'Download original'}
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
