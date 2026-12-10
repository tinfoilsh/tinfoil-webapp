import {
  clearReplyTags,
  rememberReplyTag,
  REPLY_TAG_RETENTION_MS,
} from '@/services/notifications/reply-tags'
import { getChatPath } from '@/utils/navigation'
import { IDBKeyRange as FakeIDBKeyRange, IDBFactory } from 'fake-indexeddb'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ORIGIN = 'https://chat.tinfoil.sh'
const TAG = '0f8fad5b-d9cb-469f-a165-70867728950e'
const CHAT_PATH = getChatPath('chat-1')
const HOME_PATH = '/'
const RECORDED_AT = Date.UTC(2026, 9, 1)
const CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'
const FIREFOX =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:146.0) Gecko/20100101 Firefox/146.0'
const FIREFOX_ANDROID =
  'Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0'
const SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15'

interface OpenWindow {
  url: string
  frameType?: string
  visibilityState?: string
  focused?: boolean
  focus: () => Promise<void>
}

type Listener = (event: Record<string, unknown>) => void

// Runs the worker as the browser serves it, over the windows the browser has
// open and the database the page writes.
function startWorker(windows: OpenWindow[] = [], userAgent = CHROME) {
  const listeners = new Map<string, Listener>()
  const showNotification = vi.fn(
    async (_title: string, _options: { body: string; data: unknown }) => {},
  )
  const openWindow = vi.fn(async (_url: string) => null)
  runInNewContext(readFileSync('public/firebase-messaging-sw.js', 'utf8'), {
    self: {
      addEventListener: (type: string, listener: Listener) =>
        listeners.set(type, listener),
      registration: { showNotification },
      // The pages are outside the worker's scope, so only a search that
      // includes uncontrolled clients finds them.
      clients: {
        matchAll: async (options?: { includeUncontrolled?: boolean }) =>
          options?.includeUncontrolled ? windows : [],
        openWindow,
      },
      navigator: { userAgent },
    },
    indexedDB,
    URL,
    Date,
  })
  // Resolves once the work the event asked the browser to wait for is done.
  async function deliver(type: string, event: Record<string, unknown>) {
    const waits: unknown[] = []
    listeners.get(type)!({
      ...event,
      waitUntil: (work: unknown) => waits.push(work),
    })
    await Promise.all(waits)
  }
  return {
    showNotification,
    openWindow,
    push: (data: unknown) =>
      deliver('push', { data: { json: () => ({ data }) } }),
    // Clicks a notification, which closes it, and says whether it did.
    async click(data: unknown) {
      const close = vi.fn()
      await deliver('notificationclick', { notification: { close, data } })
      return close.mock.calls.length === 1
    },
    // Clicks the notification the last push showed.
    async clickShown() {
      const [, options] = showNotification.mock.calls.at(-1)!
      return this.click(options.data)
    },
  }
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IDBKeyRange', FakeIDBKeyRange)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(RECORDED_AT)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('a reply-ready push', () => {
  const reply = {
    type: 'reply-ready',
    status: 'completed',
    tag: TAG,
    title: 'Reply ready',
    body: 'Your chat has a new reply.',
  }

  function pageOnScreen(page: Partial<OpenWindow> = {}): OpenWindow {
    return {
      url: ORIGIN + CHAT_PATH,
      frameType: 'top-level',
      visibilityState: 'visible',
      focused: true,
      focus: async () => {},
      ...page,
    }
  }

  it.each([
    ['Safari', SAFARI],
    ['Firefox on Android', FIREFOX_ANDROID],
  ])(
    'shows a notification in %s even while its chat is on screen',
    async (_name, userAgent) => {
      await rememberReplyTag(TAG, CHAT_PATH)
      const worker = startWorker([pageOnScreen()], userAgent)

      await worker.push(reply)

      expect(worker.showNotification.mock.calls).toEqual([
        [
          'Reply ready',
          {
            body: 'Your chat has a new reply.',
            icon: '/android-chrome-192x192.png',
            badge: '/favicon-32x32.png',
            tag: `reply-ready-${TAG}`,
            data: { tag: TAG },
          },
        ],
      ])
    },
  )

  it.each([
    ['Chrome', CHROME],
    ['Firefox', FIREFOX],
  ])(
    'shows nothing in %s while one of the site’s pages is on screen',
    async (_name, userAgent) => {
      const worker = startWorker(
        [pageOnScreen({ url: `${ORIGIN}/chat/other` })],
        userAgent,
      )

      await worker.push(reply)

      expect(worker.showNotification).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['in a hidden tab', { visibilityState: 'hidden', focused: false }],
    ['framed in another page', { frameType: 'nested' }],
  ])(
    'shows a notification in Chrome when the site’s page is %s',
    async (_name, page) => {
      const worker = startWorker([pageOnScreen(page)])

      await worker.push(reply)

      expect(worker.showNotification).toHaveBeenCalledOnce()
    },
  )

  it('shows nothing for a type it does not know', async () => {
    const worker = startWorker()

    await worker.push({ type: 'stream-finished', tag: TAG, title: 'Done' })

    expect(worker.showNotification).not.toHaveBeenCalled()
  })
})

