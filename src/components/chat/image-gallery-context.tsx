'use client'

import { toast } from '@/hooks/use-toast'
import { logError } from '@/utils/error-handling'
import { saveOriginalDownload } from '@/utils/save-download'
import { imageObjectURL } from '@tinfoil/chat-ui/object-url'
import { TfBoxX, TfDownload, TfImageSlash } from '@tinfoilsh/tinfoil-icons'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { PiSpinner } from 'react-icons/pi'
import Lightbox, { type Slide } from 'yet-another-react-lightbox'
import Zoom from 'yet-another-react-lightbox/plugins/zoom'
import 'yet-another-react-lightbox/styles.css'

import type { Attachment, Message } from './types'

// At most this many full images load at once, so a long chat of images
// without thumbnails asks for them a few at a time.
export const MAX_CONCURRENT_IMAGE_LOADS = 3

export type GalleryImage = {
  key: string
  // Absent until an image without a thumbnail loads its full copy.
  src?: string
  alt: string
  // The image has no source and none will load.
  failed?: boolean
}

export function attachmentToImageSrc(attachment: Attachment): string | null {
  const data = attachment.base64 || attachment.thumbnailBase64
  if (!data) return null
  return `data:${attachment.mimeType || 'image/jpeg'};base64,${data}`
}

const loadingIcon = () => (
  <span className="yarl__slide_loading">
    <PiSpinner
      className="yarl__icon animate-spin motion-reduce:animate-none"
      aria-hidden="true"
    />
  </span>
)

const errorIcon = () => (
  <TfImageSlash className="yarl__icon yarl__slide_error" aria-hidden="true" />
)

// Allow zooming well past 1:1 native pixels so smaller images and screenshots
// can still be inspected on mobile screens.
const MAX_ZOOM_PIXEL_RATIO = 4
const LIGHTBOX_PLUGINS = [Zoom]
const LIGHTBOX_ZOOM = {
  maxZoomPixelRatio: MAX_ZOOM_PIXEL_RATIO,
  pinchZoomV4: true,
}

// Match the app's 20px icons in 40px buttons instead of the library's 32px
// icons.
const LIGHTBOX_STYLES = {
  root: {
    '--yarl__icon_size': '1.25rem',
    '--yarl__button_padding': '0.625rem',
  },
}

/**
 * Thin wrapper around the lightbox library so the provider and any local
 * fallbacks share one configuration (and a single stylesheet import).
 */
export function ImageLightbox({
  images,
  index,
  open,
  onClose,
  onIndexChange,
  onDownload,
}: {
  images: GalleryImage[]
  index: number
  open: boolean
  onClose: () => void
  onIndexChange: (index: number) => void
  onDownload?: () => Promise<void>
}) {
  const [downloading, setDownloading] = useState(false)
  const slides: Slide[] = images.map((image) => ({
    src: image.src ?? '',
    alt: image.alt,
  }))
  const single = slides.length <= 1
  return (
    <Lightbox
      open={open}
      close={onClose}
      index={index}
      slides={slides}
      plugins={LIGHTBOX_PLUGINS}
      zoom={LIGHTBOX_ZOOM}
      styles={LIGHTBOX_STYLES}
      // One image does not wrap around to itself.
      carousel={{ finite: single }}
      toolbar={
        onDownload
          ? {
              buttons: [
                <button
                  key="original"
                  type="button"
                  className="yarl__button"
                  aria-label="Download original"
                  disabled={downloading}
                  onClick={async () => {
                    setDownloading(true)
                    try {
                      await onDownload()
                    } finally {
                      setDownloading(false)
                    }
                  }}
                >
                  <TfDownload className="yarl__icon" />
                </button>,
                'close',
              ],
            }
          : undefined
      }
      render={{
        // An image without a source yet shows that it loads, or failed to.
        slide: ({ slide }) => {
          const image = images[slides.indexOf(slide)]
          if (!image || image.src) return undefined
          return (
            <div className="yarl__slide_placeholder">
              {image.failed ? errorIcon() : loadingIcon()}
            </div>
          )
        },
        iconClose: () => <TfBoxX className="yarl__icon" aria-hidden="true" />,
        buttonPrev: single ? () => null : undefined,
        buttonNext: single ? () => null : undefined,
        iconError: errorIcon,
        iconLoading: loadingIcon,
      }}
      controller={{ closeOnBackdropClick: true }}
      on={{ view: ({ index: nextIndex }) => onIndexChange(nextIndex) }}
    />
  )
}

