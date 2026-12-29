import {
  AUTO_LOCK_STATE,
  AUTO_LOCK_VAULT,
  CLOUD_CHAT_LIST_CACHE_PREFIX,
  CLOUD_PROFILE_CACHE_PREFIX,
  SECRET_PASSKEY_PRF_OUTPUT,
  SETTINGS_THEME_MODE,
  USER_ENCRYPTION_KEY,
  USER_PREFS_LOCAL_PROFILE,
} from '@/constants/storage-keys'
import {
  AUTO_LOCK_METADATA_KEY,
  isValidFourDigitPin,
  parseChatAutoLockMetadata,
} from '@/services/auto-lock/config'
import {
  lockAccountStorage,
  readAutoLockState,
  resumeStorageAfterRemoteUnlock,
  startLazyIndexedDBSweep,
  stopLazyIndexedDBSweep,
  unlockAccountStorage,
} from '@/services/auto-lock/vault'
import { encryptionService } from '@/services/encryption/encryption-service'
import { DB_NAME, indexedDBStorage } from '@/services/storage/indexed-db'
import {
  createPinLockBundle,
  PIN_LOCK_MIN_KDF_ITERATIONS,
} from '@tinfoilsh/passkey-kit'
import {
  IDBKeyRange as FakeIDBKeyRange,
  IDBFactory,
  IDBObjectStore,
} from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const TEST_USER_ID = 'user_auto_lock_test'

