import { ChatInterface } from '@/components/chat/chat-interface'
import { CONSTANTS } from '@/components/chat/constants'
import { ProjectProvider } from '@/components/project/project-provider'
import * as loading from '@/components/ui/logo-loading'
import { UI_SIDEBAR_OPEN } from '@/constants/storage-keys'
import { localThreadStore } from '@/services/harness/local-threads'
import { publish } from '@/services/harness/runtime'
import { HarnessError } from '@/services/harness/sse'
import type {
  Frame,
  Message,
  StoredThread,
  Turn,
} from '@/services/harness/types'
import { indexedDBStorage } from '@/services/storage/indexed-db'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { client, KEY, signIn } from '../../harness-fixture'
import {
  rawRows,
  resetChatStoresAroundEachTest,
  storedThread,
} from '../../services/harness/thread-fixture'
import { refuseFetch } from './chat-interface-fixture'
import { chatPage } from './chat-page-mocks'

vi.mock('@clerk/react', async () => (await import('./chat-page-mocks')).clerk)
vi.mock('next/router', async () => (await import('./chat-page-mocks')).router)
// React places the title the page declares in the document head.
vi.mock('next/head', () => ({
  default: ({ children }: { children?: React.ReactNode }) => children,
}))
vi.mock('next/dynamic', async () => (await import('./chat-page-mocks')).dynamic)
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
vi.mock('@/components/chat/sidebar-account-menu', () => ({
  SidebarAccountMenu: () => null,
}))
vi.mock('@/hooks/use-upgrade-to-pro', () => ({
  useUpgradeToPro: () => ({ startUpgrade: vi.fn() }),
}))
vi.mock(
  '@/utils/error-handling',
  async () => (await import('./chat-page-mocks')).errorHandling,
)

resetChatStoresAroundEachTest()

const SIGNED_IN = { isLoaded: true, isSignedIn: true, userId: 'alice' }

beforeEach(() => {
  vi.stubGlobal('innerWidth', 1440)
  chatPage.auth = { ...SIGNED_IN }
  chatPage.premium = false
  chatPage.router.pathname = '/'
  chatPage.router.query = {}
  chatPage.router.asPath = '/'
  chatPage.router.replace.mockReset().mockResolvedValue(true)
  chatPage.router.push.mockReset().mockResolvedValue(true)
  refuseFetch()
})

// The harness's answers for a chat page with no projects or listed chats,
// and `routes` for the requests a test is about.
function answerChatPage(routes: Record<string, (input: unknown) => unknown>) {
  client.post.mockImplementation(async (path, input) => {
    if (path === '/v1/projects/list') return { projects: [], nextCursor: null }
    if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
    const route = routes[path]
    if (!route) throw new Error(`Unexpected ${path}`)
    return route(input)
  })
}

function view(props: Partial<Parameters<typeof ChatInterface>[0]> = {}) {
  return (
    <ProjectProvider>
      <ChatInterface suppressIntroModals {...props} />
    </ProjectProvider>
  )
}

// A device run that returns the thread its turn made, with the reply and
// the title the harness gave it. It finishes once `finishing` settles.
function scriptDeviceRuns(title = 'Trip ideas', finishing?: Promise<void>) {
  const returned: StoredThread[] = []
  client.events.mockImplementation(async function* (
    _path: string,
    input: Omit<Turn, 'thread'> & { thread?: StoredThread },
  ): AsyncGenerator<Frame> {
    const thread = {
      ...storedThread(input.threadId!, {
        title,
        titleState: 'generated',
        lastRequestId: input.clientRequestId,
        messages: [
          ...(input.thread?.messages ?? []),
          {
            id: input.clientRequestId,
            role: 'user',
            createdAt: '2026-10-22T12:00:00Z',
            content: input.content ?? '',
          },
          {
            id: `reply-${returned.length}`,
            role: 'assistant',
            createdAt: '2026-10-22T12:00:01Z',
            content: 'Noted',
            timeline: [{ id: 'b1', type: 'content', content: 'Noted' }],
          },
        ],
      }),
      recordVersion: 1,
    }
    returned.push(thread)
    yield {
      id: 0,
      event: {
        type: 'RUN_STARTED',
        threadId: input.threadId!,
        runId: 'run',
        instance: 'instance-1',
      },
    }
    yield {
      id: 1,
      event: {
        type: 'MESSAGES_SNAPSHOT',
        messages: thread.messages as Message[],
        hasOlder: false,
      },
    }
    const { messages, ...summary } = thread
    yield {
      id: 2,
      event: {
        type: 'STATE_SNAPSHOT',
        snapshot: {
          thread: {
            ...summary,
            createdAt: summary.createdAt ?? null,
            updatedAt: summary.updatedAt ?? null,
            activityAt: '2026-10-22T12:00:01Z',
            projectId: summary.projectId ?? null,
            activeRun: summary.activeRun ?? null,
            contextUsage: null,
            messageCount: messages.length,
          },
          queue: [],
          rateLimit: { kind: null },
        },
      },
    }
    await finishing
    yield {
      id: 3,
      event: {
        type: 'RUN_FINISHED',
        threadId: input.threadId!,
        runId: 'run',
        metadata: { thread },
      },
    }
  })
  return returned
}

