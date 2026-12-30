import { ChatInterface } from '@/components/chat/chat-interface'
import { describeCloudKeySetupFailure } from '@/components/modals/cloud-sync-setup-mode'
import { ProjectProvider } from '@/components/project/project-provider'
import {
  SECRET_PASSKEY_BACKED_UP,
  UI_SIDEBAR_OPEN,
  USER_ENCRYPTION_KEY,
} from '@/constants/storage-keys'
import { encryptionService } from '@/services/encryption/encryption-service'
import { base64ToBytes } from '@/services/harness/keys'
import { HarnessError } from '@/services/harness/sse'
import { KeyOpensNoDataError } from '@/services/keys/key-opens-no-data'
import { deriveTinfoilKeyIdHex } from '@/services/keys/tinfoil-key-id'
import {
  PasskeyNotOnThisDeviceError,
  PasskeyTimeoutError,
  PrfNotSupportedError,
} from '@/services/passkey'
import { isCloudSyncEnabled } from '@/utils/cloud-sync-settings'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MotionGlobalConfig } from 'framer-motion'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { client, signIn, testSession } from '../../harness-fixture'
import { resetChatStoresAroundEachTest } from '../../services/harness/thread-fixture'
import { refuseFetch } from './chat-interface-fixture'
import { chatPage, errorHandling } from './chat-page-mocks'

// The passkey hook as the page reads it: its state and the actions the page
// calls, which each test scripts.
const passkey = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  showCloudSyncPrompt: vi.fn(),
  updatePasskeyBackup: vi.fn(),
  setupPasskey: vi.fn(),
  setupNewKeySplit: vi.fn(),
  isPrfSupported: vi.fn(),
}))
const toasts = vi.hoisted(() => ({ toast: vi.fn() }))

vi.mock('@/hooks/use-toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-toast')>()),
  toast: toasts.toast,
}))

vi.mock('@clerk/react', async () => ({
  ...(await import('./chat-page-mocks')).clerk,
  useReverification: (callback: unknown) => callback,
}))
vi.mock('next/router', async () => (await import('./chat-page-mocks')).router)
vi.mock('next/head', async () => (await import('./chat-page-mocks')).head)
vi.mock('next/dynamic', async () => {
  const { lazy, Suspense } = await import('react')
  return {
    default: (
      load: () => Promise<React.ComponentType<Record<string, unknown>>>,
    ) => {
      const Component = lazy(async () => ({ default: await load() }))
      return function Loaded(props: Record<string, unknown>) {
        return (
          <Suspense fallback={null}>
            <Component {...props} />
          </Suspense>
        )
      }
    },
  }
})
vi.mock(
  '@/components/ui/logo-loading',
  async () => (await import('./chat-page-mocks')).logoLoading,
)
vi.mock(
  '@/hooks/use-subscription-status',
  async () => (await import('./chat-page-mocks')).subscription,
)
vi.mock('@/hooks/use-passkey-backup', () => ({
  usePasskeyBackup: () => ({
    passkeyActive: false,
    passkeyRecoveryNeeded: false,
    manualRecoveryNeeded: false,
    passkeySetupAvailable: false,
    passkeyAddDeviceAvailable: false,
    passkeySetupFailed: false,
    passkeyRecoveryFailure: null,
    passkeyFirstTimePromptAvailable: false,
    setupPasskey: passkey.setupPasskey,
    setupFirstTimePasskey: vi.fn(),
    dismissFirstTimePasskeyPrompt: vi.fn(),
    recoverWithPasskey: vi.fn(),
    setupNewKeySplit: passkey.setupNewKeySplit,
    dismissBackupWarning: vi.fn(),
    skipPasskeyRecovery: vi.fn(),
    addPasskeyToThisDevice: vi.fn(),
    refreshBundleState: vi.fn(),
    showCloudSyncPrompt: passkey.showCloudSyncPrompt,
    updatePasskeyBackup: passkey.updatePasskeyBackup,
    ...passkey.state,
  }),
}))
vi.mock('@/services/passkey', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/passkey')>()),
  isPrfSupported: passkey.isPrfSupported,
}))
vi.mock('@/hooks/use-upgrade-to-pro', () => ({
  useUpgradeToPro: () => ({ startUpgrade: vi.fn() }),
}))
vi.mock(
  '@/utils/error-handling',
  async () => (await import('./chat-page-mocks')).errorHandling,
)

