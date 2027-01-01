import { ChatInterface } from '@/components/chat/chat-interface'
import { CONSTANTS } from '@/components/chat/constants'
import { ProjectProvider } from '@/components/project/project-provider'
import { Toaster } from '@/components/ui/toaster'
import { PRIVACY_POLICY_URL, TERMS_URL } from '@/constants/external-links'
import {
  UI_SIDEBAR_OPEN,
  USER_PREFS_LOCAL_PROFILE,
} from '@/constants/storage-keys'
import { useToast } from '@/hooks/use-toast'
import { localThreadStore } from '@/services/harness/local-threads'
import { publish } from '@/services/harness/runtime'
import { HarnessError } from '@/services/harness/sse'
import type { Frame, StoredThread, Turn } from '@/services/harness/types'
import { setCloudSyncEnabled } from '@/utils/cloud-sync-settings'
import { prepareInitialUrl } from '@/utils/initial-url'
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import {
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import {
  CACHE_SECRET,
  client,
  KEY,
  signIn,
  testSession,
} from '../../harness-fixture'
import {
  resetChatStoresAroundEachTest,
  storedThread,
} from '../../services/harness/thread-fixture'
import { refuseFetch } from './chat-interface-fixture'
import { chatPage, errorHandling } from './chat-page-mocks'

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
vi.mock(
  '@/hooks/use-passkey-backup',
  async () => (await import('./chat-page-mocks')).passkeyBackup,
)
vi.mock('@/hooks/use-upgrade-to-pro', () => ({
  useUpgradeToPro: () => ({ startUpgrade: vi.fn() }),
}))
vi.mock(
  '@/utils/error-handling',
  async () => (await import('./chat-page-mocks')).errorHandling,
)

const SIGNED_IN = { isLoaded: true, isSignedIn: true, userId: 'alice' }
const SIGNED_OUT = { isLoaded: true, isSignedIn: false, userId: null }

resetChatStoresAroundEachTest()
// The lazy settings modal loads before the tests, so opening it is not timed
// with loading its module.
beforeAll(async () => {
  await import('@/components/chat/settings-modal')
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
  chatPage.auth = SIGNED_IN
  chatPage.premium = false
  chatPage.router.pathname = '/'
  chatPage.router.query = {}
  chatPage.router.replace.mockReset().mockResolvedValue(true)
  chatPage.router.push.mockReset().mockResolvedValue(true)
  errorHandling.logError.mockClear()
  refuseFetch()
})

// The toast module keeps its toasts across tests.
afterEach(() => {
  const { result, unmount } = renderHook(() => useToast())
  act(() => result.current.dismiss())
  unmount()
})

function view(localChatId?: string) {
  return (
    <ProjectProvider>
      <ChatInterface
        initialChatId={localChatId}
        isLocalChatUrl={!!localChatId}
        suppressIntroModals
      />
    </ProjectProvider>
  )
}

// Each turn's run answers and finishes at once.
function answerTurns() {
  client.events.mockImplementation(async function* (
    _path: string,
    input: Turn,
  ): AsyncGenerator<Frame> {
    yield {
      id: 0,
      event: {
        type: 'RUN_STARTED',
        runId: 'reply',
        threadId: input.threadId!,
        instance: 'instance-1',
      },
    }
    yield {
      id: 1,
      event: {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: 'answer',
        role: 'assistant',
        delta: 'The answer is here.',
      },
    }
    yield {
      id: 2,
      event: {
        type: 'RUN_FINISHED',
        runId: 'reply',
        threadId: input.threadId!,
        metadata: {},
      },
    }
  })
}

function gate() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

// The harness's answers for a chat stored with cloud sync.
function answerCloudRequests() {
  client.post.mockImplementation(async (path: string) => {
    if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
    if (path === '/v1/projects/list') return { projects: [], nextCursor: null }
    if (path === '/v1/threads/cancel') return { cancelled: true }
    throw new Error(`Unexpected ${path}`)
  })
}

const sentTurns = () =>
  client.events.mock.calls.map(([, input]) => input as Turn)

async function send(text: string) {
  const input = await screen.findByRole('textbox', { name: 'Message' })
  fireEvent.change(input, { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
}

function openInputOptions() {
  fireEvent.click(screen.getByRole('button', { name: 'Input options' }))
  return screen.getByRole('menu', { name: 'Input options' })
}

it('waits for the signed-in user before offering voice on the welcome screen', async () => {
  chatPage.premium = true
  chatPage.auth = { ...SIGNED_OUT, isLoaded: false }
  signIn({
    session: {
      ...testSession,
      features: { ...testSession.features, voice: true },
    },
  })
  const { rerender } = render(view())
  const draft = await screen.findByRole('textbox', { name: 'Message' })
  const start = { name: 'Start voice conversation' }
  expect(screen.queryByRole('button', start)).not.toBeInTheDocument()
  fireEvent.change(draft, { target: { value: 'A typed question' } })
  expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  fireEvent.change(draft, { target: { value: '' } })
  chatPage.auth = SIGNED_IN
  rerender(view())
  expect(screen.getByRole('button', start)).toBeEnabled()
  expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()
})

it('moves the draft to the bottom on voice entry and can stop before the first word', async () => {
  chatPage.premium = true
  chatPage.metadata = { has_completed_voice_onboarding: true }
  onTestFinished(() => {
    chatPage.metadata = {}
  })
  signIn({
    session: {
      ...testSession,
      features: { ...testSession.features, voice: true },
    },
  })
  const request = Promise.withResolvers<AbortSignal>()
  client.post.mockImplementation(
    (path: string, _input, signal: AbortSignal) => {
      if (path !== '/v1/voice/session') throw new Error(`Unexpected ${path}`)
      request.resolve(signal)
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        })
      })
    },
  )
  render(view())
  const draft = await screen.findByRole('textbox', { name: 'Message' })
  expect(screen.getByRole('button', { name: 'Start recording' })).toBeEnabled()
  expect(
    screen.getByRole('button', { name: 'Start voice conversation' }),
  ).toBeEnabled()
  expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()
  fireEvent.change(draft, { target: { value: 'Keep this draft' } })
  expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  expect(document.querySelector('[data-chat-input-area]')).toBeNull()
  fireEvent.click(
    screen.getByRole('button', { name: 'Start voice conversation' }),
  )

  const stop = screen.getByRole('button', { name: 'Stop voice conversation' })
  expect(stop.closest('[data-chat-input-area]')).not.toBeNull()
  expect(draft).not.toBeInTheDocument()
  const signal = await request.promise
  expect(signal.aborted).toBe(false)
  fireEvent.click(stop)
  expect(signal.aborted).toBe(true)
  expect(await screen.findByRole('textbox', { name: 'Message' })).toHaveValue(
    'Keep this draft',
  )
  expect(document.querySelector('[data-chat-input-area]')).toBeNull()
})

it('keeps dictation, voice and Send together after the first message', async () => {
  chatPage.premium = true
  signIn({
    session: {
      ...testSession,
      features: { ...testSession.features, voice: true },
    },
  })
  answerTurns()
  render(view())
  const draft = await screen.findByRole('textbox', { name: 'Message' })
  fireEvent.change(draft, { target: { value: 'A draft' } })
  expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  fireEvent.change(draft, { target: { value: '   ' } })
  expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()
  await send('Start with text')
  await screen.findByRole('article', { name: 'Al said' })
  expect(sentTurns()[0].content).toBe('Start with text')
  const controls = screen.getAllByRole('button', {
    name: /^(Start recording|Start voice conversation|Send)$/,
  })
  expect(controls.map((button) => button.getAttribute('aria-label'))).toEqual([
    'Start recording',
    'Start voice conversation',
    'Send',
  ])
  expect(controls[1]).toBeEnabled()
  expect(controls[2]).toBeDisabled()
  fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), {
    target: { value: 'Follow-up' },
  })
  expect(controls[2]).toBeEnabled()
})

const turnOptions = (webSearch: boolean) => ({
  model: testSession.defaultModel,
  autoIntelligence: testSession.auto!.default,
  reasoningEffort: 'medium',
  thinking: true,
  webSearch,
  piiCheck: true,
  genUI: true,
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  cacheSecret: CACHE_SECRET,
})

it('hides the web search control and has the harness leave search out once Settings turns it off', async () => {
  // The default prompt turns web search on, which Settings overrides.
  const profile = {
    customPromptPresets: [
      {
        id: 'user:researcher',
        name: 'Researcher',
        description: '',
        systemPrompt: 'Cite sources.',
        webSearchEnabled: true,
      },
    ],
    defaultPromptPresetId: 'user:researcher',
  }
  localStorage.setItem(USER_PREFS_LOCAL_PROFILE, JSON.stringify(profile))
  signIn({ profile })
  answerTurns()
  render(view())
  await screen.findByRole('textbox', { name: 'Message' })
  expect(
    within(openInputOptions()).getByRole('menuitemcheckbox', {
      name: 'Web search',
    }),
  ).toHaveAttribute('aria-checked', 'true')
  await act(async () => {
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Input options' }), {
      key: 'Escape',
    })
  })

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  })
  const settings = await screen.findByRole('dialog', { name: 'Settings' })
  fireEvent.click(
    within(settings).getAllByRole('button', { name: 'General' })[0],
  )
  expect(within(settings).getByText('Automatic PII Blocking')).toBeVisible()
  const available = within(settings).getByRole('checkbox', {
    name: 'Web Search',
  })
  expect(available).toBeChecked()
  fireEvent.click(available)

  await waitFor(() => expect(available).not.toBeChecked())
  expect(
    within(settings).queryByText('Automatic PII Blocking'),
  ).not.toBeInTheDocument()
  expect(JSON.parse(localStorage.getItem(USER_PREFS_LOCAL_PROFILE)!)).toEqual({
    ...profile,
    webSearchAvailable: false,
  })
  fireEvent.click(
    within(settings).getAllByRole('button', { name: 'Close settings' })[0],
  )
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Settings' }),
    ).not.toBeInTheDocument(),
  )
  expect(
    within(openInputOptions()).queryByRole('menuitemcheckbox', {
      name: 'Web search',
    }),
  ).not.toBeInTheDocument()

  await send('What happened today?')
  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  // The turn leaves the chat's setting to its prompt rather than turning it
  // off, and the profile tells the harness to leave search out.
  expect(sentTurns()[0].options).toEqual({
    ...turnOptions(true),
    webSearch: undefined,
  })
  expect(sentTurns()[0].profile).toMatchObject({ webSearchAvailable: false })
})