async function send(content: string) {
  const input = await screen.findByRole('textbox', { name: /message/i })
  fireEvent.change(input, { target: { value: content } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
}

// Resolves once the conversation shows the reply, which the page also
// announces once it finished.
const shownReply = (text: string) =>
  waitFor(() =>
    within(screen.getByRole('log', { name: 'Conversation' })).getByText(text),
  )

it('prepares the welcome screen behind the lock and reveals it as the screen fades', async () => {
  chatPage.auth = { isLoaded: true, isSignedIn: false, userId: null }
  signIn({ userId: null })
  vi.spyOn(loading, 'LogoLoading').mockImplementation(
    ({ onFadeStart, onFinished }) => (
      <>
        <button onClick={onFadeStart}>Start fade</button>
        <button onClick={onFinished}>Finish loading</button>
      </>
    ),
  )
  render(view())

  const welcome = within(await screen.findByRole('main', { hidden: true }))
  const greeting = welcome.getByRole('heading', { level: 1, hidden: true })
  const input = welcome.getByLabelText('Message')
  const questions = welcome.getByLabelText('Suggested questions')
  expect(screen.queryByRole('main')).toBeNull()
  expect(input).not.toBeVisible()
  expect(input).not.toHaveFocus()

  fireEvent.click(screen.getByRole('button', { name: 'Start fade' }))
  expect(greeting).toBeVisible()
  expect(input).toBeVisible()
  expect(input).toHaveFocus()
  expect(questions).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Finish loading' }))
  expect(screen.queryByRole('button', { name: 'Finish loading' })).toBeNull()
  fireEvent.change(input, { target: { value: 'Hello' } })
  expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  expect(questions).not.toBeVisible()
})

it('keeps a signed-out visitor’s temporary chat out of guest history', async () => {
  chatPage.auth = { isLoaded: true, isSignedIn: false, userId: null }
  signIn({ userId: null })
  const returned = scriptDeviceRuns()
  render(view())

  fireEvent.click(await screen.findByRole('button', { name: 'Temporary chat' }))
  const exit = screen.getByRole('button', { name: 'Exit temporary chat' })
  expect(exit).toHaveAttribute('aria-pressed', 'true')
  await send('Off the record')
  await shownReply('Noted')

  expect((client.events.mock.calls[0][1] as Turn).local).toBe(true)
  expect(returned).toHaveLength(1)
  expect(sessionStorage.getItem('tinfoil-sync-session-chats')).toBeNull()
  expect(await localThreadStore('guest').list()).toEqual([])
  expect(await rawRows('chats')).toEqual([])
})

it('saves a temporary chat on this device with its title', async () => {
  signIn()
  const returned = scriptDeviceRuns('Trip ideas')
  render(view())
  fireEvent.click(await screen.findByRole('button', { name: 'Temporary chat' }))
  await send('Plan a trip')
  await shownReply('Noted')
  const threadId = (client.events.mock.calls[0][1] as Turn).threadId!
  expect(await rawRows('chats')).toEqual([])
  expect(chatPage.router.replace).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: 'Save chat' }))

  await waitFor(() =>
    expect(chatPage.router.replace).toHaveBeenCalledWith(
      `/chat/local/${threadId}`,
      undefined,
      { shallow: true },
    ),
  )
  expect(await localThreadStore('device').get(threadId)).toEqual(returned[0])
  const header = within(screen.getByRole('banner'))
  expect(header.getByRole('heading', { level: 1 })).toHaveTextContent(
    'Trip ideas',
  )
  expect(header.getByText('Only saved locally')).toBeInTheDocument()
  expect(header.queryByText('Temporary chat')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: /Save chat|Temporary chat/ }),
  ).not.toBeInTheDocument()

  await send('And then?')
  await waitFor(async () =>
    expect(await localThreadStore('device').get(threadId)).toEqual(returned[1]),
  )
  expect(client.events.mock.calls[1][1]).toMatchObject({
    threadId,
    local: true,
    thread: returned[0],
  })
})

it('saves a temporary chat once the reply streaming when Save was clicked is stored', async () => {
  signIn()
  let finish!: () => void
  const finishing = new Promise<void>((resolve) => {
    finish = resolve
  })
  const returned = scriptDeviceRuns('Trip ideas', finishing)
  render(view())
  fireEvent.click(await screen.findByRole('button', { name: 'Temporary chat' }))
  await send('Plan a trip')
  await screen.findByText('Noted')
  expect(
    screen.getByRole('button', { name: 'Stop generation' }),
  ).toBeInTheDocument()
  const threadId = (client.events.mock.calls[0][1] as Turn).threadId!

  fireEvent.click(screen.getByRole('button', { name: 'Save chat' }))

  expect(screen.getByRole('button', { name: 'Saving chat' })).toBeDisabled()
  expect(await rawRows('chats')).toEqual([])
  expect(chatPage.router.replace).not.toHaveBeenCalled()
  finish()
  await waitFor(() =>
    expect(chatPage.router.replace).toHaveBeenCalledWith(
      `/chat/local/${threadId}`,
      undefined,
      { shallow: true },
    ),
  )
  expect(await localThreadStore('device').get(threadId)).toEqual(returned[0])
  expect(
    within(screen.getByRole('banner')).getByText('Only saved locally'),
  ).toBeInTheDocument()
})

