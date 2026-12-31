import { DEFAULT_CHAT_TITLE } from '@/constants/chat'
import {
  PROMPT_CACHE_SECRET_PREFIX,
  SETTINGS_CLOUD_SYNC_ENABLED,
  USER_PREFS_LOCAL_PROFILE,
  USER_PREFS_LOCAL_PROFILE_UPGRADED,
} from '@/constants/storage-keys'
import type { FollowRequest } from '@/services/harness/client'
import { localThreadStore } from '@/services/harness/local-threads'
import type { OpenChatResult } from '@/services/harness/open-chat'
import { REJOIN_DELAYS_MS } from '@/services/harness/run-controller'
import { getView } from '@/services/harness/runtime'
import { HarnessError } from '@/services/harness/sse'
import type {
  AttachmentDescriptor,
  Frame,
  Message,
  RunMetadata,
  Session,
  StoredThread,
  ThreadMessage,
  Turn,
} from '@/services/harness/types'
import { useThread } from '@/services/harness/use-thread'
import { indexedDBStorage } from '@/services/storage/indexed-db'
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  CACHE_SECRET,
  client,
  fakeTimeouts,
  KEY,
  passRejoinWaits,
  signIn as signInTo,
  testSession,
} from '../../harness-fixture'
import {
  rawRows,
  resetChatStoresAroundEachTest,
  storedThread,
} from './thread-fixture'

vi.mock('@/components/chat/genui/registry', () => ({
  GENUI_WIDGETS: [{ name: 'render_chart' }],
}))
vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}))

const REVERSE_ID = /^\d{13}_[0-9a-f-]{36}$/
const PROFILE = {
  nickname: 'Sam',
  traits: ['direct'],
  reasoningEffort: 'sometimes',
  sandboxEnabled: true,
  themeMode: 'dark',
}
const USAGE = { promptTokens: 12, completionTokens: 4 }

// Without cloud sync, the account's content key stays locked.
const signIn = (userId: string | null, cloud = false) =>
  signInTo({
    userId,
    cloud,
    locked: !cloud,
    session: { ...testSession, widgets: ['render_chart'] },
    profile: PROFILE,
  })

function frames(...events: Frame['event'][]) {
  return async function* () {
    for (const [id, event] of events.entries()) yield { id, event }
  }
}

function summary(threadId: string, title = 'New Chat') {
  return {
    id: threadId,
    title,
    titleState: title === 'New Chat' ? 'placeholder' : 'generated',
    createdAt: '2026-05-01T10:00:00Z',
    updatedAt: '2026-05-01T10:00:00Z',
    activityAt: '2026-05-01T10:00:00Z',
    model: 'test-model',
    projectId: null,
    pinned: false,
    webSearchEnabled: true,
    messageCount: 2,
    activeRun: null,
    contextUsage: { usedTokens: 30, limitTokens: 1000, percentage: 3 },
  } as const
}

// A whole thread as a device run returns it, in the record format the
// harness writes.
type ReturnedThread = NonNullable<RunMetadata['thread']>
const RECORD_VERSION = 1
const recorded = (thread: StoredThread): ReturnedThread => ({
  ...thread,
  recordVersion: RECORD_VERSION,
})
const returnedThread = (id: string, fields?: Partial<StoredThread>) =>
  recorded(storedThread(id, fields))

// A device run's final event, which returns the whole thread.
function finished(threadId: string, thread: ReturnedThread, runId = 'run-1') {
  return {
    type: 'RUN_FINISHED',
    threadId,
    runId,
    metadata: { thread },
  } satisfies Frame['event']
}

// A device run that shows its window and returns the thread.
function deviceRun(threadId: string, thread: ReturnedThread, runId = 'run-1') {
  return frames(
    { type: 'RUN_STARTED', threadId, runId, instance: 'instance-1' },
    {
      type: 'MESSAGES_SNAPSHOT',
      messages: thread.messages as Message[],
      hasOlder: false,
    },
    finished(threadId, thread, runId),
  )
}

const turn = (call = 0) => client.events.mock.calls[call][1] as Turn
const stored = (id: string) => localThreadStore('device').get(id)

const SEEDED_ID = '8233746419000_1c4e7a52-9a2b-4f7e-8d1a-5b6c7d8e9f00'
const SEEDED_MESSAGES: ThreadMessage[] = [
  { id: 'u1', role: 'user', createdAt: 't1', content: 'first' },
  {
    id: 'a1',
    role: 'assistant',
    createdAt: 't2',
    content: 'first answer',
    model: 'test-model',
    timeline: [{ id: 'b1', type: 'content', content: 'first answer' }],
  },
  { id: 'u2', role: 'user', createdAt: 't3', content: 'second' },
  {
    id: 'a2',
    role: 'assistant',
    createdAt: 't4',
    content: 'second answer',
    model: 'test-model',
    timeline: [{ id: 'b2', type: 'content', content: 'second answer' }],
  },
]
const seeded = (fields: Partial<StoredThread> = {}) =>
  storedThread(SEEDED_ID, {
    title: 'Doors',
    titleState: 'generated',
    updatedAt: '2026-04-01T09:05:00Z',
    lastRequestId: 'request-0',
    messages: SEEDED_MESSAGES,
    ...fields,
  })
// The marker of a compaction that summarized the seeded messages.
const COMPACTION_MARKER: ThreadMessage = {
  id: 'msg_marker',
  role: 'compaction',
  createdAt: 't5',
  content: '## Goals and context\nTwo questions so far.',
  compaction: {
    messages: 4,
    startedAt: 1767225600000,
    endedAt: 1767225601000,
    model: 'long-summary',
    version: 1,
  },
}

resetChatStoresAroundEachTest()