it('turns web search off for the open chat only, so a new chat searches again', async () => {
  signIn()
  answerTurns()
  render(view())
  await screen.findByRole('textbox', { name: 'Message' })
  fireEvent.click(
    within(openInputOptions()).getByRole('menuitemcheckbox', {
      name: 'Web search',
    }),
  )
  expect(
    within(openInputOptions()).getByRole('menuitemcheckbox', {
      name: 'Web search',
    }),
  ).toHaveAttribute('aria-checked', 'false')
  fireEvent.keyDown(screen.getByRole('menu', { name: 'Input options' }), {
    key: 'Escape',
  })
  expect(localStorage.getItem(USER_PREFS_LOCAL_PROFILE)).toBeNull()

  await send('Answer from what you know')
  expect(
    await screen.findByRole('article', { name: 'Al said' }),
  ).toHaveTextContent('The answer is here.')
  expect(sentTurns()[0].options).toEqual(turnOptions(false))

  fireEvent.click(screen.getAllByRole('link', { name: 'New chat' })[0])
  await waitFor(() =>
    expect(
      screen.queryByRole('article', { name: 'You said' }),
    ).not.toBeInTheDocument(),
  )
  expect(
    within(openInputOptions()).getByRole('menuitemcheckbox', {
      name: 'Web search',
    }),
  ).toHaveAttribute('aria-checked', 'true')
  fireEvent.keyDown(screen.getByRole('menu', { name: 'Input options' }), {
    key: 'Escape',
  })
  await send('Search for the news')
  await waitFor(() => expect(sentTurns()).toHaveLength(2))
  expect(sentTurns()[1].options).toEqual(turnOptions(true))
  expect(sentTurns()[1].threadId).not.toBe(sentTurns()[0].threadId)
})

it('shows web search on while deep research is, and turns deep research off with it', async () => {
  signIn({
    cloud: true,
    session: {
      ...testSession,
      features: { ...testSession.features, research: true },
    },
  })
  answerCloudRequests()
  answerTurns()
  render(view())
  await screen.findByRole('textbox', { name: 'Message' })
  const toggle = (name: string) =>
    fireEvent.click(
      within(openInputOptions()).getByRole('menuitemcheckbox', { name }),
    )
  // Whether the menu shows web search and deep research on.
  const shown = () => {
    const menu = openInputOptions()
    const checked = ['Web search', 'Deep research'].map((name) =>
      within(menu)
        .getByRole('menuitemcheckbox', { name })
        .getAttribute('aria-checked'),
    )
    fireEvent.keyDown(menu, { key: 'Escape' })
    return checked
  }

  const menu = openInputOptions()
  fireEvent.keyDown(menu, { key: 'ArrowUp' })
  const research = within(menu).getByRole('menuitemcheckbox', {
    name: 'Deep research',
    checked: false,
  })
  expect(research).toHaveFocus()
  fireEvent.click(research)
  expect(shown()).toEqual(['true', 'true'])
  toggle('Web search')
  expect(shown()).toEqual(['false', 'false'])
  expect(
    screen.queryByRole('button', { name: 'Turn off deep research' }),
  ).not.toBeInTheDocument()

  // A chat that searches nothing else still has a question researched, which
  // searches the web.
  toggle('Deep research')
  expect(shown()).toEqual(['true', 'true'])
  await send('Compare the lighthouses')
  expect(
    await screen.findByRole('article', { name: 'Al said' }),
  ).toHaveTextContent('The answer is here.')
  expect(sentTurns()[0].options).toEqual({
    ...turnOptions(false),
    research: true,
  })
  expect(shown()).toEqual(['false', 'false'])
})

it('disables deep research without Cloud Sync or in local and temporary chats, and sends research and bunker only on stored cloud chats', async () => {
  const session = {
    ...testSession,
    features: {
      ...testSession.features,
      research: true,
      bunker: true,
      bunkerManagedKeys: true,
    },
  }
  const answerResearchRequests = () => {
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/session') return structuredClone(session)
      if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
      if (path === '/v1/projects/list')
        return { projects: [], nextCursor: null }
      if (path === '/v1/profile/merge') return {}
      if (path === '/v1/profile/get') return {}
      if (path === '/v1/profile/upgrade') return { profile: {} }
      throw new Error(`Unexpected ${path}`)
    })
  }

  signIn({ cloud: false, session })
  answerResearchRequests()
  answerTurns()
  const rendered = render(view())
  await screen.findByRole('textbox', { name: 'Message' })

  const disabledMenu = openInputOptions()
  const disabledItem = within(disabledMenu).getByRole('menuitemcheckbox', {
    name: 'Deep research',
  })
  expect(disabledItem).toHaveAttribute('aria-disabled', 'true')
  expect(disabledItem).toHaveAttribute('aria-checked', 'false')
  expect(disabledItem).toHaveAttribute(
    'title',
    'Deep research works only in chats saved to the cloud',
  )
  fireEvent.click(disabledItem)
  expect(disabledItem).toHaveAttribute('aria-checked', 'false')
  expect(
    screen.queryByRole('button', { name: 'Turn off deep research' }),
  ).not.toBeInTheDocument()
  fireEvent.keyDown(disabledMenu, { key: 'Escape' })

  await send('Question without cloud sync')
  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  expect(sentTurns()[0].local).toBe(true)
  expect(sentTurns()[0].options).not.toHaveProperty('research')
  expect(sentTurns()[0]).not.toHaveProperty('bunker')

  await act(async () => {
    setCloudSyncEnabled(true)
  })
  fireEvent.click(screen.getAllByRole('link', { name: 'New chat' })[0])
  await waitFor(() => {
    const item = within(openInputOptions()).getByRole('menuitemcheckbox', {
      name: 'Deep research',
    })
    const ready = item.getAttribute('aria-disabled') === 'false'
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Input options' }), {
      key: 'Escape',
    })
    expect(ready).toBe(true)
  })

  fireEvent.click(
    within(openInputOptions()).getByRole('menuitemcheckbox', {
      name: 'Deep research',
    }),
  )
  expect(
    screen.getByRole('button', { name: 'Turn off deep research' }),
  ).toBeInTheDocument()

  await act(async () => {
    setCloudSyncEnabled(false)
  })
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Turn off deep research' }),
    ).not.toBeInTheDocument(),
  )
  await act(async () => {
    setCloudSyncEnabled(true)
  })
  await waitFor(() => {
    const item = within(openInputOptions()).getByRole('menuitemcheckbox', {
      name: 'Deep research',
    })
    const ready = item.getAttribute('aria-disabled') === 'false'
    const checked = item.getAttribute('aria-checked')
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Input options' }), {
      key: 'Escape',
    })
    expect(ready).toBe(true)
    expect(checked).toBe('false')
  })

  fireEvent.click(
    within(openInputOptions()).getByRole('menuitemcheckbox', {
      name: 'Deep research',
    }),
  )
  expect(
    screen.getByRole('button', { name: 'Turn off deep research' }),
  ).toBeInTheDocument()

  fireEvent.click(await screen.findByRole('button', { name: 'Temporary chat' }))
  expect(
    screen.queryByRole('button', { name: 'Turn off deep research' }),
  ).not.toBeInTheDocument()
  const tempMenu = openInputOptions()
  const tempItem = within(tempMenu).getByRole('menuitemcheckbox', {
    name: 'Deep research',
  })
  expect(tempItem).toHaveAttribute('aria-disabled', 'true')
  expect(tempItem).toHaveAttribute('aria-checked', 'false')
  fireEvent.click(tempItem)
  expect(tempItem).toHaveAttribute('aria-checked', 'false')
  fireEvent.keyDown(tempMenu, { key: 'Escape' })

  await send('Temporary question')
  await waitFor(() => expect(sentTurns()).toHaveLength(2))
  expect(sentTurns()[1].local).toBe(true)
  expect(sentTurns()[1].options).not.toHaveProperty('research')
  expect(sentTurns()[1]).not.toHaveProperty('bunker')

  fireEvent.click(screen.getAllByRole('link', { name: 'New chat' })[0])
  await waitFor(() =>
    expect(
      screen.queryByRole('article', { name: 'You said' }),
    ).not.toBeInTheDocument(),
  )
  const cloudMenu = openInputOptions()
  const cloudItem = within(cloudMenu).getByRole('menuitemcheckbox', {
    name: 'Deep research',
  })
  expect(cloudItem).toHaveAttribute('aria-disabled', 'false')
  fireEvent.click(cloudItem)
  expect(
    screen.getByRole('button', { name: 'Turn off deep research' }),
  ).toBeInTheDocument()

  await send('Stored cloud research question')
  await waitFor(() => expect(sentTurns()).toHaveLength(3))
  expect(sentTurns()[2]).toMatchObject({
    key: KEY,
    bunker: true,
    options: expect.objectContaining({ research: true }),
  })
  rendered.unmount()

  client.events.mockClear()
  signIn({ cloud: true, session })
  answerResearchRequests()
  answerTurns()
  render(
    <ProjectProvider>
      <ChatInterface initialNewChatIsLocalOnly suppressIntroModals />
    </ProjectProvider>,
  )
  await screen.findByRole('textbox', { name: 'Message' })
  const localMenu = openInputOptions()
  const localItem = within(localMenu).getByRole('menuitemcheckbox', {
    name: 'Deep research',
  })
  expect(localItem).toHaveAttribute('aria-disabled', 'true')
  expect(localItem).toHaveAttribute('aria-checked', 'false')
  fireEvent.click(localItem)
  expect(localItem).toHaveAttribute('aria-checked', 'false')
  fireEvent.keyDown(localMenu, { key: 'Escape' })

  await send('Local-only question')
  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  expect(sentTurns()[0].local).toBe(true)
  expect(sentTurns()[0].options).not.toHaveProperty('research')
  expect(sentTurns()[0]).not.toHaveProperty('bunker')
})

