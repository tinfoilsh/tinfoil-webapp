import { AutoLockSettings } from '@/components/auto-lock/auto-lock-settings'
import { LOCK_FRAMES } from '@/components/onboarding/lock-frames'
import { LogoLoading } from '@/components/ui/logo-loading'
import { AUTH_ACTIVE_USER_CHANGED_EVENT } from '@/constants/auth-events'
import {
  AUTH_ACTIVE_USER_ID,
  AUTO_LOCK_LAST_ACTIVITY,
  AUTO_LOCK_STATE,
  SECRET_PASSKEY_PRF_OUTPUT,
  SETTINGS_CLOUD_SYNC_ENABLED,
  SETTINGS_CLOUD_SYNC_EXPLICITLY_DISABLED,
  USER_ENCRYPTION_KEY,
  USER_PREFS_LOCAL_PROFILE,
  USER_PREFS_LOCAL_PROFILE_UPGRADED,
  WORKSPACE_DEVICE_ORGS,
  WORKSPACE_LAST_USED,
  WORKSPACE_SELECTED,
} from '@/constants/storage-keys'
import { useToast } from '@/hooks/use-toast'
import { authTokenManager } from '@/services/auth'
import { AUTO_LOCK_METADATA_KEY } from '@/services/auto-lock/config'
import {
  readLastActivityAt,
  recordActivity,
  resetAutoLockCoordinatorForTests,
} from '@/services/auto-lock/coordinator'
import {
  clearAutoLockStateSync,
  lockAccountStorage,
  readAutoLockState,
  stopLazyIndexedDBSweep,
  unlockAccountStorage,
} from '@/services/auto-lock/vault'
import { encryptionService } from '@/services/encryption/encryption-service'
import { localThreadStore } from '@/services/harness/local-threads'
import {
  INFERENCE_KEY_HEADER,
  WORKSPACE_HEADER,
} from '@/services/harness/protocol'
import {
  HarnessProvider,
  SESSION_RETRY_DELAYS_MS,
  useHarness,
} from '@/services/harness/provider'
import { activeHarnessAPI, harnessAPI } from '@/services/harness/runtime'
import { passkeyKeyManager } from '@/services/passkey/kit'
import { indexedDBStorage } from '@/services/storage/indexed-db'
import { useCurrentWorkspace } from '@/services/workspaces'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import * as passkeyKit from '@tinfoilsh/passkey-kit'
import {
  createPinLockBundle,
  PIN_LOCK_MIN_KDF_ITERATIONS,
} from '@tinfoilsh/passkey-kit'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeTimeouts, SEALED, testSession } from './harness-fixture'
import { installVaultLock } from './services/auto-lock-fixture'
import { storedThread } from './services/harness/thread-fixture'

const { auth, account, secure, controlplane } = vi.hoisted(() => ({
  auth: {
    isLoaded: true,
    userId: null as string | null,
    getToken: vi.fn<() => Promise<string | null>>(),
  },
  // The signed-in account's Clerk metadata.
  account: {
    metadata: {} as Record<string, unknown>,
    publicMetadata: {} as Record<string, unknown>,
    reload:
      vi.fn<
        () => Promise<{ id: string; publicMetadata: Record<string, unknown> }>
      >(),
  },
  secure: {
    fetch: vi.fn<(url: string, init: RequestInit) => Promise<Response>>(),
    ensureVerified: vi.fn(),
  },
  controlplane: vi.fn<typeof fetch>(),
}))

vi.mock('@tinfoilsh/passkey-kit', async (original) => ({
  ...(await original<typeof import('@tinfoilsh/passkey-kit')>()),
}))
vi.mock('@clerk/react', () => ({
  useAuth: () => ({ ...auth }),
  useUser: () => ({
    user: auth.userId
      ? {
          id: auth.userId,
          unsafeMetadata: account.metadata,
          publicMetadata: account.publicMetadata,
          reload: account.reload,
        }
      : null,
  }),
}))
vi.mock('@/services/harness/client', async (importOriginal) => {
  const { HarnessClient } =
    await importOriginal<typeof import('@/services/harness/client')>()
  return {
    HarnessClient: class extends HarnessClient {
      constructor(...args: ConstructorParameters<typeof HarnessClient>) {
        super(
          args[0],
          args[1],
          async () =>
            secure as unknown as Awaited<
              ReturnType<
                NonNullable<ConstructorParameters<typeof HarnessClient>[2]>
              >
            >,
          args[3],
        )
      }
    },
  }
})

// The key and its expiry: the harness reports the key's quota.
function issuance() {
  return Response.json({
    key: 'free_guest',
    is_free_tier: true,
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
  })
}

function SessionStatus() {
  const { session, keyReady, error } = useHarness()
  if (error) return <p role="alert">{error}</p>
  return (
    <p>
      {session?.user.anonymous && keyReady
        ? `Anonymous chat ready with ${session.rateLimit.remaining} requests`
        : 'Connecting'}
    </p>
  )
}