it('saves a temporary chat to the cloud with cloud sync', async () => {
  signIn({ cloud: true })
  const returned = scriptDeviceRuns('Trip ideas')
  const imported: unknown[] = []
  answerChatPage({
    '/v1/threads/import': (input) => {
      imported.push(input)
      const { messages, ...summary } = returned[0]
      return { ...summary, messageCount: messages.length }
    },
    '/v1/threads/get': () => ({
      ...returned[0],
      messageCount: returned[0].messages.length,
      hasOlder: false,
    }),
  })
  render(view())
  fireEvent.click(await screen.findByRole('button', { name: 'Temporary chat' }))
  await send('Plan a trip')
  await shownReply('Noted')
  const threadId = (client.events.mock.calls[0][1] as Turn).threadId!

  fireEvent.click(screen.getByRole('button', { name: 'Save chat' }))

  await waitFor(() =>
    expect(chatPage.router.replace).toHaveBeenCalledWith(
      `/chat/${threadId}`,
      undefined,
      { shallow: true },
    ),
  )
  expect(imported).toEqual([{ key: KEY, threadId, thread: returned[0] }])
  expect(await rawRows('chats')).toEqual([])
  const header = within(screen.getByRole('banner'))
  expect(header.getByRole('heading', { level: 1 })).toHaveTextContent(
    'Trip ideas',
  )
  expect(header.queryByText('Temporary chat')).not.toBeInTheDocument()
  expect(header.queryByText('Only saved locally')).not.toBeInTheDocument()
})

it('keeps an attached document when the chat becomes temporary', async () => {
  signIn()
  scriptDeviceRuns()
  const descriptor = {
    id: 'att_notes',
    kind: 'document',
    fileName: 'notes.txt',
    mimeType: 'text/plain',
    size: 5,
    textContent: 'notes',
  }
  client.upload.mockResolvedValueOnce({ attachment: descriptor })
  render(view())
  await screen.findByRole('button', { name: 'Temporary chat' })
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: {
      files: [new File(['notes'], 'notes.txt', { type: 'text/plain' })],
    },
  })
  await waitFor(() => expect(client.upload).toHaveBeenCalledOnce())

  fireEvent.click(screen.getByRole('button', { name: 'Temporary chat' }))
  expect(
    screen.getByRole('button', { name: 'Exit temporary chat' }),
  ).toHaveAttribute('aria-pressed', 'true')
  await send('Summarize these')
  await shownReply('Noted')

  expect(client.events.mock.calls[0][1]).toMatchObject({
    local: true,
    content: 'Summarize these',
    attachments: [descriptor],
  })
  expect(await rawRows('chats')).toEqual([])
})

it('starts a normal chat after a temporary one', async () => {
  signIn()
  const returned = scriptDeviceRuns()
  render(view())
  fireEvent.click(await screen.findByRole('button', { name: 'Temporary chat' }))
  await send('Off the record')
  await shownReply('Noted')

  fireEvent.click(
    within(screen.getByRole('banner')).getByRole('link', { name: 'New chat' }),
  )

  expect(
    await screen.findByRole('button', { name: 'Temporary chat' }),
  ).toHaveAttribute('aria-pressed', 'false')
  await send('Keep this')
  await shownReply('Noted')
  const kept = client.events.mock.calls[1][1] as Turn
  expect(kept.threadId).not.toBe(
    (client.events.mock.calls[0][1] as Turn).threadId,
  )
  await waitFor(async () =>
    expect((await rawRows('chats')).map((row) => row.id)).toEqual([
      kept.threadId,
    ]),
  )
  await waitFor(async () =>
    expect(await localThreadStore('device').get(kept.threadId!)).toEqual(
      returned[1],
    ),
  )
})

const TRIP = storedThread('trip-chat', {
  title: 'Trip ideas',
  titleState: 'generated',
  messages: [
    {
      id: 'question',
      role: 'user',
      createdAt: '2026-10-22T12:00:00Z',
      content: 'Where should we go?',
    },
  ],
})

it('follows the guest chat’s return URL through sign-in and cloud unlock', async () => {
  await localThreadStore('guest').add(TRIP)
  signIn({ cloud: true, locked: true })
  const route = { initialChatId: TRIP.id, isLocalChatUrl: true }
  const locked = render(view(route))
  await screen.findByText('Where should we go?')
  expect(await localThreadStore('device').get(TRIP.id)).toEqual(TRIP)
  expect(await localThreadStore('guest').get(TRIP.id)).toBeNull()
  expect(client.post.mock.calls.map(([path]) => path)).not.toContain(
    '/v1/threads/import',
  )
  locked.unmount()
  sessionStorage.clear()
  const api = signIn({ cloud: true, locked: true })
  const imported: unknown[] = []
  const { messages, ...summary } = TRIP
  const stored = { ...summary, messageCount: messages.length }
  const cloudMessages = [
    ...messages,
    {
      id: 'follow-up',
      role: 'user',
      createdAt: '2026-10-22T12:01:00Z',
      content: 'We have a week in October.',
    },
  ]
  answerChatPage({
    '/v1/threads/import': (input) => {
      imported.push(input)
      return stored
    },
    '/v1/threads/get': () => ({
      ...stored,
      messages: cloudMessages,
      messageCount: cloudMessages.length,
      hasOlder: false,
    }),
  })
  render(view(route))
  await screen.findByText('Where should we go?')
  expect(await localThreadStore('device').get(TRIP.id)).toEqual(TRIP)
  expect(imported).toEqual([])
  vi.spyOn(api, 'key').mockReturnValue(KEY)
  act(() => publish({ keyLocked: false, keyReady: true, profileReady: true }))
  await waitFor(() =>
    expect(chatPage.router.replace).toHaveBeenCalledWith(
      `/chat/${TRIP.id}`,
      undefined,
      { shallow: true },
    ),
  )
  expect(imported).toEqual([{ key: KEY, threadId: TRIP.id, thread: TRIP }])
  expect(await localThreadStore('guest').get(TRIP.id)).toBeNull()
  expect(await localThreadStore('device').get(TRIP.id)).toBeNull()
  await shownReply('We have a week in October.')
  await shownReply('Where should we go?')
})

