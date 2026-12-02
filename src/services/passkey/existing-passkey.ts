import type { PasskeyUser, PRFResult, WrappedKey } from '@tinfoilsh/passkey-kit'
import type { KeyCurrentResponse } from '../harness/keys'
import { ROUTES } from '../harness/protocol'
import { harnessAPI } from '../harness/runtime'
import { currentWorkspace, refreshWorkspaces } from '../workspaces'
import {
  createAndWrapTinfoilKey,
  evaluateTinfoilCredential,
  passkeyKeyManager,
} from './kit'
import { getThisDevicePasskeyCredentialIds } from './local-passkey-credential'

export interface PasskeyWrappedKey {
  credentialId: string
  wrappedKey: WrappedKey
  // The passkey's output, when the passkey was asked for it to wrap the key.
  prfResult?: PRFResult
}

// The user's other workspaces, whose key registries name the passkeys their
// keys are wrapped with: the personal one, from an organization's, and from
// the personal one each organization where the user holds an active seat.
// Without the list of seats, the personal workspace knows of none.
async function otherWorkspaces(): Promise<(string | null)[]> {
  if (currentWorkspace()) return [null]
  const workspaces = await refreshWorkspaces().catch(() => [])
  return workspaces.filter(({ active }) => active).map(({ org }) => org)
}

// The passkeys a workspace's key registry names.
async function registeredCredentialIds(org: string | null) {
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

// Wraps a content key for a passkey backup. A user holds one Tinfoil passkey:
// a second with the same user handle replaces the first on a synced
// authenticator, and no key wrapped with the first opens again. So a user
// with more than one workspace has a key wrapped with the passkey this
// device last used, or one the other workspaces' registries name, and a
// passkey is created only when the user has none. A registry that cannot be
// read fails the backup rather than risk a second passkey.
export async function wrapKeyWithTinfoilPasskey(input: {
  user: PasskeyUser
  key: Uint8Array
}): Promise<PasskeyWrappedKey | null> {
  const others = await otherWorkspaces()
  if (!others.length) return createAndWrapTinfoilKey(input)
  const cached = await passkeyKeyManager.rewrapKeyFromCache({ key: input.key })
  if (cached) return { credentialId: cached.credentialId, wrappedKey: cached }
  const credentialIds = new Set(getThisDevicePasskeyCredentialIds())
  for (const org of others)
    for (const id of await registeredCredentialIds(org)) credentialIds.add(id)
  if (!credentialIds.size) return createAndWrapTinfoilKey(input)
  const evaluated = await evaluateTinfoilCredential([...credentialIds])
  if (!evaluated) return null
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
