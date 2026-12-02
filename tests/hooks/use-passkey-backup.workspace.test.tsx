import {
  LOCAL_PASSKEY_CREDENTIAL_ID,
  SECRET_PASSKEY_BACKED_UP,
} from '@/constants/storage-keys'
import { usePasskeyBackup } from '@/hooks/use-passkey-backup'
import { encryptionService } from '@/services/encryption/encryption-service'
import {
  passkeyKeyManager,
  TINFOIL_PASSKEY_PROFILE,
  tinfoilPasskeyStorage,
  tinfoilWrappedKeyFromEnclaveBundle,
} from '@/services/passkey/kit'
import { enterWorkspace, workspaceStorageKey } from '@/services/workspaces'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { client, signIn } from '../harness-fixture'

// The passkey ceremonies are fakes; wrapping, the key registries and the
// harness requests are the app's own.
const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  evaluate: vi.fn(),
}))
vi.mock('@/services/passkey/kit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/passkey/kit')>()),
  createAndWrapTinfoilKey: mocks.create,
  evaluateTinfoilCredential: mocks.evaluate,
}))
vi.mock('@/services/keys/cloud-key-authorization', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/services/keys/cloud-key-authorization')
  >()),
  getCurrentCloudKeyAuthorizationMode: vi.fn(async () => 'validated'),
}))
vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}))

const ACME = { org: 'org_acme', name: 'Acme' }
const ACME_BYTES = new Uint8Array(32).fill(7)
const ACME_KEY = encryptionService.encodeKeyFromBytes(ACME_BYTES)
const PERSONAL_CREDENTIAL = 'AQID'
const CACHED_CREDENTIAL = 'BAUG'
const PRF = { output: new Uint8Array(32).fill(9) }
const bundle = (credentialId: string) => ({
  credential_id: credentialId,
  kek_iv: '00'.repeat(12),
  encrypted_keys: '00'.repeat(48),
  bundle_version: 1,
})

// The registry of the personal workspace, which a workspace's backup reads
// through a client of its own.
let personalRegistry: () => Promise<unknown>
let registered: Record<string, any> | undefined

beforeEach(async () => {
  mocks.create.mockReset()
  mocks.evaluate.mockReset()
  registered = undefined
  personalRegistry = async () => ({
    key_id: 'kid-personal',
    bundles: { [PERSONAL_CREDENTIAL]: bundle(PERSONAL_CREDENTIAL) },
  })
  enterWorkspace({ ...ACME, userId: 'user_alice' })
  signIn({ userId: 'user_alice', cloud: true })
  client.forWorkspace.mockImplementation(() => ({
    post: vi.fn(async (path: string) => {
      if (path !== '/v1/keys/current') throw new Error(`Unexpected ${path}`)
      return personalRegistry()
    }),
    dispose: vi.fn(),
  }))
  client.post.mockImplementation(async (path: string, body: any) => {
    if (path === '/v1/keys/current')
      return registered
        ? {
            key_id: 'kid-acme',
            bundles: {
              [registered.initial_bundle.credential_id]: {
                ...registered.initial_bundle,
                bundle_version: 1,
              },
            },
          }
        : { key_id: null, bundles: {} }
    if (path === '/v1/keys/register') {
      registered = body
      return { ok: true, key_id: 'kid-acme' }
    }
    throw new Error(`Unexpected ${path}`)
  })
  await encryptionService.setKey(ACME_KEY)
})

afterEach(() => {
  encryptionService.clearKey({ persist: false })
})

async function backUp() {
  const { result } = renderHook(() =>
    usePasskeyBackup({
      encryptionKey: ACME_KEY,
      initialized: false,
      isSignedIn: true,
      user: { id: 'user_alice' } as Parameters<
        typeof usePasskeyBackup
      >[0]['user'],
    }),
  )
  let done = false
  await act(async () => {
    done = await result.current.setupPasskey()
  })
  return done
}

