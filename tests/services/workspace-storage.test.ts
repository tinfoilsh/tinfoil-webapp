import {
  AUTH_ACTIVE_USER_ID,
  SETTINGS_CLOUD_SYNC_ENABLED,
  USER_ENCRYPTION_KEY,
  USER_PREFS_LOCAL_PROFILE,
  USER_PREFS_NICKNAME,
} from '@/constants/storage-keys'
import { EncryptionService } from '@/services/encryption/encryption-service'
import {
  readChatListCache,
  writeChatListCache,
} from '@/services/harness/chat-list-cache'
import { DEFAULT_CHAT_ORDER } from '@/services/harness/chat-order'
import {
  loadLocalProfile,
  saveLocalProfile,
} from '@/services/harness/local-profile'
import { promptCacheSecret } from '@/services/harness/prompt-cache-secret'
import { DB_NAME, IndexedDBStorage } from '@/services/storage/indexed-db'
import { enterWorkspace } from '@/services/workspaces'
import {
  isCloudSyncEnabled,
  setCloudSyncEnabled,
} from '@/utils/cloud-sync-settings'
import { IDBKeyRange as FakeIDBKeyRange, IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it } from 'vitest'

const ACME = { org: 'org_acme', name: 'Acme', userId: 'user_alice' }
const PERSONAL_KEY = `key_${'a1'.repeat(32)}`
const ACME_KEY = `key_${'b2'.repeat(32)}`

function chat(id: string) {
  const now = new Date().toISOString()
  return { id, title: id, messages: [], createdAt: now, updatedAt: now }
}

describe('a workspace keeps its data apart from the others on the device', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: new IDBFactory(),
    })
    Object.defineProperty(globalThis, 'IDBKeyRange', {
      configurable: true,
      value: FakeIDBKeyRange,
    })
    localStorage.setItem(AUTH_ACTIVE_USER_ID, 'user_alice')
  })

  it('keeps the personal workspace under the names it always had', async () => {
    await new EncryptionService().setKey(PERSONAL_KEY)
    setCloudSyncEnabled(true)
    saveLocalProfile({ nickname: 'Al' })

    expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBe(PERSONAL_KEY)
    expect(localStorage.getItem(SETTINGS_CLOUD_SYNC_ENABLED)).toBe('true')
    expect(JSON.parse(localStorage.getItem(USER_PREFS_LOCAL_PROFILE)!)).toEqual(
      { nickname: 'Al' },
    )
    const personal = new IndexedDBStorage()
    await personal.saveChat(chat('personal-chat'))
    expect(await indexedDB.databases()).toEqual([
      { name: DB_NAME, version: expect.any(Number) },
    ])
  })

  it('does not show one workspace the key, settings or caches of another', async () => {
    await new EncryptionService().setKey(PERSONAL_KEY)
    setCloudSyncEnabled(true)
    saveLocalProfile({ nickname: 'Al' })
    writeChatListCache('user_alice', null, DEFAULT_CHAT_ORDER, {
      threads: [],
      pinned: [],
    })
    const personalSecret = promptCacheSecret('user_alice')

    enterWorkspace(ACME)
    const acmeKeys = new EncryptionService()
    expect(await acmeKeys.initialize()).toBeNull()
    expect(acmeKeys.getKey()).toBeNull()
    expect(isCloudSyncEnabled()).toBe(false)
    expect(loadLocalProfile()).toEqual({})
    expect(
      readChatListCache('user_alice', null, DEFAULT_CHAT_ORDER),
    ).toBeUndefined()
    const acmeSecret = promptCacheSecret('user_alice')
    expect(acmeSecret).toMatch(/^[0-9a-f]{64}$/)
    expect(acmeSecret).not.toBe(personalSecret)

    await acmeKeys.setKey(ACME_KEY)
    saveLocalProfile({ nickname: 'Acme Al' })

    enterWorkspace(null)
    const personalKeys = new EncryptionService()
    expect(await personalKeys.initialize()).toBe(PERSONAL_KEY)
    expect(loadLocalProfile()).toEqual({ nickname: 'Al' })
    expect(readChatListCache('user_alice', null, DEFAULT_CHAT_ORDER)).toEqual({
      threads: [],
      pinned: [],
    })
    expect(promptCacheSecret('user_alice')).toBe(personalSecret)

    enterWorkspace(ACME)
    expect(await new EncryptionService().initialize()).toBe(ACME_KEY)
    expect(loadLocalProfile()).toEqual({ nickname: 'Acme Al' })
  })

  it('starts an organization workspace without the settings an older client kept', () => {
    localStorage.setItem(USER_PREFS_NICKNAME, 'Personal nickname')

    enterWorkspace(ACME)
    expect(loadLocalProfile()).toEqual({})

    enterWorkspace(null)
    expect(loadLocalProfile()).toEqual({ nickname: 'Personal nickname' })
  })

  it('keeps the chats of each workspace in a database of its own', async () => {
    const personal = new IndexedDBStorage()
    await personal.saveChat(chat('personal-chat'))

    enterWorkspace(ACME)
    const acme = new IndexedDBStorage()
    expect(await acme.getAllChatIds()).toEqual([])
    await acme.saveChat(chat('acme-chat'))

    expect(await acme.getAllChatIds()).toEqual(['acme-chat'])
    expect(await personal.getAllChatIds()).toEqual(['personal-chat'])
  })

  it("keeps a store on the database it first opened once the page's workspace changes", async () => {
    await new IndexedDBStorage().saveChat(chat('personal-chat'))
    enterWorkspace(ACME)
    const acme = new IndexedDBStorage()
    await acme.saveChat(chat('acme-chat'))

    enterWorkspace(null)
    await acme.resetForAccountChange(false)

    expect(await new IndexedDBStorage(DB_NAME).getAllChatIds()).toEqual([
      'personal-chat',
    ])
  })

  it("names an organization's database for its user, so another user's is never opened", async () => {
    enterWorkspace(ACME)
    await new IndexedDBStorage().saveChat(chat('alice-acme-chat'))

    enterWorkspace({ ...ACME, userId: 'user_bob' })
    expect(await new IndexedDBStorage().getAllChatIds()).toEqual([])
  })
})
