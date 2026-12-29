import { AutoLockScreen } from '@/components/auto-lock/auto-lock-screen'
import { AUTO_LOCK_STATE, USER_ENCRYPTION_KEY } from '@/constants/storage-keys'
import { authTokenManager } from '@/services/auth'
import {
  readLastActivityAt,
  recordActivity,
} from '@/services/auto-lock/coordinator'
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
import { installVaultLock } from '../services/auto-lock-fixture'

const reloadMock = vi.fn().mockResolvedValue(undefined)
vi.mock('@clerk/react', () => ({
  useUser: () => ({ user: { id: 'user_lock_ui', reload: reloadMock } }),
}))

const USER_ID = 'user_lock_ui'

describe('AutoLockScreen', () => {
  beforeEach(async () => {
    installVaultLock()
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

  it('rejects a wrong PIN and unlocks on sequential single-input entry with the right PIN', async () => {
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
        loadPasskeys={async () => []}
        config={{ timeout_minutes: 5, pin_bundle: bundle }}
        onUnlocked={onUnlocked}
      />,
    )

    const pinInput = screen.getByLabelText('Unlock PIN')
    fireEvent.change(pinInput, { target: { value: '9999' } })
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect PIN')
    expect(onUnlocked).not.toHaveBeenCalled()
    expect(readAutoLockState(USER_ID)).not.toBeNull()

    // Type one digit at a time and verify each character registers immediately.
    fireEvent.change(pinInput, { target: { value: '1' } })
    expect(pinInput).toHaveValue('1')
    fireEvent.change(pinInput, { target: { value: '12' } })
    expect(pinInput).toHaveValue('12')
    fireEvent.change(pinInput, { target: { value: '123' } })
    expect(pinInput).toHaveValue('123')
    fireEvent.change(pinInput, { target: { value: '1234' } })

    await waitFor(() => expect(onUnlocked).toHaveBeenCalledOnce())
    expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBe(dek)
    expect(readAutoLockState(USER_ID)).toBeNull()
    expect(readLastActivityAt(USER_ID)).not.toBeNull()
  })

  it('retries a failed passkey lookup and cancels the pending lookup on return to PIN entry', async () => {
    const bundle = await createPinLockBundle('4321', {
      recoveryKey: crypto.getRandomValues(new Uint8Array(32)),
      kdfIterations: PIN_LOCK_MIN_KDF_ITERATIONS,
    })
    await lockAccountStorage(USER_ID, bundle)
    const loadPasskeys = vi
      .fn<(signal: AbortSignal) => Promise<[]>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(
        (signal) =>
          new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), {
              once: true,
            })
          }),
      )
      .mockResolvedValueOnce([])
    render(
      <AutoLockScreen
        userId={USER_ID}
        loadPasskeys={loadPasskeys}
        config={{ timeout_minutes: 5, pin_bundle: bundle }}
        onUnlocked={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Forgot PIN?' }))
    fireEvent.click(
      await screen.findByRole('button', { name: 'Retry passkey lookup' }),
    )
    expect(
      screen.getByRole('button', { name: /Checking passkeys/ }),
    ).toBeDisabled()
    const retry = loadPasskeys.mock.calls[1][0]
    expect(retry.aborted).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Back to PIN entry' }))
    expect(retry.aborted).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Forgot PIN?' }))
    expect(
      await screen.findByText(/No passkey is registered/),
    ).toBeInTheDocument()
    expect(readAutoLockState(USER_ID)?.publicKeyHex).toBe(bundle.publicKeyHex)
  })

  it('clears existing activity when turning off auto-lock after recovery', async () => {
    const dek = await encryptionService.generateKey()
    await encryptionService.setKey(dek)
    const bundle = await createPinLockBundle('4321', {
      recoveryKey: encryptionService.getCurrentKeyBytes()!,
      kdfIterations: PIN_LOCK_MIN_KDF_ITERATIONS,
    })
    await lockAccountStorage(USER_ID, bundle)
    recordActivity(USER_ID, { force: true })
    expect(readLastActivityAt(USER_ID)).not.toBeNull()
    const request = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', request)
    const onUnlocked = vi.fn()
    render(
      <AutoLockScreen
        userId={USER_ID}
        loadPasskeys={async () => []}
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
    fireEvent.click(
      await screen.findByRole('button', { name: 'Turn off auto-lock instead' }),
    )
    await waitFor(() => expect(onUnlocked).toHaveBeenCalledOnce())
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ pathname: '/api/app/auto-lock' }),
      expect.objectContaining({ method: 'DELETE' }),
    )
    expect(readLastActivityAt(USER_ID)).toBeNull()
    expect(readAutoLockState(USER_ID)).toBeNull()
    expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBe(dek)
  })

  it('recovers via encryption key (DEK), advances to confirm PIN after 4 digits, saves to controlplane, and unlocks without logout', async () => {
    const dek = await encryptionService.generateKey()
    await encryptionService.setKey(dek)
    const dekBytes = encryptionService.getCurrentKeyBytes()!
    const bundle = await createPinLockBundle('4321', {
      recoveryKey: dekBytes,
      kdfIterations: PIN_LOCK_MIN_KDF_ITERATIONS,
    })
    await lockAccountStorage(USER_ID, bundle)
    const idleSince = Date.now() - 2 * 60_000
    recordActivity(USER_ID, { force: true, now: idleSince })
    const remove = localStorage.removeItem.bind(localStorage)
    let activityAtUnlock: number | null = null
    vi.spyOn(localStorage, 'removeItem').mockImplementation((key) => {
      if (key === AUTO_LOCK_STATE)
        activityAtUnlock = readLastActivityAt(USER_ID)
      remove(key)
    })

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
        loadPasskeys={async () => []}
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

    // Step 1 shows only the initial New PIN entry, not Confirm yet.
    const pinInput = await screen.findByLabelText('New PIN')
    expect(screen.queryByLabelText('Confirm new PIN')).not.toBeInTheDocument()
    expect(readAutoLockState(USER_ID)?.publicKeyHex).toBe(bundle.publicKeyHex)
    expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBeNull()

    fireEvent.change(pinInput, { target: { value: '8888' } })

    // After 4 digits, the same input transitions into Confirm new PIN.
    const confirmInput = await screen.findByLabelText('Confirm new PIN')
    expect(confirmInput).toBe(pinInput)
    expect(confirmInput).toHaveValue('')

    // Mismatch keeps the user on Confirm and clears the value.
    fireEvent.change(confirmInput, { target: { value: '0000' } })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'PINs do not match',
    )
    expect(confirmInput).toHaveValue('')

    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ error: 'Try again' }, { status: 503 }),
    )
    fireEvent.change(confirmInput, { target: { value: '8888' } })
    await screen.findByText('Try again')
    expect(onUnlocked).not.toHaveBeenCalled()
    expect(readAutoLockState(USER_ID)?.publicKeyHex).toBe(bundle.publicKeyHex)
    expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBeNull()
    expect(activityAtUnlock).toBeNull()

    // Matching confirm PIN saves and unlocks automatically.
    const refresh = Promise.withResolvers<void>()
    reloadMock.mockReturnValueOnce(refresh.promise)
    fireEvent.change(confirmInput, { target: { value: '8888' } })
    await waitFor(() => expect(reloadMock).toHaveBeenCalledOnce())
    expect(readAutoLockState(USER_ID)?.publicKeyHex).toBe(bundle.publicKeyHex)
    expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBeNull()
    expect(activityAtUnlock).toBeNull()
    refresh.resolve()
    await waitFor(() => expect(onUnlocked).toHaveBeenCalledOnce())
    expect(activityAtUnlock).toBeGreaterThan(idleSince)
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