// The key the workspace's registered bundle opens with the passkey's output.
function unwrapRegistered(prfResult: { output: Uint8Array }) {
  const initial = registered!.initial_bundle
  return passkeyKeyManager.unwrapKeyWithPRFResult({
    wrappedKey: tinfoilWrappedKeyFromEnclaveBundle({
      credentialId: initial.credential_id,
      kekIvHex: initial.kek_iv,
      wrappedKeyHex: initial.encrypted_keys,
    }),
    prfResult,
  })
}

it("backs up a workspace's key with the passkey the personal registry names, creating none", async () => {
  mocks.evaluate.mockResolvedValue({
    credentialId: PERSONAL_CREDENTIAL,
    prfResult: PRF,
  })

  expect(await backUp()).toBe(true)

  expect(mocks.create).not.toHaveBeenCalled()
  expect(client.forWorkspace).toHaveBeenCalledExactlyOnceWith(null)
  expect(mocks.evaluate).toHaveBeenCalledExactlyOnceWith([PERSONAL_CREDENTIAL])
  expect(registered!.initial_bundle.credential_id).toBe(PERSONAL_CREDENTIAL)
  expect(await unwrapRegistered(PRF)).toEqual(ACME_BYTES)
  expect(
    localStorage.getItem(workspaceStorageKey(SECRET_PASSKEY_BACKED_UP)),
  ).toBe('true')
  expect(localStorage.getItem(SECRET_PASSKEY_BACKED_UP)).toBeNull()
})

it('backs up with the passkey this device last used without asking for it', async () => {
  tinfoilPasskeyStorage.saveCachedPRFResult({
    profile: TINFOIL_PASSKEY_PROFILE,
    credentialId: CACHED_CREDENTIAL,
    prfOutput: PRF.output,
  })

  expect(await backUp()).toBe(true)

  expect(mocks.create).not.toHaveBeenCalled()
  expect(mocks.evaluate).not.toHaveBeenCalled()
  expect(registered!.initial_bundle.credential_id).toBe(CACHED_CREDENTIAL)
  expect(await unwrapRegistered(PRF)).toEqual(ACME_BYTES)
})

it('fails the backup rather than create a passkey when the personal registry cannot be read', async () => {
  personalRegistry = async () => {
    throw new Error('unreachable')
  }

  expect(await backUp()).toBe(false)

  expect(mocks.create).not.toHaveBeenCalled()
  expect(mocks.evaluate).not.toHaveBeenCalled()
  expect(registered).toBeUndefined()
})

it('creates a passkey only for a user who has none', async () => {
  personalRegistry = async () => ({ key_id: null, bundles: {} })
  mocks.create.mockImplementation(async ({ key }: { key: Uint8Array }) => ({
    credentialId: PERSONAL_CREDENTIAL,
    wrappedKey: await passkeyKeyManager.wrapKeyWithPRFResult({
      keyMaterial: key,
      credentialId: PERSONAL_CREDENTIAL,
      prfResult: PRF,
    }),
  }))

  expect(await backUp()).toBe(true)

  expect(mocks.create).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      user: expect.objectContaining({
        id: new TextEncoder().encode('user_alice'),
      }),
    }),
  )
  expect(await unwrapRegistered(PRF)).toEqual(ACME_BYTES)
})

it('creates a passkey in the personal workspace of a user without seats, as before', async () => {
  enterWorkspace(null)
  await encryptionService.setKey(ACME_KEY)
  localStorage.setItem(LOCAL_PASSKEY_CREDENTIAL_ID, PERSONAL_CREDENTIAL)
  mocks.create.mockImplementation(async ({ key }: { key: Uint8Array }) => ({
    credentialId: CACHED_CREDENTIAL,
    wrappedKey: await passkeyKeyManager.wrapKeyWithPRFResult({
      keyMaterial: key,
      credentialId: CACHED_CREDENTIAL,
      prfResult: PRF,
    }),
  }))

  expect(await backUp()).toBe(true)

  expect(mocks.create).toHaveBeenCalledOnce()
  expect(mocks.evaluate).not.toHaveBeenCalled()
  expect(client.forWorkspace).not.toHaveBeenCalled()
  expect(registered!.initial_bundle.credential_id).toBe(CACHED_CREDENTIAL)
})
