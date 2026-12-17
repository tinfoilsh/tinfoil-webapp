import {
  LOCAL_PASSKEY_CREDENTIAL_ID,
  SECRET_PASSKEY_BACKED_UP,
  SECRET_PASSKEY_PRF_OUTPUT,
} from '@/constants/storage-keys'
import { usePasskeyBackup } from '@/hooks/use-passkey-backup'
import { authTokenManager } from '@/services/auth'
import { encryptionService } from '@/services/encryption/encryption-service'
import { HarnessError } from '@/services/harness/sse'
import { KeyOpensNoDataError } from '@/services/keys/key-opens-no-data'
import { KeyChangedElsewhereError } from '@/services/keys/start-fresh'
import { deriveTinfoilKeyIdHex } from '@/services/keys/tinfoil-key-id'
import {
  passkeyKeyManager,
  PasskeyNotOnThisDeviceError,
  TINFOIL_PASSKEY_PROFILE,
  tinfoilPasskeyStorage,
  tinfoilWrappedKeyFromEnclaveBundle,
} from '@/services/passkey/kit'
import { enterWorkspace, workspaceStorageKey } from '@/services/workspaces'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { PasskeyAttachment } from '@tinfoilsh/passkey-kit'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { client, signIn } from '../harness-fixture'

// The passkey ceremonies are fakes; choosing the passkey, wrapping, the key
// registries and the harness requests are the app's own.
const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  evaluate: vi.fn(),
}))
vi.mock('@/services/passkey/kit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/passkey/kit')>()),
  createAndWrapTinfoilKey: mocks.create,
  evaluateTinfoilCredential: mocks.evaluate,
}))
vi.mock('@/services/passkey/prf-support', () => ({
  isPrfSupported: vi.fn(async () => true),
}))
vi.mock('@/services/keys/cloud-key-preflight', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/services/keys/cloud-key-preflight')
  >()),
  validateCurrentPrimaryKey: vi.fn(async () => ({
    canWrite: true,
    remoteState: 'exists',
  })),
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
const LAPSED = { org: 'org_lapsed', name: 'Lapsed' }
const KEY_BYTES = new Uint8Array(32).fill(7)
const KEY = encryptionService.encodeKeyFromBytes(KEY_BYTES)
const NAMED_CREDENTIAL = 'AQID'
const CACHED_CREDENTIAL = 'BAUG'
const PRF = { output: new Uint8Array(32).fill(9) }
// Output a passkey gave when reached from another device, unlike its own.
const ELSEWHERE_PRF = { output: new Uint8Array(32).fill(5) }
const bundle = (credentialId: string) => ({
  credential_id: credentialId,
  kek_iv: '00'.repeat(12),
  encrypted_keys: '00'.repeat(48),
  bundle_version: 1,
})
const registry =
  (...credentialIds: string[]) =>
  async () => ({
    key_id: credentialIds.length ? 'kid' : null,
    bundles: Object.fromEntries(credentialIds.map((id) => [id, bundle(id)])),
  })
const unreadable = async () => {
  throw new Error('unreachable')
}

// The seats the control plane lists, or null when it cannot be reached; and
// the registry of each workspace but the open one, by organization.
let seats: { org_id: string; name: string; active: boolean }[] | null
let registries: Record<string, () => Promise<unknown>>
let registered: Record<string, any> | undefined
// The open workspace's registry once it holds a key, and the bundles added to it.
let current: (() => Promise<unknown>) | undefined
let added: Record<string, any>[]