it('asks the harness for connectors in cloud chats alone, while the session offers them', async () => {
  const session = {
    ...testSession,
    features: { ...testSession.features, connectors: true },
  }
  signIn({ cloud: true, session })
  client.post.mockImplementation(async (path: string) => {
    if (path === '/v1/connectors/list') return { connectors: [] }
    if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
    if (path === '/v1/projects/list') return { projects: [], nextCursor: null }
    throw new Error(`Unexpected ${path}`)
  })
  answerTurns()
  const cloud = render(view())

  await send('Find my notes')
  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  expect(sentTurns()[0].options).toMatchObject({ connectors: true })
  expect(
    client.post.mock.calls.some(([path]) => path === '/v1/connectors/list'),
  ).toBe(true)
  cloud.unmount()

  signIn({ session })
  answerTurns()
  render(view())
  await send('Find my notes')
  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  expect(sentTurns()[0].options).not.toHaveProperty('connectors')
  expect(
    client.post.mock.calls.some(([path]) => path === '/v1/connectors/list'),
  ).toBe(false)
})

it('stops a streaming reply when Escape is pressed in the composer', async () => {
  signIn({ cloud: true })
  answerCloudRequests()
  const finished = gate()
  client.events.mockImplementation(async function* (
    _path: string,
    input: Turn,
  ): AsyncGenerator<Frame> {
    yield {
      id: 0,
      event: {
        type: 'RUN_STARTED',
        runId: 'reply',
        threadId: input.threadId!,
        instance: 'instance-1',
      },
    }
    yield {
      id: 1,
      event: {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: 'answer',
        role: 'assistant',
        delta: 'Once upon a time',
      },
    }
    await finished.promise
    yield {
      id: 2,
      event: {
        type: 'RUN_FINISHED',
        runId: 'reply',
        threadId: input.threadId!,
        metadata: {},
      },
    }
  })
  render(view())
  await send('Write a long story')
  expect(
    await screen.findByRole('article', { name: 'Al said' }),
  ).toHaveTextContent('Once upon a time')
  expect(client.post).not.toHaveBeenCalledWith(
    '/v1/threads/cancel',
    expect.anything(),
    expect.anything(),
  )

  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Message' }), {
    key: 'Escape',
  })

  await waitFor(() =>
    expect(client.post).toHaveBeenCalledWith(
      '/v1/threads/cancel',
      { key: KEY, threadId: sentTurns()[0].threadId, runId: 'reply' },
      expect.any(AbortSignal),
    ),
  )
  await act(async () => finished.resolve())
})

const uploadedAs = (fileName: string, mimeType: string) => ({
  id: `att-${fileName}`,
  kind: 'document',
  fileName,
  mimeType,
  size: 4,
})
const notesUpload = uploadedAs('notes.txt', 'text/plain')
const reportUpload = uploadedAs('report.pdf', 'application/pdf')

// Each file's upload waits for the test to answer it, by the file's name,
// and ends as the client's request does once its signal aborts.
function holdUploads() {
  const uploads = new Map<
    string,
    {
      signal: AbortSignal
      finish: (attachment: unknown) => void
      fail: (cause: unknown) => void
    }
  >()
  client.upload.mockImplementation(
    (_path: string, file: File, _fields: unknown, signal: AbortSignal) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason))
        uploads.set(file.name, {
          signal,
          finish: (attachment) => resolve({ attachment }),
          fail: reject,
        })
      }),
  )
  return uploads
}

function attach(...names: string[]) {
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files: names.map((name) => new File(['text'], name)) },
  })
}

// The messages the queue shows waiting for their files.
const heldMessages = () =>
  screen
    .queryAllByText('Sends when uploads finish')
    .map((status) => status.parentElement!)

const composerFile = (name: string) =>
  screen.queryByRole('button', { name: `Remove ${name}` })

it('holds a message sent while a file uploads, then sends it with its files in the order attached', async () => {
  signIn()
  answerTurns()
  const uploads = holdUploads()
  render(view())
  await screen.findByRole('textbox', { name: 'Message' })
  attach(reportUpload.fileName, notesUpload.fileName)
  await waitFor(() => expect(uploads.size).toBe(2))
  await act(async () => uploads.get(notesUpload.fileName)!.finish(notesUpload))
  await screen.findByText('Document')

  await send('Summarize these')

  // The composer clears at once, and the message waits in the queue.
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('')
  expect(composerFile(notesUpload.fileName)).not.toBeInTheDocument()
  expect(composerFile(reportUpload.fileName)).not.toBeInTheDocument()
  const [held] = heldMessages()
  expect(within(held).getByText('Summarize these')).toBeInTheDocument()
  expect(
    within(within(held).getByRole('list', { name: 'Uploading' }))
      .getAllByRole('listitem')
      .map((file) => file.textContent),
  ).toEqual([reportUpload.fileName])
  expect(
    screen.queryByRole('button', { name: 'Send queued message now' }),
  ).not.toBeInTheDocument()
  // Screen readers hear the message is held, not that its files are ready.
  expect(
    screen.getByText('Your message will send when its uploads finish'),
  ).toHaveAttribute('aria-live', 'polite')
  expect(screen.queryByText('Attachments ready')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('article', { name: 'You said' }),
  ).not.toBeInTheDocument()

  await act(async () =>
    uploads.get(reportUpload.fileName)!.finish(reportUpload),
  )

  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  expect(sentTurns()[0].content).toBe('Summarize these')
  expect(sentTurns()[0].attachments).toEqual([reportUpload, notesUpload])
  expect(
    await screen.findByRole('article', { name: 'You said' }),
  ).toHaveTextContent('Summarize these')
  expect(heldMessages()).toEqual([])
})

it('sends a message of only a file still uploading, from Enter, once it uploads', async () => {
  signIn()
  answerTurns()
  const uploads = holdUploads()
  render(view())
  const composer = await screen.findByRole('textbox', { name: 'Message' })
  attach(reportUpload.fileName)
  await waitFor(() => expect(uploads.size).toBe(1))

  fireEvent.keyDown(composer, { key: 'Enter' })

  const [held] = heldMessages()
  expect(within(held).getByText('1 attachment')).toBeInTheDocument()
  expect(composerFile(reportUpload.fileName)).not.toBeInTheDocument()
  await act(async () =>
    uploads.get(reportUpload.fileName)!.finish(reportUpload),
  )
  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  expect(sentTurns()[0]).toMatchObject({
    content: '',
    attachments: [reportUpload],
  })
})

it.each([
  [
    'failed to upload',
    new HarnessError(
      {
        code: 'UPSTREAM_REFUSED',
        action: 'stop',
        message: 'The document service could not convert this file.',
      },
      502,
    ),
  ],
  [
    'the chat cannot read',
    new HarnessError(
      {
        code: 'ATTACHMENT_UNSUPPORTED',
        action: 'revise',
        message: 'Unsupported file type.',
      },
      415,
    ),
  ],
])(
  'puts a held message back ahead of the draft written since, unsent and without a file it %s',
  async (_, refusal) => {
    signIn()
    answerTurns()
    const uploads = holdUploads()
    render(
      <>
        {view()}
        <Toaster />
      </>,
    )
    await screen.findByRole('textbox', { name: 'Message' })
    attach(notesUpload.fileName, reportUpload.fileName)
    await waitFor(() => expect(uploads.size).toBe(2))
    await act(async () =>
      uploads.get(notesUpload.fileName)!.finish(notesUpload),
    )
    await screen.findByText('Document')
    await send('Summarize these')
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), {
      target: { value: 'And compare them' },
    })

    await act(async () => uploads.get(reportUpload.fileName)!.fail(refusal))

    expect(await screen.findByText('Processing failed')).toBeInTheDocument()
    expect(
      screen.getByText(
        `${refusal.message} Your message is back in the message box without ${reportUpload.fileName}.`,
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(
      'Summarize these\n\nAnd compare them',
    )
    expect(composerFile(notesUpload.fileName)).toBeInTheDocument()
    expect(composerFile(reportUpload.fileName)).not.toBeInTheDocument()
    expect(heldMessages()).toEqual([])
    expect(client.events).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(sentTurns()).toHaveLength(1))
    expect(sentTurns()[0]).toMatchObject({
      content: 'Summarize these\n\nAnd compare them',
      attachments: [notesUpload],
    })
  },
)

it('removes a held message without sending it, ending its upload', async () => {
  signIn()
  answerTurns()
  const uploads = holdUploads()
  render(view())
  await screen.findByRole('textbox', { name: 'Message' })
  attach(reportUpload.fileName)
  await waitFor(() => expect(uploads.size).toBe(1))
  await send('Read this')
  const { signal } = uploads.get(reportUpload.fileName)!
  expect(heldMessages()).toHaveLength(1)
  expect(signal.aborted).toBe(false)

  fireEvent.click(screen.getByRole('button', { name: 'Remove queued message' }))

  expect(signal.aborted).toBe(true)
  expect(heldMessages()).toEqual([])
  expect(screen.queryByText('Read this')).not.toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('')
  // The next message waits for nothing.
  await send('Something else')
  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  expect(sentTurns()[0]).toMatchObject({
    content: 'Something else',
    attachments: [],
  })
})

