// The chat each reply notification opens, kept on this device under the tag
// its push carries, so the tag is all of the chat that leaves the device.
// public/firebase-messaging-sw.js reads this database when a notification is
// clicked, and names the database, its store and a record's fields as here.
const REPLY_TAGS_DB = 'tinfoil-reply-notifications'
const REPLY_TAGS_DB_VERSION = 1
const TAGS_STORE = 'tags'
const EXPIRY_INDEX = 'expiresAt'
// How long a tag opens its chat. A notification clicked later opens the app.
export const REPLY_TAG_RETENTION_MS = 7 * 24 * 60 * 60 * 1000

interface ReplyTag {
  tag: string
  path: string
  expiresAt: number
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(REPLY_TAGS_DB, REPLY_TAGS_DB_VERSION)
    request.onupgradeneeded = () => {
      request.result
        .createObjectStore(TAGS_STORE, { keyPath: 'tag' })
        .createIndex(EXPIRY_INDEX, EXPIRY_INDEX)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

// The connection closes with each change, so it never holds back a later
// version of the database or the worker's own reads.
async function change(apply: (store: IDBObjectStore) => void): Promise<void> {
  const db = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(TAGS_STORE, 'readwrite')
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error)
      apply(transaction.objectStore(TAGS_STORE))
    })
  } finally {
    db.close()
  }
}

// Records the in-app path a tag's notification opens, and drops the tags
// that expired.
export function rememberReplyTag(tag: string, path: string): Promise<void> {
  const now = Date.now()
  return change((store) => {
    const expired = store
      .index(EXPIRY_INDEX)
      .openCursor(IDBKeyRange.upperBound(now))
    expired.onsuccess = () => {
      const cursor = expired.result
      if (!cursor) return
      cursor.delete()
      cursor.continue()
    }
    const record: ReplyTag = {
      tag,
      path,
      expiresAt: now + REPLY_TAG_RETENTION_MS,
    }
    store.put(record)
  })
}

export function forgetReplyTag(tag: string): Promise<void> {
  return change((store) => {
    store.delete(tag)
  })
}

// Forgets every tag, as when the account they belong to leaves the browser.
export function clearReplyTags(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(REPLY_TAGS_DB)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })
}
