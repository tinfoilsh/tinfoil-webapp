/**
 * Pin every wire-contract literal to the exact string sent on the wire.
 * The harness passes the key registry's sentinels to the controlplane as
 * sent, so they must match github.com/tinfoilsh/controlplane/pkg/contract;
 * the harness reports key refusals with its own error codes.
 *
 * Do not relax these assertions to "string truthy" — the point is to
 * catch typos before they reach a running server.
 */
import { encryptionService } from '@/services/encryption/encryption-service'
import { HarnessClient } from '@/services/harness/client'
import { attachBundleVerifier, removeBundle } from '@/services/harness/keys'
import {
  activateAPI,
  HarnessAPI,
  resetHarnessAPI,
} from '@/services/harness/runtime'
import { TINFOIL_PASSKEY_PROFILE } from '@/services/passkey/kit'
import { storeEncryptedKeys } from '@/services/passkey/passkey-key-storage'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubChatAccess } from '../../harness-fixture'

vi.mock('tinfoil', () => ({ EnclaveHTTPClient: { create: vi.fn() } }))

const PRIMARY_KEY = `key_${'ar'.repeat(32)}`
const PRIMARY_KEY_B64 = 'ERERERERERERERERERERERERERERERERERERERERERE='
const secureFetch =
  vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function wrappedKeys() {
  return {
    primary: {
      profile: TINFOIL_PASSKEY_PROFILE,
      credentialId: 'AQID',
      kekIvHex: '01'.repeat(12),
      wrappedKeyHex: '02'.repeat(48),
    },
    alternatives: [],
    removalVerifierHex: '03'.repeat(32),
  }
}

beforeEach(async () => {
  stubChatAccess()
  secureFetch
    .mockReset()
    .mockRejectedValue(new Error('Unexpected secure request'))
  encryptionService.clearKey()
  await encryptionService.setKey(PRIMARY_KEY)
  activateAPI(
    new HarnessAPI(
      new HarnessClient(
        'https://harness.example',
        async () => 'test-jwt',
        async () =>
          ({
            fetch: secureFetch,
            ensureVerified: vi.fn(),
          }) as unknown as Awaited<
            ReturnType<
              NonNullable<ConstructorParameters<typeof HarnessClient>[2]>
            >
          >,
      ),
      'user_1',
    ),
  )
})

afterEach(() => {
  resetHarnessAPI()
  encryptionService.clearKey()
})