describe('local chats of a signed-in account without cloud sync', () => {
  it('sends a turn without a key and stores the thread its run returns', async () => {
    const api = signIn('alice')
    expect(() => api.key()).toThrow(HarnessError)
    let returned!: ReturnedThread
    client.events.mockImplementation((_path: string, input: Turn) => {
      const threadId = input.threadId!
      returned = returnedThread(threadId, {
        title: 'Greeting',
        titleState: 'generated',
        createdAt: '2026-05-01T10:00:00Z',
        updatedAt: '2026-05-01T10:00:06Z',
        lastRequestId: input.clientRequestId,
        contextUsage: { usedTokens: 30, limitTokens: 1000, percentage: 3 },
        messages: [
          {
            id: input.clientRequestId,
            role: 'user',
            createdAt: '2026-05-01T10:00:01Z',
            content: 'Hi there',
          },
          {
            id: 'msg_reply',
            role: 'assistant',
            createdAt: '2026-05-01T10:00:03Z',
            content: 'Hello Sam',
            model: 'test-model',
            modelDisplayName: 'Test model',
            usage: USAGE,
            timeline: [
              {
                id: 'msg_reply_content_0',
                type: 'content',
                content: 'Hello Sam',
              },
            ],
          },
        ],
      })
      return frames(
        {
          type: 'RUN_STARTED',
          threadId,
          runId: 'run-1',
          instance: 'instance-1',
        },
        {
          type: 'MESSAGES_SNAPSHOT',
          messages: [returned.messages[0] as Message],
          hasOlder: false,
        },
        {
          type: 'STATE_SNAPSHOT',
          snapshot: {
            thread: summary(threadId),
            queue: [],
            rateLimit: { kind: null },
          },
        },
        {
          type: 'TEXT_MESSAGE_CHUNK',
          messageId: 'msg_reply',
          role: 'assistant',
          delta: 'Hello ',
          timestamp: '2026-05-01T10:00:03Z',
        },
        {
          type: 'TEXT_MESSAGE_CHUNK',
          messageId: 'msg_reply',
          role: 'assistant',
          delta: 'Sam',
        },
        {
          type: 'STATE_DELTA',
          delta: [
            { op: 'replace', path: '/thread/title', value: 'Greeting' },
            { op: 'replace', path: '/thread/titleState', value: 'generated' },
          ],
        },
        finished(threadId, returned),
      )()
    })
    const { result } = renderHook(() => useThread())
    await waitFor(() => expect(result.current.model).toBe('test-model'))

    await act(() => result.current.send({ content: 'Hi there' }))

    const input = turn()
    const threadId = input.threadId!
    expect(client.events.mock.calls[0][0]).toBe('/v1/threads/turn')
    expect(threadId).toMatch(REVERSE_ID)
    expect(input).toEqual({
      clientRequestId: expect.any(String),
      threadId,
      kind: 'send',
      local: true,
      content: 'Hi there',
      widgets: ['render_chart'],
      options: {
        model: 'test-model',
        timezone: expect.any(String),
        cacheSecret: CACHE_SECRET,
      },
      profile: PROFILE,
    })
    expect(await stored(threadId)).toEqual(returned)
    expect(result.current.chat).toMatchObject({
      id: threadId,
      title: 'Greeting',
      isLocalOnly: true,
    })
    await waitFor(() =>
      expect(result.current.chats).toEqual([
        expect.objectContaining({
          id: threadId,
          title: 'Greeting',
          isLocalOnly: true,
          messageCount: 2,
        }),
      ]),
    )
  })

  it('explains a reply this device could not store, without offering to resend', async () => {
    signIn('alice')
    const store = localThreadStore('device')
    const update = store.update.bind(store)
    let refuse = false
    vi.spyOn(store, 'update').mockImplementation((...args) =>
      refuse
        ? Promise.reject(
            new DOMException('Storage is full', 'QuotaExceededError'),
          )
        : update(...args),
    )
    client.events.mockImplementation((_path: string, input: Turn) => {
      const threadId = input.threadId!
      const returned = returnedThread(threadId, {
        messages: [
          {
            id: input.clientRequestId,
            role: 'user',
            createdAt: '2026-05-01T10:00:01Z',
            content: 'Hi there',
          },
        ],
      })
      return (async function* (): AsyncGenerator<Frame> {
        yield {
          id: 0,
          event: {
            type: 'RUN_STARTED',
            threadId,
            runId: 'run-1',
            instance: 'instance-1',
          },
        }
        // Only the reply's own save fails.
        refuse = true
        yield { id: 1, event: finished(threadId, returned) }
      })()
    })
    const { result } = renderHook(() => useThread())
    await waitFor(() => expect(result.current.model).toBe('test-model'))

    await act(() => result.current.send({ content: 'Hi there' }))

    await waitFor(() =>
      expect(result.current.errorDetail).toEqual({
        code: 'LOCAL_SAVE_FAILED',
        action: 'stop',
        message: 'This chat could not be saved on this device.',
      }),
    )
  })

  it('lists a new chat with its message as soon as it is sent', async () => {
    signIn('alice')
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let returned!: ReturnedThread
    client.events.mockImplementation(async function* (
      _path: string,
      input: Turn,
    ) {
      const threadId = input.threadId!
      const question = {
        id: input.clientRequestId,
        role: 'user' as const,
        createdAt: 't1',
        content: 'Hi',
      }
      // The harness stamps the profile's default prompt and its settings.
      returned = returnedThread(threadId, {
        title: 'Greeting',
        titleState: 'generated',
        model: 'deep-model',
        presetId: 'user:quiet',
        webSearchEnabled: false,
        lastRequestId: input.clientRequestId,
        messages: [question],
      })
      yield {
        id: 0,
        event: {
          type: 'RUN_STARTED',
          threadId,
          runId: 'run-1',
          instance: 'instance-1',
        },
      }
      await held
      yield { id: 1, event: finished(threadId, returned) }
    })
    const { result } = renderHook(() => useThread())
    await waitFor(() => expect(result.current.model).toBe('test-model'))
    let sending!: Promise<boolean | undefined> | undefined
    act(() => {
      sending = result.current.send({ content: 'Hi' })
    })

    expect(result.current.chats).toHaveLength(1)
    const threadId = result.current.chat.id
    expect(result.current.chats[0]).toMatchObject({
      id: threadId,
      title: DEFAULT_CHAT_TITLE,
      isLocalOnly: true,
      messageCount: 1,
    })
    await waitFor(() => expect(client.events).toHaveBeenCalledTimes(1))
    expect(result.current.chat.pendingSave).toBe(false)
    expect((await stored(threadId))?.messages).toEqual([
      {
        id: turn().clientRequestId,
        role: 'user',
        createdAt: expect.any(String),
        content: 'Hi',
      },
    ])
    // The harness makes the chat from its first turn.
    expect(turn()).not.toHaveProperty('thread')

    await act(async () => {
      release()
      await sending
    })

    expect(await stored(threadId)).toEqual(returned)
  })

  // A run that streams until released, and returns the thread with a third
  // message and the title it generated.
  function heldReply(fields: Partial<StoredThread> = {}) {
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const returned = recorded(
      seeded({
        title: 'Generated',
        titleState: 'generated',
        lastRequestId: 'request-1',
        messages: [
          ...SEEDED_MESSAGES,
          { id: 'u3', role: 'user', createdAt: 't5', content: 'third' },
        ],
        ...fields,
      }),
    )
    client.events.mockImplementation(async function* () {
      yield {
        id: 0,
        event: {
          type: 'RUN_STARTED',
          threadId: SEEDED_ID,
          runId: 'run-1',
          instance: 'instance-1',
        },
      }
      await held
      yield { id: 1, event: finished(SEEDED_ID, returned) }
    })
    return { returned, release }
  }
  // The harness applies a change of settings to the chat it is sent.
  const applies = (fields: Partial<StoredThread>) =>
    client.post.mockImplementationOnce(
      async (_path: string, input: { thread: StoredThread }) => ({
        thread: { ...input.thread, ...fields },
      }),
    )

  it('keeps the settings the user changed while a reply streams over the run’s', async () => {
    signIn('alice')
    await localThreadStore('device').update(SEEDED_ID, () => seeded())
    const { returned, release } = heldReply()
    const { result } = renderHook(() =>
      useThread(SEEDED_ID, null, { local: true }),
    )
    await waitFor(() => expect(result.current.chat.messages).toHaveLength(4))
    let sending!: Promise<boolean | undefined> | undefined
    act(() => {
      sending = result.current.send({ content: 'third' })
    })
    await waitFor(() => expect(result.current.status).toBe('streaming'))

    applies({ title: 'Mine', titleState: 'manual' })
    await act(() => result.current.update(SEEDED_ID, { title: 'Mine' }))
    applies({
      presetId: 'user:research',
      model: 'deep-model',
      webSearchEnabled: false,
    })
    await act(() => result.current.selectPreset('user:research'))
    // A favorite is kept on the device alone.
    await act(() => result.current.update(SEEDED_ID, { pinned: true }))
    await act(async () => {
      release()
      await sending
    })

    // The chat as kept with the message the run answers.
    const kept = seeded({
      updatedAt: expect.any(String),
      messages: [
        ...SEEDED_MESSAGES,
        {
          id: turn().clientRequestId,
          role: 'user',
          createdAt: expect.any(String),
          content: 'third',
        },
      ],
    })
    expect(
      client.post.mock.calls.map(([path, input]) => [path, input]),
    ).toEqual([
      [
        '/v1/threads/update',
        {
          id: SEEDED_ID,
          title: 'Mine',
          profile: PROFILE,
          local: true,
          thread: kept,
        },
      ],
      [
        '/v1/threads/update',
        {
          id: SEEDED_ID,
          presetId: 'user:research',
          profile: PROFILE,
          local: true,
          thread: { ...kept, title: 'Mine', titleState: 'manual' },
        },
      ],
    ])
    expect(await stored(SEEDED_ID)).toEqual({
      ...returned,
      title: 'Mine',
      titleState: 'manual',
      presetId: 'user:research',
      model: 'deep-model',
      webSearchEnabled: false,
      pinned: true,
    })
    expect(result.current.chat.title).toBe('Mine')
    expect(result.current.favoriteIds).toEqual([SEEDED_ID])
  })

  it('lets a run keep its values over a change made before it started', async () => {
    signIn('alice')
    await localThreadStore('device').update(SEEDED_ID, () => seeded())
    const { result } = renderHook(() =>
      useThread(SEEDED_ID, null, { local: true }),
    )
    await waitFor(() => expect(result.current.chat.messages).toHaveLength(4))
    applies({ presetId: 'user:research', model: 'deep-model' })
    await act(() => result.current.selectPreset('user:research'))
    expect(result.current.model).toBe('deep-model')
    // The turn names another model, which the run's thread takes.
    const { returned, release } = heldReply({
      presetId: 'user:research',
      model: 'test-model',
    })
    act(() => result.current.setModel('test-model'))

    await act(async () => {
      const sending = result.current.send({ content: 'third' })
      release()
      await sending
    })

    expect(turn().options?.model).toBe('test-model')
    expect(await stored(SEEDED_ID)).toEqual(returned)
  })

  it('keeps a rename made while a reply streams through reloads before it ends', async () => {
    signIn('alice')
    await localThreadStore('device').update(SEEDED_ID, () => seeded())
    const { returned } = heldReply()
    const page = renderHook(() => useThread(SEEDED_ID, null, { local: true }))
    await waitFor(() =>
      expect(page.result.current.chat.messages).toHaveLength(4),
    )
    act(() => {
      void page.result.current.send({ content: 'third' })
    })
    await waitFor(() => expect(page.result.current.status).toBe('streaming'))
    applies({ title: 'Mine', titleState: 'manual' })
    await act(() => page.result.current.update(SEEDED_ID, { title: 'Mine' }))
    page.unmount()

    // The page reloads twice while the run goes on; the last follows it to
    // its end, with the thread the harness took before the rename.
    client.events
      .mockImplementationOnce(async function* () {
        yield {
          id: 0,
          event: {
            type: 'RUN_STARTED',
            threadId: SEEDED_ID,
            runId: 'run-1',
            instance: 'instance-1',
          },
        }
        await new Promise<void>(() => {})
      })
      .mockImplementationOnce(deviceRun(SEEDED_ID, returned))
    const reloaded = renderHook(() =>
      useThread(SEEDED_ID, null, { local: true }),
    )
    await waitFor(() =>
      expect(reloaded.result.current.status).toBe('streaming'),
    )
    reloaded.unmount()
    renderHook(() => useThread(SEEDED_ID, null, { local: true }))
    await waitFor(() => expect(client.events).toHaveBeenCalledTimes(3))
    expect(
      client.events.mock.calls.slice(1).map((call) => call.slice(0, 2)),
    ).toEqual([
      ['/v1/threads/follow', { threadId: SEEDED_ID, runId: 'run-1' }],
      ['/v1/threads/follow', { threadId: SEEDED_ID, runId: 'run-1' }],
    ])
    await waitFor(async () =>
      expect(await stored(SEEDED_ID)).toEqual({
        ...returned,
        title: 'Mine',
        titleState: 'manual',
      }),
    )
  })

  it('keeps a rename made after a reload, before the chat’s run is followed again', async () => {
    signIn('alice')
    await reloadDuringRun()
    const returned = recorded(
      seeded({
        title: 'Generated',
        titleState: 'generated',
        lastRequestId: 'request-1',
        messages: [
          ...SEEDED_MESSAGES,
          { id: 'u3', role: 'user', createdAt: 't5', content: 'third' },
        ],
      }),
    )
    client.events.mockImplementationOnce(
      deviceRun(SEEDED_ID, returned, 'run-a3'),
    )
    const { result } = renderHook(() => useThread())
    await waitFor(() => expect(result.current.chats).toHaveLength(1))
    applies({ title: 'Mine', titleState: 'manual' })
    await act(() => result.current.update(SEEDED_ID, { title: 'Mine' }))
    expect(client.events).not.toHaveBeenCalled()

    await act(() => result.current.open(SEEDED_ID, { local: true }))
    await waitFor(async () =>
      expect(await stored(SEEDED_ID)).toEqual({
        ...returned,
        title: 'Mine',
        titleState: 'manual',
      }),
    )
    expect(client.events.mock.calls[0].slice(0, 2)).toEqual([
      '/v1/threads/follow',
      { threadId: SEEDED_ID, runId: 'run-a3' },
    ])
  })

  const QUESTION = {
    id: 'msg_user',
    role: 'user' as const,
    createdAt: 't1',
    content: 'Q',
  }
  const answered = (threadId: string) =>
    returnedThread(threadId, {
      title: 'Answers',
      titleState: 'generated',
      messages: [
        QUESTION,
        {
          id: 'msg_reply',
          role: 'assistant',
          createdAt: 't2',
          content: 'Long answer',
          model: 'test-model',
          timeline: [
            {
              id: 'msg_reply_content_0',
              type: 'content',
              content: 'Long answer',
            },
          ],
        },
      ],
    })
  function heldRun() {
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    client.events.mockImplementation(async function* (
      path: string,
      input: Turn,
    ) {
      const threadId = input.threadId!
      yield {
        id: 0,
        event: {
          type: 'RUN_STARTED',
          threadId,
          runId: 'run-1',
          instance: 'instance-1',
        },
      }
      yield {
        id: 1,
        event: {
          type: 'MESSAGES_SNAPSHOT',
          messages: [QUESTION],
          hasOlder: false,
        },
      }
      yield {
        id: 2,
        event: {
          type: 'TEXT_MESSAGE_CHUNK',
          messageId: 'msg_reply',
          role: 'assistant',
          delta: 'Long answer',
          timestamp: 't2',
        },
      }
      if (path === '/v1/threads/turn') await held
      yield { id: 3, event: finished(threadId, answered(threadId)) }
    })
    return release
  }
  async function sendHeld(initialId: string | null = null) {
    const release = heldRun()
    const hook = renderHook(() =>
      useThread(initialId, null, { local: !!initialId }),
    )
    await waitFor(() => expect(hook.result.current.model).toBe('test-model'))
    if (initialId)
      await waitFor(() =>
        expect(hook.result.current).toMatchObject({
          chat: { id: initialId },
          loading: false,
        }),
      )
    let sending!: Promise<boolean | undefined> | undefined
    act(() => {
      sending = hook.result.current.send({ content: 'Q' })
    })
    await waitFor(() =>
      expect(hook.result.current.chat.messages.map((m) => m.content)).toEqual([
        'Q',
        'Long answer',
      ]),
    )
    return { ...hook, release, sending: () => sending }
  }

  it('saves a reply that finishes after the view moved to another chat', async () => {
    signIn('alice')
    const { result, release, sending } = await sendHeld()
    const threadId = result.current.chat.id

    act(() => result.current.newChat())
    await act(async () => {
      release()
      await sending()
    })

    expect(result.current.chat.messages).toEqual([])
    expect(client.events).toHaveBeenCalledOnce()
    expect(await stored(threadId)).toEqual(answered(threadId))
  })

  it('lists a chat whose run streams here as active until the run ends', async () => {
    signIn('alice')
    await localThreadStore('device').update(SEEDED_ID, () => seeded())
    const { result, release, sending } = await sendHeld(SEEDED_ID)
    const listed = () =>
      result.current.chats.find((chat) => chat.id === SEEDED_ID)
    await waitFor(() =>
      expect(listed()?.activeRun).toMatchObject({ runId: 'run-1' }),
    )

    act(() => result.current.newChat())
    expect(listed()?.activeRun).toMatchObject({ runId: 'run-1' })

    await act(async () => {
      release()
      await sending()
    })
    await waitFor(() => expect(listed()?.activeRun).toBeNull())
  })

  it('shows a chat the harness returned flagged as flagged, open and listed', async () => {
    signIn('alice')
    await localThreadStore('device').update(SEEDED_ID, () =>
      seeded({ flagged: true }),
    )

    const { result } = renderHook(() =>
      useThread(SEEDED_ID, null, { local: true }),
    )

    await waitFor(() => expect(result.current.chat.flagged).toBe(true))
    await waitFor(() =>
      expect(result.current.chats).toEqual([
        expect.objectContaining({ id: SEEDED_ID, flagged: true }),
      ]),
    )
  })

  it('rejoins a run when its chat is reopened', async () => {
    signIn('alice')
    await localThreadStore('device').update(SEEDED_ID, () => seeded())
    const { result, release, sending } = await sendHeld(SEEDED_ID)

    act(() => result.current.newChat())
    await act(() => result.current.open(SEEDED_ID, { local: true }))

    expect(client.events.mock.calls[1].slice(0, 2)).toEqual([
      '/v1/threads/follow',
      { threadId: SEEDED_ID, runId: 'run-1' },
    ])
    await waitFor(() =>
      expect(result.current.chat.messages.map((m) => m.content)).toEqual([
        'Q',
        'Long answer',
      ]),
    )
    await act(async () => {
      release()
      await sending()
    })
    expect(await stored(SEEDED_ID)).toEqual(answered(SEEDED_ID))
  })

  it('does not follow or replay a finished run reopened while its save is still writing', async () => {
    signIn('alice')
    const device = localThreadStore('device')
    await device.update(SEEDED_ID, () => seeded())
    const originalUpdate = device.update.bind(device)
    let finishSave!: () => void
    const saveHeld = new Promise<void>((resolve) => {
      finishSave = resolve
    })
    let saveEntered!: () => void
    const savingReply = new Promise<void>((resolve) => {
      saveEntered = resolve
    })
    vi.spyOn(device, 'update').mockImplementation(
      async (id, updater, originals) => {
        const current = await device.get(id)
        const preview = updater(current)
        if (preview?.messages.some((m) => m.content === 'Long answer')) {
          saveEntered()
          await saveHeld
        }
        return originalUpdate(id, updater, originals)
      },
    )

    const { result, release, sending } = await sendHeld(SEEDED_ID)
    act(() => result.current.newChat())
    act(() => release())
    await savingReply

    let reopening!: Promise<OpenChatResult>
    let reopened = false
    act(() => {
      reopening = result.current
        .open(SEEDED_ID, { local: true })
        .then((outcome) => {
          reopened = true
          return outcome
        })
    })
    await act(async () => {
      await Promise.resolve()
    })
    // Reopening waits for the in-flight save and never spawns a follow stream.
    expect(reopened).toBe(false)
    expect(client.events).toHaveBeenCalledOnce()

    await act(async () => {
      finishSave()
      await Promise.all([sending(), reopening])
    })
    expect(reopened).toBe(true)
    expect(client.events).toHaveBeenCalledOnce()
    expect(result.current.chat.messages.map((m) => m.content)).toEqual([
      'Q',
      'Long answer',
    ])

    // Even if a stale receipt still names the finished runId when the chat is
    // opened again, liveRun ignores the finished run instead of replaying it.
    sessionStorage.setItem(
      'harness-run:alice',
      JSON.stringify({
        threadId: SEEDED_ID,
        runId: 'run-1',
        instance: 'instance-1',
      }),
    )
    act(() => result.current.newChat())
    await act(() => result.current.open(SEEDED_ID, { local: true }))
    expect(client.events).toHaveBeenCalledOnce()
    expect(result.current.chat.messages.map((m) => m.content)).toEqual([
      'Q',
      'Long answer',
    ])
  })

  function reloadDuringRun() {
    sessionStorage.setItem(
      'harness-run:alice',
      JSON.stringify({
        threadId: SEEDED_ID,
        runId: 'run-a3',
        instance: 'instance-1',
        temporary: false,
        local: true,
      }),
    )
    return localThreadStore('device').update(SEEDED_ID, () => seeded())
  }

  it('keeps a run it could not reach, so reopening the chat rejoins it', async () => {
    signIn('alice')
    await reloadDuringRun()
    const unreachable = async function* () {
      throw new TypeError('Failed to fetch')
    }
    const question = {
      id: 'u3',
      role: 'user' as const,
      createdAt: 't5',
      content: 'third',
    }
    const returned = recorded(
      seeded({
        messages: [
          ...SEEDED_MESSAGES,
          question,
          {
            id: 'a3',
            role: 'assistant',
            createdAt: 't6',
            content: 'third answer',
            timeline: [
              { id: 'a3_content_0', type: 'content', content: 'third answer' },
            ],
          },
        ],
      }),
    )
    client.events
      .mockImplementationOnce(unreachable)
      .mockImplementationOnce(unreachable)
      .mockImplementationOnce(
        frames(
          {
            type: 'RUN_STARTED',
            threadId: SEEDED_ID,
            runId: 'run-a3',
            instance: 'instance-1',
          },
          {
            type: 'MESSAGES_SNAPSHOT',
            messages: [...SEEDED_MESSAGES, question] as Message[],
            hasOlder: false,
          },
          {
            type: 'TEXT_MESSAGE_CHUNK',
            messageId: 'a3',
            role: 'assistant',
            delta: 'third answer',
            timestamp: 't6',
          },
          { ...finished(SEEDED_ID, returned), runId: 'run-a3' },
        ),
      )
    const { result } = renderHook(() =>
      useThread(SEEDED_ID, null, { local: true }),
    )
    await waitFor(() => expect(client.events).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(result.current.chat.messages).toHaveLength(4))
    expect(result.current.error).toBe('')
    expect(sessionStorage.getItem('harness-run:alice')).not.toBeNull()

    await act(() => result.current.open(SEEDED_ID, { local: true }))

    expect(client.events.mock.calls[2].slice(0, 2)).toEqual([
      '/v1/threads/follow',
      { threadId: SEEDED_ID, runId: 'run-a3' },
    ])
    await waitFor(async () => expect(await stored(SEEDED_ID)).toEqual(returned))
    expect(sessionStorage.getItem('harness-run:alice')).toBeNull()
  })

  // One the harness no longer has, and one it refuses to let this caller
  // follow, as when signing in again failed.
  it.each([
    {
      refusal: {
        code: 'RUN_NOT_FOUND',
        message: 'The run is not running here',
        action: 'reload',
      },
      status: 404,
    },
    {
      refusal: {
        code: 'UNAUTHENTICATED',
        message: 'Authentication is required',
        action: 'reauthenticate',
      },
      status: 401,
    },
  ] as const)(
    'forgets a run the harness refuses to rejoin with $refusal.code',
    async ({ refusal, status }) => {
      signIn('alice')
      await reloadDuringRun()
      client.events.mockImplementationOnce(async function* () {
        throw new HarnessError({ ...refusal }, status)
      })
      const { result } = renderHook(() =>
        useThread(SEEDED_ID, null, { local: true }),
      )

      await waitFor(() =>
        expect(sessionStorage.getItem('harness-run:alice')).toBeNull(),
      )
      expect(client.events).toHaveBeenCalledOnce()
      expect(result.current.error).toBe('')
      expect(result.current.chat.messages).toHaveLength(4)
    },
  )

  it('does not rejoin the run of a chat closed while it opened', async () => {
    signIn('alice')
    await reloadDuringRun()
    const device = localThreadStore('device')
    const read = device.get.bind(device)
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let reads = 0
    let followRead!: () => void
    const following = new Promise<void>((resolve) => {
      followRead = resolve
    })
    vi.spyOn(device, 'get').mockImplementation(async (id) => {
      // The second read is the one following the run reads the chat with.
      if (++reads === 2) {
        followRead()
        await held
      }
      return read(id)
    })
    const { result } = renderHook(() => useThread())
    let opening!: Promise<OpenChatResult>
    act(() => {
      opening = result.current.open(SEEDED_ID, { local: true })
    })
    await act(() => following)
    expect(result.current.chat.messages).toHaveLength(4)

    act(() => result.current.newChat())
    await act(async () => {
      release()
      await opening
    })

    expect(result.current.chat.isBlankChat).toBe(true)
    expect(result.current.loading).toBe(false)
    expect(client.events).not.toHaveBeenCalled()
  })

  it('leaves the next chat its own prompt when a late first send is dropped', async () => {
    signIn('alice')
    const device = localThreadStore('device')
    const read = device.get.bind(device)
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.spyOn(device, 'get').mockImplementationOnce(async (id) => {
      await held
      return read(id)
    })
    const { result } = renderHook(() => useThread())
    await waitFor(() => expect(result.current.model).toBe('test-model'))
    await act(() => result.current.selectPreset('builtin:tutor'))
    let sending: Promise<boolean | undefined> | undefined
    act(() => {
      sending = result.current.send({ content: 'Hi' })
    })

    act(() => result.current.newChat())
    expect(result.current.presetId).toBeNull()
    await act(async () => {
      release()
      await sending
    })

    expect(result.current.presetId).toBeNull()
    expect(client.events).not.toHaveBeenCalled()
  })

  it('sends the stored thread with an edit and stores the thread its run returns', async () => {
    signIn('alice')
    await localThreadStore('device').update(SEEDED_ID, () => seeded())
    const [u1, a1] = SEEDED_MESSAGES
    let returned!: ReturnedThread
    client.events.mockImplementation((_path: string, input: Turn) => {
      returned = recorded(
        seeded({
          lastRequestId: input.clientRequestId,
          messages: [
            u1,
            a1,
            {
              id: input.clientRequestId,
              role: 'user',
              createdAt: 't5',
              content: 'second, edited',
            },
            {
              id: 'msg_new',
              role: 'assistant',
              createdAt: 't6',
              content: 'edited answer',
              timeline: [
                { id: 'b3', type: 'content', content: 'edited answer' },
              ],
            },
          ],
        }),
      )
      return deviceRun(SEEDED_ID, returned)()
    })
    const { result } = renderHook(() =>
      useThread(SEEDED_ID, null, { local: true }),
    )
    await waitFor(() => expect(result.current.chat.messages).toHaveLength(4))

    await act(() =>
      result.current.send({
        kind: 'edit',
        messageId: 'u2',
        content: 'second, edited',
      }),
    )

    expect(turn()).toMatchObject({
      threadId: SEEDED_ID,
      kind: 'edit',
      messageId: 'u2',
      local: true,
      thread: seeded(),
    })
    expect(turn()).not.toHaveProperty('key')
    expect(await stored(SEEDED_ID)).toEqual(returned)
  })

  it('stores the compaction marker a run returns and sends it back unchanged', async () => {
    signIn('alice')
    await localThreadStore('device').update(SEEDED_ID, () => seeded())
    let returned!: ReturnedThread
    client.events.mockImplementationOnce((_path: string, input: Turn) => {
      returned = {
        ...seeded({
          lastRequestId: input.clientRequestId,
          messages: [
            ...SEEDED_MESSAGES,
            COMPACTION_MARKER,
            {
              id: input.clientRequestId,
              role: 'user',
              createdAt: 't6',
              content: 'third',
            },
            {
              id: 'msg_third',
              role: 'assistant',
              createdAt: 't7',
              content: 'third answer',
              timeline: [
                { id: 'b3', type: 'content', content: 'third answer' },
              ],
            },
          ],
        }),
        // The record version that holds compaction markers.
        recordVersion: 2,
      }
      return deviceRun(SEEDED_ID, returned)()
    })
    client.events.mockImplementationOnce((_path: string, input: Turn) =>
      deviceRun(SEEDED_ID, {
        ...returned,
        lastRequestId: input.clientRequestId,
      })(),
    )
    const { result } = renderHook(() =>
      useThread(SEEDED_ID, null, { local: true }),
    )
    await waitFor(() => expect(result.current.chat.messages).toHaveLength(4))

    await act(() => result.current.send({ content: 'third' }))

    expect(await stored(SEEDED_ID)).toEqual(returned)
    expect(result.current.chat.messages.map(({ id }) => id)).toEqual([
      'u1',
      'a1',
      'u2',
      'a2',
      turn().clientRequestId,
      'msg_third',
    ])
    expect(Object.keys(result.current.compactions)).toEqual([
      turn().clientRequestId,
    ])

    await act(() => result.current.send({ content: 'fourth' }))

    expect(turn(1).thread).toEqual(returned)
  })

  it("sends an image's model copy, and keeps the picked file apart to show", async () => {
    signIn('alice')
    const bytes = new Uint8Array([137, 80, 78, 71])
    const original = btoa(String.fromCharCode(...bytes))
    const modelCopy = 'bW9kZWwtY29weQ=='
    const view: AttachmentDescriptor = {
      id: 'att_door',
      kind: 'image',
      fileName: 'door.png',
      mimeType: 'image/jpeg',
      size: 4,
      thumbnail: 'dGh1bWI=',
    }
    client.upload.mockResolvedValue({
      attachment: { ...view, base64: modelCopy },
    })
    client.events.mockImplementation((_path: string, input: Turn) =>
      deviceRun(
        input.threadId!,
        returnedThread(input.threadId!, {
          messages: [
            {
              id: input.clientRequestId,
              role: 'user',
              createdAt: 't1',
              content: 'What door?',
              attachments: [{ ...view, description: 'A red door' }],
            },
            {
              id: 'msg_answer',
              role: 'assistant',
              createdAt: 't2',
              content: 'A red one',
              timeline: [{ id: 'b1', type: 'content', content: 'A red one' }],
            },
          ],
        }),
      )(),
    )
    const first = renderHook(() => useThread())
    await waitFor(() => expect(first.result.current.model).toBe('test-model'))

    let uploaded!: AttachmentDescriptor
    await act(async () => {
      uploaded = await first.result.current.upload(
        new File([bytes], 'door.png', { type: 'image/png' }),
      )
    })
    expect(uploaded).toEqual({ ...view, base64: modelCopy })
    expect(client.upload).toHaveBeenCalledExactlyOnceWith(
      '/v1/attachments/upload',
      expect.any(File),
      {},
      expect.any(AbortSignal),
    )
    await act(() =>
      first.result.current.send({
        content: 'What door?',
        attachments: [uploaded],
      }),
    )
    const threadId = turn().threadId!
    expect(turn().attachments).toEqual([{ ...view, base64: modelCopy }])
    const kept = { ...view, description: 'A red door', base64: modelCopy }
    expect((await stored(threadId))?.messages[0].attachments).toEqual([kept])
    expect(await rawRows('attachmentOriginals')).toEqual([
      {
        chatId: threadId,
        attachmentId: 'att_door',
        base64: original,
        mimeType: 'image/png',
      },
    ])
    first.unmount()

    client.events.mockImplementation(
      deviceRun(threadId, returnedThread(threadId)),
    )
    const reloaded = renderHook(() =>
      useThread(threadId, null, { local: true }),
    )
    await waitFor(() =>
      expect(reloaded.result.current.chat.messages).toHaveLength(2),
    )
    const image = await reloaded.result.current.loadImage(
      reloaded.result.current.chat.messages[0].attachments![0],
    )
    expect(image.type).toBe('image/png')
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(bytes)

    await act(() => reloaded.result.current.send({ content: 'And now?' }))

    expect(turn(1).thread?.messages?.[0].attachments).toEqual([kept])
  })

  it('sends the stored chat with every image it holds', async () => {
    signIn('alice')
    const photos = ['p1', 'p2', 'p3', 'p4'].map((id): ThreadMessage => ({
      id,
      role: 'user',
      createdAt: 't1',
      content: 'Look',
      attachments: [
        {
          id: `att_${id}`,
          kind: 'image',
          fileName: `${id}.jpg`,
          mimeType: 'image/jpeg',
          size: 5,
          base64: btoa(id),
        },
      ],
    }))
    await localThreadStore('device').update(SEEDED_ID, () =>
      seeded({ messages: photos }),
    )
    client.events.mockImplementation(
      deviceRun(SEEDED_ID, recorded(seeded({ messages: photos }))),
    )
    const { result } = renderHook(() =>
      useThread(SEEDED_ID, null, { local: true }),
    )
    await waitFor(() => expect(result.current.chat.messages).toHaveLength(4))

    await act(() => result.current.send({ content: 'Which is best?' }))

    expect(turn().thread).toEqual(seeded({ messages: photos }))
  })

  it('keeps a message showing the image bytes the chat holds the same from render to render', async () => {
    signIn('alice')
    const photo: ThreadMessage = {
      id: 'p1',
      role: 'user',
      createdAt: 't1',
      content: 'Look',
      attachments: [
        {
          id: 'att_p1',
          kind: 'image',
          fileName: 'p1.jpg',
          mimeType: 'image/jpeg',
          size: 5,
          base64: btoa('p1'),
        },
      ],
    }
    await localThreadStore('device').update(SEEDED_ID, () =>
      seeded({ messages: [photo] }),
    )
    const { result, rerender } = renderHook(() =>
      useThread(SEEDED_ID, null, { local: true }),
    )
    await waitFor(() => expect(result.current.chat.messages).toHaveLength(1))
    const [shown] = result.current.chat.messages
    expect(shown.attachments?.[0].base64).toBe(btoa('p1'))

    rerender()

    expect(result.current.chat.messages[0]).toBe(shown)
  })

  it("shows an image's model copy when this device has no original, and deletes an original with its message", async () => {
    signIn('alice')
    const photo: AttachmentDescriptor = {
      id: 'att_photo',
      kind: 'image',
      fileName: 'photo.png',
      mimeType: 'image/jpeg',
      size: 5,
      thumbnail: 'dGh1bWI=',
      base64: 'bW9kZWw=',
    }
    const messages = SEEDED_MESSAGES.map((message) =>
      message.id === 'u2' ? { ...message, attachments: [photo] } : message,
    )
    await localThreadStore('device').update(SEEDED_ID, () =>
      seeded({ messages }),
    )
    const { result } = renderHook(() =>
      useThread(SEEDED_ID, null, { local: true }),
    )
    await waitFor(() => expect(result.current.chat.messages).toHaveLength(4))

    const image = await result.current.loadImage(
      result.current.chat.messages[2].attachments![0],
    )
    expect(image.type).toBe('image/jpeg')
    expect(await image.text()).toBe('model')

    await localThreadStore('device').update(
      SEEDED_ID,
      (thread) => thread,
      new Map([
        ['att_photo', { base64: 'b3JpZ2luYWw=', mimeType: 'image/png' }],
      ]),
    )
    expect(await rawRows('attachmentOriginals')).toHaveLength(1)
    client.post.mockResolvedValueOnce({
      thread: seeded({ messages: messages.filter((m) => m.id !== 'u2') }),
    })
    await act(() => result.current.deleteMessage(2))

    expect(await rawRows('attachmentOriginals')).toEqual([])
  })

  it('upgrades a chat the previous client stored through the harness, and sends it upgraded', async () => {
    signIn('alice')
    await indexedDBStorage.saveChat({
      id: SEEDED_ID,
      title: 'Cats',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      isLocalOnly: true,
      messages: [
        {
          role: 'user',
          content: 'Look at this',
          timestamp: new Date('2026-01-01T00:00:01.000Z'),
          imageData: [{ base64: 'aW1n', mimeType: 'image/jpeg' }],
        },
        {
          role: 'assistant',
          content: 'A cat',
          timestamp: new Date('2026-01-01T00:00:02.000Z'),
        },
      ],
    })
    const upgraded = returnedThread(SEEDED_ID, {
      title: 'Cats',
      titleState: 'generated',
      messages: [
        {
          id: `${SEEDED_ID}-message-0`,
          role: 'user',
          createdAt: '2026-01-01T00:00:01Z',
          content: 'Look at this',
          attachments: [
            {
              id: `${SEEDED_ID}-message-0-attachment-0`,
              kind: 'image',
              fileName: 'image-0',
              mimeType: 'image/jpeg',
              size: 3,
              base64: 'aW1n',
            },
          ],
        },
        {
          id: `${SEEDED_ID}-message-1`,
          role: 'assistant',
          createdAt: '2026-01-01T00:00:02Z',
          content: 'A cat',
          timeline: [
            {
              id: `${SEEDED_ID}-message-1-content`,
              type: 'content',
              content: 'A cat',
            },
          ],
        },
      ],
    })
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/upgrade') return { threads: [upgraded] }
      throw new Error(`Unexpected ${path}`)
    })
    client.events.mockImplementation(deviceRun(SEEDED_ID, upgraded))
    const { result } = renderHook(() =>
      useThread(SEEDED_ID, null, { local: true }),
    )

    await waitFor(() =>
      expect(result.current.chat.messages.map((m) => m.content)).toEqual([
        'Look at this',
        'A cat',
      ]),
    )
    expect(client.post).toHaveBeenCalledExactlyOnceWith(
      '/v1/threads/upgrade',
      {
        threads: [
          expect.objectContaining({
            id: SEEDED_ID,
            title: 'Cats',
            messages: [
              expect.objectContaining({
                content: 'Look at this',
                imageData: [{ base64: 'aW1n', mimeType: 'image/jpeg' }],
              }),
              expect.objectContaining({ content: 'A cat' }),
            ],
          }),
        ],
      },
      expect.any(AbortSignal),
    )

    await act(() => result.current.send({ content: 'Sure?' }))

    expect(turn().thread).toEqual(upgraded)
  })

  it('says when the chats on this device cannot be read, and lists them on a retry', async () => {
    signIn('alice')
    await localThreadStore('device').update(SEEDED_ID, () => seeded())
    const summaries = vi
      .spyOn(indexedDBStorage, 'getChatSummaries')
      .mockRejectedValue(new Error('The database is unavailable'))
    const { result } = renderHook(() => useThread())

    await waitFor(() =>
      expect(result.current.localChatListError).toBe(
        'The chats on this device could not be read.',
      ),
    )
    expect(result.current.chats).toEqual([])
    summaries.mockRestore()

    act(() => result.current.retryLocalChatList())

    await waitFor(() =>
      expect(result.current.chats.map((chat) => chat.id)).toEqual([SEEDED_ID]),
    )
    expect(result.current.localChatListError).toBeNull()
  })

  it("keeps showing the messages before a run's window", async () => {
    signIn('alice')
    await localThreadStore('device').update(SEEDED_ID, () => seeded())
    const [, , u2, a2] = SEEDED_MESSAGES
    const question = {
      id: 'u3',
      role: 'user' as const,
      createdAt: 't5',
      content: 'third',
    }
    client.events.mockImplementation(
      frames(
        {
          type: 'RUN_STARTED',
          threadId: SEEDED_ID,
          runId: 'run-1',
          instance: 'instance-1',
        },
        {
          type: 'MESSAGES_SNAPSHOT',
          messages: [u2, a2, question] as Message[],
          hasOlder: true,
        },
        finished(
          SEEDED_ID,
          recorded(seeded({ messages: [...SEEDED_MESSAGES, question] })),
        ),
      ),
    )
    const { result } = renderHook(() =>
      useThread(SEEDED_ID, null, { local: true }),
    )
    await waitFor(() => expect(result.current.chat.messages).toHaveLength(4))
    await act(() => result.current.send({ content: 'third' }))

    expect(result.current.chat.messages.map((m) => m.id)).toEqual([
      'u1',
      'a1',
      'u2',
      'a2',
      'u3',
    ])
    expect(result.current.hasOlder).toBe(false)
    expect(client.post).not.toHaveBeenCalled()
  })

  it("shows the messages before a run's window from the copy on this device", async () => {
    signIn('alice')
    await localThreadStore('device').update(SEEDED_ID, () => seeded())
    const question = {
      id: 'u3',
      role: 'user' as const,
      createdAt: 't5',
      content: 'third',
    }
    client.events.mockImplementation(
      frames(
        {
          type: 'RUN_STARTED',
          threadId: SEEDED_ID,
          runId: 'run-1',
          instance: 'instance-1',
        },
        {
          type: 'MESSAGES_SNAPSHOT',
          messages: [question] as Message[],
          hasOlder: true,
        },
        finished(
          SEEDED_ID,
          recorded(seeded({ messages: [...SEEDED_MESSAGES, question] })),
        ),
      ),
    )
    const { result } = renderHook(() =>
      useThread(SEEDED_ID, null, { local: true }),
    )
    await waitFor(() => expect(result.current.chat.messages).toHaveLength(4))
    await act(() => result.current.send({ content: 'third' }))
    expect(result.current.chat.messages.map((m) => m.id)).toEqual(['u3'])
    expect(result.current.hasOlder).toBe(true)

    await act(() => result.current.older())

    expect(result.current.chat.messages.map((m) => m.id)).toEqual([
      'u1',
      'a1',
      'u2',
      'a2',
      'u3',
    ])
    expect(result.current.hasOlder).toBe(false)
    expect(client.post).not.toHaveBeenCalled()
  })

  it('cancels and removes queued turns without sending a key', async () => {
    signIn('alice')
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    client.events.mockImplementation(async function* (
      _path: string,
      input: Turn,
    ) {
      yield {
        id: 0,
        event: {
          type: 'RUN_STARTED',
          threadId: input.threadId!,
          runId: 'run-1',
          instance: 'instance-1',
        },
      }
      await held
      yield {
        id: 1,
        event: {
          type: 'RUN_FINISHED',
          threadId: input.threadId!,
          runId: 'run-1',
          metadata: { cancelled: true },
        },
      }
    })
    client.post.mockImplementation(async (path: string) => {
      if (['/v1/threads/cancel', '/v1/threads/queue/remove'].includes(path))
        return {}
      throw new Error(`Unexpected ${path}`)
    })
    const { result } = renderHook(() => useThread())
    let sending!: Promise<boolean | undefined> | undefined
    act(() => {
      sending = result.current.send({ content: 'Long task' })
    })
    await waitFor(() => expect(result.current.status).toBe('streaming'))
    const threadId = turn().threadId!

    await act(() => result.current.cancel())
    await act(() => result.current.removeQueued('queued-1'))

    expect(client.post.mock.calls).toEqual([
      [
        '/v1/threads/cancel',
        { threadId, runId: 'run-1' },
        expect.any(AbortSignal),
      ],
      [
        '/v1/threads/queue/remove',
        { threadId, queueId: 'queued-1' },
        expect.any(AbortSignal),
      ],
    ])
    await act(async () => {
      release()
      await sending
    })
  })
})

