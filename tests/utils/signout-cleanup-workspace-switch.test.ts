import { AUTH_ACTIVE_USER_ID } from '@/constants/storage-keys'
import {
  DB_NAME,
  IndexedDBStorage,
  indexedDBStorage,
} from '@/services/storage/indexed-db'
import { enterWorkspace } from '@/services/workspaces'
import { performUserSwitchCleanup } from '@/utils/signout-cleanup'
import { IDBKeyRange as FakeIDBKeyRange, IDBFactory } from 'fake-indexeddb'
import { expect, it, vi } from 'vitest'

// The page's own store is this file's alone: the store keeps the database it
// first opened for as long as the page is open.
vi.mock('@/components/chat/renderers', () => ({
  resetRendererRegistry: vi.fn(),
}))
vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}))

const chat = (id: string) => ({
  id,
  title: id,
  messages: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  isLocalOnly: true,
})

it('clears every workspace when another user signs in from an organization tab that opens the personal workspace meanwhile', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IDBKeyRange', FakeIDBKeyRange)
  localStorage.setItem(AUTH_ACTIVE_USER_ID, 'alice')
  await new IndexedDBStorage().saveChat(chat('alice-personal-local'))
  enterWorkspace({ org: 'org_acme', name: 'Acme', userId: 'alice' })
  await indexedDBStorage.saveChat(chat('alice-acme-local'))
  const reset = vi.spyOn(indexedDBStorage, 'resetForAccountChange')

  // The cleanup starts, and before its reset finishes the page opens the
  // new user's personal workspace.
  const cleanup = performUserSwitchCleanup('bob')
  expect(reset).toHaveBeenCalledOnce()
  enterWorkspace(null)
  await cleanup

  expect(await new IndexedDBStorage(DB_NAME).getAllChatIds()).toEqual([])
  expect((await indexedDB.databases()).map(({ name }) => name)).toEqual([
    DB_NAME,
  ])
})
