import { ChatInterface } from '@/components/chat/chat-interface'
import { ProjectProvider } from '@/components/project/project-provider'
import {
  USER_PREFS_LOCAL_PROFILE,
  WORKSPACE_LAST_USED,
  WORKSPACE_SELECTED,
} from '@/constants/storage-keys'
import { authTokenManager } from '@/services/auth'
import { publish } from '@/services/harness/runtime'
import { HarnessError } from '@/services/harness/sse'
import { keepChosenWorkspace } from '@/services/workspaces'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MotionGlobalConfig } from 'framer-motion'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { client, signIn, testSession } from '../../harness-fixture'
import { resetChatStoresAroundEachTest } from '../../services/harness/thread-fixture'
import { refuseFetch } from './chat-interface-fixture'
import { chatPage, errorHandling } from './chat-page-mocks'

// The Clerk account's metadata, which records onboarding completed on any
// device.
const account = vi.hoisted(() => ({
  unsafeMetadata: {} as Record<string, unknown>,
  updateMetadata: vi.fn(),
}))
// Whether the page last let the passkey hook start.
const passkeyStart = vi.hoisted(() => ({
  initialized: undefined as unknown,
  passkeyCheckPending: false,
  passkeyRecoveryNeeded: false,
}))

vi.mock('@clerk/react', async () => {
  const { chatPage } = await import('./chat-page-mocks')
  return {
    useAuth: () => ({
      ...chatPage.auth,
      getToken: async () => (chatPage.auth.userId ? 'clerk-jwt' : null),
    }),
    useUser: () => ({
      isSignedIn: chatPage.auth.isSignedIn,
      user: chatPage.auth.userId
        ? {
            id: chatPage.auth.userId,
            firstName: 'Ada',
            unsafeMetadata: account.unsafeMetadata,
            updateMetadata: account.updateMetadata,
          }
        : null,
    }),
    useReverification: (callback: unknown) => callback,
  }
})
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
vi.mock('@/hooks/use-passkey-backup', async () => {
  const { passkeyBackup } = await import('./chat-page-mocks')
  return {
    usePasskeyBackup: (options: { initialized: boolean }) => {
      passkeyStart.initialized = options.initialized
      return {
        ...passkeyBackup.usePasskeyBackup(),
        passkeyCheckPending: passkeyStart.passkeyCheckPending,
        passkeyRecoveryNeeded: passkeyStart.passkeyRecoveryNeeded,
      }
    },
  }
})
vi.mock('@/hooks/use-upgrade-to-pro', () => ({
  useUpgradeToPro: () => ({ startUpgrade: vi.fn() }),
}))
vi.mock(
  '@/utils/error-handling',
  async () => (await import('./chat-page-mocks')).errorHandling,
)

resetChatStoresAroundEachTest()
// Get Started closes onboarding once the safeguards check has popped, which
// is at once here, so no test waits on time.
beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true
})
afterAll(() => {
  MotionGlobalConfig.skipAnimations = false
})
beforeEach(async () => {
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
  account.unsafeMetadata = {}
  account.updateMetadata.mockReset().mockResolvedValue(undefined)
  passkeyStart.initialized = undefined
  passkeyStart.passkeyCheckPending = false
  passkeyStart.passkeyRecoveryNeeded = false
  refuseFetch()
  // The onboarding chunk is loaded, so it shows as soon as the page asks.
  await import('@/components/onboarding/onboarding-view')
})
afterEach(() => {
  authTokenManager.reset()
})

function view() {
  return (
    <ProjectProvider>
      <ChatInterface />
    </ProjectProvider>
  )
}

// Lets the page settle its effects.
async function settle() {
  await screen.findByRole('textbox', { name: 'Message' })
  for (let i = 0; i < 3; i++)
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
}

it.each([
  ['shows onboarding to an account that has not seen it', {}, true],
  [
    'skips onboarding the account completed on another device',
    { has_completed_onboarding: true },
    false,
  ],
])('%s', async (_, metadata, shown) => {
  account.unsafeMetadata = metadata
  signIn({ profile: {} })
  render(view())
  await settle()
  // React reveals the lazily loaded onboarding a moment after its fallback,
  // so the page has decided once onboarding shows or passkey prompts start.
  await waitFor(() =>
    expect(
      screen.queryByRole('heading', { name: 'Why Tinfoil Chat' }) ??
        passkeyStart.initialized,
    ).toBeTruthy(),
  )
  expect(
    screen.queryByRole('heading', { name: 'Why Tinfoil Chat' }) !== null,
  ).toBe(shown)
})

