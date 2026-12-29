/**
 * Passkey Key Storage — enclave-backed.
 *
 * The enclave is the source of truth: passkey bundles live under
 * `user_key_bundles` rows scoped to a single `user_keys.key_id`.
 * Storage and recovery operations route through the enclave's
 * `key-current` / `register-key` / `add-bundle` / `remove-bundle`
 * wire.
 *
 * Enclave bundles use the raw wrapped-CEK wire shape shared with iOS.
 *
 * Optimistic concurrency is enforced by the enclave: register-key uses
 * `if_match='*'` for first-time writes and the harness returns
 * KEY_MISMATCH when a key already exists;
 * add-bundle is idempotent per credential_id. The legacy
 * `sync_version` / `bundle_version` counters are synthesized from the
 * enclave's `bundle_version` so callers that read them keep working.
 */

import { base64ToUint8Array } from '@/utils/binary-codec'
import { logError, logInfo } from '@/utils/error-handling'
import {
  removalSecretHex,
  removalVerifierHex,
  type PRFResult,
  type WrappedKey,
} from '@tinfoilsh/passkey-kit'
import { encryptionService } from '../encryption/encryption-service'
import type { HarnessClient } from '../harness/client'
import {
  bytesToBase64,
  addBundle as enclaveAddBundle,
  attachBundleVerifier as enclaveAttachBundleVerifier,
  keyCurrent as enclaveKeyCurrent,
  registerKey as enclaveRegisterKey,
  removeBundle as enclaveRemoveBundle,
  hexToB64,
  newIdempotencyKey,
  type KeyRegisterBundleInput,
  type PasskeyDetails,
} from '../harness/keys'
import { HarnessError } from '../harness/sse'
import { requirePrimaryKeyB64 } from '../keys/cek-encoding'
import type { CloudKeyAuthorizationMode } from '../keys/cloud-key-authorization'
import {
  KeyOpensNoDataError,
  opensNoStoredData,
} from '../keys/key-opens-no-data'
import {
  KeyChangedElsewhereError,
  requireStartFreshConfirmation,
  startFreshRefusal,
  type StartFreshConfirmation,
} from '../keys/start-fresh'
import { deriveTinfoilKeyIdHex } from '../keys/tinfoil-key-id'
import { HARNESS_KEY_CODES, IF_MATCH_SENTINELS } from '../keys/wire-contract'
import type { PasskeyWrappedKey } from './existing-passkey'
import {
  classifyTinfoilPasskeyError,
  evaluateTinfoilCredential,
  lockedPasskeyKeyManager,
  passkeyKeyManager,
  PasskeyRemovalNotProvenError,
  removalSecretFor,
  rewrapKeyWithCachedPasskey,
  tinfoilWrappedKeyFromEnclaveBundle,
} from './kit'

const AES_GCM_IV_BYTES = 12

/** AES-GCM ciphertext bytes for one wrapped 32-byte key and its 16-byte tag. */
export const TINFOIL_RAW_WRAPPED_KEY_CIPHERTEXT_BYTES = 48

export interface KeyBundle {
  primary: string
  /**
   * Decryption-only history retained for legacy v0/v1 rows. Registered
   * bundles wrap only the current primary CEK; authorizing the key sends
   * these to keysMigrateAll, which reseals the rows older keys sealed.
   */
  alternatives: string[]
  authorizationMode?: CloudKeyAuthorizationMode
}

export interface TinfoilWrappedKeyBundle {
  primary: WrappedKey
  alternatives: WrappedKey[]
  /** The verifier of the removal secret for [primary], which the registry keeps. */
  removalVerifierHex: string
  /** What the passkey reported when it was created, for a new passkey. */
  passkey?: PasskeyDetails
}

export interface PasskeyCredentialEntry {
  id: string
  encrypted_keys: string
  iv: string
  created_at: string
  sync_version: number
  bundle_version?: number
}

export type PasskeyCredentialState = 'exists' | 'manual' | 'empty' | 'unknown'