// Holds a message for its file, and a second written after it.
async function holdTwoMessages(uploads: ReturnType<typeof holdUploads>) {
  await screen.findByRole('textbox', { name: 'Message' })
  attach(reportUpload.fileName)
  await waitFor(() => expect(uploads.size).toBe(1))
  await send('First, the report')
  await send('Then this')
  expect(heldMessages()).toHaveLength(2)
}

it('sends a message written while another waits for its files after that one', async () => {
  signIn()
  answerTurns()
  const uploads = holdUploads()
  render(view())

  await holdTwoMessages(uploads)

  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('')
  await act(async () =>
    uploads.get(reportUpload.fileName)!.finish(reportUpload),
  )
  await waitFor(() => expect(sentTurns()).toHaveLength(2))
  expect(
    sentTurns().map(({ content, attachments }) => [content, attachments]),
  ).toEqual([
    ['First, the report', [reportUpload]],
    ['Then this', []],
  ])
  expect(sentTurns()[1].threadId).toBe(sentTurns()[0].threadId)
  await waitFor(() => expect(heldMessages()).toEqual([]))
})

it('puts the messages held after one whose file fails back with it, so none goes ahead of it', async () => {
  signIn()
  answerTurns()
  const uploads = holdUploads()
  render(
    <>
      {view()}
      <Toaster />
    </>,
  )
  await holdTwoMessages(uploads)

  await act(async () =>
    uploads.get(reportUpload.fileName)!.fail(
      new HarnessError(
        {
          code: 'UPSTREAM_REFUSED',
          action: 'stop',
          message: 'The document service could not convert this file.',
        },
        502,
      ),
    ),
  )

  expect(await screen.findByText('Processing failed')).toBeInTheDocument()
  expect(heldMessages()).toEqual([])
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(
    'First, the report\n\nThen this',
  )
  expect(client.events).not.toHaveBeenCalled()
})

it('puts held messages back in the composer when the chat refuses the first as it goes', async () => {
  signIn()
  answerTurns()
  const uploads = holdUploads()
  render(view())
  await holdTwoMessages(uploads)
  act(() =>
    publish({
      rateLimit: { kind: 'free_daily', maxRequests: 10, remaining: 0 },
    }),
  )

  await act(async () =>
    uploads.get(reportUpload.fileName)!.finish(reportUpload),
  )

  expect(
    await screen.findByRole('dialog', { name: 'Upgrade to Premium' }),
  ).toBeVisible()
  expect(heldMessages()).toEqual([])
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(
    'First, the report\n\nThen this',
  )
  expect(composerFile(reportUpload.fileName)).toBeInTheDocument()
  expect(client.events).not.toHaveBeenCalled()
})

it('puts the messages held after one whose turn fails to start back in the composer, rather than ahead of it', async () => {
  signIn()
  answerTurns()
  client.events.mockImplementationOnce(
    async function* (): AsyncGenerator<Frame> {
      throw new HarnessError(
        {
          code: 'SERVICE_BUSY',
          action: 'retry',
          message: 'The chat service is busy.',
        },
        503,
      )
    },
  )
  const uploads = holdUploads()
  render(view())
  await holdTwoMessages(uploads)

  await act(async () =>
    uploads.get(reportUpload.fileName)!.finish(reportUpload),
  )

  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  expect(sentTurns()[0]).toMatchObject({
    content: 'First, the report',
    attachments: [reportUpload],
  })
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  await waitFor(() => expect(heldMessages()).toEqual([]))
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(
    'Then this',
  )
  expect(client.events).toHaveBeenCalledTimes(1)
})

// Chats kept on this device, each holding a question, listed in the open
// sidebar.
async function storeChats(...chats: [id: string, title: string][]) {
  sessionStorage.setItem(UI_SIDEBAR_OPEN, 'true')
  for (const [id, title] of chats)
    await localThreadStore('device').add(
      storedThread(id, {
        title,
        messages: [
          {
            id: `${id}-question`,
            role: 'user',
            content: `A question in ${title}`,
            createdAt: '2026-10-22T12:00:00Z',
          },
        ],
      }),
    )
}

const withToasts = (chatId: string) => (
  <>
    {view(chatId)}
    <Toaster />
  </>
)

it('puts a held message back in the composer when its chat is left, sending it nowhere', async () => {
  signIn()
  answerTurns()
  const uploads = holdUploads()
  await storeChats(['first-chat', 'First chat'], ['second-chat', 'Second chat'])
  const frames: FrameRequestCallback[] = []
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(callback)
    return frames.length
  })
  const { rerender } = render(withToasts('first-chat'))
  const question = await screen.findByText('A question in First chat')
  attach(reportUpload.fileName)
  await waitFor(() => expect(uploads.size).toBe(1))
  // The message quotes the word "First" from the question.
  const range = document.createRange()
  range.setStart(question.firstChild!, 14)
  range.setEnd(question.firstChild!, 19)
  vi.spyOn(range, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(100, 100, 120, 20),
  )
  window.getSelection()!.removeAllRanges()
  window.getSelection()!.addRange(range)
  fireEvent(document, new Event('selectionchange'))
  act(() => frames.splice(0).forEach((callback) => callback(0)))
  fireEvent.click(screen.getByRole('button', { name: 'Quote' }))
  window.getSelection()!.removeAllRanges()
  await send('Compare it with this report')
  expect(heldMessages()).toHaveLength(1)
  expect(
    screen.queryByRole('button', { name: 'Remove quote' }),
  ).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('link', { name: 'Second chat' }))
  await waitFor(() =>
    expect(chatPage.router.replace).toHaveBeenCalledWith(
      '/chat/local/second-chat',
      undefined,
      { shallow: true },
    ),
  )
  rerender(withToasts('second-chat'))
  await screen.findByText('A question in Second chat')

  expect(await screen.findByText('Message not sent')).toBeInTheDocument()
  expect(heldMessages()).toEqual([])
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(
    'Compare it with this report',
  )
  expect(screen.getByRole('button', { name: 'Remove quote' })).toBeVisible()
  expect(screen.getByText('First')).toBeInTheDocument()
  const preview = screen.getByRole('button', {
    name: `Preview ${reportUpload.fileName}`,
  })
  expect(preview).toBeDisabled()
  await act(async () =>
    uploads.get(reportUpload.fileName)!.finish(reportUpload),
  )
  await waitFor(() => expect(preview).toBeEnabled())
  expect(client.events).not.toHaveBeenCalled()
})

it('keeps a held message for its chat when the chat is opened again', async () => {
  signIn()
  answerTurns()
  const uploads = holdUploads()
  await storeChats(['first-chat', 'First chat'])
  render(withToasts('first-chat'))
  await screen.findByText('A question in First chat')
  attach(reportUpload.fileName)
  await waitFor(() => expect(uploads.size).toBe(1))
  await send('Compare it with this report')

  fireEvent.click(screen.getByRole('link', { name: 'First chat' }))
  await waitFor(() =>
    expect(chatPage.router.replace).toHaveBeenCalledWith(
      '/chat/local/first-chat',
      undefined,
      { shallow: true },
    ),
  )

  expect(heldMessages()).toHaveLength(1)
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('')
  await act(async () =>
    uploads.get(reportUpload.fileName)!.finish(reportUpload),
  )
  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  expect(sentTurns()[0]).toMatchObject({
    threadId: 'first-chat',
    content: 'Compare it with this report',
    attachments: [reportUpload],
  })
  expect(screen.queryByText('Message not sent')).not.toBeInTheDocument()
})

// A new chat kept in the cloud, whose first reply streams until the user
// stops it and the harness ends it once `stopped` settles; later turns
// answer at once.
async function streamFirstReply(stopped: Promise<void>) {
  signIn({ cloud: true })
  answerCloudRequests()
  answerTurns()
  client.events.mockImplementationOnce(async function* (
    _path: string,
    input: Turn,
  ): AsyncGenerator<Frame> {
    yield {
      id: 0,
      event: {
        type: 'RUN_STARTED',
        runId: 'reply',
        threadId: input.threadId!,
        instance: 'instance-1',
      },
    }
    yield {
      id: 1,
      event: {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: 'answer',
        role: 'assistant',
        delta: 'Once upon a time',
      },
    }
    await stopped
    yield {
      id: 2,
      event: {
        type: 'RUN_FINISHED',
        runId: 'reply',
        threadId: input.threadId!,
        metadata: {
          cancelled: true,
          messages: [{ id: 'answer', isInterrupted: true }],
        },
      },
    }
  })
  const uploads = holdUploads()
  render(view())
  await send('Write a long story')
  expect(
    await screen.findByRole('article', { name: 'Al said' }),
  ).toHaveTextContent('Once upon a time')
  return uploads
}

async function stopReply() {
  fireEvent.click(screen.getByRole('button', { name: 'Stop generation' }))
  await waitFor(() =>
    expect(client.post).toHaveBeenCalledWith(
      '/v1/threads/cancel',
      { key: KEY, threadId: sentTurns()[0].threadId, runId: 'reply' },
      expect.any(AbortSignal),
    ),
  )
}

it('keeps a held message through a stopped reply, sending it once its file uploads', async () => {
  const stopped = gate()
  const uploads = await streamFirstReply(stopped.promise)
  attach(reportUpload.fileName)
  await waitFor(() => expect(uploads.size).toBe(1))
  await send('Then read this')
  expect(heldMessages()).toHaveLength(1)

  await stopReply()
  await act(async () => stopped.resolve())

  expect(heldMessages()).toHaveLength(1)
  expect(client.events).toHaveBeenCalledTimes(1)
  expect(client.post.mock.calls.map(([path]) => path)).not.toContain(
    '/v1/threads/queue/send',
  )
  await act(async () =>
    uploads.get(reportUpload.fileName)!.finish(reportUpload),
  )
  await waitFor(() => expect(sentTurns()).toHaveLength(2))
  expect(sentTurns()[1]).toMatchObject({
    kind: 'send',
    threadId: sentTurns()[0].threadId,
    content: 'Then read this',
    attachments: [reportUpload],
  })
})