function held<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

resetChatStoresAroundEachTest()
// The setup modal's steps swap at once instead of animating, so no test
// waits on time.
beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true
})
afterAll(() => {
  MotionGlobalConfig.skipAnimations = false
})
// The lazy settings and cloud sync setup modals load before the tests, so
// opening them is not timed with loading their modules.
beforeAll(async () => {
  await import('@/components/chat/settings-modal')
  await import('@/components/modals/cloud-sync-setup-modal')
})
beforeEach(() => {
  const setAttribute = HTMLIFrameElement.prototype.setAttribute
  vi.spyOn(HTMLIFrameElement.prototype, 'setAttribute').mockImplementation(
    function (this: HTMLIFrameElement, name, value) {
      if (name !== 'src') setAttribute.call(this, name, value)
    },
  )
  vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue(
    null,
  )
  vi.stubGlobal('innerWidth', 1440)
  chatPage.premium = false
  chatPage.router.pathname = '/'
  chatPage.router.query = {}
  passkey.state = {}
  passkey.showCloudSyncPrompt
    .mockReset()
    .mockRejectedValue(new Error('Unexpected passkey recovery check'))
  passkey.updatePasskeyBackup
    .mockReset()
    .mockRejectedValue(new Error('Unexpected passkey backup update'))
  passkey.setupPasskey
    .mockReset()
    .mockRejectedValue(new Error('Unexpected passkey setup'))
  passkey.setupNewKeySplit
    .mockReset()
    .mockRejectedValue(new Error('Unexpected new key split'))
  passkey.isPrfSupported.mockReset().mockResolvedValue(true)
  toasts.toast.mockClear()
  errorHandling.logError.mockClear()
  encryptionService.clearKey({ persist: false })
  sessionStorage.setItem(UI_SIDEBAR_OPEN, 'true')
  refuseFetch()
  signIn()
})

function view() {
  return (
    <ProjectProvider>
      <ChatInterface suppressIntroModals />
    </ProjectProvider>
  )
}

