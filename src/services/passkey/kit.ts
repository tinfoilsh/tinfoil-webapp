import {
  LOCAL_PASSKEY_CREDENTIAL_ID,
  ROAMING_PASSKEY_CREDENTIAL_IDS,
  SECRET_PASSKEY_PRF_OUTPUT,
} from '@/constants/storage-keys'
import { base64ToUint8Array, uint8ArrayToBase64 } from '@/utils/binary-codec'
import {
  createPasskeyKeyManager,
  PasskeyKeyError,
  type CachedPRFResult,
  type EvaluatedCredential,
  type PasskeyAttachment,
  type PasskeyCapability,
  type PasskeyKeyProfile,
  type PasskeyKeyStorage,
  type PasskeyUser,
  type WrappedKey,
} from '@tinfoilsh/passkey-kit'

const textEncoder = new TextEncoder()

const relyingPartyId =
  typeof window !== 'undefined' && window.location.hostname === 'localhost'
    ? 'localhost'
    : 'tinfoil.sh'

export const TINFOIL_PASSKEY_PROFILE: PasskeyKeyProfile = {
  version: 1,
  relyingPartyId,
  prfSalt: textEncoder.encode('tinfoil-chat-key-encryption'),
  hkdfInfo: textEncoder.encode('tinfoil-chat-kek-v1'),
}

interface LegacyCachedPrfResult {
  credentialId: string
  prfOutput: string
  // How the passkey that gave the output was reached, recorded after its
  // ceremony; missing counts as unknown.
  authenticatorAttachment?: PasskeyAttachment | null
}

function readCachedPrfResult(): CachedPRFResult | null {
  try {
    if (typeof localStorage === 'undefined') return null
    const raw = localStorage.getItem(SECRET_PASSKEY_PRF_OUTPUT)
    if (!raw) return null
    const stored = JSON.parse(raw) as LegacyCachedPrfResult
    return {
      profile: TINFOIL_PASSKEY_PROFILE,
      credentialId: stored.credentialId,
      prfOutput: base64ToUint8Array(stored.prfOutput),
    }
  } catch {
    return null
  }
}

export const tinfoilPasskeyStorage: PasskeyKeyStorage = {
  loadCachedPRFResult: readCachedPrfResult,
  saveCachedPRFResult(result) {
    try {
      if (typeof localStorage === 'undefined') return
      const stored: LegacyCachedPrfResult = {
        credentialId: result.credentialId,
        prfOutput: uint8ArrayToBase64(result.prfOutput),
      }
      localStorage.setItem(SECRET_PASSKEY_PRF_OUTPUT, JSON.stringify(stored))
    } catch {
      // best-effort
    }
  },
  loadLocalCredentialId() {
    try {
      if (typeof localStorage === 'undefined') return null
      return localStorage.getItem(LOCAL_PASSKEY_CREDENTIAL_ID)
    } catch {
      return null
    }
  },
  saveLocalCredentialId(credentialId) {
    try {
      if (typeof localStorage === 'undefined') return
      localStorage.setItem(LOCAL_PASSKEY_CREDENTIAL_ID, credentialId)
    } catch {
      // best-effort
    }
  },
  clear() {
    try {
      if (typeof localStorage === 'undefined') return
      localStorage.removeItem(SECRET_PASSKEY_PRF_OUTPUT)
      localStorage.removeItem(LOCAL_PASSKEY_CREDENTIAL_ID)
      localStorage.removeItem(ROAMING_PASSKEY_CREDENTIAL_IDS)
    } catch {
      // best-effort
    }
  },
}

export const passkeyKeyManager = createPasskeyKeyManager({
  profile: TINFOIL_PASSKEY_PROFILE,
  relyingPartyName: 'Tinfoil Chat',
  storage: tinfoilPasskeyStorage,
  enrollmentAttachment: 'any',
})

let capabilityPromise: Promise<PasskeyCapability> | null = null

export function getPasskeyCapability(): Promise<PasskeyCapability> {
  if (!capabilityPromise) {
    const request = passkeyKeyManager.capability({ operation: 'enroll' })
    const cached = request.catch((error) => {
      if (capabilityPromise === cached) capabilityPromise = null
      throw error
    })
    capabilityPromise = cached
  }
  return capabilityPromise
}

export function resetPasskeyCapabilityCache(): void {
  capabilityPromise = null
}

export function getLocalCredentialId(): string | null {
  return tinfoilPasskeyStorage.loadLocalCredentialId()
}

export function setLocalCredentialId(credentialId: string): void {
  tinfoilPasskeyStorage.saveLocalCredentialId(credentialId)
}

export function getRoamingCredentialIds(): string[] {
  try {
    if (typeof localStorage === 'undefined') return []
    const raw = localStorage.getItem(ROAMING_PASSKEY_CREDENTIAL_IDS)
    if (!raw) return []
    const stored: unknown = JSON.parse(raw)
    return Array.isArray(stored)
      ? stored.filter((id): id is string => typeof id === 'string')
      : []
  } catch {
    return []
  }
}

function rememberRoamingCredential(result: {
  credentialId: string
  authenticatorAttachment: PasskeyAttachment | null
}): void {
  if (result.authenticatorAttachment === 'platform') return
  const credentialIds = getRoamingCredentialIds()
  if (credentialIds.includes(result.credentialId)) return
  try {
    localStorage.setItem(
      ROAMING_PASSKEY_CREDENTIAL_IDS,
      JSON.stringify([...credentialIds, result.credentialId]),
    )
  } catch {
    // best-effort
  }
}

