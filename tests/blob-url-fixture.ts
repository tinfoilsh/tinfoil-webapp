import { vi } from 'vitest'

// Records the blobs the page makes links to, each linked as `blob:<n>`.
export function recordBlobLinks() {
  const linked = new Map<string, Blob>()
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    const url = `blob:${linked.size}`
    linked.set(url, blob as Blob)
    return url
  })
  return {
    // The type and text of what an image's link serves.
    async served(image: Element) {
      const blob = linked.get(image.getAttribute('src') ?? '')
      return blob && { type: blob.type, text: await blob.text() }
    },
  }
}
