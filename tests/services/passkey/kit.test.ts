import { SECRET_PASSKEY_PRF_OUTPUT } from '@/constants/storage-keys'
import {
  createAndWrapTinfoilKey,
  evaluateTinfoilCredential,
  getPasskeyCapability,
  PasskeyAlreadyRegisteredError,
  passkeyKeyManager,
  PasskeyNotOnThisDeviceError,
  PasskeyTimeoutError,
  PrfNotSupportedError,
  resetPasskeyCapabilityCache,
  rewrapKeyWithCachedPasskey,
  TINFOIL_PASSKEY_PROFILE,
  tinfoilPasskeyStorage,
} from '@/services/passkey/kit'
import {
  getRoamingPasskeyCredentialIds,
  getThisDevicePasskeyCredentialIds,
} from '@/services/passkey/local-passkey-credential'
import { afterEach, describe, expect, it, vi } from 'vitest'

const CREDENTIAL_ID = 'AQID'
const PRF_OUTPUT = new Uint8Array(32).map((_, index) => index)
const EXPECTED_KEY = new Uint8Array(32).map((_, index) => 0xff - index)
const originalCredentials = Object.getOwnPropertyDescriptor(
  navigator,
  'credentials',
)
const LEGACY_LOCAL_CREDENTIAL_STORAGE_KEY =
  'tinfoil-local-passkey-credential-id'

function installCredentials(create: () => Promise<unknown>): void {
  Object.defineProperty(navigator, 'credentials', {
    value: { create: vi.fn(create), get: vi.fn() },
    configurable: true,
  })
}

// A passkey the authenticator just created, reached as [authenticatorAttachment]
// and reporting [transports], with the output it gives.
function created(authenticatorAttachment: string, transports: string[]) {
  return {
    rawId: new Uint8Array([1, 2, 3]).buffer,
    authenticatorAttachment,
    response: { getTransports: () => transports },
    getClientExtensionResults: () => ({
      prf: { enabled: true, results: { first: PRF_OUTPUT.slice().buffer } },
    }),
  }
}

function installCredentialEvaluation(get: () => Promise<unknown>): void {
  Object.defineProperty(navigator, 'credentials', {
    value: { create: vi.fn(), get: vi.fn(get) },
    configurable: true,
  })
}

