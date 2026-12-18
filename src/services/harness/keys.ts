import { base64ToUint8Array, uint8ArrayToBase64 } from '@/utils/binary-codec'
import { ROUTES, type HarnessRoute } from './protocol'
import { harnessAPI } from './runtime'
import type { KeyOrigin } from './types'
export interface OKResponse {
  ok: boolean
}
const bytesToB64 = uint8ArrayToBase64
const b64ToBytes = base64ToUint8Array
const keyClient = {
  post: <T>(path: HarnessRoute, body: object, signal?: AbortSignal) =>
    harnessAPI().post<T>(path, body, { signal, keyless: true }),
}
export interface KeyRegisterBundleInput {
  credentialId: string
  /** AES-GCM IV, hex. */
  kekIvHex: string
  /** Wrapped CEK, hex. */
  encryptedKeysHex: string
  /**
   * SHA-256 of the bundle's removal secret, lowercase hex, which only the
   * passkey's output derives, so that only the passkey removes the bundle.
   */
  removalVerifierHex?: string
  /** What the passkey reported when it was created, for a new passkey. */
  passkey?: PasskeyDetails
}

/** What a passkey reported when it was created, which the registry shows. */
export interface PasskeyDetails {
  /** The authenticator's model, or null where it disclosed none. */
  aaguid: string | null
  authenticatorAttachment: 'platform' | 'cross-platform' | null
  /** WebAuthn transport names, or none where the browser reported none. */
  transports: string[]
}

// The transport names the registry accepts. A list with any other name is
// sent as none: dropping only that name could make a phone's passkey look
// like a security key.
const WEBAUTHN_TRANSPORTS = [
  'usb',
  'nfc',
  'ble',
  'smart-card',
  'hybrid',
  'internal',
]

// The wire body of a bundle the registry stores, with the verifier and the
// passkey's details where known.
function bundleBody(input: KeyRegisterBundleInput): Record<string, unknown> {
  const body: Record<string, unknown> = {
    credential_id: input.credentialId,
    kek_iv: input.kekIvHex,
    encrypted_keys: input.encryptedKeysHex,
  }
  if (input.removalVerifierHex) body.removal_verifier = input.removalVerifierHex
  const passkey = input.passkey
  if (!passkey) return body
  if (passkey.aaguid) body.aaguid = passkey.aaguid
  if (passkey.authenticatorAttachment)
    body.authenticator_attachment = passkey.authenticatorAttachment
  const { transports } = passkey
  if (
    transports.length > 0 &&
    new Set(transports).size === transports.length &&
    transports.every((transport) => WEBAUTHN_TRANSPORTS.includes(transport))
  )
    body.transports = transports
  return body
}

export interface KeyRegisterRequest {
  /** Base64 raw 32-byte CEK. */
  keyB64: string
  /**
   * Equivalent of If-Match for the user_keys row: its etag, or '*'
   * (IF_MATCH_SENTINELS.AnyKey) while the account has no key.
   */
  ifMatch: string
  /**
   * Origin label persisted on `user_keys.created_via`. The enclave
   * accepts only the four values listed here (see
   * `internal/server/ops.go::RegisterKey`).
   */
  createdVia: 'passkey' | 'manual' | 'recovery' | 'start_fresh'
  idempotencyKey: string
  /** Optional initial passkey bundle to register alongside the key. */
  initialBundle?: KeyRegisterBundleInput
}

export interface KeyRegisterResponse {
  ok: true
  key_id: string
}

export interface AddBundleRequest extends KeyRegisterBundleInput {
  keyId: string
  keyB64: string
  /** Client-generated idempotency key, e.g. `newIdempotencyKey()`. */
  idempotencyKey: string
}

export interface AttachVerifierRequest {
  keyId: string
  keyB64: string
  /** The stored bundle's credential id, IV and wrapped key, as read. */
  credentialId: string
  kekIvHex: string
  encryptedKeysHex: string
  /** The verifier of the removal secret the bundle's passkey derives. */
  removalVerifierHex: string
  /** Client-generated idempotency key, e.g. `newIdempotencyKey()`. */
  idempotencyKey: string
}

export interface RemoveBundleRequest {
  keyId: string
  keyB64: string
  credentialId: string
  /**
   * The bundle's removal secret, lowercase hex, whose SHA-256 the registry
   * checks against the bundle's verifier.
   */
  removalSecretHex: string
  /** Client-generated idempotency key, e.g. `newIdempotencyKey()`. */
  idempotencyKey: string
}

/**
 * Bundle entry shape returned by /v1/key/current. Mirrors the
 * controlplane `user_key_bundles` row layout (kek_iv + encrypted_keys
 * are hex strings on the wire).
 */
export interface KeyCurrentBundle {
  credential_id: string
  kek_iv: string
  encrypted_keys: string
  bundle_version?: number
  created_at?: string
  updated_at?: string
  /**
   * The WebAuthn transports the passkey reported when it was created.
   * Absent where none were recorded, or the registry records none yet.
   */
  transports?: string[]
  /**
   * Whether the bundle has a removal verifier, without which nothing
   * removes it. Absent while the registry records none.
   */
  has_removal_verifier?: boolean
}