function open(workspace: typeof ACME | null) {
  enterWorkspace(workspace && { ...workspace, userId: 'user_alice' })
  signIn({ userId: 'user_alice', cloud: true })
  client.forWorkspace.mockImplementation((org: string | null) => ({
    post: vi.fn(async (path: string) => {
      if (path !== '/v1/keys/current') throw new Error(`Unexpected ${path}`)
      return registries[org ?? 'personal']()
    }),
    dispose: vi.fn(),
  }))
  // The open workspace's registry, which holds the backup once registered.
  client.post.mockImplementation(async (path: string, body: any) => {
    if (path === '/v1/keys/current' && current) return current()
    if (path === '/v1/keys/add-bundle') {
      added.push(body)
      return { ok: true }
    }
    if (path === '/v1/keys/current')
      return registered
        ? {
            key_id: 'kid-current',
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
      return { ok: true, key_id: 'kid-current' }
    }
    throw new Error(`Unexpected ${path}`)
  })
  return encryptionService.setKey(KEY)
}

beforeEach(async () => {
  mocks.create.mockReset()
  mocks.evaluate.mockReset().mockResolvedValue({
    credentialId: NAMED_CREDENTIAL,
    prfResult: PRF,
    authenticatorAttachment: 'platform',
  })
  registered = undefined
  current = undefined
  added = []
  seats = [{ org_id: ACME.org, name: ACME.name, active: true }]
  registries = { personal: registry(NAMED_CREDENTIAL) }
  authTokenManager.initialize(async () => 'clerk')
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (url) => {
      if (!String(url).endsWith('/api/chat/workspaces'))
        throw new Error(`Unexpected ${url}`)
      return seats
        ? Response.json({
            workspaces: seats.map((seat) => ({ ...seat, slug: seat.name })),
          })
        : new Response('{}', { status: 503 })
    }),
  )
})

afterEach(() => {
  authTokenManager.reset()
  encryptionService.clearKey({ persist: false })
})

function renderBackup(initialized = false) {
  return renderHook(() =>
    usePasskeyBackup({
      encryptionKey: KEY,
      initialized,
      isSignedIn: true,
      user: { id: 'user_alice' } as Parameters<
        typeof usePasskeyBackup
      >[0]['user'],
    }),
  )
}

async function backUp() {
  const { result } = renderBackup()
  let done = false
  await act(async () => {
    done = await result.current.setupPasskey()
  })
  return done
}

// The key the registered bundle opens with the passkey's output.
function unwrapRegistered() {
  return unwrapSent(registered!.initial_bundle)
}

// What a ceremony leaves cached: the passkey's output, and how the passkey
// was reached, on this device unless a test says otherwise.
const cachePasskey = (
  credentialId: string,
  authenticatorAttachment: PasskeyAttachment = 'platform',
  prf = PRF,
) => {
  tinfoilPasskeyStorage.saveCachedPRFResult({
    profile: TINFOIL_PASSKEY_PROFILE,
    credentialId,
    prfOutput: prf.output,
  })
  const cached = JSON.parse(localStorage.getItem(SECRET_PASSKEY_PRF_OUTPUT)!)
  localStorage.setItem(
    SECRET_PASSKEY_PRF_OUTPUT,
    JSON.stringify({ ...cached, authenticatorAttachment }),
  )
}

// The open workspace's registry holding this device's key, with a bundle for
// each of [credentialIds].
const holding =
  (...credentialIds: string[]) =>
  async () => ({
    key_id: await deriveTinfoilKeyIdHex(KEY_BYTES),
    bundles: Object.fromEntries(credentialIds.map((id) => [id, bundle(id)])),
  })

// The key a bundle sent to the registry opens with [prf].
function unwrapSent(sent: Record<string, any>, prf = PRF) {
  return passkeyKeyManager.unwrapKeyWithPRFResult({
    wrappedKey: tinfoilWrappedKeyFromEnclaveBundle({
      credentialId: sent.credential_id,
      kekIvHex: sent.kek_iv,
      wrappedKeyHex: sent.encrypted_keys,
    }),
    prfResult: prf,
  })
}