describe('a clicked reply notification', () => {
  it('opens the chat this browser recorded for its tag', async () => {
    await rememberReplyTag(TAG, CHAT_PATH)
    const worker = startWorker()
    await worker.push({ type: 'reply-ready', status: 'completed', tag: TAG })

    expect(await worker.clickShown()).toBe(true)

    expect(worker.openWindow.mock.calls).toEqual([[CHAT_PATH]])
  })

  it('focuses a window already on the chat instead of opening another', async () => {
    await rememberReplyTag(TAG, CHAT_PATH)
    const elsewhere = { url: `${ORIGIN}/chat/other`, focus: vi.fn() }
    const onChat = { url: ORIGIN + CHAT_PATH, focus: vi.fn() }
    const worker = startWorker([elsewhere, onChat])
    await worker.push({ type: 'reply-ready', status: 'completed', tag: TAG })

    await worker.clickShown()

    expect(onChat.focus).toHaveBeenCalledOnce()
    expect(elsewhere.focus).not.toHaveBeenCalled()
    expect(worker.openWindow).not.toHaveBeenCalled()
  })

  it.each([
    ['a URL', 'https://evil.example/phish'],
    ['a path', '/chat/someone-elses-chat'],
    ['a path that climbs', '../../../settings'],
    ['a tag shorter than the contract allows', 'short-tag'],
    ['a number', 1234567890123456],
    ['nothing', undefined],
  ])(
    'opens the app, never the push’s own value, when the tag is %s',
    async (_name, tag) => {
      // A record under the malformed tag would be found if the worker looked
      // it up without checking its form.
      if (typeof tag === 'string') await rememberReplyTag(tag, CHAT_PATH)
      const worker = startWorker()

      await worker.push({ type: 'reply-ready', status: 'completed', tag })
      expect(worker.showNotification).toHaveBeenCalledOnce()
      await worker.clickShown()

      expect(worker.openWindow.mock.calls).toEqual([[HOME_PATH]])
    },
  )

  it('checks the tag of a notification shown before the worker was updated', async () => {
    await rememberReplyTag('/chat/someone-elses-chat', CHAT_PATH)
    const worker = startWorker()

    await worker.click({ tag: '/chat/someone-elses-chat' })

    expect(worker.openWindow.mock.calls).toEqual([[HOME_PATH]])
  })

  it('opens the app once the tags were cleared', async () => {
    await rememberReplyTag(TAG, CHAT_PATH)
    const worker = startWorker()
    await worker.click({ tag: TAG })
    expect(worker.openWindow.mock.calls).toEqual([[CHAT_PATH]])

    await clearReplyTags()
    await worker.click({ tag: TAG })

    expect(worker.openWindow.mock.calls).toEqual([[CHAT_PATH], [HOME_PATH]])
  })

  it('opens the chat until the tag’s retention ends, then the app', async () => {
    await rememberReplyTag(TAG, CHAT_PATH)
    const worker = startWorker()

    vi.setSystemTime(RECORDED_AT + REPLY_TAG_RETENTION_MS - 1)
    await worker.click({ tag: TAG })
    vi.setSystemTime(RECORDED_AT + REPLY_TAG_RETENTION_MS)
    await worker.click({ tag: TAG })

    expect(worker.openWindow.mock.calls).toEqual([[CHAT_PATH], [HOME_PATH]])
  })

  it('leaves the database for the page to create when this browser recorded no tag', async () => {
    const worker = startWorker()

    await worker.click({ tag: TAG })
    expect(worker.openWindow.mock.calls).toEqual([[HOME_PATH]])

    await rememberReplyTag(TAG, CHAT_PATH)
    await worker.click({ tag: TAG })
    expect(worker.openWindow.mock.calls).toEqual([[HOME_PATH], [CHAT_PATH]])
  })
})