/**
 * Per-device classification of the user's passkey bundle state.
 *
 *  - `this-device`: a bundle for the credential id that this device
 *    last enrolled / authenticated against is registered server-side.
 *  - `other-device-only`: at least one bundle exists but none of them
 *    match this device's local credential id, so the user must
 *    enroll a passkey on this device to back up their key here.
 *  - `empty`: no bundles registered for the current key at all.
 *  - `unknown`: enclave was unreachable; caller should leave state alone.
 */
export type PasskeyDeviceState =
  'this-device' | 'other-device-only' | 'empty' | 'unknown'

export interface StoreEncryptedKeysOptions {
  knownBundleVersion?: number | null
  /** The registry the user confirmed starting fresh over, for a start fresh. */
  startFresh?: StartFreshConfirmation
}

export class PasskeyCredentialConflictError extends Error {
  readonly remoteSyncVersion: number | null
  readonly remoteBundleVersion: number

  constructor(
    message: string,
    details: {
      remoteSyncVersion?: number | null
      remoteBundleVersion?: number
    } = {},
  ) {
    super(message)
    this.name = 'PasskeyCredentialConflictError'
    this.remoteSyncVersion = details.remoteSyncVersion ?? null
    this.remoteBundleVersion = details.remoteBundleVersion ?? 0
  }
}

// --- Crypto primitives -----------------------------------------------------

function validateKeyBundle(keys: KeyBundle): {
  primary: Uint8Array
  alternatives: Uint8Array[]
} {
  const primary = encryptionService.getAlternativeKeyBytes(keys.primary)
  if (!primary) throw new Error('Passkey primary key is invalid')
  const seen = new Set([keys.primary])
  const alternatives = keys.alternatives.map((alternative) => {
    if (seen.has(alternative)) {
      throw new Error('Passkey key bundle contains duplicate alternatives')
    }
    seen.add(alternative)
    const bytes = encryptionService.getAlternativeKeyBytes(alternative)
    if (!bytes) throw new Error('Passkey alternative key is invalid')
    return bytes
  })
  return { primary, alternatives }
}

export function tinfoilWrappedKeyBundleToEnclave(
  wrappedKeys: TinfoilWrappedKeyBundle,
): KeyRegisterBundleInput {
  return {
    credentialId: wrappedKeys.primary.credentialId,
    kekIvHex: wrappedKeys.primary.kekIvHex,
    encryptedKeysHex: wrappedKeys.primary.wrappedKeyHex,
    removalVerifierHex: wrappedKeys.removalVerifierHex,
    passkey: wrappedKeys.passkey,
  }
}

export async function wrapTinfoilKeyBundle(
  wrapped: PasskeyWrappedKey,
  keys: KeyBundle,
): Promise<TinfoilWrappedKeyBundle | null> {
  const { wrappedKey: primary, prfResult } = wrapped
  const keyBytes = validateKeyBundle(keys)
  const alternatives: WrappedKey[] = []
  for (const alternative of keyBytes.alternatives) {
    // Without the passkey's output, the cached output that wrapped the
    // primary key wraps the others too.
    const wrappedKey = prfResult
      ? await passkeyKeyManager.wrapKeyWithPRFResult({
          keyMaterial: alternative,
          credentialId: primary.credentialId,
          prfResult,
        })
      : (
          await rewrapKeyWithCachedPasskey({
            key: alternative,
            securityKeys: [primary.credentialId],
          })
        )?.wrappedKey
    if (!wrappedKey || wrappedKey.credentialId !== primary.credentialId) {
      return null
    }
    alternatives.push(wrappedKey)
  }
  return {
    primary,
    alternatives,
    removalVerifierHex: wrapped.removalVerifierHex,
    passkey: wrapped.passkey,
  }
}

// --- Wire reshape ----------------------------------------------------------