describe('stored local chat changes', () => {
  const PHOTO: AttachmentDescriptor = {
    id: 'att_photo',
    kind: 'image',
    fileName: 'photo.png',
    mimeType: 'image/png',
    size: 5,
    thumbnail: 'dGh1bWI=',
    base64: 'cGhvdG8=',
  }
  const withPhoto = () =>
    seeded({
      messages: SEEDED_MESSAGES.map((message) =>
        message.id === 'u2' ? { ...message, attachments: [PHOTO] } : message,
      ),
    })
  async function openSeeded() {
    signIn('alice')
    await localThreadStore('device').update(SEEDED_ID, withPhoto)
    const hook = renderHook(() => useThread(SEEDED_ID, null, { local: true }))
    await waitFor(() =>
      expect(hook.result.current.chat.messages).toHaveLength(4),
    )
    return hook
  }

  // The harness's answer to a change of the chat this device sent, which
  // leaves image bytes out.
  const withoutBytes = (thread: StoredThread): StoredThread => ({
    ...thread,
    messages: thread.messages.map((message) =>
      message.attachments
        ? {
            ...message,
            attachments: message.attachments.map(
              ({ base64: _, ...attachment }) => attachment,
            ),
          }
        : message,
    ),
  })

  it('renames a chat through the harness and stores the chat it returns', async () => {
    const { result } = await openSeeded()
    const renamed = {
      ...withPhoto(),
      title: 'Front doors',
      titleState: 'manual' as const,
      updatedAt: '2026-04-01T09:06:00Z',
    }
    client.post.mockResolvedValueOnce({ thread: withoutBytes(renamed) })

    await act(() => result.current.update(SEEDED_ID, { title: 'Front doors' }))

    expect(client.post).toHaveBeenCalledExactlyOnceWith(
      '/v1/threads/update',
      {
        id: SEEDED_ID,
        title: 'Front doors',
        profile: PROFILE,
        local: true,
        thread: withPhoto(),
      },
      expect.any(AbortSignal),
    )
    expect(await stored(SEEDED_ID)).toEqual(renamed)
    expect(result.current.chat.title).toBe('Front doors')
  })

  it('applies a change to the reply that finished while the harness made it', async () => {
    const { result } = await openSeeded()
    const replied = seeded({
      lastRequestId: 'request-1',
      messages: [
        ...withPhoto().messages,
        { id: 'u3', role: 'user', createdAt: 't5', content: 'third' },
      ],
    })
    let answer!: (value: unknown) => void
    client.post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )

    let renaming!: Promise<unknown>
    act(() => {
      renaming = result.current.update(SEEDED_ID, { title: 'Front doors' })
    })
    await waitFor(() => expect(client.post).toHaveBeenCalledTimes(1))
    await localThreadStore('device').update(SEEDED_ID, () => replied)
    await act(async () => {
      answer({
        thread: withoutBytes({
          ...withPhoto(),
          title: 'Front doors',
          titleState: 'manual',
        }),
      })
      await renaming
    })

    expect(client.post).toHaveBeenCalledExactlyOnceWith(
      '/v1/threads/update',
      {
        id: SEEDED_ID,
        title: 'Front doors',
        profile: PROFILE,
        local: true,
        thread: withPhoto(),
      },
      expect.any(AbortSignal),
    )
    expect(await stored(SEEDED_ID)).toEqual({
      ...replied,
      title: 'Front doors',
      titleState: 'manual',
    })
  })

  it('forks a chat through the harness, which names the fork', async () => {
    const { result } = await openSeeded()
    const FORK_ID = '8233746420000_2d5f8b63-0a3c-4f8e-9e2d-6c7d8e9f0a11'
    const [u1, a1, u2] = withPhoto().messages
    const fork = storedThread(FORK_ID, {
      title: 'Doors (fork)',
      titleState: 'manual',
      messages: [u1, a1, u2],
    })
    client.post.mockResolvedValueOnce({ thread: withoutBytes(fork) })

    let forkId: string | null = null
    await act(async () => {
      forkId = await result.current.fork(2)
    })

    expect(client.post).toHaveBeenCalledExactlyOnceWith(
      '/v1/threads/fork',
      {
        threadId: SEEDED_ID,
        messageId: 'u2',
        local: true,
        thread: withPhoto(),
      },
      expect.any(AbortSignal),
    )
    expect(forkId).toBe(FORK_ID)
    expect(await stored(FORK_ID)).toEqual(fork)
    expect(await stored(SEEDED_ID)).toEqual(withPhoto())
    expect(result.current.chat.id).toBe(FORK_ID)
    expect(result.current.chat.isLocalOnly).toBe(true)
  })

  it('deletes a chat from the device, and tells the harness without a key', async () => {
    const { result } = await openSeeded()
    // A harness out of reach leaves the chat deleted.
    client.post.mockRejectedValue(new TypeError('Failed to fetch'))

    await act(() => result.current.remove(SEEDED_ID))

    expect(await stored(SEEDED_ID)).toBeNull()
    expect(result.current.chat.id).toBe('')
    expect(client.post).toHaveBeenCalledExactlyOnceWith(
      '/v1/threads/delete',
      { id: SEEDED_ID, local: true },
      expect.any(AbortSignal),
    )
  })

  it('deletes every chat from the device, and tells the harness without a key', async () => {
    const { result } = await openSeeded()
    // A harness out of reach for the notice leaves the chats deleted.
    client.post.mockImplementation(async (_path, body) => {
      if ((body as { local?: boolean }).local)
        throw new TypeError('Failed to fetch')
      return { deleted: 1 }
    })

    await act(async () => {
      await result.current.removeAll()
    })

    expect(await stored(SEEDED_ID)).toBeNull()
    expect(client.post).toHaveBeenLastCalledWith(
      '/v1/threads/delete-all',
      { local: true },
      expect.any(AbortSignal),
    )
  })

  it('asks about a local chat with its thread instead of a key', async () => {
    const { result } = await openSeeded()

    const context = await result.current.askContext()

    expect(context).toEqual({
      threadId: SEEDED_ID,
      local: true,
      thread: withPhoto(),
      profile: PROFILE,
    })
  })

  it('shares a local chat from its copy without image bytes or a key', async () => {
    const { result } = await openSeeded()
    client.post.mockResolvedValue({ url: 'https://chat.tinfoil.sh/share/x' })

    let url = ''
    await act(async () => {
      url = await result.current.share(SEEDED_ID)
    })

    expect(url).toBe('https://chat.tinfoil.sh/share/x')
    const { base64: _, ...thumbnailOnly } = PHOTO
    expect(client.post).toHaveBeenCalledExactlyOnceWith(
      '/v1/threads/share',
      {
        local: true,
        threadId: SEEDED_ID,
        thread: seeded({
          messages: SEEDED_MESSAGES.map((message) =>
            message.id === 'u2'
              ? { ...message, attachments: [thumbnailOnly] }
              : message,
          ),
        }),
      },
      expect.any(AbortSignal),
    )
    // The stored copy keeps its bytes.
    expect(await stored(SEEDED_ID)).toEqual(withPhoto())
  })

  it('shares the page text of a document stored without extracted text', async () => {
    signIn('alice')
    const page = (number: number, text: string) => ({
      page: number,
      text,
      image: 'cGFnZQ==',
      is_scanned: true,
    })
    await localThreadStore('device').update(SEEDED_ID, () =>
      seeded({
        messages: [
          {
            id: 'u1',
            role: 'user',
            createdAt: 't1',
            content: 'Read this',
            attachments: [
              {
                id: 'att_scan',
                kind: 'document',
                fileName: 'scan.pdf',
                mimeType: 'application/pdf',
                size: 9,
                pages: [page(1, 'First page'), page(2, 'Second page')],
              },
            ],
          },
        ],
      }),
    )
    const { result } = renderHook(() =>
      useThread(SEEDED_ID, null, { local: true }),
    )
    await waitFor(() => expect(result.current.chat.messages).toHaveLength(1))
    client.post.mockResolvedValueOnce({
      url: 'https://chat.tinfoil.sh/share/x',
    })

    await act(async () => {
      await result.current.share(SEEDED_ID)
    })

    const [path, input] = client.post.mock.calls[0]
    expect(path).toBe('/v1/threads/share')
    expect(input.thread.messages[0].attachments).toEqual([
      {
        id: 'att_scan',
        kind: 'document',
        fileName: 'scan.pdf',
        mimeType: 'application/pdf',
        size: 9,
        textContent: 'First page\n\nSecond page',
      },
    ])
  })
})