function openAnnouncementChat({
  cloud = true,
  features = {},
}: {
  cloud?: boolean
  features?: Record<string, boolean>
} = {}) {
  const session = {
    ...testSession,
    features: { ...testSession.features, ...features },
  }
  account.unsafeMetadata.has_completed_onboarding = true
  keepChosenWorkspace('alice', null)
  signIn({ cloud, session })
  client.post.mockImplementation(async (path) => {
    if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
    if (path === '/v1/projects/list') return { projects: [], nextCursor: null }
    if (path === '/v1/connectors/list') return { connectors: [] }
    throw new Error(`Unexpected harness request: ${path}`)
  })
}

describe('plugins announcement', () => {
  const explore = { name: /Plugins are here/ }

  afterEach(() => {
    window.history.replaceState(null, '', '/')
  })

  function openChat() {
    openAnnouncementChat({ features: { connectors: true } })
  }

  it('marks the first display and opens the Plugins settings from the card', async () => {
    await import('@/components/chat/settings-modal')
    openChat()
    render(view())
    const button = await screen.findByRole('button', explore)
    expect(account.updateMetadata).toHaveBeenCalledExactlyOnceWith({
      unsafeMetadata: { has_seen_connectors_announcement: true },
    })
    fireEvent.click(button)
    const dialog = await screen.findByRole('dialog', { name: 'Settings' })
    expect(
      await within(dialog).findByRole('heading', { name: 'Your plugins' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', explore)).not.toBeInTheDocument()
  })

  it('keeps a dismissal across chats before Clerk refreshes', async () => {
    openChat()
    const chat = render(view())
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Dismiss plugins announcement',
      }),
    )
    expect(screen.queryByRole('button', explore)).not.toBeInTheDocument()
    chat.unmount()
    render(view())
    await screen.findByRole('textbox', { name: 'Message' })
    expect(screen.queryByRole('button', explore)).not.toBeInTheDocument()
    expect(account.updateMetadata).toHaveBeenCalledOnce()
  })

  it('retries a failed save on the next chat without showing the card again', async () => {
    openChat()
    account.updateMetadata.mockRejectedValueOnce(new Error('Clerk unavailable'))
    errorHandling.logError.mockClear()
    const chat = render(view())
    await screen.findByRole('button', explore)
    await waitFor(() =>
      expect(errorHandling.logError).toHaveBeenCalledWith(
        'Could not save plugins announcement',
        expect.any(Error),
        expect.anything(),
      ),
    )
    chat.unmount()
    render(view())
    await waitFor(() => expect(account.updateMetadata).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('button', explore)).not.toBeInTheDocument()
  })

  it('waits for a visible chat with an unlocked key', async () => {
    openChat()
    publish({ keyReady: false })
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    render(view())
    await screen.findByRole('textbox', { name: 'Message' })
    expect(screen.queryByRole('button', explore)).not.toBeInTheDocument()
    act(() => publish({ keyReady: true }))
    await screen.findByRole('button', explore)
    expect(account.updateMetadata).not.toHaveBeenCalled()
    hidden.mockReturnValue(false)
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await waitFor(() => expect(account.updateMetadata).toHaveBeenCalledOnce())
  })

  it('skips an announcement seen on another device', async () => {
    account.unsafeMetadata = { has_seen_connectors_announcement: true }
    openChat()
    render(view())
    await screen.findByRole('textbox', { name: 'Message' })
    expect(screen.queryByRole('button', explore)).not.toBeInTheDocument()
    expect(account.updateMetadata).not.toHaveBeenCalled()
  })
})

