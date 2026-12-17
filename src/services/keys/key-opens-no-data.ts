import { HarnessError } from '../harness/sse'
import { HARNESS_KEY_CODES } from './wire-contract'

/**
 * The key registry refused this device's key because it opens none of the
 * account's stored chats.
 */
export class KeyOpensNoDataError extends Error {
  constructor(options?: { cause?: unknown }) {
    super(
      "This device's encryption key doesn't open your existing chats. Set up cloud sync with the key you used before.",
      options,
    )
    this.name = 'KeyOpensNoDataError'
  }
}

/**
 * Whether `error` is the key registry refusing a key that opens none of the
 * account's stored data, which it tells from another key being registered
 * by naming no key.
 */
export function opensNoStoredData(error: unknown): boolean {
  return (
    error instanceof HarnessError &&
    error.code === HARNESS_KEY_CODES.KeyMismatch &&
    !error.detail.keyId
  )
}