type CollectedImage = GalleryImage & {
  attachment: Attachment
  cacheKey: string
}

// A message's images as collected, with what they were collected from:
// the message's place, and each image's loaded copy and failure.
type MessageImages = {
  messageIndex: number
  canLoad: boolean
  images: CollectedImage[]
  loaded: (string | undefined)[]
  failed: boolean[]
}

// The full images a gallery loads, by cache key: those waiting, the next
// first; those asked for, which stay asked for once loaded; those that
// failed to load; and how many load now. Unmounting the gallery aborts them.
type ImageLoads = {
  controller: AbortController
  waiting: CollectedImage[]
  requested: Set<string>
  failed: Set<string>
  loading: number
}

type ImageGalleryContextValue = {
  openByKey: (key: string) => void
  // The image under a key, whose full copy the chat shows in place of a
  // missing thumbnail once it loads.
  imageByKey: (key: string) => GalleryImage | undefined
  // Loads the full copy of an image the chat shows without a thumbnail. A
  // failed one is tried again only when the gallery opens it.
  show: (key: string) => void
}

const ImageGalleryContext = createContext<ImageGalleryContextValue | null>(null)

export function useImageGallery() {
  return useContext(ImageGalleryContext)
}

/**
 * Collects every image across the conversation so a click on any in-chat
 * thumbnail opens a single gallery the user can page through end to end.
 * Image keys are `${messageIndex}:${imageIndex}` because legacy attachment
 * ids are only unique within a message, not across the whole conversation.
 */
