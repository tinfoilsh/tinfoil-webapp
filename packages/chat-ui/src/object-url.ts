// A blob URL serves its bytes under this type, so one opened on its own is
// downloaded rather than shown as a page. An image still shows from it.
const DOWNLOAD_ONLY_TYPE = 'application/octet-stream'

// A URL that shows a blob's image until it is revoked.
export const imageObjectURL = (blob: Blob) =>
  URL.createObjectURL(new Blob([blob], { type: DOWNLOAD_ONLY_TYPE }))
