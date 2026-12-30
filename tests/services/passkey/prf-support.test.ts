import { resetPasskeyCapabilityCache } from '@/services/passkey/kit'
import {
  canRequestPasskey,
  isPrfSupported,
} from '@/services/passkey/prf-support'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe('prf-support', () => {
  const originalPublicKeyCredential = globalThis.PublicKeyCredential
  const originalCredentials = navigator.credentials

  beforeEach(() => {
    resetPasskeyCapabilityCache()
    Object.defineProperty(navigator, 'credentials', {
      value: { create: vi.fn(), get: vi.fn() },
      writable: true,
      configurable: true,
    })
  })

  afterEach(() => {
    // Restore original — always run even if the original was undefined,
    // otherwise a test that defines PublicKeyCredential will leak it.
    Object.defineProperty(globalThis, 'PublicKeyCredential', {
      value: originalPublicKeyCredential,
      writable: true,
      configurable: true,
    })
    Object.defineProperty(navigator, 'credentials', {
      value: originalCredentials,
      writable: true,
      configurable: true,
    })
  })

  it('should return false when PublicKeyCredential is not available', async () => {
    Object.defineProperty(window, 'PublicKeyCredential', {
      value: undefined,
      writable: true,
      configurable: true,
    })

    const result = await isPrfSupported()
    expect(result).toBe(false)
    expect(canRequestPasskey()).toBe(false)
  })

  it('allows requesting a saved passkey when the browser reports no native PRF', async () => {
    vi.stubGlobal('PublicKeyCredential', {
      getClientCapabilities: async () => ({ 'extension:prf': false }),
    })
    expect(await isPrfSupported()).toBe(false)
    expect(canRequestPasskey()).toBe(true)
    expect(navigator.credentials.get).not.toHaveBeenCalled()
    Object.defineProperty(navigator, 'credentials', {
      value: { create: vi.fn() },
    })
    expect(canRequestPasskey()).toBe(false)
  })

  it('should return true when platform authenticator is available (optimistic)', async () => {
    Object.defineProperty(window, 'PublicKeyCredential', {
      value: {
        isUserVerifyingPlatformAuthenticatorAvailable: vi
          .fn()
          .mockResolvedValue(true),
      },
      writable: true,
      configurable: true,
    })

    const result = await isPrfSupported()
    expect(result).toBe(true)
  })

  it('allows security keys and phones when this device has no platform authenticator', async () => {
    Object.defineProperty(window, 'PublicKeyCredential', {
      value: {
        isUserVerifyingPlatformAuthenticatorAvailable: vi
          .fn()
          .mockResolvedValue(false),
        getClientCapabilities: vi
          .fn()
          .mockResolvedValue({ 'extension:prf': true }),
      },
      writable: true,
      configurable: true,
    })

    const result = await isPrfSupported()
    expect(result).toBe(true)
  })
})