function reshapeBundleToEntry(bundle: {
  credential_id: string
  kek_iv: string
  encrypted_keys: string
  bundle_version?: number
  created_at?: string
}): PasskeyCredentialEntry {
  const bundleVersion = bundle.bundle_version ?? 1
  // The enclave wire carries kek_iv / encrypted_keys as hex
  // (matching BundleBody), but PasskeyCredentialEntry is the
  // base64-flavoured shape that use-passkey-backup consumes. Convert
  // at this boundary.
  return {
    id: bundle.credential_id,
    iv: hexToB64(bundle.kek_iv),
    encrypted_keys: hexToB64(bundle.encrypted_keys),
    created_at: bundle.created_at ?? new Date(0).toISOString(),
    sync_version: bundleVersion,
    bundle_version: bundleVersion,
  }
}

// --- Public API ------------------------------------------------------------

export async function loadPasskeyCredentials(
  options: {
    signal?: AbortSignal
    client?: Pick<HarnessClient, 'post'>
  } = {},
): Promise<PasskeyCredentialEntry[]> {
  const resp = await enclaveKeyCurrent(options.signal, options.client)
  if (!resp.key_id) return []
  return Object.values(resp.bundles).map(reshapeBundleToEntry)
}

/**
 * What removing a passkey's bundle came to: removed, or gone already;
 * cancelled by the user; refused, as the passkey the user used opens
 * nothing; or failed otherwise.
 */
export type PasskeyRemoval = 'removed' | 'cancelled' | 'unproven' | 'failed'

/**
 * Removes the bundle of the passkey [credentialId] from the current key,
 * proven with the removal secret that passkey's output derives. A bundle
 * registered before verifiers is first claimed with its verifier, sent
 * with the same bytes, once the passkey opened it. A bundle gone by then
 * counts as removed; any other refusal of the claim stops the removal.
 */
export async function deletePasskeyCredential(
  credentialId: string,
): Promise<PasskeyRemoval> {
  try {
    const resp = await enclaveKeyCurrent()
    const bundle = resp.key_id ? resp.bundles[credentialId] : undefined
    if (!resp.key_id || !bundle) return 'removed'
    const secret = await removalSecretFor(
      tinfoilWrappedKeyFromEnclaveBundle({
        credentialId,
        kekIvHex: bundle.kek_iv,
        wrappedKeyHex: bundle.encrypted_keys,
      }),
    )
    if (!secret) return 'cancelled'
    try {
      const keyB64 = requirePrimaryKeyB64()
      if (!bundle.has_removal_verifier) {
        try {
          await enclaveAttachBundleVerifier({
            keyId: resp.key_id,
            keyB64,
            credentialId,
            kekIvHex: bundle.kek_iv,
            encryptedKeysHex: bundle.encrypted_keys,
            removalVerifierHex: await removalVerifierHex(secret),
            idempotencyKey: newIdempotencyKey(),
          })
        } catch (error) {
          // Another device removed it after it was read.
          if (
            error instanceof HarnessError &&
            error.code === HARNESS_KEY_CODES.BundleNotFound
          )
            return 'removed'
          throw error
        }
      }
      await enclaveRemoveBundle({
        keyId: resp.key_id,
        keyB64,
        credentialId,
        removalSecretHex: removalSecretHex(secret),
        idempotencyKey: newIdempotencyKey(),
      })
    } finally {
      secret.fill(0)
    }
    return 'removed'
  } catch (error) {
    if (error instanceof PasskeyRemovalNotProvenError) return 'unproven'
    if (classifyTinfoilPasskeyError(error) === 'cancelled') return 'cancelled'
    logError('Failed to delete passkey credential', error, {
      component: 'PasskeyKeyStorage',
      action: 'deletePasskeyCredential',
    })
    return 'failed'
  }
}

export async function getPasskeyCredentialState(): Promise<PasskeyCredentialState> {
  try {
    const current = await enclaveKeyCurrent()
    if (current.key_id && Object.keys(current.bundles).length > 0)
      return 'exists'
    return current.key_id || current.has_data ? 'manual' : 'empty'
  } catch {
    return 'unknown'
  }
}

