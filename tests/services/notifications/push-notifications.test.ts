import { API_BASE_URL } from '@/config'
import { authTokenManager } from '@/services/auth'
import {
  notifyWhenReplyReady,
  PUSH_REVOKE_TIMEOUT_MS,
  revokePushRegistration,
  unregisterPushDevice,
} from '@/services/notifications/push-notifications'
import { REPLY_TAG_RETENTION_MS } from '@/services/notifications/reply-tags'
import { logError } from '@/utils/error-handling'
import { IDBKeyRange as FakeIDBKeyRange, IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  fcm,
  FCM_TOKEN,
  FIREBASE_VAPID_KEY,
  firebaseInstallations,
  held,
  installPushBrowser,
} from './push-fixture'
import { storedReplyTags } from './reply-tags-fixture'

const firebaseApp = vi.hoisted(() => {
  const app = { name: 'app' }
  return { app, initializeApp: vi.fn(() => app) }
})

vi.mock('@/config', async (original) => {
  const { FIREBASE_CONFIG, FIREBASE_VAPID_KEY } = await import('./push-fixture')
  return {
    ...(await original<typeof import('@/config')>()),
    FIREBASE_CONFIG,
    FIREBASE_VAPID_KEY,
  }
})
vi.mock('firebase/app', () => ({ initializeApp: firebaseApp.initializeApp }))
vi.mock('firebase/messaging', async () => (await import('./push-fixture')).fcm)
vi.mock(
  'firebase/installations',
  async () => (await import('./push-fixture')).firebaseInstallations,
)
vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}))

const DEVICES_URL = `${API_BASE_URL}/api/notifications/devices`
const TAG_PATTERN = /^[A-Za-z0-9_-]{16,64}$/
const CHAT_PATH = '/chat/chat-1'

// The control plane, which answers as a real fetch does for a request whose
// signal has aborted.
function controlplane(
  respond: () => Response | Promise<Response> = () =>
    new Response(null, { status: 204 }),
) {
  const requests = vi.fn(async (_url: string, init: RequestInit) => {
    init.signal?.throwIfAborted()
    return respond()
  })
  vi.stubGlobal('fetch', requests)
  return requests
}

const signInAs = (account: string) =>
  authTokenManager.initialize(async () => `${account}-token`)

// The requests the control plane received, with whose credentials.
const devicesRequests = (requests: ReturnType<typeof controlplane>) =>
  requests.mock.calls.map(([url, init]) => ({
    url,
    method: init.method,
    authorization: (init.headers as Record<string, string>).Authorization,
    body: JSON.parse(init.body as string),
  }))

function ask(
  overrides: Partial<Parameters<typeof notifyWhenReplyReady>[0]> = {},
) {
  const notify = vi.fn(async (_tag: string, _device: string) => true)
  const outcome = notifyWhenReplyReady({
    session: new AbortController().signal,
    path: CHAT_PATH,
    notify,
    ...overrides,
  })
  return { outcome, notify }
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IDBKeyRange', FakeIDBKeyRange)
  firebaseApp.initializeApp.mockClear()
  vi.mocked(logError).mockReset()
  signInAs('alice')
})

afterEach(async () => {
  // Forgets the device registration the page made.
  await revokePushRegistration()
  authTokenManager.reset()
  vi.useRealTimers()
})

