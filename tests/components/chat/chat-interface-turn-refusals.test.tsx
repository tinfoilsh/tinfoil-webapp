import { ChatInterface } from '@/components/chat/chat-interface'
import { Toaster } from '@/components/ui/toaster'
import { useToast } from '@/hooks/use-toast'
import { REJOIN_DELAYS_MS } from '@/services/harness/run-controller'
import { getView } from '@/services/harness/runtime'
import { HarnessError } from '@/services/harness/sse'
import type { Frame, Thread, Turn } from '@/services/harness/types'
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  client,
  fakeTimeouts,
  passRejoinWaits,
  signIn,
  testSession,
} from '../../harness-fixture'
import { refuseFetch } from './chat-interface-fixture'
import { chatPage, errorHandling } from './chat-page-mocks'
import { replyText } from './reply-text'

vi.mock('@clerk/react', async () => (await import('./chat-page-mocks')).clerk)
vi.mock('next/router', async () => (await import('./chat-page-mocks')).router)
vi.mock('next/head', async () => (await import('./chat-page-mocks')).head)
vi.mock('next/dynamic', async () => (await import('./chat-page-mocks')).dynamic)
vi.mock(
  '@/components/ui/logo-loading',
  async () => (await import('./chat-page-mocks')).logoLoading,
)
vi.mock(
  '@/hooks/use-projects',
  async () => (await import('./chat-page-mocks')).projects,
)
vi.mock(
  '@/hooks/use-subscription-status',
  async () => (await import('./chat-page-mocks')).subscription,
)
vi.mock(
  '@/hooks/use-passkey-backup',
  async () => (await import('./chat-page-mocks')).passkeyBackup,
)
vi.mock(
  '@/components/project',
  async () => (await import('./chat-page-mocks')).project,
)
vi.mock(
  '@/components/chat/chat-sidebar',
  async () => (await import('./chat-page-mocks')).chatSidebar,
)
vi.mock(
  '@/utils/error-handling',
  async () => (await import('./chat-page-mocks')).errorHandling,
)

const THREAD_ID = 'thread-busy'
const thread: Thread = {
  id: THREAD_ID,
  title: 'A chat',
  titleState: 'generated',
  createdAt: '2026-04-01T09:00:00Z',
  updatedAt: '2026-04-01T09:00:00Z',
  activityAt: '2026-04-01T09:00:01Z',
  model: 'test-model',
  projectId: null,
  presetId: null,
  pinned: false,
  webSearchEnabled: true,
  contextUsage: null,
  messageCount: 2,
  activeRun: {
    runId: 'run-1',
    expiresAt: '2026-04-01T10:00:00Z',
    instance: 'instance-1',
  },
  hasOlder: false,
  messages: [
    {
      id: 'u1',
      role: 'user',
      createdAt: '2026-04-01T09:00:00Z',
      content: 'Hi',
    },
    {
      id: 'a1',
      role: 'assistant',
      createdAt: '2026-04-01T09:00:01Z',
      timeline: [{ id: 'b1', type: 'content', content: 'Hello there' }],
    },
  ],
}

const turn = (call: number) => client.events.mock.calls[call][1] as Turn

beforeEach(() => {
  chatPage.premium = false
  chatPage.metadata = {}
  chatPage.updateUser.mockClear()
  errorHandling.logError.mockClear()
  refuseFetch()
  signIn({ cloud: true })
  client.post.mockImplementation(async (path: string) => {
    if (path === '/v1/threads/get') return structuredClone(thread)
    if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
    throw new Error(`Unexpected ${path}`)
  })
})