/**
 * Classify the user's passkey bundle state from the perspective of
 * the current device. The data model already supports many bundles
 * per user (one per WebAuthn credential id), so the right question
 * is not "does any bundle exist?" but "does *this* device have its
 * own bundle?". A user with an Apple passkey on a Mac and Windows
 * Hello on a PC should see "active" on each device and a
 * "set up passkey on this device" prompt when signing in on a new
 * machine. A security key or phone counts on every browser it has
 * unlocked, since the user carries it with them.
 */
export async function getPasskeyDeviceState(
  thisDeviceCredentialIds: string[],
): Promise<PasskeyDeviceState> {
  try {
    const entries = await loadPasskeyCredentials()
    if (entries.length === 0) return 'empty'
    if (entries.some((entry) => thisDeviceCredentialIds.includes(entry.id))) {
      return 'this-device'
    }
    return 'other-device-only'
  } catch {
    return 'unknown'
  }
}

/**
 * Persist the user's passkey-wrapped primary CEK in the enclave.
 * Behavior mirrors the legacy contract the
 * hook expects:
 *
 *  - No remote key yet → register-key with initial_bundle.
 *  - Remote key exists under the SAME primary CEK → add-bundle for
 *    this credential.
 *  - Remote key exists under a DIFFERENT CEK → throw
 *    PasskeyCredentialConflictError so the hook routes the user to
 *    the recovery wizard instead of clobbering.
 *
 * The enclave owns concurrency so there is no client-side rev loop.
 * The returned counters mirror what the enclave reports for the
 * freshly written bundle.
 */
