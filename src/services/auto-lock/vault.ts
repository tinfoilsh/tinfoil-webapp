import {
  AUTO_LOCK_LAST_ACTIVITY,
  AUTO_LOCK_STATE,
  AUTO_LOCK_VAULT,
  CLOUD_CHAT_LIST_CACHE_PREFIX,
  CLOUD_PROFILE_CACHE_PREFIX,
  LEGACY_ENCRYPTION_KEY,
  PROMPT_CACHE_SECRET_PREFIX,
  RETIRED_ENCRYPTION_KEYS,
  SECRET_PASSKEY_PRF_OUTPUT,
  SYNC_DELETED_CHATS,
  SYNC_SESSION_CHATS,
  USER_ENCRYPTION_KEY,
  USER_ENCRYPTION_KEY_HISTORY,
  USER_PREFS_ADDITIONAL_CONTEXT,
  USER_PREFS_CUSTOM_PROMPT_PRESETS,
  USER_PREFS_CUSTOM_SYSTEM_PROMPT,
  USER_PREFS_DEFAULT_PROMPT_PRESET_ID,
  USER_PREFS_FAVORITE_PROMPT_PRESETS,
  USER_PREFS_LOCAL_PROFILE,
  USER_PREFS_LOCAL_PROFILE_CHANGES,
  USER_PREFS_NICKNAME,
  USER_PREFS_PENDING_PROFILE_MERGE,
  USER_PREFS_PROFESSION,
  USER_PREFS_TRAITS,
} from '@/constants/storage-keys'
import { encryptionService } from '@/services/encryption/encryption-service'
import {
  DB_NAME,
  indexedDBStorage,
  replaceableCloudCache,
  type StoredChat,
} from '@/services/storage/indexed-db'
import {
  workspaceDatabaseName,
  workspacesOnDevice,
} from '@/services/workspaces'
import { base64ToUint8Array, uint8ArrayToBase64 } from '@/utils/binary-codec'
import { logError, logWarning } from '@/utils/error-handling'
import {
  openPinLockPayload,
  sealForPinLock,
  unwrapPinLockPrivateKey,
  unwrapPinLockPrivateKeyWithRecoveryKey,
  validatePinLockBundle,
  validateSealedPinLockPayload,
  verifyPinLock,
  type PinLockBundle,
  type SealedPinLockPayload,
} from '@tinfoilsh/passkey-kit'

const VAULT_VERSION = 1
const RESTORE_ID_BYTES = 16
const CHATS_STORE = 'chats'
const CHAT_SUMMARIES_STORE = 'chatSummaries'
const ATTACHMENT_PAYLOADS_STORE = 'attachmentPayloads'
const ATTACHMENT_ORIGINALS_STORE = 'attachmentOriginals'
const DICTATION_SEGMENTS_STORE = 'dictationSegments'
const LOCAL_STORES = [
  CHATS_STORE,
  CHAT_SUMMARIES_STORE,
  ATTACHMENT_PAYLOADS_STORE,
  ATTACHMENT_ORIGINALS_STORE,
  DICTATION_SEGMENTS_STORE,
] as const

const SENSITIVE_STORAGE_BASES = [
  USER_ENCRYPTION_KEY,
  USER_ENCRYPTION_KEY_HISTORY,
  RETIRED_ENCRYPTION_KEYS,
  LEGACY_ENCRYPTION_KEY,
  SECRET_PASSKEY_PRF_OUTPUT,
  PROMPT_CACHE_SECRET_PREFIX,
  USER_PREFS_LOCAL_PROFILE,
  USER_PREFS_PENDING_PROFILE_MERGE,
  USER_PREFS_LOCAL_PROFILE_CHANGES,
  USER_PREFS_NICKNAME,
  USER_PREFS_PROFESSION,
  USER_PREFS_TRAITS,
  USER_PREFS_ADDITIONAL_CONTEXT,
  USER_PREFS_CUSTOM_SYSTEM_PROMPT,
  USER_PREFS_CUSTOM_PROMPT_PRESETS,
  USER_PREFS_FAVORITE_PROMPT_PRESETS,
  USER_PREFS_DEFAULT_PROMPT_PRESET_ID,
] as const

const RESTORABLE_CACHE_BASES = [
  CLOUD_CHAT_LIST_CACHE_PREFIX,
  CLOUD_PROFILE_CACHE_PREFIX,
] as const

const SESSION_CACHE_KEYS = [SYNC_SESSION_CHATS, SYNC_DELETED_CHATS] as const

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

