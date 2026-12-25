// Encryption service for end-to-end encryption of chat data

import {
  LEGACY_ENCRYPTION_KEY,
  RETIRED_ENCRYPTION_KEYS,
  USER_ENCRYPTION_KEY,
  USER_ENCRYPTION_KEY_HISTORY,
} from '@/constants/storage-keys'
import { workspaceStorageKey } from '@/services/workspaces'
import { logInfo } from '@/utils/error-handling'
import { z } from 'zod'

/**
 * Custom event fired whenever the primary chat encryption key changes
 * (set, cleared, or replaced). Consumers that derive material from the
 * chat KEK (e.g. `useExecSnapshot`, the projects refresh in
 * `use-projects.ts`) listen for this to react without polling.
 */
export const ENCRYPTION_KEY_CHANGED_EVENT = 'encryptionKeyChanged'

// Every CEK in this codebase is a 256-bit AES key. The enclave wire
// contract and the legacy WebCrypto path both reject anything else,
// so persisting a wrong-length key here would silently break sync.
const CEK_BYTE_LENGTH = 32

/**
 * Thrown by `setKey` for a key that is not a well-formed encryption key,
 * so callers can tell a malformed key from any other failure to set one.
 */
export class InvalidEncryptionKeyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidEncryptionKeyError'
  }
}

const retiredKeySchema = z.object({
  key: z.string().startsWith('key_'),
  retiredAt: z.string(),
})

/** A key a start fresh replaced. Nothing is sealed or opened with it. */
export type RetiredKey = z.infer<typeof retiredKeySchema>

function dispatchEncryptionKeyChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(ENCRYPTION_KEY_CHANGED_EVENT))
  }
}

export class EncryptionService {
  private currentKeyString: string | null = null
  private fallbackKeyStrings: string[] = []

  // Helper to convert bytes to alphanumeric string (a-z, 0-9)
  // Always produces even-length strings (2 characters per byte)
  private bytesToAlphanumeric(bytes: Uint8Array): string {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789'
    let result = ''

    for (let i = 0; i < bytes.length; i++) {
      // Convert each byte to base36 (0-9, a-z)
      const byte = bytes[i]
      result += chars[Math.floor(byte / chars.length)]
      result += chars[byte % chars.length]
    }

    return result
  }

  // Helper to convert alphanumeric string back to bytes
  private alphanumericToBytes(str: string): Uint8Array {
    // Validate input length is even (required for proper decoding)
    if (str.length % 2 !== 0) {
      throw new Error('Key length must be even')
    }

    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789'
    const bytes = new Uint8Array(str.length / 2)

    for (let i = 0; i < str.length; i += 2) {
      const high = chars.indexOf(str[i])
      const low = chars.indexOf(str[i + 1])

      if (high === -1 || low === -1) {
        throw new Error('Invalid character in key')
      }

      const value = high * chars.length + low
      if (value > 255) {
        throw new Error('Invalid character pair in key')
      }
      bytes[i / 2] = value
    }

    return bytes
  }

  private getKeyBytes(keyString: string): Uint8Array {
    if (!keyString.startsWith('key_')) {
      throw new Error('Key must start with "key_" prefix')
    }

    const processedKey = keyString.substring(4)

    if (!/^[a-z0-9]+$/.test(processedKey)) {
      throw new Error(
        'Key must only contain lowercase letters and numbers after the prefix',
      )
    }

    const bytes = this.alphanumericToBytes(processedKey)
    if (bytes.byteLength !== CEK_BYTE_LENGTH) {
      throw new Error(
        `Key must decode to ${CEK_BYTE_LENGTH} bytes (got ${bytes.byteLength})`,
      )
    }
    return bytes
  }

  private loadKeyHistoryFromStorage(org?: string | null): string[] {
    const rawHistory = localStorage.getItem(
      workspaceStorageKey(USER_ENCRYPTION_KEY_HISTORY, org),
    )

    if (!rawHistory) {
      return []
    }

    try {
      const parsed = JSON.parse(rawHistory)
      if (!Array.isArray(parsed)) {
        return []
      }

      return parsed.filter(
        (value: unknown): value is string =>
          typeof value === 'string' && value.startsWith('key_'),
      )
    } catch (error) {
      logInfo('Failed to parse encryption key history', {
        component: 'EncryptionService',
        action: 'loadKeyHistory',
        metadata: {
          error: error instanceof Error ? error.message : String(error),
        },
      })
      return []
    }
  }