beforeEach(() => {
  auth.isLoaded = true
  auth.userId = null
  account.metadata = {}
  account.publicMetadata = {}
  account.reload.mockReset().mockImplementation(async () => ({
    id: auth.userId!,
    publicMetadata: account.publicMetadata,
  }))
  auth.getToken.mockReset().mockResolvedValue(null)
  secure.ensureVerified.mockReset().mockResolvedValue(undefined)
  secure.fetch.mockReset().mockImplementation(async (_url, init) => {
    if (new Headers(init.headers).get('Authorization') !== 'Bearer free_guest')
      return Response.json(
        {
          error: {
            code: 'UNAUTHENTICATED',
            message: 'An anonymous chat key is required',
            action: 'reauthenticate',
          },
        },
        { status: 401 },
      )
    return Response.json({
      ...testSession,
      rateLimit: {
        kind: 'free_daily',
        maxRequests: 10,
        remaining: 9,
        resetsAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
    })
  })
  controlplane.mockReset().mockImplementation(async () => issuance())
  vi.stubGlobal('fetch', controlplane)
  vi.stubEnv('NEXT_PUBLIC_HARNESS_ENCLAVE_URL', 'https://harness.example')
  vi.spyOn(encryptionService, 'initialize').mockResolvedValue(null)
})
afterEach(() => {
  authTokenManager.reset()
})

it('opens a signed-out session with an issued key without loading saved encryption keys', async () => {
  vi.mocked(encryptionService.initialize).mockRejectedValue(
    new Error('invalid saved key'),
  )
  render(
    <HarnessProvider>
      <SessionStatus />
    </HarnessProvider>,
  )
  await waitFor(() =>
    expect(
      screen.getByText('Anonymous chat ready with 9 requests'),
    ).toBeInTheDocument(),
  )
  expect(controlplane).toHaveBeenCalledTimes(1)
  expect(secure.fetch).toHaveBeenCalledTimes(1)
  expect(secure.fetch.mock.calls[0][0]).toBe(
    'https://harness.example/v1/session',
  )
  expect(encryptionService.initialize).not.toHaveBeenCalled()
  expect(authTokenManager.isSignedOut()).toBe(true)
  await expect(authTokenManager.getValidToken()).rejects.toMatchObject({
    reason: 'unavailable',
  })
})

it('does not request anonymous access when a signed-in account has no JWT', async () => {
  auth.userId = 'signed-in-account'
  render(
    <HarnessProvider>
      <SessionStatus />
    </HarnessProvider>,
  )
  await waitFor(() =>
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Authentication token is unavailable',
    ),
  )
  expect(controlplane).not.toHaveBeenCalled()
  expect(secure.fetch).not.toHaveBeenCalled()
  expect(authTokenManager.isSignedOut()).toBe(false)
  await expect(authTokenManager.getValidToken()).rejects.toMatchObject({
    reason: 'unavailable',
  })
})

it('aborts pending anonymous key issuance when the signed-in account changes', async () => {
  let resolve!: (response: Response) => void
  controlplane.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done
      }),
  )
  const view = render(
    <HarnessProvider>
      <SessionStatus />
    </HarnessProvider>,
  )
  await waitFor(() => expect(controlplane).toHaveBeenCalledTimes(1))
  const signal = controlplane.mock.calls[0][1]?.signal
  auth.userId = 'signed-in-account'
  view.rerender(
    <HarnessProvider>
      <SessionStatus />
    </HarnessProvider>,
  )
  expect(signal?.aborted).toBe(true)
  await act(async () => resolve(issuance()))
  expect(secure.fetch).not.toHaveBeenCalled()
  expect(controlplane).toHaveBeenCalledTimes(1)
})

it('shows the loader without contacting services until Clerk loads', async () => {
  auth.isLoaded = false
  render(
    <HarnessProvider>
      <SessionStatus />
    </HarnessProvider>,
  )
  expect(
    screen
      .getByRole('status', { name: 'Loading your session' })
      .querySelector('svg'),
  ).toBeInTheDocument()
  expect(screen.queryByText('Connecting')).not.toBeInTheDocument()
  expect(controlplane).not.toHaveBeenCalled()
  expect(secure.fetch).not.toHaveBeenCalled()
  await expect(authTokenManager.getValidToken()).rejects.toMatchObject({
    reason: 'not-initialized',
  })
})

it('opens a shared chat as a visitor before Clerk loads, and keeps that session until the page is left', async () => {
  auth.isLoaded = false
  // A new element each time, so a rerender reads the auth state again.
  const shared = () => (
    <HarnessProvider anonymous>
      <SessionStatus />
    </HarnessProvider>
  )
  const view = render(shared())
  await waitFor(() =>
    expect(
      screen.getByText('Anonymous chat ready with 9 requests'),
    ).toBeInTheDocument(),
  )
  const sent = () =>
    secure.fetch.mock.calls.map(([url, init]) => [
      url,
      new Headers(init.headers).get('Authorization'),
    ])
  expect(sent()).toEqual([
    ['https://harness.example/v1/session', 'Bearer free_guest'],
  ])

  // Clerk loads a signed-in account, which the shared chat does not use.
  auth.isLoaded = true
  auth.userId = 'alice'
  auth.getToken.mockResolvedValue('alice-jwt')
  view.rerender(shared())
  await act(async () => {})

  expect(
    screen.getByText('Anonymous chat ready with 9 requests'),
  ).toBeInTheDocument()
  expect(sent()).toEqual([
    ['https://harness.example/v1/session', 'Bearer free_guest'],
  ])
  expect(auth.getToken).not.toHaveBeenCalled()
  await expect(authTokenManager.getValidToken()).rejects.toMatchObject({
    reason: 'not-initialized',
  })

  // Another page opens the account's own session.
  secure.fetch.mockImplementation(async () =>
    Response.json({ ...testSession, user: { id: 'alice', anonymous: false } }),
  )
  view.rerender(
    <HarnessProvider>
      <SessionStatus />
    </HarnessProvider>,
  )
  await waitFor(() => expect(secure.fetch).toHaveBeenCalledTimes(2))
  expect(sent()[1]).toEqual([
    'https://harness.example/v1/session',
    'Bearer alice-jwt',
  ])
  await waitFor(() =>
    expect(screen.getByText('Connecting')).toBeInTheDocument(),
  )
})