describe('a compacted chat the harness takes from its latest compaction marker', () => {
  const question = (id: string, createdAt: string, content: string) =>
    ({ id, role: 'user', createdAt, content }) satisfies ThreadMessage
  const reply = (id: string, createdAt: string, content: string) =>
    ({
      id,
      role: 'assistant',
      createdAt,
      content,
      timeline: [{ id: `${id}_content_0`, type: 'content', content }],
    }) satisfies ThreadMessage
  const U3 = question('u3', 't6', 'third')
  const A3 = reply('a3', 't7', 'third answer')
  const U4 = question('u4', 't8', 'fourth')
  const A4 = reply('a4', 't9', 'fourth answer')
  const U5 = question('u5', 't10', 'fifth')
  const A5 = reply('a5', 't11', 'fifth answer')
  // The messages the marker's summary covers, and the chat from it on.
  const EARLIER = SEEDED_MESSAGES
  const LATER = [COMPACTION_MARKER, U3, A3, U4, A4]
  // The record version that holds compaction markers.
  const compacted = (messages: ThreadMessage[] = [...EARLIER, ...LATER]) => ({
    ...seeded({ messages }),
    recordVersion: 2,
  })
  const ids = (messages: readonly { id?: string }[] = []) =>
    messages.map(({ id }) => id)

  async function storeCompacted(later = LATER, earlier = EARLIER) {
    signInTo({
      userId: 'alice',
      locked: true,
      session: {
        ...testSession,
        features: { ...testSession.features, partialThread: true },
      },
      profile: PROFILE,
    })
    await localThreadStore('device').update(SEEDED_ID, () =>
      compacted([...earlier, ...later]),
    )
  }
  async function openCompacted(later = LATER, earlier = EARLIER) {
    await storeCompacted(later, earlier)
    const hook = renderHook(() => useThread(SEEDED_ID, null, { local: true }))
    await waitFor(() =>
      expect(hook.result.current.chat.messages).toHaveLength(
        earlier.length + later.length - 1,
      ),
    )
    return hook
  }

  it('sends a turn the chat from that marker on, and stores what its run returns after the earlier messages', async () => {
    const { result } = await openCompacted()
    let returned!: ReturnedThread
    client.events.mockImplementationOnce((_path: string, input: Turn) => {
      returned = {
        ...compacted([...LATER, { ...U5, id: input.clientRequestId }, A5]),
        lastRequestId: input.clientRequestId,
      }
      return deviceRun(SEEDED_ID, returned)()
    })

    await act(() => result.current.send({ content: 'fifth' }))

    expect(turn().thread).toEqual(compacted(LATER))
    expect(await stored(SEEDED_ID)).toEqual({
      ...returned,
      messages: [...EARLIER, ...returned.messages],
    })
    expect(ids(result.current.chat.messages)).toEqual([
      ...ids(EARLIER),
      'u3',
      'a3',
      'u4',
      'a4',
      turn().clientRequestId,
      'a5',
    ])
  })

  it('stores a run it rejoins after a reload after the earlier messages', async () => {
    await storeCompacted()
    sessionStorage.setItem(
      'harness-run:alice',
      JSON.stringify({
        threadId: SEEDED_ID,
        runId: 'run-a5',
        instance: 'instance-1',
        temporary: false,
        local: true,
      }),
    )
    const returned = compacted([...LATER, U5, A5])
    client.events.mockImplementationOnce(
      frames(
        {
          type: 'RUN_STARTED',
          threadId: SEEDED_ID,
          runId: 'run-a5',
          instance: 'instance-1',
        },
        {
          type: 'MESSAGES_SNAPSHOT',
          messages: [...LATER, U5] as Message[],
          hasOlder: false,
        },
        {
          type: 'TEXT_MESSAGE_CHUNK',
          messageId: 'a5',
          role: 'assistant',
          delta: 'fifth answer',
          timestamp: 't11',
        },
        { ...finished(SEEDED_ID, returned), runId: 'run-a5' },
      ),
    )

    const { result } = renderHook(() =>
      useThread(SEEDED_ID, null, { local: true }),
    )

    await waitFor(async () =>
      expect(await stored(SEEDED_ID)).toEqual({
        ...returned,
        messages: [...EARLIER, ...returned.messages],
      }),
    )
    expect(client.events.mock.calls[0].slice(0, 2)).toEqual([
      '/v1/threads/follow',
      { threadId: SEEDED_ID, runId: 'run-a5' },
    ])
    await waitFor(() =>
      expect(ids(result.current.chat.messages)).toEqual([
        ...ids(EARLIER),
        'u3',
        'a3',
        'u4',
        'a4',
        'u5',
        'a5',
      ]),
    )
  })

  it('keeps the earlier messages when its copy lost the marker while the run went', async () => {
    const { result } = await openCompacted()
    client.events.mockImplementationOnce(async function* (
      _path: string,
      input: Turn,
    ) {
      const asked = { ...U5, id: input.clientRequestId }
      yield {
        id: 0,
        event: {
          type: 'RUN_STARTED',
          threadId: SEEDED_ID,
          runId: 'run-1',
          instance: 'instance-1',
        },
      }
      yield {
        id: 1,
        event: {
          type: 'MESSAGES_SNAPSHOT',
          messages: [...LATER, asked] as Message[],
          hasOlder: false,
        },
      }
      // As when a reply the marker covers was deleted, which drops the
      // marker with it.
      await localThreadStore('device').update(
        SEEDED_ID,
        (thread) =>
          thread && {
            ...thread,
            messages: thread.messages.filter(
              ({ id }) => id !== 'a1' && id !== COMPACTION_MARKER.id,
            ),
          },
      )
      yield {
        id: 2,
        event: finished(SEEDED_ID, compacted([...LATER, asked, A5])),
      }
    })

    await act(() => result.current.send({ content: 'fifth' }))

    expect(ids((await stored(SEEDED_ID))?.messages)).toEqual([
      'u1',
      'u2',
      'a2',
      ...ids(LATER),
      turn().clientRequestId,
      'a5',
    ])
  })

  // The harness reads the exchange before the question a turn answers, so
  // a turn leaves out the earlier messages only when an earlier question
  // follows the marker too.
  it.each([
    {
      turn: 'the first question after a compaction',
      send: (thread: ReturnType<typeof useThread>) =>
        thread.send({ content: 'fourth' }),
      later: [COMPACTION_MARKER, U3, A3],
      sent: [COMPACTION_MARKER, U3, A3],
    },
    {
      turn: 'an edit of a question the marker covers',
      send: (thread: ReturnType<typeof useThread>) =>
        thread.send({ kind: 'edit', messageId: 'u2', content: 'edited' }),
      later: LATER,
      sent: [...EARLIER, ...LATER],
    },
    {
      turn: 'a regeneration of the first reply after the marker',
      send: (thread: ReturnType<typeof useThread>) => thread.regenerate(5),
      later: LATER,
      sent: [...EARLIER, ...LATER],
    },
    {
      turn: 'a regeneration of a later reply',
      send: (thread: ReturnType<typeof useThread>) => thread.regenerate(7),
      later: LATER,
      sent: LATER,
    },
    {
      turn: 'a retry of a later reply',
      send: (thread: ReturnType<typeof useThread>) =>
        thread.send({ kind: 'retry' }),
      later: LATER,
      sent: LATER,
    },
    {
      turn: 'a retry of the first reply after the marker',
      send: (thread: ReturnType<typeof useThread>) =>
        thread.send({ kind: 'retry' }),
      later: [COMPACTION_MARKER, U3, A3],
      sent: [...EARLIER, COMPACTION_MARKER, U3, A3],
    },
  ])('sends $turn the messages the harness reads', async (row) => {
    const { result } = await openCompacted(row.later)
    client.events.mockImplementationOnce(
      deviceRun(SEEDED_ID, compacted([...EARLIER, ...row.later])),
    )

    await act(async () => {
      await row.send(result.current)
    })

    expect(ids(turn().thread?.messages)).toEqual(ids(row.sent))
  })

  // A question also sends the answers the user gave to a questions widget
  // since a message last sent them, which the harness reads only where it is
  // sent the widget.
  it.each([
    {
      widget: 'answers no message has sent',
      written: { q1: 'By train' },
      lastSent: undefined,
      whole: true,
    },
    {
      widget: 'the answers a later question sent',
      written: { q1: 'By train' },
      lastSent: 'By train',
      whole: false,
    },
    {
      widget: 'no answers',
      written: undefined,
      lastSent: undefined,
      whole: false,
    },
  ])(
    'sends a turn the chat whole only while the marker covers a questions widget with $widget',
    async ({ written, lastSent, whole }) => {
      const earlier = EARLIER.map((message) =>
        message.id === 'a1'
          ? {
              ...message,
              timeline: [
                ...(message.timeline ?? []),
                {
                  id: 'quiz',
                  toolCallId: 'quiz',
                  type: 'tool_call' as const,
                  name: 'render_questions',
                  arguments:
                    '{"questions":[{"id":"q1","prompt":"How do you travel?","selection":"single","freeText":true,"options":[{"id":"a","label":"By car"}]}]}',
                  complete: true,
                  ...(written ? { written } : {}),
                },
              ],
            }
          : message,
      )
      const later = lastSent
        ? LATER.map((message) =>
            message.id === 'u4'
              ? {
                  ...message,
                  answers: [
                    {
                      toolCallId: 'quiz',
                      questions: [
                        {
                          id: 'q1',
                          prompt: 'How do you travel?',
                          answered: true,
                          selected: [],
                          written: lastSent,
                        },
                      ],
                    },
                  ],
                }
              : message,
          )
        : LATER
      const { result } = await openCompacted(later, earlier)
      client.events.mockImplementationOnce(
        deviceRun(SEEDED_ID, compacted([...earlier, ...later])),
      )

      await act(() => result.current.send({ content: 'fifth' }))

      expect(ids(turn().thread?.messages)).toEqual(
        ids(whole ? [...earlier, ...later] : later),
      )
    },
  )

  it('changes its settings from that marker on, and stores the answer after the earlier messages', async () => {
    const { result } = await openCompacted()
    const renamed = {
      ...compacted(LATER),
      title: 'Front doors',
      titleState: 'manual' as const,
    }
    client.post.mockResolvedValueOnce({ thread: renamed })

    await act(() => result.current.update(SEEDED_ID, { title: 'Front doors' }))

    expect(client.post).toHaveBeenCalledExactlyOnceWith(
      '/v1/threads/update',
      {
        id: SEEDED_ID,
        title: 'Front doors',
        profile: PROFILE,
        local: true,
        thread: compacted(LATER),
      },
      expect.any(AbortSignal),
    )
    expect(await stored(SEEDED_ID)).toEqual({
      ...renamed,
      messages: [...EARLIER, ...LATER],
    })
  })

  it('sends a change of its messages the whole chat', async () => {
    const { result } = await openCompacted()
    const left = [...EARLIER, ...LATER.filter(({ id }) => id !== 'a4')]
    client.post.mockResolvedValueOnce({ thread: compacted(left) })

    await act(() => result.current.deleteMessage(7))

    expect(client.post).toHaveBeenCalledExactlyOnceWith(
      '/v1/threads/messages/delete',
      {
        threadId: SEEDED_ID,
        messageId: 'a4',
        local: true,
        thread: compacted(),
      },
      expect.any(AbortSignal),
    )
    expect(await stored(SEEDED_ID)).toEqual(compacted(left))
  })

  it.each([
    {
      widget: 'the first reply after the marker',
      messageId: 'a3',
      sent: LATER,
    },
    {
      widget: 'a reply the marker covers',
      messageId: 'a1',
      sent: [...EARLIER, ...LATER],
    },
  ])(
    'saves the answers to a widget of $widget with the messages that hold it',
    async ({ messageId, sent }) => {
      const { result } = await openCompacted()
      client.post.mockResolvedValueOnce({ thread: compacted(sent) })

      await act(() =>
        result.current.answerQuestions(messageId, 'quiz', {
          answers: { q1: ['a'] },
        }),
      )

      expect(client.post).toHaveBeenCalledExactlyOnceWith(
        '/v1/threads/messages/answer',
        {
          threadId: SEEDED_ID,
          messageId,
          toolCallId: 'quiz',
          answers: { q1: ['a'] },
          local: true,
          thread: compacted(sent),
        },
        expect.any(AbortSignal),
      )
      expect(await stored(SEEDED_ID)).toEqual(compacted())
    },
  )

  it.each([
    {
      message: 'the first reply after the marker',
      messageId: 'a3',
      sent: LATER,
    },
    {
      message: 'a reply the marker covers',
      messageId: 'a1',
      sent: [...EARLIER, ...LATER],
    },
  ])(
    'reads $message aloud from the messages that hold it, and asks about the chat from the marker on',
    async ({ messageId, sent }) => {
      const { result } = await openCompacted()
      client.stream.mockResolvedValueOnce(new Response('audio'))

      await result.current.speak(messageId, new AbortController().signal)

      expect(client.stream).toHaveBeenCalledExactlyOnceWith(
        '/v1/speech',
        expect.objectContaining({
          threadId: SEEDED_ID,
          messageId,
          thread: compacted(sent),
        }),
        expect.any(AbortSignal),
      )
      expect(await result.current.askContext()).toEqual({
        threadId: SEEDED_ID,
        local: true,
        thread: compacted(LATER),
        profile: PROFILE,
      })
    },
  )
})