describe('asking to be notified of a reply', () => {
  it('opens the permission prompt at once and does nothing until it is answered', async () => {
    const browser = installPushBrowser()
    const answered = held<NotificationPermission>()
    browser.requestPermission.mockReturnValue(answered.promise)
    const requests = controlplane()

    const { outcome, notify } = ask()

    expect(browser.requestPermission).toHaveBeenCalledOnce()
    await Promise.resolve()
    expect(browser.serviceWorker.register).not.toHaveBeenCalled()
    expect(fcm.register).not.toHaveBeenCalled()
    expect(requests).not.toHaveBeenCalled()

    browser.state.permission = 'granted'
    answered.resolve('granted')
    await expect(outcome).resolves.toBe('confirmed')
    expect(notify).toHaveBeenCalledOnce()
  })

  it('registers the browser, records the chat under a tag and asks under that tag', async () => {
    const browser = installPushBrowser()
    const requests = controlplane()
    vi.useFakeTimers({ toFake: ['Date'] })
    const asked = Date.now()

    const { outcome, notify } = ask()

    await expect(outcome).resolves.toBe('confirmed')
    expect(browser.serviceWorker.register.mock.calls).toEqual([
      ['/firebase-messaging-sw.js', { scope: '/push/' }],
    ])
    expect(fcm.register.mock.calls).toEqual([
      [
        browser.messaging,
        {
          vapidKey: FIREBASE_VAPID_KEY,
          serviceWorkerRegistration: browser.registration,
        },
      ],
    ])
    expect(devicesRequests(requests)).toEqual([
      {
        url: DEVICES_URL,
        method: 'POST',
        authorization: 'Bearer alice-token',
        body: { token: FCM_TOKEN, kind: 'fid' },
      },
    ])
    const [[tag, device]] = notify.mock.calls
    expect(tag).toMatch(TAG_PATTERN)
    // The chat service is asked to notify this browser alone.
    expect(device).toBe(FCM_TOKEN)
    expect(await storedReplyTags()).toEqual([
      { tag, path: CHAT_PATH, expiresAt: asked + REPLY_TAG_RETENTION_MS },
    ])
  })

  it('waits for a worker that is still installing before subscribing it', async () => {
    const browser = installPushBrowser()
    controlplane()
    const listeners = new Set<() => void>()
    const worker = {
      state: 'installing',
      addEventListener(_type: string, listener: () => void) {
        listeners.add(listener)
      },
      removeEventListener(_type: string, listener: () => void) {
        listeners.delete(listener)
      },
    }
    browser.serviceWorker.register.mockResolvedValue({
      ...browser.registration,
      active: null,
      installing: worker,
    })

    const { outcome } = ask()
    await vi.waitFor(() => expect(listeners.size).toBe(1))
    worker.state = 'installed'
    listeners.forEach((listener) => listener())
    await Promise.resolve()
    expect(fcm.register).not.toHaveBeenCalled()

    worker.state = 'activated'
    listeners.forEach((listener) => listener())

    await expect(outcome).resolves.toBe('confirmed')
    expect(fcm.register).toHaveBeenCalledOnce()
  })

  it('refreshes the same installation for each reply with the current account’s credentials', async () => {
    installPushBrowser()
    const requests = controlplane()

    await expect(ask().outcome).resolves.toBe('confirmed')
    await expect(ask().outcome).resolves.toBe('confirmed')
    signInAs('bob')
    await expect(ask().outcome).resolves.toBe('confirmed')

    const registration = {
      method: 'POST',
      url: DEVICES_URL,
      body: { token: FCM_TOKEN, kind: 'fid' },
    }
    expect(devicesRequests(requests)).toEqual([
      { ...registration, authorization: 'Bearer alice-token' },
      { ...registration, authorization: 'Bearer alice-token' },
      { ...registration, authorization: 'Bearer bob-token' },
    ])
  })

  it('fails without registering anything when permission is refused', async () => {
    const browser = installPushBrowser({ answer: 'denied' })
    const requests = controlplane()

    const { outcome, notify } = ask()

    await expect(outcome).resolves.toBe('failed')
    expect(browser.serviceWorker.register).not.toHaveBeenCalled()
    expect(requests).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
    expect(await storedReplyTags()).toEqual([])
  })

  it('fails without asking the chat service when the control plane has no push service', async () => {
    installPushBrowser()
    const requests = controlplane(() => new Response(null, { status: 503 }))

    const { outcome, notify } = ask()

    await expect(outcome).resolves.toBe('failed')
    expect(requests).toHaveBeenCalledOnce()
    expect(notify).not.toHaveBeenCalled()
    expect(await storedReplyTags()).toEqual([])
  })

  it.each([
    [
      'fails when the chat service refuses',
      async (): Promise<boolean> => {
        throw new Error('refused')
      },
      'failed',
    ],
    [
      'needs no notification for a run that is ending',
      async (): Promise<boolean> => false,
      'unneeded',
    ],
  ] as const)(
    '%s, and forgets the tag it recorded',
    async (_name, answer, expected) => {
      installPushBrowser()
      controlplane()
      let recorded: unknown[] = []
      const notify = vi.fn(async (_tag: string, _device: string) => {
        recorded = await storedReplyTags()
        return answer()
      })

      const { outcome } = ask({ notify })

      await expect(outcome).resolves.toBe(expected)
      expect(recorded).toEqual([
        expect.objectContaining({ tag: notify.mock.calls[0][0] }),
      ])
      expect(await storedReplyTags()).toEqual([])
    },
  )
})