describe('Bunker announcement', () => {
  const title = { name: 'Introducing Tinfoil Bunkers' }

  afterEach(() => {
    window.history.replaceState(null, '', '/')
  })

  function openBunkerChat({
    cloud = true,
    features = {},
  }: {
    cloud?: boolean
    features?: Record<string, boolean>
  } = {}) {
    openAnnouncementChat({
      cloud,
      features: { bunker: true, bunkerManagedKeys: true, ...features },
    })
  }

  it('shows the popup with the animated header once, marks it seen, and closes on Get started', async () => {
    openBunkerChat()
    render(view())

    const dialog = await screen.findByRole('dialog', title)
    expect(account.updateMetadata).toHaveBeenCalledExactlyOnceWith({
      unsafeMetadata: { has_seen_bunker_announcement: true },
    })

    fireEvent.click(within(dialog).getByRole('button', { name: 'Get started' }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog', title)).not.toBeInTheDocument(),
    )
  })

  it.each([
    ['bunker feature off', { features: { bunker: false } }],
    ['managed keys off', { features: { bunkerManagedKeys: false } }],
    ['cloud sync off', { cloud: false }],
  ])('stays hidden when %s', async (_, options) => {
    openBunkerChat(options)
    render(view())
    await settle()
    expect(screen.queryByRole('dialog', title)).not.toBeInTheDocument()
    expect(account.updateMetadata).not.toHaveBeenCalled()
  })

  it('stays dismissed across chats before Clerk refreshes and retries failed saves', async () => {
    openBunkerChat()
    account.updateMetadata
      .mockRejectedValueOnce(new Error('Clerk unavailable'))
      .mockRejectedValueOnce(new Error('Clerk still unavailable'))
    errorHandling.logError.mockClear()
    const chat = render(view())

    const dialog = await screen.findByRole('dialog', title)
    await waitFor(() =>
      expect(errorHandling.logError).toHaveBeenCalledWith(
        'Could not save Bunker announcement',
        expect.any(Error),
        expect.anything(),
      ),
    )
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog', title)).not.toBeInTheDocument(),
    )
    await waitFor(() => expect(account.updateMetadata).toHaveBeenCalledTimes(2))

    chat.unmount()
    render(view())
    await waitFor(() => expect(account.updateMetadata).toHaveBeenCalledTimes(3))
    expect(screen.queryByRole('dialog', title)).not.toBeInTheDocument()
  })

  it('holds the plugins announcement while open even after Clerk refreshes metadata, then releases it on dismiss', async () => {
    openBunkerChat({ features: { connectors: true } })
    account.updateMetadata.mockImplementationOnce(
      async ({
        unsafeMetadata,
      }: {
        unsafeMetadata: Record<string, unknown>
      }) => {
        Object.assign(account.unsafeMetadata, unsafeMetadata)
      },
    )
    const chat = render(view())

    const dialog = await screen.findByRole('dialog', title)
    await waitFor(() =>
      expect(account.unsafeMetadata.has_seen_bunker_announcement).toBe(true),
    )
    chat.rerender(view())
    expect(screen.getByRole('dialog', title)).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Plugins are here/ }),
    ).not.toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Get started' }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog', title)).not.toBeInTheDocument(),
    )
    expect(
      await screen.findByRole('button', { name: /Plugins are here/ }),
    ).toBeInTheDocument()
  })

  it('waits for an unlocked key and visible tab, and skips accounts that already saw it', async () => {
    openBunkerChat()
    publish({ keyReady: false })
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    const chat = render(view())

    await screen.findByRole('textbox', { name: 'Message' })
    expect(screen.queryByRole('dialog', title)).not.toBeInTheDocument()

    act(() => publish({ keyReady: true }))
    await screen.findByRole('dialog', title)
    expect(account.updateMetadata).not.toHaveBeenCalled()

    hidden.mockReturnValue(false)
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await waitFor(() => expect(account.updateMetadata).toHaveBeenCalledOnce())
    chat.unmount()

    account.unsafeMetadata = { has_seen_bunker_announcement: true }
    account.updateMetadata.mockClear()
    openBunkerChat()
    render(view())
    await screen.findByRole('textbox', { name: 'Message' })
    expect(screen.queryByRole('dialog', title)).not.toBeInTheDocument()
    expect(account.updateMetadata).not.toHaveBeenCalled()
  })

  it('waits for passkey checks to settle before showing and stays open across a transient keyReady refresh', async () => {
    openBunkerChat({ features: { connectors: true } })
    passkeyStart.passkeyCheckPending = true
    const chat = render(view())

    await screen.findByRole('textbox', { name: 'Message' })
    expect(screen.queryByRole('dialog', title)).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Plugins are here/ }),
    ).not.toBeInTheDocument()
    expect(account.updateMetadata).not.toHaveBeenCalled()

    passkeyStart.passkeyCheckPending = false
    chat.rerender(view())
    await screen.findByRole('dialog', title)
    expect(account.updateMetadata).toHaveBeenCalledOnce()

    act(() => publish({ keyReady: false, keyLocked: false }))
    expect(screen.getByRole('dialog', title)).toBeInTheDocument()

    act(() => publish({ keyReady: true, keyLocked: false }))
    expect(screen.getByRole('dialog', title)).toBeInTheDocument()

    act(() => publish({ keyReady: false, keyLocked: true }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog', title)).not.toBeInTheDocument(),
    )
  })

  it('stays hidden and unburned when passkey checks settle into recovery', async () => {
    openBunkerChat({ features: { connectors: true } })
    passkeyStart.passkeyCheckPending = true
    const chat = render(view())

    await screen.findByRole('textbox', { name: 'Message' })
    expect(screen.queryByRole('dialog', title)).not.toBeInTheDocument()
    expect(account.updateMetadata).not.toHaveBeenCalled()

    passkeyStart.passkeyCheckPending = false
    passkeyStart.passkeyRecoveryNeeded = true
    chat.rerender(view())
    await settle()
    expect(screen.queryByRole('dialog', title)).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Plugins are here/ }),
    ).not.toBeInTheDocument()
    expect(account.updateMetadata).not.toHaveBeenCalled()
  })
})