it.each([
  [1440, 'Encryption Key', { manualRecoveryNeeded: true }],
  [390, 'Unlock Your Chats', { passkeyRecoveryNeeded: true }],
  [1440, 'Encrypted Backups & Sync', { passkeyFirstTimePromptAvailable: true }],
] as const)(
  'waits for a welcome card click at %i before opening %s',
  async (width, title, state) => {
    vi.stubGlobal('innerWidth', width)
    signIn({ profile: { hasSeenOnboarding: true } })
    passkey.state = state
    passkey.showCloudSyncPrompt.mockResolvedValue(undefined)
    render(
      <ProjectProvider>
        <ChatInterface />
      </ProjectProvider>,
    )
    const card = await screen.findByRole('button', {
      name: /^(Enable|Unlock) Cloud Sync .+/,
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(passkey.showCloudSyncPrompt).not.toHaveBeenCalled()
    fireEvent.click(card)
    expect(
      await screen.findByRole('heading', { name: title }),
    ).toBeInTheDocument()
    expect(passkey.setupNewKeySplit).not.toHaveBeenCalled()
    expect(encryptionService.getKey()).toBeNull()
  },
)

it('hides the sync card while drafting and dismisses it without starting recovery', async () => {
  signIn({ profile: { hasSeenOnboarding: true } })
  const skip = vi.fn()
  passkey.state = { manualRecoveryNeeded: true, skipPasskeyRecovery: skip }
  render(
    <ProjectProvider>
      <ChatInterface />
    </ProjectProvider>,
  )
  const dismiss = { name: 'Dismiss Cloud Sync suggestion' }
  await screen.findByRole('button', dismiss)
  const input = screen.getByRole('textbox', { name: 'Message' })
  fireEvent.change(input, { target: { value: 'Hello' } })
  expect(screen.queryByRole('button', dismiss)).toBeNull()
  fireEvent.change(input, { target: { value: '' } })
  fireEvent.click(await screen.findByRole('button', dismiss))
  expect(skip).toHaveBeenCalledOnce()
  expect(passkey.showCloudSyncPrompt).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('waits for the backup check before setup continues', async () => {
  passkey.state = { passkeySetupFailed: true }
  const recovery = held<void>()
  passkey.showCloudSyncPrompt.mockReturnValue(recovery.promise)
  render(view())
  fireEvent.click(
    (await screen.findAllByRole('button', { name: 'Enable Cloud Sync' }))[0],
  )
  const continueButton = await screen.findByRole('button', {
    name: 'Continue',
  })
  expect(continueButton).toBeDisabled()
  await act(async () => recovery.resolve())
  expect(continueButton).toBeEnabled()
})

it('retries an unavailable backup check from the welcome card without offering a new key', async () => {
  signIn({ profile: { hasSeenOnboarding: true } })
  passkey.state = { passkeySetupFailed: true, cloudSyncCheckFailed: true }
  passkey.showCloudSyncPrompt
    .mockImplementationOnce(async () => {
      passkey.state = { cloudSyncCheckFailed: true }
    })
    .mockImplementationOnce(async () => {
      passkey.state = { passkeyRecoveryNeeded: true }
    })
  render(
    <ProjectProvider>
      <ChatInterface />
    </ProjectProvider>,
  )
  fireEvent.click(
    await screen.findByRole('button', { name: /^Retry Cloud Sync/ }),
  )
  const retry = await screen.findByRole('button', { name: 'Try Again' })
  expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Start Fresh' })).toBeNull()
  fireEvent.click(retry)
  expect(
    await screen.findByRole('heading', { name: 'Unlock Your Chats' }),
  ).toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: 'Unlock with Passkey' }),
  ).toBeEnabled()
})

it.each([
  ['manual', { manualRecoveryNeeded: true }],
  ['passkey', { passkeyRecoveryNeeded: true }],
] as const)(
  'turns off keyless sync when skipping %s recovery',
  async (_, state) => {
    signIn({ cloud: true, locked: true, profile: { hasSeenOnboarding: true } })
    const skip = vi.fn()
    passkey.state = { ...state, skipPasskeyRecovery: skip }
    passkey.showCloudSyncPrompt.mockResolvedValue(undefined)
    render(
      <ProjectProvider>
        <ChatInterface />
      </ProjectProvider>,
    )
    fireEvent.click(
      await screen.findByRole('button', { name: /^Unlock Cloud Sync .+/ }),
    )
    const button = await screen.findByRole('button', { name: 'Skip for Now' })
    expect(isCloudSyncEnabled()).toBe(true)
    fireEvent.click(button)
    expect(isCloudSyncEnabled()).toBe(false)
    expect(skip).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).toBeNull()
  },
)

// A key this account registered, which the user enters again on this device.
const RESTORED_KEY = `key_${'ar'.repeat(32)}`
const RESTORED_KEY_B64 = 'ERERERERERERERERERERERERERERERERERERERERERE='

// The harness of a cloud account whose key this device lacks: it answers the
// key the account registered, and once unlocked the profile and empty lists.
function lockedCloudAccount(current: Record<string, unknown>) {
  signIn({ cloud: true, locked: true })
  const registered: unknown[] = []
  client.post.mockImplementation(async (path: string, input: unknown) => {
    if (path === '/v1/session') return structuredClone(testSession)
    if (path === '/v1/keys/current') return current
    if (path === '/v1/keys/register') {
      registered.push(input)
      return { ok: true, key_id: 'fresh-key' }
    }
    if (path === '/v1/profile/get') return { hasSeenOnboarding: true }
    if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
    if (path === '/v1/projects/list') return { projects: [], nextCursor: null }
    throw new Error(`Unexpected harness request: ${path}`)
  })
  passkey.showCloudSyncPrompt.mockResolvedValue(undefined)
  return registered
}

