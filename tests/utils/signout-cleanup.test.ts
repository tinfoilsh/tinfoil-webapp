import { resetRendererRegistry } from '@/components/chat/renderers'
import {
  AUTH_ACCOUNT_RESET_FAILED,
  AUTH_ACCOUNT_RESET_SIGNAL,
  AUTH_ACTIVE_USER_ID,
  CLOUD_PROFILE_CACHE_PREFIX,
  SECRET_PASSKEY_BACKED_UP,
  SETTINGS_CHAT_FONT,
  SETTINGS_CHAT_LIST_ORDER,
  SETTINGS_CHAT_TEXT_SIZE,
  SETTINGS_CLOUD_SYNC_ENABLED,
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
  DB_NAME,
  IndexedDBStorage,
  indexedDBStorage,
} from '@/services/storage/indexed-db'
import {
  enterWorkspace,
  workspaceDatabaseName,
  workspacesOnDevice,
  workspaceStorageKey,
} from '@/services/workspaces'
import {
  deleteEncryptionKey,
  encryptionKeysBackedUp,
  getEncryptionKeys,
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
  it.each(ACCOUNT_CLEANUPS)(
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

  it.each(ACCOUNT_CLEANUPS)('are forgotten on %s', async (_name, cleanup) => {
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

describe('the text size and chat list order chosen for this device', () => {
  it.each(ACCOUNT_CLEANUPS)(
    'are kept on %s, unlike the account’s settings',
    async (_name, cleanup) => {
      localStorage.setItem(SETTINGS_CHAT_TEXT_SIZE, 'x-large')
      localStorage.setItem(SETTINGS_CHAT_LIST_ORDER, 'created')
      localStorage.setItem(SETTINGS_CHAT_FONT, 'serif')

      await cleanup()

      expect(localStorage.getItem(SETTINGS_CHAT_TEXT_SIZE)).toBe('x-large')
      expect(localStorage.getItem(SETTINGS_CHAT_LIST_ORDER)).toBe('created')
      expect(localStorage.getItem(SETTINGS_CHAT_FONT)).toBeNull()
    },
  )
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

describe('the organization workspaces on this device', () => {
  const ACME = { org: 'org_acme', name: 'Acme', userId: 'alice' }
  const ACME_KEY = `key_${'ac'.repeat(32)}`
  const ACME_DATABASE = workspaceDatabaseName(DB_NAME, ACME)
  const chatIdsIn = (name: string) => new IndexedDBStorage(name).getAllChatIds()
  const databases = async () =>
    (await indexedDB.databases()).map(({ name }) => name).sort()

  // The personal workspace and Acme's each hold a key and a local chat.
  async function seedWorkspaces() {
    localStorage.setItem(AUTH_ACTIVE_USER_ID, 'alice')
    localStorage.setItem(USER_ENCRYPTION_KEY, ACCOUNT_KEY)
    await seedLocalChat('personal-local')
    enterWorkspace(ACME)
    localStorage.setItem(workspaceStorageKey(USER_ENCRYPTION_KEY), ACME_KEY)
    localStorage.setItem(
      workspaceStorageKey(SETTINGS_CLOUD_SYNC_ENABLED),
      'true',
    )
    await new IndexedDBStorage().saveChat({
      id: 'acme-local',
      title: 'Acme local chat',
      messages: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      isLocalOnly: true,
    })
    expect(await chatIdsIn(DB_NAME)).toEqual(['personal-local'])
    expect(await chatIdsIn(ACME_DATABASE)).toEqual(['acme-local'])
  }

  it.each([
    ['the personal workspace', null],
    ['an organization workspace', ACME],
  ])(
    'are all cleared when the user signs out from %s',
    async (_name, workspace) => {
      await seedWorkspaces()
      enterWorkspace(workspace)

      await performSignoutCleanup()

      expect(await databases()).toEqual([DB_NAME])
      expect(await chatIdsIn(DB_NAME)).toEqual([])
      expect(localStorage.length).toBe(0)
    },
  )

  it('are all cleared when another user signs in', async () => {
    await seedWorkspaces()

    await performUserSwitchCleanup('bob')

    expect(await databases()).toEqual([DB_NAME])
    expect(await chatIdsIn(DB_NAME)).toEqual([])
    expect(getEncryptionKeys()).toEqual([])
    expect(localStorage.getItem(AUTH_ACTIVE_USER_ID)).toBe('bob')
  })

  it('include a database the browser lists that the device no longer records', async () => {
    const stray = workspaceDatabaseName(DB_NAME, {
      org: 'org_old',
      name: 'Old',
      userId: 'alice',
    })
    await new IndexedDBStorage(stray).saveChat({
      id: 'old-local',
      title: 'Old local chat',
      messages: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      isLocalOnly: true,
    })
    expect(await databases()).toEqual([stray])

    await performSignoutCleanup()

    expect(await databases()).toEqual([DB_NAME])
  })

  it('stay recorded until their databases are cleared', async () => {
    await seedWorkspaces()
    const storage = holdStorageReset()
    const failure = new Error('IndexedDB account reset was aborted')

    const cleanup = performSignoutCleanup()
    await vi.waitFor(() => expect(storage.reset).toHaveBeenCalledOnce())
    storage.fail(failure)
    await expect(cleanup).rejects.toBe(failure)

    expect(workspacesOnDevice()).toEqual([ACME])
    expect(await databases()).toContain(ACME_DATABASE)
  })

  it('keep every key for the user to save while one has no passkey backup, then forget them', async () => {
    await seedWorkspaces()
    enterWorkspace(null)
    localStorage.setItem(SECRET_PASSKEY_BACKED_UP, 'true')
    expect(encryptionKeysBackedUp()).toBe(false)

    await performSignoutCleanup({ preserveEncryptionKey: true })

    expect(getEncryptionKeys()).toEqual([
      { workspace: null, key: ACCOUNT_KEY },
      { workspace: { org: ACME.org, name: ACME.name }, key: ACME_KEY },
    ])
    expect(
      localStorage.getItem(
        workspaceStorageKey(SETTINGS_CLOUD_SYNC_ENABLED, ACME.org),
      ),
    ).toBeNull()
    expect(await databases()).toEqual([DB_NAME])

    deleteEncryptionKey()

    expect(getEncryptionKeys()).toEqual([])
    expect(localStorage.length).toBe(0)
  })

  it('keep the key of a workspace the device stores without a record of it', async () => {
    const LOST_KEY = `key_${'10'.repeat(32)}`
    localStorage.setItem(AUTH_ACTIVE_USER_ID, 'alice')
    localStorage.setItem(
      workspaceStorageKey(USER_ENCRYPTION_KEY, 'org_lost'),
      LOST_KEY,
    )
    expect(encryptionKeysBackedUp()).toBe(false)

    await performSignoutCleanup({ preserveEncryptionKey: true })

    expect(getEncryptionKeys()).toEqual([
      { workspace: { org: 'org_lost', name: 'org_lost' }, key: LOST_KEY },
    ])
  })

  it('count as backed up only when each key is', async () => {
    await seedWorkspaces()
    localStorage.setItem(SECRET_PASSKEY_BACKED_UP, 'true')
    expect(encryptionKeysBackedUp()).toBe(false)

    localStorage.setItem(
      workspaceStorageKey(SECRET_PASSKEY_BACKED_UP, ACME.org),
      'true',
    )
    expect(encryptionKeysBackedUp()).toBe(true)
  })
})