it('sends a held message whose file uploads while the reply stops after the message written as it stopped', async () => {
  const stopped = gate()
  const uploads = await streamFirstReply(stopped.promise)
  await stopReply()
  // The chat sends this one once the reply has stopped.
  await send('Something else')
  attach(reportUpload.fileName)
  await waitFor(() => expect(uploads.size).toBe(1))
  await send('Then read this')

  await act(async () =>
    uploads.get(reportUpload.fileName)!.finish(reportUpload),
  )

  expect(heldMessages()).toHaveLength(1)
  expect(client.events).toHaveBeenCalledTimes(1)
  await act(async () => stopped.resolve())
  await waitFor(() => expect(sentTurns()).toHaveLength(3))
  expect(
    sentTurns()
      .slice(1)
      .map(({ content, attachments }) => [content, attachments]),
  ).toEqual([
    ['Something else', []],
    ['Then read this', [reportUpload]],
  ])
  await waitFor(() => expect(heldMessages()).toEqual([]))
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('')
})

// The next turn of a chat whose reply still streams, which the harness lists
// in the chat's queue once `listed` settles.
function queueNextTurn(queueId: string, listed: Promise<void>) {
  const ended = gate()
  client.events.mockImplementationOnce(async function* (
    _path: string,
    input: Turn,
  ): AsyncGenerator<Frame> {
    await listed
    yield {
      id: 0,
      event: {
        type: 'STATE_DELTA',
        threadId: input.threadId!,
        runId: queueId,
        delta: [
          {
            op: 'add',
            path: '/queue/-',
            value: {
              queueId,
              kind: 'send',
              content: input.content!,
              quote: null,
              attachments: [],
              createdAt: '2026-10-22T12:00:02Z',
            },
          },
        ],
      },
    }
    await ended.promise
  })
  return ended
}

it('sends held messages into a device chat’s queue one at a time, each once the chat lists the one before', async () => {
  signIn()
  const finished = gate()
  client.events.mockImplementationOnce(async function* (
    _path: string,
    input: Turn,
  ): AsyncGenerator<Frame> {
    yield {
      id: 0,
      event: {
        type: 'RUN_STARTED',
        runId: 'reply',
        threadId: input.threadId!,
        instance: 'instance-1',
      },
    }
    yield {
      id: 1,
      event: {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: 'answer',
        role: 'assistant',
        delta: 'Once upon a time',
      },
    }
    await finished.promise
  })
  const listed = gate()
  const ends = [
    queueNextTurn('queued-report', listed.promise),
    queueNextTurn('queued-then', Promise.resolve()),
  ]
  const uploads = holdUploads()
  render(view())
  await send('Write a long story')
  await screen.findByRole('article', { name: 'Al said' })
  await holdTwoMessages(uploads)

  await act(async () =>
    uploads.get(reportUpload.fileName)!.finish(reportUpload),
  )

  await waitFor(() => expect(sentTurns()).toHaveLength(2))
  expect(sentTurns()[1].content).toBe('First, the report')
  expect(heldMessages()).toHaveLength(1)
  await act(async () => listed.resolve())
  await waitFor(() => expect(sentTurns()).toHaveLength(3))
  expect(sentTurns()[2].content).toBe('Then this')
  expect(heldMessages()).toEqual([])
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('')
  await act(async () => {
    for (const ended of ends) ended.resolve()
    finished.resolve()
  })
})

it('ends the uploads of a held message when the chat page goes, as on switching accounts', async () => {
  signIn()
  const uploads = holdUploads()
  const { unmount } = render(view())
  await screen.findByRole('textbox', { name: 'Message' })
  attach(reportUpload.fileName)
  await waitFor(() => expect(uploads.size).toBe(1))
  await send('Read this')
  expect(heldMessages()).toHaveLength(1)
  const { signal } = uploads.get(reportUpload.fileName)!

  unmount()

  expect(signal.aborted).toBe(true)
  expect(client.events).not.toHaveBeenCalled()
})

it('asks a free account out of daily requests to subscribe once per exhaustion, keeping what it typed', async () => {
  signIn()
  answerTurns()
  publish({ rateLimit: { kind: 'free_daily', maxRequests: 10, remaining: 0 } })
  render(view())
  const composer = await screen.findByRole('textbox', { name: 'Message' })
  const prompt = () =>
    screen.queryByRole('dialog', { name: 'Upgrade to Premium' })
  const dismiss = async () => {
    fireEvent.click(within(prompt()!).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(prompt()).not.toBeInTheDocument())
  }

  fireEvent.blur(composer)
  fireEvent.focus(composer)
  expect(
    await screen.findByRole('dialog', { name: 'Upgrade to Premium' }),
  ).toBeVisible()
  await dismiss()
  fireEvent.blur(composer)
  fireEvent.focus(composer)
  expect(prompt()).not.toBeInTheDocument()
  await send('Keep this question')
  expect(
    await screen.findByRole('dialog', { name: 'Upgrade to Premium' }),
  ).toBeVisible()
  await dismiss()
  expect(composer).toHaveValue('Keep this question')
  expect(client.events).not.toHaveBeenCalled()

  act(() =>
    publish({
      rateLimit: { kind: 'free_daily', maxRequests: 10, remaining: 3 },
    }),
  )
  act(() =>
    publish({
      rateLimit: { kind: 'free_daily', maxRequests: 10, remaining: 0 },
    }),
  )
  fireEvent.blur(composer)
  fireEvent.focus(composer)
  expect(
    await screen.findByRole('dialog', { name: 'Upgrade to Premium' }),
  ).toBeVisible()
  await dismiss()

  act(() =>
    publish({
      rateLimit: { kind: 'free_daily', maxRequests: 10, remaining: 3 },
    }),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  expect(sentTurns()[0].content).toBe('Keep this question')
  expect(prompt()).not.toBeInTheDocument()
})

it('does not ask a subscriber at the hourly cap to subscribe', async () => {
  signIn()
  answerTurns()
  publish({ rateLimit: { kind: 'hourly', maxRequests: 10, remaining: 0 } })
  render(view())
  const composer = await screen.findByRole('textbox', { name: 'Message' })
  fireEvent.blur(composer)
  fireEvent.focus(composer)
  await send('Hourly question')
  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  expect(
    screen.queryByRole('dialog', { name: 'Upgrade to Premium' }),
  ).not.toBeInTheDocument()
})

it.each(['projects', 'premium'])(
  'opens the offer of Premium that a link with upgrade=%s asks for',
  async (upgrade) => {
    signIn()
    chatPage.router.pathname = '/chat'
    chatPage.router.query = { upgrade }
    render(view())
    expect(
      await screen.findByRole('dialog', { name: 'Upgrade to Premium' }),
    ).toBeVisible()
    expect(chatPage.router.replace).toHaveBeenCalledWith('/chat', undefined, {
      shallow: true,
    })
  },
)

it('clears a link that asks for Premium without offering it to a subscriber', async () => {
  signIn()
  chatPage.premium = true
  chatPage.router.pathname = '/chat'
  chatPage.router.query = { upgrade: 'premium' }
  render(view())
  await waitFor(() =>
    expect(chatPage.router.replace).toHaveBeenCalledWith('/chat', undefined, {
      shallow: true,
    }),
  )
  await screen.findByRole('textbox', { name: 'Message' })
  expect(
    screen.queryByRole('dialog', { name: 'Upgrade to Premium' }),
  ).not.toBeInTheDocument()
})

it('leaves a link with an upgrade value it does not know alone', async () => {
  signIn()
  chatPage.router.pathname = '/chat'
  chatPage.router.query = { upgrade: 'other' }
  render(view())
  await screen.findByRole('textbox', { name: 'Message' })
  expect(
    screen.queryByRole('dialog', { name: 'Upgrade to Premium' }),
  ).not.toBeInTheDocument()
  expect(chatPage.router.replace).not.toHaveBeenCalledWith('/chat', undefined, {
    shallow: true,
  })
})

it('asks a free account out of daily requests to subscribe instead of regenerating a reply', async () => {
  signIn()
  answerTurns()
  await localThreadStore('device').add(
    storedThread('saved-chat', {
      messages: [
        {
          id: 'question',
          role: 'user',
          content: 'A saved question',
          createdAt: '2026-10-22T12:00:00Z',
        },
        {
          id: 'reply',
          role: 'assistant',
          content: 'A saved reply',
          createdAt: '2026-10-22T12:00:01Z',
        },
      ],
    }),
  )
  publish({ rateLimit: { kind: 'free_daily', maxRequests: 10, remaining: 0 } })
  render(view('saved-chat'))
  await screen.findByText('A saved reply')

  fireEvent.click(
    screen.getAllByRole('button', { name: 'Regenerate response' })[0],
  )

  expect(
    await screen.findByRole('dialog', { name: 'Upgrade to Premium' }),
  ).toBeVisible()
  expect(client.events).not.toHaveBeenCalled()
})

it('explains a send the locked key refused on the welcome screen and offers to unlock it', async () => {
  signIn({ cloud: true, locked: true })
  answerCloudRequests()
  render(view())

  await send('A question for later')

  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('Your encryption key is locked')
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(
    'A question for later',
  )
  expect(client.events).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Unlock' }))
  expect(await screen.findByRole('dialog')).toBeVisible()
})

it('shows the attachments and quote of each queued message', async () => {
  signIn({ cloud: true })
  const saved = {
    ...storedThread('busy-chat', {
      messages: [
        {
          id: 'question',
          role: 'user',
          content: 'A first question',
          createdAt: '2026-10-22T12:00:00Z',
        },
      ],
      activeRun: {
        runId: 'run-1',
        expiresAt: '2026-10-22T13:00:00Z',
        instance: 'instance-1',
      },
    }),
    activityAt: '2026-10-22T12:00:00Z',
    contextUsage: null,
    messageCount: 1,
    hasOlder: false,
  }
  const { messages: _messages, hasOlder: _hasOlder, ...summary } = saved
  client.post.mockImplementation(async (path: string) => {
    if (path === '/v1/threads/get') return structuredClone(saved)
    if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
    if (path === '/v1/projects/list') return { projects: [], nextCursor: null }
    throw new Error(`Unexpected ${path}`)
  })
  const held = gate()
  client.events.mockImplementation(async function* (): AsyncGenerator<Frame> {
    yield {
      id: 0,
      event: {
        type: 'RUN_STARTED',
        threadId: saved.id,
        runId: 'run-1',
        instance: 'instance-1',
      },
    }
    yield {
      id: 1,
      event: {
        type: 'STATE_SNAPSHOT',
        snapshot: {
          thread: {
            ...summary,
            createdAt: summary.createdAt ?? null,
            updatedAt: summary.updatedAt ?? null,
            projectId: summary.projectId ?? null,
            activeRun: summary.activeRun ?? null,
          },
          queue: [
            {
              queueId: 'queued-files',
              kind: 'send',
              content: '',
              quote: null,
              attachments: [
                {
                  id: 'att-door',
                  kind: 'image',
                  fileName: 'door.png',
                  mimeType: 'image/png',
                  size: 4,
                  thumbnail: 'dGh1bWI=',
                },
                {
                  id: 'att-notes',
                  kind: 'document',
                  fileName: 'notes.txt',
                  mimeType: 'text/plain',
                  size: 4,
                },
                // One the chat already holds, which the turn named by its id
                // alone, has nothing to show.
                { id: 'att-earlier' },
              ],
              createdAt: '2026-10-22T12:00:10Z',
            },
            {
              queueId: 'queued-quote',
              kind: 'send',
              content: null,
              quote: 'Earlier text',
              attachments: [],
              createdAt: '2026-10-22T12:00:20Z',
            },
            {
              queueId: 'queued-text',
              kind: 'send',
              content: 'And then?',
              quote: null,
              attachments: [],
              createdAt: '2026-10-22T12:00:30Z',
            },
          ],
          rateLimit: { kind: null },
        },
      },
    }
    await held.promise
  })
  render(
    <ProjectProvider>
      <ChatInterface initialChatId={saved.id} suppressIntroModals />
    </ProjectProvider>,
  )

  expect(await screen.findByText('And then?')).toBeInTheDocument()
  expect(screen.getByRole('img', { name: 'door.png' })).toHaveAttribute(
    'src',
    'data:image/png;base64,dGh1bWI=',
  )
  expect(screen.getByText('2 attachments')).toBeInTheDocument()
  expect(screen.getByText('Quoted reply')).toBeInTheDocument()
  expect(
    screen.getAllByRole('button', { name: 'Remove queued message' }),
  ).toHaveLength(3)
  held.resolve()
})

const otherModel = {
  ...testSession.models[1],
  id: 'other-model',
  label: 'Other model',
  shortLabel: 'Other',
  compactLabel: 'Other',
}
const sessionWithOtherModel = {
  ...testSession,
  models: [...testSession.models, otherModel],
}
const savedChat = (model: string) =>
  storedThread('saved-chat', {
    model,
    messages: [
      {
        id: 'question',
        role: 'user',
        content: 'A saved question',
        createdAt: '2026-10-22T12:00:00Z',
      },
    ],
  })

it('starts a new chat on the model the user picked last, not the open chat’s', async () => {
  signIn({
    session: sessionWithOtherModel,
    profile: { selectedModel: otherModel.id },
  })
  await localThreadStore('device').add(savedChat('test-model'))
  render(view('saved-chat'))
  await screen.findByText('A saved question')
  expect(
    screen.getAllByRole('button', { name: 'Current model Test model' })[0],
  ).toBeInTheDocument()

  fireEvent.click(screen.getAllByRole('link', { name: 'New chat' })[0])

  await waitFor(() =>
    expect(screen.queryByText('A saved question')).not.toBeInTheDocument(),
  )
  expect(
    screen.getAllByRole('button', { name: 'Current model Other model' })[0],
  ).toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Current model Test model' }),
  ).not.toBeInTheDocument()
})