  private saveKeyHistoryToStorage(history: string[]): void {
    localStorage.setItem(
      workspaceStorageKey(USER_ENCRYPTION_KEY_HISTORY),
      JSON.stringify(history),
    )
  }

  /**
   * The keys a start fresh replaced, newest first, in the current workspace
   * unless another is named. A key in use is not among them, as one whose
   * replacement could not be stored.
   */
  getRetiredKeys(org?: string | null): RetiredKey[] {
    try {
      const inUse = [
        localStorage.getItem(workspaceStorageKey(USER_ENCRYPTION_KEY, org)),
        ...this.loadKeyHistoryFromStorage(org),
      ]
      const stored: unknown = JSON.parse(
        localStorage.getItem(
          workspaceStorageKey(RETIRED_ENCRYPTION_KEYS, org),
        ) ?? '[]',
      )
      if (!Array.isArray(stored)) return []
      return stored.flatMap((entry) => {
        const { success, data } = retiredKeySchema.safeParse(entry)
        return success && !inUse.includes(data.key) ? [data] : []
      })
    } catch {
      return []
    }
  }

  deleteRetiredKey(key: string): void {
    this.saveRetiredKeys(
      this.getRetiredKeys().filter((retired) => retired.key !== key),
    )
  }

  /**
   * Stops using `primary` and the keys before it, once a start fresh on
   * another device replaced them. They are kept as retired keys before they
   * leave their own storage, so no failure loses them. Returns false, having
   * done nothing, when `primary` is no longer the key held or another is
   * being set up.
   */
  retireHeldKeys(primary: string): boolean {
    if (this.getKey() !== primary) return false
    if (this.currentKeyString && this.currentKeyString !== primary) return false
    this.addRetiredKeys([primary, ...this.loadKeyHistoryFromStorage()])
    this.clearKey()
    return true
  }

  private addRetiredKeys(keys: string[]): void {
    if (keys.length === 0) return
    const retiredAt = new Date().toISOString()
    this.saveRetiredKeys([
      ...keys.map((key) => ({ key, retiredAt })),
      ...this.getRetiredKeys().filter(({ key }) => !keys.includes(key)),
    ])
  }

  private saveRetiredKeys(keys: RetiredKey[]): void {
    const name = workspaceStorageKey(RETIRED_ENCRYPTION_KEYS)
    if (keys.length) localStorage.setItem(name, JSON.stringify(keys))
    else localStorage.removeItem(name)
  }

  // Generate a new encryption key
  async generateKey(): Promise<string> {
    const key = await crypto.subtle.generateKey(
      {
        name: 'AES-GCM',
        length: 256,
      },
      true, // extractable
      ['encrypt', 'decrypt'],
    )

    // Export key to raw format
    const rawKey = await crypto.subtle.exportKey('raw', key)

    // Convert to alphanumeric format with key_ prefix
    return 'key_' + this.bytesToAlphanumeric(new Uint8Array(rawKey))
  }

  // Initialize with existing key - does NOT generate a new key automatically
  async initialize(): Promise<string | null> {
    const storedKey = localStorage.getItem(
      workspaceStorageKey(USER_ENCRYPTION_KEY),
    )
    this.fallbackKeyStrings = this.loadKeyHistoryFromStorage()

    if (storedKey) {
      await this.setKey(storedKey)
      return storedKey
    }

    return null
  }

  // Set encryption key from alphanumeric string. With `retireReplaced`, as
  // for a start fresh, the keys it replaces are retired instead of joining
  // the history.
  async setKey(
    keyString: string,
    options: { persist?: boolean; retireReplaced?: boolean } = {},
  ): Promise<void> {
    const { persist = true, retireReplaced = false } = options
    const previousKey =
      this.currentKeyString ??
      localStorage.getItem(workspaceStorageKey(USER_ENCRYPTION_KEY))

    const previousHistory = this.loadKeyHistoryFromStorage()

    try {
      this.getKeyBytes(keyString)
    } catch (error) {
      throw new InvalidEncryptionKeyError(`Invalid encryption key: ${error}`)
    }

    let history = previousHistory.filter((storedKey) => storedKey !== keyString)

    if (previousKey && previousKey !== keyString) {
      history = [
        previousKey,
        ...history.filter((storedKey) => storedKey !== previousKey),
      ]
    }

    if (persist && retireReplaced) {
      this.addRetiredKeys(history)
      history = []
    }

    if (persist) {
      this.persistKeyState(
        {
          primaryKey: keyString,
          history,
        },
        {
          previousKey,
          previousHistory,
        },
        {
          failurePrefix: 'Failed to persist encryption key',
          rollbackAction: 'setKeyRollback',
        },
      )
    }

    this.currentKeyString = keyString
    this.fallbackKeyStrings = history
    // Listeners derive from the persisted key (getKey reads
    // localStorage), so a staged key must not announce a change
    // yet; persistCurrentKeyState emits once the commit lands.
    if (persist) {
      dispatchEncryptionKeyChanged()
    }
  }