export async function storeEncryptedKeys(
  wrappedKeys: TinfoilWrappedKeyBundle,
  keys: KeyBundle,
  options: StoreEncryptedKeysOptions = {},
): Promise<{ syncVersion: number; bundleVersion: number } | null> {
  try {
    const credentialId = wrappedKeys.primary.credentialId
    const primaryBytes = validateKeyBundle(keys).primary
    const enclaveBundle = tinfoilWrappedKeyBundleToEnclave(wrappedKeys)
    const localKeyId = await deriveTinfoilKeyIdHex(primaryBytes)
    const current = await enclaveKeyCurrent()

    if (!current.key_id) {
      const startingFresh = keys.authorizationMode === 'explicit_start_fresh'
      try {
        await enclaveRegisterKey({
          keyB64: bytesToBase64(primaryBytes),
          ifMatch: startingFresh
            ? requireStartFreshConfirmation(options.startFresh).etag
            : IF_MATCH_SENTINELS.AnyKey,
          // When the controlplane reports un-migrated legacy data
          // (key_id IS NULL rows) but no current key, this CEK is the
          // existing v1 key being adopted into v2, not a brand-new one.
          // Register it as 'recovery' so the cross-key guard allows it
          // (a fresh 'passkey' key is refused over legacy data) and the
          // legacy rows can then re-seal under it. The bundle is still
          // attached, so the key is never stranded without a passkey.
          createdVia:
            keys.authorizationMode === 'explicit_start_fresh'
              ? 'start_fresh'
              : current.has_data
                ? 'recovery'
                : 'passkey',
          idempotencyKey: newIdempotencyKey(),
          initialBundle: enclaveBundle,
        })
      } catch (err) {
        if (startingFresh) throw startFreshRefusal(err)
        if (opensNoStoredData(err))
          throw new KeyOpensNoDataError({ cause: err })
        if (
          err instanceof HarnessError &&
          err.code === HARNESS_KEY_CODES.KeyMismatch
        ) {
          throw new PasskeyCredentialConflictError(
            'Remote key already exists under a different CEK; recover first.',
            { remoteSyncVersion: null, remoteBundleVersion: 0 },
          )
        }
        throw err
      }
      const created = await enclaveKeyCurrent()
      const bundleVersion = created.bundles[credentialId]?.bundle_version ?? 1
      logInfo('Registered initial key + bundle with enclave', {
        component: 'PasskeyKeyStorage',
        action: 'storeEncryptedKeys',
        metadata: { credentialId, bundleVersion },
      })
      return { syncVersion: bundleVersion, bundleVersion }
    }

    if (current.key_id !== localKeyId) {
      if (keys.authorizationMode === 'explicit_start_fresh') {
        // The user has chosen to wipe everything and bind a brand-new
        // CEK. Route through register-key with created_via=start_fresh
        // so the controlplane atomically drops every blob row, returns
        // the v2 attachment ids it removed, and lets the enclave drain
        // those from buckets — all without the cross-key conflict
        // guard firing.
        try {
          await enclaveRegisterKey({
            keyB64: bytesToBase64(primaryBytes),
            ifMatch: requireStartFreshConfirmation(options.startFresh).etag,
            createdVia: 'start_fresh',
            idempotencyKey: newIdempotencyKey(),
            initialBundle: enclaveBundle,
          })
        } catch (err) {
          throw startFreshRefusal(err)
        }
        const created = await enclaveKeyCurrent()
        const bundleVersion = created.bundles[credentialId]?.bundle_version ?? 1
        logInfo('start_fresh wipe + key register completed', {
          component: 'PasskeyKeyStorage',
          action: 'storeEncryptedKeys',
          metadata: { credentialId, bundleVersion },
        })
        return { syncVersion: bundleVersion, bundleVersion }
      }
      throw new PasskeyCredentialConflictError(
        "The remote key does not match this device's CEK. Recover the existing key first.",
        {
          remoteSyncVersion: null,
          remoteBundleVersion:
            current.bundles[credentialId]?.bundle_version ?? 0,
        },
      )
    }

    // A credential the registry holds keeps the bundle it has: sending another
    // would replace it, which the registry refuses besides.
    const registered = current.bundles[credentialId]
    if (registered) {
      const bundleVersion = registered.bundle_version ?? 1
      return { syncVersion: bundleVersion, bundleVersion }
    }

    await enclaveAddBundle({
      keyId: current.key_id,
      keyB64: bytesToBase64(primaryBytes),
      ...enclaveBundle,
      idempotencyKey: newIdempotencyKey(),
    })

    const refreshed = await enclaveKeyCurrent()
    const bundleVersion =
      refreshed.bundles[credentialId]?.bundle_version ??
      (options.knownBundleVersion ?? 0) + 1
    logInfo('Added passkey bundle for current enclave key', {
      component: 'PasskeyKeyStorage',
      action: 'storeEncryptedKeys',
      metadata: { credentialId, bundleVersion },
    })
    return { syncVersion: bundleVersion, bundleVersion }
  } catch (error) {
    if (
      error instanceof PasskeyCredentialConflictError ||
      error instanceof KeyChangedElsewhereError ||
      error instanceof KeyOpensNoDataError
    ) {
      throw error
    }
    logError('Failed to store encrypted keys', error, {
      component: 'PasskeyKeyStorage',
      action: 'storeEncryptedKeys',
    })
    return null
  }
}

export interface RecoveredPasskeyKeyBundle {
  keyBundle: KeyBundle
  credentialId: string
  syncVersion: number | null
  bundleVersion: number
  prfResult?: PRFResult
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  )
}

type RecoveryCandidate = {
  entry: PasskeyCredentialEntry
  wrappedKey: WrappedKey
}

function parseRecoveryCandidate(
  entry: PasskeyCredentialEntry,
): RecoveryCandidate | null {
  try {
    const iv = base64ToUint8Array(entry.iv)
    const encrypted = base64ToUint8Array(entry.encrypted_keys)
    if (iv.length !== AES_GCM_IV_BYTES) return null

    if (encrypted.length === TINFOIL_RAW_WRAPPED_KEY_CIPHERTEXT_BYTES) {
      return {
        entry,
        wrappedKey: tinfoilWrappedKeyFromEnclaveBundle({
          credentialId: entry.id,
          kekIvHex: bytesToHex(iv),
          wrappedKeyHex: bytesToHex(encrypted),
        }),
      }
    }
    return null
  } catch {
    return null
  }
}