it('names the tab after a titled chat once it loads', async () => {
  signIn()
  await localThreadStore('device').add(TRIP)
  const { rerender } = render(view())
  await screen.findByRole('button', { name: 'Temporary chat' })
  expect(document.title).toBe('Tinfoil Chat')

  rerender(view({ initialChatId: TRIP.id, isLocalChatUrl: true }))
  expect(document.title).toBe('Tinfoil Chat')
  await screen.findByText('Where should we go?')

  expect(document.title).toBe('Trip ideas · Tinfoil Chat')
})

it('leaves no room for the composer on the desktop welcome screen after a chat', async () => {
  const COMPOSER_HEIGHT_PX = 70
  signIn()
  await localThreadStore('device').add(TRIP)
  const measure = Element.prototype.getBoundingClientRect
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: Element) {
      return this.hasAttribute('data-chat-input-area')
        ? new DOMRect(0, 0, 0, COMPOSER_HEIGHT_PX)
        : measure.call(this)
    },
  )
  const { rerender } = render(
    view({ initialChatId: TRIP.id, isLocalChatUrl: true }),
  )
  await screen.findByText('Where should we go?')
  const conversation = screen.getByRole('main', { name: 'Conversation' })
  expect(conversation.style.paddingBottom).toBe(
    `${COMPOSER_HEIGHT_PX + CONSTANTS.CHAT_INPUT_BOTTOM_GAP_PX}px`,
  )

  rerender(view())
  await waitFor(() =>
    expect(screen.queryByText('Where should we go?')).not.toBeInTheDocument(),
  )

  expect(document.querySelector('[data-chat-input-area]')).toBeNull()
  const welcome = screen.getByRole('main', { name: 'Conversation' })
  expect(welcome.style.paddingBottom).toBe('0px')
  expect(welcome.style.getPropertyValue('--input-area-height')).toBe('0px')
})

const CONVERSATION_CONTENT_HEIGHT_PX = 3000
const KEYBOARD_CLOSED_HEIGHT_PX = 800
const KEYBOARD_OPEN_HEIGHT_PX = 500

// Opens the trip chat in a visual viewport the test resizes, with the
// conversation laid out as the browser would: as tall as the app shell,
// scrolled to its end, and never scrolling past it.
async function openTripChatScrolledToEnd() {
  const viewport = Object.assign(new EventTarget(), {
    height: KEYBOARD_CLOSED_HEIGHT_PX,
    scale: 1,
    offsetTop: 0,
  })
  vi.stubGlobal('visualViewport', viewport)
  signIn()
  await localThreadStore('device').add(TRIP)
  const { unmount } = render(
    view({ initialChatId: TRIP.id, isLocalChatUrl: true }),
  )
  await screen.findByText('Where should we go?')
  const conversation = screen.getByRole('main', { name: 'Conversation' })
  const appHeight = () =>
    Number.parseInt(
      document.documentElement.style.getPropertyValue('--app-height'),
      10,
    )
  const end = () => CONVERSATION_CONTENT_HEIGHT_PX - appHeight()
  let scrolled = end()
  Object.defineProperties(conversation, {
    clientHeight: { configurable: true, get: appHeight },
    scrollHeight: { configurable: true, value: CONVERSATION_CONTENT_HEIGHT_PX },
    scrollTop: {
      configurable: true,
      get: () => Math.min(scrolled, end()),
      set: (top: number) => {
        scrolled = top
      },
    },
  })
  return {
    conversation,
    end,
    unmount,
    resizeViewport(next: {
      height: number
      scale?: number
      offsetTop?: number
    }) {
      Object.assign(viewport, { scale: 1, offsetTop: 0, ...next })
      viewport.dispatchEvent(new Event('resize'))
    },
    // iOS slides the visual viewport down the page instead of resizing it.
    slideViewport(offsetTop: number) {
      viewport.offsetTop = offsetTop
      viewport.dispatchEvent(new Event('scroll'))
    },
  }
}

const appShellTop = () =>
  document.documentElement.style.getPropertyValue('--app-top')

const inputPaddingBottom = () =>
  document.documentElement.style.getPropertyValue('--app-input-padding-bottom')