async function enterKeyToRestore(key: string) {
  fireEvent.click(
    (await screen.findAllByRole('button', { name: 'Enable Cloud Sync' }))[0],
  )
  const continueButton = await screen.findByRole('button', {
    name: 'Continue',
  })
  await waitFor(() => expect(continueButton).toBeEnabled())
  fireEvent.click(continueButton)
  fireEvent.click(
    await screen.findByRole('button', { name: 'Restore Encryption Key' }),
  )
  fireEvent.change(await screen.findByPlaceholderText('Enter encryption key'), {
    target: { value: key },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Restore Key' }))
}

async function restoreKey(key: string) {
  await enterKeyToRestore(key)
  await screen.findByRole('heading', { name: 'Success!' })
}

it("refuses a restored key that opens none of the account's chats, keeping none", async () => {
  passkey.state = { passkeySetupFailed: true }
  const registered = lockedCloudAccount({
    key_id: null,
    has_data: true,
    bundles: {},
  })
  const answer = client.post.getMockImplementation()!
  client.post.mockImplementation(async (path: string, input: unknown) => {
    if (path !== '/v1/keys/register') return answer(path, input)
    registered.push(input)
    throw new HarnessError(
      {
        message: "The key opens none of the account's stored data",
        code: 'KEY_MISMATCH',
        action: 'unlock',
      },
      409,
    )
  })
  render(view())

  await enterKeyToRestore(RESTORED_KEY)

  expect(
    await screen.findByText(
      describeCloudKeySetupFailure('key_mismatch').description,
    ),
  ).toBeInTheDocument()
  expect(registered).toEqual([
    expect.objectContaining({ created_via: 'recovery' }),
  ])
  expect(encryptionService.getKey()).toBeNull()
  expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBeNull()
})

// A device holding a key the registry refuses: setting up a passkey for it
// fails, and there is no passkey to recover with instead.
function holdKeyThatOpensNoChats() {
  passkey.state = { passkeySetupAvailable: true }
  passkey.setupPasskey.mockRejectedValue(new KeyOpensNoDataError())
  passkey.showCloudSyncPrompt.mockResolvedValue(undefined)
}

async function expectToldKeyOpensNoChats() {
  await waitFor(() =>
    expect(toasts.toast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        title: "This key doesn't open your chats",
        variant: 'destructive',
      }),
    ),
  )
}

// The harness of a cloud account this device unlocks: its session, the
// profile `profile` answers, and empty lists.
function answerUnlockedAccount(profile: () => unknown) {
  client.post.mockImplementation(async (path: string) => {
    if (path === '/v1/session') return structuredClone(testSession)
    if (path === '/v1/profile/get') return profile()
    if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
    if (path === '/v1/projects/list') return { projects: [], nextCursor: null }
    throw new Error(`Unexpected harness request: ${path}`)
  })
}

it("says the key on this device doesn't open the account's chats, then asks for one", async () => {
  holdKeyThatOpensNoChats()
  render(view())

  fireEvent.click(
    (await screen.findAllByRole('button', { name: 'Enable Cloud Sync' }))[0],
  )

  await expectToldKeyOpensNoChats()
  expect(passkey.setupPasskey).toHaveBeenCalledOnce()
  const continueButton = await screen.findByRole('button', { name: 'Continue' })
  await waitFor(() => expect(continueButton).toBeEnabled())
  fireEvent.click(continueButton)
  expect(
    await screen.findByRole('button', { name: 'Restore Encryption Key' }),
  ).toBeInTheDocument()
})

it.each([true, false])(
  'encrypts the passkey backup again after another key is restored (backed up: %s)',
  async (backedUp) => {
    if (backedUp) localStorage.setItem(SECRET_PASSKEY_BACKED_UP, 'true')
    passkey.state = { passkeySetupFailed: true }
    lockedCloudAccount({
      key_id: await deriveTinfoilKeyIdHex(base64ToBytes(RESTORED_KEY_B64)),
      etag: 'etag-1',
      bundles: {},
    })
    const persisted: (string | null)[] = []
    passkey.updatePasskeyBackup.mockImplementation(async () => {
      persisted.push(localStorage.getItem(USER_ENCRYPTION_KEY))
    })
    render(view())
    await restoreKey(RESTORED_KEY)
    expect(encryptionService.getKey()).toBe(RESTORED_KEY)
    expect(persisted).toEqual(backedUp ? [RESTORED_KEY] : [])
  },
)

it('keeps a restored key when the session fails to reload after it', async () => {
  localStorage.setItem(SECRET_PASSKEY_BACKED_UP, 'true')
  passkey.state = { passkeySetupFailed: true }
  lockedCloudAccount({
    key_id: await deriveTinfoilKeyIdHex(base64ToBytes(RESTORED_KEY_B64)),
    etag: 'etag-1',
    bundles: {},
  })
  const answer = client.post.getMockImplementation()!
  let refusedRefreshes = 0
  client.post.mockImplementation(async (path: string, ...rest: unknown[]) => {
    if (path === '/v1/session' && localStorage.getItem(USER_ENCRYPTION_KEY)) {
      refusedRefreshes++
      throw new TypeError('Network unavailable')
    }
    return answer(path, ...rest)
  })
  passkey.updatePasskeyBackup.mockResolvedValue(undefined)
  render(view())

  await restoreKey(RESTORED_KEY)

  expect(refusedRefreshes).toBe(1)
  expect(encryptionService.getKey()).toBe(RESTORED_KEY)
  expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBe(RESTORED_KEY)
  expect(passkey.updatePasskeyBackup).toHaveBeenCalledOnce()
  expect(screen.queryByText('Invalid key')).not.toBeInTheDocument()
})