describe('a turn the harness refuses', () => {
  it('rechecks the harness entitlement after a subscription upgrade', async () => {
    const api = signIn({
      cloud: true,
      session: {
        ...testSession,
        rateLimit: { kind: 'free_daily', maxRequests: 5, remaining: 0 },
      },
    })
    api.reportRateLimit({ kind: 'free_daily', maxRequests: 5, remaining: 0 })
    // The browser mints the subscriber's chat access, whose quota the control
    // plane reports; the harness reports none for it.
    client.renewCredential.mockImplementation(async () =>
      client.onRateLimit?.({
        kind: 'hourly',
        inputTokens: { max: 10000, used: 0, remaining: 10000 },
      }),
    )
    client.post.mockImplementation(async (path, input) => {
      if (path === '/v1/session') {
        expect(input).toEqual({})
        return testSession
      }
      if (path === '/v1/profile/get') return {}
      if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
      throw new Error(`Unexpected ${path}`)
    })
    const { rerender } = render(<ChatInterface />)
    expect(getView().rateLimit?.kind).toBe('free_daily')
    const refresh = vi.spyOn(api, 'refresh')
    await act(async () => {
      chatPage.premium = true
      rerender(<ChatInterface />)
    })
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    await act(async () => {
      await refresh.mock.results[0].value
    })
    expect(getView().rateLimit?.kind).toBe('hourly')
    expect(client.renewCredential).toHaveBeenCalledTimes(1)
  })
  it('offers API credits at the hourly limit and sends the refused message again once the user accepts them', async () => {
    const resetsAt = Date.now() + 30 * 60_000
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    client.events.mockImplementationOnce(async function* () {
      // The control plane refuses the chat access at the hourly limit,
      // offering the owner's API credits.
      client.onRateLimit?.({
        kind: 'hourly',
        maxRequests: 0,
        remaining: 0,
        resetsAt: new Date(resetsAt).toISOString(),
      })
      client.onCredits?.({
        mode: 'offered',
        until: resetsAt,
        balanceDollars: 12.34,
      })
      yield* []
      throw new HarnessError(
        {
          code: 'QUOTA_EXHAUSTED',
          message: 'You have reached your hourly usage limit.',
          action: 'wait',
          kind: 'hourly',
          rateLimit: { kind: 'hourly', windowHours: 4, remaining: 0 },
          resetsAt: new Date(resetsAt).toISOString(),
        },
        429,
      )
    })
    client.events.mockImplementationOnce(async function* () {
      await held
    })
    client.acceptCredits.mockImplementation(async () => {
      client.onCredits?.({ mode: 'credits', until: resetsAt })
      return true
    })
    chatPage.metadata = {
      has_completed_onboarding: true,
      api_credits_enabled_personal: false,
    }
    render(<ChatInterface />)
    const input = await screen.findByRole('textbox', { name: /message/i })
    fireEvent.change(input, { target: { value: 'One more question' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '4-hour usage limit reached',
    )

    const prompt = await screen.findByRole('region', {
      name: /continue with API credits/i,
    })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(
      prompt.compareDocumentPosition(
        screen.getByRole('textbox', { name: /message/i }),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      within(prompt).getByText(
        /replies will be charged to your API credits at API rates, including web search.*Balance: \$12\.34/,
      ),
    ).toBeInTheDocument()
    expect(client.acceptCredits).not.toHaveBeenCalled()
    fireEvent.click(within(prompt).getByRole('button', { name: 'Continue' }))

    await waitFor(() => expect(client.events).toHaveBeenCalledTimes(2))
    expect(client.acceptCredits).toHaveBeenCalledOnce()
    expect(client.events.mock.calls[1][0]).toBe('/v1/threads/turn')
    expect(turn(1)).toEqual(turn(0))
    expect(
      screen.getAllByText(/^Using API credits until \d{1,2}:\d{2}/).length,
    ).toBeGreaterThan(0)
    expect(
      screen.queryByRole('button', { name: 'Use API credits' }),
    ).not.toBeInTheDocument()
    // The account keeps the choice for this workspace, so no device asks
    // again, and keeps the rest of its metadata.
    expect(chatPage.updateUser).toHaveBeenCalledExactlyOnceWith({
      unsafeMetadata: {
        api_credits_enabled_personal: true,
      },
    })
    expect(chatPage.metadata.has_completed_onboarding).toBe(true)
    release()
  })
  it('keeps a failed recheck after a subscription change out of the reply error banner', async () => {
    client.post.mockImplementation(async (path) => {
      if (path === '/v1/session') throw new TypeError('Network unavailable')
      if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
      throw new Error(`Unexpected ${path}`)
    })
    const { rerender } = render(<ChatInterface />)
    await screen.findByRole('textbox', { name: /message/i })

    await act(async () => {
      chatPage.premium = true
      rerender(<ChatInterface />)
    })

    await waitFor(() =>
      expect(
        errorHandling.logError.mock.calls.map(([message]) => message),
      ).toContain('Failed to refresh after a subscription change'),
    )
    expect(client.post).toHaveBeenCalledWith(
      '/v1/session',
      {},
      expect.any(AbortSignal),
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
  it.each([
    {
      chat: 'a chat with earlier messages',
      initialChatId: THREAD_ID,
      explanation:
        'This chat is too long for the free plan. Start a new chat to keep going for free.',
    },
    {
      chat: 'a new chat',
      initialChatId: undefined,
      explanation:
        'This message is too long for the free plan. Send a shorter message or a smaller file.',
    },
  ])(
    'explains a message the free plan refuses as too long in $chat',
    async ({ initialChatId, explanation }) => {
      client.post.mockImplementation(async (path: string) => {
        if (path === '/v1/threads/get')
          return { ...structuredClone(thread), activeRun: null }
        if (path === '/v1/threads/list')
          return { threads: [], nextCursor: null }
        throw new Error(`Unexpected ${path}`)
      })
      client.events.mockImplementationOnce(async function* () {
        yield* []
        throw new HarnessError(
          {
            code: 'CONTEXT_TOO_LARGE',
            message: 'Free chats are limited to 8000 tokens',
            action: 'revise',
            kind: 'free_chat',
          },
          413,
        )
      })
      chatPage.metadata = { has_completed_onboarding: true }
      render(<ChatInterface initialChatId={initialChatId} />)
      if (initialChatId) await screen.findByText(replyText('Hello there'))
      const input = await screen.findByRole('textbox', { name: /message/i })
      fireEvent.change(input, { target: { value: 'A long question' } })
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(`Free plan limit${explanation}`)
      expect(turn(0)).toMatchObject({
        kind: 'send',
        content: 'A long question',
      })
    },
  )

  it('explains a full queue without the quota or upgrade, and resends the message', async () => {
    const { messages: _messages, hasOlder: _hasOlder, ...summary } = thread
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    client.events.mockImplementationOnce(async function* () {
      const frames: Frame['event'][] = [
        {
          type: 'RUN_STARTED',
          threadId: THREAD_ID,
          runId: 'run-1',
          instance: 'instance-1',
        },
        {
          type: 'STATE_SNAPSHOT',
          snapshot: { thread: summary, queue: [], rateLimit: { kind: null } },
        },
      ]
      for (const [id, event] of frames.entries()) yield { id, event }
      await held
    })
    client.events.mockImplementationOnce(async function* () {
      throw new HarnessError(
        {
          code: 'QUEUE_FULL',
          message: 'The turn queue is full',
          action: 'retry',
        },
        429,
      )
    })
    client.events.mockImplementationOnce(async function* () {
      await held
    })
    render(<ChatInterface initialChatId={THREAD_ID} />)
    await screen.findByText(replyText('Hello there'))
    await waitFor(() =>
      expect(client.events).toHaveBeenCalledWith(
        '/v1/threads/follow',
        expect.objectContaining({ runId: 'run-1' }),
        expect.any(AbortSignal),
      ),
    )
    const input = screen.getByRole('textbox', { name: /message/i })
    fireEvent.change(input, { target: { value: 'And one more' } })
    fireEvent.submit(input.closest('form')!)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(
      'Too many messages are waiting in this chat',
    )
    expect(alert).not.toHaveTextContent(/limit/i)
    expect(
      screen.queryByRole('button', { name: 'Upgrade to Premium' }),
    ).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Resend message' }))

    await waitFor(() => expect(client.events).toHaveBeenCalledTimes(3))
    expect(client.events.mock.calls[2][0]).toBe('/v1/threads/turn')
    expect(turn(1)).toMatchObject({ kind: 'send', content: 'And one more' })
    expect(turn(2)).toEqual(turn(1))
    release()
  })

  it('explains a message queued behind the reply that failed before it started, and resends it', async () => {
    const { messages: _messages, hasOlder: _hasOlder, ...summary } = thread
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    client.events.mockImplementationOnce(async function* () {
      const frames: Frame['event'][] = [
        {
          type: 'RUN_STARTED',
          threadId: THREAD_ID,
          runId: 'run-1',
          instance: 'instance-1',
        },
        {
          type: 'STATE_SNAPSHOT',
          snapshot: { thread: summary, queue: [], rateLimit: { kind: null } },
        },
      ]
      for (const [id, event] of frames.entries()) yield { id, event }
      await held
    })
    client.events.mockImplementationOnce(async function* () {
      const frames: Frame['event'][] = [
        {
          type: 'STATE_DELTA',
          runId: 'run-2',
          delta: [
            {
              op: 'add',
              path: '/queue/-',
              value: {
                queueId: 'run-2',
                kind: 'send',
                content: 'And one more',
                quote: null,
                attachments: [],
                createdAt: '2026-04-01T09:01:00Z',
              },
            },
          ],
        },
        // The service shuts down before the queued turn starts.
        {
          type: 'RUN_ERROR',
          threadId: THREAD_ID,
          runId: 'run-2',
          code: 'UPSTREAM_REFUSED',
          message: 'The service is shutting down',
          action: 'retry',
        },
      ]
      for (const [id, event] of frames.entries()) yield { id, event }
    })
    client.events.mockImplementationOnce(async function* () {
      await held
    })
    render(<ChatInterface initialChatId={THREAD_ID} />)
    await screen.findByText(replyText('Hello there'))
    await waitFor(() =>
      expect(client.events).toHaveBeenCalledWith(
        '/v1/threads/follow',
        expect.objectContaining({ runId: 'run-1' }),
        expect.any(AbortSignal),
      ),
    )
    const input = screen.getByRole('textbox', { name: /message/i })
    fireEvent.change(input, { target: { value: 'And one more' } })
    fireEvent.submit(input.closest('form')!)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The service is having trouble right now',
    )
    expect(
      screen.getByRole('button', { name: 'Stop generation' }),
    ).toBeInTheDocument()

    // The turn failed, not a reply, so a retry sends it again under its nonce
    // instead of regenerating the reply.
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    await waitFor(() => expect(client.events).toHaveBeenCalledTimes(3))
    expect(client.events.mock.calls[2][0]).toBe('/v1/threads/turn')
    expect(turn(1)).toMatchObject({ kind: 'send', content: 'And one more' })
    expect(turn(2)).toEqual(turn(1))
    release()
  })
  it.each([
    [
      'a lost connection',
      new TypeError('Failed to fetch'),
      'Connection problemCheck your internet connection, then resend your message. Your message was not lost.',
      false,
    ],
    [
      'a reply limit with a harness explanation',
      new HarnessError(
        {
          code: 'RATE_LIMITED',
          message: 'diagnostic',
          display: {
            title: 'Replies in progress',
            suggestion: 'Wait for a reply to finish.',
          },
          action: 'retry',
        },
        429,
      ),
      'Replies in progressWait for a reply to finish.',
      false,
    ],
    [
      'the hourly limit',
      new HarnessError(
        {
          code: 'RATE_LIMITED',
          message: 'You reached the hourly limit',
          action: 'retry',
        },
        429,
      ),
      'Too many requests right nowWait a moment, then resend your message. Your message was not lost.',
      false,
    ],
    [
      'a connection lost once the harness queued it',
      new TypeError('Failed to fetch'),
      'Connection problemCheck your internet connection, then resend your message. Your message was not lost.',
      true,
    ],
  ])(
    'keeps the reply streaming when %s refuses a message queued behind it',
    async (_refusal, refusal, explanation, queued) => {
      const { messages: _messages, hasOlder: _hasOlder, ...summary } = thread
      let release!: () => void
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      let finish!: () => void
      const finished = new Promise<void>((resolve) => {
        finish = resolve
      })
      client.events.mockImplementationOnce(async function* () {
        const frames: Frame['event'][] = [
          {
            type: 'RUN_STARTED',
            threadId: THREAD_ID,
            runId: 'run-1',
            instance: 'instance-1',
          },
          {
            type: 'STATE_SNAPSHOT',
            snapshot: { thread: summary, queue: [], rateLimit: { kind: null } },
          },
        ]
        for (const [id, event] of frames.entries()) yield { id, event }
        await held
        yield {
          id: frames.length,
          event: {
            type: 'TEXT_MESSAGE_CHUNK',
            messageId: 'a1',
            role: 'assistant',
            delta: ' and more',
          },
        }
        await finished
      })
      client.events.mockImplementationOnce(async function* () {
        if (queued)
          yield {
            id: 0,
            event: {
              type: 'STATE_DELTA',
              runId: 'run-2',
              delta: [
                {
                  op: 'add',
                  path: '/queue/-',
                  value: {
                    queueId: 'run-2',
                    kind: 'send',
                    content: 'And one more',
                    quote: null,
                    attachments: [],
                    createdAt: '2026-04-01T09:01:00Z',
                  },
                },
              ],
            },
          } satisfies Frame
        throw refusal
      })
      render(<ChatInterface initialChatId={THREAD_ID} />)
      await screen.findByText(replyText('Hello there'))
      await waitFor(() =>
        expect(client.events).toHaveBeenCalledWith(
          '/v1/threads/follow',
          expect.objectContaining({ runId: 'run-1' }),
          expect.any(AbortSignal),
        ),
      )
      // A queued turn is rejoined until the harness stays out of reach.
      if (queued) {
        client.events.mockImplementation(async function* () {
          yield* []
          throw refusal
        })
        fakeTimeouts()
      }
      const input = screen.getByRole('textbox', { name: /message/i })
      fireEvent.change(input, { target: { value: 'And one more' } })
      fireEvent.submit(input.closest('form')!)
      if (queued) {
        await passRejoinWaits()
        vi.useRealTimers()
        expect(
          client.events.mock.calls.filter(
            ([path, input]) =>
              path === '/v1/threads/follow' &&
              (input as { runId?: string }).runId === 'run-2',
          ),
        ).toHaveLength(REJOIN_DELAYS_MS.length)
      }

      expect(await screen.findByRole('alert')).toHaveTextContent(explanation)
      expect(
        screen.getByRole('button', { name: 'Stop generation' }),
      ).toBeInTheDocument()
      await act(async () => release())
      expect(
        await screen.findByText(replyText('Hello there and more')),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Stop generation' }),
      ).toBeInTheDocument()
      finish()
    },
  )
})

describe('the API credits offered at the hourly limit', () => {
  const MINUTE_MS = 60_000
  const offer = (until: number) =>
    act(() => {
      client.onRateLimit?.({
        kind: 'hourly',
        maxRequests: 0,
        remaining: 0,
        resetsAt: new Date(until).toISOString(),
      })
      client.onCredits?.({ mode: 'offered', until })
    })
  const askToUseCredits = () =>
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Use API credits' })[0],
    )
  const confirmation = () =>
    screen.queryByRole('region', {
      name: /continue with API credits/i,
    })

  // The toast module keeps its toasts across tests.
  afterEach(() => {
    const { result, unmount } = renderHook(() => useToast())
    act(() => result.current.dismiss())
    unmount()
  })

  it('tells the user when the credits cannot be used, and sends nothing', async () => {
    client.acceptCredits.mockRejectedValue(new TypeError('Failed to fetch'))
    render(
      <>
        <ChatInterface />
        <Toaster />
      </>,
    )
    await screen.findByRole('textbox', { name: /message/i })
    await offer(Date.now() + 30 * MINUTE_MS)
    fireEvent.click(
      within(confirmation()!).getByRole('button', { name: 'Continue' }),
    )

    expect(
      await within(confirmation()!).findByText(
        /Failed to keep chatting with API credits/,
      ),
    ).toBeInTheDocument()
    expect(client.acceptCredits).toHaveBeenCalledOnce()
    expect(client.events).not.toHaveBeenCalled()
  })

  it('allows declining and reopening the same offer and asks again at the next limit', async () => {
    render(<ChatInterface />)
    await screen.findByRole('textbox', { name: /message/i })
    const until = Date.now() + 30 * MINUTE_MS
    await offer(until)
    fireEvent.click(
      within(confirmation()!).getByRole('button', { name: 'Not now' }),
    )
    await offer(until)
    expect(confirmation()).toBeNull()
    expect(chatPage.updateUser).not.toHaveBeenCalled()
    askToUseCredits()
    expect(confirmation()).toBeInTheDocument()

    // The limit resets while the user is asked.
    act(() => client.onCredits?.(null))
    await waitFor(() => expect(confirmation()).not.toBeInTheDocument())
    await offer(Date.now() + 3 * 60 * MINUTE_MS)

    expect(confirmation()).toBeInTheDocument()
    expect(client.acceptCredits).not.toHaveBeenCalled()
  })
})
