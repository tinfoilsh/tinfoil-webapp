import { BYTES_PER_MB, formatFileSize } from './format-file-size'
import { ERROR_ACTIONS, ERROR_CODES } from './protocol'
import { HarnessError } from './sse'
import type { FileGroup } from './types'

// The extension a file name ends with, as accept lists name it.
function extensionOf(name: string) {
  const dot = name.lastIndexOf('.')
  return dot < 0 ? '' : name.slice(dot).toLowerCase()
}

// What a file picker offers: the files of every group.
export const acceptOf = (groups: readonly FileGroup[] | undefined) =>
  groups?.flatMap((group) => group.accept).join(',')

// A file of a type no group names uploads as text, which the harness reads
// when its contents are text.
const TEXT_EXTENSION = '.txt'

// A limit of whole megabytes reads as the harness sets it (e.g. 50MB).
const limitLabel = (bytes: number) =>
  bytes % BYTES_PER_MB === 0
    ? `${bytes / BYTES_PER_MB}MB`
    : formatFileSize(bytes)

// The group whose accept list explicitly names a file's extension.
function matchedGroupOf(file: File, groups: readonly FileGroup[]) {
  const extension = extensionOf(file.name)
  return extension
    ? groups.find((group) => group.accept.includes(extension))
    : undefined
}

// The group that takes a file: the one that names its extension, or else the
// one that takes text.
function groupOf(file: File, groups: readonly FileGroup[]) {
  return (
    matchedGroupOf(file, groups) ||
    groups.find((group) => group.accept.includes(TEXT_EXTENSION))
  )
}

// Whether a file uploads as an image, which its group scales down.
export const uploadsAsImage = (file: File, groups: readonly FileGroup[] = []) =>
  !!groupOf(file, groups)?.imageMaxSide

// Whether a file belongs to a group the chat's Bunker can work on, as the
// harness declares on the group (falling back to text groups on older
// harnesses that omit the flag).
export function uploadsForBunker(
  file: File,
  groups: readonly FileGroup[] = [],
) {
  const group = matchedGroupOf(file, groups)
  if (!group) return false
  if (groups.some((entry) => entry.bunker !== undefined)) return !!group.bunker
  return group.accept.includes(TEXT_EXTENSION)
}

// Refuses a picked file before it uploads: one larger than its group takes,
// or one of a type no group names when no group takes text.
export function checkUpload(file: File, groups: readonly FileGroup[]) {
  const group = groupOf(file, groups)
  if (!group)
    throw new HarnessError(
      {
        code: ERROR_CODES.attachmentUnsupported,
        action: ERROR_ACTIONS.revise,
        message: `${file.name} is not a supported file type.`,
      },
      415,
    )
  if (file.size <= group.maxBytes) return group
  const text = group.accept.includes(TEXT_EXTENSION)
  const limit = limitLabel(group.maxBytes)
  throw new HarnessError(
    {
      code: ERROR_CODES.attachmentTooLarge,
      action: ERROR_ACTIONS.revise,
      message: text
        ? `Text file exceeds the limit of ${limit}.`
        : `File size exceeds the limit of ${limit}.`,
    },
    413,
  )
}

const UPLOAD_IMAGE_QUALITY = 0.85

// Only the upload copy is scaled; text extraction and image descriptions
// belong to the harness.
export async function prepareUpload(
  file: File,
  groups: readonly FileGroup[],
): Promise<File> {
  const group = checkUpload(file, groups)
  if (!group.imageMaxSide) return file
  const source = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = source
    await image.decode()
    const shorter = Math.min(image.naturalWidth, image.naturalHeight)
    const longer = Math.max(image.naturalWidth, image.naturalHeight)
    // A group that bounds the longer side apart bounds only the shorter by
    // imageMaxSide, so a long screenshot keeps the width its text needs.
    const scale = group.imageMaxLongSide
      ? Math.min(
          1,
          group.imageMaxSide / shorter,
          group.imageMaxLongSide / longer,
        )
      : Math.min(1, group.imageMaxSide / longer)
    if (scale === 1) {
      return file
    }
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.floor(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.floor(image.naturalHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Image resizing is unavailable.')
    context.fillStyle = 'white'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (value) =>
          value
            ? resolve(value)
            : reject(new Error('The image could not be resized.')),
        'image/jpeg',
        UPLOAD_IMAGE_QUALITY,
      ),
    )
    const resized = new File([blob], file.name, {
      type: blob.type,
      lastModified: file.lastModified,
    })
    return resized.size <= group.maxBytes ? resized : file
  } catch {
    // A browser without this image decoder can still upload an image that
    // already fits; the harness has its own decoders.
    return file
  } finally {
    URL.revokeObjectURL(source)
  }
}