describe('an account change while a notification is being set up', () => {
  // Another account takes the browser, as the session provider does it.
  function switchToBob(session: AbortController) {
    session.abort(new DOMException('Account changed', 'AbortError'))
    authTokenManager.reset()
    signInAs('bob')
  }

  it('registers nothing and asks nothing when it happens while the prompt is open', async () => {
    const browser = installPushBrowser()
    const answered = held<NotificationPermission>()
    browser.requestPermission.mockReturnValue(answered.promise)
    const requests = controlplane()
    const session = new AbortController()

    const { outcome, notify } = ask({ session: session.signal })
    switchToBob(session)
    browser.state.permission = 'granted'
    answered.resolve('granted')

    await expect(outcome).resolves.toBe('failed')
    expect(browser.serviceWorker.register).not.toHaveBeenCalled()
    expect(requests).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
  })

  it('does not register the device under the next account when it happens while FCM answers', async () => {
    installPushBrowser()
    const registered = held<void>()
    let onRegistered: ((fid: string) => void) | null = null
    fcm.onRegistered.mockImplementation(
      (_messaging: unknown, handler: (fid: string) => void) => {
        onRegistered = handler
        return () => {
          if (onRegistered === handler) onRegistered = null
        }
      },
    )
    fcm.register.mockImplementation(async () => {
      await registered.promise
      onRegistered?.(FCM_TOKEN)
    })
    const requests = controlplane()
    const session = new AbortController()

    const { outcome, notify } = ask({ session: session.signal })
    await vi.waitFor(() => expect(fcm.register).toHaveBeenCalledOnce())
    switchToBob(session)
    registered.resolve()

    await expect(outcome).resolves.toBe('failed')
    expect(requests).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
    expect(await storedReplyTags()).toEqual([])
  })

  it('does not send the next account’s credentials when it happens as the credentials are read', async () => {
    installPushBrowser()
    const credentials = held<string>()
    authTokenManager.initialize(() => credentials.promise)
    const requests = controlplane()
    const session = new AbortController()

    const { outcome, notify } = ask({ session: session.signal })
    await vi.waitFor(() => expect(fcm.register).toHaveBeenCalledOnce())
    switchToBob(session)
    credentials.resolve('alice-token')

    await expect(outcome).resolves.toBe('failed')
    expect(requests).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
  })

  it('does not ask the chat service or report success when it happens while the control plane answers', async () => {
    installPushBrowser()
    const answer = held<Response>()
    const requests = controlplane(() => answer.promise)
    const session = new AbortController()

    const { outcome, notify } = ask({ session: session.signal })
    await vi.waitFor(() => expect(requests).toHaveBeenCalledOnce())
    switchToBob(session)
    answer.resolve(new Response(null, { status: 204 }))

    await expect(outcome).resolves.toBe('failed')
    expect(
      devicesRequests(requests).map(({ authorization }) => authorization),
    ).toEqual(['Bearer alice-token'])
    expect(notify).not.toHaveBeenCalled()
    expect(await storedReplyTags()).toEqual([])
  })

  it('reports failure and forgets the tag when it happens while the chat service answers', async () => {
    installPushBrowser()
    controlplane()
    const answer = held<boolean>()
    const session = new AbortController()
    const notify = vi.fn(() => answer.promise)

    const { outcome } = ask({ session: session.signal, notify })
    await vi.waitFor(() => expect(notify).toHaveBeenCalledOnce())
    expect(await storedReplyTags()).toHaveLength(1)
    switchToBob(session)
    answer.resolve(true)

    await expect(outcome).resolves.toBe('failed')
    expect(await storedReplyTags()).toEqual([])
  })
})