describe('signed-out chats', () => {
  it('reopens a guest conversation at its local URL without the original browser session', async () => {
    await localThreadStore('device').add(seeded())
    signIn(null)
    const messages: ThreadMessage[] = [
      { id: 'msg_q', role: 'user', createdAt: 't1', content: 'Hello?' },
      {
        id: 'msg_a',
        role: 'assistant',
        createdAt: 't2',
        content: 'Hi',
        timeline: [{ id: 'b1', type: 'content', content: 'Hi' }],
      },
    ]
    client.events.mockImplementation((_path: string, input: Turn) =>
      deviceRun(
        input.threadId!,
        returnedThread(input.threadId!, { messages }),
      )(),
    )
    const { result, unmount } = renderHook(() => useThread())
    await waitFor(() => expect(result.current.model).toBe('test-model'))

    await act(() => result.current.send({ content: 'Hello?' }))

    expect(turn()).toMatchObject({ local: true, content: 'Hello?' })
    expect(turn()).not.toHaveProperty('key')
    const id = turn().threadId!
    unmount()
    sessionStorage.clear()
    signIn(null)
    const reopened = renderHook(() => useThread(id, null, { local: true }))
    await waitFor(() =>
      expect(
        reopened.result.current.chat.messages.map((m) => m.content),
      ).toEqual(['Hello?', 'Hi']),
    )
    expect(reopened.result.current.chats.map((chat) => chat.id)).toEqual([id])
    client.post.mockImplementation(async (path, input) => {
      if (path === '/v1/threads/delete-all' && input.local) return { ok: true }
      throw new Error(`Unexpected ${path}`)
    })
    await act(() => reopened.result.current.removeAll())
    expect(await localThreadStore('guest').get(id)).toBeNull()
    expect(await localThreadStore('device').get(SEEDED_ID)).toEqual(seeded())
  })
})

// The harness no longer has a run whose stream dropped, as once it ended
// longer ago than the harness keeps a device chat's reply to collect.
const runNotFound = async function* (): AsyncGenerator<Frame> {
  yield* []
  throw new HarnessError(
    {
      code: 'RUN_NOT_FOUND',
      message: 'The run is not running here',
      action: 'reload',
    },
    404,
  )
}
// The seeded chat as the harness shows it: a reply without its text.
const seededView = SEEDED_MESSAGES.map(({ content, ...message }): Message =>
  message.role === 'assistant' ? message : { ...message, content },
)

describe('chats on this device whose dropped run the harness no longer has', () => {
  const [, , , secondAnswer] = SEEDED_MESSAGES

  const reply = {
    name: 'a reply',
    start: (thread: ReturnType<typeof useThread>) =>
      thread.send({ content: 'third' }),
    runId: 'run-a3',
    streamed: (input: Turn): Frame['event'][] => [
      {
        type: 'RUN_STARTED',
        threadId: SEEDED_ID,
        runId: 'run-a3',
        instance: 'instance-1',
      },
      {
        type: 'MESSAGES_SNAPSHOT',
        messages: [
          ...seededView,
          {
            id: input.clientRequestId,
            role: 'user',
            createdAt: 't5',
            content: 'third',
          },
        ],
        hasOlder: false,
      },
      {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: 'a3',
        role: 'assistant',
        delta: 'Half an ',
        timestamp: 't6',
      },
      {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: 'a3',
        role: 'assistant',
        delta: 'answer',
      },
    ],
    shown: [
      'first',
      'first answer',
      'second',
      'second answer',
      'third',
      'Half an answer',
    ],
    // The message the turn sent, which the chat kept as it was sent.
    expected: (sent?: ThreadMessage): ThreadMessage[] => [
      ...SEEDED_MESSAGES,
      sent!,
      {
        id: 'a3',
        role: 'assistant',
        createdAt: 't6',
        content: 'Half an answer',
        timeline: [
          { id: 'a3_content_0', type: 'content', content: 'Half an answer' },
        ],
        isInterrupted: true,
      },
    ],
  }
  const continued = {
    name: 'what a continued reply streamed',
    start: (thread: ReturnType<typeof useThread>) => thread.continueReply(3),
    runId: 'run-a2',
    streamed: (): Frame['event'][] => [
      {
        type: 'RUN_STARTED',
        threadId: SEEDED_ID,
        runId: 'run-a2',
        instance: 'instance-1',
        messageId: 'a2',
      },
      { type: 'MESSAGES_SNAPSHOT', messages: seededView, hasOlder: false },
      {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: 'a2',
        role: 'assistant',
        delta: ', and more',
      },
    ],
    shown: ['first', 'first answer', 'second', 'second answer, and more'],
    expected: (): ThreadMessage[] => [
      ...SEEDED_MESSAGES.slice(0, 3),
      {
        ...secondAnswer,
        content: 'second answer, and more',
        timeline: [
          { id: 'b2', type: 'content', content: 'second answer, and more' },
        ],
        isInterrupted: true,
      },
    ],
  }

  it.each([
    { ...reply, account: 'alice', scope: 'device' as const },
    {
      ...reply,
      name: "a signed-out visitor's reply",
      account: null,
      scope: 'guest' as const,
    },
    { ...continued, account: 'alice', scope: 'device' as const },
  ])(
    'keeps and stores $name once the harness no longer has its dropped run',
    async ({ start, runId, streamed, shown, expected, account, scope }) => {
      signIn(account)
      await localThreadStore(scope).update(SEEDED_ID, () => seeded())
      client.events
        .mockImplementationOnce(async function* (_path: string, input: Turn) {
          for (const [id, event] of streamed(input).entries())
            yield { id, event }
          throw new TypeError('network error')
        })
        .mockImplementationOnce(runNotFound)
      const { result, unmount } = renderHook(() =>
        useThread(SEEDED_ID, null, { local: true }),
      )
      await waitFor(() => expect(result.current.chat.messages).toHaveLength(4))

      await act(() => start(result.current))

      expect(client.events.mock.calls[1].slice(0, 2)).toEqual([
        '/v1/threads/follow',
        {
          threadId: SEEDED_ID,
          runId,
          lastEventId: streamed(turn()).length - 1,
        },
      ])
      expect(result.current.chat.messages.map((m) => m.content)).toEqual(shown)
      expect(result.current.chat.messages.at(-1)).toMatchObject({
        isInterrupted: true,
      })
      expect(result.current.status).toBe('idle')
      expect(result.current.error).toBe('')
      const kept = await localThreadStore(scope).get(SEEDED_ID)
      const [sent] = kept!.messages.filter(
        (message) => message.id === turn().clientRequestId,
      )
      expect(kept).toEqual(
        seeded({
          ...(sent ? { updatedAt: sent.createdAt } : {}),
          messages: expected(sent),
        }),
      )
      if (sent)
        expect(sent).toEqual({
          id: turn().clientRequestId,
          role: 'user',
          createdAt: sent.createdAt,
          content: 'third',
        })

      // The chat opened again, as after a reload, shows the reply kept.
      unmount()
      const reopened = renderHook(() =>
        useThread(SEEDED_ID, null, { local: true }),
      )
      await waitFor(() =>
        expect(
          reopened.result.current.chat.messages.map((m) => m.content),
        ).toEqual(shown),
      )
      expect(reopened.result.current.chat.messages.at(-1)).toMatchObject({
        isInterrupted: true,
      })
    },
  )

  it('keeps a reply before the message another tab sent in its chat meanwhile', async () => {
    signIn('alice')
    await localThreadStore('device').update(SEEDED_ID, () => seeded())
    // Two tabs show the chat, each with runs of its own; this device keeps
    // the chat for both.
    const first = renderHook(() => useThread(SEEDED_ID, null, { local: true }))
    const second = renderHook(() => useThread(SEEDED_ID, null, { local: true }))
    await waitFor(() =>
      expect(first.result.current.chat.messages).toHaveLength(4),
    )
    await waitFor(() =>
      expect(second.result.current.chat.messages).toHaveLength(4),
    )
    let drop!: () => void
    const dropped = new Promise<void>((resolve) => {
      drop = resolve
    })
    let end!: () => void
    const ended = new Promise<void>((resolve) => {
      end = resolve
    })
    client.events
      .mockImplementationOnce(async function* (_path: string, input: Turn) {
        for (const [id, event] of reply.streamed(input).entries())
          yield { id, event }
        await dropped
        throw new TypeError('network error')
      })
      // The harness queues the other tab's turn behind the reply, and ends
      // it once the reply is lost.
      .mockImplementationOnce(async function* () {
        yield {
          id: 0,
          event: {
            type: 'STATE_DELTA',
            threadId: SEEDED_ID,
            runId: 'run-b',
            delta: [
              {
                op: 'add',
                path: '/queue/-',
                value: {
                  queueId: 'run-b',
                  kind: 'send',
                  content: 'fourth',
                  quote: null,
                  attachments: [],
                  createdAt: 't7',
                },
              },
            ],
          },
        }
        await ended
        yield {
          id: 1,
          event: {
            type: 'RUN_FINISHED',
            threadId: SEEDED_ID,
            runId: 'run-b',
            metadata: { cancelled: true },
          },
        }
      })
      .mockImplementationOnce(runNotFound)
    let sending!: Promise<boolean | undefined> | undefined
    act(() => {
      sending = first.result.current.send({ content: 'third' })
    })
    await waitFor(() =>
      expect(first.result.current.chat.messages.at(-1)?.content).toBe(
        'Half an answer',
      ),
    )
    let queuing!: Promise<boolean | undefined> | undefined
    act(() => {
      queuing = second.result.current.send({ content: 'fourth' })
    })
    const contents = async () =>
      (await stored(SEEDED_ID))!.messages.map(({ content }) => content)
    await waitFor(async () =>
      expect(await contents()).toEqual([
        'first',
        'first answer',
        'second',
        'second answer',
        'third',
        'fourth',
      ]),
    )

    drop()
    await act(() => sending)

    const kept = await stored(SEEDED_ID)
    const sentAt = (index: number) =>
      kept!.messages.find(({ id }) => id === turn(index).clientRequestId)!
        .createdAt
    const asked = (index: number, content: string): ThreadMessage => ({
      id: turn(index).clientRequestId,
      role: 'user',
      createdAt: sentAt(index),
      content,
    })
    expect(kept).toEqual(
      seeded({
        updatedAt: sentAt(1),
        messages: [...reply.expected(asked(0, 'third')), asked(1, 'fourth')],
      }),
    )
    expect(first.result.current.chat.messages.map((m) => m.content)).toEqual([
      'first',
      'first answer',
      'second',
      'second answer',
      'third',
      'Half an answer',
      'fourth',
    ])
    end()
    await act(() => queuing)
  })
})

describe('a chat on this device whose run fails asking for the stored chat', () => {
  it.each([
    { name: 'without returning the chat', returned: undefined },
    // The harness returns the chat, which this device fails to store.
    {
      name: 'returning a chat this device could not store',
      returned: recorded(seeded()),
    },
  ])(
    'keeps and stores what a continued reply streamed, $name',
    async ({ returned }) => {
      signIn('alice')
      const device = localThreadStore('device')
      await device.update(SEEDED_ID, () => seeded())
      if (returned) vi.spyOn(device, 'update').mockResolvedValueOnce(null)
      client.events.mockImplementationOnce(
        frames(
          {
            type: 'RUN_STARTED',
            threadId: SEEDED_ID,
            runId: 'run-a2',
            instance: 'instance-1',
            messageId: 'a2',
          },
          { type: 'MESSAGES_SNAPSHOT', messages: seededView, hasOlder: false },
          {
            type: 'TEXT_MESSAGE_CHUNK',
            messageId: 'a2',
            role: 'assistant',
            delta: ', and more',
          },
          // The run fails asking for the chat as stored.
          {
            type: 'RUN_ERROR',
            threadId: SEEDED_ID,
            runId: 'run-a2',
            code: 'REVISION_CONFLICT',
            message: 'The chat changed. Reload it to continue.',
            action: 'reload',
            ...(returned ? { metadata: { thread: returned } } : {}),
          },
        ),
      )
      const { result } = renderHook(() =>
        useThread(SEEDED_ID, null, { local: true }),
      )
      await waitFor(() => expect(result.current.chat.messages).toHaveLength(4))

      await act(() => result.current.continueReply(3))

      expect(result.current.chat.messages.map((m) => m.content)).toEqual([
        'first',
        'first answer',
        'second',
        'second answer, and more',
      ])
      expect(result.current.chat.messages.at(-1)).toMatchObject({
        isInterrupted: true,
      })
      expect(result.current.status).toBe('idle')
      expect(result.current.error).toBe('')
      expect(await stored(SEEDED_ID)).toEqual(
        seeded({
          messages: [
            ...SEEDED_MESSAGES.slice(0, 3),
            {
              ...SEEDED_MESSAGES[3],
              content: 'second answer, and more',
              timeline: [
                {
                  id: 'b2',
                  type: 'content',
                  content: 'second answer, and more',
                },
              ],
              isInterrupted: true,
            },
          ],
        }),
      )
    },
  )
})

