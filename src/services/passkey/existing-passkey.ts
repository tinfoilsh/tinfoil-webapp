import type { PasskeyUser, PRFResult, WrappedKey } from '@tinfoilsh/passkey-kit'
import { keyCurrent, type KeyCurrentResponse } from '../harness/keys'
import { ROUTES } from '../harness/protocol'
import { harnessAPI } from '../harness/runtime'
import { currentWorkspace, refreshWorkspaces } from '../workspaces'
import {
  createAndWrapTinfoilKey,
  evaluateTinfoilCredential,
  passkeyKeyManager,
  PasskeyNotOnThisDeviceError,
  rewrapKeyWithThisDevicesPasskey,
} from './kit'
import { getThisDevicePasskeyCredentialIds } from './local-passkey-credential'

export interface PasskeyWrappedKey {
  credentialId: string
  wrappedKey: WrappedKey
  // The passkey's output, when the passkey was asked for it to wrap the key.
  prfResult?: PRFResult
}

// The passkey a backup wraps its key with: a new one, or one the user
// holds, as the key registries name them and this device used them.
export type PasskeyChoice =
  | { create: true }
  | { create: false; registered: string[]; candidates: string[] }

// The passkeys another workspace's key registry names, read through a client
// of that workspace.
async function registeredIn(org: string | null): Promise<string[]> {
  const api = harnessAPI()
  const client = api.client.forWorkspace(org)
  try {
    const current = await client.post<KeyCurrentResponse>(
      ROUTES.keysCurrent,
      {},
      api.lifetime.signal,
    )
    return Object.keys(current.bundles ?? {})
  } finally {
    client.dispose()
  }
}

// Chooses the passkey a backup in the current workspace wraps its key with.
// A user holds one Tinfoil passkey: a second with the same user handle
// replaces the first on a synced authenticator, and no key wrapped with the
// first opens again. So once the user has organization workspaces, every
// workspace's registry is read, the current one's, the personal one's and
// each seat's, active or not, and a passkey is created only when none of
// them nor this device knows one. The choice is made before the user starts
// a backup, so the passkey prompt does not wait on the network. A list of
// seats or a registry that cannot be read fails the choice rather than risk
// a second passkey.
export async function choosePasskey(): Promise<PasskeyChoice> {
  const seats = await refreshWorkspaces()
  const current = currentWorkspace()?.org ?? null
  // A user without organization workspaces has a passkey created, as before
  // workspaces.
  if (!current && !seats.length) return { create: true }
  const others = [
    ...(current ? [null] : []),
    ...seats.map(({ org }) => org).filter((org) => org !== current),
  ]
  const reads = await Promise.allSettled([
    keyCurrent(harnessAPI().lifetime.signal).then(({ bundles }) =>
      Object.keys(bundles),
    ),
    ...others.map(registeredIn),
  ])
  const registered = new Set(
    reads.flatMap((read) => (read.status === 'fulfilled' ? read.value : [])),
  )
  const candidates = new Set([
    ...registered,
    ...getThisDevicePasskeyCredentialIds(),
  ])
  if (candidates.size)
    return {
      create: false,
      registered: [...registered],
      candidates: [...candidates],
    }
  const failure = reads.find((read) => read.status === 'rejected')
  if (failure) throw failure.reason
  return { create: true }
}

// Wraps a content key for a passkey backup with the passkey chosen for it.
// The passkey this device last used wraps it without asking, once a
// registry names it: a passkey removed from its authenticator stays cached.
export async function wrapKeyWithTinfoilPasskey(
  input: { user: PasskeyUser; key: Uint8Array },
  choice: PasskeyChoice,
): Promise<PasskeyWrappedKey | null> {
  if (choice.create) return createAndWrapTinfoilKey(input)
  const cached = await rewrapKeyWithThisDevicesPasskey({ key: input.key })
  if (cached && choice.registered.includes(cached.credentialId))
    return { credentialId: cached.credentialId, wrappedKey: cached }
  const evaluated = await evaluateTinfoilCredential(choice.candidates)
  if (!evaluated) return null
  // A passkey reached from another device only unlocks: its output there can
  // differ from its output on its own device, where the key would not open.
  if (evaluated.authenticatorAttachment !== 'platform')
    throw new PasskeyNotOnThisDeviceError()
  return {
    credentialId: evaluated.credentialId,
    prfResult: evaluated.prfResult,
    wrappedKey: await passkeyKeyManager.wrapKeyWithPRFResult({
      keyMaterial: input.key,
      credentialId: evaluated.credentialId,
      prfResult: evaluated.prfResult,
    }),
  }
}