describe('wire-contract', () => {
  it("sends a bundle's removal secret to remove it", async () => {
    secureFetch.mockResolvedValueOnce(response({ ok: true }))

    await removeBundle({
      keyId: 'registered-key',
      keyB64: PRIMARY_KEY_B64,
      credentialId: 'AQID',
      removalSecretHex: '04'.repeat(32),
      idempotencyKey: '05'.repeat(16),
    })

    expect(new URL(secureFetch.mock.calls[0][0]).pathname).toBe(
      '/v1/keys/remove-bundle',
    )
    expect(JSON.parse(secureFetch.mock.calls[0][1]!.body as string)).toEqual({
      key_id: 'registered-key',
      key: PRIMARY_KEY_B64,
      credential_id: 'AQID',
      removal_secret: '04'.repeat(32),
      idempotency_key: '05'.repeat(16),
    })
  })

  it('attaches a verifier only to the stored bundle, sent as it was read', async () => {
    secureFetch.mockResolvedValueOnce(response({ ok: true }))

    await attachBundleVerifier({
      keyId: 'registered-key',
      keyB64: PRIMARY_KEY_B64,
      credentialId: 'AQID',
      kekIvHex: '01'.repeat(12),
      encryptedKeysHex: '02'.repeat(48),
      removalVerifierHex: '03'.repeat(32),
      idempotencyKey: '05'.repeat(16),
    })

    expect(new URL(secureFetch.mock.calls[0][0]).pathname).toBe(
      '/v1/keys/add-bundle',
    )
    expect(JSON.parse(secureFetch.mock.calls[0][1]!.body as string)).toEqual({
      key_id: 'registered-key',
      key: PRIMARY_KEY_B64,
      credential_id: 'AQID',
      kek_iv: '01'.repeat(12),
      encrypted_keys: '02'.repeat(48),
      removal_verifier: '03'.repeat(32),
      attach_verifier_only: true,
      idempotency_key: '05'.repeat(16),
    })
  })

  it.each(['new', 'rotating'] as const)(
    'registers with the any-key sentinel or the confirmed rotation ETag: %s',
    async (state) => {
      const rotating = state === 'rotating'
      secureFetch
        .mockResolvedValueOnce(
          response({
            key_id: rotating ? 'ff'.repeat(16) : null,
            etag: 'remote-etag',
            bundles: {},
          }),
        )
        .mockResolvedValueOnce(response({ ok: true, key_id: 'registered-key' }))
        .mockResolvedValueOnce(
          response({
            key_id: 'registered-key',
            bundles: { AQID: { bundle_version: 1 } },
          }),
        )
      const result = await storeEncryptedKeys(
        wrappedKeys(),
        {
          primary: PRIMARY_KEY,
          alternatives: [],
          authorizationMode: rotating ? 'explicit_start_fresh' : 'validated',
        },
        rotating ? { startFresh: { etag: 'confirmed-etag' } } : {},
      )
      expect(result).toEqual({ syncVersion: 1, bundleVersion: 1 })
      expect(
        secureFetch.mock.calls.map(([url]) => new URL(url).pathname),
      ).toEqual(['/v1/keys/current', '/v1/keys/register', '/v1/keys/current'])
      const init = secureFetch.mock.calls[1][1]
      expect(new Headers(init?.headers).get('Authorization')).toBe(
        'Bearer test-jwt',
      )
      expect(JSON.parse(init!.body as string)).toEqual({
        key: PRIMARY_KEY_B64,
        if_match: rotating ? 'confirmed-etag' : '*',
        created_via: rotating ? 'start_fresh' : 'passkey',
        idempotency_key: expect.stringMatching(/^[0-9a-f]{32}$/),
        initial_bundle: {
          credential_id: 'AQID',
          kek_iv: '01'.repeat(12),
          encrypted_keys: '02'.repeat(48),
          removal_verifier: '03'.repeat(32),
        },
      })
    },
  )

  it.each([
    ['names it accepts', ['nfc', 'usb'], { transports: ['nfc', 'usb'] }],
    ['a name it does not know', ['usb', 'lightning'], {}],
    ['a name twice', ['usb', 'usb'], {}],
  ])(
    "sends a new passkey's transports only as %s",
    async (_name, transports, sent) => {
      secureFetch
        .mockResolvedValueOnce(response({ key_id: null, bundles: {} }))
        .mockResolvedValueOnce(response({ ok: true, key_id: 'registered-key' }))
        .mockResolvedValueOnce(
          response({ key_id: 'registered-key', bundles: {} }),
        )

      await storeEncryptedKeys(
        {
          ...wrappedKeys(),
          passkey: {
            aaguid: 'cb69481e-8ff7-4039-93ec-0a2729a154a8',
            authenticatorAttachment: 'cross-platform',
            transports,
          },
        },
        {
          primary: PRIMARY_KEY,
          alternatives: [],
          authorizationMode: 'validated',
        },
      )

      const body = JSON.parse(secureFetch.mock.calls[1][1]!.body as string)
      expect(body.initial_bundle).toEqual({
        credential_id: 'AQID',
        kek_iv: '01'.repeat(12),
        encrypted_keys: '02'.repeat(48),
        removal_verifier: '03'.repeat(32),
        aaguid: 'cb69481e-8ff7-4039-93ec-0a2729a154a8',
        authenticator_attachment: 'cross-platform',
        ...sent,
      })
    },
  )
})