// The harness runs a chat's turns one at a time, each from the thread the
// one before left, but each run streams on its own connection: a slow or
// dropped stream delivers its final event after a later run's.
describe('a chat on this device whose runs end out of order', () => {
  function gate() {
    let release!: () => void
    const promise = new Promise<void>((resolve) => {
      release = resolve
    })
    return { promise, release }
  }
  const replyId = (input: Turn) => `reply-${input.clientRequestId}`
  // The thread a turn's run leaves: the thread it went on from, then the
  // turn's message and the reply to it.
  const after = (
    input: Turn,
    before: readonly ThreadMessage[],
    answer: string,
  ) =>
    returnedThread(input.threadId!, {
      lastRequestId: input.clientRequestId,
      messages: [
        ...before,
        {
          id: input.clientRequestId,
          role: 'user',
          createdAt: 't1',
          content: input.content ?? '',
        },
        {
          id: replyId(input),
          role: 'assistant',
          createdAt: 't2',
          content: answer,
          timeline: [
            {
              id: `${replyId(input)}_content_0`,
              type: 'content',
              content: answer,
            },
          ],
        },
      ],
    })
  const started = (threadId: string, runId: string) =>
    ({
      type: 'RUN_STARTED',
      threadId,
      runId,
      instance: 'instance-1',
    }) satisfies Frame['event']
  const queued = (input: Turn, runId: string) =>
    ({
      type: 'STATE_DELTA',
      threadId: input.threadId!,
      runId,
      delta: [
        {
          op: 'add',
          path: '/queue/-',
          value: {
            queueId: runId,
            kind: 'send',
            content: input.content!,
            quote: null,
            attachments: [],
            createdAt: 't1',
          },
        },
      ],
    }) satisfies Frame['event']
  // A run that streams its reply, then ends once `ends` resolves.
  async function* answering(
    input: Turn,
    runId: string,
    thread: ReturnedThread,
    end: (thread: ReturnedThread, runId: string) => Frame['event'],
    ends: Promise<void> = Promise.resolve(),
  ): AsyncGenerator<Frame> {
    yield { id: 1, event: started(input.threadId!, runId) }
    yield {
      id: 2,
      event: {
        type: 'MESSAGES_SNAPSHOT',
        messages: thread.messages.slice(0, -1) as Message[],
        hasOlder: false,
      },
    }
    yield {
      id: 3,
      event: {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: replyId(input),
        role: 'assistant',
        delta: thread.messages.at(-1)!.content,
      },
    }
    await ends
    yield { id: 4, event: end(thread, runId) }
  }
  const finishedIn = (input: Turn) => (thread: ReturnedThread, runId: string) =>
    finished(input.threadId!, thread, runId)
  // A run that failed still returns the thread it leaves.
  const failedIn = (input: Turn) => (thread: ReturnedThread, runId: string) =>
    ({
      type: 'RUN_ERROR',
      threadId: input.threadId!,
      runId,
      code: 'MODEL_UNAVAILABLE',
      message: 'The model is unavailable.',
      action: 'retry',
      metadata: { thread },
    }) satisfies Frame['event']

  it.each([
    { name: 'an account', userId: 'alice', temporary: false, fails: false },
    {
      name: 'an account, whose earlier reply failed',
      userId: 'alice',
      temporary: false,
      fails: true,
    },
    {
      name: 'a signed-out visitor',
      userId: null,
      temporary: false,
      fails: false,
    },
    {
      name: 'a temporary chat',
      userId: 'alice',
      temporary: true,
      fails: false,
    },
  ])(
    'keeps the queued turn whose run ended first, and the next turn sends it, for $name',
    async ({ userId, temporary, fails }) => {
      signIn(userId)
      const firstEnds = gate()
      let first!: ReturnedThread
      let second!: ReturnedThread
      let edited!: ReturnedThread
      client.events
        .mockImplementationOnce((_path: string, input: Turn) => {
          first = after(input, [], 'first answer')
          return answering(
            input,
            'run-first',
            first,
            (fails ? failedIn : finishedIn)(input),
            firstEnds.promise,
          )
        })
        .mockImplementationOnce(async function* (_path: string, input: Turn) {
          second = after(input, first.messages, 'second answer')
          yield { id: 0, event: queued(input, 'run-second') }
          yield* answering(input, 'run-second', second, finishedIn(input))
        })
        .mockImplementationOnce((_path: string, input: Turn) => {
          edited = after(input, [], 'edited answer')
          return answering(input, 'run-edited', edited, finishedIn(input))
        })
        .mockImplementationOnce((_path: string, input: Turn) =>
          answering(
            input,
            'run-next',
            after(input, edited.messages, 'next answer'),
            finishedIn(input),
          ),
        )
      const { result } = renderHook(() => useThread())
      await waitFor(() => expect(result.current.model).toBe('test-model'))
      if (temporary) act(() => result.current.setTemporary(true))
      let sendingFirst: Promise<boolean> | undefined
      act(() => {
        sendingFirst = result.current.send({ content: 'first' })
      })
      await waitFor(() => expect(result.current.status).toBe('streaming'))
      // The queued turn's run went on from the first run's thread, and its
      // final event arrives first.
      await act(() => result.current.send({ content: 'second' }))

      await act(async () => {
        firstEnds.release()
        await sendingFirst
      })

      expect(result.current.chat.messages.map((m) => m.content)).toEqual([
        'first',
        'first answer',
        'second',
        'second answer',
      ])
      // The first run's end shows as it would, not as a failed save.
      expect(result.current.error).toBe(
        fails ? 'The model is unavailable.' : '',
      )
      await act(() =>
        result.current.send({
          kind: 'edit',
          messageId: turn(0).clientRequestId,
          content: 'first, edited',
        }),
      )
      expect(turn(2).thread).toEqual(second)
      // A later run's thread replaces the one before it, shorter or not.
      await act(() => result.current.send({ content: 'next' }))
      expect(turn(3).thread).toEqual(edited)
    },
  )

  it('keeps the turn queued first when the one sent ahead of it ends last', async () => {
    signIn('alice')
    const firstEnds = gate()
    const aheadStarts = gate()
    const aheadStarted = gate()
    const aheadEnds = gate()
    const behindStarts = gate()
    let first!: ReturnedThread
    let ahead!: ReturnedThread
    let behind!: ReturnedThread
    client.events
      .mockImplementationOnce((_path: string, input: Turn) => {
        first = after(input, [], 'first answer')
        return answering(
          input,
          'run-first',
          first,
          (thread, runId) => ({
            ...finished(input.threadId!, thread, runId),
            metadata: { thread, cancelled: true },
          }),
          firstEnds.promise,
        )
      })
      .mockImplementationOnce(async function* (_path: string, input: Turn) {
        yield { id: 0, event: queued(input, 'run-behind') }
        await behindStarts.promise
        behind = after(input, ahead.messages, 'second answer')
        yield* answering(input, 'run-behind', behind, finishedIn(input))
      })
      .mockImplementationOnce(async function* (_path: string, input: Turn) {
        yield { id: 0, event: queued(input, 'run-ahead') }
        await aheadStarts.promise
        ahead = after(input, first.messages, 'third answer')
        yield { id: 1, event: started(input.threadId!, 'run-ahead') }
        aheadStarted.release()
        await aheadEnds.promise
        yield { id: 2, event: finished(input.threadId!, ahead, 'run-ahead') }
      })
    const { result } = renderHook(() => useThread())
    await waitFor(() => expect(result.current.model).toBe('test-model'))
    const sending: (Promise<boolean> | undefined)[] = []
    act(() => {
      sending.push(result.current.send({ content: 'first' }))
    })
    await waitFor(() => expect(result.current.status).toBe('streaming'))
    act(() => {
      sending.push(result.current.send({ content: 'second' }))
    })
    // A device chat sends another turn once the harness listed this one.
    await waitFor(() =>
      expect(
        result.current.queue.filter(({ sending }) => !sending),
      ).toHaveLength(1),
    )
    act(() => {
      sending.push(result.current.send({ content: 'third' }))
    })
    await waitFor(() =>
      expect(result.current.queue.map((q) => q.text)).toEqual([
        'second',
        'third',
      ]),
    )
    const threadId = turn(0).threadId!
    client.post.mockImplementationOnce(async () => ({}))
    await act(() => result.current.sendQueued('run-ahead'))
    expect(client.post).toHaveBeenLastCalledWith(
      '/v1/threads/queue/send',
      { threadId, queueId: 'run-ahead' },
      expect.any(AbortSignal),
    )

    // The harness stops the reply and runs the turn sent ahead from its
    // thread, then the turn queued first from that one's.
    await act(async () => {
      firstEnds.release()
      await sending[0]
    })
    await act(async () => {
      aheadStarts.release()
      await aheadStarted.promise
    })
    await act(async () => {
      behindStarts.release()
      await sending[1]
    })
    expect(await stored(threadId)).toEqual(behind)
    await act(async () => {
      aheadEnds.release()
      await sending[2]
    })

    expect(await stored(threadId)).toEqual(behind)
  })

  it('keeps a rename made while a reply streams over the turn queued behind it', async () => {
    signIn('alice')
    const firstEnds = gate()
    const behindStarts = gate()
    let first!: ReturnedThread
    let behind!: ReturnedThread
    client.events
      .mockImplementationOnce((_path: string, input: Turn) => {
        first = after(input, [], 'first answer')
        return answering(
          input,
          'run-first',
          first,
          finishedIn(input),
          firstEnds.promise,
        )
      })
      .mockImplementationOnce(async function* (_path: string, input: Turn) {
        yield { id: 0, event: queued(input, 'run-behind') }
        await behindStarts.promise
        // The harness goes on from the reply's thread, which the rename
        // never reached.
        behind = after(input, first.messages, 'second answer')
        yield* answering(input, 'run-behind', behind, finishedIn(input))
      })
    const { result } = renderHook(() => useThread())
    await waitFor(() => expect(result.current.model).toBe('test-model'))
    const sending: (Promise<boolean> | undefined)[] = []
    act(() => {
      sending.push(result.current.send({ content: 'first' }))
    })
    await waitFor(() => expect(result.current.status).toBe('streaming'))
    const threadId = turn(0).threadId!
    client.post.mockImplementationOnce(
      async (_path: string, input: { thread: StoredThread }) => ({
        thread: { ...input.thread, title: 'Mine', titleState: 'manual' },
      }),
    )
    await act(() => result.current.update(threadId, { title: 'Mine' }))
    act(() => {
      sending.push(result.current.send({ content: 'second' }))
    })
    await waitFor(() =>
      expect(
        result.current.queue.filter(({ sending }) => !sending),
      ).toHaveLength(1),
    )

    await act(async () => {
      firstEnds.release()
      await sending[0]
    })
    await act(async () => {
      behindStarts.release()
      await sending[1]
    })

    expect(await stored(threadId)).toEqual({
      ...behind,
      title: 'Mine',
      titleState: 'manual',
    })
  })
})

describe('a chat on this device whose stream drops once another chat is open', () => {
  const OTHER_ID = '8233746419001_2d5f8b63-0a3c-4e8f-9e7d-6c7d8e9f0a11'
  const OTHER_MESSAGES: ThreadMessage[] = [
    { id: 'o1', role: 'user', createdAt: 't1', content: 'Elsewhere?' },
    {
      id: 'o2',
      role: 'assistant',
      createdAt: 't2',
      content: 'Elsewhere.',
      timeline: [{ id: 'ob', type: 'content', content: 'Elsewhere.' }],
    },
  ]
  // The run of the question the seeded chat sends, the last frame of which
  // streams after the stream dropped.
  const run = (input: Turn): Frame['event'][] => [
    {
      type: 'RUN_STARTED',
      threadId: SEEDED_ID,
      runId: 'run-a3',
      instance: 'instance-1',
    },
    {
      type: 'MESSAGES_SNAPSHOT',
      messages: [
        ...seededView,
        {
          id: input.clientRequestId,
          role: 'user',
          createdAt: 't5',
          content: 'third',
        },
      ],
      hasOlder: false,
    },
    {
      type: 'TEXT_MESSAGE_CHUNK',
      messageId: 'a3',
      role: 'assistant',
      delta: 'Half an ',
      timestamp: 't6',
    },
    {
      type: 'TEXT_MESSAGE_CHUNK',
      messageId: 'a3',
      role: 'assistant',
      delta: 'answer',
    },
    {
      type: 'TEXT_MESSAGE_CHUNK',
      messageId: 'a3',
      role: 'assistant',
      delta: '.',
    },
  ]
  // The frames of the run streamed before its stream drops.
  const DROPS_AFTER = 3
  const shownInOther = (thread: ReturnType<typeof useThread>) =>
    thread.chat.messages.map(({ id, content }) => [id, content])

  // Sends a question in the seeded chat, then opens the other chat; the
  // question's stream drops once `drop` is called, and the rejoins follow.
  async function sendThenLeave(
    ...rejoins: ((
      path: string,
      input: FollowRequest,
    ) => AsyncGenerator<Frame>)[]
  ) {
    signIn('alice')
    const device = localThreadStore('device')
    await device.update(SEEDED_ID, () => seeded())
    await device.update(OTHER_ID, () =>
      storedThread(OTHER_ID, { messages: OTHER_MESSAGES }),
    )
    let drop!: () => void
    const dropped = new Promise<void>((resolve) => {
      drop = resolve
    })
    client.events.mockImplementationOnce(async function* (
      _path: string,
      input: Turn,
    ) {
      for (const [id, event] of run(input).entries())
        if (id <= DROPS_AFTER) yield { id, event }
      await dropped
      throw new TypeError('network error')
    })
    for (const rejoin of rejoins) client.events.mockImplementationOnce(rejoin)
    const { result } = renderHook(() =>
      useThread(SEEDED_ID, null, { local: true }),
    )
    await waitFor(() => expect(result.current.chat.messages).toHaveLength(4))
    let sending!: Promise<boolean | undefined> | undefined
    act(() => {
      sending = result.current.send({ content: 'third' })
    })
    await waitFor(() =>
      expect(result.current.chat.messages.at(-1)?.content).toBe(
        'Half an answer',
      ),
    )
    await act(() => result.current.open(OTHER_ID, { local: true }))
    expect(shownInOther(result.current)).toEqual([
      ['o1', 'Elsewhere?'],
      ['o2', 'Elsewhere.'],
    ])
    return { result, drop, sending: () => sending }
  }

  it('finishes in its own chat when it is rejoined, leaving the open chat as it was', async () => {
    let returned!: ReturnedThread
    const { result, drop, sending } = await sendThenLeave(
      // The first attempt reaches nothing, and the next resumes the run
      // after the last frame applied.
      async function* () {
        yield* []
        throw new TypeError('network error')
      },
      async function* (_path, input) {
        returned = recorded(
          seeded({
            lastRequestId: turn().clientRequestId,
            messages: [
              ...SEEDED_MESSAGES,
              {
                id: turn().clientRequestId,
                role: 'user',
                createdAt: 't5',
                content: 'third',
              },
              {
                id: 'a3',
                role: 'assistant',
                createdAt: 't6',
                content: 'Half an answer.',
                timeline: [
                  {
                    id: 'a3_content_0',
                    type: 'content',
                    content: 'Half an answer.',
                  },
                ],
              },
            ],
          }),
        )
        const events = [...run(turn()), finished(SEEDED_ID, returned, 'run-a3')]
        for (const [id, event] of events.entries())
          if (id > (input.lastEventId ?? -1)) yield { id, event }
      },
    )
    fakeTimeouts()

    drop()
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(client.events).toHaveBeenCalledTimes(2)
    await act(() => vi.advanceTimersByTimeAsync(REJOIN_DELAYS_MS[1]))
    await act(() => sending())

    expect(result.current.chat.id).toBe(OTHER_ID)
    expect(shownInOther(result.current)).toEqual([
      ['o1', 'Elsewhere?'],
      ['o2', 'Elsewhere.'],
    ])
    expect(result.current.status).toBe('idle')
    expect(
      client.events.mock.calls.slice(1).map(([path, input]) => [path, input]),
    ).toEqual([
      [
        '/v1/threads/follow',
        { threadId: SEEDED_ID, runId: 'run-a3', lastEventId: DROPS_AFTER },
      ],
      [
        '/v1/threads/follow',
        { threadId: SEEDED_ID, runId: 'run-a3', lastEventId: DROPS_AFTER },
      ],
    ])
    expect(await stored(SEEDED_ID)).toEqual(returned)

    vi.useRealTimers()
    await act(() => result.current.open(SEEDED_ID, { local: true }))
    expect(result.current.chat.messages.map((m) => m.content)).toEqual([
      'first',
      'first answer',
      'second',
      'second answer',
      'third',
      'Half an answer.',
    ])
  })

  it('stores what it streamed in its own chat once the harness no longer has it', async () => {
    const { result, drop, sending } = await sendThenLeave(runNotFound)
    sessionStorage.setItem(
      'harness-run:alice',
      JSON.stringify({
        threadId: SEEDED_ID,
        runId: 'run-a3',
        instance: 'instance-1',
      }),
    )

    drop()
    await act(() => sending())

    expect(client.events.mock.calls[1].slice(0, 2)).toEqual([
      '/v1/threads/follow',
      { threadId: SEEDED_ID, runId: 'run-a3', lastEventId: DROPS_AFTER },
    ])
    expect(result.current.chat.id).toBe(OTHER_ID)
    expect(shownInOther(result.current)).toEqual([
      ['o1', 'Elsewhere?'],
      ['o2', 'Elsewhere.'],
    ])
    expect(result.current.status).toBe('idle')
    expect(result.current.error).toBe('')
    const kept = await stored(SEEDED_ID)
    const sent = kept!.messages.find(({ id }) => id === turn().clientRequestId)
    expect(kept).toEqual(
      seeded({
        updatedAt: sent!.createdAt,
        messages: [
          ...SEEDED_MESSAGES,
          {
            id: turn().clientRequestId,
            role: 'user',
            createdAt: sent!.createdAt,
            content: 'third',
          },
          {
            id: 'a3',
            role: 'assistant',
            createdAt: 't6',
            content: 'Half an answer',
            timeline: [
              {
                id: 'a3_content_0',
                type: 'content',
                content: 'Half an answer',
              },
            ],
            isInterrupted: true,
          },
        ],
      }),
    )
    // Reopening the chat no longer rejoins the run.
    expect(sessionStorage.getItem('harness-run:alice')).toBeNull()
  })
})

describe('temporary chats', () => {
  it.each([
    ['with cloud sync', 'alice', true],
    ['without cloud sync', 'alice', false],
    ['signed out', null, false],
  ] as const)(
    'run as chats on this device held in page memory %s',
    async (_mode, userId, cloud) => {
      signIn(userId, cloud)
      client.post.mockImplementation(async (path: string) => {
        if (path === '/v1/threads/list')
          return { threads: [], nextCursor: null }
        throw new Error(`Unexpected ${path}`)
      })
      const returned: ReturnedThread[] = []
      client.events.mockImplementation((_path: string, input: Turn) => {
        const thread = returnedThread(input.threadId!, {
          lastRequestId: input.clientRequestId,
          messages: [
            ...(returned.at(-1)?.messages ?? []),
            {
              id: input.clientRequestId,
              role: 'user',
              createdAt: 't1',
              content: input.content ?? '',
            },
            {
              id: `reply-${returned.length}`,
              role: 'assistant',
              createdAt: 't2',
              content: 'Noted',
              timeline: [{ id: 'b1', type: 'content', content: 'Noted' }],
            },
          ],
        })
        returned.push(thread)
        return deviceRun(input.threadId!, thread, `run-${returned.length}`)()
      })
      const { result } = renderHook(() => useThread())
      await waitFor(() => expect(result.current.model).toBe('test-model'))
      act(() => result.current.setTemporary(true))

      await act(() => result.current.send({ content: 'Off the record' }))
      await act(() => result.current.send({ content: 'Still off' }))

      expect(turn(1)).toEqual({
        clientRequestId: expect.any(String),
        threadId: turn().threadId,
        kind: 'send',
        widgets: ['render_chart'],
        options: {
          model: 'test-model',
          timezone: expect.any(String),
          cacheSecret: CACHE_SECRET,
        },
        content: 'Still off',
        local: true,
        thread: returned[0],
        profile: PROFILE,
      })
      expect(result.current.chat).toMatchObject({
        id: turn().threadId,
        isTemporary: true,
        isLocalOnly: false,
      })
      expect(result.current.chat.messages.map((m) => m.id)).toEqual(
        returned[1].messages.map((m) => m.id),
      )
      expect(result.current.chats).toEqual([])
      expect(await rawRows('chats')).toEqual([])
      expect(await localThreadStore('guest').list()).toEqual([])
      expect(sessionStorage.getItem('tinfoil-sync-session-chats')).toBeNull()
    },
  )
})