describe('revoking the browser’s push registration', () => {
  it('has FCM unregister the installation, deletes the Firebase installation, and ends the subscription, with no account’s credentials', async () => {
    const browser = installPushBrowser({
      permission: 'granted',
      registered: true,
    })
    const order: string[] = []
    fcm.unregister.mockImplementation(async () => {
      order.push('unregister')
      browser.state.token = null
    })
    firebaseInstallations.deleteInstallations.mockImplementation(async () => {
      order.push('deleteInstallations')
      browser.state.installationId = null
    })
    const requests = controlplane()
    signInAs('bob')

    await revokePushRegistration()

    expect(order).toEqual(['unregister', 'deleteInstallations'])
    expect(browser.state.token).toBeNull()
    expect(browser.state.installationId).toBeNull()
    expect(browser.state.subscribed).toBe(false)
    expect(browser.subscription.unsubscribe).toHaveBeenCalledOnce()
    expect(fcm.unregister.mock.calls).toEqual([[browser.messaging]])
    expect(firebaseInstallations.getInstallations.mock.calls).toEqual([
      [firebaseApp.app],
    ])
    expect(firebaseInstallations.deleteInstallations.mock.calls).toEqual([
      [browser.installations],
    ])
    expect(requests).not.toHaveBeenCalled()
  })

  it('gives the next account on this browser a fresh installation ID after revocation', async () => {
    installPushBrowser()
    const requests = controlplane()

    await expect(ask().outcome).resolves.toBe('confirmed')
    await revokePushRegistration()

    signInAs('bob')
    await expect(ask().outcome).resolves.toBe('confirmed')

    const tokens = devicesRequests(requests).map(({ body }) => body.token)
    expect(tokens).toEqual(['fcm-token-1', 'fcm-token-2'])
  })

  it('deletes the installation and ends the subscription when FCM cannot be reached', async () => {
    const browser = installPushBrowser({
      permission: 'granted',
      registered: true,
    })
    const fcmError = new TypeError('Failed to fetch')
    fcm.unregister.mockRejectedValue(fcmError)

    await revokePushRegistration()

    expect(fcm.unregister).toHaveBeenCalledOnce()
    expect(firebaseInstallations.deleteInstallations.mock.calls).toEqual([
      [browser.installations],
    ])
    expect(browser.state.installationId).toBeNull()
    expect(browser.subscription.unsubscribe).toHaveBeenCalledOnce()
    expect(browser.state.subscribed).toBe(false)
    expect(logError).toHaveBeenCalledWith(
      'Failed to unregister this browser from FCM',
      fcmError,
      {
        component: 'push-notifications',
        action: 'revokePushRegistration',
      },
    )
  })

  it('ends the subscription and logs without throwing when deleting the Firebase installation fails', async () => {
    const browser = installPushBrowser({
      permission: 'granted',
      registered: true,
    })
    const deleteError = new TypeError('Failed to fetch')
    firebaseInstallations.deleteInstallations.mockRejectedValue(deleteError)

    await expect(revokePushRegistration()).resolves.toBeUndefined()

    expect(fcm.unregister).toHaveBeenCalledOnce()
    expect(firebaseInstallations.deleteInstallations).toHaveBeenCalledOnce()
    expect(browser.subscription.unsubscribe).toHaveBeenCalledOnce()
    expect(browser.state.subscribed).toBe(false)
    expect(logError).toHaveBeenCalledWith(
      'Failed to delete Firebase installation',
      deleteError,
      {
        component: 'push-notifications',
        action: 'revokePushRegistration',
      },
    )
  })

  it('ends the subscription once FCM has not answered by the deadline', async () => {
    const browser = installPushBrowser({
      permission: 'granted',
      registered: true,
    })
    const asked = held()
    fcm.unregister.mockImplementation(() => {
      asked.resolve()
      return held<void>().promise
    })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let revoked = false

    const revoking = revokePushRegistration().then(() => {
      revoked = true
    })
    await asked.promise
    await vi.advanceTimersByTimeAsync(PUSH_REVOKE_TIMEOUT_MS - 1)
    expect(revoked).toBe(false)
    expect(browser.state.subscribed).toBe(true)

    await vi.advanceTimersByTimeAsync(1)
    await revoking

    expect(browser.state.subscribed).toBe(false)
    expect(firebaseInstallations.deleteInstallations).not.toHaveBeenCalled()
  })

  it('ends the subscription once deleting the Firebase installation misses the deadline', async () => {
    const browser = installPushBrowser({
      permission: 'granted',
      registered: true,
    })
    const deleting = held()
    firebaseInstallations.deleteInstallations.mockImplementation(() => {
      deleting.resolve()
      return held<void>().promise
    })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let revoked = false

    const revoking = revokePushRegistration().then(() => {
      revoked = true
    })
    await deleting.promise
    await vi.advanceTimersByTimeAsync(PUSH_REVOKE_TIMEOUT_MS - 1)
    expect(revoked).toBe(false)
    expect(browser.state.subscribed).toBe(true)

    await vi.advanceTimersByTimeAsync(1)
    await revoking

    expect(browser.subscription.unsubscribe).toHaveBeenCalledOnce()
    expect(browser.state.subscribed).toBe(false)
  })

  it('ends the subscription without a prompt when permission was taken back', async () => {
    const browser = installPushBrowser({
      permission: 'default',
      registered: true,
    })

    await revokePushRegistration()

    expect(browser.requestPermission).not.toHaveBeenCalled()
    expect(fcm.register).not.toHaveBeenCalled()
    expect(fcm.unregister).toHaveBeenCalledOnce()
    expect(firebaseInstallations.deleteInstallations).toHaveBeenCalledOnce()
    expect(browser.state.subscribed).toBe(false)
  })

  it('touches nothing in a browser that never registered', async () => {
    const browser = installPushBrowser({ permission: 'granted' })

    await revokePushRegistration()

    expect(firebaseApp.initializeApp).not.toHaveBeenCalled()
    expect(fcm.isSupported).not.toHaveBeenCalled()
    expect(fcm.register).not.toHaveBeenCalled()
    expect(fcm.unregister).not.toHaveBeenCalled()
    expect(firebaseInstallations.getInstallations).not.toHaveBeenCalled()
    expect(firebaseInstallations.deleteInstallations).not.toHaveBeenCalled()
    expect(browser.serviceWorker.register).not.toHaveBeenCalled()
    expect(browser.state.subscribed).toBe(false)
  })

  it('waits for an in-flight registration before unregistering and skips queued registrations', async () => {
    const browser = installPushBrowser({
      permission: 'granted',
    })
    controlplane()
    const inFlight = held<void>()
    let onRegistered: ((fid: string) => void) | null = null
    fcm.onRegistered.mockImplementation(
      (_messaging: unknown, handler: (fid: string) => void) => {
        onRegistered = handler
        return () => {
          if (onRegistered === handler) onRegistered = null
        }
      },
    )
    const order: string[] = []
    fcm.register.mockImplementation(async () => {
      order.push('register:start')
      await inFlight.promise
      browser.state.subscribed = true
      browser.state.installationId = FCM_TOKEN
      browser.state.token = FCM_TOKEN
      onRegistered?.(FCM_TOKEN)
      order.push('register:done')
    })
    fcm.unregister.mockImplementation(async () => {
      order.push('unregister')
      browser.state.token = null
    })
    firebaseInstallations.deleteInstallations.mockImplementation(async () => {
      order.push('deleteInstallations')
      browser.state.installationId = null
    })

    const first = ask()
    await vi.waitFor(() => expect(fcm.register).toHaveBeenCalledOnce())
    const queued = ask()
    const revoking = revokePushRegistration()

    await Promise.resolve()
    expect(fcm.unregister).not.toHaveBeenCalled()
    expect(firebaseInstallations.deleteInstallations).not.toHaveBeenCalled()

    inFlight.resolve()
    await Promise.all([first.outcome, queued.outcome, revoking])

    expect(fcm.register).toHaveBeenCalledOnce()
    expect(order).toEqual([
      'register:start',
      'register:done',
      'unregister',
      'deleteInstallations',
    ])
    expect(browser.state.token).toBeNull()
    expect(browser.state.installationId).toBeNull()
    expect(browser.state.subscribed).toBe(false)
  })
})

