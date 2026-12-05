import { prepareUpload } from '@tinfoil/chat-client/composer'
import type {
  AttachmentDescriptor,
  FileGroup,
} from '@tinfoil/chat-client/types'
import { cn } from '@tinfoil/chat-ui/utils'
import { TfBoxX, TfImage } from '@tinfoilsh/tinfoil-icons'
import { useRef, useState, type DragEvent } from 'react'
import { JPEG_SOURCE_PREFIX } from '../captures'
import { MAX_MESSAGE_IMAGES } from '../config'
import { imageSchema, type SentImage } from '../messages'

const TOO_MANY_IMAGES = `Add up to ${MAX_MESSAGE_IMAGES} images to a message.`
const IMAGES_UNAVAILABLE =
  'Images can be added once Tinfoil has connected to the chat service.'
const UPLOAD_FAILED = 'The image could not be added.'
// What the browser names the files a drag carries.
const FILES_TYPE = 'Files'

// An image the draft holds, uploading until the chat service has converted
// it into what the message sends.
export interface DraftImage {
  key: string
  fileName: string
  image?: SentImage
}

// The files the chat service takes as images: those it scales down for
// models to see.
export const imageGroupsOf = (groups: readonly FileGroup[] = []) =>
  groups.filter((group) => group.imageMaxSide !== undefined)

// The images a draft holds, each uploaded as it is added. One the chat
// service refuses leaves the draft, and says why.
export function useDraftImages(
  upload: (file: File) => Promise<AttachmentDescriptor>,
  groups: readonly FileGroup[],
  onError: (message: string) => void,
) {
  const [images, setImages] = useState<DraftImage[]>([])
  const addOne = async (file: File) => {
    const key = crypto.randomUUID()
    setImages((current) => [...current, { key, fileName: file.name }])
    try {
      const converted = imageSchema.safeParse(
        await upload(await prepareUpload(file, groups)),
      )
      if (!converted.success)
        throw new Error(`${file.name} could not be read as an image.`)
      setImages((current) =>
        current.map((draft) =>
          draft.key === key ? { ...draft, image: converted.data } : draft,
        ),
      )
    } catch (cause) {
      setImages((current) => current.filter((draft) => draft.key !== key))
      onError(cause instanceof Error ? cause.message : UPLOAD_FAILED)
    }
  }
  const add = (files: readonly File[]) => {
    if (!files.length) return
    if (!groups.length) {
      onError(IMAGES_UNAVAILABLE)
      return
    }
    const room = Math.max(MAX_MESSAGE_IMAGES - images.length, 0)
    if (files.length > room) onError(TOO_MANY_IMAGES)
    for (const file of files.slice(0, room)) void addOne(file)
  }
  return {
    images,
    add,
    remove: (key: string) =>
      setImages((current) => current.filter((draft) => draft.key !== key)),
    // The images a message took leave the draft; those still uploading
    // stay for the next.
    take: (sent: readonly DraftImage[]) => {
      const keys = new Set(sent.map(({ key }) => key))
      setImages((current) => current.filter(({ key }) => !keys.has(key)))
    },
  }
}

export function DraftImages({
  images,
  onRemove,
}: {
  images: readonly DraftImage[]
  onRemove: (key: string) => void
}) {
  if (!images.length) return null
  return (
    <div className="mb-3 flex gap-2 overflow-x-auto pt-1">
      {images.map(({ key, fileName, image }) => (
        <div
          key={key}
          aria-busy={!image || undefined}
          className="relative h-14 w-14 flex-none overflow-hidden rounded-lg border border-border-subtle bg-surface-chat-background"
        >
          {image?.thumbnail ? (
            <img
              src={JPEG_SOURCE_PREFIX + image.thumbnail}
              alt={fileName}
              className="h-full w-full object-cover"
            />
          ) : (
            <div
              role="img"
              aria-label={image ? fileName : `Adding ${fileName}`}
              className="flex h-full w-full items-center justify-center text-content-muted"
            >
              <TfImage
                className={cn('h-5 w-5', !image && 'animate-pulse')}
                aria-hidden="true"
              />
            </div>
          )}
          <button
            type="button"
            onClick={() => onRemove(key)}
            aria-label={`Remove ${fileName}`}
            className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-white transition-colors hover:bg-black/80"
          >
            <TfBoxX className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  )
}

// Takes the files dropped anywhere on the panel, which the browser would
// otherwise open in the panel's place.
export function useFileDrop(onDrop: (files: File[]) => void) {
  const [dragging, setDragging] = useState(false)
  // How many of the panel's elements the drag is over: it enters each
  // before it leaves the one it was over.
  const depth = useRef(0)
  const carriesFiles = (event: DragEvent) =>
    event.dataTransfer.types.includes(FILES_TYPE)
  return {
    dragging,
    handlers: {
      onDragEnter: (event: DragEvent) => {
        if (!carriesFiles(event)) return
        event.preventDefault()
        if (++depth.current === 1) setDragging(true)
      },
      onDragOver: (event: DragEvent) => {
        if (carriesFiles(event)) event.preventDefault()
      },
      onDragLeave: (event: DragEvent) => {
        if (!carriesFiles(event)) return
        depth.current = Math.max(depth.current - 1, 0)
        if (depth.current === 0) setDragging(false)
      },
      onDrop: (event: DragEvent) => {
        if (!carriesFiles(event)) return
        event.preventDefault()
        depth.current = 0
        setDragging(false)
        onDrop([...event.dataTransfer.files])
      },
    },
  }
}

export function DropOverlay() {
  return (
    <div className="pointer-events-none fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/60 backdrop-blur-sm">
      <TfImage className="h-14 w-14 text-white" aria-hidden="true" />
      <p className="text-base font-medium text-white">
        Drop images to add them to your message
      </p>
    </div>
  )
}
