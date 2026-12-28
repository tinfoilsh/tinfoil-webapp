import { AutoLockScreen } from '@/components/auto-lock/auto-lock-screen'
import { USER_ENCRYPTION_KEY } from '@/constants/storage-keys'
import { authTokenManager } from '@/services/auth'
import {
  lockAccountStorage,
  readAutoLockState,
  stopLazyIndexedDBSweep,
} from '@/services/auto-lock/vault'
import { encryptionService } from '@/services/encryption/encryption-service'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  createPinLockBundle,
  PIN_LOCK_MIN_KDF_ITERATIONS,
  verifyPinLock,
  type PinLockBundle,
} from '@tinfoilsh/passkey-kit'
import { IDBKeyRange as FakeIDBKeyRange, IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const reloadMock = vi.fn().mockResolvedValue(undefined)
vi.mock('@clerk/react', () => ({
  useUser: () => ({ user: { id: 'user_lock_ui', reload: reloadMock } }),
}))

const USER_ID = 'user_lock_ui'

describe('AutoLockScreen', () => {
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    vi.stubGlobal('IDBKeyRange', FakeIDBKeyRange)
    await stopLazyIndexedDBSweep()
    localStorage.clear()
    sessionStorage.clear()
    encryptionService.clearKey({ persist: false })
    reloadMock.mockReset().mockResolvedValue(undefined)
    authTokenManager.initialize(async () => 'test-jwt')
  })

  afterEach(async () => {
    await stopLazyIndexedDBSweep()
    authTokenManager.reset()
  })

  it('rejects a wrong PIN and unlocks with the right PIN', async () => {
    const dek = await encryptionService.generateKey()
    await encryptionService.setKey(dek)
    const dekBytes = encryptionService.getCurrentKeyBytes()!
    const bundle = await createPinLockBundle('1234', {
      recoveryKey: dekBytes,
      kdfIterations: PIN_LOCK_MIN_KDF_ITERATIONS,
    })
    await lockAccountStorage(USER_ID, bundle)
    expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBeNull()

    const onUnlocked = vi.fn()
    render(
      <AutoLockScreen
        userId={USER_ID}
        config={{ timeout_minutes: 5, pin_bundle: bundle }}
        onUnlocked={onUnlocked}
      />,
    )

    const digit1 = screen.getByLabelText('Unlock PIN digit 1')
    fireEvent.change(digit1, { target: { value: '9999' } })
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect PIN')
    expect(onUnlocked).not.toHaveBeenCalled()
    expect(readAutoLockState(USER_ID)).not.toBeNull()

    fireEvent.change(digit1, { target: { value: '1234' } })
    await waitFor(() => expect(onUnlocked).toHaveBeenCalledOnce())
    expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBe(dek)
    expect(readAutoLockState(USER_ID)).toBeNull()
  })

  it('recovers via encryption key (DEK), saves a new PIN to controlplane, and unlocks without logout', async () => {
    const dek = await encryptionService.generateKey()
    await encryptionService.setKey(dek)
    const dekBytes = encryptionService.getCurrentKeyBytes()!
    const bundle = await createPinLockBundle('4321', {
      recoveryKey: dekBytes,
      kdfIterations: PIN_LOCK_MIN_KDF_ITERATIONS,
    })
    await lockAccountStorage(USER_ID, bundle)

    let savedPayload: {
      timeout_minutes: number
      pin_bundle: PinLockBundle
    } | null = null
    let seenRequest: {
      url: string
      method?: string
      authorization: string | null
      contentType: string | null
    } | null = null
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const headers = new Headers(init?.headers)
        seenRequest = {
          url: String(input),
          method: init?.method,
          authorization: headers.get('Authorization'),
          contentType: headers.get('Content-Type'),
        }
        savedPayload = JSON.parse(String(init?.body ?? '{}'))
        return Response.json({ auto_lock: savedPayload })
      }),
    )

    const onUnlocked = vi.fn()
    render(
      <AutoLockScreen
        userId={USER_ID}
        config={{ timeout_minutes: 5, pin_bundle: bundle }}
        onUnlocked={onUnlocked}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Forgot PIN?' }))
    fireEvent.change(screen.getByPlaceholderText('key_...'), {
      target: { value: dek },
    })
    fireEvent.click(
      screen.getByRole('button', { name: 'Verify encryption key' }),
    )

    const newPinInput = await screen.findByLabelText('New PIN digit 1')
    const confirmPinInput = screen.getByLabelText('Confirm new PIN digit 1')
    fireEvent.change(newPinInput, { target: { value: '8888' } })
    fireEvent.change(confirmPinInput, { target: { value: '8888' } })
    fireEvent.click(
      screen.getByRole('button', { name: 'Save new PIN & unlock' }),
    )

    await waitFor(() => expect(onUnlocked).toHaveBeenCalledOnce())
    expect(reloadMock).toHaveBeenCalledOnce()
    expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBe(dek)
    expect(seenRequest).toMatchObject({
      method: 'PUT',
      authorization: 'Bearer test-jwt',
      contentType: 'application/json',
    })
    expect(seenRequest!.url).toMatch(/\/api\/app\/auto-lock$/)
    expect(savedPayload).not.toBeNull()
    expect(savedPayload!.timeout_minutes).toBe(5)
    expect(await verifyPinLock(savedPayload!.pin_bundle, '8888')).toBe(true)
    expect(savedPayload!.pin_bundle.recovery).toBeDefined()
  })
})