it('starts passkey prompts only once onboarding is dismissed', async () => {
  signIn({ profile: {} })
  render(view())
  await screen.findByRole('heading', { name: 'Why Tinfoil Chat' })
  expect(passkeyStart.initialized).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  await screen.findByRole('heading', { name: 'Private, by Design.' })
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  await screen.findByRole('heading', { name: 'Tending the Garden' })
  expect(passkeyStart.initialized).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Get Started' }))
  await waitFor(() => expect(passkeyStart.initialized).toBe(true))
  expect(
    JSON.parse(localStorage.getItem(USER_PREFS_LOCAL_PROFILE)!),
  ).toMatchObject({ hasSeenOnboarding: true })
})

it('waits for the cloud profile to decide onboarding before passkey prompts', async () => {
  const api = signIn({ cloud: true })
  let load!: (profile: object) => void
  client.post.mockImplementation(async (path: string) => {
    if (path === '/v1/session') return structuredClone(testSession)
    if (path === '/v1/profile/get')
      return new Promise((resolve) => {
        load = resolve
      })
    if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
    if (path === '/v1/projects/list') return { projects: [], nextCursor: null }
    throw new Error(`Unexpected harness request: ${path}`)
  })
  // The page has opened and the account's profile has not loaded yet.
  publish({ profile: {}, keyReady: false, profileReady: false })
  const loading = api.refresh()
  render(view())
  await settle()
  expect(passkeyStart.initialized).toBe(false)
  await act(async () => {
    load({ hasSeenOnboarding: true })
    await loading
  })
  expect(passkeyStart.initialized).toBe(true)
  expect(
    screen.queryByRole('heading', { name: 'Why Tinfoil Chat' }),
  ).not.toBeInTheDocument()
})

it('starts passkey recovery for an account whose key is refused', async () => {
  account.unsafeMetadata = { has_completed_onboarding: true }
  const api = signIn({ cloud: true })
  client.post.mockImplementation(async (path: string) => {
    if (path === '/v1/session') return structuredClone(testSession)
    if (path === '/v1/profile/get')
      throw new HarnessError(
        {
          code: 'KEY_REQUIRED',
          message: 'A content key is required',
          action: 'unlock',
        },
        401,
      )
    if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
    if (path === '/v1/projects/list') return { projects: [], nextCursor: null }
    throw new Error(`Unexpected harness request: ${path}`)
  })
  publish({ profile: {}, keyReady: false, profileReady: false })
  render(view())
  await settle()
  expect(passkeyStart.initialized).toBe(false)
  await act(() => api.refresh())
  expect(passkeyStart.initialized).toBe(true)
})