it('says the key changed on another device when starting fresh over the registry the user confirmed fails', async () => {
  seats = []
  await open(null)
  const sent: unknown[] = []
  client.post.mockImplementation(async (path: string, body: unknown) => {
    if (path === '/v1/keys/current')
      return { key_id: 'kid-other', etag: 'E2', bundles: {} }
    if (path === '/v1/keys/register') {
      sent.push(body)
      throw new HarnessError(
        {
          message: 'stale key',
          code: 'KEY_MISMATCH',
          action: 'unlock',
          keyId: 'kid-other',
        },
        409,
      )
    }
    throw new Error(`Unexpected ${path}`)
  })
  mocks.create.mockImplementation(async ({ key }: { key: Uint8Array }) => ({
    credentialId: NAMED_CREDENTIAL,
    wrappedKey: await passkeyKeyManager.wrapKeyWithPRFResult({
      keyMaterial: key,
      credentialId: NAMED_CREDENTIAL,
      prfResult: PRF,
    }),
  }))
  const { result } = renderBackup()

  await act(async () => {
    await expect(
      result.current.setupNewKeySplit({ etag: 'E1' }),
    ).rejects.toBeInstanceOf(KeyChangedElsewhereError)
  })

  expect(sent).toEqual([
    expect.objectContaining({ created_via: 'start_fresh', if_match: 'E1' }),
  ])
  expect(encryptionService.getKey()).toBe(KEY)
})

it("asks for the account's key instead of backing up one that opens none of its chats", async () => {
  seats = []
  await open(null)
  const sent: unknown[] = []
  client.post.mockImplementation(async (path: string, body: unknown) => {
    if (path === '/v1/keys/current')
      return { key_id: null, has_data: true, bundles: {} }
    if (path === '/v1/keys/register') {
      sent.push(body)
      throw new HarnessError(
        {
          message: "The key opens none of the account's stored data",
          code: 'KEY_MISMATCH',
          action: 'unlock',
        },
        409,
      )
    }
    throw new Error(`Unexpected ${path}`)
  })
  mocks.create.mockImplementation(async ({ key }: { key: Uint8Array }) => ({
    credentialId: NAMED_CREDENTIAL,
    wrappedKey: await passkeyKeyManager.wrapKeyWithPRFResult({
      keyMaterial: key,
      credentialId: NAMED_CREDENTIAL,
      prfResult: PRF,
    }),
  }))
  const { result } = renderBackup()

  await act(async () => {
    await expect(result.current.setupPasskey()).rejects.toBeInstanceOf(
      KeyOpensNoDataError,
    )
  })

  expect(sent).toEqual([expect.objectContaining({ created_via: 'recovery' })])
  expect(result.current.manualRecoveryNeeded).toBe(true)
  expect(result.current.passkeySetupAvailable).toBe(false)
})

it("backs up a workspace's key with the passkey the personal registry names, creating none", async () => {
  await open(ACME)

  expect(await backUp()).toBe(true)

  expect(mocks.create).not.toHaveBeenCalled()
  expect(client.forWorkspace).toHaveBeenCalledExactlyOnceWith(null)
  expect(mocks.evaluate).toHaveBeenCalledExactlyOnceWith([NAMED_CREDENTIAL])
  expect(registered!.initial_bundle.credential_id).toBe(NAMED_CREDENTIAL)
  expect(await unwrapRegistered()).toEqual(KEY_BYTES)
  expect(
    localStorage.getItem(workspaceStorageKey(SECRET_PASSKEY_BACKED_UP)),
  ).toBe('true')
  expect(localStorage.getItem(SECRET_PASSKEY_BACKED_UP)).toBeNull()
})

it('reads the registries before the user starts a backup, so the passkey prompt waits on nothing', async () => {
  await open(ACME)
  const { result } = renderBackup(true)
  await waitFor(() => expect(result.current.passkeySetupAvailable).toBe(true))
  await waitFor(() =>
    expect(client.forWorkspace).toHaveBeenCalledExactlyOnceWith(null),
  )
  const listed = vi.mocked(fetch).mock.calls.length

  await act(async () => {
    expect(await result.current.setupPasskey()).toBe(true)
  })

  expect(client.forWorkspace).toHaveBeenCalledOnce()
  expect(vi.mocked(fetch).mock.calls).toHaveLength(listed)
  expect(mocks.evaluate).toHaveBeenCalledExactlyOnceWith([NAMED_CREDENTIAL])
})

