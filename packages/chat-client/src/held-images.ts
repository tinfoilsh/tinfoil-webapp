import type { AttachmentDescriptor, ThreadMessage } from './types'

// The images of an attachment the harness may leave out of a thread: an
// image's bytes, and a document's page images by page.
interface HeldImages {
  base64?: string
  pageImages?: string[]
}

export type ImagesById = Map<string, HeldImages>

type ImageFields = Pick<AttachmentDescriptor, 'id' | 'base64' | 'pages'>

const carriesBytes = (attachment: ImageFields) =>
  !!attachment.base64 || !!attachment.pages?.some((page) => page.image)

// Records the images of attachments, by attachment id.
export function holdImages(
  attachments: readonly ImageFields[],
  held: ImagesById = new Map(),
): ImagesById {
  for (const attachment of attachments) {
    if (!carriesBytes(attachment)) continue
    held.set(attachment.id, {
      ...(attachment.base64 ? { base64: attachment.base64 } : {}),
      ...(attachment.pages?.some((page) => page.image)
        ? { pageImages: attachment.pages.map((page) => page.image) }
        : {}),
    })
  }
  return held
}

export function heldImages(messages: readonly ThreadMessage[]): ImagesById {
  const held: ImagesById = new Map()
  for (const message of messages) holdImages(message.attachments ?? [], held)
  return held
}

// An attachment as a chat shows it and a queue keeps it, without its image's
// bytes.
export function withoutBytes(
  attachment: AttachmentDescriptor,
): AttachmentDescriptor {
  const { base64: _, ...rest } = attachment
  return attachment.pages
    ? {
        ...rest,
        pages: attachment.pages.map((page) => ({ ...page, image: '' })),
      }
    : rest
}

export function withAttachmentImages(
  attachment: AttachmentDescriptor,
  held: ReadonlyMap<string, HeldImages>,
): AttachmentDescriptor {
  const kept = held.get(attachment.id)
  if (!kept) return attachment
  const { base64, pageImages } = kept
  return {
    ...attachment,
    ...(base64 && !attachment.base64 ? { base64 } : {}),
    ...(pageImages && attachment.pages
      ? {
          pages: attachment.pages.map((page, index) =>
            pageImages[index] && !page.image
              ? { ...page, image: pageImages[index] }
              : page,
          ),
        }
      : {}),
  }
}

// Puts back the images the browser holds where a thread lacks them.
export function withHeldImages(
  messages: readonly ThreadMessage[],
  held: ReadonlyMap<string, HeldImages>,
): ThreadMessage[] {
  return messages.map((message) =>
    message.attachments?.some((attachment) => held.has(attachment.id))
      ? {
          ...message,
          attachments: message.attachments.map((attachment) =>
            withAttachmentImages(attachment, held),
          ),
        }
      : message,
  )
}