// Records, beside the output the kit cached in the ceremony that just ended,
// how that ceremony reached its passkey. A later ceremony's output replaces
// the record with it.
function recordCachedAttachment(result: {
  credentialId: string
  authenticatorAttachment: PasskeyAttachment | null
}): void {
  try {
    if (typeof localStorage === 'undefined') return
    const raw = localStorage.getItem(SECRET_PASSKEY_PRF_OUTPUT)
    if (!raw) return
    const stored = JSON.parse(raw) as LegacyCachedPrfResult
    if (stored.credentialId !== result.credentialId) return
    const recorded: LegacyCachedPrfResult = {
      ...stored,
      authenticatorAttachment: result.authenticatorAttachment,
    }
    localStorage.setItem(SECRET_PASSKEY_PRF_OUTPUT, JSON.stringify(recorded))
  } catch {
    // best-effort
  }
}

function cachedAttachment(): {
  credentialId: string
  authenticatorAttachment: PasskeyAttachment | null
} | null {
  try {
    if (typeof localStorage === 'undefined') return null
    const raw = localStorage.getItem(SECRET_PASSKEY_PRF_OUTPUT)
    if (!raw) return null
    const stored = JSON.parse(raw) as LegacyCachedPrfResult
    return {
      credentialId: stored.credentialId,
      authenticatorAttachment: stored.authenticatorAttachment ?? null,
    }
  } catch {
    return null
  }
}

/**
 * Wraps [key] with the cached output of a passkey on this device, or returns
 * null where the cached output came from a passkey reached on another
 * device, or from a ceremony that recorded no attachment. A passkey reached
 * from another device can give other output than on its own device, where a
 * key wrapped with it would then not open.
 */
export async function rewrapKeyWithThisDevicesPasskey(input: {
  key: Uint8Array
}): Promise<WrappedKey | null> {
  const cached = cachedAttachment()
  if (cached?.authenticatorAttachment !== 'platform') return null
  const wrapped = await passkeyKeyManager.rewrapKeyFromCache(input)
  return wrapped?.credentialId === cached.credentialId ? wrapped : null
}

export function tinfoilWrappedKeyFromEnclaveBundle(input: {
  credentialId: string
  kekIvHex: string
  wrappedKeyHex: string
}): WrappedKey {
  return {
    profile: TINFOIL_PASSKEY_PROFILE,
    credentialId: input.credentialId,
    kekIvHex: input.kekIvHex,
    wrappedKeyHex: input.wrappedKeyHex,
  }
}

export type TinfoilPasskeyErrorKind =
  'unsupported' | 'cancelled' | 'timeout' | 'failed'

export function classifyTinfoilPasskeyError(
  error: unknown,
): TinfoilPasskeyErrorKind {
  if (!(error instanceof PasskeyKeyError)) return 'failed'
  if (error.category === 'unsupported') return 'unsupported'
  if (error.category === 'cancelled') return 'cancelled'
  if (error.category === 'timeout') return 'timeout'
  return 'failed'
}

export class PrfNotSupportedError extends Error {
  constructor() {
    super(
      "Your passkey provider doesn't support the security features required by Tinfoil. " +
        "Try using iCloud Keychain, Chrome's built-in passkey manager, the Passwords app in your device settings, " +
        'or a recent security key such as a YubiKey 5.',
    )
    this.name = 'PrfNotSupportedError'
  }
}

export class PasskeyNotOnThisDeviceError extends Error {
  constructor() {
    super(
      'That passkey is saved on another device. It can unlock your chats, ' +
        'but only a passkey saved on this device can back them up here.',
    )
    this.name = 'PasskeyNotOnThisDeviceError'
  }
}

export class PasskeyTimeoutError extends Error {
  constructor() {
    super('The passkey operation timed out. Please try again.')
    this.name = 'PasskeyTimeoutError'
  }
}

/**
 * What a passkey setup that failed for a reason the user can act on says,
 * or null for any other failure.
 */
export function describePasskeySetupFailure(error: unknown): {
  title: string
  description: string
} | null {
  if (error instanceof PrfNotSupportedError) {
    return {
      title: 'Passkey Provider Not Supported',
      description: error.message,
    }
  }
  if (error instanceof PasskeyTimeoutError) {
    return { title: 'Passkey Setup Timed Out', description: error.message }
  }
  if (error instanceof PasskeyNotOnThisDeviceError) {
    return { title: 'Use a Passkey on This Device', description: error.message }
  }
  return null
}

function throwMappedPasskeyError(error: unknown): never {
  const kind = classifyTinfoilPasskeyError(error)
  if (kind === 'unsupported') throw new PrfNotSupportedError()
  if (kind === 'timeout') throw new PasskeyTimeoutError()
  throw error
}

export async function createAndWrapTinfoilKey(input: {
  user: PasskeyUser
  key: Uint8Array
}): Promise<{ credentialId: string; wrappedKey: WrappedKey } | null> {
  try {
    const created = await passkeyKeyManager.createAndWrapKey(input)
    rememberRoamingCredential(created)
    recordCachedAttachment(created)
    return created
  } catch (error) {
    if (classifyTinfoilPasskeyError(error) === 'cancelled') return null
    throwMappedPasskeyError(error)
  }
}

export async function evaluateTinfoilCredential(
  credentialIds: string[],
): Promise<EvaluatedCredential | null> {
  try {
    const evaluated = await passkeyKeyManager.evaluateCredential({
      credentialIds,
    })
    rememberRoamingCredential(evaluated)
    recordCachedAttachment(evaluated)
    return evaluated
  } catch (error) {
    if (classifyTinfoilPasskeyError(error) === 'cancelled') return null
    throwMappedPasskeyError(error)
  }
}
