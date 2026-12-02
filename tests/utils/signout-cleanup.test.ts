import { resetRendererRegistry } from '@/components/chat/renderers'
import {
  AUTH_ACCOUNT_RESET_FAILED,
  AUTH_ACCOUNT_RESET_SIGNAL,
  AUTH_ACTIVE_USER_ID,
  CLOUD_PROFILE_CACHE_PREFIX,
  SETTINGS_CHAT_FONT,
  SETTINGS_CHAT_TEXT_SIZE,
  SETTINGS_HAS_SEEN_ONBOARDING,
  USER_ENCRYPTION_KEY,
} from '@/constants/storage-keys'
import { authTokenManager } from '@/services/auth'
import { encryptionService } from '@/services/encryption/encryption-service'
import { getView, harnessAPI, publish } from '@/services/harness/runtime'
import { SPEECH } from '@/services/speech/constants'
import { speechPlayer } from '@/services/speech/player'
import { deletedChatsTracker } from '@/services/storage/deleted-chats-tracker'
import {
  IndexedDBStorage,
  indexedDBStorage,
} from '@/services/storage/indexed-db'
import {
  deleteEncryptionKey,
  performSignoutCleanup,
  performUserSwitchCleanup,
  retryFailedStorageCleanup,
} from '@/utils/signout-cleanup'
import { IDBKeyRange as FakeIDBKeyRange, IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { client, signIn } from '../harness-fixture'
import { controlledSpeech, FakeAudioContext } from '../services/speech/fixtures'

const speechMocks = vi.hoisted(() => ({
  AudioContext: vi.fn(),
}))
vi.mock('@/utils/audio-context', () => ({
  getAudioContextClass: () => speechMocks.AudioContext,
}))

vi.mock('@/components/chat/renderers', () => ({
  resetRendererRegistry: vi.fn(),
}))

vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}))

const ACCOUNT_KEY = `key_${'ar'.repeat(32)}`