export function ImageGalleryProvider({
  messages,
  children,
  loadImage,
  loadOriginal,
}: {
  loadImage?: (attachment: Attachment, signal: AbortSignal) => Promise<Blob>
  loadOriginal?: (attachment: Attachment) => Promise<Blob>
  messages: Message[]
  children: ReactNode
}) {
  const [fullImages, setFullImages] = useState<Record<string, string>>({})
  const [failedImages, setFailedImages] = useState<Record<string, true>>({})
  const urls = useRef(new Set<string>())
  const loads = useRef<ImageLoads | null>(null)
  useEffect(() => {
    const allocated = urls.current
    return () => {
      loads.current?.controller.abort()
      loads.current = null
      for (const url of allocated) URL.revokeObjectURL(url)
      allocated.clear()
    }
  }, [])
  const canLoad = !!loadImage
  // Each message's images, kept while the message, its place and what
  // loaded for it stay the same, and the list kept while they all do, so a
  // streaming reply leaves the gallery and the chat's images as they were.
  const collectedByMessage = useRef(new WeakMap<Message, MessageImages>())
  const collectedImages = useRef<CollectedImage[]>([])
  const images = useMemo<CollectedImage[]>(() => {
    const collected: CollectedImage[] = []
    let changed = false
    const collect = (message: Message, messageIndex: number) => {
      const kept = collectedByMessage.current.get(message)
      if (
        kept &&
        kept.messageIndex === messageIndex &&
        kept.canLoad === canLoad &&
        kept.images.every(
          ({ cacheKey }, i) =>
            kept.loaded[i] === fullImages[cacheKey] &&
            kept.failed[i] === !!failedImages[cacheKey],
        )
      )
        return kept.images
      const shown = (message.attachments ?? [])
        .filter((attachment) => attachment.type === 'image')
        .map((attachment, imageIndex): CollectedImage => {
          const cacheKey = `${message.id ?? messageIndex}:${attachment.id}`
          const src =
            fullImages[cacheKey] ??
            attachmentToImageSrc(attachment) ??
            undefined
          return {
            key: `${messageIndex}:${imageIndex}`,
            cacheKey,
            attachment,
            src,
            alt: attachment.fileName || 'Image',
            failed: !src && (!canLoad || !!failedImages[cacheKey]),
          }
        })
      collectedByMessage.current.set(message, {
        messageIndex,
        canLoad,
        images: shown,
        loaded: shown.map(({ cacheKey }) => fullImages[cacheKey]),
        failed: shown.map(({ cacheKey }) => !!failedImages[cacheKey]),
      })
      return shown
    }
    messages.forEach((message, messageIndex) => {
      for (const image of collect(message, messageIndex)) {
        if (collectedImages.current[collected.length] !== image) changed = true
        collected.push(image)
      }
    })
    if (!changed && collected.length === collectedImages.current.length)
      return collectedImages.current
    collectedImages.current = collected
    return collected
  }, [messages, fullImages, failedImages, canLoad])

  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(0)

  // Loads an image's full copy after those waiting, or, as the gallery
  // opens it, before them and again if it failed.
  const request = useCallback(
    (image: CollectedImage, opened: boolean) => {
      if (!loadImage || image.attachment.base64) return
      const current = (loads.current ??= {
        controller: new AbortController(),
        waiting: [],
        requested: new Set(),
        failed: new Set(),
        loading: 0,
      })
      const { signal } = current.controller
      const load = async ({ attachment, cacheKey }: CollectedImage) => {
        current.loading++
        try {
          const blob = await loadImage(attachment, signal)
          if (signal.aborted) return
          const url = imageObjectURL(blob)
          urls.current.add(url)
          setFullImages((previous) => ({ ...previous, [cacheKey]: url }))
        } catch (error) {
          if (signal.aborted) return
          logError('Failed to load image', error, {
            component: 'ImageGalleryProvider',
            action: 'loadImage',
          })
          current.requested.delete(cacheKey)
          current.failed.add(cacheKey)
          setFailedImages((previous) => ({ ...previous, [cacheKey]: true }))
        } finally {
          current.loading--
          pump()
        }
      }
      const pump = () => {
        while (
          !signal.aborted &&
          current.loading < MAX_CONCURRENT_IMAGE_LOADS &&
          current.waiting.length
        )
          void load(current.waiting.shift()!)
      }
      const { cacheKey } = image
      const waitingAt = current.waiting.findIndex(
        (other) => other.cacheKey === cacheKey,
      )
      if (waitingAt !== -1) {
        if (!opened) return
        current.waiting.splice(waitingAt, 1)
      } else if (current.requested.has(cacheKey)) return
      else if (current.failed.has(cacheKey)) {
        if (!opened) return
        current.failed.delete(cacheKey)
        setFailedImages(({ [cacheKey]: _retried, ...rest }) => rest)
      }
      current.requested.add(cacheKey)
      if (opened) current.waiting.unshift(image)
      else current.waiting.push(image)
      pump()
    },
    [loadImage],
  )
  const loadIndex = useCallback(
    (target: number) => {
      const image = images[target]
      if (image) request(image, true)
    },
    [images, request],
  )
  const imageByKey = useCallback(
    (key: string) => images.find((image) => image.key === key),
    [images],
  )
  const show = useCallback(
    (key: string) => {
      const image = imageByKey(key)
      if (image) request(image, false)
    },
    [imageByKey, request],
  )
  const openByKey = useCallback(
    (key: string) => {
      const target = images.findIndex((image) => image.key === key)
      if (target === -1) return
      setIndex(target)
      setOpen(true)
      loadIndex(target)
    },
    [images, loadIndex],
  )

  const value = useMemo(
    () => ({ openByKey, imageByKey, show }),
    [openByKey, imageByKey, show],
  )

  return (
    <ImageGalleryContext.Provider value={value}>
      {children}
      <ImageLightbox
        images={images}
        index={index}
        open={open}
        onDownload={
          images[index]?.attachment.hasOriginal && loadOriginal
            ? () => {
                const attachment = images[index].attachment
                return loadOriginal(attachment)
                  .then((file) => {
                    saveOriginalDownload(file, attachment)
                  })
                  .catch((error) => {
                    if (
                      error instanceof DOMException &&
                      error.name === 'AbortError'
                    )
                      return
                    logError('Failed to download the original image', error, {
                      component: 'ImageGalleryProvider',
                      action: 'downloadOriginal',
                    })
                    toast({
                      title: 'Could not download original image',
                      variant: 'destructive',
                    })
                  })
              }
            : undefined
        }
        onClose={() => setOpen(false)}
        onIndexChange={(next) => {
          setIndex(next)
          loadIndex(next)
        }}
      />
    </ImageGalleryContext.Provider>
  )
}
