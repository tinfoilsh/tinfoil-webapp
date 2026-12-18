import { InvalidEncryptionKeyError } from '@/services/encryption/encryption-service'
import { HarnessError } from '@/services/harness/sse'
import {
  CloudKeySetupError,
  inspectRemoteEncryptedState,
} from '@/services/keys/cloud-key-preflight'
import { KeyChangedElsewhereError } from '@/services/keys/start-fresh'
import { HARNESS_KEY_CODES } from '@/services/keys/wire-contract'

export type CloudKeySetupMode = 'recoverExisting' | 'explicitStartFresh'

/**
 * Why a key activation failed. `key_mismatch` means the enclave
 * confirmed different cloud data exists under another key;
 * `verification_unavailable` means we couldn't reach/verify the
 * enclave (attestation or network outage) so the key may well be
 * correct; `invalid_key` means the key is malformed; `key_changed` means
 * another device replaced the key a start fresh was confirmed over;
 * `setup_failed` covers any other error, which says nothing about the key.
 */
export type CloudKeySetupFailureReason =
  | 'key_mismatch'
  | 'verification_unavailable'
  | 'invalid_key'
  | 'key_changed'
  | 'setup_failed'

export type CloudKeySetupResult =
  { ok: true } | { ok: false; reason: CloudKeySetupFailureReason }

export function classifyCloudKeySetupError(
  error: unknown,
): CloudKeySetupFailureReason {
  if (error instanceof CloudKeySetupError) {
    if (error.remoteState === 'unknown') return 'verification_unavailable'
    if (error.remoteState === 'exists') return 'key_mismatch'
  }
  if (error instanceof InvalidEncryptionKeyError) return 'invalid_key'
  if (error instanceof KeyChangedElsewhereError) return 'key_changed'
  // The registry refused the key: another key is registered, or the key
  // opens none of the account's stored data.
  if (
    error instanceof HarnessError &&
    error.code === HARNESS_KEY_CODES.KeyMismatch
  )
    return 'key_mismatch'
  return 'setup_failed'
}

export function describeCloudKeySetupFailure(
  reason: CloudKeySetupFailureReason,
): { title: string; description: string } {
  switch (reason) {
    case 'key_mismatch':
      return {
        title: 'Key does not match',
        description:
          "This key doesn't match your existing cloud data. Try using your existing key instead.",
      }
    case 'verification_unavailable':
      return {
        title: 'Could not verify right now',
        description:
          "We couldn't reach the secure enclave to verify your cloud data. Check your connection and try again in a moment.",
      }
    case 'invalid_key':
      return {
        title: 'Invalid key',
        description: 'The encryption key you entered is invalid.',
      }
    case 'key_changed':
      return {
        title: 'Your key changed on another device',
        description:
          'Your encryption key changed on another device while you were confirming. Starting fresh now would replace that key too.',
      }
    case 'setup_failed':
      return {
        title: 'Setup failed',
        description:
          'Something went wrong while setting up your encryption key. Please try again.',
      }
  }
}

interface DetermineGeneratedKeySetupModeOptions {
  manualRecoveryNeeded: boolean
}

export async function determineGeneratedKeySetupMode({
  manualRecoveryNeeded,
}: DetermineGeneratedKeySetupModeOptions): Promise<CloudKeySetupMode> {
  if (manualRecoveryNeeded) {
    return 'explicitStartFresh'
  }

  try {
    const remoteState = await inspectRemoteEncryptedState()
    return remoteState === 'exists' ? 'explicitStartFresh' : 'recoverExisting'
  } catch {
    return 'recoverExisting'
  }
}