it('keeps the latest message above the composer as the on-screen keyboard opens and closes', async () => {
  const { conversation, end, resizeViewport } =
    await openTripChatScrolledToEnd()
  const closed = end()

  resizeViewport({ height: KEYBOARD_OPEN_HEIGHT_PX })
  expect(conversation.scrollTop).toBe(
    closed + KEYBOARD_CLOSED_HEIGHT_PX - KEYBOARD_OPEN_HEIGHT_PX,
  )

  resizeViewport({ height: KEYBOARD_CLOSED_HEIGHT_PX })
  expect(conversation.scrollTop).toBe(closed)
})

it('preserves the chat height and scroll position while pinching and panning', async () => {
  const { conversation, end, resizeViewport, slideViewport } =
    await openTripChatScrolledToEnd()
  const unzoomed = end()

  resizeViewport({ height: KEYBOARD_CLOSED_HEIGHT_PX / 2, scale: 2 })
  expect(conversation.clientHeight).toBe(KEYBOARD_CLOSED_HEIGHT_PX)
  slideViewport(KEYBOARD_CLOSED_HEIGHT_PX / 4)
  expect(appShellTop()).toBe('0px')
  expect(conversation.clientHeight).toBe(KEYBOARD_CLOSED_HEIGHT_PX)
  expect(conversation.scrollTop).toBe(unzoomed)

  resizeViewport({ height: KEYBOARD_CLOSED_HEIGHT_PX })
  expect(conversation.scrollTop).toBe(unzoomed)
})

it('moves the app shell with the part of the page iOS shows above its keyboard', async () => {
  const { resizeViewport, slideViewport } = await openTripChatScrolledToEnd()
  const slid = KEYBOARD_CLOSED_HEIGHT_PX - KEYBOARD_OPEN_HEIGHT_PX

  slideViewport(slid)
  expect(appShellTop()).toBe(`${slid}px`)

  // A zoomed page is panned the same way, and the shell stays where it is.
  resizeViewport({
    height: KEYBOARD_CLOSED_HEIGHT_PX / 2,
    scale: 2,
    offsetTop: slid,
  })
  expect(appShellTop()).toBe('0px')

  resizeViewport({ height: KEYBOARD_OPEN_HEIGHT_PX, offsetTop: slid })
  expect(appShellTop()).toBe(`${slid}px`)

  slideViewport(0)
  expect(appShellTop()).toBe('0px')
})

it('leaves no keyboard offset behind for the next app shell when the chat goes away', async () => {
  vi.stubGlobal('innerHeight', KEYBOARD_CLOSED_HEIGHT_PX)
  const { resizeViewport, slideViewport, unmount } =
    await openTripChatScrolledToEnd()
  const slid = KEYBOARD_CLOSED_HEIGHT_PX - KEYBOARD_OPEN_HEIGHT_PX
  resizeViewport({ height: KEYBOARD_OPEN_HEIGHT_PX, offsetTop: slid })
  slideViewport(slid)
  expect(appShellTop()).toBe(`${slid}px`)
  expect(inputPaddingBottom()).toBe('0.5rem')

  unmount()

  expect(appShellTop()).toBe('')
  expect(inputPaddingBottom()).toBe('')
})

it('drops bottom safe-area padding while the iOS keyboard is open and restores it on close or zoom', async () => {
  vi.stubGlobal('innerHeight', KEYBOARD_CLOSED_HEIGHT_PX)
  const { resizeViewport } = await openTripChatScrolledToEnd()

  expect(inputPaddingBottom()).toBe('')
  expect(
    document.querySelector<HTMLElement>('[data-chat-input-area]')?.style
      .paddingBottom,
  ).toBe(
    'var(--app-input-padding-bottom, max(1rem, env(safe-area-inset-bottom, 0px)))',
  )

  resizeViewport({ height: KEYBOARD_OPEN_HEIGHT_PX })
  expect(inputPaddingBottom()).toBe('0.5rem')

  // Pinch-zooming must not trigger keyboard padding.
  resizeViewport({ height: KEYBOARD_CLOSED_HEIGHT_PX / 2, scale: 2 })
  expect(inputPaddingBottom()).toBe('')

  resizeViewport({ height: KEYBOARD_OPEN_HEIGHT_PX })
  expect(inputPaddingBottom()).toBe('0.5rem')

  resizeViewport({ height: KEYBOARD_CLOSED_HEIGHT_PX })
  expect(inputPaddingBottom()).toBe('')
})

it('keeps the base tab title when chat titles are turned off', async () => {
  signIn({ profile: { browserTabChatTitleEnabled: false } })
  await localThreadStore('device').add(TRIP)
  render(view({ initialChatId: TRIP.id, isLocalChatUrl: true }))
  await screen.findByText('Where should we go?')
  expect(
    within(screen.getByRole('banner')).getByRole('heading', { level: 1 }),
  ).toHaveTextContent('Trip ideas')

  expect(document.title).toBe('Tinfoil Chat')
})

it('keeps the base tab title while a new chat is untitled', async () => {
  signIn()
  const returned = scriptDeviceRuns('Trip ideas')
  render(view())
  await send('Plan a trip')
  expect(
    within(screen.getByRole('banner')).getByRole('heading', { level: 1 }),
  ).toHaveTextContent('Untitled')
  expect(document.title).toBe('Tinfoil Chat')

  await shownReply('Noted')
  expect(document.title).toBe('Trip ideas · Tinfoil Chat')
  const threadId = (client.events.mock.calls[0][1] as Turn).threadId!
  await waitFor(async () =>
    expect(await localThreadStore('device').get(threadId)).toEqual(returned[0]),
  )
})