  /**
   * Commit the in-memory key bundle to storage. Pairs with
   * `setKey(key, { persist: false })`: a caller stages the key in
   * memory, runs an external confirmation (e.g. the key registry
   * accepting it), and only then persists it. Until this runs an
   * interrupted activation leaves storage untouched, so it can never
   * strand a local-only key the registry would later reject.
   * `retireReplaced` is as for `setKey`.
   */
  persistCurrentKeyState({
    retireReplaced = false,
  }: { retireReplaced?: boolean } = {}): void {
    if (!this.currentKeyString) return
    if (retireReplaced) {
      this.addRetiredKeys(this.fallbackKeyStrings)
      this.fallbackKeyStrings = []
    }
    const previousKey = localStorage.getItem(
      workspaceStorageKey(USER_ENCRYPTION_KEY),
    )
    const previousHistory = this.loadKeyHistoryFromStorage()
    this.persistKeyState(
      {
        primaryKey: this.currentKeyString,
        history: this.fallbackKeyStrings,
      },
      {
        previousKey,
        previousHistory,
      },
      {
        failurePrefix: 'Failed to persist encryption key',
        rollbackAction: 'setKeyRollback',
      },
    )
    dispatchEncryptionKeyChanged()
  }

  // Get current encryption key as alphanumeric string
  getKey(): string | null {
    return localStorage.getItem(workspaceStorageKey(USER_ENCRYPTION_KEY))
  }

  // Get current encryption key as raw bytes, or null if no key is set.
  getCurrentKeyBytes(): Uint8Array | null {
    const keyString = this.getKey()
    if (!keyString) return null
    try {
      return this.getKeyBytes(keyString)
    } catch {
      return null
    }
  }

  /**
   * Return the raw CEK bytes for the current key, decoded from the
   * `key_<base36>` storage shape. Throws when no key is set or the
   * stored value fails format validation. Used by the enclave wire
   * adapters that need the CEK in base64 — `getKey()` alone is the
   * user-facing key string, not the raw bytes.
   */
  getKeyBytesOrThrow(): Uint8Array {
    const key = this.currentKeyString ?? this.getKey()
    if (!key) {
      throw new Error('encryption-service: no encryption key available')
    }
    return this.getKeyBytes(key)
  }

  /**
   * Encode raw CEK bytes into the canonical `key_<base36>` string the
   * rest of the app expects. Inverse of `getKeyBytesOrThrow`. Recovery
   * flows that unwrap a raw CEK from an enclave bundle (which stores
   * raw key bytes, not the key string) must round-trip through this so
   * `setKey` / `setAllKeys` accept the result.
   */
  encodeKeyFromBytes(bytes: Uint8Array): string {
    if (bytes.byteLength !== CEK_BYTE_LENGTH) {
      throw new Error(
        `Key must be ${CEK_BYTE_LENGTH} bytes (got ${bytes.byteLength})`,
      )
    }
    return 'key_' + this.bytesToAlphanumeric(bytes)
  }

  /**
   * Return the raw bytes for one of the alternative (history) keys, or
   * null when the index is out of range. Same `key_<base36>` decoding
   * as `getKeyBytesOrThrow`.
   */
  getAlternativeKeyBytes(keyString: string): Uint8Array | null {
    try {
      return this.getKeyBytes(keyString)
    } catch {
      return null
    }
  }

  /**
   * Read the persisted key history directly from localStorage. The
   * migration sweep needs the alternatives even when the service
   * has not been initialized yet (e.g. an early page-load path) —
   * the in-memory `fallbackKeyStrings` cache lags `setKey()` and
   * would silently report no history before init.
   */
  getStoredAlternatives(): string[] {
    return this.loadKeyHistoryFromStorage()
  }