// A refusal the enclave sealed, as the harness gives one.
function refusal(error: Record<string, unknown>, status: number) {
  return Response.json({ error }, { status, headers: SEALED })
}

// Lets a load do what it does between two waits, without passing a wait.
const settle = () => act(() => vi.advanceTimersByTimeAsync(0))

describe('a session that fails to load', () => {
  it.each([
    {
      failure: 'cannot be reached',
      fail: () =>
        secure.fetch.mockRejectedValueOnce(new TypeError('Failed to fetch')),
      shown: 'Failed to fetch',
      wait: SESSION_RETRY_DELAYS_MS[0],
    },
    {
      failure: 'names a longer wait',
      fail: () =>
        secure.fetch.mockResolvedValueOnce(
          refusal(
            {
              code: 'UPSTREAM_REFUSED',
              message: 'The chat service is starting',
              action: 'retry',
              retryAfter: 5,
            },
            503,
          ),
        ),
      shown: 'The chat service is starting',
      wait: 5_000,
    },
  ])(
    'loads on its own once a chat service that $failure answers',
    async ({ fail, shown, wait }) => {
      fakeTimeouts()
      fail()
      render(
        <HarnessProvider>
          <SessionStatus />
        </HarnessProvider>,
      )
      await settle()
      expect(screen.getByRole('alert')).toHaveTextContent(shown)

      await act(() => vi.advanceTimersByTimeAsync(wait - 1))
      expect(secure.fetch).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('alert')).toHaveTextContent(shown)

      await act(() => vi.advanceTimersByTimeAsync(1))
      expect(secure.fetch).toHaveBeenCalledTimes(2)
      expect(
        screen.getByText('Anonymous chat ready with 9 requests'),
      ).toBeInTheDocument()
    },
  )

  it.each([
    {
      failure: 'the chat service refuses for good',
      fail: () =>
        secure.fetch.mockResolvedValue(
          refusal(
            {
              code: 'BAD_REQUEST',
              message: 'This client is too old',
              action: 'stop',
            },
            400,
          ),
        ),
      shown: 'This client is too old',
    },
    {
      failure: 'a signed-in account has no JWT',
      fail: () => {
        auth.userId = 'signed-in-account'
      },
      shown: 'Authentication token is unavailable',
    },
  ])('is not asked for again when $failure', async ({ fail, shown }) => {
    fakeTimeouts()
    fail()
    render(
      <HarnessProvider>
        <SessionStatus />
      </HarnessProvider>,
    )
    await settle()
    expect(screen.getByRole('alert')).toHaveTextContent(shown)
    const requests = secure.fetch.mock.calls.length
    const tokens = auth.getToken.mock.calls.length

    await act(() =>
      vi.advanceTimersByTimeAsync(
        SESSION_RETRY_DELAYS_MS.reduce((sum, ms) => sum + ms, 0),
      ),
    )

    expect(secure.fetch).toHaveBeenCalledTimes(requests)
    expect(auth.getToken).toHaveBeenCalledTimes(tokens)
    expect(screen.getByRole('alert')).toHaveTextContent(shown)
  })

  it('leaves a load that waits to the one asked for after it', async () => {
    fakeTimeouts()
    secure.fetch.mockRejectedValue(new TypeError('Failed to fetch'))
    render(
      <HarnessProvider>
        <SessionStatus />
      </HarnessProvider>,
    )
    await settle()
    expect(secure.fetch).toHaveBeenCalledTimes(1)

    act(() => {
      window.dispatchEvent(new Event(AUTH_ACTIVE_USER_CHANGED_EVENT))
    })
    await settle()
    expect(secure.fetch).toHaveBeenCalledTimes(2)

    await act(() => vi.advanceTimersByTimeAsync(SESSION_RETRY_DELAYS_MS[0]))
    expect(secure.fetch).toHaveBeenCalledTimes(3)
  })

  it('keeps trying a load when the one asked for after it never starts', async () => {
    fakeTimeouts()
    auth.userId = 'signed-in-account'
    auth.getToken.mockResolvedValue('signed-in-jwt')
    let initialize!: () => void
    vi.mocked(encryptionService.initialize)
      .mockReturnValueOnce(
        new Promise((done) => {
          initialize = () => done(null)
        }),
      )
      .mockRejectedValueOnce(new Error('invalid saved key'))
    secure.fetch
      .mockReset()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockImplementation(async () =>
        Response.json({
          ...testSession,
          user: { id: 'signed-in-account', anonymous: false },
        }),
      )
    render(
      <HarnessProvider>
        <SessionStatus />
      </HarnessProvider>,
    )
    await settle()
    act(() => {
      window.dispatchEvent(new Event(AUTH_ACTIVE_USER_CHANGED_EVENT))
    })
    await settle()
    expect(screen.getByRole('alert')).toHaveTextContent('invalid saved key')
    expect(secure.fetch).not.toHaveBeenCalled()

    await act(async () => initialize())
    await settle()
    expect(secure.fetch).toHaveBeenCalledTimes(1)

    await act(() => vi.advanceTimersByTimeAsync(SESSION_RETRY_DELAYS_MS[0]))
    expect(secure.fetch).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Connecting')).toBeInTheDocument()
  })
})

function StorageMode() {
  const { session, keyReady, profileReady, profile } = useHarness()
  if (!session || !profileReady) return <p>Loading settings</p>
  return (
    <p>
      {`${keyReady ? 'Key ready' : 'No key'} with ${profile.nickname ?? 'no nickname'}`}
    </p>
  )
}

