import {
  LOCAL_PASSKEY_CREDENTIAL_ID,
  ROAMING_PASSKEY_CREDENTIAL_IDS,
  SECRET_PASSKEY_PRF_OUTPUT,
  SECURITY_KEY_PASSKEY_CREDENTIAL_IDS,
} from '@/constants/storage-keys'
import { base64ToUint8Array, uint8ArrayToBase64 } from '@/utils/binary-codec'
import {
  createPasskeyKeyManager,
  deriveRemovalSecret,
  PasskeyKeyError,
  removalVerifierHex,
  type CachedPRFResult,
  type CreatedWrappedKey,
  type EvaluatedCredential,
  type PasskeyAttachment,
  type PasskeyCapability,
  type PasskeyKeyProfile,
  type PasskeyKeyStorage,
  type PasskeyUser,
  type RewrappedKey,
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
      authenticatorAttachment: knownAttachment(stored.authenticatorAttachment),
    }
  } catch {
    return null
  }
}

function knownAttachment(value: unknown): PasskeyAttachment | null {
  return value === 'platform' || value === 'cross-platform' ? value : null
}

export const tinfoilPasskeyStorage: PasskeyKeyStorage = {
  loadCachedPRFResult: readCachedPrfResult,
  saveCachedPRFResult(result) {
    try {
      if (typeof localStorage === 'undefined') return
      const stored: LegacyCachedPrfResult = {
        credentialId: result.credentialId,
        prfOutput: uint8ArrayToBase64(result.prfOutput),
        authenticatorAttachment: result.authenticatorAttachment,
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
      localStorage.removeItem(SECURITY_KEY_PASSKEY_CREDENTIAL_IDS)
    } catch {
      // best-effort
    }
  },
}

const passkeyOptions = {
  profile: TINFOIL_PASSKEY_PROFILE,
  relyingPartyName: 'Tinfoil Chat',
  enrollmentAttachment: 'any',
} as const

export const passkeyKeyManager = createPasskeyKeyManager({
  ...passkeyOptions,
  storage: tinfoilPasskeyStorage,
})

// The normal cache is part of the sealed vault. Recovery must not repopulate
// it while the user is still choosing a replacement PIN.
export const lockedPasskeyKeyManager = createPasskeyKeyManager(passkeyOptions)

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

function readCredentialIds(storageKey: string): string[] {
  try {
    if (typeof localStorage === 'undefined') return []
    const raw = localStorage.getItem(storageKey)
    if (!raw) return []
    const stored: unknown = JSON.parse(raw)
    return Array.isArray(stored)
      ? stored.filter((id): id is string => typeof id === 'string')
      : []
  } catch {
    return []
  }
}

function addCredentialId(storageKey: string, credentialId: string): void {
  const credentialIds = readCredentialIds(storageKey)
  if (credentialIds.includes(credentialId)) return
  try {
    localStorage.setItem(
      storageKey,
      JSON.stringify([...credentialIds, credentialId]),
    )
  } catch {
    // best-effort
  }
}

export function getRoamingCredentialIds(): string[] {
  return readCredentialIds(ROAMING_PASSKEY_CREDENTIAL_IDS)
}

function rememberRoamingCredential(result: {
  credentialId: string
  authenticatorAttachment: PasskeyAttachment | null
}): void {
  if (result.authenticatorAttachment === 'platform') return
  addCredentialId(ROAMING_PASSKEY_CREDENTIAL_IDS, result.credentialId)
}

/** The passkeys this browser created that reported being security keys. */
export function getSecurityKeyCredentialIds(): string[] {
  return readCredentialIds(SECURITY_KEY_PASSKEY_CREDENTIAL_IDS)
}

/**
 * Whether the passkey [credentialId] is known to be a security key: this
 * browser created it as one, or a key registry recorded it as one, as
 * [securityKeys] names.
 */
export function isKnownSecurityKey(
  credentialId: string,
  securityKeys: readonly string[],
): boolean {
  return (
    securityKeys.includes(credentialId) ||
    getSecurityKeyCredentialIds().includes(credentialId)
  )
}

/**
 * Wraps [key] with the cached output of a passkey on this device, or of a
 * passkey known to be a security key, as this browser created it or
 * [securityKeys] names it. It returns null where the cached output came from
 * another passkey reached on another device, or from a ceremony that
 * recorded no attachment. A passkey reached from another device can give
 * other output than on its own device, where a key wrapped with it would
 * then not open; a security key gives the same output everywhere.
 */
export function rewrapKeyWithCachedPasskey(input: {
  key: Uint8Array
  securityKeys: readonly string[]
}): Promise<RewrappedKey | null> {
  return passkeyKeyManager.rewrapKeyFromCache({
    key: input.key,
    allowCrossPlatformCredentialIds: [
      ...new Set([...getSecurityKeyCredentialIds(), ...input.securityKeys]),
    ],
  })
}

/**
 * The removal secret of [wrappedKey], which only the passkey's output that
 * opens it derives, read from the output this device cached for that
 * passkey, or else asked of the passkey. Null where the user cancelled;
 * PasskeyRemovalNotProvenError where the passkey gave output that opens
 * nothing, as a passkey on another device can.
 */
export async function removalSecretFor(
  wrappedKey: WrappedKey,
): Promise<Uint8Array | null> {
  const cached = tinfoilPasskeyStorage.loadCachedPRFResult()
  if (cached?.credentialId === wrappedKey.credentialId) {
    try {
      return await deriveRemovalSecret(
        TINFOIL_PASSKEY_PROFILE,
        cached.prfOutput,
        wrappedKey,
      )
    } catch {
      // Output cached before the bundle changed: the passkey is asked.
    }
  }
  const evaluated = await evaluateTinfoilCredential([wrappedKey.credentialId])
  if (!evaluated) return null
  try {
    return await deriveRemovalSecret(
      TINFOIL_PASSKEY_PROFILE,
      evaluated.prfResult.output,
      wrappedKey,
    )
  } catch (error) {
    if (
      error instanceof PasskeyKeyError &&
      error.category === 'operation_failed'
    )
      throw new PasskeyRemovalNotProvenError()
    throw error
  }
}

/**
 * The removal verifier of [wrappedKey], which [prfOutput] opens: what the
 * registry keeps to check the removal secret only that output derives.
 */
export async function removalVerifierFor(
  prfOutput: Uint8Array,
  wrappedKey: WrappedKey,
): Promise<string> {
  const secret = await deriveRemovalSecret(
    TINFOIL_PASSKEY_PROFILE,
    prfOutput,
    wrappedKey,
  )
  try {
    return await removalVerifierHex(secret)
  } finally {
    secret.fill(0)
  }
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
  'unsupported' | 'cancelled' | 'timeout' | 'already_registered' | 'failed'

export function classifyTinfoilPasskeyError(
  error: unknown,
): TinfoilPasskeyErrorKind {
  if (!(error instanceof PasskeyKeyError)) return 'failed'
  if (error.category === 'unsupported') return 'unsupported'
  if (error.category === 'cancelled') return 'cancelled'
  if (error.category === 'timeout') return 'timeout'
  if (error.category === 'already_registered') return 'already_registered'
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
  constructor(
    message = 'That passkey is saved on another device. It can unlock your chats, ' +
      'but only a passkey saved on this device can back them up here.',
  ) {
    super(message)
    this.name = 'PasskeyNotOnThisDeviceError'
  }
}

// The transports of a passkey reached through a phone (hybrid) or held by a
// device (internal), which a security key never reports.
const DEVICE_PASSKEY_TRANSPORTS = ['hybrid', 'internal']

/**
 * Whether a passkey that reported [transports] at its creation is a
 * security key, whose output is the same on every device: it reported some,
 * and none a phone or a device reports. A passkey that reported none could
 * be either.
 */
export function isSecurityKey(transports: readonly string[]): boolean {
  return (
    transports.length > 0 &&
    transports.every(
      (transport) => !DEVICE_PASSKEY_TRANSPORTS.includes(transport),
    )
  )
}

// The authenticator the user picked holds one of the passkeys a creation
// excluded, which is used rather than replaced by another.
export class PasskeyAlreadyRegisteredError extends Error {
  constructor() {
    super('The authenticator already holds a Tinfoil passkey.')
    this.name = 'PasskeyAlreadyRegisteredError'
  }
}

// The passkey the user used to remove a bundle gave output that doesn't open
// it, so nothing proves the removal.
export class PasskeyRemovalNotProvenError extends Error {
  constructor() {
    super("The passkey's output doesn't open the bundle it would remove.")
    this.name = 'PasskeyRemovalNotProvenError'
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
  if (kind === 'already_registered') throw new PasskeyAlreadyRegisteredError()
  throw error
}

export async function createAndWrapTinfoilKey(input: {
  user: PasskeyUser
  key: Uint8Array
  // The passkeys the user holds already, which an authenticator holding one
  // refuses to create another beside.
  excludeCredentialIds: string[]
}): Promise<CreatedWrappedKey | null> {
  let created: CreatedWrappedKey
  try {
    created = await passkeyKeyManager.createAndWrapKey(input)
  } catch (error) {
    if (classifyTinfoilPasskeyError(error) === 'cancelled') return null
    throwMappedPasskeyError(error)
  }
  // A passkey created on a phone over its QR code can give other output
  // there later than at its creation, where a key wrapped now would not
  // open; only this device's own passkey, or a security key, backs up.
  if (
    created.authenticatorAttachment !== 'platform' &&
    !isSecurityKey(created.transports)
  )
    throw new PasskeyNotOnThisDeviceError(
      "That passkey was saved on another device, so it can't back up your " +
        'chats here. Save it on this device or on a security key instead.',
    )
  rememberRoamingCredential(created)
  if (isSecurityKey(created.transports))
    addCredentialId(SECURITY_KEY_PASSKEY_CREDENTIAL_IDS, created.credentialId)
  return created
}

export async function evaluateTinfoilCredential(
  credentialIds: string[],
): Promise<EvaluatedCredential | null> {
  try {
    const evaluated = await passkeyKeyManager.evaluateCredential({
      credentialIds,
    })
    rememberRoamingCredential(evaluated)
    return evaluated
  } catch (error) {
    if (classifyTinfoilPasskeyError(error) === 'cancelled') return null
    throwMappedPasskeyError(error)
  }
}
