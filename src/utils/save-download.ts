import type { Attachment } from '@/components/chat/types'

const OPAQUE_TYPE = 'application/octet-stream'

// How long a saved file's URL is kept for the browser to start reading it.
const DOWNLOAD_URL_LIFETIME_MS = 1000

// Saves a blob as a file, which the browser downloads under the name.
export function saveDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS)
}

export function saveOriginalDownload(file: Blob, attachment: Attachment) {
  const storedType =
    file.type && file.type !== OPAQUE_TYPE ? file.type : undefined
  const type =
    attachment.originalMimeType ||
    storedType ||
    attachment.mimeType ||
    OPAQUE_TYPE
  saveDownload(
    file.type === type ? file : new Blob([file], { type }),
    attachment.originalFileName ?? attachment.fileName,
  )
}
