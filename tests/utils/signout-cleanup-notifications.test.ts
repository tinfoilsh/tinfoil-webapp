import { AUTH_ACTIVE_USER_ID } from '@/constants/storage-keys'
import { authTokenManager } from '@/services/auth'
import { rememberReplyTag } from '@/services/notifications/reply-tags'
import {
  performSignoutCleanup,
  performUserSwitchCleanup,
} from '@/utils/signout-cleanup'
import { IDBKeyRange as FakeIDBKeyRange, IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  fcm,
  held,
  installPushBrowser,
} from '../services/notifications/push-fixture'
import { storedReplyTags } from '../services/notifications/reply-tags-fixture'

vi.mock('@/config', async (original) => {
  const { FIREBASE_CONFIG, FIREBASE_VAPID_KEY } =
    await import('../services/notifications/push-fixture')
  return {
    ...(await original<typeof import('@/config')>()),
    FIREBASE_CONFIG,
    FIREBASE_VAPID_KEY,
  }
})
vi.mock('firebase/app', () => ({ initializeApp: () => ({ name: 'app' }) }))
vi.mock(
  'firebase/messaging',
  async () => (await import('../services/notifications/push-fixture')).fcm,
)
vi.mock(
  'firebase/installations',
  async () =>
    (await import('../services/notifications/push-fixture'))
      .firebaseInstallations,
)
vi.mock('@/components/chat/renderers', () => ({
  resetRendererRegistry: vi.fn(),
}))
vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}))

const TAG = '0f8fad5b-d9cb-469f-a165-70867728950e'

// Every way this device is cleared of an account: signing out, signing out
// while the account's encryption key is kept, and another account signing in.
const ACCOUNT_CLEANUPS = [
  ['signout', () => performSignoutCleanup()],
  [
    'signout preserving the encryption key',
    () => performSignoutCleanup({ preserveEncryptionKey: true }),
  ],
  ['account switch', () => performUserSwitchCleanup('bob')],
] as const

// A browser alice registered for reply notifications on an earlier page
// load, with one notification still to come.
async function registeredByAlice() {
  localStorage.setItem(AUTH_ACTIVE_USER_ID, 'alice')
  const browser = installPushBrowser({
    permission: 'granted',
    registered: true,
  })
  await rememberReplyTag(TAG, '/chat/alice-chat')
  expect(await storedReplyTags()).toHaveLength(1)
  return browser
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IDBKeyRange', FakeIDBKeyRange)
  authTokenManager.reset()
})

afterEach(() => {
  authTokenManager.reset()
})

describe('reply notifications', () => {
  it.each(ACCOUNT_CLEANUPS)(
    'stop reaching this browser on %s, which forgets the chats they open',
    async (_name, cleanup) => {
      const browser = await registeredByAlice()
      // The credentials in place are no longer alice's, and none are used.
      authTokenManager.initialize(async () => 'bob-token')
      const controlplane = vi.fn<typeof fetch>()
      vi.stubGlobal('fetch', controlplane)

      await cleanup()

      expect(browser.state.token).toBeNull()
      expect(browser.state.installationId).toBeNull()
      expect(browser.state.subscribed).toBe(false)
      expect(await storedReplyTags()).toEqual([])
      expect(controlplane).not.toHaveBeenCalled()
    },
  )

  it('have stopped before another account is recorded as this browser’s', async () => {
    const browser = await registeredByAlice()
    const asked = held()
    const answered = held()
    fcm.unregister.mockImplementation(async () => {
      asked.resolve()
      await answered.promise
      browser.state.token = null
      browser.state.subscribed = false
    })

    const cleanup = performUserSwitchCleanup('bob')
    await asked.promise
    // Everything else the cleanup does is done; it waits for FCM alone.
    await vi.waitFor(async () => expect(await storedReplyTags()).toEqual([]))
    expect(localStorage.getItem(AUTH_ACTIVE_USER_ID)).toBe('alice')

    answered.resolve()
    await cleanup

    expect(browser.state.token).toBeNull()
    expect(localStorage.getItem(AUTH_ACTIVE_USER_ID)).toBe('bob')
  })

  it('do not keep an account from signing out when the browser refuses to say what it registered', async () => {
    const browser = await registeredByAlice()
    browser.serviceWorker.getRegistration.mockRejectedValue(
      new DOMException('The operation is insecure.', 'SecurityError'),
    )

    await performSignoutCleanup()

    expect(await storedReplyTags()).toEqual([])
    expect(localStorage.getItem(AUTH_ACTIVE_USER_ID)).toBeNull()
  })
})