export interface AutoLockStateRecord {
  version: 1
  userId: string
  publicKeyHex: string
  lockedAt: number
  restoreId?: string
  // Retained snapshot of the public PIN bundle that sealed this device's local
  // vault so rotating or disabling auto-lock on another device never strands
  // local keys or lazily encrypted chats.
  bundle?: PinLockBundle
}

interface StoredAutoLockVault {
  version: 1
  userId: string
  publicKeyHex: string
  sealed: SealedPinLockPayload
}

interface SealedIndexedDBRecord {
  id?: string
  chatId?: string
  attachmentId?: string
  __autoLockSealed: true
  sealed: SealedPinLockPayload
}

interface SerializedDictationWrapper {
  __autoLockDictation: true
  record: Record<string, unknown>
  audioBase64?: string
}

export type UnlockCredentials =
  | { kind: 'pin'; pin: string }
  | { kind: 'recoveryKey'; recoveryKey: Uint8Array }

let activeSweepController: AbortController | null = null
let activeSweepPromise: Promise<void> | null = null

function matchesStorageBase(key: string, bases: readonly string[]): boolean {
  return bases.some((base) => key === base || key.startsWith(`${base}:`))
}

function isSealedRecord(value: unknown): value is SealedIndexedDBRecord {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return (
    record.__autoLockSealed === true &&
    typeof record.sealed === 'object' &&
    record.sealed !== null
  )
}

function recordKeyForStore(
  storeName: (typeof LOCAL_STORES)[number],
  record: Record<string, unknown>,
): IDBValidKey | null {
  if (storeName === ATTACHMENT_ORIGINALS_STORE) {
    if (
      typeof record.chatId === 'string' &&
      typeof record.attachmentId === 'string'
    ) {
      return [record.chatId, record.attachmentId]
    }
    return null
  }
  return typeof record.id === 'string' ? record.id : null
}

function sealedEnvelopeForStore(
  storeName: (typeof LOCAL_STORES)[number],
  record: Record<string, unknown>,
  sealed: SealedPinLockPayload,
): SealedIndexedDBRecord {
  if (storeName === ATTACHMENT_ORIGINALS_STORE) {
    return {
      chatId: record.chatId as string,
      attachmentId: record.attachmentId as string,
      __autoLockSealed: true,
      sealed,
    }
  }
  return {
    id: record.id as string,
    ...(typeof record.chatId === 'string' ? { chatId: record.chatId } : {}),
    __autoLockSealed: true,
    sealed,
  }
}

export function readAutoLockState(
  userId: string | null,
): AutoLockStateRecord | null {
  if (!userId || typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(AUTO_LOCK_STATE)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AutoLockStateRecord>
    if (
      parsed.version !== VAULT_VERSION ||
      parsed.userId !== userId ||
      typeof parsed.publicKeyHex !== 'string' ||
      typeof parsed.lockedAt !== 'number'
    ) {
      return null
    }
    if (parsed.bundle !== undefined) {
      try {
        validatePinLockBundle(parsed.bundle)
      } catch {
        delete parsed.bundle
      }
    }
    return parsed as AutoLockStateRecord
  } catch {
    return null
  }
}

function readAutoLockVault(userId: string): StoredAutoLockVault | null {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(AUTO_LOCK_VAULT)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredAutoLockVault>
    if (
      parsed.version !== VAULT_VERSION ||
      parsed.userId !== userId ||
      typeof parsed.publicKeyHex !== 'string' ||
      !parsed.sealed
    ) {
      return null
    }
    validateSealedPinLockPayload(parsed.sealed)
    return parsed as StoredAutoLockVault
  } catch {
    return null
  }
}

function collectSensitiveStorageEntries(): Record<string, string> {
  const entries: Record<string, string> = {}
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (!key || !matchesStorageBase(key, SENSITIVE_STORAGE_BASES)) continue
    const value = localStorage.getItem(key)
    if (value !== null) entries[key] = value
  }
  return entries
}

function clearRestorableCaches(): void {
  const toDelete: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (key && matchesStorageBase(key, RESTORABLE_CACHE_BASES)) {
      toDelete.push(key)
    }
  }
  for (const key of toDelete) {
    localStorage.removeItem(key)
  }
  if (typeof sessionStorage !== 'undefined') {
    for (const key of SESSION_CACHE_KEYS) {
      try {
        sessionStorage.removeItem(key)
      } catch {
        // ignore storage errors
      }
    }
  }
}