describe('signed-in storage modes', () => {
  beforeEach(() => {
    auth.userId = 'storage-user'
    auth.getToken.mockReset().mockResolvedValue('signed-in-jwt')
    secure.fetch.mockReset().mockImplementation(async (url) =>
      String(url).endsWith('/v1/session')
        ? Response.json({
            ...testSession,
            user: { id: 'storage-user', anonymous: false },
          })
        : Response.json(
            {
              error: {
                code: 'BAD_REQUEST',
                message: 'Unexpected request',
                action: 'stop',
              },
            },
            { status: 400 },
          ),
    )
  })

  it('reads an account’s local settings without the harness when it does not sync', async () => {
    localStorage.setItem(
      USER_PREFS_LOCAL_PROFILE,
      JSON.stringify({ nickname: 'Local Sam' }),
    )
    localStorage.setItem(USER_PREFS_LOCAL_PROFILE_UPGRADED, 'true')
    render(
      <HarnessProvider>
        <StorageMode />
      </HarnessProvider>,
    )
    await waitFor(() =>
      expect(screen.getByText('No key with Local Sam')).toBeInTheDocument(),
    )
    expect(secure.fetch.mock.calls.map(([url]) => url)).toEqual([
      'https://harness.example/v1/session',
    ])
    expect(localStorage.getItem(SETTINGS_CLOUD_SYNC_ENABLED)).toBeNull()
  })

  it.each([
    { disabled: null, enabled: 'true' },
    { disabled: 'true', enabled: null },
  ])(
    'turns cloud sync on for a key on this device unless it was turned off ($disabled)',
    async ({ disabled, enabled }) => {
      localStorage.setItem(USER_ENCRYPTION_KEY, `key_${'cd'.repeat(32)}`)
      if (disabled)
        localStorage.setItem(SETTINGS_CLOUD_SYNC_EXPLICITLY_DISABLED, disabled)
      render(
        <HarnessProvider>
          <StorageMode />
        </HarnessProvider>,
      )
      // The session is requested once the saved key has been checked.
      await waitFor(() =>
        expect(secure.fetch.mock.calls[0]?.[0]).toBe(
          'https://harness.example/v1/session',
        ),
      )
      expect(encryptionService.initialize).toHaveBeenCalledOnce()
      expect(localStorage.getItem(SETTINGS_CLOUD_SYNC_ENABLED)).toBe(enabled)
    },
  )
})