describe('Tinfoil passkey manager configuration', () => {
  afterEach(() => {
    vi.useRealTimers()
    resetPasskeyCapabilityCache()
    if (originalCredentials)
      Object.defineProperty(navigator, 'credentials', originalCredentials)
    else Reflect.deleteProperty(navigator, 'credentials')
  })

  it('clears a rejected in-flight capability request', async () => {
    const capability = vi
      .spyOn(passkeyKeyManager, 'capability')
      .mockRejectedValueOnce(new Error('capability unavailable'))
      .mockResolvedValueOnce('supported')

    await expect(getPasskeyCapability()).rejects.toThrow(
      'capability unavailable',
    )
    await expect(getPasskeyCapability()).resolves.toBe('supported')
    expect(capability).toHaveBeenCalledTimes(2)
  })

  it('owns the byte-identical Tinfoil v1 profile', () => {
    expect(TINFOIL_PASSKEY_PROFILE.version).toBe(1)
    expect(new TextDecoder().decode(TINFOIL_PASSKEY_PROFILE.prfSalt)).toBe(
      'tinfoil-chat-key-encryption',
    )
    expect(new TextDecoder().decode(TINFOIL_PASSKEY_PROFILE.hkdfInfo)).toBe(
      'tinfoil-chat-kek-v1',
    )
  })

  it('preserves existing cache and local credential storage keys', () => {
    tinfoilPasskeyStorage.saveCachedPRFResult({
      profile: TINFOIL_PASSKEY_PROFILE,
      credentialId: CREDENTIAL_ID,
      prfOutput: PRF_OUTPUT,
      authenticatorAttachment: 'platform',
    })
    tinfoilPasskeyStorage.saveLocalCredentialId(CREDENTIAL_ID)

    expect(
      JSON.parse(localStorage.getItem(SECRET_PASSKEY_PRF_OUTPUT)!),
    ).toEqual({
      credentialId: CREDENTIAL_ID,
      prfOutput: btoa(String.fromCharCode(...PRF_OUTPUT)),
      authenticatorAttachment: 'platform',
    })
    expect(tinfoilPasskeyStorage.loadLocalCredentialId()).toBe(CREDENTIAL_ID)
    expect(localStorage.getItem(LEGACY_LOCAL_CREDENTIAL_STORAGE_KEY)).toBe(
      CREDENTIAL_ID,
    )
  })

  it('maps cancellation without inspecting messages', async () => {
    installCredentials(async () => {
      throw new DOMException('localized text', 'NotAllowedError')
    })

    await expect(
      createAndWrapTinfoilKey({
        user: { id: new Uint8Array([1]), name: 'person@example.com' },
        key: EXPECTED_KEY,
        excludeCredentialIds: [],
      }),
    ).resolves.toBeNull()
    expect(navigator.credentials.create).toHaveBeenCalledOnce()
    const failure = new Error('NotAllowedError: cancelled')
    installCredentials(async () => {
      throw failure
    })
    await expect(
      createAndWrapTinfoilKey({
        user: { id: new Uint8Array([1]), name: 'person@example.com' },
        key: EXPECTED_KEY,
        excludeCredentialIds: [],
      }),
    ).rejects.toMatchObject({ cause: failure })
  })

  it('creates no passkey beside one the user holds, which the authenticator reports holding', async () => {
    installCredentials(async () => {
      throw new DOMException('localized text', 'InvalidStateError')
    })

    await expect(
      createAndWrapTinfoilKey({
        user: { id: new Uint8Array([1]), name: 'person@example.com' },
        key: EXPECTED_KEY,
        excludeCredentialIds: [CREDENTIAL_ID, 'BAUG'],
      }),
    ).rejects.toBeInstanceOf(PasskeyAlreadyRegisteredError)
    const options = vi.mocked(navigator.credentials.create).mock.calls[0][0]!
    expect(
      options.publicKey!.excludeCredentials!.map(({ id }) => [
        ...new Uint8Array(id as ArrayBuffer),
      ]),
    ).toEqual([
      [1, 2, 3],
      [4, 5, 6],
    ])
  })

  it('maps evaluateCredential cancellation without touching legacy crypto', async () => {
    installCredentialEvaluation(async () => {
      throw new DOMException('localized text', 'NotAllowedError')
    })

    await expect(evaluateTinfoilCredential([CREDENTIAL_ID])).resolves.toBeNull()
    expect(navigator.credentials.get).toHaveBeenCalledOnce()
    expect(navigator.credentials.get).toHaveBeenCalledWith(
      expect.objectContaining({
        publicKey: expect.objectContaining({
          allowCredentials: [expect.objectContaining({ type: 'public-key' })],
        }),
      }),
    )
    const failure = new Error('NotAllowedError: cancelled')
    installCredentialEvaluation(async () => {
      throw failure
    })
    await expect(
      evaluateTinfoilCredential([CREDENTIAL_ID]),
    ).rejects.toMatchObject({ cause: failure })
  })

  it('counts security keys and phones that worked here as this device', async () => {
    const credential = (rawId: number, authenticatorAttachment: string) => ({
      rawId: new Uint8Array([rawId]).buffer,
      authenticatorAttachment,
      response: { getTransports: () => ['usb'] },
      getClientExtensionResults: () => ({
        prf: { enabled: true, results: { first: PRF_OUTPUT.slice().buffer } },
      }),
    })
    const user = { id: new Uint8Array([1]), name: 'person@example.com' }

    installCredentials(async () => credential(1, 'platform'))
    const platform = await createAndWrapTinfoilKey({
      user,
      key: EXPECTED_KEY,
      excludeCredentialIds: [],
    })
    installCredentials(async () => credential(2, 'cross-platform'))
    const securityKey = await createAndWrapTinfoilKey({
      user,
      key: EXPECTED_KEY,
      excludeCredentialIds: [],
    })
    installCredentialEvaluation(async () => credential(3, 'cross-platform'))
    const phone = await evaluateTinfoilCredential(['Aw'])
    installCredentialEvaluation(async () => credential(2, 'cross-platform'))
    await evaluateTinfoilCredential(['Ag'])

    expect(getRoamingPasskeyCredentialIds()).toEqual([
      securityKey!.credentialId,
      phone!.credentialId,
    ])
    expect(getThisDevicePasskeyCredentialIds()).toEqual([
      platform!.credentialId,
      securityKey!.credentialId,
      phone!.credentialId,
    ])
  })

  it.each([
    ['this device', 'platform', []],
    ['a security key', 'cross-platform', ['nfc', 'usb']],
  ])(
    'backs up with a passkey created on %s',
    async (_name, authenticatorAttachment, transports) => {
      installCredentials(async () =>
        created(authenticatorAttachment, transports),
      )

      const wrapped = await createAndWrapTinfoilKey({
        user: { id: new Uint8Array([1]), name: 'person@example.com' },
        key: EXPECTED_KEY,
        excludeCredentialIds: [],
      })

      await expect(
        passkeyKeyManager.unwrapKeyWithPRFResult({
          wrappedKey: wrapped!.wrappedKey,
          prfResult: { output: PRF_OUTPUT },
        }),
      ).resolves.toEqual(EXPECTED_KEY)
    },
  )

  it.each([
    ['through a phone', ['hybrid']],
    ['on a device', ['internal']],
    ['without saying how it is reached', []],
  ])(
    'backs nothing up with a passkey created elsewhere %s',
    async (_name, transports) => {
      installCredentials(async () => created('cross-platform', transports))

      await expect(
        createAndWrapTinfoilKey({
          user: { id: new Uint8Array([1]), name: 'person@example.com' },
          key: EXPECTED_KEY,
          excludeCredentialIds: [],
        }),
      ).rejects.toBeInstanceOf(PasskeyNotOnThisDeviceError)
      expect(getThisDevicePasskeyCredentialIds()).toEqual([])
    },
  )

  it('wraps a key again from the cache only after a ceremony with a passkey on this device', async () => {
    const credential = (authenticatorAttachment: string | null) => ({
      rawId: new Uint8Array([1, 2, 3]).buffer,
      authenticatorAttachment,
      getClientExtensionResults: () => ({
        prf: { enabled: true, results: { first: PRF_OUTPUT.slice().buffer } },
      }),
    })

    installCredentialEvaluation(async () => credential('cross-platform'))
    await evaluateTinfoilCredential([CREDENTIAL_ID])
    await expect(
      rewrapKeyWithCachedPasskey({ key: EXPECTED_KEY, securityKeys: [] }),
    ).resolves.toBeNull()

    installCredentialEvaluation(async () => credential('platform'))
    await evaluateTinfoilCredential([CREDENTIAL_ID])
    const wrapped = await rewrapKeyWithCachedPasskey({
      key: EXPECTED_KEY,
      securityKeys: [],
    })
    expect(wrapped?.wrappedKey.credentialId).toBe(CREDENTIAL_ID)
    await expect(
      passkeyKeyManager.unwrapKeyWithPRFResult({
        wrappedKey: wrapped!.wrappedKey,
        prfResult: { output: PRF_OUTPUT },
      }),
    ).resolves.toEqual(EXPECTED_KEY)

    // A later ceremony's output replaces the record of the earlier one.
    installCredentialEvaluation(async () => credential(null))
    await evaluateTinfoilCredential([CREDENTIAL_ID])
    await expect(
      rewrapKeyWithCachedPasskey({ key: EXPECTED_KEY, securityKeys: [] }),
    ).resolves.toBeNull()
  })

  it('wraps a key again with the output a security key gave elsewhere, once known as one', async () => {
    installCredentialEvaluation(async () => created('cross-platform', []))
    await evaluateTinfoilCredential([CREDENTIAL_ID])
    await expect(
      rewrapKeyWithCachedPasskey({ key: EXPECTED_KEY, securityKeys: [] }),
    ).resolves.toBeNull()

    // A key registry records the passkey as a security key.
    const named = await rewrapKeyWithCachedPasskey({
      key: EXPECTED_KEY,
      securityKeys: [CREDENTIAL_ID],
    })
    await expect(
      passkeyKeyManager.unwrapKeyWithPRFResult({
        wrappedKey: named!.wrappedKey,
        prfResult: { output: PRF_OUTPUT },
      }),
    ).resolves.toEqual(EXPECTED_KEY)

    // This browser created it as one.
    installCredentials(async () => created('cross-platform', ['usb']))
    await createAndWrapTinfoilKey({
      user: { id: new Uint8Array([1]), name: 'person@example.com' },
      key: EXPECTED_KEY,
      excludeCredentialIds: [],
    })
    installCredentialEvaluation(async () => created('cross-platform', []))
    await evaluateTinfoilCredential([CREDENTIAL_ID])
    await expect(
      rewrapKeyWithCachedPasskey({ key: EXPECTED_KEY, securityKeys: [] }),
    ).resolves.not.toBeNull()

    // Leaving the account forgets it.
    tinfoilPasskeyStorage.clear()
    installCredentialEvaluation(async () => created('cross-platform', []))
    await evaluateTinfoilCredential([CREDENTIAL_ID])
    await expect(
      rewrapKeyWithCachedPasskey({ key: EXPECTED_KEY, securityKeys: [] }),
    ).resolves.toBeNull()

    // A passkey this device created and syncs is no security key: reached
    // from a phone, it may give other output.
    installCredentials(async () => created('platform', ['hybrid', 'internal']))
    await createAndWrapTinfoilKey({
      user: { id: new Uint8Array([1]), name: 'person@example.com' },
      key: EXPECTED_KEY,
      excludeCredentialIds: [],
    })
    installCredentialEvaluation(async () => created('cross-platform', []))
    await evaluateTinfoilCredential([CREDENTIAL_ID])
    await expect(
      rewrapKeyWithCachedPasskey({ key: EXPECTED_KEY, securityKeys: [] }),
    ).resolves.toBeNull()
  })

  it('maps unsupported and timeout categories to existing UI errors', async () => {
    installCredentials(async () => ({
      rawId: new Uint8Array([1, 2, 3]).buffer,
      authenticatorAttachment: 'platform',
      getClientExtensionResults: () => ({}),
    }))
    await expect(
      createAndWrapTinfoilKey({
        user: { id: new Uint8Array([1]), name: 'person@example.com' },
        key: EXPECTED_KEY,
        excludeCredentialIds: [],
      }),
    ).rejects.toBeInstanceOf(PrfNotSupportedError)

    vi.useFakeTimers()
    installCredentials(() => new Promise(() => {}))
    const pending = createAndWrapTinfoilKey({
      user: { id: new Uint8Array([1]), name: 'person@example.com' },
      key: EXPECTED_KEY,
      excludeCredentialIds: [],
    })
    pending.catch(() => {})
    await vi.advanceTimersByTimeAsync(60_000)
    await expect(pending).rejects.toBeInstanceOf(PasskeyTimeoutError)
  })
})