// Starts fresh with a generated key over cloud data this device cannot
// open, through the manual recovery screen.
async function startFreshToKey() {
  fireEvent.click(
    (await screen.findAllByRole('button', { name: 'Set Up Cloud Sync' }))[0],
  )
  fireEvent.click(await screen.findByRole('button', { name: /Start Fresh/ }))
  fireEvent.click(
    await screen.findByRole('button', { name: /Yes, start fresh/ }),
  )
  fireEvent.click(
    await screen.findByRole('button', { name: 'Delete and start fresh' }),
  )
  return screen.findByRole('button', { name: /Let's go!/ })
}
async function startFresh() {
  fireEvent.click(await startFreshToKey())
}

it.each([
  ['an active passkey', { passkeyActive: true }, true, 0],
  ['no passkey provider', {}, false, 0],
  ['no passkey yet', {}, true, 1],
])(
  'backs up a fresh key with a new passkey only for an account with %s',
  async (_, state, prfSupported, setups) => {
    passkey.state = { manualRecoveryNeeded: true, ...state }
    passkey.isPrfSupported.mockResolvedValue(prfSupported)
    passkey.setupPasskey.mockResolvedValue(true)
    const registered = lockedCloudAccount({ key_id: null, bundles: {} })
    render(view())
    await startFresh()
    await waitFor(() => expect(registered).toHaveLength(1))
    await waitFor(() =>
      expect(passkey.isPrfSupported).toHaveBeenCalledTimes(
        'passkeyActive' in state ? 0 : 1,
      ),
    )
    await waitFor(() =>
      expect(passkey.setupPasskey).toHaveBeenCalledTimes(setups),
    )
    expect(registered).toEqual([
      expect.objectContaining({ created_via: 'start_fresh', if_match: '*' }),
    ])
  },
)

it('keeps the key a start fresh here replaced for the user to copy, out of use', async () => {
  passkey.state = { manualRecoveryNeeded: true }
  passkey.isPrfSupported.mockResolvedValue(false)
  const registered = lockedCloudAccount({
    key_id: 'a1'.repeat(16),
    etag: 'E1',
    has_data: true,
    created_via: 'recovery',
    bundles: {},
  })
  await encryptionService.setKey(RESTORED_KEY)
  render(view())
  await startFresh()

  await waitFor(() => expect(registered).toHaveLength(1))
  expect(encryptionService.getKey()).not.toBe(RESTORED_KEY)
  expect(encryptionService.getStoredAlternatives()).toEqual([])
  expect(encryptionService.getRetiredKeys()).toEqual([
    { key: RESTORED_KEY, retiredAt: expect.any(String) },
  ])
})

it('still shows a key started fresh with that this browser cannot store', async () => {
  passkey.state = { manualRecoveryNeeded: true }
  passkey.isPrfSupported.mockResolvedValue(false)
  const registered = lockedCloudAccount({ key_id: null, bundles: {} })
  const setItem = localStorage.setItem.bind(localStorage)
  vi.spyOn(localStorage, 'setItem').mockImplementation((name, value) => {
    if (name === USER_ENCRYPTION_KEY)
      throw new DOMException('Full', 'QuotaExceededError')
    setItem(name, value)
  })
  render(view())
  await startFreshToKey()

  expect(registered).toHaveLength(1)
  expect(screen.getByText(/^key_[a-z0-9]{64}$/)).toBeInTheDocument()
  expect(toasts.toast).toHaveBeenCalledWith(
    expect.objectContaining({
      title: 'Your new key could not be saved in this browser',
    }),
  )
})

it.each([
  ['a timed-out passkey', new PasskeyTimeoutError(), 1],
  ['an unsupported provider', new PrfNotSupportedError(), 0],
])(
  'keeps a fresh key when backing it up fails with %s',
  async (_, error, logged) => {
    passkey.state = { manualRecoveryNeeded: true }
    passkey.setupPasskey.mockRejectedValue(error)
    lockedCloudAccount({ key_id: null, bundles: {} })
    render(view())
    await startFresh()
    await waitFor(() => expect(passkey.setupPasskey).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(
        errorHandling.logError.mock.calls.filter(
          ([message]) =>
            message ===
            'Failed to back up new key with passkey after start fresh',
        ),
      ).toHaveLength(logged),
    )
    expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBe(
      encryptionService.getKey(),
    )
  },
)

it('says why a fresh key stays unbacked when the passkey chosen is on another device', async () => {
  passkey.state = { manualRecoveryNeeded: true }
  passkey.setupPasskey.mockRejectedValue(new PasskeyNotOnThisDeviceError())
  lockedCloudAccount({ key_id: null, bundles: {} })
  render(view())
  await startFresh()

  await waitFor(() =>
    expect(toasts.toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Use a Passkey on This Device',
        variant: 'destructive',
      }),
    ),
  )
  expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBe(
    encryptionService.getKey(),
  )
})