it('titles a temporary chat as one, though the harness named it, and keeps the base tab title', async () => {
  signIn()
  scriptDeviceRuns('Trip ideas')
  render(view())
  fireEvent.click(await screen.findByRole('button', { name: 'Temporary chat' }))
  await send('Plan a trip')
  const header = within(screen.getByRole('banner'))
  expect(header.getByRole('heading', { level: 1 })).toHaveTextContent(
    'Temporary Chat',
  )
  await shownReply('Noted')
  expect(header.getByRole('heading', { level: 1 })).toHaveTextContent(
    'Temporary Chat',
  )

  expect(document.title).toBe('Tinfoil Chat')
})

// The open chat's title in the header, and the button that renames it.
const headerTitle = () =>
  within(screen.getByRole('banner')).getByRole('heading', { level: 1 })
const renameButton = () => within(headerTitle()).queryByRole('button')

it('renames the open chat from its header before the chat service answers', async () => {
  signIn({ cloud: true })
  const stored = {
    ...TRIP,
    messageCount: TRIP.messages.length,
    hasOlder: false,
  }
  const { messages: _messages, hasOlder: _hasOlder, ...summary } = stored
  const updates: unknown[] = []
  let answer!: (renamed: unknown) => void
  answerChatPage({
    '/v1/threads/get': () => stored,
    '/v1/threads/update': (input) => {
      updates.push(input)
      return new Promise((resolve) => {
        answer = resolve
      })
    },
  })
  render(view({ initialChatId: TRIP.id }))
  await screen.findByText('Where should we go?')

  fireEvent.click(renameButton()!)
  const field = within(headerTitle()).getByRole('textbox', {
    name: 'Chat title',
  })
  fireEvent.change(field, { target: { value: 'Summer trip' } })
  fireEvent.keyDown(field, { key: 'Enter' })

  expect(headerTitle()).toHaveTextContent('Summer trip')
  expect(updates).toEqual([{ key: KEY, id: TRIP.id, title: 'Summer trip' }])
  await act(async () =>
    answer({ ...summary, title: 'Summer trip', titleState: 'manual' }),
  )
  expect(headerTitle()).toHaveTextContent('Summer trip')
})

it('offers no rename in the header of a temporary chat until it is saved', async () => {
  signIn()
  scriptDeviceRuns('Trip ideas')
  render(view())
  fireEvent.click(await screen.findByRole('button', { name: 'Temporary chat' }))
  await send('Plan a trip')
  await shownReply('Noted')
  expect(headerTitle()).toHaveTextContent('Temporary Chat')
  expect(renameButton()).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Save chat' }))

  await waitFor(() => expect(renameButton()).toHaveTextContent('Trip ideas'))
})

it('offers no rename in the header of a new chat until the chat service stores it', async () => {
  signIn({ cloud: true })
  answerChatPage({})
  let start!: () => void
  const starting = new Promise<void>((resolve) => {
    start = resolve
  })
  client.events.mockImplementation(async function* (
    _path: string,
    input: Turn,
  ): AsyncGenerator<Frame> {
    await starting
    const threadId = input.threadId!
    const { messages: _messages, ...summary } = storedThread(threadId)
    const startedAt = '2026-10-22T12:00:00Z'
    yield {
      id: 0,
      event: {
        type: 'RUN_STARTED',
        threadId,
        runId: 'run',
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
            createdAt: startedAt,
            updatedAt: startedAt,
            activityAt: startedAt,
            projectId: null,
            activeRun: null,
            contextUsage: null,
            messageCount: 1,
          },
          queue: [],
          rateLimit: { kind: null },
        },
      },
    }
    yield {
      id: 2,
      event: { type: 'RUN_FINISHED', threadId, runId: 'run', metadata: {} },
    }
  })
  render(view())
  await send('Plan a trip')
  await waitFor(() => expect(client.events).toHaveBeenCalledOnce())
  expect(headerTitle()).toHaveTextContent('Untitled')
  expect(renameButton()).not.toBeInTheDocument()

  start()

  await waitFor(() => expect(renameButton()).toHaveTextContent('Untitled'))
})

it.each([
  ['missing', 'Chat not found'],
  ['unreachable', "Couldn't load chat"],
  ['encrypted with another key', 'Unable to decrypt chat'],
])(
  'shows no title or times above a chat that is %s',
  async (failure, heading) => {
    signIn({ cloud: true })
    answerChatPage({
      '/v1/threads/get': () => {
        if (failure === 'unreachable') throw new TypeError('Network down')
        throw new HarnessError(
          failure === 'missing'
            ? {
                code: 'THREAD_NOT_FOUND',
                message: 'No such chat',
                action: 'stop',
              }
            : {
                code: 'KEY_MISMATCH',
                message: 'Another key',
                action: 'unlock',
              },
          failure === 'missing' ? 404 : 409,
        )
      },
    })
    render(view({ initialChatId: 'gone-chat' }))
    await screen.findByRole('heading', { name: heading })

    const header = within(screen.getByRole('banner'))
    expect(
      header.getByRole('button', { name: 'Open verification panel' }),
    ).toBeInTheDocument()
    expect(header.queryByRole('heading', { level: 1 })).not.toBeInTheDocument()
    expect(header.queryByText(/ ago$/)).not.toBeInTheDocument()
  },
)

