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

function validTag(tag) {
  return typeof tag === 'string' && TAG_PATTERN.test(tag) ? tag : null
}

/**
 * Whether this browser lets a push show nothing while one of the site's pages
 * is on screen. Chromium asks no notification of a site whose tab is visible,
 * and Firefox on desktop restores a site's quota of silent pushes on each
 * push while one of its tabs is open. Safari removes the subscription after
 * three pushes that show nothing, whether or not the site is open, so every
 * other browser is shown each reply.
 */
function maySkipWhileOnScreen() {
  const userAgent = self.navigator.userAgent
  return (
    /\bChrome\//.test(userAgent) ||
    (/\bFirefox\//.test(userAgent) && !/\bAndroid\b/.test(userAgent))
  )
}

async function siteOnScreen() {
  const windows = await self.clients.matchAll({
    type: 'window',
    includeUncontrolled: true,
  })
  return windows.some(
    (client) =>
      client.frameType === 'top-level' && client.visibilityState === 'visible',
  )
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
  // A reply-ready push shows a notification unless one of the site's pages is
  // on screen in a browser that lets a push show nothing then. Only a type
  // this worker does not know is ignored.
  if (data?.type !== REPLY_READY) return

  const tag = validTag(data.tag)
  event.waitUntil(
    (async () => {
      if (maySkipWhileOnScreen() && (await siteOnScreen())) return
      await self.registration.showNotification(data.title, {
        body: data.body,
        icon: '/android-chrome-192x192.png',
        badge: '/favicon-32x32.png',
        tag: tag ? `${REPLY_READY}-${tag}` : REPLY_READY,
        data: { tag },
      })
    })(),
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