// Local chats are written through a separate connection, as another page
// load would; the cleanup clears them through the app's own store.
async function seedLocalChat(id: string): Promise<void> {
  await new IndexedDBStorage().saveChat({
    id,
    title: 'Private local chat',
    messages: [
      {
        role: 'user',
        content: 'Only on this device',
        timestamp: new Date('2026-01-01T00:00:00.000Z'),
      },
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    isLocalOnly: true,
  })
}

const storedChatIds = () => new IndexedDBStorage().getAllChatIds()

function holdStorageReset() {
  let finish!: () => void
  let fail!: (error: unknown) => void
  const held = new Promise<void>((resolve, reject) => {
    finish = resolve
    fail = reject
  })
  const reset = vi
    .spyOn(indexedDBStorage, 'resetForAccountChange')
    .mockReturnValue(held)
  return { reset, finish, fail }
}

beforeEach(() => {
  vi.mocked(resetRendererRegistry).mockReset()
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IDBKeyRange', FakeIDBKeyRange)
  deletedChatsTracker.clear()
  authTokenManager.reset()
  encryptionService.clearKey()
})

afterEach(() => {
  speechPlayer.stop()
  authTokenManager.reset()
  encryptionService.clearKey()
})

describe('performSignoutCleanup', () => {
  it.each([false, true])(
    'preserves confirmed sign-out during cleanup with preserveEncryptionKey: %s',
    async (preserveEncryptionKey) => {
      authTokenManager.initialize(null)

      await performSignoutCleanup({ preserveEncryptionKey })

      expect(authTokenManager.isSignedOut()).toBe(true)
      await expect(authTokenManager.getValidToken()).rejects.toMatchObject({
        reason: 'unavailable',
      })
    },
  )

  it('clears the key, harness, caches, and local chats of the signed-out account', async () => {
    const api = harnessAPI()
    publish({ profile: { nickname: 'Private' } })
    await encryptionService.setKey(ACCOUNT_KEY)
    await seedLocalChat('local-1')
    deletedChatsTracker.markAsDeleted('deleted-1')
    expect(await storedChatIds()).toEqual(['local-1'])

    await performSignoutCleanup()

    expect(api.lifetime.signal.aborted).toBe(true)
    expect(getView().profile).toEqual({})
    expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBeNull()
    expect(() => encryptionService.getKeyBytesOrThrow()).toThrow()
    expect(resetRendererRegistry).toHaveBeenCalledOnce()
    expect(deletedChatsTracker.isDeleted('deleted-1')).toBe(false)
    expect(await storedChatIds()).toEqual([])
  })

  it('tells other tabs to clear their local data', async () => {
    const setItem = vi.spyOn(localStorage, 'setItem')

    await performSignoutCleanup()

    expect(setItem).toHaveBeenCalledWith(
      AUTH_ACCOUNT_RESET_SIGNAL,
      expect.any(String),
    )
    expect(localStorage.getItem(AUTH_ACCOUNT_RESET_SIGNAL)).toBeNull()
  })

  it('keeps the encryption key when preserveEncryptionKey is set', async () => {
    await encryptionService.setKey(ACCOUNT_KEY)
    localStorage.setItem('private-chat-state', 'old-account-data')

    await performSignoutCleanup({ preserveEncryptionKey: true })

    expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBe(ACCOUNT_KEY)
    expect(encryptionService.getKey()).toBe(ACCOUNT_KEY)
    expect(encryptionService.getKeyBytesOrThrow()).toHaveLength(32)
    expect(localStorage.getItem('private-chat-state')).toBeNull()
  })

  it('keeps a preserved key tied to its account, so another account clears it', async () => {
    localStorage.setItem(AUTH_ACTIVE_USER_ID, 'alice')
    await encryptionService.setKey(ACCOUNT_KEY)

    await performSignoutCleanup({ preserveEncryptionKey: true })

    expect(localStorage.getItem(AUTH_ACTIVE_USER_ID)).toBe('alice')
    await performUserSwitchCleanup('bob')
    expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBeNull()
    expect(encryptionService.getKey()).toBeNull()
  })

  it('forgets the account once its kept key is deleted', async () => {
    localStorage.setItem(AUTH_ACTIVE_USER_ID, 'alice')
    await encryptionService.setKey(ACCOUNT_KEY)
    await performSignoutCleanup({ preserveEncryptionKey: true })

    deleteEncryptionKey()

    expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBeNull()
    expect(localStorage.getItem(AUTH_ACTIVE_USER_ID)).toBeNull()
  })

  it('preserves the browser onboarding flag while clearing user data', async () => {
    localStorage.setItem(SETTINGS_HAS_SEEN_ONBOARDING, 'true')
    localStorage.setItem('user-specific-data', 'value')

    await performSignoutCleanup()

    expect(localStorage.getItem(SETTINGS_HAS_SEEN_ONBOARDING)).toBe('true')
    expect(localStorage.getItem('user-specific-data')).toBeNull()
  })

  it('keeps the active-user marker until browser data is cleared', async () => {
    const storage = holdStorageReset()
    localStorage.setItem(AUTH_ACTIVE_USER_ID, 'user_123')

    const cleanup = performSignoutCleanup()
    try {
      await vi.waitFor(() => expect(storage.reset).toHaveBeenCalledOnce())
      expect(localStorage.getItem(AUTH_ACTIVE_USER_ID)).toBe('user_123')
    } finally {
      storage.finish()
      await cleanup
    }

    expect(localStorage.getItem(AUTH_ACTIVE_USER_ID)).toBeNull()
  })

  it('keeps the active-user marker when browser data cannot be cleared', async () => {
    const storage = holdStorageReset()
    const failure = new Error('Failed to reset IndexedDB for account change')
    localStorage.setItem(AUTH_ACTIVE_USER_ID, 'user_123')

    const cleanup = performSignoutCleanup()
    await vi.waitFor(() => expect(storage.reset).toHaveBeenCalledOnce())
    storage.fail(failure)
    await expect(cleanup).rejects.toBe(failure)

    expect(localStorage.getItem(AUTH_ACTIVE_USER_ID)).toBe('user_123')
  })
})

describe('speech during cleanup', () => {
  it.each([
    ['signout', () => performSignoutCleanup()],
    [
      'signout preserving the encryption key',
      () => performSignoutCleanup({ preserveEncryptionKey: true }),
    ],
    ['account switch', () => performUserSwitchCleanup('user_new')],
  ])(
    'stops immediately during %s, before asynchronous storage cleanup',
    async (_name, cleanup) => {
      const audio = new FakeAudioContext()
      const generation = controlledSpeech()
      speechMocks.AudioContext.mockImplementation(function () {
        return audio
      })
      speechPlayer.read(Symbol('private response'), generation.stream)
      await vi.waitFor(() => expect(generation.requests).toHaveLength(1))
      generation.requests[0].push(SPEECH.START_BUFFER_SECONDS)
      await vi.waitFor(() =>
        expect(speechPlayer.getSnapshot().status).toBe('playing'),
      )
      const { finish } = holdStorageReset()
      const result = cleanup()
      try {
        expect(speechPlayer.getSnapshot().status).toBe('idle')
        expect(generation.requests[0].signal.aborted).toBe(true)
        expect(audio.scheduled).toHaveLength(1)
        expect(audio.scheduled.every((source) => source.stopped)).toBe(true)
        expect(audio.close).toHaveBeenCalledOnce()
      } finally {
        finish()
        await result
      }
    },
  )
})

describe('cloud settings kept on this device', () => {
  const keptProfiles = () =>
    Array.from({ length: localStorage.length }, (_, index) =>
      localStorage.key(index),
    ).filter((key) => key?.startsWith(CLOUD_PROFILE_CACHE_PREFIX))

  it.each([
    ['signout', () => performSignoutCleanup()],
    [
      'signout preserving the encryption key',
      () => performSignoutCleanup({ preserveEncryptionKey: true }),
    ],
    ['account switch', () => performUserSwitchCleanup('bob')],
  ])('are forgotten on %s', async (_name, cleanup) => {
    const api = signIn({ cloud: true })
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/profile/get') return { nickname: 'Private' }
      throw new Error(`Unexpected ${path}`)
    })
    await api.refreshProfile()
    expect(keptProfiles()).toHaveLength(1)

    await cleanup()

    expect(keptProfiles()).toEqual([])
  })
})