// A synced account's session arrives before its profile, so a new chat
// shows the session's default pick until the profile loads.
function loadSyncedProfileLater(profile: Record<string, unknown>) {
  const api = signIn({
    cloud: true,
    session: {
      ...sessionWithOtherModel,
      profileDefaults: { selectedModel: 'auto' },
    },
  })
  publish({ profile: {}, profileReady: false, keyReady: false })
  const loaded = gate()
  client.post.mockImplementation(async (path: string) => {
    if (path === '/v1/profile/get') {
      await loaded.promise
      return profile
    }
    if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
    if (path === '/v1/projects/list') return { projects: [], nextCursor: null }
    throw new Error(`Unexpected ${path}`)
  })
  const refreshing = api.refreshProfile()
  return () =>
    act(async () => {
      loaded.resolve()
      await refreshing
    })
}

it('starts a new chat on the model picked last once the synced profile loads', async () => {
  const finishLoading = loadSyncedProfileLater({ selectedModel: otherModel.id })
  answerTurns()
  render(view())
  expect(
    await screen.findByRole('button', { name: 'Current model Auto · High' }),
  ).toBeInTheDocument()

  await finishLoading()

  expect(
    screen.getByRole('button', { name: 'Current model Other model' }),
  ).toBeInTheDocument()
  await send('Which model is this?')
  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  expect(sentTurns()[0].options?.model).toBe(otherModel.id)
})

it('sends a guest prompt from the address without requiring sign-in', async () => {
  chatPage.auth = SIGNED_OUT
  signIn({ userId: null })
  answerTurns()
  window.history.replaceState(null, '', '/?q=What+is+two+plus+two%3F')
  onTestFinished(() => window.history.replaceState(null, '', '/'))
  prepareInitialUrl()
  expect(window.location.search).toBe('')

  render(view())

  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  expect(sentTurns()[0].content).toBe('What is two plus two?')
})

it('sends a message from the address on the model picked last', async () => {
  window.history.replaceState(null, '', '/?q=Which+model+is+this%3F')
  onTestFinished(() => window.history.replaceState(null, '', '/'))
  const finishLoading = loadSyncedProfileLater({ selectedModel: otherModel.id })
  answerTurns()
  render(view())
  await screen.findByRole('button', { name: 'Current model Auto · High' })
  expect(client.events).not.toHaveBeenCalled()

  await finishLoading()

  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  expect(sentTurns()[0]).toMatchObject({
    content: 'Which model is this?',
    options: { model: otherModel.id },
  })
})

it('continues a chat whose model was retired on the model the user picked', async () => {
  signIn({
    session: sessionWithOtherModel,
    profile: { selectedModel: otherModel.id },
  })
  answerTurns()
  await localThreadStore('device').add(savedChat('retired-model'))
  render(view('saved-chat'))
  await screen.findByText('A saved question')
  expect(
    screen.getAllByRole('button', { name: 'Current model Other model' })[0],
  ).toBeInTheDocument()

  await send('And now?')

  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  expect(sentTurns()[0].options?.model).toBe(otherModel.id)
})

// A chat the harness stores, whose settings fail to save.
function openChatWhoseSettingsFail(fields: Partial<StoredThread> = {}) {
  signIn({
    cloud: true,
    session: {
      ...sessionWithOtherModel,
      presets: [
        {
          id: 'research',
          name: 'Research',
          description: 'Careful researcher who cites its sources',
          systemPrompt: 'You research questions carefully.',
          icon: 'search',
          builtIn: true,
        },
      ],
    },
  })
  const saved = { ...savedChat('test-model'), ...fields }
  client.post.mockImplementation(async (path: string) => {
    if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
    if (path === '/v1/projects/list') return { projects: [], nextCursor: null }
    if (path === '/v1/threads/get')
      return { ...saved, hasOlder: false, messageCount: 1 }
    if (path === '/v1/threads/update' || path === '/v1/profile/update')
      throw new TypeError('Network unavailable')
    throw new Error(`Unexpected ${path}`)
  })
  render(
    <>
      <ProjectProvider>
        <ChatInterface initialChatId={saved.id} suppressIntroModals />
      </ProjectProvider>
      <Toaster />
    </>,
  )
}

const logged = () =>
  errorHandling.logError.mock.calls.map(([message]) => message)

const settingSaves = () =>
  client.post.mock.calls.filter(
    ([path]) => path === '/v1/threads/update' || path === '/v1/profile/update',
  )

