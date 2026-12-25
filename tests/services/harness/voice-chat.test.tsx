import type { VoiceChat } from '@/services/harness/chat-turns'
import { localThreadStore } from '@/services/harness/local-threads'
import { ERROR_ACTIONS, ERROR_CODES } from '@/services/harness/protocol'
import { HarnessError } from '@/services/harness/sse'
import type {
  Frame,
  Message,
  RunMetadata,
  StoredThread,
  ThreadMessage,
  VoiceSession,
} from '@/services/harness/types'
import { useThread } from '@/services/harness/use-thread'
import { voiceOffered, voiceTransport } from '@/services/harness/voice'
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  client,
  fakeTimeouts,
  KEY,
  signIn,
  testSession,
  VOICE_KEY,
  VOICE_KEY_SPKI,
  voiceVerification,
} from '../../harness-fixture'
import { resetChatStoresAroundEachTest, storedThread } from './thread-fixture'

vi.mock('@/components/chat/genui/registry', () => ({ GENUI_WIDGETS: [] }))
vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}))

const PROFILE = { nickname: 'Sam' }
const CHAT_ID = '8233746419000_1c4e7a52-9a2b-4f7e-8d1a-5b6c7d8e9f00'
const KEPT: ThreadMessage[] = [
  { id: 'u1', role: 'user', createdAt: 't1', content: 'first' },
  {
    id: 'a1',
    role: 'assistant',
    createdAt: 't2',
    content: 'first answer',
    model: 'test-model',
    timeline: [{ id: 'b1', type: 'content', content: 'first answer' }],
  },
]
const kept = (fields: Partial<StoredThread> = {}) =>
  storedThread(CHAT_ID, {
    title: 'Doors',
    titleState: 'generated',
    messages: KEPT,
    ...fields,
  })
const SESSION: VoiceSession = {
  ticket: 'ticket-1',
  sessionId: 'session-1',
  expiresAt: '2026-05-01T10:01:00Z',
  threadId: CHAT_ID,
  instance: 'instance-7',
}
const RUNS = '/v1/voice/runs'
const stored = (id: string) => localThreadStore('device').get(id)

// The chat as a spoken turn's run returns it: what this device sent when the
// conversation opened, then what was heard and the reply.
const SPOKEN: ThreadMessage[] = [
  { id: 'heard-1', role: 'user', createdAt: 't3', content: 'And the second?' },
  {
    id: 'reply-1',
    role: 'assistant',
    createdAt: 't4',
    content: 'The second door.',
    model: 'test-model',
    timeline: [{ id: 'b2', type: 'content', content: 'The second door.' }],
  },
]
const returned = {
  ...kept({ messages: [...KEPT, ...SPOKEN] }),
  recordVersion: 1,
} satisfies NonNullable<RunMetadata['thread']>

function replyRun(runId: string, question = SPOKEN[0]) {
  return async function* (): AsyncGenerator<Frame> {
    const events: Frame['event'][] = [
      { type: 'RUN_STARTED', threadId: CHAT_ID, runId, instance: 'instance-7' },
      {
        type: 'MESSAGES_SNAPSHOT',
        messages: [...KEPT, question] as Message[],
        hasOlder: false,
      },
      {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: 'reply-1',
        role: 'assistant',
        delta: 'The second door.',
      },
      {
        type: 'RUN_FINISHED',
        threadId: CHAT_ID,
        runId,
        metadata: {
          thread: { ...returned, messages: [...KEPT, question, SPOKEN[1]] },
        },
      },
    ]
    for (const [id, event] of events.entries()) yield { id, event }
  }
}

// The harness answers the session and the runs a test scripts, and refuses
// the ticket once the session is over.
function answerVoice(runs: (string | null)[] = []) {
  const session = client.post.getMockImplementation()!
  client.post.mockImplementation(async (path: string, ...rest: unknown[]) => {
    if (path === '/v1/voice/session') return structuredClone(SESSION)
    if (path !== RUNS) return session(path, ...rest)
    if (runs.length) return { runId: runs.shift() }
    throw new HarnessError(
      {
        code: ERROR_CODES.unauthenticated,
        action: ERROR_ACTIONS.stop,
        message: 'The voice ticket is unknown or its session is over',
      },
      401,
    )
  })
}

async function openKeptChat(features: Record<string, boolean> = {}) {
  signIn({
    userId: 'alice',
    locked: true,
    session: {
      ...testSession,
      features: { ...testSession.features, voice: true, ...features },
    },
    profile: PROFILE,
  })
  await localThreadStore('device').update(CHAT_ID, () => kept())
  const page = renderHook(() => useThread(CHAT_ID, null, { local: true }))
  await waitFor(() => expect(page.result.current.chat.messages).toHaveLength(2))
  return page
}