function openRawDatabase(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function getAllFromStore(db: IDBDatabase, store: string): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([store], 'readonly')
    const req = tx.objectStore(store).getAll()
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

describe('auto-lock config and vault', () => {
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    vi.stubGlobal('IDBKeyRange', FakeIDBKeyRange)
    await stopLazyIndexedDBSweep()
    localStorage.clear()
    sessionStorage.clear()
    encryptionService.clearKey({ persist: false })
  })

  afterEach(async () => {
    await stopLazyIndexedDBSweep()
    indexedDBStorage.closeConnection()
  })

  it('parses valid metadata, strips null recovery, and rejects invalid timeout or bundle', async () => {
    const bundle = await createPinLockBundle('4289', {
      kdfIterations: PIN_LOCK_MIN_KDF_ITERATIONS,
    })
    const parsed = parseChatAutoLockMetadata({
      [AUTO_LOCK_METADATA_KEY]: {
        timeout_minutes: 3,
        pin_bundle: { ...bundle, recovery: null },
      },
    })
    expect(parsed).toEqual({
      timeout_minutes: 3,
      pin_bundle: bundle,
    })

    expect(
      parseChatAutoLockMetadata({
        [AUTO_LOCK_METADATA_KEY]: { timeout_minutes: 7, pin_bundle: bundle },
      }),
    ).toBeNull()

    expect(isValidFourDigitPin('0123')).toBe(true)
    expect(isValidFourDigitPin('123')).toBe(false)
    expect(isValidFourDigitPin('12ab')).toBe(false)
  })

  it('seals sensitive localStorage keys, deletes restorable caches, preserves non-sensitive keys, and restores on PIN unlock', async () => {
    const originalDek = await encryptionService.generateKey()
    await encryptionService.setKey(originalDek)
    const dekBytes = encryptionService.getCurrentKeyBytes()!
    const bundle = await createPinLockBundle('2580', {
      recoveryKey: dekBytes,
      kdfIterations: PIN_LOCK_MIN_KDF_ITERATIONS,
    })

    localStorage.setItem(SECRET_PASSKEY_PRF_OUTPUT, '{"credentialId":"abc"}')
    localStorage.setItem(USER_PREFS_LOCAL_PROFILE, '{"nickname":"Sacha"}')
    localStorage.setItem(
      `${CLOUD_CHAT_LIST_CACHE_PREFIX}:${TEST_USER_ID}:null`,
      '{"threads":[{"id":"c1","title":"Secret Title"}],"pinned":[]}',
    )
    localStorage.setItem(
      `${CLOUD_PROFILE_CACHE_PREFIX}:${TEST_USER_ID}`,
      '{"nickname":"Cloud"}',
    )
    localStorage.setItem(SETTINGS_THEME_MODE, 'dark')
    localStorage.setItem('__clerk_client_jwt', 'keep-clerk-session')

    await lockAccountStorage(TEST_USER_ID, bundle)

    // Sensitive keys and restorable caches are gone from plaintext localStorage.
    expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBeNull()
    expect(localStorage.getItem(SECRET_PASSKEY_PRF_OUTPUT)).toBeNull()
    expect(localStorage.getItem(USER_PREFS_LOCAL_PROFILE)).toBeNull()
    expect(
      localStorage.getItem(
        `${CLOUD_CHAT_LIST_CACHE_PREFIX}:${TEST_USER_ID}:null`,
      ),
    ).toBeNull()
    expect(
      localStorage.getItem(`${CLOUD_PROFILE_CACHE_PREFIX}:${TEST_USER_ID}`),
    ).toBeNull()
    expect(encryptionService.getCurrentKeyBytes()).toBeNull()

    // Theme and Clerk keys remain intact, and vault + lock state are persisted.
    expect(localStorage.getItem(SETTINGS_THEME_MODE)).toBe('dark')
    expect(localStorage.getItem('__clerk_client_jwt')).toBe(
      'keep-clerk-session',
    )
    expect(localStorage.getItem(AUTO_LOCK_VAULT)).not.toBeNull()
    expect(readAutoLockState(TEST_USER_ID)?.publicKeyHex).toBe(
      bundle.publicKeyHex,
    )

    // Wrong PIN fails and leaves vault locked.
    await expect(
      unlockAccountStorage(TEST_USER_ID, bundle, { kind: 'pin', pin: '0000' }),
    ).rejects.toThrow()
    expect(readAutoLockState(TEST_USER_ID)).not.toBeNull()
    expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBeNull()

    // Right PIN restores sensitive keys and clears lock state.
    await unlockAccountStorage(TEST_USER_ID, bundle, {
      kind: 'pin',
      pin: '2580',
    })
    expect(readAutoLockState(TEST_USER_ID)).toBeNull()
    expect(localStorage.getItem(AUTO_LOCK_VAULT)).toBeNull()
    expect(localStorage.getItem(AUTO_LOCK_STATE)).toBeNull()
    expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBe(originalDek)
    expect(localStorage.getItem(SECRET_PASSKEY_PRF_OUTPUT)).toBe(
      '{"credentialId":"abc"}',
    )
    expect(localStorage.getItem(USER_PREFS_LOCAL_PROFILE)).toBe(
      '{"nickname":"Sacha"}',
    )
  })

  it('discards a queued sweep write as another tab starts restoring the vault', async () => {
    const bundle = await createPinLockBundle('7391', {
      kdfIterations: PIN_LOCK_MIN_KDF_ITERATIONS,
    })
    await indexedDBStorage.putDictationSegment({
      id: 'segment',
      chatId: 'chat',
      dictationId: 'dictation',
      index: 0,
      startedAt: Date.now(),
      mimeType: 'audio/webm',
      audio: new Uint8Array([1]).buffer,
      text: 'local recording',
    })
    await lockAccountStorage(TEST_USER_ID, bundle)
    const getKey = IDBObjectStore.prototype.getKey
    const queued = vi
      .spyOn(IDBObjectStore.prototype, 'getKey')
      .mockImplementationOnce(function (this: IDBObjectStore, key) {
        const pending = getKey.call(this, key)
        const state = readAutoLockState(TEST_USER_ID)
        localStorage.setItem(
          AUTO_LOCK_STATE,
          JSON.stringify({ ...state, restoreId: 'other-tab' }),
        )
        return pending
      })
    await startLazyIndexedDBSweep(TEST_USER_ID, bundle.publicKeyHex)
    expect(queued).toHaveBeenCalledWith('segment')
    expect(await resumeStorageAfterRemoteUnlock(() => true)).toBe(false)
    localStorage.removeItem(AUTO_LOCK_VAULT)
    localStorage.removeItem(AUTO_LOCK_STATE)
    let current = true
    const stale = resumeStorageAfterRemoteUnlock(() => current)
    current = false
    expect(await stale).toBe(false)
    await expect(
      indexedDBStorage.putDictationSegment({
        id: 'stale',
        chatId: 'chat',
        dictationId: 'dictation',
        index: 1,
        startedAt: Date.now(),
        mimeType: 'audio/webm',
        audio: new Uint8Array([2]).buffer,
        text: 'stale write',
      }),
    ).rejects.toThrow(/blocked while auto-locked/)
    expect(await resumeStorageAfterRemoteUnlock(() => true)).toBe(true)
    const db = await openRawDatabase(DB_NAME)
    expect(await getAllFromStore(db, 'dictationSegments')).toMatchObject([
      { id: 'segment', text: 'local recording' },
    ])
    db.close()
  })

  it('reseals a partially restored vault on startup and recovers when another page opens during unlock', async () => {
    const pin = '7391'
    const bundle = await createPinLockBundle(pin, {
      kdfIterations: PIN_LOCK_MIN_KDF_ITERATIONS,
    })
    await indexedDBStorage.putDictationSegment({
      id: 'interrupted',
      chatId: 'chat',
      dictationId: 'dictation',
      index: 0,
      startedAt: Date.now(),
      mimeType: 'audio/webm',
      audio: new Uint8Array([1]).buffer,
      text: 'partial restore',
    })
    const locked = await lockAccountStorage(TEST_USER_ID, bundle)
    localStorage.setItem(
      AUTO_LOCK_STATE,
      JSON.stringify({ ...locked, restoreId: 'closed-tab' }),
    )
    await startLazyIndexedDBSweep(TEST_USER_ID, bundle.publicKeyHex)
    const db = await openRawDatabase(DB_NAME)
    const [sealed] = await getAllFromStore(db, 'dictationSegments')
    db.close()
    expect(sealed).toMatchObject({ id: 'interrupted', __autoLockSealed: true })
    expect(sealed).not.toHaveProperty('text')
    expect(readAutoLockState(TEST_USER_ID)?.restoreId).toBeUndefined()

    const write = localStorage.setItem.bind(localStorage)
    let restarted = false
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      write(key, value)
      if (
        key === AUTO_LOCK_STATE &&
        !restarted &&
        readAutoLockState(TEST_USER_ID)?.restoreId
      ) {
        restarted = true
        write(key, JSON.stringify(locked))
      }
    })
    await unlockAccountStorage(TEST_USER_ID, bundle, { kind: 'pin', pin })
    expect(restarted).toBe(true)
    expect(readAutoLockState(TEST_USER_ID)).toBeNull()
    expect(await indexedDBStorage.getDictationSegments()).toMatchObject([
      { id: 'interrupted', text: 'partial restore' },
    ])
  })

  it('lazily deletes cloud-cached chats, encrypts local-only chats & dictation audio, and restores via recovery DEK', async () => {
    const generatedKey = await encryptionService.generateKey()
    await encryptionService.setKey(generatedKey)
    const dekBytes = encryptionService.getCurrentKeyBytes()!
    const bundle = await createPinLockBundle('7391', {
      recoveryKey: dekBytes,
      kdfIterations: PIN_LOCK_MIN_KDF_ITERATIONS,
    })

    await indexedDBStorage.saveChat(
      {
        id: 'local-chat-1',
        title: 'Private Local Note',
        messages: [
          {
            id: 'm1',
            role: 'user',
            content: 'Only on this device',
            timestamp: new Date('2026-12-28T12:00:00Z'),
            attachments: [
              {
                id: 'att-1',
                fileName: 'photo.png',
                type: 'image',
                mimeType: 'image/png',
                base64: 'c2VjcmV0',
              },
            ],
          },
        ],
        createdAt: '2026-12-28T12:00:00Z',
        updatedAt: '2026-12-28T12:00:00Z',
        isLocalOnly: true,
      },
      new Map([['att-1', { base64: 'c2VjcmV0', mimeType: 'image/png' }]]),
    )

    // Seed a replaceable synced cloud-cache row directly alongside the local-only chat.
    const rawDbBefore = await openRawDatabase(DB_NAME)
    await new Promise<void>((resolve, reject) => {
      const tx = rawDbBefore.transaction(
        [
          'chats',
          'chatSummaries',
          'attachmentPayloads',
          'attachmentOriginals',
          'dictationSegments',
        ],
        'readwrite',
      )
      const cloudRow = {
        id: 'cloud-cache-1',
        title: 'Cached Cloud Title',
        messages: [],
        createdAt: '2026-12-28T12:00:00Z',
        updatedAt: '2026-12-28T12:00:00Z',
        isLocalOnly: false,
        syncUserId: TEST_USER_ID,
      }
      tx.objectStore('chats').put(cloudRow)
      tx.objectStore('chatSummaries').put({ ...cloudRow, isMetadataOnly: true })
      tx.objectStore('attachmentPayloads').put({
        id: 'cached-payload',
        chatId: cloudRow.id,
      })
      tx.objectStore('attachmentOriginals').put({
        attachmentId: 'cached-original',
        chatId: cloudRow.id,
      })
      tx.objectStore('dictationSegments').put({
        id: 'cached-segment',
        chatId: cloudRow.id,
      })
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    rawDbBefore.close()

    const audioBytes = new Uint8Array([1, 2, 3, 4, 5, 6])
    await indexedDBStorage.putDictationSegment({
      id: 'seg-1',
      chatId: 'local-chat-1',
      dictationId: 'dict-1',
      index: 0,
      startedAt: 1700000000000,
      mimeType: 'audio/webm',
      audio: audioBytes.buffer,
      text: 'secret spoken words',
    })

    await lockAccountStorage(TEST_USER_ID, bundle)
    const remove = IDBObjectStore.prototype.delete
    let interrupted = false
    const fault = vi
      .spyOn(IDBObjectStore.prototype, 'delete')
      .mockImplementation(function (this: IDBObjectStore, key) {
        const request = remove.call(this, key)
        if (this.name === 'chatSummaries' && key === 'cloud-cache-1') {
          interrupted = true
          this.transaction.abort()
        }
        return request
      })
    await startLazyIndexedDBSweep(TEST_USER_ID, bundle.publicKeyHex)
    fault.mockRestore()
    expect(interrupted).toBe(true)
    const rolledBack = await openRawDatabase(DB_NAME)
    expect(await getAllFromStore(rolledBack, 'chats')).toContainEqual(
      expect.objectContaining({ id: 'cloud-cache-1' }),
    )
    expect(await getAllFromStore(rolledBack, 'chatSummaries')).toContainEqual(
      expect.objectContaining({ id: 'cloud-cache-1' }),
    )
    rolledBack.close()
    await startLazyIndexedDBSweep(TEST_USER_ID, bundle.publicKeyHex)

    // Verify cloud cache was deleted and local-only chat + dictation were sealed in IndexedDB.
    const rawDbLocked = await openRawDatabase(DB_NAME)
    const lockedChats = (await getAllFromStore(rawDbLocked, 'chats')) as Array<
      Record<string, unknown>
    >
    const lockedSummaries = (await getAllFromStore(
      rawDbLocked,
      'chatSummaries',
    )) as Array<Record<string, unknown>>
    const lockedSegments = (await getAllFromStore(
      rawDbLocked,
      'dictationSegments',
    )) as Array<Record<string, unknown>>
    const lockedOriginals = (await getAllFromStore(
      rawDbLocked,
      'attachmentOriginals',
    )) as Array<Record<string, unknown>>
    const payloads = await getAllFromStore(rawDbLocked, 'attachmentPayloads')
    expect(payloads).not.toContainEqual(
      expect.objectContaining({ id: 'cached-payload' }),
    )
    rawDbLocked.close()

    expect(lockedChats.map((row) => row.id)).toEqual(['local-chat-1'])
    expect(lockedChats[0].__autoLockSealed).toBe(true)
    expect(lockedChats[0].title).toBeUndefined()
    expect(lockedChats[0].messages).toBeUndefined()
    expect(lockedSummaries.map((row) => row.id)).toEqual(['local-chat-1'])
    expect(lockedSummaries[0].__autoLockSealed).toBe(true)
    expect(lockedSummaries[0].title).toBeUndefined()
    expect(lockedSegments[0].__autoLockSealed).toBe(true)
    expect(lockedSegments[0].text).toBeUndefined()
    expect(lockedOriginals).toHaveLength(1)
    expect(lockedOriginals[0].__autoLockSealed).toBe(true)
    expect(lockedOriginals[0].base64).toBeUndefined()

    // Unlock using recovery DEK (Forgot PIN flow — without entering the PIN).
    await unlockAccountStorage(TEST_USER_ID, bundle, {
      kind: 'recoveryKey',
      recoveryKey: dekBytes,
    })

    const restoredChat = await indexedDBStorage.getChat('local-chat-1')
    expect(restoredChat?.title).toBe('Private Local Note')
    expect(restoredChat?.messages[0].content).toBe('Only on this device')
    const restoredSummaries = await indexedDBStorage.getChatSummaries()
    expect(restoredSummaries.map((s) => s.title)).toEqual([
      'Private Local Note',
    ])
    const restoredOriginals = await indexedDBStorage.getAttachmentOriginals(
      'local-chat-1',
      ['att-1'],
    )
    expect(restoredOriginals.get('att-1')).toEqual({
      base64: 'c2VjcmV0',
      mimeType: 'image/png',
    })

    const restoredSegments = await indexedDBStorage.getDictationSegments()
    expect(restoredSegments).toHaveLength(1)
    expect(restoredSegments[0].text).toBe('secret spoken words')
    expect(new Uint8Array(restoredSegments[0].audio!)).toEqual(audioBytes)
  })
})