/**
 * Fast-path lock: seals all sensitive localStorage entries to `bundle.publicKeyHex`,
 * removes plaintext keys and restorable caches, fences IndexedDB writes, and
 * clears in-memory encryption keys without blocking on IndexedDB encryption.
 */
export async function lockAccountStorage(
  userId: string,
  bundle: PinLockBundle,
  canLock?: () => boolean,
): Promise<AutoLockStateRecord | null> {
  await stopLazyIndexedDBSweep()
  if (canLock && !canLock()) return null

  const existing = readAutoLockState(userId)
  if (existing && readAutoLockVault(userId)) {
    indexedDBStorage.setWritesLocked(true)
    clearRestorableCaches()
    encryptionService.clearKey({ persist: false })
    return existing
  }

  const sensitiveEntries = collectSensitiveStorageEntries()
  const sealed = await sealForPinLock(
    bundle.publicKeyHex,
    textEncoder.encode(JSON.stringify(sensitiveEntries)),
  )
  if (canLock && !canLock()) return null

  const state: AutoLockStateRecord = {
    version: VAULT_VERSION,
    userId,
    publicKeyHex: bundle.publicKeyHex,
    lockedAt: Date.now(),
    bundle,
  }
  const vault: StoredAutoLockVault = {
    version: VAULT_VERSION,
    userId,
    publicKeyHex: bundle.publicKeyHex,
    sealed,
  }

  // Persist the sealed vault and lock state before deleting plaintext keys so
  // a quota failure never loses sensitive key material.
  localStorage.setItem(AUTO_LOCK_VAULT, JSON.stringify(vault))
  localStorage.setItem(AUTO_LOCK_STATE, JSON.stringify(state))
  indexedDBStorage.setWritesLocked(true)

  for (const key of Object.keys(sensitiveEntries)) {
    localStorage.removeItem(key)
  }
  clearRestorableCaches()
  encryptionService.clearKey({ persist: false })
  return state
}

function accountDatabaseNames(userId: string): string[] {
  const names = new Set<string>([DB_NAME])
  for (const workspace of workspacesOnDevice()) {
    if (workspace.userId === userId) {
      names.add(workspaceDatabaseName(DB_NAME, workspace))
    }
  }
  return Array.from(names)
}

async function openExistingDatabase(name: string): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return null
  if (typeof indexedDB.databases === 'function') {
    try {
      const existing = await indexedDB.databases()
      if (!existing.some((info) => info.name === name)) return null
    } catch {
      // Fall through to opening without upgrading.
    }
  }
  return new Promise((resolve) => {
    const request = indexedDB.open(name)
    let createdEmpty = false
    request.onupgradeneeded = () => {
      createdEmpty = true
    }
    request.onsuccess = () => {
      const db = request.result
      if (createdEmpty || db.objectStoreNames.length === 0) {
        db.close()
        if (createdEmpty) {
          try {
            indexedDB.deleteDatabase(name)
          } catch {
            // best-effort cleanup
          }
        }
        resolve(null)
        return
      }
      resolve(db)
    }
    request.onerror = () => resolve(null)
    request.onblocked = () => resolve(null)
  })
}

function readAllStoreRecords(
  db: IDBDatabase,
  storeName: string,
): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([storeName], 'readonly')
    const req = tx.objectStore(storeName).getAll()
    req.onsuccess = () => resolve(req.result ?? [])
    req.onerror = () =>
      reject(req.error ?? new Error(`Failed reading ${storeName}`))
  })
}

function putStoreRecord(
  db: IDBDatabase,
  storeName: string,
  record: unknown,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([storeName], 'readwrite')
    tx.objectStore(storeName).put(record)
    tx.oncomplete = () => resolve()
    tx.onerror = () =>
      reject(tx.error ?? new Error(`Failed writing ${storeName}`))
    tx.onabort = () =>
      reject(tx.error ?? new Error(`Aborted writing ${storeName}`))
  })
}

function serializeIndexedDBRecord(
  storeName: string,
  record: Record<string, unknown>,
): Uint8Array {
  if (storeName === DICTATION_SEGMENTS_STORE) {
    const { audio, ...rest } = record
    const wrapper: SerializedDictationWrapper = {
      __autoLockDictation: true,
      record: rest,
      ...(audio instanceof ArrayBuffer
        ? { audioBase64: uint8ArrayToBase64(new Uint8Array(audio)) }
        : {}),
    }
    return textEncoder.encode(JSON.stringify(wrapper))
  }
  return textEncoder.encode(JSON.stringify(record))
}