it('wraps with the passkey this device last used, without asking, once a registry names it', async () => {
  registries.personal = registry(CACHED_CREDENTIAL)
  cachePasskey(CACHED_CREDENTIAL)
  await open(ACME)

  expect(await backUp()).toBe(true)

  expect(mocks.create).not.toHaveBeenCalled()
  expect(mocks.evaluate).not.toHaveBeenCalled()
  expect(registered!.initial_bundle.credential_id).toBe(CACHED_CREDENTIAL)
  expect(await unwrapRegistered()).toEqual(KEY_BYTES)
})

it("doesn't wrap with output cached from a passkey reached on another device", async () => {
  registries.personal = registry(CACHED_CREDENTIAL)
  cachePasskey(CACHED_CREDENTIAL, 'cross-platform', ELSEWHERE_PRF)
  await open(ACME)

  expect(await backUp()).toBe(true)

  // The passkey is asked for instead, and what it gives here wraps the key.
  expect(mocks.evaluate).toHaveBeenCalledOnce()
  expect(await unwrapRegistered()).toEqual(KEY_BYTES)
})

it.each([['cross-platform'], [null]])(
  'backs nothing up with a passkey whose attachment is %s, which only unlocks',
  async (authenticatorAttachment) => {
    mocks.evaluate.mockResolvedValue({
      credentialId: NAMED_CREDENTIAL,
      prfResult: ELSEWHERE_PRF,
      authenticatorAttachment,
    })
    await open(ACME)

    await expect(backUp()).rejects.toBeInstanceOf(PasskeyNotOnThisDeviceError)

    expect(registered).toBeUndefined()
    expect(added).toEqual([])
  },
)

it('sends no bundle for a passkey the registry holds already', async () => {
  current = holding(NAMED_CREDENTIAL)
  await open(ACME)

  expect(await backUp()).toBe(true)

  expect(mocks.evaluate).toHaveBeenCalledOnce()
  expect(added).toEqual([])
})

it.each([
  ['holds already, sending nothing', [NAMED_CREDENTIAL], 0],
  ["lacks, adding this device's bundle", [CACHED_CREDENTIAL], 1],
])(
  'adds this device with a passkey the registry %s',
  async (_name, held, sent) => {
    current = holding(...held)
    await open(ACME)
    const { result } = renderBackup()

    let done = false
    await act(async () => {
      done = await result.current.addPasskeyToThisDevice()
    })

    expect(done).toBe(true)
    expect(added).toHaveLength(sent)
    if (sent) {
      expect(added[0].credential_id).toBe(NAMED_CREDENTIAL)
      expect(await unwrapSent(added[0])).toEqual(KEY_BYTES)
    }
  },
)

it.each([
  [
    "adds this device's own passkey, which the registry lacks",
    'platform' as const,
    [NAMED_CREDENTIAL],
    [CACHED_CREDENTIAL],
  ],
  [
    'adds nothing with output from a passkey on another device',
    'cross-platform' as const,
    [NAMED_CREDENTIAL],
    [],
  ],
  [
    "adds nothing for this device's passkey, which the registry holds already",
    'platform' as const,
    [CACHED_CREDENTIAL],
    [],
  ],
])('after a key change, %s', async (_name, attachment, held, expected) => {
  cachePasskey(CACHED_CREDENTIAL, attachment)
  current = holding(...held)
  await open(ACME)
  const { result } = renderBackup()

  await act(async () => {
    await result.current.updatePasskeyBackup()
  })

  expect(mocks.evaluate).not.toHaveBeenCalled()
  expect(added.map((sent) => sent.credential_id)).toEqual(expected)
  for (const sent of added) expect(await unwrapSent(sent)).toEqual(KEY_BYTES)
})