async function converse(
  page: Awaited<ReturnType<typeof openKeptChat>>,
  options: Parameters<ReturnType<typeof useThread>['converse']>[0] = {},
  signal = new AbortController().signal,
) {
  let chat!: VoiceChat | null
  await act(async () => {
    chat = await page.result.current.converse(options, signal)
  })
  return chat!
}

const shown = (page: Awaited<ReturnType<typeof openKeptChat>>) =>
  page.result.current.chat.messages.map(({ role, content }) => [role, content])

resetChatStoresAroundEachTest()

describe('a spoken conversation in a chat this device keeps', () => {
  it('opens its session with the chat, the profile and the turn options, and no key', async () => {
    const page = await openKeptChat()
    answerVoice()

    const chat = await converse(page, { options: { webSearch: false } })

    expect(chat.session).toEqual(SESSION)
    // Requests about the session name it by its ticket.
    expect(client.locate).toHaveBeenCalledWith('ticket-1', 'instance-7')
    const [, input] = client.post.mock.calls.find(
      ([path]) => path === '/v1/voice/session',
    )!
    expect(input).toEqual({
      threadId: CHAT_ID,
      thread: kept(),
      profile: PROFILE,
      options: {
        model: 'test-model',
        timezone: expect.any(String),
        webSearch: false,
      },
    })
  })

  it('shows the words of the turn under way as one message, and takes it back', async () => {
    const page = await openKeptChat()
    answerVoice()
    const chat = await converse(page)

    act(() => chat.hear([{ text: 'And the' }], 0))
    await waitFor(() => expect(shown(page).at(-1)).toEqual(['user', 'And the']))
    // The session offers no speakers: none are asked for, and what is heard
    // is words alone.
    expect(chat.speakers).toBe(false)
    expect(page.result.current.chat.messages.at(-1)).not.toHaveProperty(
      'spoken',
    )
    act(() => chat.hear([{ text: 'And the second?' }], 0))
    await waitFor(() =>
      expect(shown(page)).toEqual([
        ['user', 'first'],
        ['assistant', 'first answer'],
        ['user', 'And the second?'],
      ]),
    )

    act(() => chat.hear([], 0))
    await waitFor(() => expect(shown(page)).toHaveLength(2))
  })

  it('follows a reply as a run of the chat on its instance and stores the thread it returns', async () => {
    const page = await openKeptChat()
    answerVoice(['run-9', null])
    client.events.mockImplementation(() => replyRun('run-9')())
    const chat = await converse(page)
    act(() => chat.hear([{ text: 'And the second?' }], 0))

    await act(() => chat.follow(new AbortController().signal))

    const asked = client.post.mock.calls
      .filter(([path]) => path === RUNS)
      .map(([, input]) => input)
    expect(asked).toEqual([
      { ticket: 'ticket-1' },
      { ticket: 'ticket-1', after: 'run-9' },
      { ticket: 'ticket-1', after: 'run-9' },
    ])
    expect(client.locate).toHaveBeenCalledWith(CHAT_ID, 'instance-7')
    expect(client.events.mock.calls[0].slice(0, 2)).toEqual([
      '/v1/threads/follow',
      { threadId: CHAT_ID, runId: 'run-9' },
    ])
    // The run's window holds the turn under the harness's id: the message
    // shown while it was heard is gone.
    await waitFor(() =>
      expect(shown(page)).toEqual([
        ['user', 'first'],
        ['assistant', 'first answer'],
        ['user', 'And the second?'],
        ['assistant', 'The second door.'],
      ]),
    )
    await waitFor(async () => expect(await stored(CHAT_ID)).toEqual(returned))
  })

  it('shows once the turns of a run the harness started and did not announce, and what is heard after it', async () => {
    const page = await openKeptChat()
    answerVoice(['run-9', null])
    client.events.mockImplementation(() => replyRun('run-9')())
    const chat = await converse(page)
    act(() => chat.hear([{ text: 'And the second?' }], 0))
    await act(() => chat.follow(new AbortController().signal))
    const run = [
      ['user', 'first'],
      ['assistant', 'first answer'],
      ['user', 'And the second?'],
      ['assistant', 'The second door.'],
    ]
    await waitFor(() => expect(shown(page)).toEqual(run))

    // No reply was announced: the turn still waits, and the run shows it.
    act(() => chat.hear([{ text: 'And the second?' }], 0))
    expect(shown(page)).toEqual(run)
    act(() =>
      chat.hear([{ text: 'And the second?' }, { text: 'Or the third' }], 0),
    )
    expect(shown(page)).toEqual([...run, ['user', 'Or the third']])
    act(() => chat.hear([{ text: 'And the second?' }], 0))
    expect(shown(page)).toEqual(run)

    // After an announced reply the same words are a new turn.
    act(() => chat.hear([{ text: 'And the second?' }], 1))
    expect(shown(page)).toEqual([...run, ['user', 'And the second?']])
  })

  it("keeps who said what beside the words where the session does, and shows a run's turns once", async () => {
    const page = await openKeptChat({ voiceSpeakers: true })
    answerVoice(['run-9', null])
    const question: ThreadMessage = {
      id: 'heard-1',
      role: 'user',
      createdAt: 't3',
      content: 'Shall we go?\n\nNot this year.',
      spoken: [
        { speaker: 1, text: 'Shall we go?' },
        { speaker: 2, text: 'Not this year.' },
      ],
    }
    client.events.mockImplementation(() => replyRun('run-9', question)())
    const chat = await converse(page)
    expect(chat.speakers).toBe(true)
    const last = () => {
      const { role, content, spoken } =
        page.result.current.chat.messages.at(-1)!
      return { role, content, spoken }
    }
    const heard = [
      { speaker: 1, text: 'Shall we go?' },
      { speaker: 2, text: 'Not this' },
      { speaker: 2, text: 'year.' },
    ]

    // What is heard shows as the chat will keep it: no name in the words.
    act(() => chat.hear(heard, 0))
    await waitFor(() =>
      expect(last()).toEqual({
        role: 'user',
        content: question.content,
        spoken: question.spoken,
      }),
    )
    await act(() => chat.follow(new AbortController().signal))
    await waitFor(() =>
      expect(shown(page).slice(2)).toEqual([
        ['user', question.content],
        ['assistant', 'The second door.'],
      ]),
    )
    // The run's own message of the turn says who said what too.
    expect(page.result.current.chat.messages.at(-2)).toMatchObject({
      id: question.id,
      spoken: question.spoken,
    })

    // The run shows the turn, which still waits for its reply's word: only
    // what is heard after it follows, with who said it.
    act(() => chat.hear(heard, 0))
    expect(shown(page)).toHaveLength(4)
    act(() =>
      chat.hear(
        [...heard, { speaker: 2, text: 'Maybe the next.' }, { text: 'Tin' }],
        0,
      ),
    )
    expect(shown(page)).toHaveLength(5)
    expect(last()).toEqual({
      role: 'user',
      content: 'Maybe the next. Tin',
      spoken: [{ speaker: 2, text: 'Maybe the next. Tin' }],
    })
  })

  it('asks again for runs after a request the harness gave no answer to', async () => {
    const page = await openKeptChat()
    answerVoice(['run-9'])
    client.events.mockImplementation(() => replyRun('run-9')())
    const chat = await converse(page)
    client.post.mockImplementationOnce(async () => {
      throw new TypeError('fetch failed')
    })
    fakeTimeouts()

    await act(async () => {
      const following = chat.follow(new AbortController().signal)
      await vi.advanceTimersByTimeAsync(60_000)
      await following
    })

    expect(client.events.mock.calls[0].slice(0, 2)).toEqual([
      '/v1/threads/follow',
      { threadId: CHAT_ID, runId: 'run-9' },
    ])
  })

  it('stops asking for runs when its signal aborts', async () => {
    const page = await openKeptChat()
    answerVoice([null, null, null])
    const chat = await converse(page)
    const over = new AbortController()
    client.post.mockImplementationOnce(async () => {
      over.abort()
      return { runId: null }
    })

    await act(() => chat.follow(over.signal))

    expect(
      client.post.mock.calls.filter(([path]) => path === RUNS),
    ).toHaveLength(1)
    expect(client.events).not.toHaveBeenCalled()
  })

  it('is left when the chat takes a typed turn', async () => {
    const page = await openKeptChat()
    answerVoice()
    const chat = await converse(page)
    expect(chat.left.aborted).toBe(false)
    client.events.mockImplementation(() => replyRun('run-1')())

    await act(() => page.result.current.send({ content: 'typed' }))

    expect(chat.left.aborted).toBe(true)
  })

  it('is left when the view moves to another chat', async () => {
    const page = await openKeptChat()
    answerVoice()
    const chat = await converse(page)

    act(() => page.result.current.newChat())

    expect(chat.left.aborted).toBe(true)
  })

  it.each([
    {
      name: 'its opening is ended',
      end: (
        _page: Awaited<ReturnType<typeof openKeptChat>>,
        over: AbortController,
      ) => over.abort(),
    },
    {
      name: 'the chat takes a typed turn',
      end: (page: Awaited<ReturnType<typeof openKeptChat>>) => {
        client.events.mockImplementation(() => replyRun('run-1')())
        void page.result.current.send({ content: 'typed' })
      },
    },
  ])('opens none when $name while the session opens', async ({ end }) => {
    const page = await openKeptChat()
    answerVoice()
    const answer = client.post.getMockImplementation()!
    const over = new AbortController()
    client.post.mockImplementation(async (path: string, ...rest: unknown[]) => {
      if (path === '/v1/voice/session') end(page, over)
      return answer(path, ...rest)
    })

    expect(await converse(page, {}, over.signal)).toBeNull()
  })
})