async function recoverGenericCandidateFromManagerCache(
  candidates: RecoveryCandidate[],
): Promise<{
  candidate: RecoveryCandidate
  keyBundle: KeyBundle
} | null> {
  const recovered = await passkeyKeyManager.recoverKeyFromCache({
    wrappedKeys: candidates.map((candidate) => candidate.wrappedKey),
  })
  if (!recovered) return null
  const candidate = candidates.find(
    (item) => item.entry.id === recovered.credentialId,
  )
  if (!candidate) return null
  return {
    candidate,
    keyBundle: {
      primary: encryptionService.encodeKeyFromBytes(recovered.key),
      alternatives: [],
    },
  }
}

function recoveryCandidates(entries: PasskeyCredentialEntry[]) {
  return entries
    .map(parseRecoveryCandidate)
    .filter((candidate): candidate is RecoveryCandidate => candidate !== null)
}

export async function recoverLockedPasskey(
  entries: PasskeyCredentialEntry[],
  signal: AbortSignal,
): Promise<Uint8Array | null> {
  const candidates = recoveryCandidates(entries)
  if (!candidates.length) throw new Error('No usable passkey bundle was found.')
  try {
    const recovered = await lockedPasskeyKeyManager.recoverKey({
      wrappedKeys: candidates.map(({ wrappedKey }) => wrappedKey),
      signal,
    })
    return recovered.key
  } catch (cause) {
    if (classifyTinfoilPasskeyError(cause) === 'cancelled') return null
    throw cause
  }
}

export async function recoverPasskeyKeyBundle(
  entries: PasskeyCredentialEntry[],
  options: { cachedOnly?: boolean } = {},
): Promise<RecoveredPasskeyKeyBundle | null> {
  const candidates = recoveryCandidates(entries)
  if (candidates.length === 0) return null

  if (options.cachedOnly) {
    const generic = await recoverGenericCandidateFromManagerCache(candidates)
    if (!generic) return null
    return {
      keyBundle: generic.keyBundle,
      credentialId: generic.candidate.entry.id,
      syncVersion: generic.candidate.entry.sync_version ?? null,
      bundleVersion: generic.candidate.entry.bundle_version ?? 0,
    }
  }

  const evaluated = await evaluateTinfoilCredential(
    candidates.map((candidate) => candidate.entry.id),
  )
  if (!evaluated) return null
  const credentialId = evaluated.credentialId
  const prfResult = evaluated.prfResult
  const candidate = candidates.find((item) => item.entry.id === credentialId)
  if (!candidate) return null

  let keyBundle: KeyBundle | null
  try {
    const key = await passkeyKeyManager.unwrapKeyWithPRFResult({
      wrappedKey: candidate.wrappedKey,
      prfResult,
    })
    keyBundle = {
      primary: encryptionService.encodeKeyFromBytes(key),
      alternatives: [],
    }
  } catch {
    keyBundle = null
  }
  if (!keyBundle) return null
  return {
    keyBundle,
    credentialId,
    syncVersion: candidate.entry.sync_version ?? null,
    bundleVersion: candidate.entry.bundle_version ?? 0,
    prfResult,
  }
}

export async function addWrappedKeyForCurrentKey(input: {
  wrappedKeys: TinfoilWrappedKeyBundle
  cek: Uint8Array
  keyIdHex: string
}): Promise<void> {
  const envelope = tinfoilWrappedKeyBundleToEnclave(input.wrappedKeys)
  await enclaveAddBundle({
    keyId: input.keyIdHex,
    keyB64: bytesToBase64(input.cek),
    ...envelope,
    idempotencyKey: newIdempotencyKey(),
  })
}
