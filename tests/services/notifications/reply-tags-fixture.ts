// The tags the browser records, read with a connection of its own that
// leaves the database for the page to create.
export function storedReplyTags(): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('tinfoil-reply-notifications')
    request.onupgradeneeded = () => request.transaction!.abort()
    // Only the upgrade aborted above means the browser has no database.
    request.onerror = () => {
      if (request.error?.name === 'AbortError') resolve([])
      else reject(request.error)
    }
    request.onsuccess = () => {
      const db = request.result
      const read = db.transaction('tags').objectStore('tags').getAll()
      read.onerror = () => reject(read.error)
      read.onsuccess = () => {
        db.close()
        resolve(read.result)
      }
    }
  })
}