describe('the text size chosen for this device', () => {
  it.each([
    ['signout', () => performSignoutCleanup()],
    [
      'signout preserving the encryption key',
      () => performSignoutCleanup({ preserveEncryptionKey: true }),
    ],
    ['account switch', () => performUserSwitchCleanup('bob')],
  ])('is kept on %s, unlike the account’s settings', async (_name, cleanup) => {
    localStorage.setItem(SETTINGS_CHAT_TEXT_SIZE, 'x-large')
    localStorage.setItem(SETTINGS_CHAT_FONT, 'serif')

    await cleanup()

    expect(localStorage.getItem(SETTINGS_CHAT_TEXT_SIZE)).toBe('x-large')
    expect(localStorage.getItem(SETTINGS_CHAT_FONT)).toBeNull()
  })
})

describe('performUserSwitchCleanup', () => {
  it('aborts the old harness and removes account data, local chats included', async () => {
    const api = harnessAPI()
    publish({ profile: { nickname: 'Private' } })
    localStorage.setItem(AUTH_ACTIVE_USER_ID, 'alice')
    localStorage.setItem(USER_ENCRYPTION_KEY, 'key_private')
    sessionStorage.setItem('harness-run:alice', 'routing')
    await seedLocalChat('alice-local')

    await performUserSwitchCleanup('bob')

    expect(api.lifetime.signal.aborted).toBe(true)
    expect(getView().profile).toEqual({})
    expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBeNull()
    expect(localStorage.getItem(AUTH_ACTIVE_USER_ID)).toBe('bob')
    expect(sessionStorage.length).toBe(0)
    expect(await storedChatIds()).toEqual([])
  })

  it('revokes the signed-in token getter', async () => {
    const getToken = vi.fn(async () => 'old-account-token')
    authTokenManager.initialize(getToken)

    await performUserSwitchCleanup('user_new')

    expect(authTokenManager.isSignedOut()).toBe(false)
    await expect(authTokenManager.getValidToken()).rejects.toMatchObject({
      reason: 'not-initialized',
    })
    expect(getToken).not.toHaveBeenCalled()
  })

  it('surfaces cleanup failures without replacing the marker', async () => {
    const storage = holdStorageReset()
    const failure = new Error('IndexedDB account reset was aborted')
    localStorage.setItem(AUTH_ACTIVE_USER_ID, 'user_old')

    const cleanup = performUserSwitchCleanup('user_new')
    await vi.waitFor(() => expect(storage.reset).toHaveBeenCalledOnce())
    storage.fail(failure)

    await expect(cleanup).rejects.toBe(failure)
    expect(localStorage.getItem(AUTH_ACTIVE_USER_ID)).toBe('user_old')
  })
})

describe('retryFailedStorageCleanup', () => {
  it('clears the local chats and the retry flag without signaling other tabs', async () => {
    await seedLocalChat('stale-local')
    sessionStorage.setItem(AUTH_ACCOUNT_RESET_FAILED, 'true')
    const setItem = vi.spyOn(localStorage, 'setItem')

    await retryFailedStorageCleanup()

    expect(await storedChatIds()).toEqual([])
    expect(sessionStorage.getItem(AUTH_ACCOUNT_RESET_FAILED)).toBeNull()
    expect(setItem).not.toHaveBeenCalledWith(
      AUTH_ACCOUNT_RESET_SIGNAL,
      expect.anything(),
    )
  })

  it('keeps the retry flag when the local chats cannot be cleared', async () => {
    const storage = holdStorageReset()
    const failure = new Error(
      'Timed out resetting IndexedDB for account change',
    )
    sessionStorage.setItem(AUTH_ACCOUNT_RESET_FAILED, 'true')

    const retry = retryFailedStorageCleanup()
    storage.fail(failure)

    await expect(retry).rejects.toBe(failure)
    expect(sessionStorage.getItem(AUTH_ACCOUNT_RESET_FAILED)).toBe('true')
  })
})