describe('the prompt cache secret', () => {
  const secretOf = (userId: string) =>
    localStorage.getItem(`${PROMPT_CACHE_SECRET_PREFIX}:${userId}`)

  it('is made once for an account on this browser and sent with every turn', async () => {
    const answer = (_path: string, input: Turn) =>
      deviceRun(
        input.threadId!,
        returnedThread(input.threadId!, {
          lastRequestId: input.clientRequestId,
        }),
        input.clientRequestId,
      )()
    signIn('alice')
    localStorage.removeItem(`${PROMPT_CACHE_SECRET_PREFIX}:alice`)
    client.events.mockImplementation(answer)
    const alice = renderHook(() => useThread())
    await waitFor(() => expect(alice.result.current.model).toBe('test-model'))

    await act(() => alice.result.current.send({ content: 'first' }))
    await act(() => alice.result.current.send({ content: 'second' }))

    const sent = turn().options?.cacheSecret
    expect(sent).toMatch(/^[0-9a-f]{64}$/)
    expect(turn(1).options?.cacheSecret).toBe(sent)
    expect(secretOf('alice')).toBe(sent)
    alice.unmount()

    signIn('bob')
    localStorage.removeItem(`${PROMPT_CACHE_SECRET_PREFIX}:bob`)
    client.events.mockImplementation(answer)
    const bob = renderHook(() => useThread())
    await waitFor(() => expect(bob.result.current.model).toBe('test-model'))

    await act(() => bob.result.current.send({ content: 'hello' }))

    const sentByBob = turn().options?.cacheSecret
    expect(sentByBob).toMatch(/^[0-9a-f]{64}$/)
    expect(sentByBob).not.toBe(sent)
    expect(secretOf('alice')).toBe(sent)
    bob.unmount()

    // A visitor's lasts the tab, leaving nothing in localStorage.
    signIn(null)
    sessionStorage.clear()
    client.events.mockImplementation(answer)
    const visitor = renderHook(() => useThread())
    await waitFor(() => expect(visitor.result.current.model).toBe('test-model'))

    await act(() => visitor.result.current.send({ content: 'hello' }))

    const sentByVisitor = turn().options?.cacheSecret
    expect(sentByVisitor).toMatch(/^[0-9a-f]{64}$/)
    expect(sentByVisitor).not.toBe(sent)
    expect(
      sessionStorage.getItem(`${PROMPT_CACHE_SECRET_PREFIX}:anonymous`),
    ).toBe(sentByVisitor)
    expect(
      localStorage.getItem(`${PROMPT_CACHE_SECRET_PREFIX}:anonymous`),
    ).toBeNull()
  })

  // The session of a harness whose profile keeps the secret, and of an older
  // one.
  const OLDER: Session = { ...testSession, widgets: ['render_chart'] }
  const KEEPS_SECRET: Session = {
    ...OLDER,
    features: { ...OLDER.features, promptCacheSecret: true },
  }
  // Secrets the account's other devices saved to its profile.
  const ACCOUNT_SECRET = 'fedcba9876543210'.repeat(4)
  const LATER_SECRET = '0f1e2d3c4b5a6978'.repeat(4)

  // The harness answers with its session and the profile it stores for the
  // account, and holds each update of the profile for the test to answer.
  function harnessStoring(
    profile: Record<string, unknown>,
    session: Session = KEEPS_SECRET,
  ) {
    const harness = {
      profile,
      merges: [] as unknown[],
      updates: [] as {
        input: unknown
        answer(stored: Record<string, unknown>): void
      }[],
    }
    client.post.mockImplementation(async (path: string, input: unknown) => {
      if (path === '/v1/session') return structuredClone(session)
      if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
      if (path === '/v1/profile/get') return harness.profile
      if (path === '/v1/profile/merge') {
        harness.merges.push(input)
        return harness.profile
      }
      if (path === '/v1/profile/update')
        return new Promise((resolve) => {
          const answer = (stored: Record<string, unknown>) => {
            harness.profile = stored
            resolve(stored)
          }
          harness.updates.push({ input, answer })
        })
      throw new Error(`Unexpected ${path}`)
    })
    return harness
  }

  // A stored chat's run, which ends at once.
  const storedRun = (_path: string, input: Turn) =>
    frames(
      {
        type: 'RUN_STARTED',
        threadId: input.threadId!,
        runId: input.clientRequestId,
        instance: 'instance-1',
      },
      {
        type: 'RUN_FINISHED',
        threadId: input.threadId!,
        runId: input.clientRequestId,
        metadata: {},
      },
    )()
  // A device chat's run, which returns the chat with nothing added.
  const deviceRunOf = (_path: string, input: Turn) =>
    deviceRun(
      input.threadId!,
      returnedThread(input.threadId!, { lastRequestId: input.clientRequestId }),
      input.clientRequestId,
    )()

  // Sends a turn in a new chat, and returns it as the harness received it.
  async function sendTurn(content: string, { temporary = false } = {}) {
    const sent = client.events.mock.calls.length
    const { result, unmount } = renderHook(() => useThread())
    await waitFor(() => expect(result.current.model).toBe('test-model'))
    if (temporary) act(() => result.current.setTemporary(true))
    await act(() => result.current.send({ content }))
    unmount()
    expect(client.events).toHaveBeenCalledTimes(sent + 1)
    return turn(sent)
  }

  it("is the one the account's stored profile holds, as each read returns it, while cloud sync is on", async () => {
    const api = signInTo({ cloud: true, session: OLDER })
    const harness = harnessStoring({
      nickname: 'Sam',
      promptCacheSecret: ACCOUNT_SECRET,
    })
    client.events.mockImplementation(storedRun)
    await act(() => api.refresh())

    expect(await sendTurn('first')).toEqual({
      clientRequestId: expect.any(String),
      threadId: expect.stringMatching(REVERSE_ID),
      key: KEY,
      kind: 'send',
      content: 'first',
      widgets: ['render_chart'],
      options: {
        model: 'test-model',
        timezone: expect.any(String),
        cacheSecret: ACCOUNT_SECRET,
      },
    })

    // Another device saved a secret since.
    harness.profile = { nickname: 'Sam', promptCacheSecret: LATER_SECRET }
    await act(() => api.refreshProfile())

    expect((await sendTurn('second')).options?.cacheSecret).toBe(LATER_SECRET)
    expect(harness.updates).toEqual([])
    expect(secretOf('alice')).toBe(CACHE_SECRET)

    // Without cloud sync this device keeps the account's settings, and
    // sends its own secret again.
    localStorage.setItem(SETTINGS_CLOUD_SYNC_ENABLED, 'false')
    await act(() => api.storageModeChanged())
    client.events.mockImplementation(deviceRunOf)

    expect(getView().profile).toEqual(harness.profile)
    expect((await sendTurn('third')).options?.cacheSecret).toBe(CACHE_SECRET)
  })

  it('is saved from this browser to a stored profile without one, and sent meanwhile', async () => {
    // The session read before the profile tells what the harness keeps.
    const api = signInTo({ cloud: true, session: OLDER })
    const harness = harnessStoring({ nickname: 'Sam' })
    client.events.mockImplementation(storedRun)

    await act(() => api.refresh())

    await waitFor(() => expect(harness.updates).toHaveLength(1))
    expect(harness.updates[0].input).toEqual({
      key: KEY,
      patch: { promptCacheSecret: CACHE_SECRET },
    })
    expect((await sendTurn('while saving')).options?.cacheSecret).toBe(
      CACHE_SECRET,
    )

    const saved = { nickname: 'Sam', promptCacheSecret: CACHE_SECRET }
    await act(async () => harness.updates[0].answer(saved))

    expect(getView().profile).toEqual(saved)
    expect((await sendTurn('once saved')).options?.cacheSecret).toBe(
      CACHE_SECRET,
    )

    // A profile that holds one is left as it is.
    await act(() => api.refreshProfile())
    expect((await sendTurn('later')).options?.cacheSecret).toBe(CACHE_SECRET)
    expect(harness.updates).toHaveLength(1)
    expect(secretOf('alice')).toBe(CACHE_SECRET)
  })

  it("stays this browser's own with a harness that does not keep it", async () => {
    // The harness that answers is older than the one this page last read its
    // session from.
    const api = signInTo({ cloud: true, session: KEEPS_SECRET })
    const harness = harnessStoring({ nickname: 'Sam' }, OLDER)
    client.events.mockImplementation(storedRun)

    await act(() => api.refresh())

    expect((await sendTurn('hello')).options?.cacheSecret).toBe(CACHE_SECRET)
    expect(harness.updates).toEqual([])
    expect(getView().profile).toEqual({ nickname: 'Sam' })
  })

  it("stays this browser's own when the profile's has another form", async () => {
    // An older harness keeps a field it does not name as it was saved.
    const api = signInTo({ cloud: true, session: OLDER })
    const harness = harnessStoring({}, OLDER)
    client.events.mockImplementation(storedRun)

    for (const malformed of [
      ACCOUNT_SECRET.toUpperCase(),
      `${ACCOUNT_SECRET}00`,
      ACCOUNT_SECRET.slice(2),
    ]) {
      harness.profile = { promptCacheSecret: malformed }
      await act(() => api.refreshProfile())
      expect(getView().profile).toEqual({ promptCacheSecret: malformed })

      expect((await sendTurn('hello')).options?.cacheSecret).toBe(CACHE_SECRET)
    }
  })

  it('is saved to no profile without cloud sync, and to the account’s once sync is turned on', async () => {
    const settings = { nickname: 'Sam' }
    localStorage.setItem(USER_PREFS_LOCAL_PROFILE, JSON.stringify(settings))
    localStorage.setItem(USER_PREFS_LOCAL_PROFILE_UPGRADED, 'true')
    const api = signInTo({ session: OLDER })
    const harness = harnessStoring(settings)
    client.events.mockImplementation(deviceRunOf)
    await act(() => api.refresh())

    const sent = await sendTurn('on this device')

    expect(sent.options?.cacheSecret).toBe(CACHE_SECRET)
    expect(sent.profile).toEqual(settings)
    expect(JSON.parse(localStorage.getItem(USER_PREFS_LOCAL_PROFILE)!)).toEqual(
      settings,
    )
    expect(harness).toMatchObject({ merges: [], updates: [] })

    localStorage.setItem(SETTINGS_CLOUD_SYNC_ENABLED, 'true')
    await act(() => api.storageModeChanged())

    await waitFor(() => expect(harness.updates).toHaveLength(1))
    expect(harness.merges).toEqual([
      { key: KEY, profile: settings, changedFields: [] },
    ])
    expect(harness.updates[0].input).toEqual({
      key: KEY,
      patch: { promptCacheSecret: CACHE_SECRET },
    })
  })

  it("stays this browser's own while the account's key is locked", async () => {
    const kept = { nickname: 'Sam', promptCacheSecret: ACCOUNT_SECRET }
    const api = signInTo({ cloud: true, session: OLDER })
    harnessStoring(kept)
    client.events.mockImplementation(deviceRunOf)
    await act(() => api.refresh())
    expect(
      (await sendTurn('unlocked', { temporary: true })).options?.cacheSecret,
    ).toBe(ACCOUNT_SECRET)

    // The key is locked, so this device shows the profile it kept.
    vi.mocked(api.key).mockRestore()
    client.post.mockClear()
    await act(async () => {
      api.invalidateKey()
      await api.refreshProfile()
    })
    expect(getView()).toMatchObject({
      profile: kept,
      keyLocked: true,
      profileReady: false,
    })

    const sent = await sendTurn('locked', { temporary: true })

    expect(sent.options?.cacheSecret).toBe(CACHE_SECRET)
    expect(client.post).not.toHaveBeenCalled()
  })

  it("stays a visitor's own for the tab, and is saved to no profile", async () => {
    const api = signInTo({ userId: null, session: OLDER })
    const harness = harnessStoring({})
    client.events.mockImplementation(deviceRunOf)
    await act(() => api.refresh())

    const sent = await sendTurn('hello')

    expect(sent.options?.cacheSecret).toBe(CACHE_SECRET)
    expect(
      sessionStorage.getItem(`${PROMPT_CACHE_SECRET_PREFIX}:anonymous`),
    ).toBe(CACHE_SECRET)
    expect(secretOf('anonymous')).toBeNull()
    expect(sent.profile).toEqual({})
    expect(localStorage.getItem(USER_PREFS_LOCAL_PROFILE)).toBeNull()
    expect(harness).toMatchObject({ merges: [], updates: [] })
  })
})

