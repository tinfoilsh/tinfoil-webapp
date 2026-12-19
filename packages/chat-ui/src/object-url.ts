import { useEffect, useState } from 'react'

// A blob URL serves its bytes under this type, so one opened on its own is
// downloaded rather than shown as a page. An image still shows from it.
const DOWNLOAD_ONLY_TYPE = 'application/octet-stream'

// A URL that shows a blob's image until it is revoked.
export const imageObjectURL = (blob: Blob) =>
  URL.createObjectURL(new Blob([blob], { type: DOWNLOAD_ONLY_TYPE }))

// A URL that shows a blob's image while the component stays mounted and the
// blob stays the same; it is revoked after either changes.
export function useImageObjectURL(blob: Blob | undefined): string | undefined {
  const [linked, setLinked] = useState<{ blob: Blob; url: string }>()
  useEffect(() => {
    if (!blob) return
    const url = imageObjectURL(blob)
    setLinked({ blob, url })
    return () => {
      URL.revokeObjectURL(url)
      setLinked(undefined)
    }
  }, [blob])
  return linked && linked.blob === blob ? linked.url : undefined
}