describe('a spoken conversation in a chat the harness stores', () => {
  const signedIn = (voiceStored: boolean) =>
    signIn({
      userId: 'alice',
      cloud: true,
      session: {
        ...testSession,
        features: { ...testSession.features, voice: true, voiceStored },
      },
    })
  const newChat = async () => {
    const page = renderHook(() => useThread())
    await waitFor(() => expect(page.result.current.model).toBe('test-model'))
    return page
  }
  const sessionRequests = () =>
    client.post.mock.calls
      .filter(([path]) => path === '/v1/voice/session')
      .map(([, input]) => input)

  it('opens no session where the harness carries none in stored chats', async () => {
    signedIn(false)
    answerVoice()

    expect(await converse(await newChat())).toBeNull()
    expect(sessionRequests()).toEqual([])
  })

  it('names the chat by the content key, sends no chat, and follows a reply with the key', async () => {
    signedIn(true)
    answerVoice(['run-9', null])
    client.events.mockImplementation(async function* (
      _path: string,
      input: { threadId: string; runId: string },
    ): AsyncGenerator<Frame> {
      const { threadId, runId } = input
      const events: Frame['event'][] = [
        { type: 'RUN_STARTED', threadId, runId, instance: 'instance-7' },
        {
          type: 'MESSAGES_SNAPSHOT',
          messages: [SPOKEN[0]] as Message[],
          hasOlder: false,
        },
        {
          type: 'TEXT_MESSAGE_CHUNK',
          messageId: 'reply-1',
          role: 'assistant',
          delta: 'The second door.',
        },
        { type: 'RUN_FINISHED', threadId, runId, metadata: {} },
      ]
      for (const [id, event] of events.entries()) yield { id, event }
    })
    const page = await newChat()

    const chat = await converse(page, {
      options: { webSearch: false, connectors: true, research: true },
    })

    const [request] = sessionRequests()
    expect(request).toEqual({
      key: KEY,
      threadId: expect.stringMatching(/^\d{13}_[0-9a-f-]{36}$/),
      options: {
        model: 'test-model',
        timezone: expect.any(String),
        webSearch: false,
      },
    })
    await act(() => chat.follow(new AbortController().signal))
    expect(client.events.mock.calls[0].slice(0, 2)).toEqual([
      '/v1/threads/follow',
      { key: KEY, threadId: request.threadId, runId: 'run-9' },
    ])
    await waitFor(() =>
      expect(shown(page)).toEqual([
        ['user', 'And the second?'],
        ['assistant', 'The second door.'],
      ]),
    )
  })
})

