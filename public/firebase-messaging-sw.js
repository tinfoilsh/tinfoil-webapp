/**
 * Service worker for reply notifications.
 *
 * FCM delivers data-only messages, so this worker renders notifications
 * itself via the standard Web Push `push` event instead of importing the
 * Firebase SDK. The page passes its own registration of this worker to
 * FCM's getToken(), which binds the push subscription here.
 *
 * Payload data shape (set by the controlplane):
 *   { type: 'reply-ready', status, tag, title, body }
 *
 * The tag is an opaque value the page chose. Which chat it stands for is
 * kept on this device by src/services/notifications/reply-tags.ts, whose
 * database, store and record fields are named here as they are there.
 */

const REPLY_READY = 'reply-ready'
const TAG_PATTERN = /^[A-Za-z0-9_-]{16,64}$/
const REPLY_TAGS_DB = 'tinfoil-reply-notifications'
const TAGS_STORE = 'tags'
const HOME_PATH = '/'
const FALLBACK_TITLE = 'Your reply is ready'
const FALLBACK_FAILED_TITLE = 'Your reply could not be finished'
const FALLBACK_BODY = 'Open Tinfoil Chat to see it.'

function validTag(tag) {
  return typeof tag === 'string' && TAG_PATTERN.test(tag) ? tag : null
}

function text(value, fallback) {
  return typeof value === 'string' && value ? value : fallback
}

/**
 * The in-app path the page recorded for a tag, or null when this browser
 * holds none: the tag came from another profile, expired, or was cleared
 * when its account signed out. The database is only read, never created, so
 * the page still gets to create its store.
 */
function recordedPath(tag) {
  return new Promise((resolve) => {
    const request = indexedDB.open(REPLY_TAGS_DB)
    request.onupgradeneeded = () => request.transaction.abort()
    request.onerror = () => resolve(null)
    request.onsuccess = () => {
      const db = request.result
      const done = (path) => {
        db.close()
        resolve(path)
      }
      if (!db.objectStoreNames.contains(TAGS_STORE)) return done(null)
      const read = db.transaction(TAGS_STORE).objectStore(TAGS_STORE).get(tag)
      read.onerror = () => done(null)
      read.onsuccess = () => {
        const record = read.result
        const current =
          record &&
          typeof record.path === 'string' &&
          record.path.startsWith('/') &&
          !record.path.startsWith('//') &&
          record.expiresAt > Date.now()
        done(current ? record.path : null)
      }
    }
  })
}

async function focusOrOpen(path) {
  const windows = await self.clients.matchAll({
    type: 'window',
    includeUncontrolled: true,
  })
  const existing = windows.find(
    (client) => new URL(client.url).pathname === path,
  )
  if (existing) {
    await existing.focus()
    return
  }
  await self.clients.openWindow(path)
}

self.addEventListener('push', (event) => {
  let data
  try {
    data = event.data?.json()?.data
  } catch {
    return
  }
  // Browsers count a push that shows nothing as silent: Safari revokes the
  // subscription and Chrome shows a notice of its own. So every reply-ready
  // push shows a notification, also while its chat is on screen, and only a
  // type this worker does not know is ignored.
  if (data?.type !== REPLY_READY) return

  const tag = validTag(data.tag)
  event.waitUntil(
    self.registration.showNotification(
      text(
        data.title,
        data.status === 'failed' ? FALLBACK_FAILED_TITLE : FALLBACK_TITLE,
      ),
      {
        body: text(data.body, FALLBACK_BODY),
        icon: '/android-chrome-192x192.png',
        badge: '/favicon-32x32.png',
        tag: tag ? `${REPLY_READY}-${tag}` : REPLY_READY,
        data: { tag },
      },
    ),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  // Re-validated even though showNotification only stores valid tags:
  // notification data survives SW updates, so don't trust old payloads.
  const tag = validTag(event.notification.data?.tag)
  event.waitUntil(
    (async () => {
      // The destination is only ever a path this browser recorded itself,
      // never one built from the push.
      const path = tag ? await recordedPath(tag) : null
      await focusOrOpen(path ?? HOME_PATH)
    })(),
  )
})