function deserializeIndexedDBRecord(
  storeName: string,
  plaintext: Uint8Array,
): Record<string, unknown> {
  const parsed = JSON.parse(textDecoder.decode(plaintext)) as Record<
    string,
    unknown
  >
  if (
    storeName === DICTATION_SEGMENTS_STORE &&
    parsed.__autoLockDictation === true &&
    parsed.record &&
    typeof parsed.record === 'object'
  ) {
    const wrapper = parsed as unknown as SerializedDictationWrapper
    const restored: Record<string, unknown> = { ...wrapper.record }
    if (typeof wrapper.audioBase64 === 'string') {
      const bytes = base64ToUint8Array(wrapper.audioBase64)
      restored.audio = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      )
    }
    return restored
  }
  return parsed
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function removeCloudCache(
  db: IDBDatabase,
  userId: string,
  canWrite: () => boolean,
) {
  const stores = LOCAL_STORES.filter((name) =>
    db.objectStoreNames.contains(name),
  )
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onabort = () =>
      reject(tx.error ?? new Error('Could not clear cached chats.'))
    const chats = tx.objectStore(CHATS_STORE)
    const read = chats.getAll()
    read.onsuccess = () => {
      if (!canWrite()) return
      const removableChatIds = new Set<string>()
      for (const chat of read.result as StoredChat[]) {
        if (
          !chat?.id ||
          isSealedRecord(chat) ||
          !replaceableCloudCache(chat, userId)
        )
          continue
        removableChatIds.add(chat.id)
        chats.delete(chat.id)
        if (stores.includes(CHAT_SUMMARIES_STORE))
          tx.objectStore(CHAT_SUMMARIES_STORE).delete(chat.id)
      }
      if (!removableChatIds.size) return
      // Drop attachments belonging to cloud-cached chats we deleted above.
      for (const name of stores) {
        if (name === CHATS_STORE || name === CHAT_SUMMARIES_STORE) continue
        const rows = tx.objectStore(name).openCursor()
        rows.onsuccess = () => {
          const cursor = rows.result
          if (!cursor) return
          if (removableChatIds.has(cursor.value.chatId)) cursor.delete()
          cursor.continue()
        }
      }
    }
  })
}

async function sweepDatabaseOnLock(
  dbName: string,
  userId: string,
  publicKeyHex: string,
  signal: AbortSignal,
  lockRecord: string,
): Promise<void> {
  const db = await openExistingDatabase(dbName)
  if (!db) return

  // A different tab can restore the database while this tab seals a row.
  // Serialize just the writes with restoration and discard stale snapshots.
  const canWrite = () =>
    !signal.aborted && localStorage.getItem(AUTO_LOCK_STATE) === lockRecord
  const writeWhileLocked = (
    storeName: string,
    key: IDBValidKey,
    envelope: SealedIndexedDBRecord,
  ) =>
    new Promise<boolean>((resolve, reject) => {
      let written = false
      const tx = db.transaction(storeName, 'readwrite')
      const store = tx.objectStore(storeName)
      // Check inside the transaction after any earlier writes have committed.
      // A restore that begins after this check reads the result of this write.
      const present = store.getKey(key)
      present.onsuccess = () => {
        if (!canWrite()) return
        if (present.result !== undefined) store.put(envelope)
        written = true
      }
      tx.oncomplete = () => resolve(written)
      tx.onabort = () =>
        reject(tx.error ?? new Error(`Aborted writing ${storeName}`))
    })

  try {
    if (db.objectStoreNames.contains(CHATS_STORE)) {
      await removeCloudCache(db, userId, canWrite)
    }

    for (const storeName of LOCAL_STORES) {
      if (signal.aborted) return
      if (!db.objectStoreNames.contains(storeName)) continue
      const rows = await readAllStoreRecords(db, storeName)
      for (const row of rows) {
        if (signal.aborted) return
        if (!row || typeof row !== 'object' || isSealedRecord(row)) continue
        const record = row as Record<string, unknown>
        const primaryKey = recordKeyForStore(storeName, record)
        if (primaryKey === null) continue

        const serialized = serializeIndexedDBRecord(storeName, record)
        const sealed = await sealForPinLock(publicKeyHex, serialized)
        if (signal.aborted) return

        const envelope = sealedEnvelopeForStore(storeName, record, sealed)
        if (!(await writeWhileLocked(storeName, primaryKey, envelope))) return
        await yieldToEventLoop()
      }
    }
  } finally {
    db.close()
  }
}