it('tells a model pick that failed to save as a settings failure, not a reply failure', async () => {
  openChatWhoseSettingsFail()
  await screen.findByText('A saved question')

  fireEvent.click(
    screen.getAllByRole('button', { name: 'Current model Test model' })[0],
  )
  fireEvent.click(
    within(
      screen.getAllByRole('menu', { name: 'Select a model' })[0],
    ).getByRole('menuitemradio', { name: /Other model/ }),
  )

  expect(await screen.findByText('Failed to save settings')).toBeInTheDocument()
  await waitFor(() =>
    expect(logged()).toContain('Failed to save the chat model'),
  )
  expect(settingSaves()).toHaveLength(2)
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

it('keeps a web search setting that failed to save out of the reply error banner', async () => {
  openChatWhoseSettingsFail()
  await screen.findByText('A saved question')

  fireEvent.click(
    within(openInputOptions()).getByRole('menuitemcheckbox', {
      name: 'Web search',
    }),
  )

  await waitFor(() =>
    expect(logged()).toContain('Failed to save the chat web search setting'),
  )
  expect(settingSaves()).toHaveLength(1)
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

it('keeps a prompt change that failed to save out of the reply error banner', async () => {
  openChatWhoseSettingsFail({ presetId: 'research' })
  await screen.findByText('A saved question')

  fireEvent.click(
    screen.getByRole('button', { name: 'Stop using this prompt' }),
  )

  await waitFor(() =>
    expect(logged()).toContain('Failed to save the chat prompt'),
  )
  expect(settingSaves()).toHaveLength(1)
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

it('keeps the draft, its attachment and quote when starting a new chat or opening another', async () => {
  signIn()
  answerTurns()
  sessionStorage.setItem(UI_SIDEBAR_OPEN, 'true')
  const store = localThreadStore('device')
  await store.add(
    storedThread('first-chat', {
      title: 'First chat',
      messages: [
        {
          id: 'first-question',
          role: 'user',
          content: 'Which door should I paint?',
          createdAt: '2026-10-22T12:00:00Z',
        },
      ],
    }),
  )
  await store.add(
    storedThread('second-chat', {
      title: 'Second chat',
      messages: [
        {
          id: 'second-question',
          role: 'user',
          content: 'A different conversation',
          createdAt: '2026-10-22T12:00:00Z',
        },
      ],
    }),
  )
  const notes = {
    id: 'att-notes',
    kind: 'document',
    fileName: 'notes.txt',
    mimeType: 'text/plain',
    size: 4,
  }
  client.upload.mockResolvedValue({ attachment: notes })
  const frames: FrameRequestCallback[] = []
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(callback)
    return frames.length
  })
  const { rerender } = render(view('first-chat'))
  const question = await screen.findByText('Which door should I paint?')

  fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), {
    target: { value: 'My unfinished draft' },
  })
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files: [new File(['note'], notes.fileName)] },
  })
  await screen.findByText('Document')
  const range = document.createRange()
  range.setStart(question.firstChild!, 6)
  range.setEnd(question.firstChild!, 10)
  vi.spyOn(range, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(100, 100, 120, 20),
  )
  window.getSelection()!.removeAllRanges()
  window.getSelection()!.addRange(range)
  fireEvent(document, new Event('selectionchange'))
  act(() => frames.splice(0).forEach((callback) => callback(0)))
  fireEvent.click(screen.getByRole('button', { name: 'Quote' }))
  window.getSelection()!.removeAllRanges()

  const expectDraft = () => {
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(
      'My unfinished draft',
    )
    expect(
      screen.getByRole('button', { name: 'Remove notes.txt' }),
    ).toBeInTheDocument()
    expect(screen.getByText('door')).toBeInTheDocument()
  }
  expectDraft()

  fireEvent.click(screen.getByRole('link', { name: 'Second chat' }))
  await waitFor(() =>
    expect(chatPage.router.replace).toHaveBeenCalledWith(
      '/chat/local/second-chat',
      undefined,
      { shallow: true },
    ),
  )
  rerender(view('second-chat'))
  await screen.findByText('A different conversation')
  expectDraft()

  fireEvent.click(screen.getAllByRole('link', { name: 'New chat' })[0])
  await waitFor(() =>
    expect(chatPage.router.replace).toHaveBeenLastCalledWith('/', undefined, {
      shallow: true,
    }),
  )
  rerender(view())
  await waitFor(() =>
    expect(
      screen.queryByText('A different conversation'),
    ).not.toBeInTheDocument(),
  )
  expectDraft()

  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  expect(sentTurns()[0].threadId).not.toBe('second-chat')
  expect(sentTurns()[0]).toMatchObject({
    content: 'My unfinished draft',
    quote: 'door',
  })
  expect(sentTurns()[0].attachments).toEqual([notes])
})

it('uploads a file of an unlisted type and marks one the harness cannot read', async () => {
  signIn()
  answerTurns()
  const dockerfile = {
    id: 'att-dockerfile',
    kind: 'document',
    fileName: 'Dockerfile',
    mimeType: 'text/plain; charset=utf-8',
    size: 13,
    textContent: 'FROM scratch\n',
  }
  client.upload.mockImplementation(async (_path: string, file: File) => {
    if (file.name === dockerfile.fileName) return { attachment: dockerfile }
    throw new HarnessError(
      {
        code: 'ATTACHMENT_UNSUPPORTED',
        message: 'Unsupported file type',
        action: 'revise',
      },
      415,
    )
  })
  render(
    <>
      {view()}
      <Toaster />
    </>,
  )
  await screen.findByRole('textbox', { name: 'Message' })
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: {
      files: [
        new File(['FROM scratch\n'], dockerfile.fileName),
        new File([new Uint8Array([0, 1, 2])], 'program.bin'),
      ],
    },
  })

  expect(await screen.findByText('Unsupported format')).toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: 'Remove program.bin' }),
  ).toBeInTheDocument()
  await waitFor(() => expect(client.upload).toHaveBeenCalledTimes(2))
  expect(
    client.upload.mock.calls.map(([path, file]) => [path, (file as File).name]),
  ).toEqual([
    ['/v1/attachments/upload', 'Dockerfile'],
    ['/v1/attachments/upload', 'program.bin'],
  ])
  expect(screen.queryByText('Processing failed')).not.toBeInTheDocument()

  await send('Explain this')
  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  expect(sentTurns()[0].attachments).toEqual([dockerfile])
  expect(screen.queryByText('Unsupported format')).not.toBeInTheDocument()
})

const MB = 1024 * 1024
it.each([
  ['report.pdf', 50 * MB, 'File size exceeds the limit of 50MB.'],
  ['notes.md', 50 * MB, 'Text file exceeds the limit of 50MB.'],
])(
  'explains %s over its size limit inline before uploading it',
  async (name, limit, explanation) => {
    signIn({
      session: {
        ...testSession,
        composer: {
          ...testSession.composer,
          // The harness's limits for text and for documents.
          attachments: [
            { accept: ['.txt', '.md'], maxBytes: 50 * MB, bunker: true },
            { accept: ['.pdf'], maxBytes: 50 * MB, bunker: true },
          ],
        },
      },
    })
    render(view())
    await screen.findByRole('textbox', { name: 'Message' })
    const file = new File(['too large'], name)
    Object.defineProperty(file, 'size', { value: limit + 1 })

    fireEvent.change(document.querySelector('input[type="file"]')!, {
      target: { files: [file] },
    })

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText('Processing failed')).toBeInTheDocument()
    expect(within(alert).getByText(explanation)).toBeInTheDocument()
    expect(client.upload).not.toHaveBeenCalled()
  },
)

const TEST_BUNKER_CONFIG = {
  runTimeoutSeconds: 1800,
  commandTimeoutSeconds: 300,
  maxFileBytes: 50 * MB,
  maxExportBytes: 50 * MB,
  dedicatedUrl: 'https://tinfoil.sh/bunkers',
}

it.each<
  [
    string,
    string,
    { premium?: boolean; bunker?: boolean; cloud?: boolean },
    boolean,
    string,
  ]
>([
  [
    'a data file in a chat with a Bunker',
    'sales.csv',
    {},
    true,
    'Text file exceeds the limit of 50MB. For larger files, use a Bunker of your own.',
  ],
  [
    'a spreadsheet in a chat with a Bunker',
    'sales.xlsx',
    {},
    true,
    'File size exceeds the limit of 50MB. For larger files, use a Bunker of your own.',
  ],
  ['an image', 'photo.png', {}, false, 'File size exceeds the limit of 50MB.'],
  [
    'an unknown binary extension',
    'archive.zip',
    {},
    false,
    'Text file exceeds the limit of 50MB.',
  ],
  [
    'a data file on the free plan',
    'sales.csv',
    { premium: false },
    false,
    'Text file exceeds the limit of 50MB.',
  ],
  [
    'a data file without a Bunker',
    'sales.csv',
    { bunker: false },
    false,
    'Text file exceeds the limit of 50MB.',
  ],
  [
    'a data file in a local chat',
    'sales.csv',
    { cloud: false },
    false,
    'Text file exceeds the limit of 50MB.',
  ],
])(
  'shows an inline error and points to a dedicated Bunker only for harness-marked Bunker files: %s',
  async (
    _,
    name,
    { premium = true, bunker = true, cloud = true },
    points,
    expectedText,
  ) => {
    chatPage.premium = premium
    signIn({
      cloud,
      session: {
        ...testSession,
        features: {
          ...testSession.features,
          bunker,
          bunkerManagedKeys: bunker,
        },
        ...(bunker ? { bunker: TEST_BUNKER_CONFIG } : {}),
        composer: {
          ...testSession.composer,
          attachments: [
            { accept: ['.txt', '.csv'], maxBytes: 50 * MB, bunker: true },
            { accept: ['.pdf', '.xlsx'], maxBytes: 50 * MB, bunker: true },
            { accept: ['.png'], maxBytes: 50 * MB },
          ],
        },
      },
    })
    answerCloudRequests()
    render(view())
    await screen.findByRole('textbox', { name: 'Message' })
    const file = new File(['too large'], name)
    Object.defineProperty(file, 'size', { value: 50 * MB + 1 })

    fireEvent.change(document.querySelector('input[type="file"]')!, {
      target: { files: [file] },
    })

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(expectedText)
    const link = within(alert).queryByRole('link', {
      name: 'a Bunker of your own',
    })
    if (points) {
      expect(link).toHaveAttribute('href', TEST_BUNKER_CONFIG.dedicatedUrl)
    } else expect(link).not.toBeInTheDocument()
    expect(client.upload).not.toHaveBeenCalled()
  },
)

// The questions the new chat screen suggests, in order.
async function suggestedQuestions() {
  const list = await screen.findByRole('list', { name: 'Suggested questions' })
  return within(list)
    .getAllByRole('button')
    .map((question) => question.textContent)
}