  // Remove encryption key
  clearKey(options: { persist?: boolean } = {}): void {
    const { persist = true } = options
    this.currentKeyString = null
    this.fallbackKeyStrings = []
    if (persist) {
      try {
        localStorage.removeItem(workspaceStorageKey(USER_ENCRYPTION_KEY))
        localStorage.removeItem(
          workspaceStorageKey(USER_ENCRYPTION_KEY_HISTORY),
        )
        // Earlier clients also kept a copy of the key under its old name.
        localStorage.removeItem(workspaceStorageKey(LEGACY_ENCRYPTION_KEY))
      } catch (error) {
        logInfo('Failed to remove encryption keys from storage', {
          component: 'EncryptionService',
          action: 'clearKeyPersist',
          metadata: {
            error: error instanceof Error ? error.message : String(error),
          },
        })
      }
    }
    dispatchEncryptionKeyChanged()
  }

  /**
   * Get all keys (primary + alternatives) for external backup.
   * Used by passkey key storage to encrypt the full key bundle.
   */
  getAllKeys(): { primary: string | null; alternatives: string[] } {
    return {
      primary: this.currentKeyString,
      alternatives: [...this.fallbackKeyStrings],
    }
  }

  /**
   * Bulk-load primary + alternative keys from an external source (e.g. passkey recovery).
   * Sets the primary key and populates the fallback list, persisting both to localStorage.
   */
  async setAllKeys(primary: string, alternatives: string[]): Promise<void> {
    await this.setKey(primary)

    let addedNew = false
    for (const k of alternatives) {
      if (k === primary) continue
      try {
        this.getKeyBytes(k)
      } catch {
        // Skip keys that fail format validation (prefix, charset, length)
        continue
      }
      if (k === this.currentKeyString || this.fallbackKeyStrings.includes(k)) {
        continue
      }
      this.fallbackKeyStrings.push(k)
      addedNew = true
    }

    if (addedNew) {
      this.saveKeyHistoryToStorage(this.fallbackKeyStrings)
    }
  }

  async replaceKeyBundle(
    primary: string | null,
    alternatives: string[],
  ): Promise<void> {
    if (!primary) {
      this.clearKey()
      return
    }

    this.getKeyBytes(primary)
    const previousKey =
      this.currentKeyString ??
      localStorage.getItem(workspaceStorageKey(USER_ENCRYPTION_KEY))
    const previousHistory = this.loadKeyHistoryFromStorage()

    const validAlternatives = Array.from(
      new Set(
        alternatives.filter((candidate) => {
          if (candidate === primary) return false
          try {
            this.getKeyBytes(candidate)
            return true
          } catch {
            return false
          }
        }),
      ),
    )

    this.persistKeyState(
      {
        primaryKey: primary,
        history: validAlternatives,
      },
      {
        previousKey,
        previousHistory,
      },
      {
        failurePrefix: 'Failed to persist encryption key bundle',
        rollbackAction: 'replaceKeyBundleRollback',
      },
    )

    this.currentKeyString = primary
    this.fallbackKeyStrings = validAlternatives
    dispatchEncryptionKeyChanged()
  }

  private persistKeyState(
    nextState: {
      primaryKey: string
      history: string[]
    },
    previousState: {
      previousKey: string | null
      previousHistory: string[]
    },
    options: {
      failurePrefix: string
      rollbackAction: 'setKeyRollback' | 'replaceKeyBundleRollback'
    },
  ): void {
    try {
      localStorage.setItem(
        workspaceStorageKey(USER_ENCRYPTION_KEY),
        nextState.primaryKey,
      )
      this.saveKeyHistoryToStorage(nextState.history)
    } catch (persistError) {
      try {
        if (previousState.previousKey) {
          localStorage.setItem(
            workspaceStorageKey(USER_ENCRYPTION_KEY),
            previousState.previousKey,
          )
        } else {
          localStorage.removeItem(workspaceStorageKey(USER_ENCRYPTION_KEY))
        }
        this.saveKeyHistoryToStorage(previousState.previousHistory)
      } catch (rollbackError) {
        logInfo('Failed to rollback encryption key persistence', {
          component: 'EncryptionService',
          action: options.rollbackAction,
          metadata: {
            persistError:
              persistError instanceof Error
                ? persistError.message
                : String(persistError),
            rollbackError:
              rollbackError instanceof Error
                ? rollbackError.message
                : String(rollbackError),
          },
        })
      }

      throw new Error(
        `${options.failurePrefix}: ${
          persistError instanceof Error
            ? persistError.message
            : String(persistError)
        }`,
      )
    }
  }
}

export const encryptionService = new EncryptionService()