/**
 * Lazily drains queued IndexedDB writes, deletes replaceable cloud-cached rows,
 * and encrypts remaining local-only chats and attachments one record at a time
 * so locking stays instant.
 */
export function startLazyIndexedDBSweep(
  userId: string,
  publicKeyHex: string,
): Promise<void> {
  if (activeSweepPromise) return activeSweepPromise
  let lockRecord = localStorage.getItem(AUTO_LOCK_STATE)
  const state = readAutoLockState(userId)
  if (!lockRecord || state?.publicKeyHex !== publicKeyHex)
    return Promise.resolve()
  indexedDBStorage.setWritesLocked(true)
  // A tab may have closed partway through restoring the database. A new
  // page must seal any plaintext left behind while the lock still exists.
  if (state.restoreId) {
    delete state.restoreId
    lockRecord = JSON.stringify(state)
    localStorage.setItem(AUTO_LOCK_STATE, lockRecord)
  }
  const controller = new AbortController()
  activeSweepController = controller
  const promise = (async () => {
    try {
      // Wait for any already-queued writes started before lock to settle so
      // nothing commits plaintext after a store snapshot is taken.
      await indexedDBStorage.drainPendingWrites()
      if (controller.signal.aborted) return
      for (const dbName of accountDatabaseNames(userId)) {
        if (controller.signal.aborted) return
        await sweepDatabaseOnLock(
          dbName,
          userId,
          publicKeyHex,
          controller.signal,
          lockRecord,
        )
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        logWarning('Background auto-lock IndexedDB encryption paused', {
          component: 'AutoLockVault',
          action: 'lazySweep',
          metadata: {
            error: error instanceof Error ? error.message : String(error),
          },
        })
      }
    } finally {
      if (activeSweepController === controller) {
        activeSweepController = null
        activeSweepPromise = null
      }
    }
  })()
  activeSweepPromise = promise
  return promise
}

export function hasActiveAutoLockSweep(): boolean {
  return activeSweepPromise !== null
}

export async function stopLazyIndexedDBSweep(): Promise<void> {
  if (activeSweepController) {
    activeSweepController.abort()
  }
  if (activeSweepPromise) {
    await activeSweepPromise
  }
}

export async function resumeStorageAfterRemoteUnlock(isCurrent: () => boolean) {
  if (!isCurrent() || localStorage.getItem(AUTO_LOCK_STATE) !== null)
    return false
  await stopLazyIndexedDBSweep()
  if (!isCurrent() || localStorage.getItem(AUTO_LOCK_STATE) !== null)
    return false
  indexedDBStorage.setWritesLocked(false)
  indexedDBStorage.closeConnection()
  return true
}

export async function verifyRecoveryKey(
  bundle: PinLockBundle,
  recoveryKey: Uint8Array,
) {
  const privateKey = await unwrapPinLockPrivateKeyWithRecoveryKey(
    bundle,
    recoveryKey,
  )
  privateKey.fill(0)
}

async function restoreDatabaseOnUnlock(
  dbName: string,
  privateKey: Uint8Array,
  publicKeyHex: string,
  restoring: string,
): Promise<void> {
  const db = await openExistingDatabase(dbName)
  if (!db) return

  try {
    for (const storeName of LOCAL_STORES) {
      if (!db.objectStoreNames.contains(storeName)) continue
      const rows = await readAllStoreRecords(db, storeName)
      for (const row of rows) {
        if (!isSealedRecord(row)) continue
        const plaintext = await openPinLockPayload(
          privateKey,
          publicKeyHex,
          row.sealed,
        )
        const restored = deserializeIndexedDBRecord(storeName, plaintext)
        if (localStorage.getItem(AUTO_LOCK_STATE) !== restoring) return
        await putStoreRecord(db, storeName, restored)
      }
    }
  } finally {
    db.close()
  }
}

/**
 * Verifies `credentials` (either the 4-digit PIN or a 32-byte recovery key / DEK),
 * stops any in-flight background IndexedDB encryption, restores the vaulted
 * localStorage keys and lazily encrypted IndexedDB records, and clears lock state.
 */