it('finishes onboarding quietly while the key is refused', async () => {
  signIn({ cloud: true, locked: true })
  errorHandling.logError.mockClear()
  render(view())
  await screen.findByRole('heading', { name: 'Why Tinfoil Chat' })
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  await screen.findByRole('heading', { name: 'Private, by Design.' })
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  await screen.findByRole('heading', { name: 'Tending the Garden' })

  fireEvent.click(screen.getByRole('button', { name: 'Get Started' }))

  await waitFor(() =>
    expect(errorHandling.logError).toHaveBeenCalledExactlyOnceWith(
      'Failed to save onboarding completion',
      expect.objectContaining({ code: 'KEY_REQUIRED' }),
      { component: 'ChatInterface', action: 'completeOnboarding' },
    ),
  )
  await waitFor(() =>
    expect(
      screen.queryByRole('heading', { name: 'Tending the Garden' }),
    ).not.toBeInTheDocument(),
  )
  expect(
    screen.queryByText('Your encryption key is locked'),
  ).not.toBeInTheDocument()
})

describe('choosing a workspace', () => {
  const ACME = { org: 'org_acme', name: 'Acme' }
  const LAPSED = { org: 'org_lapsed', name: 'Lapsed' }
  const selection = (userId: string, workspace: typeof ACME | null) =>
    JSON.stringify({ userId, workspace })

  beforeEach(() => {
    authTokenManager.initialize(async () => 'clerk-jwt')
    vi.spyOn(window.location, 'assign').mockImplementation(() => {})
  })

  // Lists the account's seats once `answered` settles; without seats the
  // list fails to load.
  function listSeats(
    seats: Array<{ org: string; name: string; active: boolean }> | null,
    answered: Promise<unknown> = Promise.resolve(),
  ) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) => {
        if (!String(url).endsWith('/api/chat/workspaces'))
          throw new Error(`Unexpected request: ${url}`)
        await answered
        if (!seats) return new Response(null, { status: 503 })
        return Response.json({
          workspaces: seats.map(({ org, name, active }) => ({
            org_id: org,
            name,
            slug: name.toLowerCase(),
            active,
          })),
        })
      }),
    )
  }

  const question = () =>
    screen.queryByRole('main', { name: 'Choose a workspace' })
  const onboarding = () =>
    screen.queryByRole('heading', { name: 'Why Tinfoil Chat' })

  it.each([
    [
      'choosing it',
      (page: HTMLElement) =>
        fireEvent.click(
          within(page).getByRole('button', { name: /^Personal/ }),
        ),
    ],
    [
      'continuing in the current workspace',
      (page: HTMLElement) =>
        fireEvent.click(
          within(page).getByRole('button', {
            name: 'Continue in current workspace',
          }),
        ),
    ],
  ])(
    'asks before onboarding and keeps the open workspace on %s',
    async (_, keep) => {
      let answer!: () => void
      listSeats(
        [
          { ...ACME, active: true },
          { ...LAPSED, active: false },
        ],
        new Promise<void>((resolve) => {
          answer = resolve
        }),
      )
      signIn({ profile: {} })
      render(view())
      await screen.findByRole('status', { name: 'Loading workspace' })
      expect(onboarding()).not.toBeInTheDocument()
      expect(passkeyStart.initialized).toBe(false)

      await act(async () => answer())
      const page = await screen.findByRole('main', {
        name: 'Choose a workspace',
      })
      expect(
        within(page).getByRole('button', { name: /^Acme/ }),
      ).toBeInTheDocument()
      expect(
        within(page).queryByRole('button', { name: /^Lapsed/ }),
      ).not.toBeInTheDocument()
      expect(onboarding()).not.toBeInTheDocument()

      fireEvent.keyDown(page, { key: 'Escape' })
      expect(question()).toBe(page)
      expect(localStorage.getItem(WORKSPACE_LAST_USED)).toBeNull()
      expect(
        screen.queryByRole('textbox', { name: 'Message' }),
      ).not.toBeInTheDocument()
      keep(page)

      await screen.findByRole('heading', { name: 'Why Tinfoil Chat' })
      await waitFor(() => expect(question()).not.toBeInTheDocument())
      expect(localStorage.getItem(WORKSPACE_LAST_USED)).toBe(
        selection('alice', null),
      )
      expect(window.location.assign).not.toHaveBeenCalled()
    },
  )

  it.each([
    [
      'asks when the device has only the choice of another user',
      selection('bob', ACME),
      [{ ...ACME, active: true }],
      true,
    ],
    [
      'does not ask a user who chose the personal workspace',
      selection('alice', null),
      [{ ...ACME, active: true }],
      false,
    ],
    [
      'does not ask a user who chose an organization workspace',
      selection('alice', ACME),
      [{ ...ACME, active: true }],
      false,
    ],
    [
      'does not ask a user whose seats are all inactive',
      null,
      [{ ...LAPSED, active: false }],
      false,
    ],
    ['does not ask while the seats cannot load', null, null, false],
  ])('%s', async (_, chosen, seats, asked) => {
    if (chosen) localStorage.setItem(WORKSPACE_LAST_USED, chosen)
    listSeats(seats)
    signIn({ profile: {} })
    render(view())
    await waitFor(() => expect(question() ?? onboarding()).not.toBeNull())
    expect(question() !== null).toBe(asked)
  })

  it('offers a workspace on returning home from a new chat that skipped the choice', async () => {
    listSeats([{ ...ACME, active: true }])
    signIn({ profile: {} })
    const { rerender } = render(
      <ProjectProvider>
        <ChatInterface suppressIntroModals />
      </ProjectProvider>,
    )
    await screen.findByRole('textbox', { name: 'Message' })
    expect(question()).not.toBeInTheDocument()

    rerender(view())
    await screen.findByRole('main', { name: 'Choose a workspace' })
  })

  it('loads the page into the organization workspace chosen, before any first-run prompt', async () => {
    listSeats([{ ...ACME, active: true }])
    signIn({ profile: {} })
    render(view())
    const page = await screen.findByRole('main', {
      name: 'Choose a workspace',
    })

    fireEvent.click(within(page).getByRole('button', { name: /^Acme/ }))

    expect(window.location.assign).toHaveBeenCalledExactlyOnceWith('/')
    expect(localStorage.getItem(WORKSPACE_LAST_USED)).toBe(
      selection('alice', ACME),
    )
    expect(sessionStorage.getItem(WORKSPACE_SELECTED)).toBe(
      selection('alice', ACME),
    )
    await waitFor(() => expect(question()).not.toBeInTheDocument())
    await screen.findByRole('status', { name: 'Loading workspace' })
    expect(onboarding()).not.toBeInTheDocument()
    expect(passkeyStart.initialized).toBe(false)
  })

  it.each([
    [
      'the open workspace',
      /^Personal/,
      'Failed to record the chosen workspace',
      'keepChosenWorkspace',
    ],
    [
      'another workspace',
      /^Acme/,
      'Failed to switch workspaces',
      'switchWorkspace',
    ],
  ])(
    'keeps the open workspace when the device cannot record the choice of %s',
    async (_, button, message, action) => {
      const setItem = localStorage.setItem.bind(localStorage)
      vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
        if (key === WORKSPACE_LAST_USED)
          throw new DOMException('Storage is full', 'QuotaExceededError')
        setItem(key, value)
      })
      listSeats([{ ...ACME, active: true }])
      signIn({ profile: {} })
      errorHandling.logError.mockClear()
      render(view())
      const page = await screen.findByRole('main', {
        name: 'Choose a workspace',
      })

      fireEvent.click(within(page).getByRole('button', { name: button }))

      await screen.findByRole('heading', { name: 'Why Tinfoil Chat' })
      expect(errorHandling.logError).toHaveBeenCalledExactlyOnceWith(
        message,
        expect.objectContaining({ name: 'QuotaExceededError' }),
        { component: 'workspaces', action },
      )
      expect(localStorage.getItem(WORKSPACE_LAST_USED)).toBeNull()
      expect(window.location.assign).not.toHaveBeenCalled()
    },
  )
})