export interface KeyCurrentResponse {
  /** Hex-encoded current KeyID, or null if the user has no key yet. */
  key_id: string | null
  /**
   * Opaque etag the controlplane uses to gate concurrent register-key
   * mutations. Pass this back as `if_match` when rotating or running
   * the start-fresh wipe. Empty string when the user has no key yet.
   */
  etag?: string
  /** Map of credential_id → bundle body. Empty when key_id is null. */
  bundles: Record<string, KeyCurrentBundle>
  created_via?: KeyOrigin
  created_at?: string
  /**
   * Whether the user owns encrypted blobs not sealed under the reported
   * key. When `key_id` is null this means legacy (key_id IS NULL) data
   * exists, so the client should route to recovery rather than offering
   * first-time setup. Absent on older enclaves (treated as false).
   */
  has_data?: boolean
}

export async function registerKey(
  req: KeyRegisterRequest,
): Promise<KeyRegisterResponse> {
  const client = keyClient
  const body: Record<string, unknown> = {
    key: req.keyB64,
    if_match: req.ifMatch,
    created_via: req.createdVia,
    idempotency_key: req.idempotencyKey,
  }
  if (req.initialBundle) body.initial_bundle = bundleBody(req.initialBundle)
  return client.post<KeyRegisterResponse>(ROUTES.keysRegister, body)
}

export async function addBundle(req: AddBundleRequest): Promise<OKResponse> {
  const client = keyClient
  return client.post<OKResponse>(ROUTES.keysAddBundle, {
    key_id: req.keyId,
    key: req.keyB64,
    ...bundleBody(req),
    idempotency_key: req.idempotencyKey,
  })
}

/**
 * Give the stored bundle, sent again byte for byte, its removal verifier,
 * once its passkey opened it. It never stores a bundle: one the key no
 * longer has is refused with BUNDLE_NOT_FOUND, and one that differs or
 * keeps another verifier with BUNDLE_EXISTS.
 */
export async function attachBundleVerifier(
  req: AttachVerifierRequest,
): Promise<OKResponse> {
  const client = keyClient
  return client.post<OKResponse>(ROUTES.keysAddBundle, {
    key_id: req.keyId,
    key: req.keyB64,
    credential_id: req.credentialId,
    kek_iv: req.kekIvHex,
    encrypted_keys: req.encryptedKeysHex,
    removal_verifier: req.removalVerifierHex,
    attach_verifier_only: true,
    idempotency_key: req.idempotencyKey,
  })
}

/**
 * Revoke a passkey bundle from the current key. Maps to
 * DELETE /api/keys/:keyId/bundles/:credentialId on the controlplane.
 */
export async function removeBundle(
  req: RemoveBundleRequest,
): Promise<OKResponse> {
  const client = keyClient
  return client.post<OKResponse>(ROUTES.keysRemoveBundle, {
    key_id: req.keyId,
    key: req.keyB64,
    credential_id: req.credentialId,
    removal_secret: req.removalSecretHex,
    idempotency_key: req.idempotencyKey,
  })
}

/**
 * Fetch the current key id and the full set of passkey bundles
 * registered for the authenticated user. The harness answers with
 * `key_id: null` while the user has no key yet; any refusal, including
 * a 404, throws.
 */
export async function keyCurrent(
  signal?: AbortSignal,
): Promise<KeyCurrentResponse> {
  signal?.throwIfAborted()
  const client = keyClient
  const resp = await client.post<KeyCurrentResponse>(
    ROUTES.keysCurrent,
    {},
    signal,
  )
  // The server is a Go service; a nil bundle map marshals to JSON
  // null. Normalize so callers can Object.values/index the map
  // without crashing on edge shapes (e.g. a key registered via
  // migrate-all bootstrap before any bundle exists).
  return { ...resp, key_id: resp.key_id ?? null, bundles: resp.bundles ?? {} }
}

export function hexToB64(hex: string): string {
  if (hex.length === 0) throw new Error('sync-api: empty hex')
  if (hex.length % 2 !== 0) throw new Error('sync-api: odd-length hex')
  // `parseInt` accepts non-hex characters (returning NaN) and
  // assigning NaN to a Uint8Array cell silently coerces to 0. Without
  // this guard a CEK string containing any non-hex char would be
  // converted to a zero-byte buffer and used to encrypt user data
  // under what is effectively a known constant key.
  if (!/^[0-9a-fA-F]+$/.test(hex)) {
    throw new Error('sync-api: invalid hex')
  }
  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.substr(i * 2, 2), 16)
  }
  return bytesToB64(bytes)
}

export function bytesToBase64(b: Uint8Array): string {
  return bytesToB64(b)
}

export function base64ToBytes(s: string): Uint8Array {
  return b64ToBytes(s)
}

/**
 * Mint a fresh idempotency key for one logical enclave write. The key
 * MUST be reused across every HTTP retry of the same logical write
 * (§9.6 R1) and refreshed when the caller has a new logical write to
 * perform. Format is 32 lowercase hex characters — a UUID-equivalent
 * 128 bits drawn from `crypto.getRandomValues`.
 */
export function newIdempotencyKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0')
  }
  return out
}