describe('where a spoken conversation is offered', () => {
  const sessionWith = (features: Record<string, boolean>) => ({
    ...testSession,
    features: { ...testSession.features, ...features },
  })
  const onDevice = { onDevice: true, keyReady: false }
  const stored = { onDevice: false, keyReady: true }

  it('is nowhere without a voice harness, and nowhere before the session loads', () => {
    expect(voiceOffered(sessionWith({ voiceStored: true }), onDevice)).toBe(
      false,
    )
    expect(voiceOffered(undefined, onDevice)).toBe(false)
  })

  it('is in a chat this device keeps, whatever the harness stores', () => {
    expect(voiceOffered(sessionWith({ voice: true }), onDevice)).toBe(true)
  })

  it('is in a stored chat only where the harness carries one there and its key is unlocked', () => {
    const carries = sessionWith({ voice: true, voiceStored: true })
    expect(voiceOffered(carries, stored)).toBe(true)
    expect(voiceOffered(carries, { ...stored, keyReady: false })).toBe(false)
    expect(voiceOffered(sessionWith({ voice: true }), stored)).toBe(false)
  })
})

describe('the transport of a voice session', () => {
  const verifiedWith = (spki?: string) => {
    const api = signIn({ userId: 'alice', locked: true })
    client.verify.mockResolvedValue(voiceVerification(spki))
    return api
  }

  it('connects to the chat service under the session id, sealed to the attested key, with the ticket as credential', async () => {
    const transport = await voiceTransport(
      verifiedWith(VOICE_KEY_SPKI),
      SESSION,
    )

    expect(transport.url).toBe(
      'wss://harness.example/v1/voice/realtime?session=session-1',
    )
    expect(Buffer.from(transport.serverKey).toString('hex')).toBe(VOICE_KEY)
    expect(await transport.credential?.()).toBe('ticket-1')
  })

  it('refuses an enclave whose attestation names no voice key', async () => {
    await expect(voiceTransport(verifiedWith(), SESSION)).rejects.toThrow(
      'endorses no X25519 session key',
    )
  })
})