describe('organization workspaces', () => {
  const ACME = { org: 'org_acme', name: 'Acme' }
  const PERSONAL_KEY = `key_${'a1'.repeat(32)}`
  const ACME_KEY = `key_${'b2'.repeat(32)}`
  const tokenFor = (url: string) =>
    new URL(url).searchParams.get('org_id') ?? 'personal'

  function WorkspaceStatus() {
    const { session, error } = useHarness()
    const workspace = useCurrentWorkspace()
    const { toasts } = useToast()
    return (
      <>
        {error && <p role="alert">{error}</p>}
        <p>
          {session
            ? `${workspace?.name ?? 'Personal'} session for ${session.user.org ?? 'no organization'}`
            : 'Connecting'}
        </p>
        {toasts.map((shown) => (
          <p key={shown.id}>
            {shown.title}: {shown.description}
          </p>
        ))}
      </>
    )
  }

  beforeEach(() => {
    auth.userId = 'user_alice'
    auth.getToken.mockReset().mockResolvedValue('clerk')
    localStorage.setItem(AUTH_ACTIVE_USER_ID, 'user_alice')
    controlplane.mockReset().mockImplementation(async (url) =>
      Response.json({
        key: `${tokenFor(String(url))}-token`,
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      }),
    )
    secure.fetch.mockReset().mockImplementation(async (url, init) => {
      const org = new Headers(init.headers).get(WORKSPACE_HEADER)
      return String(url).endsWith('/v1/session')
        ? Response.json({
            ...testSession,
            user: {
              id: 'user_alice',
              anonymous: false,
              ...(org ? { org } : {}),
            },
          })
        : Response.json({}, { status: 400, headers: SEALED })
    })
  })

  // What each request to the harness named as its workspace and chat access.
  const sent = () =>
    secure.fetch.mock.calls.map(([url, init]) => {
      const headers = new Headers(init.headers)
      return [
        url,
        headers.get(WORKSPACE_HEADER),
        headers.get(INFERENCE_KEY_HEADER),
      ]
    })

  describe('idle PIN lock', () => {
    const userId = 'user_alice'
    const minute = 60_000
    const chat = () => (
      <HarnessProvider>
        <WorkspaceStatus />
        <AutoLockSettings isDarkMode isSignedIn />
      </HarnessProvider>
    )
    let view: ReturnType<typeof render>

    beforeEach(async () => {
      installVaultLock()
      vi.stubGlobal('indexedDB', new IDBFactory())
      vi.stubGlobal('IDBKeyRange', IDBKeyRange)
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
      account.publicMetadata[AUTO_LOCK_METADATA_KEY] = {
        timeout_minutes: 1,
        pin_bundle: await createPinLockBundle('0123', {
          kdfIterations: PIN_LOCK_MIN_KDF_ITERATIONS,
        }),
      }
      view = render(chat())
      await screen.findByText('Personal session for no organization')
      expect(readLastActivityAt(userId)).toBe(Date.now())
    })

    afterEach(async () => {
      vi.useRealTimers()
      await stopLazyIndexedDBSweep()
      clearAutoLockStateSync()
      indexedDBStorage.closeConnection()
      resetAutoLockCoordinatorForTests()
    })

    function turnOff() {
      fireEvent.click(
        screen.getByRole('button', { name: 'Turn off auto-lock' }),
      )
      fireEvent.change(screen.getByLabelText('Current PIN'), {
        target: { value: '0123' },
      })
    }

    it('stops the one-minute timer even if Clerk still shows the disabled PIN', async () => {
      controlplane.mockResolvedValueOnce(Response.json({ auto_lock: null }))
      turnOff()
      await screen.findByText('Auto-lock disabled.')
      expect(readLastActivityAt(userId)).toBeNull()

      await act(() => vi.advanceTimersByTimeAsync(minute * 2))
      fireEvent(document, new Event('visibilitychange'))
      fireEvent.keyDown(window, { key: 'a' })
      expect(readLastActivityAt(userId)).toBeNull()
      expect(readAutoLockState(userId)).toBeNull()
      expect(screen.queryByLabelText('Unlock PIN')).toBeNull()
      expect(
        screen.getByRole('button', { name: 'Set up auto-lock PIN' }),
      ).toBeEnabled()

      const replacement = await createPinLockBundle('5678', {
        kdfIterations: PIN_LOCK_MIN_KDF_ITERATIONS,
      })
      account.publicMetadata[AUTO_LOCK_METADATA_KEY] = {
        timeout_minutes: 1,
        pin_bundle: replacement,
      }
      view.rerender(chat())
      expect(readLastActivityAt(userId)).toBe(Date.now())
      await act(() => vi.advanceTimersByTimeAsync(minute))
      expect(await screen.findByLabelText('Unlock PIN')).toBeEnabled()
      expect(readAutoLockState(userId)?.publicKeyHex).toBe(
        replacement.publicKeyHex,
      )
    })

    it('keeps the one-minute lock armed if the server refuses to disable it', async () => {
      controlplane.mockResolvedValueOnce(
        Response.json({ error: 'Change refused' }, { status: 403 }),
      )
      turnOff()
      await screen.findByText('Change refused')
      await act(() => vi.advanceTimersByTimeAsync(minute))
      expect(await screen.findByLabelText('Unlock PIN')).toBeEnabled()
      expect(readAutoLockState(userId)?.lockedAt).toBe(Date.now())
    })

    it('resumes after another tab recovers a PIN and uses the new PIN on the next idle lock', async () => {
      await act(() => vi.advanceTimersByTimeAsync(2 * minute))
      await screen.findByLabelText('Unlock PIN')
      const original = readAutoLockState(userId)!.bundle!
      const replacement = await createPinLockBundle('4567', {
        kdfIterations: PIN_LOCK_MIN_KDF_ITERATIONS,
      })
      const oldValue = localStorage.getItem(AUTO_LOCK_STATE)
      account.publicMetadata[AUTO_LOCK_METADATA_KEY] = {
        timeout_minutes: 1,
        pin_bundle: replacement,
      }
      await unlockAccountStorage(
        userId,
        original,
        { kind: 'pin', pin: '0123' },
        () => recordActivity(userId, { force: true }),
      )
      fireEvent(
        window,
        new StorageEvent('storage', {
          key: AUTO_LOCK_STATE,
          oldValue,
          newValue: null,
        }),
      )
      await screen.findByText('Personal session for no organization')
      expect(account.reload).toHaveBeenCalledOnce()
      expect(readAutoLockState(userId)).toBeNull()
      await act(() => vi.advanceTimersByTimeAsync(minute))
      await screen.findByLabelText('Unlock PIN')
      expect(readAutoLockState(userId)?.publicKeyHex).toBe(
        replacement.publicKeyHex,
      )
    })

    function clearActivityInAnotherTab() {
      const oldValue = localStorage.getItem(AUTO_LOCK_LAST_ACTIVITY)
      localStorage.removeItem(AUTO_LOCK_LAST_ACTIVITY)
      fireEvent(
        window,
        new StorageEvent('storage', {
          key: AUTO_LOCK_LAST_ACTIVITY,
          oldValue,
          newValue: null,
        }),
      )
    }

    async function reachIdleDeadlineDuringRefresh() {
      const check =
        Promise.withResolvers<Awaited<ReturnType<typeof account.reload>>>()
      account.reload.mockReturnValueOnce(check.promise)
      await act(() => vi.advanceTimersByTimeAsync(minute - 1))
      clearActivityInAnotherTab()
      await act(() => vi.advanceTimersByTimeAsync(1))
      expect(screen.getByRole('button', { name: 'Lock now' })).toBeEnabled()
      expect(readAutoLockState(userId)).toBeNull()
      return check
    }

    it('refreshes the PIN setting when another tab clears this account’s activity', async () => {
      const check = await reachIdleDeadlineDuringRefresh()
      await act(async () => check.resolve({ id: userId, publicMetadata: {} }))
      await screen.findByRole('button', { name: 'Set up auto-lock PIN' })
      await act(() => vi.advanceTimersByTimeAsync(minute * 2))
      expect(readAutoLockState(userId)).toBeNull()
      expect(screen.queryByLabelText('Unlock PIN')).toBeNull()
    })

    it.each(['enabled', 'offline'])(
      'rechecks an overdue lock after a pending refresh ends (%s)',
      async (state) => {
        const check = await reachIdleDeadlineDuringRefresh()
        await act(async () => {
          if (state === 'offline') check.reject(new Error('Offline'))
          else
            check.resolve({
              id: userId,
              publicMetadata: account.publicMetadata,
            })
        })
        expect(await screen.findByLabelText('Unlock PIN')).toBeEnabled()
        expect(readAutoLockState(userId)?.lockedAt).toBe(Date.now())
      },
    )

    it('discards an unfinished lock before it can write a vault for a disabled PIN', async () => {
      const started = Promise.withResolvers<void>()
      const resume = Promise.withResolvers<void>()
      const seal = passkeyKit.sealForPinLock
      vi.spyOn(passkeyKit, 'sealForPinLock').mockImplementationOnce(
        async (...args) => {
          const sealed = await seal(...args)
          started.resolve()
          await resume.promise
          return sealed
        },
      )
      localStorage.setItem(USER_ENCRYPTION_KEY, PERSONAL_KEY)
      account.reload.mockResolvedValueOnce({ id: userId, publicMetadata: {} })
      await act(() => vi.advanceTimersByTimeAsync(minute))
      await started.promise
      clearActivityInAnotherTab()
      await screen.findByRole('button', { name: 'Set up auto-lock PIN' })
      await act(async () => resume.resolve())
      expect(readAutoLockState(userId)).toBeNull()
      expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBe(PERSONAL_KEY)
      expect(screen.queryByLabelText('Unlock PIN')).toBeNull()
      const store = localThreadStore('device')
      const thread = storedThread('after-cancellation')
      await store.add(thread, new Map())
      expect(await store.get(thread.id)).toEqual(thread)
    })
  })

  it.each([null, ACME])(
    'recovers a locked passkey in workspace %j without activating chat',
    async (workspace) => {
      vi.stubGlobal('indexedDB', new IDBFactory())
      vi.stubGlobal('IDBKeyRange', IDBKeyRange)
      const userId = 'user_alice'
      if (workspace)
        sessionStorage.setItem(
          WORKSPACE_SELECTED,
          JSON.stringify({ userId, workspace }),
        )
      const key = encryptionService.getAlternativeKeyBytes(
        workspace ? ACME_KEY : PERSONAL_KEY,
      )!
      const output = crypto.getRandomValues(new Uint8Array(32))
      const wrapped = await passkeyKeyManager.wrapKeyWithPRFResult({
        credentialId: 'AQID',
        keyMaterial: key,
        prfResult: { output },
      })
      const bundle = await createPinLockBundle('0123', {
        recoveryKey: key,
        kdfIterations: PIN_LOCK_MIN_KDF_ITERATIONS,
      })
      account.publicMetadata[AUTO_LOCK_METADATA_KEY] = {
        timeout_minutes: 1,
        pin_bundle: bundle,
      }
      const original = Object.getOwnPropertyDescriptor(navigator, 'credentials')
      const get = vi.fn(async () => ({
        rawId: new Uint8Array([1, 2, 3]).buffer,
        authenticatorAttachment: 'platform',
        getClientExtensionResults: () => ({
          prf: { results: { first: output.buffer } },
        }),
      }))
      Object.defineProperty(navigator, 'credentials', {
        configurable: true,
        value: { get, create: vi.fn() },
      })
      const view = render(
        <HarnessProvider>
          <WorkspaceStatus />
          <AutoLockSettings isDarkMode isSignedIn />
        </HarnessProvider>,
      )
      try {
        await screen.findByText(
          workspace
            ? 'Acme session for org_acme'
            : 'Personal session for no organization',
        )
        fireEvent.click(screen.getByRole('button', { name: 'Lock now' }))
        await screen.findByLabelText('Unlock PIN')
        expect(activeHarnessAPI()).toBeUndefined()
        secure.fetch.mockClear()
        if (workspace)
          secure.fetch.mockImplementationOnce(async () =>
            Response.json({
              ...testSession,
              user: { id: userId, anonymous: false, org: workspace.org },
            }),
          )
        secure.fetch.mockImplementationOnce(async () =>
          Response.json({
            key_id: 'current',
            bundles: {
              AQID: {
                credential_id: 'AQID',
                kek_iv: wrapped.kekIvHex,
                encrypted_keys: wrapped.wrappedKeyHex,
              },
            },
          }),
        )
        fireEvent.click(screen.getByRole('button', { name: 'Forgot PIN?' }))
        const verify = await screen.findByRole('button', {
          name: 'Verify with passkey',
        })
        expect(sent()).toEqual(
          workspace
            ? [
                [
                  'https://harness.example/v1/session',
                  ACME.org,
                  'org_acme-token',
                ],
                [
                  'https://harness.example/v1/keys/current',
                  ACME.org,
                  'org_acme-token',
                ],
              ]
            : [
                [
                  'https://harness.example/v1/keys/current',
                  null,
                  'personal-token',
                ],
              ],
        )
        const request = secure.fetch.mock.calls.at(-1)![1]
        expect(new Headers(request.headers).get('Authorization')).toBe(
          'Bearer clerk',
        )
        expect(JSON.parse(String(request.body))).toEqual({})
        expect(get).not.toHaveBeenCalled()
        fireEvent.click(verify)
        await screen.findByLabelText('New PIN')
        expect(get).toHaveBeenCalledOnce()
        expect(readAutoLockState(userId)?.publicKeyHex).toBe(
          bundle.publicKeyHex,
        )
        expect(activeHarnessAPI()).toBeUndefined()
        expect(localStorage.getItem(SECRET_PASSKEY_PRF_OUTPUT)).toBeNull()
      } finally {
        view.unmount()
        if (original) Object.defineProperty(navigator, 'credentials', original)
        else Reflect.deleteProperty(navigator, 'credentials')
        await stopLazyIndexedDBSweep()
        clearAutoLockStateSync()
        resetAutoLockCoordinatorForTests()
      }
    },
  )

  it('opens the same PIN lock and waits for chat before fading it out without another loading screen', async () => {
    installVaultLock()
    vi.stubGlobal('indexedDB', new IDBFactory())
    vi.stubGlobal('IDBKeyRange', IDBKeyRange)
    const bundle = await createPinLockBundle('0123', {
      kdfIterations: PIN_LOCK_MIN_KDF_ITERATIONS,
    })
    await lockAccountStorage('user_alice', bundle)
    const pending = Promise.withResolvers<Response>()
    secure.fetch.mockImplementationOnce(() => pending.promise)
    function Chat() {
      const { session } = useHarness()
      const [ready, setReady] = useState(false)
      return ready ? (
        <p>Chats ready</p>
      ) : (
        <LogoLoading isLoading={!session} onFinished={() => setReady(true)} />
      )
    }
    const { container } = render(
      <HarnessProvider>
        <Chat />
      </HarnessProvider>,
    )
    const lock = container.querySelector('path')!
    const input = screen.getByLabelText('Unlock PIN')
    expect(lock).toHaveAttribute('d', LOCK_FRAMES.at(-1))
    expect(secure.fetch).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: '0123' } })
    await waitFor(() => expect(secure.fetch).toHaveBeenCalledOnce())
    await waitFor(() => expect(lock).toHaveAttribute('d', LOCK_FRAMES[0]))
    expect(input).toBeDisabled()
    expect(container.querySelectorAll('.app-shell')).toHaveLength(1)
    expect(screen.queryByText('Chats ready')).not.toBeInTheDocument()
    await act(async () =>
      pending.resolve(
        Response.json({
          ...testSession,
          user: { id: 'user_alice', anonymous: false },
        }),
      ),
    )
    await screen.findByText('Chats ready')
    await waitFor(() => expect(lock).not.toBeInTheDocument())
    expect(input).not.toBeInTheDocument()
    expect(container.querySelector('.app-shell')).toBeNull()
  })

  it('opens the workspace the tab chose with its seat’s chat access', async () => {
    sessionStorage.setItem(
      WORKSPACE_SELECTED,
      JSON.stringify({ userId: 'user_alice', workspace: ACME }),
    )
    render(
      <HarnessProvider>
        <WorkspaceStatus />
      </HarnessProvider>,
    )
    await waitFor(() =>
      expect(screen.getByText('Acme session for org_acme')).toBeInTheDocument(),
    )
    expect(sent()).toEqual([
      ['https://harness.example/v1/session', 'org_acme', 'org_acme-token'],
    ])
    expect(localStorage.getItem(AUTH_ACTIVE_USER_ID)).toBe('user_alice')
  })

  it('refreshes choices on window focus and stops when the account leaves', async () => {
    const { unmount } = render(
      <HarnessProvider>
        <WorkspaceStatus />
      </HarnessProvider>,
    )
    await screen.findByText('Personal session for no organization')
    fireEvent.focus(window)
    expect(account.reload).toHaveBeenCalledOnce()
    fireEvent(document, new Event('visibilitychange'))
    expect(account.reload).toHaveBeenCalledOnce()
    await act(async () => {})
    fireEvent(document, new Event('visibilitychange'))
    expect(account.reload).toHaveBeenCalledTimes(2)
    unmount()
    await act(async () => {})
    fireEvent.focus(window)
    fireEvent(document, new Event('visibilitychange'))
    expect(account.reload).toHaveBeenCalledTimes(2)
  })

  it('does not request paid access solely because the switch defaults on or is re-enabled', async () => {
    const { rerender } = render(
      <HarnessProvider>
        <WorkspaceStatus />
      </HarnessProvider>,
    )
    await screen.findByText('Personal session for no organization')
    const mints = () =>
      controlplane.mock.calls.map(([url]) => new URL(String(url)).search)
    expect(mints()).toEqual([''])
    account.metadata = {
      api_credits_enabled_personal: false,
      api_credits_enabled_org_acme: true,
    }
    rerender(
      <HarnessProvider>
        <WorkspaceStatus />
      </HarnessProvider>,
    )
    await act(() => harnessAPI().client.renewCredential())
    expect(mints().at(-1)).toBe('')
    account.metadata = {
      api_credits_enabled_personal: true,
      api_credits_enabled_org_acme: false,
    }
    rerender(
      <HarnessProvider>
        <WorkspaceStatus />
      </HarnessProvider>,
    )
    await act(() => harnessAPI().client.renewCredential())
    expect(mints()).toEqual(['', '', ''])
  })

  it('requires confirmation even in a workspace on the legacy allowlist', async () => {
    account.metadata = { api_credits_workspaces: ['org_acme'] }
    const { unmount } = render(
      <HarnessProvider>
        <WorkspaceStatus />
      </HarnessProvider>,
    )
    await waitFor(() =>
      expect(
        screen.getByText('Personal session for no organization'),
      ).toBeInTheDocument(),
    )
    unmount()

    sessionStorage.setItem(
      WORKSPACE_SELECTED,
      JSON.stringify({ userId: 'user_alice', workspace: ACME }),
    )
    const { rerender } = render(
      <HarnessProvider>
        <WorkspaceStatus />
      </HarnessProvider>,
    )
    await waitFor(() =>
      expect(screen.getByText('Acme session for org_acme')).toBeInTheDocument(),
    )
    const mints = () =>
      controlplane.mock.calls.map(([url]) => new URL(String(url)).search)
    expect(mints()).toEqual(['', '?org_id=org_acme'])

    // The user turns them off, as in settings on another device.
    account.metadata = { api_credits_workspaces: [] }
    rerender(
      <HarnessProvider>
        <WorkspaceStatus />
      </HarnessProvider>,
    )
    await act(() => harnessAPI().client.renewCredential())
    expect(mints().at(-1)).toBe('?org_id=org_acme')
  })

  it('opens a new tab in the workspace its user last chose, and another user’s choice in none', async () => {
    localStorage.setItem(
      WORKSPACE_LAST_USED,
      JSON.stringify({ userId: 'user_bob', workspace: ACME }),
    )
    const { unmount } = render(
      <HarnessProvider>
        <WorkspaceStatus />
      </HarnessProvider>,
    )
    await waitFor(() =>
      expect(
        screen.getByText('Personal session for no organization'),
      ).toBeInTheDocument(),
    )
    expect(sent()).toEqual([
      ['https://harness.example/v1/session', null, 'personal-token'],
    ])
    unmount()

    // A new tab, whose user last chose Acme.
    sessionStorage.clear()
    localStorage.setItem(
      WORKSPACE_LAST_USED,
      JSON.stringify({ userId: 'user_alice', workspace: ACME }),
    )
    render(
      <HarnessProvider>
        <WorkspaceStatus />
      </HarnessProvider>,
    )
    await waitFor(() =>
      expect(screen.getByText('Acme session for org_acme')).toBeInTheDocument(),
    )
  })

  it('opens the personal workspace instead of one the device cannot record', async () => {
    sessionStorage.setItem(
      WORKSPACE_SELECTED,
      JSON.stringify({ userId: 'user_alice', workspace: ACME }),
    )
    const setItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === WORKSPACE_DEVICE_ORGS)
        throw new DOMException('Storage is full', 'QuotaExceededError')
      setItem(key, value)
    })
    render(
      <HarnessProvider>
        <WorkspaceStatus />
      </HarnessProvider>,
    )
    await waitFor(() =>
      expect(
        screen.getByText('Personal session for no organization'),
      ).toBeInTheDocument(),
    )
    expect(screen.getByText(/^Acme could not be opened/)).toBeInTheDocument()
    expect(sent()).toEqual([
      ['https://harness.example/v1/session', null, 'personal-token'],
    ])
  })

  it('keeps a tab in the workspace it opened after another tab switches', async () => {
    localStorage.setItem(
      WORKSPACE_LAST_USED,
      JSON.stringify({ userId: 'user_alice', workspace: ACME }),
    )
    const { unmount } = render(
      <HarnessProvider>
        <WorkspaceStatus />
      </HarnessProvider>,
    )
    await waitFor(() =>
      expect(screen.getByText('Acme session for org_acme')).toBeInTheDocument(),
    )
    unmount()

    localStorage.setItem(
      WORKSPACE_LAST_USED,
      JSON.stringify({ userId: 'user_alice', workspace: null }),
    )
    render(
      <HarnessProvider>
        <WorkspaceStatus />
      </HarnessProvider>,
    )
    await waitFor(() =>
      expect(screen.getByText('Acme session for org_acme')).toBeInTheDocument(),
    )
  })

  it('leaves a workspace whose seat is gone for the personal one, keeping the data of both', async () => {
    vi.spyOn(window.location, 'assign').mockImplementation(() => {})
    sessionStorage.setItem(
      WORKSPACE_SELECTED,
      JSON.stringify({ userId: 'user_alice', workspace: ACME }),
    )
    localStorage.setItem(USER_ENCRYPTION_KEY, PERSONAL_KEY)
    localStorage.setItem(`${USER_ENCRYPTION_KEY}:org_acme`, ACME_KEY)
    controlplane.mockImplementation(async () =>
      Response.json(
        { error: 'No active seat', code: 'CHAT_SEAT_REQUIRED' },
        { status: 402 },
      ),
    )
    const { unmount } = render(
      <HarnessProvider>
        <WorkspaceStatus />
      </HarnessProvider>,
    )
    await waitFor(() =>
      expect(window.location.assign).toHaveBeenCalledExactlyOnceWith('/'),
    )
    expect(
      controlplane.mock.calls.map(([url]) => String(url)),
    ).not.toContainEqual(expect.stringContaining('/api/keys/chat'))
    expect(secure.fetch).not.toHaveBeenCalled()
    const personal = JSON.stringify({ userId: 'user_alice', workspace: null })
    expect(sessionStorage.getItem(WORKSPACE_SELECTED)).toBe(personal)
    expect(localStorage.getItem(WORKSPACE_LAST_USED)).toBe(personal)
    expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBe(PERSONAL_KEY)
    expect(localStorage.getItem(`${USER_ENCRYPTION_KEY}:org_acme`)).toBe(
      ACME_KEY,
    )
    expect(localStorage.getItem(AUTH_ACTIVE_USER_ID)).toBe('user_alice')
    unmount()

    // The page reopens in the personal workspace and says why.
    controlplane.mockImplementation(async () =>
      Response.json({
        key: 'personal-token',
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      }),
    )
    render(
      <HarnessProvider>
        <WorkspaceStatus />
      </HarnessProvider>,
    )
    await waitFor(() =>
      expect(
        screen.getByText('Personal session for no organization'),
      ).toBeInTheDocument(),
    )
    expect(
      screen.getByText(/^Seat no longer active: .* seat in Acme/),
    ).toBeInTheDocument()
    expect(sent()).toContainEqual([
      'https://harness.example/v1/session',
      null,
      'personal-token',
    ])
    expect(sent().filter(([, org]) => org !== null)).toEqual([])
  })
})