it.each([
  [
    'this browser',
    { isLocalChatUrl: true },
    'This local chat may have been deleted from your browser.',
  ],
  [
    'the cloud',
    {},
    'This chat may have been deleted or is no longer available.',
  ],
])(
  'explains a chat missing from %s and starts a new one',
  async (_where, route, explanation) => {
    signIn({ cloud: true })
    answerChatPage({
      '/v1/threads/get': () => {
        throw new HarnessError(
          { code: 'THREAD_NOT_FOUND', message: 'No such chat', action: 'stop' },
          404,
        )
      },
    })
    render(view({ initialChatId: 'gone-chat', ...route }))
    await screen.findByRole('heading', { name: 'Chat not found' })
    const status = within(
      screen.getByRole('region', { name: 'Chat history unavailable' }),
    )
    expect(status.getByRole('alert')).toHaveTextContent(explanation)

    fireEvent.click(status.getByRole('button', { name: 'Start new chat' }))

    expect(chatPage.router.replace).toHaveBeenCalledExactlyOnceWith(
      '/',
      undefined,
      { shallow: true },
    )
    expect(chatPage.router.push).not.toHaveBeenCalled()
  },
)

it('reopens a signed-out chat after a restart and shows it missing only after deletion', async () => {
  chatPage.auth = { isLoaded: true, isSignedIn: false, userId: null }
  signIn({ userId: null })
  await localThreadStore('guest').add(TRIP)
  const route = { initialChatId: TRIP.id, isLocalChatUrl: true }
  const { unmount } = render(view(route))
  await screen.findByText('Where should we go?')

  // A restarted browser reopens the tab at its address with an empty
  // session storage.
  unmount()
  sessionStorage.clear()
  signIn({ userId: null })
  const reopened = render(view(route))
  await screen.findByText('Where should we go?')
  reopened.unmount()
  await localThreadStore('guest').delete(TRIP.id)
  render(view(route))

  await screen.findByRole('heading', { name: 'Chat no longer available' })
  const status = within(
    screen.getByRole('region', { name: 'Chat history unavailable' }),
  )
  expect(status.getByRole('alert')).toHaveTextContent(
    'This chat isn’t in this browser’s guest history.',
  )
  expect(status.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
    'href',
    '/signin',
  )

  fireEvent.click(status.getByRole('button', { name: 'Start new chat' }))

  expect(chatPage.router.replace).toHaveBeenCalledExactlyOnceWith(
    '/',
    undefined,
    { shallow: true },
  )
})

it('explains an old chat on this device that could not be opened, and keeps it listed', async () => {
  signIn()
  sessionStorage.setItem(UI_SIDEBAR_OPEN, 'true')
  const id = '8233746419999_8a3b4f1e-6f7d-4d52-9c3a-0e1f2a3b4c5d'
  await indexedDBStorage.saveChat({
    id,
    title: 'Old trip',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    isLocalOnly: true,
    messages: [
      {
        role: 'user',
        content: 'Plan a trip',
        timestamp: new Date('2026-01-01T00:00:01.000Z'),
      },
    ],
  })
  answerChatPage({
    '/v1/threads/upgrade': () => {
      throw new HarnessError(
        {
          code: 'BAD_REQUEST',
          message: 'The chat cannot be read',
          action: 'stop',
        },
        400,
      )
    },
  })
  render(view({ initialChatId: id, isLocalChatUrl: true }))

  await screen.findByRole('heading', { name: "Couldn't open chat" })
  const status = within(
    screen.getByRole('region', { name: 'Chat history unavailable' }),
  )
  expect(status.getByRole('alert')).toHaveTextContent(
    'This chat was saved by an earlier version of Tinfoil Chat and could not be opened.',
  )
  expect(
    await screen.findByRole('link', { name: 'Old trip' }),
  ).toBeInTheDocument()

  fireEvent.click(status.getByRole('button', { name: 'Start new chat' }))

  expect(chatPage.router.replace).toHaveBeenCalledExactlyOnceWith(
    '/',
    undefined,
    { shallow: true },
  )
})

it('says a chat on this device could not be read, not that the network failed, and opens it on retry', async () => {
  signIn()
  await localThreadStore('device').add(TRIP)
  vi.spyOn(indexedDBStorage, 'getChat').mockRejectedValueOnce(
    new DOMException('Internal error', 'UnknownError'),
  )
  render(view({ initialChatId: TRIP.id, isLocalChatUrl: true }))

  await screen.findByRole('heading', { name: "Couldn't load chat" })
  const status = within(
    screen.getByRole('region', { name: 'Chat history unavailable' }),
  )
  expect(status.getByRole('alert')).toHaveTextContent(
    "This chat couldn't be opened from this browser. Please try again.",
  )

  fireEvent.click(status.getByRole('button', { name: 'Try again' }))

  expect(await screen.findByText('Where should we go?')).toBeInTheDocument()
})