describe('cloud chats', () => {
  it('still send the content key and no transcript when cloud sync is on', async () => {
    signIn('alice', true)
    client.post.mockImplementation(async (path: string) =>
      path === '/v1/threads/list' ? { threads: [], nextCursor: null } : {},
    )
    client.events.mockImplementation(
      frames(
        {
          type: 'RUN_STARTED',
          threadId: 'cloud-thread',
          runId: 'run-1',
          instance: 'instance-1',
        },
        {
          type: 'RUN_FINISHED',
          threadId: 'cloud-thread',
          runId: 'run-1',
          metadata: {},
        },
      ),
    )
    const { result } = renderHook(() => useThread(null, 'project-1'))
    await waitFor(() => expect(result.current.model).toBe('test-model'))

    await act(() => result.current.send({ content: 'Stored question' }))

    expect(turn()).toMatchObject({
      key: KEY,
      projectId: 'project-1',
      content: 'Stored question',
    })
    expect(turn()).not.toHaveProperty('local')
    expect(turn()).not.toHaveProperty('thread')
    expect(result.current.chat.isLocalOnly).toBe(false)
    expect(await localThreadStore('device').list()).toEqual([])
  })

  it('name a new chat and send again after its first message was refused', async () => {
    signIn('alice', true)
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
      throw new Error(`Unexpected ${path}`)
    })
    client.events
      .mockImplementationOnce(async function* () {
        throw new HarnessError(
          {
            code: 'RATE_LIMITED',
            message: 'Chat access is busy',
            action: 'retry',
          },
          429,
        )
      })
      .mockImplementationOnce((_path: string, input: Turn) =>
        frames(
          {
            type: 'RUN_STARTED',
            threadId: input.threadId!,
            runId: 'run-1',
            instance: 'instance-1',
          },
          {
            type: 'RUN_FINISHED',
            threadId: input.threadId!,
            runId: 'run-1',
            metadata: {},
          },
        )(),
      )
    const { result } = renderHook(() => useThread(null, 'project-1'))
    await waitFor(() => expect(result.current.model).toBe('test-model'))

    await act(() => result.current.send({ content: 'First try' }))

    const threadId = turn().threadId
    expect(threadId).toMatch(REVERSE_ID)
    expect(result.current.chat).toMatchObject({
      id: threadId,
      pendingSave: true,
    })
    expect(result.current.chat.messages).toEqual([
      expect.objectContaining({
        id: turn().clientRequestId,
        role: 'user',
        content: 'First try',
      }),
    ])
    expect(result.current.error).toBe('Chat access is busy')

    await act(() => result.current.send({ content: 'Second try' }))

    expect(client.events).toHaveBeenCalledTimes(2)
    expect(turn(1)).toMatchObject({
      threadId,
      projectId: 'project-1',
      content: 'Second try',
    })
    expect(turn(1).clientRequestId).not.toBe(turn().clientRequestId)
    expect(result.current.chat).toMatchObject({
      id: threadId,
      pendingSave: false,
    })
  })

  describe('whose stream drops mid-reply', () => {
    const stored = summary('cloud-thread', 'Stored')
    const question = {
      id: 'u1',
      role: 'user' as const,
      createdAt: 't1',
      content: 'Question',
    }
    const started: Frame['event'][] = [
      {
        type: 'RUN_STARTED',
        threadId: stored.id,
        runId: 'run-1',
        instance: 'instance-1',
      },
      { type: 'MESSAGES_SNAPSHOT', messages: [question], hasOlder: false },
      {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: 'a1',
        role: 'assistant',
        delta: 'Hel',
      },
    ]
    function dropsAfter(events: Frame['event'][]) {
      return async function* () {
        for (const [id, event] of events.entries()) yield { id, event }
        throw new TypeError('network error')
      }
    }
    async function openStored(answer = 'Hello') {
      signIn('alice', true)
      client.post.mockImplementation(async (path: string) => {
        if (path === '/v1/threads/list')
          return { threads: [], nextCursor: null }
        if (path === '/v1/threads/get')
          return {
            ...stored,
            messages: [
              question,
              {
                id: 'a1',
                role: 'assistant',
                createdAt: 't2',
                timeline: [{ id: 'b1', type: 'content', content: answer }],
              },
            ],
            hasOlder: false,
          }
        throw new Error(`Unexpected ${path}`)
      })
      const hook = renderHook(() => useThread(stored.id))
      await waitFor(() =>
        expect(hook.result.current).toMatchObject({
          chat: { id: stored.id },
          loading: false,
        }),
      )
      return hook
    }

    it('rejoin their run after the last frame they applied', async () => {
      const { result } = await openStored()
      const run: Frame['event'][] = [
        ...started,
        {
          type: 'TEXT_MESSAGE_CHUNK',
          messageId: 'a1',
          role: 'assistant',
          delta: 'lo',
        },
        {
          type: 'RUN_FINISHED',
          threadId: stored.id,
          runId: 'run-1',
          metadata: {},
        },
      ]
      client.events
        .mockImplementationOnce(dropsAfter(started))
        // The harness resumes the run after the frame named.
        .mockImplementationOnce(async function* (_path, input: FollowRequest) {
          for (const [id, event] of run.entries())
            if (id > (input.lastEventId ?? -1)) yield { id, event }
        })

      await act(() => result.current.send({ content: 'Question' }))

      expect(client.events.mock.calls[1]).toEqual([
        '/v1/threads/follow',
        { key: KEY, threadId: stored.id, runId: 'run-1', lastEventId: 2 },
        expect.any(AbortSignal),
      ])
      expect(result.current.chat.messages.map((m) => m.content)).toEqual([
        'Question',
        'Hello',
      ])
      expect(result.current.status).toBe('idle')
      expect(result.current.error).toBe('')
    })

    it('wait longer before each attempt to rejoin, until the harness answers again', async () => {
      const { result } = await openStored()
      const run: Frame['event'][] = [
        ...started,
        {
          type: 'TEXT_MESSAGE_CHUNK',
          messageId: 'a1',
          role: 'assistant',
          delta: 'lo',
        },
        {
          type: 'TEXT_MESSAGE_CHUNK',
          messageId: 'a1',
          role: 'assistant',
          delta: '!',
        },
        {
          type: 'RUN_FINISHED',
          threadId: stored.id,
          runId: 'run-1',
          metadata: {},
        },
      ]
      // The harness resumes the run after the frame named, up to a frame,
      // then the connection drops unless the run ended.
      const resumesUpTo = (last: number) =>
        async function* (_path: string, input: FollowRequest) {
          for (const [id, event] of run.entries())
            if (id > (input.lastEventId ?? -1) && id <= last)
              yield { id, event }
          if (last < run.length - 1) throw new TypeError('network error')
        }
      client.events
        .mockImplementationOnce(dropsAfter(started))
        .mockImplementationOnce(dropsAfter([]))
        // A request that does not reach the harness is tried again too.
        .mockImplementationOnce(async function* () {
          yield* []
          throw new HarnessError({
            code: 'CONNECTION',
            action: 'retry',
            message: 'The chat service could not be reached.',
          })
        })
        .mockImplementationOnce(dropsAfter([]))
        .mockImplementationOnce(resumesUpTo(3))
        .mockImplementationOnce(resumesUpTo(run.length - 1))
      fakeTimeouts()

      let sent: Promise<unknown> | undefined
      act(() => {
        sent = result.current.send({ content: 'Question' })
      })
      // The first attempt goes at once, and each one after waits longer.
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(client.events).toHaveBeenCalledTimes(2)
      await act(() => vi.advanceTimersByTimeAsync(999))
      expect(client.events).toHaveBeenCalledTimes(2)
      await act(() => vi.advanceTimersByTimeAsync(1))
      expect(client.events).toHaveBeenCalledTimes(3)
      await act(() => vi.advanceTimersByTimeAsync(1_999))
      expect(client.events).toHaveBeenCalledTimes(3)
      await act(() => vi.advanceTimersByTimeAsync(1))
      expect(client.events).toHaveBeenCalledTimes(4)
      // The attempt that streams a frame before it drops starts the waits
      // over, so the next one goes at once.
      await act(() => vi.advanceTimersByTimeAsync(4_000))
      await act(() => sent)

      expect(
        client.events.mock.calls
          .slice(1)
          .map(([path, input]) => [path, (input as FollowRequest).lastEventId]),
      ).toEqual([
        ['/v1/threads/follow', 2],
        ['/v1/threads/follow', 2],
        ['/v1/threads/follow', 2],
        ['/v1/threads/follow', 2],
        ['/v1/threads/follow', 3],
      ])
      expect(result.current.chat.messages.map((m) => m.content)).toEqual([
        'Question',
        'Hello!',
      ])
      expect(result.current.status).toBe('idle')
      expect(result.current.error).toBe('')
    })

    it('stop rejoining their run once the chat is left', async () => {
      const { result } = await openStored()
      client.events
        .mockImplementationOnce(dropsAfter(started))
        .mockImplementation(dropsAfter([]))
      fakeTimeouts()

      let sent: Promise<unknown> | undefined
      act(() => {
        sent = result.current.send({ content: 'Question' })
      })
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(client.events).toHaveBeenCalledTimes(2)
      act(() => result.current.newChat())
      await passRejoinWaits()
      await act(() => sent)

      expect(client.events).toHaveBeenCalledTimes(2)
    })

    it('stop streaming when they cannot rejoin, and show the chat once the run is gone', async () => {
      const { result } = await openStored('Hello, from storage')
      client.events
        .mockImplementationOnce(dropsAfter(started))
        .mockImplementation(dropsAfter([]))
      fakeTimeouts()

      let sent: Promise<unknown> | undefined
      act(() => {
        sent = result.current.send({ content: 'Question' })
      })
      await passRejoinWaits()
      await act(() => sent)

      expect(client.events).toHaveBeenCalledTimes(1 + REJOIN_DELAYS_MS.length)
      expect(result.current.running).toBe(false)
      expect(result.current.status).toBe('error')
      expect(result.current.errorDetail).toEqual({
        code: 'STREAM_INTERRUPTED',
        action: 'retry',
        message: 'The connection closed. Reconnect to continue.',
      })
      client.events.mockImplementationOnce(async function* () {
        throw new HarnessError(
          {
            code: 'RUN_NOT_FOUND',
            message: 'The run is not running here',
            action: 'reload',
          },
          404,
        )
      })

      await act(() => result.current.retry())

      expect(client.events.mock.calls[2].slice(0, 2)).toEqual([
        '/v1/threads/follow',
        { key: KEY, threadId: stored.id, runId: 'run-1', lastEventId: 2 },
      ])
      expect(result.current.chat.messages.map((m) => m.content)).toEqual([
        'Question',
        'Hello, from storage',
      ])
      expect(result.current.status).toBe('idle')
      expect(result.current.error).toBe('')
    })

    it.each([
      {
        name: 'holds the reply they streamed',
        copy: [
          question,
          {
            id: 'a1',
            role: 'assistant',
            createdAt: 't2',
            timeline: [{ id: 'b1', type: 'content', content: 'Hello' }],
          },
        ],
        shown: ['Question', 'Hello'],
      },
      {
        name: 'lacks the reply they streamed',
        copy: [question],
        shown: ['Question'],
      },
    ])(
      'show the stored chat, which $name, once the harness no longer has their run',
      async ({ copy, shown }) => {
        const { result } = await openStored()
        client.post.mockImplementation(async (path: string) => {
          if (path === '/v1/threads/list')
            return { threads: [], nextCursor: null }
          if (path === '/v1/threads/get')
            return { ...stored, messages: copy, hasOlder: false }
          throw new Error(`Unexpected ${path}`)
        })
        client.events
          .mockImplementationOnce(dropsAfter(started))
          .mockImplementationOnce(runNotFound)

        await act(() => result.current.send({ content: 'Question' }))

        expect(client.events.mock.calls[1].slice(0, 2)).toEqual([
          '/v1/threads/follow',
          { key: KEY, threadId: stored.id, runId: 'run-1', lastEventId: 2 },
        ])
        expect(
          result.current.chat.messages.map(({ content, isInterrupted }) => ({
            content,
            isInterrupted,
          })),
        ).toEqual(
          shown.map((content) => ({ content, isInterrupted: undefined })),
        )
        expect(result.current.status).toBe('idle')
        expect(result.current.error).toBe('')
        // Only the harness stores a chat in the cloud.
        expect(
          client.post.mock.calls
            .map(([path]) => path)
            .filter((path) => path !== '/v1/threads/list'),
        ).toEqual(['/v1/threads/get', '/v1/threads/get'])
      },
    )
  })

  it('show as stored, without an error, once the harness no longer has their run', async () => {
    signIn('alice', true)
    const stored = summary('cloud-thread', 'Stored')
    const question = {
      id: 'u1',
      role: 'user',
      createdAt: 't1',
      content: 'Question',
    }
    const answer = {
      id: 'a1',
      role: 'assistant',
      createdAt: 't2',
      timeline: [{ id: 'b1', type: 'content', content: 'Committed answer' }],
    }
    const reads = [
      {
        ...stored,
        activeRun: {
          runId: 'run-1',
          expiresAt: '2026-05-01T10:10:00Z',
          instance: 'instance-2',
        },
        messages: [question],
        hasOlder: false,
      },
      { ...stored, messages: [question, answer], hasOlder: false },
    ]
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
      if (path === '/v1/threads/get') return reads.shift()
      throw new Error(`Unexpected ${path}`)
    })
    client.events.mockImplementationOnce(async function* () {
      throw new HarnessError(
        {
          code: 'RUN_NOT_FOUND',
          message: 'The run is not running here',
          action: 'reload',
        },
        404,
      )
    })

    const { result } = renderHook(() => useThread(stored.id))

    await waitFor(() =>
      expect(result.current.chat.messages.map((m) => m.content)).toEqual([
        'Question',
        'Committed answer',
      ]),
    )
    expect(client.events.mock.calls[0].slice(0, 2)).toEqual([
      '/v1/threads/follow',
      { key: KEY, threadId: stored.id, runId: 'run-1' },
    ])
    // The follow goes to the instance the chat's running hint names.
    expect(client.locate).toHaveBeenCalledExactlyOnceWith(
      stored.id,
      'instance-2',
    )
    expect(client.locate.mock.invocationCallOrder[0]).toBeLessThan(
      client.events.mock.invocationCallOrder[0],
    )
    expect(result.current.error).toBe('')
    expect(result.current.status).toBe('idle')
  })

  it('keep the title the user gave a chat over its run followed again from the start', async () => {
    signIn('alice', true)
    const renamed = {
      ...summary('cloud-thread', 'Mine'),
      titleState: 'manual' as const,
    }
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/list')
        return { threads: [renamed], nextCursor: null }
      if (path === '/v1/threads/get')
        return {
          ...renamed,
          activeRun: {
            runId: 'run-1',
            expiresAt: '2026-05-01T10:10:00Z',
            instance: 'instance-1',
          },
          messages: [
            { id: 'u1', role: 'user', createdAt: 't1', content: 'Question' },
          ],
          hasOlder: false,
        }
      throw new Error(`Unexpected ${path}`)
    })
    // The run replays from its start, when the chat had other titles.
    const replayed = new Promise<void>(() => {})
    client.events.mockImplementationOnce(async function* () {
      yield {
        id: 0,
        event: {
          type: 'RUN_STARTED',
          threadId: 'cloud-thread',
          runId: 'run-1',
          instance: 'instance-1',
        },
      }
      yield {
        id: 1,
        event: {
          type: 'STATE_SNAPSHOT',
          snapshot: {
            thread: summary('cloud-thread', 'Before'),
            queue: [],
            rateLimit: { kind: null },
          },
        },
      }
      yield {
        id: 2,
        event: {
          type: 'STATE_DELTA',
          delta: [{ op: 'replace', path: '/thread/title', value: 'Generated' }],
        },
      }
      await replayed
    })

    const { result } = renderHook(() => useThread('cloud-thread'))

    await waitFor(() => expect(result.current.status).toBe('streaming'))
    await waitFor(() => expect(client.events).toHaveBeenCalledOnce())
    expect(result.current.chat).toMatchObject({
      title: 'Mine',
      titleState: 'manual',
    })
    expect(
      result.current.chats.map(({ id, title }) => ({ id, title })),
    ).toEqual([{ id: 'cloud-thread', title: 'Mine' }])
  })

  it('keep the chat list when a chat opens from its link', async () => {
    signIn('alice', true)
    const listed = [summary('cloud-a', 'First'), summary('cloud-b', 'Second')]
    let releaseList!: () => void
    const listing = new Promise<void>((resolve) => {
      releaseList = resolve
    })
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/list') {
        await listing
        return { threads: listed, nextCursor: null }
      }
      if (path === '/v1/threads/get')
        return { ...listed[0], messages: [], hasOlder: false }
      throw new Error(`Unexpected ${path}`)
    })
    const { result } = renderHook(() => useThread('cloud-a'))
    await waitFor(() =>
      expect(result.current).toMatchObject({
        chat: { id: 'cloud-a' },
        loading: false,
      }),
    )

    await act(async () => {
      releaseList()
      await listing
    })

    await waitFor(() =>
      expect(result.current.chats.map((chat) => chat.id)).toEqual([
        'cloud-a',
        'cloud-b',
      ]),
    )
  })

  it('list the open chat as active while its run streams', async () => {
    signIn('alice', true)
    const stored = summary('cloud-thread', 'Stored')
    client.post.mockImplementation(async (path: string) =>
      path === '/v1/threads/list'
        ? { threads: [stored], nextCursor: null }
        : path === '/v1/threads/get'
          ? { ...stored, messages: [], hasOlder: false }
          : {},
    )
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    client.events.mockImplementation(async function* () {
      yield {
        id: 0,
        event: {
          type: 'RUN_STARTED',
          threadId: stored.id,
          runId: 'run-1',
          instance: 'instance-1',
        },
      }
      await held
      yield {
        id: 1,
        event: {
          type: 'RUN_FINISHED',
          threadId: stored.id,
          runId: 'run-1',
          metadata: {},
        },
      }
    })
    const { result } = renderHook(() => useThread())
    const listed = () =>
      result.current.chats.find((chat) => chat.id === stored.id)
    await waitFor(() => expect(listed()).toMatchObject({ activeRun: null }))
    await act(() => result.current.open(stored.id))
    expect(result.current.chat.id).toBe(stored.id)

    let sending: Promise<unknown> | undefined
    act(() => {
      sending = result.current.send({ content: 'More' })
    })
    await waitFor(() =>
      expect(listed()?.activeRun).toMatchObject({ runId: 'run-1' }),
    )
    await act(async () => {
      release()
      await sending
    })
    expect(listed()?.activeRun).toBeNull()
  })

  it('keep streaming a reply when another action fails', async () => {
    signIn('alice', true)
    const stored = summary('cloud-thread', 'Stored')
    const refusal = new HarnessError(
      {
        code: 'UPSTREAM_REFUSED',
        message: 'The chat could not be renamed',
        action: 'retry',
      },
      502,
    )
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/list')
        return { threads: [stored], nextCursor: null }
      if (path === '/v1/threads/get')
        return { ...stored, messages: [], hasOlder: false }
      if (path === '/v1/threads/update') throw refusal
      throw new Error(`Unexpected ${path}`)
    })
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    client.events.mockImplementation(async function* () {
      yield {
        id: 0,
        event: {
          type: 'RUN_STARTED',
          threadId: stored.id,
          runId: 'run-1',
          instance: 'instance-1',
        },
      }
      await held
      yield {
        id: 1,
        event: {
          type: 'RUN_FINISHED',
          threadId: stored.id,
          runId: 'run-1',
          metadata: {},
        },
      }
    })
    const { result } = renderHook(() => useThread(stored.id))
    await waitFor(() =>
      expect(result.current).toMatchObject({
        chat: { id: stored.id },
        loading: false,
      }),
    )
    let sending: Promise<unknown> | undefined
    act(() => {
      sending = result.current.send({ content: 'More' })
    })
    await waitFor(() => expect(result.current.running).toBe(true))

    await act(() =>
      result.current
        .update(stored.id, { title: 'Renamed' })
        .catch(result.current.report),
    )

    expect(result.current.error).toBe('The chat could not be renamed')
    expect(result.current.errorDetail).toEqual(refusal.detail)
    expect(result.current.running).toBe(true)
    expect(result.current.status).toBe('streaming')
    await act(async () => {
      release()
      await sending
    })
    expect(result.current.status).toBe('idle')
  })

  it.each(['cancel', 'removeQueued', 'sendQueued'] as const)(
    'report a refused content key from %s',
    async (action) => {
      const api = signIn('alice', true)
      client.post.mockImplementation(async (path: string) => {
        if (path === '/v1/threads/list')
          return { threads: [], nextCursor: null }
        throw new Error(`Unexpected ${path}`)
      })
      let release!: () => void
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      client.events.mockImplementation(async function* (
        _path: string,
        input: Turn,
      ) {
        const threadId = input.threadId!
        yield {
          id: 0,
          event: {
            type: 'RUN_STARTED',
            threadId,
            runId: 'run-1',
            instance: 'instance-1',
          },
        }
        await held
        yield {
          id: 1,
          event: {
            type: 'RUN_FINISHED',
            threadId,
            runId: 'run-1',
            metadata: {},
          },
        }
      })
      const { result } = renderHook(() => useThread())
      await waitFor(() => expect(result.current.model).toBe('test-model'))
      let sending: Promise<unknown> | undefined
      act(() => {
        sending = result.current.send({ content: 'Long task' })
      })
      await waitFor(() => expect(result.current.running).toBe(true))
      const refusal = new HarnessError({
        code: 'KEY_REQUIRED',
        message: 'Unlock your encryption key in Settings to continue.',
        action: 'unlock',
      })
      vi.mocked(api.key).mockImplementation(() => {
        throw refusal
      })

      await act(() =>
        (action === 'cancel'
          ? result.current.cancel()
          : result.current[action]('queued-1')
        ).catch(result.current.report),
      )

      expect(result.current.errorDetail).toEqual(refusal.detail)
      expect(result.current.running).toBe(true)
      vi.mocked(api.key).mockReturnValue(KEY)
      await act(async () => {
        release()
        await sending
      })
    },
  )

  it('show a web search as the harness reports it while it streams', async () => {
    signIn('alice', true)
    client.post.mockImplementation(async (path: string) =>
      path === '/v1/threads/list' ? { threads: [], nextCursor: null } : {},
    )
    const source = { url: 'https://example.com/doors', title: 'Doors' }
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    client.events.mockImplementation(async function* (
      _path: string,
      input: Turn,
    ) {
      const threadId = input.threadId!
      const events: Frame['event'][] = [
        {
          type: 'RUN_STARTED',
          threadId,
          runId: 'run-1',
          instance: 'instance-1',
        },
        {
          type: 'TOOL_CALL_START',
          toolCallId: 'call-1',
          toolCallName: 'web_search',
          parentMessageId: 'msg_reply',
        },
        {
          type: 'TOOL_CALL_ARGS',
          toolCallId: 'call-1',
          delta: '{"query":"door"}',
        },
        {
          type: 'ACTIVITY_SNAPSHOT',
          messageId: 'act_call-1',
          activityType: 'TOOL',
          content: {
            toolCallId: 'call-1',
            tool: 'web_search',
            progress: 0,
            output: [],
          },
          display: { query: 'red doors', status: 'running', sources: [] },
        },
      ]
      for (const [id, event] of events.entries()) yield { id, event }
      await held
      yield {
        id: 4,
        event: {
          type: 'TOOL_CALL_RESULT',
          messageId: 'tool-call-1',
          toolCallId: 'call-1',
          role: 'tool',
          content: { results: [] },
          display: {
            query: 'red doors',
            status: 'completed',
            sources: [source],
          },
        },
      }
      yield {
        id: 5,
        event: { type: 'RUN_FINISHED', threadId, runId: 'run-1', metadata: {} },
      }
    })
    const { result } = renderHook(() => useThread())
    await waitFor(() => expect(result.current.model).toBe('test-model'))
    let sending!: Promise<boolean | undefined> | undefined
    act(() => {
      sending = result.current.send({ content: 'Doors?' })
    })
    const search = () => result.current.chat.messages.at(-1)?.timeline?.[0]

    await waitFor(() =>
      expect(search()).toEqual({
        type: 'web_search',
        id: 'call-1',
        state: { query: 'red doors', status: 'searching', sources: [] },
      }),
    )
    await act(async () => {
      release()
      await sending
    })

    expect(search()).toEqual({
      type: 'web_search',
      id: 'call-1',
      state: { query: 'red doors', status: 'completed', sources: [source] },
    })
  })

  it('are shared by id with the content key', async () => {
    signIn('alice', true)
    client.post.mockImplementation(async (path: string) =>
      path === '/v1/threads/list'
        ? { threads: [], nextCursor: null }
        : { url: 'https://chat.tinfoil.sh/share/cloud-thread#v2:k' },
    )
    const { result } = renderHook(() => useThread())
    await waitFor(() => expect(client.post).toHaveBeenCalled())

    const url = await result.current.share('cloud-thread')

    expect(url).toBe('https://chat.tinfoil.sh/share/cloud-thread#v2:k')
    expect(client.post).toHaveBeenLastCalledWith(
      '/v1/threads/share',
      { key: KEY, threadId: 'cloud-thread' },
      expect.any(AbortSignal),
    )
  })
})