it('suggests three different questions for each new guest chat, the same while it stays open', async () => {
  chatPage.auth = SIGNED_OUT
  signIn({ userId: null })
  answerTurns()
  // Every draw lands at the end of what is left to pick from, which gives
  // three different questions only if none is picked twice.
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.99)
  const { rerender } = render(view())
  const firstChatQuestions = await suggestedQuestions()
  expect(firstChatQuestions).toHaveLength(3)
  expect(new Set(firstChatQuestions).size).toBe(3)

  // A new pick from here on differs from the first chat's.
  random.mockReturnValue(0)
  const composer = screen.getByRole('textbox', { name: 'Message' })
  fireEvent.change(composer, { target: { value: 'My own question' } })
  expect(
    screen.queryByRole('list', { name: 'Suggested questions' }),
  ).not.toBeInTheDocument()
  fireEvent.change(composer, { target: { value: '' } })
  rerender(view())
  expect(await suggestedQuestions()).toEqual(firstChatQuestions)

  await send('My own question')
  expect(
    await screen.findByRole('article', { name: 'Al said' }),
  ).toHaveTextContent('The answer is here.')
  fireEvent.click(screen.getAllByRole('link', { name: 'New chat' })[0])
  const nextChatQuestions = await suggestedQuestions()
  expect(nextChatQuestions).toHaveLength(3)
  expect(new Set(nextChatQuestions).size).toBe(3)
  expect(new Set(nextChatQuestions)).not.toEqual(new Set(firstChatQuestions))
})

it('sends a suggested question as the composer sends the same words typed', async () => {
  chatPage.auth = SIGNED_OUT
  signIn({ userId: null })
  answerTurns()
  vi.spyOn(Math, 'random').mockReturnValue(0)
  render(view())
  const question = "What's the weather near me today?"
  await send(question)
  expect(
    await screen.findByRole('article', { name: 'Al said' }),
  ).toHaveTextContent('The answer is here.')
  fireEvent.click(screen.getAllByRole('link', { name: 'New chat' })[0])

  const list = await screen.findByRole('list', { name: 'Suggested questions' })
  fireEvent.click(within(list).getByRole('button', { name: question }))

  await waitFor(() => expect(sentTurns()).toHaveLength(2))
  const [typed, suggested] = sentTurns()
  expect(suggested.threadId).not.toBe(typed.threadId)
  const {
    threadId: _typedThread,
    clientRequestId: _typedRequest,
    ...typedTurn
  } = typed
  const {
    threadId: _suggestedThread,
    clientRequestId: _suggestedRequest,
    ...suggestedTurn
  } = suggested
  expect(suggestedTurn).toEqual(typedTurn)
  expect(
    await screen.findByRole('article', { name: 'You said' }),
  ).toHaveTextContent(question)
})

it('keeps both legal links visible without starter questions on mobile', async () => {
  vi.stubGlobal('innerWidth', CONSTANTS.MOBILE_BREAKPOINT - 1)
  chatPage.auth = { ...SIGNED_OUT, isLoaded: false }
  signIn({ userId: null })
  const { rerender } = render(view())
  const mobile = within(
    document.querySelector<HTMLElement>('[data-chat-input-area]')!,
  )
  const questions = { name: 'Suggested questions' }
  expect(mobile.getByRole('textbox', { name: 'Message' })).toBeEnabled()
  expect(screen.queryAllByRole('list', questions)).toHaveLength(0)

  chatPage.auth = SIGNED_OUT
  rerender(view())
  expect(
    await screen.findByRole('link', { name: 'Terms of Service' }),
  ).toHaveAttribute('href', TERMS_URL)
  expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute(
    'href',
    PRIVACY_POLICY_URL,
  )
  expect(screen.queryByRole('list', questions)).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Prompt library' }),
  ).not.toBeInTheDocument()

  chatPage.auth = SIGNED_IN
  act(() => {
    signIn()
  })
  rerender(view())
  expect(mobile.getByRole('textbox', { name: 'Message' })).toBeEnabled()
  expect(screen.queryAllByRole('list', questions)).toHaveLength(0)
})

it('restores the same guest questions when the welcome screen widens again', async () => {
  chatPage.auth = SIGNED_OUT
  signIn({ userId: null })
  render(view())
  const desktop = await suggestedQuestions()
  const resize = (width: number) =>
    act(() => {
      vi.stubGlobal('innerWidth', width)
      window.dispatchEvent(new Event('resize'))
    })
  resize(CONSTANTS.MOBILE_BREAKPOINT - 1)
  expect(
    screen.queryByRole('list', { name: 'Suggested questions' }),
  ).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Privacy Policy' })).toBeVisible()
  resize(CONSTANTS.MOBILE_BREAKPOINT)
  expect(await suggestedQuestions()).toEqual(desktop)
})

it('offers the prompt library through input options on a signed-in empty chat', async () => {
  signIn()
  render(view())
  await screen.findByRole('textbox', { name: 'Message' })
  expect(
    screen.queryByRole('list', { name: 'Suggested questions' }),
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Prompt library' }),
  ).not.toBeInTheDocument()

  fireEvent.click(
    within(openInputOptions()).getByRole('menuitem', {
      name: 'Prompt library',
    }),
  )

  expect(
    await screen.findByRole('dialog', { name: 'Prompt library' }),
  ).toBeVisible()
})

const codeReader = {
  id: 'builtin:reader',
  name: 'Code Reader',
  description: '',
  icon: 'code',
  builtIn: true,
  systemPrompt: 'Explain the code.',
}

it('chooses and switches library prompts from the keyboard without sending the draft', async () => {
  const saved = {
    id: 'user:review',
    name: 'My Code Review',
    description: '',
    systemPrompt: 'Review the changes.',
    webSearchEnabled: false,
  }
  const profile = { customPromptPresets: [saved] }
  localStorage.setItem(USER_PREFS_LOCAL_PROFILE, JSON.stringify(profile))
  signIn({
    profile,
    session: {
      ...testSession,
      presets: [
        codeReader,
        { ...codeReader, id: 'builtin:tutor', name: 'Tutor' },
      ],
    },
  })
  answerTurns()
  render(view())
  const composer = await screen.findByRole<HTMLTextAreaElement>('textbox', {
    name: 'Message',
  })

  fireEvent.change(composer, { target: { value: '@' } })
  expect(
    screen.getAllByRole('option').map((option) => option.textContent),
  ).toEqual(['Code Reader', 'Tutor', 'My Code Review'])
  const before = 'Please '
  const mention = '@CODE re'
  const after = 'check this.'
  const end = before.length + mention.length
  fireEvent.change(composer, {
    target: {
      value: before + mention + after,
      selectionStart: end,
      selectionEnd: end,
    },
  })
  expect(
    screen.queryByRole('option', { name: 'Tutor' }),
  ).not.toBeInTheDocument()
  const selected = () => screen.getByRole('option', { selected: true })
  expect(selected()).toHaveTextContent('Code Reader')
  fireEvent.keyDown(composer, { key: 'ArrowDown' })
  expect(selected()).toHaveTextContent(saved.name)
  fireEvent.keyDown(composer, { key: 'ArrowUp' })
  expect(selected()).toHaveTextContent(codeReader.name)
  fireEvent.keyDown(composer, { key: 'ArrowUp' })
  expect(composer).toHaveAttribute(
    'aria-activedescendant',
    screen.getByRole('option', { name: saved.name }).id,
  )
  fireEvent.keyDown(composer, { key: 'Enter', isComposing: true })
  expect(composer).toHaveValue(before + mention + after)
  fireEvent.keyDown(composer, { key: 'Enter' })

  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  expect(
    screen.getByRole('button', {
      name: `Change prompt (currently ${saved.name})`,
    }),
  ).toBeInTheDocument()
  expect(composer).toHaveValue(before + after)
  expect(composer.selectionStart).toBe(before.length)
  expect(composer).toHaveFocus()
  expect(sentTurns()).toEqual([])
  fireEvent.keyDown(composer, { key: 'Enter' })
  expect(
    await screen.findByRole('article', { name: 'You said' }),
  ).toHaveTextContent(before + after)
  await screen.findByRole('article', { name: 'Al said' })
  expect(sentTurns()[0].options?.webSearch).toBe(false)

  const reply = await screen.findByRole('textbox', { name: 'Message' })
  client.post.mockImplementation(async (path, input) => {
    if (path === '/v1/session') return { ...testSession, presets: [codeReader] }
    if (path === '/v1/threads/update')
      return { thread: { ...input.thread, presetId: input.presetId } }
    throw new Error(`Unexpected ${path}`)
  })
  fireEvent.change(reply, { target: { value: '@read' } })
  fireEvent.keyDown(reply, { key: 'Enter' })
  expect(
    await screen.findByRole('button', {
      name: `Change prompt (currently ${codeReader.name})`,
    }),
  ).toBeInTheDocument()
  expect(reply).toHaveValue('')
  await waitFor(() =>
    expect(client.post).toHaveBeenCalledWith(
      '/v1/threads/update',
      expect.objectContaining({
        id: sentTurns()[0].threadId,
        presetId: codeReader.id,
      }),
      expect.anything(),
    ),
  )
  expect(sentTurns()).toHaveLength(1)
})

it('keeps a dismissed or unmatched @ mention and email addresses as ordinary text', async () => {
  signIn({ session: { ...testSession, presets: [codeReader] } })
  answerTurns()
  render(view())
  const composer = await screen.findByRole('textbox', { name: 'Message' })
  for (const value of ['mail@code', '@unmatched']) {
    fireEvent.change(composer, { target: { value } })
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  }
  fireEvent.change(composer, { target: { value: '@code' } })
  expect(
    screen.getByRole('option', { name: codeReader.name }),
  ).toBeInTheDocument()
  fireEvent.keyDown(composer, { key: 'Escape' })
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  expect(composer).toHaveValue('@code')
  fireEvent.keyDown(composer, { key: 'Enter' })
  expect(
    await screen.findByRole('article', { name: 'You said' }),
  ).toHaveTextContent('@code')
})