it('explains a chat that failed to load once and offers a new chat', async () => {
  signIn({ cloud: true })
  answerChatPage({
    '/v1/threads/get': () => {
      throw new HarnessError(
        {
          code: 'UPSTREAM_REFUSED',
          message: 'sync: 502 bad gateway',
          action: 'retry',
        },
        502,
      )
    },
  })
  render(view({ initialChatId: 'broken-chat' }))
  await screen.findByRole('heading', { name: "Couldn't load chat" })
  const region = screen.getByRole('region', {
    name: 'Chat history unavailable',
  })
  const status = within(region)
  expect(screen.getAllByRole('alert')).toEqual([status.getByRole('alert')])
  expect(status.getByRole('alert')).toHaveTextContent(
    'A network error occurred while loading this chat. Please try again.',
  )
  expect(status.getByRole('button', { name: 'Try again' })).toBeEnabled()

  fireEvent.click(status.getByRole('button', { name: 'Start new chat' }))

  expect(chatPage.router.replace).toHaveBeenCalledExactlyOnceWith(
    '/',
    undefined,
    { shallow: true },
  )
  expect(chatPage.router.push).not.toHaveBeenCalled()
})

it('explains a chat service that could not start without its raw error', async () => {
  signIn()
  publish({
    session: undefined,
    error: 'harness: dial tcp 10.0.0.7:443: connection refused',
  })
  render(view())

  await screen.findByRole('heading', { name: 'Something went wrong' })
  expect(screen.getByRole('alert')).toHaveTextContent(
    "Tinfoil Chat is experiencing some technical difficulties. We're working on resolving it. Please try again later.",
  )
  expect(screen.queryByText(/connection refused/)).not.toBeInTheDocument()
})

// A cloud chat of three turns, shown from its latest one.
const TURNS = [1, 2, 3].flatMap((turn) => [
  {
    id: `u${turn}`,
    role: 'user' as const,
    createdAt: `2026-10-22T12:0${turn}:00Z`,
    content: `Question ${turn}`,
  },
  {
    id: `a${turn}`,
    role: 'assistant' as const,
    createdAt: `2026-10-22T12:0${turn}:30Z`,
    content: `Answer ${turn}`,
    timeline: [
      { id: `b${turn}`, type: 'content' as const, content: `Answer ${turn}` },
    ],
  },
])

function scriptLongChat() {
  signIn({ cloud: true })
  const page = (messages: typeof TURNS, hasOlder: boolean) => ({
    ...storedThread('long-chat', { title: 'Long chat', messages }),
    titleState: 'generated',
    messageCount: TURNS.length,
    hasOlder,
  })
  const pages: unknown[] = []
  answerChatPage({
    '/v1/threads/get': (input) => {
      const { before } = input as { before?: string }
      if (!before) return page(TURNS.slice(4), true)
      pages.push(input)
      return before === 'u3'
        ? page(TURNS.slice(2, 4), true)
        : page(TURNS.slice(0, 2), false)
    },
  })
  render(view({ initialChatId: 'long-chat' }))
  return pages
}

const shownMessages = () =>
  within(screen.getByRole('log', { name: 'Conversation' }))
    .getAllByRole('article')
    .map((article) => article.textContent)

it('shows every earlier message of a long chat from the conversation', async () => {
  const pages = scriptLongChat()
  await screen.findByText('Question 3')
  const log = within(screen.getByRole('log', { name: 'Conversation' }))

  fireEvent.click(log.getByRole('button', { name: 'Show 4 earlier messages' }))

  await waitFor(() =>
    expect(
      log.queryByRole('button', { name: /earlier messages/ }),
    ).not.toBeInTheDocument(),
  )
  expect(pages).toEqual([
    { key: KEY, id: 'long-chat', before: 'u3' },
    { key: KEY, id: 'long-chat', before: 'u2' },
  ])
  expect(shownMessages()).toEqual(
    TURNS.map((message) =>
      expect.stringContaining(
        message.role === 'user' ? message.content : message.timeline[0].content,
      ),
    ),
  )
})

it('prints a long chat with its earlier messages', async () => {
  const printed: string[] = []
  vi.doMock('html2pdf.js', () => ({
    default: () => {
      const chain = {
        set: () => chain,
        from: (element: HTMLElement) => {
          printed.push(element.textContent ?? '')
          return chain
        },
        outputPdf: async () => new Blob(['pdf']),
      }
      return chain
    },
  }))
  onTestFinished(() => {
    vi.doUnmock('html2pdf.js')
  })
  vi.stubGlobal(
    'open',
    vi.fn(() => null),
  )
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:printed')
  const pages = scriptLongChat()
  await screen.findByText('Question 3')

  fireEvent.keyDown(window, { key: 'p', metaKey: true })

  await waitFor(() => expect(printed).toHaveLength(1))
  expect(pages).toHaveLength(2)
  const order = TURNS.map((message) =>
    printed[0].indexOf(
      message.role === 'user' ? message.content : message.timeline[0].content,
    ),
  )
  expect(order.every((at) => at >= 0)).toBe(true)
  expect(order).toEqual([...order].sort((a, b) => a - b))
  expect(window.open).toHaveBeenCalledExactlyOnceWith('blob:printed', '_blank')
})
