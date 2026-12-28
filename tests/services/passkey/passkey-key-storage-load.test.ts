/**
 * passkey-key-storage load + delete + state — enclave-wire contract.
 */

import { encryptionService } from '@/services/encryption/encryption-service'
import { HarnessError } from '@/services/harness/sse'
import {
  passkeyKeyManager,
  TINFOIL_PASSKEY_PROFILE,
  tinfoilPasskeyStorage,
} from '@/services/passkey/kit'
import {
  deletePasskeyCredential,
  getPasskeyCredentialState,
  loadPasskeyCredentials,
} from '@/services/passkey/passkey-key-storage'
import {
  deriveRemovalSecret,
  removalSecretHex,
  removalVerifierHex,
} from '@tinfoilsh/passkey-kit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
}))

const mockKeyCurrent = vi.fn()
const mockRemoveBundle = vi.fn()
const mockAddBundle = vi.fn()
const mockAttachBundleVerifier = vi.fn()
const PRIMARY_KEY = `key_${'ar'.repeat(32)}`
const PRIMARY_KEY_B64 = 'ERERERERERERERERERERERERERERERERERERERERERE='

vi.mock('@/services/harness/keys', async () => {
  const real = await vi.importActual<typeof import('@/services/harness/keys')>(
    '@/services/harness/keys',
  )
  return {
    ...real,
    keyCurrent: (...args: unknown[]) => mockKeyCurrent(...args),
    removeBundle: (...args: unknown[]) => mockRemoveBundle(...args),
    addBundle: (...args: unknown[]) => mockAddBundle(...args),
    attachBundleVerifier: (...args: unknown[]) =>
      mockAttachBundleVerifier(...args),
  }
})

