import type { PasskeyUser, PRFResult, WrappedKey } from '@tinfoilsh/passkey-kit'
import {
  keyCurrent,
  type KeyCurrentBundle,
  type KeyCurrentResponse,
  type PasskeyDetails,
} from '../harness/keys'
import { ROUTES } from '../harness/protocol'
import { harnessAPI } from '../harness/runtime'
import { currentWorkspace, refreshWorkspaces } from '../workspaces'
import {
  createAndWrapTinfoilKey,
  evaluateTinfoilCredential,
  isKnownSecurityKey,
  isSecurityKey,
  PasskeyAlreadyRegisteredError,
  passkeyKeyManager,
  PasskeyNotOnThisDeviceError,
  removalVerifierFor,
  rewrapKeyWithCachedPasskey,
} from './kit'
import { getThisDevicePasskeyCredentialIds } from './local-passkey-credential'

export interface PasskeyWrappedKey {
  credentialId: string
  wrappedKey: WrappedKey
  // The passkey's output, when the passkey was asked for it to wrap the key.
  prfResult?: PRFResult
  // The verifier of the removal secret the passkey's output derives for
  // [wrappedKey], which the registry keeps with its bundle.
  removalVerifierHex: string
  // What a passkey just created reported.
  passkey?: PasskeyDetails
}

// The passkey a backup wraps its key with: a new one, which no authenticator
// holding one of the passkeys the user holds already creates, or one the
// user holds, as the key registries name them and this device used them.
// Either way, the passkeys the registries record as security keys.
export type PasskeyChoice = { securityKeys: string[] } & (
  | { create: true; excluded: string[] }
  | { create: false; registered: string[]; candidates: string[] }
)

// The bundles another workspace's key registry holds, read through a client
// of that workspace.
async function registeredIn(org: string | null): Promise<KeyCurrentBundle[]> {
  const api = harnessAPI()
  const client = api.client.forWorkspace(org)
  try {
    const current = await client.post<KeyCurrentResponse>(
      ROUTES.keysCurrent,
      {},
      api.lifetime.signal,
    )
    return Object.values(current.bundles ?? {})
  } finally {
    client.dispose()
  }
}

// Chooses the passkey a backup in the current workspace wraps its key with.
// A user holds one Tinfoil passkey: a second with the same user handle
// replaces the first on a synced authenticator, and no key wrapped with the
// first opens again. So every workspace's registry is read, the current
// one's, the personal one's and each seat's, active or not, and a passkey is
// created excluding every passkey they and this device know, which an
// authenticator holding one refuses. Once the user has organization
// workspaces, a passkey is created only when none of them nor this device
// knows one. The choice is made before the user starts a backup, so the
// passkey prompt does not wait on the network. A list of seats or a registry
// that cannot be read fails the choice rather than risk a second passkey.
export async function choosePasskey(): Promise<PasskeyChoice> {
  const seats = await refreshWorkspaces()
  const current = currentWorkspace()?.org ?? null
  const others = [
    ...(current ? [null] : []),
    ...seats.map(({ org }) => org).filter((org) => org !== current),
  ]
  const reads = await Promise.allSettled([
    keyCurrent(harnessAPI().lifetime.signal).then(({ bundles }) =>
      Object.values(bundles),
    ),
    ...others.map(registeredIn),
  ])
  const bundles = reads.flatMap((read) =>
    read.status === 'fulfilled' ? read.value : [],
  )
  const registered = new Set(bundles.map((bundle) => bundle.credential_id))
  const securityKeys = [
    ...new Set(
      bundles
        .filter((bundle) => isSecurityKey(bundle.transports ?? []))
        .map((bundle) => bundle.credential_id),
    ),
  ]
  const candidates = new Set([
    ...registered,
    ...getThisDevicePasskeyCredentialIds(),
  ])
  const failure = reads.find((read) => read.status === 'rejected')
  // A user without organization workspaces has a passkey created, as before
  // workspaces, unless one they hold already is on the authenticator.
  const seated = current !== null || seats.length > 0
  if (seated && candidates.size)
    return {
      create: false,
      registered: [...registered],
      candidates: [...candidates],
      securityKeys,
    }
  if (failure) throw failure.reason
  return { create: true, excluded: [...candidates], securityKeys }
}

// Wraps a content key for a passkey backup with the passkey chosen for it.
// The passkey this device last used wraps it without asking, once a
// registry names it: a passkey removed from its authenticator stays cached.
// An authenticator that refuses to create a passkey, as it holds one the
// user has, is asked for that one instead.
export async function wrapKeyWithTinfoilPasskey(
  input: { user: PasskeyUser; key: Uint8Array },
  choice: PasskeyChoice,
): Promise<PasskeyWrappedKey | null> {
  if (choice.create) {
    try {
      const created = await createAndWrapTinfoilKey({
        ...input,
        excludeCredentialIds: choice.excluded,
      })
      return (
        created && {
          credentialId: created.credentialId,
          wrappedKey: created.wrappedKey,
          removalVerifierHex: created.removalVerifierHex,
          passkey: {
            aaguid: created.aaguid,
            authenticatorAttachment: created.authenticatorAttachment,
            transports: created.transports,
          },
        }
      )
    } catch (error) {
      if (!(error instanceof PasskeyAlreadyRegisteredError)) throw error
      return wrapWithHeldPasskey(
        input.key,
        choice.excluded,
        choice.securityKeys,
      )
    }
  }
  const cached = await rewrapKeyWithCachedPasskey({
    key: input.key,
    securityKeys: choice.securityKeys,
  })
  if (cached && choice.registered.includes(cached.wrappedKey.credentialId))
    return { credentialId: cached.wrappedKey.credentialId, ...cached }
  return wrapWithHeldPasskey(input.key, choice.candidates, choice.securityKeys)
}

// Wraps [key] with the passkey the user picks among [candidates], the ones
// they hold, of which the registries record [securityKeys] as security keys.
async function wrapWithHeldPasskey(
  key: Uint8Array,
  candidates: string[],
  securityKeys: string[],
): Promise<PasskeyWrappedKey | null> {
  const evaluated = await evaluateTinfoilCredential(candidates)
  if (!evaluated) return null
  // A passkey reached from another device only unlocks: its output there can
  // differ from its output on its own device, where the key would not open.
  // A security key's is the same everywhere.
  if (
    evaluated.authenticatorAttachment !== 'platform' &&
    !isKnownSecurityKey(evaluated.credentialId, securityKeys)
  )
    throw new PasskeyNotOnThisDeviceError()
  const wrappedKey = await passkeyKeyManager.wrapKeyWithPRFResult({
    keyMaterial: key,
    credentialId: evaluated.credentialId,
    prfResult: evaluated.prfResult,
  })
  return {
    credentialId: evaluated.credentialId,
    prfResult: evaluated.prfResult,
    wrappedKey,
    removalVerifierHex: await removalVerifierFor(
      evaluated.prfResult.output,
      wrappedKey,
    ),
  }
}