it('asks for a passkey a registry names rather than one only this device remembers', async () => {
  cachePasskey(CACHED_CREDENTIAL)
  await open(ACME)

  expect(await backUp()).toBe(true)

  expect(mocks.evaluate).toHaveBeenCalledExactlyOnceWith([NAMED_CREDENTIAL])
  expect(registered!.initial_bundle.credential_id).toBe(NAMED_CREDENTIAL)
})

it.each([
  ['the personal registry', () => (registries.personal = unreadable)],
  ['the list of seats', () => (seats = null)],
  [
    "an inactive seat's registry",
    () => {
      registries.personal = registry()
      seats!.push({ org_id: LAPSED.org, name: LAPSED.name, active: false })
      registries[LAPSED.org] = unreadable
    },
  ],
])(
  'fails the backup rather than create a passkey when %s cannot be read',
  async (_name, make) => {
    make()
    await open(ACME)

    expect(await backUp()).toBe(false)

    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.evaluate).not.toHaveBeenCalled()
    expect(registered).toBeUndefined()
  },
)

it('creates a passkey only for a user who has none in any workspace', async () => {
  registries.personal = registry()
  mocks.create.mockImplementation(async ({ key }: { key: Uint8Array }) => ({
    credentialId: NAMED_CREDENTIAL,
    wrappedKey: await passkeyKeyManager.wrapKeyWithPRFResult({
      keyMaterial: key,
      credentialId: NAMED_CREDENTIAL,
      prfResult: PRF,
    }),
  }))
  await open(ACME)

  expect(await backUp()).toBe(true)

  expect(mocks.create).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      user: expect.objectContaining({
        id: new TextEncoder().encode('user_alice'),
      }),
    }),
  )
  expect(await unwrapRegistered()).toEqual(KEY_BYTES)
})

it('creates a passkey in the personal workspace of a user without seats, as before', async () => {
  seats = []
  localStorage.setItem(LOCAL_PASSKEY_CREDENTIAL_ID, NAMED_CREDENTIAL)
  mocks.create.mockImplementation(async ({ key }: { key: Uint8Array }) => ({
    credentialId: CACHED_CREDENTIAL,
    wrappedKey: await passkeyKeyManager.wrapKeyWithPRFResult({
      keyMaterial: key,
      credentialId: CACHED_CREDENTIAL,
      prfResult: PRF,
    }),
  }))
  await open(null)

  expect(await backUp()).toBe(true)

  expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).toEqual([
    expect.stringMatching(/\/api\/chat\/workspaces$/),
  ])
  expect(mocks.create).toHaveBeenCalledOnce()
  expect(mocks.evaluate).not.toHaveBeenCalled()
  expect(client.forWorkspace).not.toHaveBeenCalled()
  expect(registered!.initial_bundle.credential_id).toBe(CACHED_CREDENTIAL)
})

it("backs up the personal workspace of a seat holder with a passkey the seats' registries name", async () => {
  seats!.push({ org_id: LAPSED.org, name: LAPSED.name, active: false })
  registries[ACME.org] = registry(NAMED_CREDENTIAL)
  registries[LAPSED.org] = registry(CACHED_CREDENTIAL)
  await open(null)

  expect(await backUp()).toBe(true)

  expect(mocks.create).not.toHaveBeenCalled()
  expect(client.forWorkspace.mock.calls.map(([org]) => org)).toEqual([
    ACME.org,
    LAPSED.org,
  ])
  expect(mocks.evaluate).toHaveBeenCalledExactlyOnceWith([
    NAMED_CREDENTIAL,
    CACHED_CREDENTIAL,
  ])
  expect(registered!.initial_bundle.credential_id).toBe(NAMED_CREDENTIAL)
})