// A locked account whose registry refuses a registration over any state
// but the one it holds now, `current`, which a test changes as another
// device would; what was sent to register.
function accountStartedFreshElsewhere() {
  const current = {
    key_id: 'a1'.repeat(32),
    etag: 'E1',
    has_data: true,
    bundles: {},
  }
  const registered = lockedCloudAccount(current)
  const answer = client.post.getMockImplementation()!
  client.post.mockImplementation(async (path: string, input: unknown) => {
    if (
      path === '/v1/keys/register' &&
      (input as { if_match: string }).if_match !== current.etag
    ) {
      registered.push(input)
      throw new HarnessError(
        {
          message: 'stale key',
          code: 'KEY_MISMATCH',
          action: 'unlock',
          keyId: current.key_id,
        },
        409,
      )
    }
    return answer(path, input)
  })
  return { current, registered }
}

// Confirms starting fresh as another device changes the key of the account
// at `current`.
async function confirmStartFreshAsKeyChanges(current: object) {
  const confirm = await screen.findByRole('button', {
    name: /Yes, start fresh/,
  })
  await waitFor(() => expect(confirm).toBeEnabled())
  fireEvent.click(confirm)
  const confirmAgain = await screen.findByRole('button', {
    name: 'Delete and start fresh',
  })
  // Another device starts fresh while this one shows the confirmation.
  Object.assign(current, { key_id: 'b2'.repeat(32), etag: 'E2' })
  fireEvent.click(confirmAgain)
}

it('starts fresh over the key the user confirmed, and asks again once another device changed it', async () => {
  passkey.state = { manualRecoveryNeeded: true }
  passkey.isPrfSupported.mockResolvedValue(false)
  const { current, registered } = accountStartedFreshElsewhere()
  render(view())
  fireEvent.click(
    (await screen.findAllByRole('button', { name: 'Set Up Cloud Sync' }))[0],
  )
  fireEvent.click(await screen.findByRole('button', { name: /Start Fresh/ }))
  await confirmStartFreshAsKeyChanges(current)

  expect(
    await screen.findByText(
      describeCloudKeySetupFailure('key_changed').description,
    ),
  ).toBeInTheDocument()
  expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBeNull()
  const again = screen.getByRole('button', { name: /Yes, start fresh/ })
  await waitFor(() => expect(again).toBeEnabled())
  fireEvent.click(again)
  fireEvent.click(
    await screen.findByRole('button', { name: 'Delete and start fresh' }),
  )

  await screen.findByRole('heading', { name: 'Success!' })
  expect(registered).toEqual([
    expect.objectContaining({ created_via: 'start_fresh', if_match: 'E1' }),
    expect.objectContaining({ created_via: 'start_fresh', if_match: 'E2' }),
  ])
})

it("says the key doesn't open the account's chats when settings backs it up with a passkey", async () => {
  sessionStorage.removeItem(UI_SIDEBAR_OPEN)
  signIn({ cloud: true })
  answerUnlockedAccount(() => ({ hasSeenOnboarding: true }))
  holdKeyThatOpensNoChats()
  render(view())
  await act(async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Settings' }))
  })
  const dialog = await screen.findByRole('dialog', { name: 'Settings' })
  fireEvent.click(
    within(dialog).getAllByRole('button', { name: 'Cloud Sync' })[0],
  )

  fireEvent.click(
    await within(dialog).findByRole('button', {
      name: /Add Passkey for seamless sync/,
    }),
  )

  await expectToldKeyOpensNoChats()
  fireEvent.click(
    within(dialog).getAllByRole('button', { name: 'Close settings' })[0],
  )
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Settings' }),
    ).not.toBeInTheDocument(),
  )
})

