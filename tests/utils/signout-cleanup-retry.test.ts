import {
  AUTH_ACCOUNT_RESET_FAILED,
  AUTH_ACCOUNT_RESET_SIGNAL,
} from '@/constants/storage-keys'
import { retryFailedStorageCleanup } from '@/utils/signout-cleanup'
import { IDBKeyRange as FakeIDBKeyRange, IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  holdStorageReset,
  seedLocalChat,
  storedChatIds,
} from './signout-cleanup-fixture'

// The retry clears the page's own store, which keeps the database it first
// opened for as long as the page is open: this file's page opens only the
// personal workspace.
vi.mock('@/components/chat/renderers', () => ({
  resetRendererRegistry: vi.fn(),
}))
vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}))

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IDBKeyRange', FakeIDBKeyRange)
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