export async function unlockAccountStorage(
  userId: string,
  bundle: PinLockBundle,
  credentials: UnlockCredentials,
  beforeRelease?: () => void,
): Promise<void> {
  // Always unwrap using the exact bundle that sealed this device's vault when
  // available, so rotating or disabling auto-lock on another device never
  // strands sealed local keys or chats.
  const lockRecord = localStorage.getItem(AUTO_LOCK_STATE)
  const state = readAutoLockState(userId)
  const effectiveBundle = state?.bundle ?? bundle
  const restoring = JSON.stringify({
    ...state,
    restoreId: uint8ArrayToBase64(
      crypto.getRandomValues(new Uint8Array(RESTORE_ID_BYTES)),
    ),
  })

  const privateKey =
    credentials.kind === 'pin'
      ? await unwrapPinLockPrivateKey(effectiveBundle, credentials.pin)
      : await unwrapPinLockPrivateKeyWithRecoveryKey(
          effectiveBundle,
          credentials.recoveryKey,
        )

  try {
    await stopLazyIndexedDBSweep()

    if (
      !state ||
      !lockRecord ||
      localStorage.getItem(AUTO_LOCK_STATE) !== lockRecord
    ) {
      throw new Error('The lock changed. Reload to continue.')
    }
    const vault = readAutoLockVault(userId)
    let entries: Record<string, string> = {}
    if (vault && vault.publicKeyHex === effectiveBundle.publicKeyHex) {
      const plaintext = await openPinLockPayload(
        privateKey,
        effectiveBundle.publicKeyHex,
        vault.sealed,
      )
      entries = JSON.parse(textDecoder.decode(plaintext)) as Record<
        string,
        string
      >
    }

    // A page opening during a live restore can restart the sweep for this
    // same vault. Re-read its committed rows before releasing the lock.
    const sealed = JSON.stringify({ ...state, restoreId: undefined })
    let expected = lockRecord
    do {
      if (localStorage.getItem(AUTO_LOCK_STATE) !== expected) {
        throw new Error('The lock changed. Reload to continue.')
      }
      // Stop writes from all tabs before opening the first restore transaction.
      localStorage.setItem(AUTO_LOCK_STATE, restoring)
      for (const dbName of accountDatabaseNames(userId)) {
        await restoreDatabaseOnUnlock(
          dbName,
          privateKey,
          effectiveBundle.publicKeyHex,
          restoring,
        )
      }
      expected = sealed
    } while (localStorage.getItem(AUTO_LOCK_STATE) === sealed)

    if (localStorage.getItem(AUTO_LOCK_STATE) !== restoring) {
      throw new Error('The lock changed. Reload to continue.')
    }
    for (const [key, value] of Object.entries(entries)) {
      if (typeof value === 'string') localStorage.setItem(key, value)
    }
    // Other tabs resume their idle timers as soon as the lock disappears.
    beforeRelease?.()
    localStorage.removeItem(AUTO_LOCK_VAULT)
    localStorage.removeItem(AUTO_LOCK_STATE)
    // Lift the write fence and reset IndexedDB's cached connection so decrypted
    // rows are read fresh.
    indexedDBStorage.setWritesLocked(false)
    indexedDBStorage.closeConnection()
    await encryptionService.initialize()
  } catch (error) {
    if (state && localStorage.getItem(AUTO_LOCK_STATE) === restoring) {
      void startLazyIndexedDBSweep(userId, state.publicKeyHex)
    }
    logError('Failed to unlock auto-lock vault', error, {
      component: 'AutoLockVault',
      action: 'unlock',
    })
    throw error
  } finally {
    privateKey.fill(0)
  }
}

export function clearAutoLockStateSync(
  options: { releaseWriteFence?: boolean } = {},
): void {
  const { releaseWriteFence = true } = options
  if (activeSweepController) {
    activeSweepController.abort()
  }
  if (releaseWriteFence) {
    indexedDBStorage.setWritesLocked(false)
  }
  if (typeof localStorage === 'undefined') return
  localStorage.removeItem(AUTO_LOCK_VAULT)
  localStorage.removeItem(AUTO_LOCK_STATE)
  localStorage.removeItem(AUTO_LOCK_LAST_ACTIVITY)
}

export async function clearAutoLockStateForSignOut(): Promise<void> {
  clearAutoLockStateSync({ releaseWriteFence: false })
  await stopLazyIndexedDBSweep()
  indexedDBStorage.setWritesLocked(false)
}

export async function verifyCurrentPinForAccount(
  bundle: PinLockBundle,
  pin: string,
): Promise<boolean> {
  return verifyPinLock(bundle, pin)
}