it('asks again over the new key when another device changes it before a passkey start fresh registers', async () => {
  passkey.state = { passkeyRecoveryNeeded: true }
  passkey.setupNewKeySplit.mockResolvedValue(
    await encryptionService.generateKey(),
  )
  const { current, registered } = accountStartedFreshElsewhere()
  render(view())
  fireEvent.click(await screen.findByRole('button', { name: 'Unlock' }))
  fireEvent.click(await screen.findByRole('button', { name: /Start Fresh/ }))
  await confirmStartFreshAsKeyChanges(current)

  expect(
    await screen.findByText(
      describeCloudKeySetupFailure('key_changed').description,
    ),
  ).toBeInTheDocument()
  expect(passkey.setupNewKeySplit).toHaveBeenCalledExactlyOnceWith({
    etag: 'E1',
  })
  expect(registered).toEqual([
    expect.objectContaining({ created_via: 'start_fresh', if_match: 'E1' }),
  ])
})

it('puts a message the replaced key could not send back ahead of what was written since', async () => {
  signIn({ cloud: true })
  answerUnlockedAccount(() => ({ hasSeenOnboarding: true }))
  await encryptionService.setKey(RESTORED_KEY)
  client.events.mockImplementation(async function* (): AsyncGenerator<never> {
    throw new HarnessError(
      { code: 'KEY_MISMATCH', message: 'Another key', action: 'unlock' },
      409,
    )
  })
  render(view())
  const composer = () => screen.findByRole('textbox', { name: 'Message' })
  fireEvent.change(await composer(), { target: { value: 'My long question' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect(
    await screen.findByText('Your encryption key is out of date'),
  ).toBeInTheDocument()
  expect(await composer()).toHaveValue('')
  fireEvent.change(await composer(), { target: { value: 'And another' } })

  act(() => {
    encryptionService.retireHeldKeys(RESTORED_KEY)
  })

  const restored = ((await composer()) as HTMLTextAreaElement).value
  expect(restored).toMatch(/^My long question\s+And another$/)
})

const ATTENTION = 'Cloud sync needs attention'

it('points the settings entries to Cloud Sync only while the key is refused', async () => {
  sessionStorage.removeItem(UI_SIDEBAR_OPEN)
  const api = signIn({ cloud: true })
  const profiles: (() => unknown)[] = [
    () => {
      throw new TypeError('Network unavailable')
    },
    () => {
      throw new HarnessError(
        {
          code: 'KEY_MISMATCH',
          message: 'Another key is required',
          action: 'unlock',
        },
        409,
      )
    },
  ]
  answerUnlockedAccount(() => profiles.shift()!())
  passkey.showCloudSyncPrompt.mockResolvedValue(undefined)
  render(view())
  const rail = await screen.findByRole('button', { name: 'Settings' })

  await act(() => api.refreshProfile())
  expect(rail).not.toHaveAccessibleDescription(ATTENTION)

  await act(() => api.refreshProfile())
  expect(rail).toHaveAccessibleDescription(ATTENTION)
  await act(async () => {
    fireEvent.click(rail)
  })
  const dialog = await screen.findByRole('dialog', { name: 'Settings' })
  expect(
    within(dialog).getAllByRole('button', {
      name: 'Cloud Sync (needs attention)',
    }),
  ).not.toHaveLength(0)
  expect(within(dialog).getByText('Action needed')).toBeInTheDocument()
  expect(
    within(dialog).getByText(
      'Sync is paused because your encryption key needs to be recovered.',
    ),
  ).toBeInTheDocument()

  fireEvent.click(within(dialog).getByRole('button', { name: 'Recover Key' }))
  expect(
    await screen.findByRole('heading', { name: 'Encrypted Backups & Sync' }),
  ).toBeInTheDocument()
  expect(
    screen.queryByRole('dialog', { name: 'Settings' }),
  ).not.toBeInTheDocument()
  await waitFor(() =>
    expect(passkey.showCloudSyncPrompt).toHaveBeenCalledTimes(1),
  )
})
