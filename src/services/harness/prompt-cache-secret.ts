import { PROMPT_CACHE_SECRET_PREFIX } from '@/constants/storage-keys'
import { workspaceStorageKey } from '@/services/workspaces'
import type { Turn } from './types'

// The secret that scopes a prompt cache at the model enclaves. The harness
// hashes it into the scope the gateway routes model requests by, so nothing
// the gateway can derive from the caller's credential tells which prompts
// share a cache. This browser draws its own: an account keeps its own for as
// long as it is signed in here; a visitor's lasts the tab, as the visitor's
// chats do. The profile the harness stores for an account holds the one its
// devices send in place of their own, so that they share a cache.
const SECRET_BYTES = 32
const secretPattern = /^[0-9a-f]{64}$/

// The profile field that holds the secret an account's devices share.
export const PROMPT_CACHE_SECRET_FIELD = 'promptCacheSecret'

// Whether a value, as a profile or this browser's storage holds it, has the
// form of a secret.
export const isPromptCacheSecret = (value: unknown): value is string =>
  typeof value === 'string' && secretPattern.test(value)

function storageKey(userId: string | null) {
  return `${workspaceStorageKey(PROMPT_CACHE_SECRET_PREFIX)}:${encodeURIComponent(userId ?? 'anonymous')}`
}

export function promptCacheSecret(userId: string | null): string | undefined {
  try {
    const storage = userId ? localStorage : sessionStorage
    const key = storageKey(userId)
    const stored = storage.getItem(key)
    if (isPromptCacheSecret(stored)) return stored
    const bytes = crypto.getRandomValues(new Uint8Array(SECRET_BYTES))
    const secret = Array.from(bytes, (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('')
    storage.setItem(key, secret)
    return secret
  } catch {
    // Without storage, the harness gives each chat a cache of its own.
    return undefined
  }
}

// A turn as it is sent, scoped to the prompt cache its secret names.
export function scopedTurn(turn: Turn, cacheSecret: string | undefined): Turn {
  if (!cacheSecret) return turn
  return { ...turn, options: { ...turn.options, cacheSecret } }
}