describe('passkey-key-storage load + delete (enclave wire)', () => {
  beforeEach(async () => {
    mockKeyCurrent.mockReset()
    mockRemoveBundle
      .mockReset()
      .mockRejectedValue(new Error('Unexpected bundle removal'))
    mockAddBundle
      .mockReset()
      .mockRejectedValue(new Error('Unexpected bundle addition'))
    mockAttachBundleVerifier
      .mockReset()
      .mockRejectedValue(new Error('Unexpected verifier attachment'))
    encryptionService.clearKey()
    await encryptionService.setKey(PRIMARY_KEY)
  })

  describe('loadPasskeyCredentials', () => {
    it('reshapes wire bundles into the PasskeyCredentialEntry shape', async () => {
      // 12-byte IV (24 hex chars) and 16-byte ciphertext (32 hex chars)
      // are the smallest realistic shapes; the entry contract is
      // base64, so the reshape must convert from the enclave's hex
      // wire form to match what use-passkey-backup expects (see
      // passkey-key-storage hexToB64 boundary).
      const ivHex = '000102030405060708090a0b'
      const wrappedHex = '0a'.repeat(16)
      const ivB64 = Buffer.from(ivHex, 'hex').toString('base64')
      const wrappedB64 = Buffer.from(wrappedHex, 'hex').toString('base64')
      mockKeyCurrent.mockResolvedValue({
        key_id: 'abc',
        bundles: {
          'cred-a': {
            credential_id: 'cred-a',
            kek_iv: ivHex,
            encrypted_keys: wrappedHex,
            bundle_version: 3,
            created_at: '2026-05-12T00:00:00.000Z',
          },
        },
      })
      const entries = await loadPasskeyCredentials()
      expect(entries).toEqual([
        {
          id: 'cred-a',
          iv: ivB64,
          encrypted_keys: wrappedB64,
          created_at: '2026-05-12T00:00:00.000Z',
          sync_version: 3,
          bundle_version: 3,
        },
      ])
    })

    it('aborts hanging key-current discovery without accumulating requests', async () => {
      let activeRequests = 0
      mockKeyCurrent.mockImplementation((signal?: AbortSignal) => {
        activeRequests++
        return new Promise((_, reject) => {
          const onAbort = () => {
            activeRequests--
            reject(signal?.reason)
          }
          signal?.addEventListener('abort', onAbort, { once: true })
        })
      })

      for (let attempt = 0; attempt < 2; attempt++) {
        const controller = new AbortController()
        const discovery = loadPasskeyCredentials({
          signal: controller.signal,
        })
        expect(activeRequests).toBe(1)
        controller.abort()
        await expect(discovery).rejects.toMatchObject({ name: 'AbortError' })
        expect(activeRequests).toBe(0)
      }
    })
  })

  describe('deletePasskeyCredential', () => {
    const CREDENTIAL = 'AQID'
    const PRF_OUTPUT = new Uint8Array(32).fill(9)
    const originalCredentials = Object.getOwnPropertyDescriptor(
      navigator,
      'credentials',
    )

    afterEach(() => {
      if (originalCredentials)
        Object.defineProperty(navigator, 'credentials', originalCredentials)
      else Reflect.deleteProperty(navigator, 'credentials')
    })

    // The registry holding a bundle for CREDENTIAL that PRF_OUTPUT opens,
    // with a removal verifier or not; the bundle as sent.
    async function holdingBundle(hasRemovalVerifier: boolean) {
      const wrapped = await passkeyKeyManager.wrapKeyWithPRFResult({
        keyMaterial: new Uint8Array(32).fill(4),
        credentialId: CREDENTIAL,
        prfResult: { output: PRF_OUTPUT },
      })
      mockKeyCurrent.mockResolvedValue({
        key_id: 'abc',
        bundles: {
          [CREDENTIAL]: {
            credential_id: CREDENTIAL,
            kek_iv: wrapped.kekIvHex,
            encrypted_keys: wrapped.wrappedKeyHex,
            ...(hasRemovalVerifier ? { has_removal_verifier: true } : {}),
          },
        },
      })
      mockRemoveBundle.mockResolvedValue({ ok: true })
      return wrapped
    }

    // The passkey the user is asked for answers with [output], or cancels.
    function passkeyAnswers(output: Uint8Array | 'cancelled') {
      const get = vi.fn(async () => {
        if (output === 'cancelled')
          throw new DOMException('cancelled', 'NotAllowedError')
        return {
          rawId: new Uint8Array([1, 2, 3]).buffer,
          authenticatorAttachment: 'cross-platform',
          getClientExtensionResults: () => ({
            prf: { enabled: true, results: { first: output.slice().buffer } },
          }),
        }
      })
      Object.defineProperty(navigator, 'credentials', {
        value: { create: vi.fn(), get },
        configurable: true,
      })
      return get
    }

    const secretOf = async (
      wrapped: Parameters<typeof deriveRemovalSecret>[2],
    ) => deriveRemovalSecret(TINFOIL_PASSKEY_PROFILE, PRF_OUTPUT, wrapped)

    it("proves a removal with the secret the passkey's cached output derives", async () => {
      const wrapped = await holdingBundle(true)
      tinfoilPasskeyStorage.saveCachedPRFResult({
        profile: TINFOIL_PASSKEY_PROFILE,
        credentialId: CREDENTIAL,
        prfOutput: PRF_OUTPUT,
        authenticatorAttachment: 'platform',
      })
      const asked = passkeyAnswers('cancelled')

      expect(await deletePasskeyCredential(CREDENTIAL)).toBe('removed')

      expect(asked).not.toHaveBeenCalled()
      expect(mockAttachBundleVerifier).not.toHaveBeenCalled()
      expect(mockRemoveBundle).toHaveBeenCalledExactlyOnceWith({
        keyId: 'abc',
        keyB64: PRIMARY_KEY_B64,
        credentialId: CREDENTIAL,
        removalSecretHex: removalSecretHex(await secretOf(wrapped)),
        idempotencyKey: expect.stringMatching(/^[0-9a-f]{32}$/),
      })
    })

    it('claims a bundle registered without a verifier, with its bytes as they are, before removing it', async () => {
      const wrapped = await holdingBundle(false)
      passkeyAnswers(PRF_OUTPUT)
      mockAttachBundleVerifier.mockResolvedValue({ ok: true })

      expect(await deletePasskeyCredential(CREDENTIAL)).toBe('removed')

      const secret = await secretOf(wrapped)
      expect(mockAddBundle).not.toHaveBeenCalled()
      expect(mockAttachBundleVerifier).toHaveBeenCalledExactlyOnceWith({
        keyId: 'abc',
        keyB64: PRIMARY_KEY_B64,
        credentialId: CREDENTIAL,
        kekIvHex: wrapped.kekIvHex,
        encryptedKeysHex: wrapped.wrappedKeyHex,
        removalVerifierHex: await removalVerifierHex(secret),
        idempotencyKey: expect.stringMatching(/^[0-9a-f]{32}$/),
      })
      expect(mockRemoveBundle).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ removalSecretHex: removalSecretHex(secret) }),
      )
      expect(mockAttachBundleVerifier.mock.invocationCallOrder[0]).toBeLessThan(
        mockRemoveBundle.mock.invocationCallOrder[0],
      )
    })

    it.each([
      ['another device removed it', 'BUNDLE_NOT_FOUND', 404, 'removed'],
      ['it changed or has another verifier', 'BUNDLE_EXISTS', 409, 'failed'],
    ] as const)(
      'neither stores nor removes the bundle when its claim is refused as %s',
      async (_name, code, status, outcome) => {
        await holdingBundle(false)
        passkeyAnswers(PRF_OUTPUT)
        mockAttachBundleVerifier.mockRejectedValue(
          new HarnessError({ code, message: code, action: 'stop' }, status),
        )

        expect(await deletePasskeyCredential(CREDENTIAL)).toBe(outcome)

        expect(mockAttachBundleVerifier).toHaveBeenCalledOnce()
        expect(mockAddBundle).not.toHaveBeenCalled()
        expect(mockRemoveBundle).not.toHaveBeenCalled()
      },
    )

    it.each([
      [
        'gives output that opens nothing',
        new Uint8Array(32).fill(5),
        'unproven',
      ],
      ['is cancelled', 'cancelled' as const, 'cancelled'],
    ])(
      'removes nothing when the passkey asked for %s',
      async (_name, output, outcome) => {
        await holdingBundle(false)
        const asked = passkeyAnswers(output)

        expect(await deletePasskeyCredential(CREDENTIAL)).toBe(outcome)

        expect(asked).toHaveBeenCalledOnce()
        expect(mockAttachBundleVerifier).not.toHaveBeenCalled()
        expect(mockRemoveBundle).not.toHaveBeenCalled()
      },
    )

    it.each(['absent', 'keyless'] as const)(
      'reports success without removing anything when the bundle is %s',
      async (state) => {
        mockKeyCurrent.mockResolvedValue(
          state === 'keyless'
            ? { key_id: null, bundles: {} }
            : {
                key_id: 'abc',
                bundles: {
                  'cred-b': {
                    credential_id: 'cred-b',
                    kek_iv: 'iv',
                    encrypted_keys: 'data',
                  },
                },
              },
        )
        expect(await deletePasskeyCredential('cred-a')).toBe('removed')
        expect(mockRemoveBundle).not.toHaveBeenCalled()
      },
    )
  })

  describe('getPasskeyCredentialState / hasPasskeyCredentials', () => {
    it('reports empty when the enclave has no key', async () => {
      mockKeyCurrent.mockResolvedValue({ key_id: null, bundles: {} })
      expect(await getPasskeyCredentialState()).toBe('empty')
    })

    it.each([
      { key_id: null, has_data: true, bundles: {} },
      { key_id: 'abc', has_data: false, bundles: {} },
    ])(
      'requires an existing key for cloud data without a passkey: %o',
      async (current) => {
        mockKeyCurrent.mockResolvedValue(current)
        expect(await getPasskeyCredentialState()).toBe('manual')
      },
    )

    it('reports exists when at least one bundle is registered', async () => {
      mockKeyCurrent.mockResolvedValue({
        key_id: 'abc',
        bundles: {
          'cred-a': {
            credential_id: 'cred-a',
            kek_iv: '000102030405060708090a0b',
            encrypted_keys: '0a'.repeat(16),
          },
        },
      })
      expect(await getPasskeyCredentialState()).toBe('exists')
    })

    it('reports unknown when the enclave probe fails', async () => {
      mockKeyCurrent.mockRejectedValue(new Error('boom'))
      expect(await getPasskeyCredentialState()).toBe('unknown')
    })
  })
})