describe('removing the browser from an account’s devices before it signs out', () => {
  it('names the browser’s token with the account’s credentials', async () => {
    installPushBrowser({ permission: 'granted', registered: true })
    const requests = controlplane()

    await unregisterPushDevice(new AbortController().signal)

    expect(devicesRequests(requests)).toEqual([
      {
        url: DEVICES_URL,
        method: 'DELETE',
        authorization: 'Bearer alice-token',
        body: { token: FCM_TOKEN },
      },
    ])
  })

  it('sends nothing once the account’s session has ended', async () => {
    installPushBrowser({ permission: 'granted', registered: true })
    const requests = controlplane()
    const session = new AbortController()
    session.abort(new DOMException('Account changed', 'AbortError'))
    authTokenManager.reset()
    signInAs('bob')

    await unregisterPushDevice(session.signal)

    expect(requests).not.toHaveBeenCalled()
  })

  it('sends nothing from a browser that never registered', async () => {
    installPushBrowser({ permission: 'granted' })
    const requests = controlplane()

    await unregisterPushDevice(new AbortController().signal)

    expect(requests).not.toHaveBeenCalled()
    expect(fcm.register).not.toHaveBeenCalled()
  })

  it('lets the sign-out go on when the control plane refuses', async () => {
    installPushBrowser({ permission: 'granted', registered: true })
    const requests = controlplane(() => new Response(null, { status: 500 }))

    await expect(
      unregisterPushDevice(new AbortController().signal),
    ).resolves.toBeUndefined()
    expect(requests).toHaveBeenCalledOnce()
  })
})
