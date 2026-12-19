import { TfQueue, TfTrash } from '@tinfoilsh/tinfoil-icons'
import { TfArrowUpAnimated } from '@tinfoilsh/tinfoil-icons/animated'
import { useReducedMotion } from 'framer-motion'
import { PiSpinner } from 'react-icons/pi'
import { useImageObjectURL } from './object-url'
import { cn } from './utils'

type Attachment = {
  id: string
  type: string
  fileName: string
  mimeType?: string
  base64?: string
  thumbnailBase64?: string
  // The GIF the user picked, which plays in place of the still thumbnail
  // unless the user asks for less motion.
  pickedGif?: Blob
}

type QueuedMessage = {
  id: string
  text: string
  attachments?: Attachment[]
  quote?: string
  // Sent, but not yet in the chat service's queue, so it cannot be sent
  // now or removed.
  sending?: boolean
  // Waits on this page for files to finish uploading, its own or those of a
  // message sent before it, so it cannot be sent now.
  held?: boolean
  // The files of a held message that are still uploading.
  uploading?: { id: string; fileName: string }[]
}

const QUEUED_PREVIEW_MAX_LENGTH = 240
// What a held message shows under its text, and what is announced once a
// message is held.
const HELD_STATUS = 'Sends when uploads finish'
const HELD_ANNOUNCEMENT = 'Your message will send when its uploads finish'

function QueuedImage({
  attachment,
  animate,
}: {
  attachment: Attachment
  animate: boolean
}) {
  const gif = useImageObjectURL(animate ? attachment.pickedGif : undefined)
  const still = attachment.thumbnailBase64 || attachment.base64
  const src =
    gif ??
    (still
      ? `data:${attachment.mimeType || 'image/jpeg'};base64,${still}`
      : undefined)
  if (!src) return null
  return (
    <img
      src={src}
      alt={attachment.fileName}
      className="h-full w-full object-cover"
      loading="lazy"
    />
  )
}

function QueuedImagePreview({ attachments }: { attachments?: Attachment[] }) {
  const reducedMotion = !!useReducedMotion()
  const imageAttachments =
    attachments?.filter(
      (attachment) =>
        attachment.type === 'image' &&
        (attachment.thumbnailBase64 ||
          attachment.base64 ||
          (attachment.pickedGif && !reducedMotion)),
    ) ?? []

  if (imageAttachments.length === 0) return null

  return (
    <div className="flex flex-wrap gap-1.5">
      {imageAttachments.map((attachment) => (
        <div
          key={attachment.id}
          className="h-12 w-12 overflow-hidden rounded-lg border border-border-subtle bg-surface-card"
        >
          <QueuedImage attachment={attachment} animate={!reducedMotion} />
        </div>
      ))}
    </div>
  )
}

type MessageQueueProps = {
  queue: QueuedMessage[]
  onRemove: (id: string) => void
  onSend: (id: string) => void
}

// The live region stays while the queue is empty, so the first message held
// is announced.
export function MessageQueue(props: MessageQueueProps) {
  return (
    <>
      <span className="sr-only" role="status" aria-live="polite">
        {props.queue.some((item) => item.held) ? HELD_ANNOUNCEMENT : ''}
      </span>
      <QueuedMessages {...props} />
    </>
  )
}

function QueuedMessages({ queue, onRemove, onSend }: MessageQueueProps) {
  if (queue.length === 0) return null

  return (
    <div className="mb-2 flex flex-col items-center gap-1.5 px-6 md:px-8">
      {queue.map((item) => {
        const previewText = item.text.trim()
        const truncated =
          previewText.length > QUEUED_PREVIEW_MAX_LENGTH
            ? `${previewText.slice(0, QUEUED_PREVIEW_MAX_LENGTH).trimEnd()}…`
            : previewText
        const attachmentCount =
          (item.attachments?.length ?? 0) + (item.uploading?.length ?? 0)
        const hasQuote = Boolean(item.quote)
        const fallbackLabel =
          attachmentCount > 0
            ? `${attachmentCount} attachment${attachmentCount === 1 ? '' : 's'}`
            : hasQuote
              ? 'Quoted reply'
              : 'Queued message'

        return (
          <div
            key={item.id}
            className={cn(
              'group flex w-full items-start gap-2 rounded-2xl border border-border-subtle bg-surface-chat px-3 py-2 shadow-sm',
            )}
          >
            <TfQueue
              className="mt-0.5 h-4 w-4 flex-shrink-0 text-content-secondary"
              aria-hidden="true"
            />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <QueuedImagePreview attachments={item.attachments} />
              <p className="line-clamp-2 whitespace-pre-wrap break-words text-sm text-content-secondary">
                {truncated || fallbackLabel}
              </p>
              {item.uploading && item.uploading.length > 0 && (
                <ul aria-label="Uploading" className="flex flex-wrap gap-1.5">
                  {item.uploading.map((file) => (
                    <li
                      key={file.id}
                      className="flex min-w-0 max-w-full items-center gap-1 rounded-full border border-border-subtle px-2 py-0.5 text-xs text-content-secondary"
                    >
                      <PiSpinner
                        className="h-3 w-3 flex-shrink-0 animate-spin motion-reduce:animate-none"
                        aria-hidden="true"
                      />
                      <span className="truncate">{file.fileName}</span>
                    </li>
                  ))}
                </ul>
              )}
              {item.held && (
                <p className="text-xs text-content-muted">{HELD_STATUS}</p>
              )}
            </div>
            {!item.held && (
              <button
                type="button"
                onClick={() => onSend(item.id)}
                disabled={item.sending}
                aria-label="Send queued message now"
                className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-content-secondary transition-colors hover:bg-surface-chat-background hover:text-content-primary disabled:pointer-events-none"
              >
                <TfArrowUpAnimated className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onRemove(item.id)}
              disabled={item.sending}
              aria-label="Remove queued message"
              className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-content-secondary transition-colors hover:bg-surface-chat-background hover:text-content-primary disabled:pointer-events-none"
            >
              <TfTrash className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
