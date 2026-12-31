import { API_BASE_URL, APP_VERSION } from '@/config'
import {
  BUNKER_DELETE_TIMEOUT_MS,
  HarnessClient,
  REQUEST_TIMEOUT_MS,
} from '@/services/harness/client'
import {
  APP_HEADER,
  CHAT_END,
  INFERENCE_KEY_HEADER,
  ROUTES,
  WORKSPACE_HEADER,
  type HarnessRoute,
} from '@/services/harness/protocol'
import {
  canceledBy,
  initialChat,
  reduceEvent,
  withSending,
} from '@/services/harness/reducer'
import { HarnessError, readEvents } from '@/services/harness/sse'
import type {
  Frame,
  Json,
  Message,
  QueueItem,
  RateLimit,
  StatePatch,
  TerminalEvent,
  TimelineBlock,
} from '@/services/harness/types'
import type { ChatCredits } from '@tinfoil/chat-client/chat-credential'
import { EnclaveHTTPClient } from 'tinfoil'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { fakeTimeouts, SEALED, stubChatAccess } from './harness-fixture'

vi.mock('tinfoil', () => ({ EnclaveHTTPClient: { create: vi.fn() } }))

const transport = () => ({
  fetch: vi.fn(),
  ensureVerified: vi.fn().mockResolvedValue(undefined),
})

function stream(text: string, bytesPerChunk = 1): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text)
  let offset = 0
  return new ReadableStream({
    pull(controller) {
      if (offset === bytes.length) controller.close()
      else {
        controller.enqueue(bytes.slice(offset, offset + bytesPerChunk))
        offset += Math.min(bytesPerChunk, bytes.length - offset)
      }
    },
  })
}

async function collect(body: ReadableStream<Uint8Array>) {
  const frames: Frame[] = []
  for await (const frame of readEvents(body)) frames.push(frame)
  return frames
}

describe('harness SSE', () => {
  it('reads split UTF-8, CRLF, comments, multiline data and cursor zero', async () => {
    const frames = await collect(
      stream(
        ': heartbeat\r\n\r\nid: 0\r\ndata: {"type":"TEXT_MESSAGE_CHUNK",\r\ndata: "messageId":"m","delta":"🙂 café"}\r\n\r\ndata: {"type":"RUN_FINISHED"}\r\n\r\n',
      ),
    )
    expect(frames).toHaveLength(2)
    expect(frames[0]).toMatchObject({ id: 0, event: { delta: '🙂 café' } })
    expect(frames[1].id).toBeUndefined()
    // A CR alone ends a line too, even as the last character of a chunk.
    const bare = await collect(
      stream(
        'data: {"type":"RUN_STARTED"}\r\rdata: {"type":"RUN_FINISHED"}\r\r',
      ),
    )
    expect(bare.map(({ event }) => event.type)).toEqual([
      'RUN_STARTED',
      'RUN_FINISHED',
    ])
  })
  // The harness decides how large an event grows. Reading one searches each
  // chunk once, so an event in thousands of small chunks reads in a moment.
  it('reads an event of any size in time proportional to it', async () => {
    const delta = 'x'.repeat(9 << 20)
    const frames = await collect(
      stream(
        `data: {"type":"TEXT_MESSAGE_CHUNK","messageId":"m","delta":"${delta}"}\n\ndata: {"type":"RUN_FINISHED"}\n\n`,
        1 << 10,
      ),
    )
    expect(frames).toHaveLength(2)
    expect(frames[0].event).toMatchObject({ messageId: 'm', delta })
  }, 10_000)
  // A stream that closed early can be rejoined; one that breaks the
  // protocol cannot be read again either.
  it('requires a terminal event and rejects invalid cursors and JSON', async () => {
    await expect(
      collect(stream('data: {"type":"RUN_STARTED"}\n\n')),
    ).rejects.toMatchObject({
      detail: { code: 'STREAM_INTERRUPTED', action: 'retry' },
    })
    await expect(
      collect(stream('id: -1\ndata: {"type":"RUN_FINISHED"}\n\n')),
    ).rejects.toMatchObject({
      detail: { code: 'INVALID_STREAM', action: 'stop' },
    })
    await expect(collect(stream('data: nope\n\n'))).rejects.toMatchObject({
      detail: { code: 'INVALID_STREAM', action: 'stop' },
    })

    // A socket reset on the closing read after RUN_FINISHED was already
    // delivered does not masquerade as an unfinished run.
    const bytes = new TextEncoder().encode(
      'id: 0\ndata: {"type":"RUN_STARTED"}\n\nid: 1\ndata: {"type":"RUN_FINISHED"}\n\n',
    )
    let sent = false
    const resetAtClose = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!sent) {
          sent = true
          controller.enqueue(bytes)
        } else {
          controller.error(new TypeError('network error'))
        }
      },
    })
    const completed = await collect(resetAtClose)
    expect(completed.map(({ event }) => event.type)).toEqual([
      'RUN_STARTED',
      'RUN_FINISHED',
    ])
  })
})

describe('harness reducer', () => {
  // A turn queued behind the running reply, as a run's state lists it.
  const queued = (queueId: string, content: string): QueueItem => ({
    queueId,
    kind: 'send',
    content,
    quote: null,
    attachments: [],
    createdAt: '2026-10-01T00:00:00Z',
  })
  it('applies committed metadata to each reply without changing earlier replies', () => {
    let state = initialChat()
    state.messages = [
      {
        id: 'old',
        role: 'assistant',
        createdAt: '',
        content: 'Earlier answer',
      },
    ]
    state = reduceEvent(state, {
      id: 0,
      event: {
        type: 'RUN_STARTED',
        threadId: 't',
        runId: 'run',
        instance: 'instance-1',
      },
    })
    state = reduceEvent(state, {
      id: 1,
      event: {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: 'answer',
        role: 'assistant',
        delta: 'A sourced answer.',
      },
    })
    const metadata = {
      id: 'answer',
      model: 'gpt-oss-120b',
      modelDisplayName: 'GPT-OSS',
      annotations: [
        {
          type: 'url_citation' as const,
          url_citation: {
            url: 'https://example.org',
            title: 'Source',
            start_index: 0,
            end_index: 17,
          },
        },
      ],
      usage: { promptTokens: 17, completionTokens: 4 },
      isError: true,
      isInterrupted: false,
    }
    const finished = reduceEvent(state, {
      id: 2,
      event: {
        type: 'RUN_ERROR',
        threadId: 't',
        runId: 'run',
        code: 'UPSTREAM_REFUSED',
        message: 'The model could not finish the reply.',
        action: 'retry',
        metadata: { messages: [metadata] },
      },
    })
    expect(finished.messages[0]).toBe(state.messages[0])
    expect(finished.messages[1]).toMatchObject(metadata)
    expect(finished.messages[1].timeline).toEqual(state.messages[1].timeline)
    expect(state.messages[1]).not.toHaveProperty('annotations')
  })
  // A run's error without the members the protocol requires of it.
  it('fails a run whose error names no action, asking for nothing', () => {
    const state = reduceEvent(initialChat(), {
      id: 0,
      event: {
        type: 'RUN_ERROR',
        threadId: 't',
        runId: 'run',
        code: 'UPSTREAM_REFUSED',
        message: 'The model could not finish the reply.',
      } as Frame['event'],
    })
    expect(state.status).toBe('error')
    expect(state.error).toMatchObject({
      code: 'INVALID_RESPONSE',
      action: 'stop',
    })
  })
  it('keeps the active run when a separately streamed queued turn is removed', () => {
    let state = reduceEvent(initialChat(), {
      id: 0,
      event: {
        type: 'RUN_STARTED',
        runId: 'active',
        threadId: 't',
        instance: 'instance-1',
      },
    })
    state = reduceEvent(state, {
      id: 0,
      event: {
        type: 'STATE_DELTA',
        runId: 'queued',
        delta: [
          {
            op: 'add',
            path: '/queue/-',
            value: queued('queued', 'later'),
          },
        ],
      },
    })
    state = reduceEvent(state, {
      id: 1,
      event: {
        type: 'RUN_FINISHED',
        threadId: 't',
        runId: 'queued',
        metadata: { cancelled: true },
      },
    })
    expect(state.status).toBe('streaming')
    expect(state.runId).toBe('active')
    expect(state.snapshot.queue).toEqual([])
    state = reduceEvent(state, {
      id: 0,
      event: {
        type: 'RUN_STARTED',
        threadId: 't',
        runId: 'next',
        instance: 'instance-1',
      },
    })
    state = reduceEvent(state, {
      id: 2,
      event: {
        type: 'RUN_FINISHED',
        threadId: 't',
        runId: 'active',
        metadata: {},
      },
    })
    expect(state.status).toBe('streaming')
    expect(state.runId).toBe('next')
  })
  it('lists a queued turn once when the running reply lists it before its own stream adds it', () => {
    let state = reduceEvent(initialChat(), {
      id: 0,
      event: {
        type: 'RUN_STARTED',
        runId: 'active',
        threadId: 't',
        instance: 'instance-1',
      },
    })
    state = reduceEvent(state, {
      id: 1,
      event: {
        type: 'STATE_DELTA',
        delta: [
          { op: 'replace', path: '/queue', value: [queued('queued', 'Hi')] },
        ],
      },
    })
    state = reduceEvent(state, {
      id: 0,
      event: {
        type: 'STATE_DELTA',
        threadId: 't',
        runId: 'queued',
        delta: [{ op: 'add', path: '/queue/-', value: queued('queued', 'Hi') }],
      },
    })
    expect(state.snapshot.queue).toEqual([queued('queued', 'Hi')])
    expect(state.status).toBe('streaming')
    expect(state.runId).toBe('active')
  })
  it('moves and removes the queued turns a change names, and leaves the queue for one it does not list', () => {
    let state = reduceEvent(initialChat(), {
      id: 0,
      event: {
        type: 'RUN_STARTED',
        runId: 'active',
        threadId: 't',
        instance: 'instance-1',
      },
    })
    const changed = (id: number, delta: StatePatch[]) => {
      state = reduceEvent(state, {
        id,
        event: { type: 'STATE_DELTA', delta },
      })
      return state.snapshot.queue.map(({ queueId }) => queueId)
    }
    expect(
      changed(1, [
        { op: 'add', path: '/queue/-', value: queued('a', 'First') },
        { op: 'add', path: '/queue/-', value: queued('b', 'Second') },
        { op: 'add', path: '/queue/-', value: queued('c', 'Third') },
      ]),
    ).toEqual(['a', 'b', 'c'])
    expect(
      changed(2, [{ op: 'move', from: '/queue/c', path: '/queue/0' }]),
    ).toEqual(['c', 'a', 'b'])
    expect(changed(3, [{ op: 'remove', path: '/queue/a' }])).toEqual(['c', 'b'])
    expect(
      changed(4, [
        { op: 'remove', path: '/queue/unlisted' },
        { op: 'move', from: '/queue/unlisted', path: '/queue/0' },
      ]),
    ).toEqual(['c', 'b'])
    expect(state.snapshot.queue[0]).toEqual(queued('c', 'Third'))
    expect(state.status).toBe('streaming')
  })
  it('shows a message sent during a reply until either stream lists it, one listed turn for each', () => {
    let state = reduceEvent(initialChat(), {
      id: 0,
      event: {
        type: 'RUN_STARTED',
        runId: 'active',
        threadId: 't',
        instance: 'instance-1',
      },
    })
    state = withSending(
      withSending(state, queued('sent-1', 'Hi')),
      queued('sent-2', 'Hi'),
    )
    const listed = (id: number, runId?: string, queueId = 'run-2') =>
      reduceEvent(state, {
        id,
        event: {
          type: 'STATE_DELTA',
          ...(runId ? { threadId: 't', runId } : {}),
          delta: [
            { op: 'add', path: '/queue/-', value: queued(queueId, 'Hi') },
          ],
        },
      })
    state = listed(1)
    expect(state.sending).toEqual([queued('sent-2', 'Hi')])
    state = listed(0, 'run-2')
    expect(state.sending).toEqual([queued('sent-2', 'Hi')])
    state = listed(2, undefined, 'run-3')
    expect(state.sending).toBeUndefined()
    expect(state.snapshot.queue.map(({ queueId }) => queueId)).toEqual([
      'run-2',
      'run-3',
    ])
  })
  it('replaces the cursor snapshot, deduplicates deltas and retries the same widget', () => {
    let state = initialChat()
    const frames: Frame[] = [
      {
        id: 0,
        event: {
          type: 'RUN_STARTED',
          runId: 'r',
          threadId: 't',
          instance: 'instance-1',
        },
      },
      {
        id: 1,
        event: {
          type: 'TEXT_MESSAGE_CHUNK',
          messageId: 'm',
          role: 'assistant',
          delta: 'Keep this',
        },
      },
      {
        id: 2,
        event: {
          type: 'TOOL_CALL_START',
          parentMessageId: 'm',
          toolCallId: 'call',
          toolCallName: 'render_clock',
        },
      },
      {
        id: 3,
        event: {
          type: 'TOOL_CALL_ARGS',
          toolCallId: 'call',
          delta: '{"durationSeconds":1}',
        },
      },
      {
        id: 4,
        event: {
          type: 'TOOL_CALL_RESULT',
          messageId: 'tool-result',
          toolCallId: 'call',
          role: 'tool',
          content: { result: 'kept' },
        },
      },
    ]
    for (const frame of frames) state = reduceEvent(state, frame)
    expect(reduceEvent(state, frames[1])).toBe(state)
    state = reduceEvent(state, {
      event: {
        type: 'MESSAGES_SNAPSHOT',
        messages: state.messages,
        hasOlder: false,
      },
    })
    state.messages[0].timeline![1].invalidArguments = true
    state = reduceEvent(state, {
      id: 0,
      event: {
        type: 'RUN_STARTED',
        runId: 'retry',
        threadId: 't',
        instance: 'instance-1',
      },
    })
    state = reduceEvent(state, {
      id: 1,
      event: {
        type: 'TOOL_CALL_START',
        parentMessageId: 'm',
        toolCallId: 'call',
        toolCallName: 'render_clock',
      },
    })
    state = reduceEvent(state, {
      id: 2,
      event: {
        type: 'TOOL_CALL_ARGS',
        toolCallId: 'call',
        delta: '{"durationSeconds":2}',
      },
    })
    state = reduceEvent(state, {
      id: 3,
      event: { type: 'TOOL_CALL_END', toolCallId: 'call' },
    })
    expect(state.messages).toHaveLength(1)
    expect(state.messages[0].timeline![1].invalidArguments).not.toBe(true)
    expect(state.messages[0].timeline).toEqual([
      { id: 'm_content_0', type: 'content', content: 'Keep this' },
      expect.objectContaining({
        toolCallId: 'call',
        arguments: '{"durationSeconds":2}',
        complete: true,
        result: { result: 'kept' },
      }),
    ])
  })
  it('keeps thinking, text, tools and progress in order and marks cancelled partial output', () => {
    let state = initialChat()
    const events: Frame['event'][] = [
      {
        type: 'REASONING_MESSAGE_CHUNK',
        messageId: 'm-reasoning',
        delta: 'Think',
      },
      {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: 'm',
        role: 'assistant',
        delta: 'Text',
      },
      {
        type: 'TOOL_CALL_START',
        parentMessageId: 'm',
        toolCallId: 'c',
        toolCallName: 'python',
      },
      {
        type: 'ACTIVITY_SNAPSHOT',
        messageId: 'act_c',
        activityType: 'TOOL',
        content: { toolCallId: 'c', tool: 'python', progress: 0, output: [] },
      },
      {
        type: 'ACTIVITY_DELTA',
        messageId: 'act_c',
        activityType: 'TOOL',
        patch: [{ op: 'add' as const, path: '/output/-', value: '1' }],
      },
      {
        type: 'RUN_FINISHED',
        threadId: 't',
        runId: 'r',
        metadata: {
          cancelled: true,
          messages: [{ id: 'm', isInterrupted: true }],
        },
      },
    ]
    for (const event of events) state = reduceEvent(state, { event })
    expect(state.messages[0].timeline?.map((b) => b.type)).toEqual([
      'thinking',
      'content',
      'tool_call',
    ])
    expect(state.messages[0].timeline?.[2].progress).toEqual(['1'])
    expect(state.messages[0].isInterrupted).toBe(true)
  })
  const summary = {
    id: 't',
    title: 'New Chat',
    titleState: 'placeholder',
    createdAt: 't0',
    updatedAt: 't0',
    activityAt: 't0',
    model: 'test-model',
    projectId: null,
    pinned: false,
    webSearchEnabled: true,
    contextUsage: null,
    messageCount: 1,
    activeRun: null,
  } as const
  it('applies the queue and title changes a run sends, and refuses others', () => {
    let state = reduceEvent(initialChat(), {
      id: 0,
      event: {
        type: 'RUN_STARTED',
        runId: 'r',
        threadId: 't',
        instance: 'instance-1',
      },
    })
    state = reduceEvent(state, {
      id: 1,
      event: {
        type: 'STATE_SNAPSHOT',
        snapshot: {
          thread: summary,
          queue: [queued('q1', 'first')],
          rateLimit: { kind: null },
        },
      },
    })
    const before = state
    state = reduceEvent(state, {
      id: 2,
      event: {
        type: 'STATE_DELTA',
        delta: [
          {
            op: 'add',
            path: '/queue/-',
            value: queued('q2', 'second'),
          },
          { op: 'replace', path: '/thread/title', value: 'Named' },
          { op: 'replace', path: '/thread/titleState', value: 'generated' },
        ],
      },
    })
    expect(state.snapshot).toEqual({
      thread: { ...summary, title: 'Named', titleState: 'generated' },
      queue: [queued('q1', 'first'), queued('q2', 'second')],
      rateLimit: { kind: null },
    })
    expect(before.snapshot).toEqual({
      thread: summary,
      queue: [queued('q1', 'first')],
      rateLimit: { kind: null },
    })
    state = reduceEvent(state, {
      id: 3,
      event: {
        type: 'STATE_DELTA',
        delta: [{ op: 'replace', path: '/queue', value: [] }],
      },
    })
    expect(state.snapshot.queue).toEqual([])
    expect(() =>
      reduceEvent(state, {
        id: 4,
        event: {
          type: 'STATE_DELTA',
          delta: [{ op: 'remove', path: '/thread/title' }] as never,
        },
      }),
    ).toThrow(HarnessError)
  })
  it('leaves the snapshot as it was when a later change of a delta is refused', () => {
    const state = reduceEvent(initialChat(), {
      id: 0,
      event: {
        type: 'STATE_SNAPSHOT',
        snapshot: {
          thread: summary,
          queue: [queued('q1', 'first')],
          rateLimit: { kind: null },
        },
      },
    })
    const before = structuredClone(state.snapshot)

    expect(() =>
      reduceEvent(state, {
        id: 1,
        event: {
          type: 'STATE_DELTA',
          delta: [
            {
              op: 'add',
              path: '/queue/-',
              value: queued('q2', 'second'),
            },
            { op: 'remove', path: '/thread/title' },
          ] as never,
        },
      }),
    ).toThrow(HarnessError)

    expect(state.snapshot).toEqual(before)
  })
  // Timed reply events, from STEPS_START: a reply's reasoning and text, each
  // at the second given.
  const STEPS_START = Date.UTC(2026, 9, 1)
  const stepAt = (seconds: number) =>
    new Date(STEPS_START + seconds * 1000).toISOString()
  const reasoning = (delta: string, seconds: number): Frame['event'] => ({
    type: 'REASONING_MESSAGE_CHUNK',
    messageId: 'r-reasoning',
    delta,
    timestamp: stepAt(seconds),
  })
  const text = (delta: string, seconds: number): Frame['event'] => ({
    type: 'TEXT_MESSAGE_CHUNK',
    messageId: 'r',
    role: 'assistant',
    delta,
    timestamp: stepAt(seconds),
  })
  // Reasoning for 2.5 seconds, then the reply's text.
  const thoughtThenAnswer = [
    reasoning('Plan', 0),
    reasoning('ning', 2.5),
    text('Answer', 3),
  ]
  const reduceAll = (events: Frame['event'][]) =>
    events.reduce(
      (state, event) => reduceEvent(state, { event }),
      initialChat(),
    )

  it('records when each reasoning and tool step ran, as the harness does', () => {
    const start = STEPS_START
    const state = reduceAll([
      ...thoughtThenAnswer,
      {
        type: 'TOOL_CALL_START',
        parentMessageId: 'r',
        toolCallId: 's',
        toolCallName: 'web_search',
        timestamp: stepAt(4),
      },
      {
        type: 'TOOL_CALL_RESULT',
        messageId: 'tool-result',
        toolCallId: 's',
        role: 'tool',
        content: { results: [] },
        timestamp: stepAt(6),
      },
      reasoning('Next', 7),
      reasoning(' step', 8.25),
    ])
    expect(state.messages[0].timeline).toEqual([
      {
        id: 'r_thinking_0',
        type: 'thinking',
        content: 'Planning',
        startedAt: start,
        endedAt: start + 2_500,
        duration: 2.5,
      },
      { id: 'r_content_1', type: 'content', content: 'Answer' },
      {
        id: 's',
        toolCallId: 's',
        type: 'tool_call',
        name: 'web_search',
        arguments: '',
        complete: false,
        progress: [],
        result: { results: [] },
        startedAt: start + 4_000,
        endedAt: start + 6_000,
      },
      {
        id: 'r_thinking_3',
        type: 'thinking',
        content: 'Next step',
        startedAt: start + 7_000,
        endedAt: start + 8_250,
        duration: 1.25,
      },
    ])
  })
  it('marks a widget call as invalid once the harness refuses its arguments', () => {
    const call = (
      toolCallId: string,
      name: string,
      content: Json,
    ): Frame['event'][] => [
      {
        type: 'TOOL_CALL_START',
        parentMessageId: 'r',
        toolCallId,
        toolCallName: name,
      },
      { type: 'TOOL_CALL_ARGS', toolCallId, delta: '{"url":"x"}' },
      { type: 'TOOL_CALL_END', toolCallId },
      {
        type: 'TOOL_CALL_RESULT',
        messageId: `tool-${toolCallId}`,
        toolCallId,
        role: 'tool',
        content,
      },
    ]
    const refusal = { status: 'error', error: 'The arguments did not match.' }
    let state = initialChat()
    for (const event of [
      ...call('refused', 'render_link_preview', refusal),
      ...call('unread', 'render_link_preview', { error: 'Not found' }),
      ...call('search', 'web_search', refusal),
    ])
      state = reduceEvent(state, { event })
    expect(state.messages[0].timeline).toEqual([
      {
        id: 'refused',
        toolCallId: 'refused',
        type: 'tool_call',
        name: 'render_link_preview',
        arguments: '{"url":"x"}',
        complete: true,
        progress: [],
        result: refusal,
        invalidArguments: true,
      },
      expect.not.objectContaining({ invalidArguments: true }),
      expect.not.objectContaining({ invalidArguments: true }),
    ])
  })
  it('keeps late reasoning with the thought the reply text closed', () => {
    const state = reduceAll([
      ...thoughtThenAnswer,
      reasoning(' late', 3.2),
      text(' done', 3.4),
    ])
    expect(state.messages[0].timeline).toEqual([
      {
        id: 'r_thinking_0',
        type: 'thinking',
        content: 'Planning late',
        startedAt: STEPS_START,
        endedAt: STEPS_START + 2_500,
        duration: 2.5,
      },
      { id: 'r_content_1', type: 'content', content: 'Answer done' },
    ])
  })
  it('leaves the state a frame was applied to as it was', () => {
    const started = reduceEvent(initialChat(), {
      id: 0,
      event: {
        type: 'RUN_STARTED',
        runId: 'r',
        threadId: 't',
        instance: 'instance-1',
      },
    })
    const first = reduceEvent(started, {
      id: 1,
      event: {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: 'm',
        role: 'assistant',
        delta: 'Hello',
      },
    })
    const second = reduceEvent(first, {
      id: 2,
      event: {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: 'm',
        role: 'assistant',
        delta: ' there',
      },
    })

    expect(first.messages[0].timeline).toEqual([
      { id: 'm_content_0', type: 'content', content: 'Hello' },
    ])
    expect(second.messages[0].timeline).toEqual([
      { id: 'm_content_0', type: 'content', content: 'Hello there' },
    ])
    expect(started.messages).toEqual([])
    expect(first.cursors).toEqual({ r: 1 })
  })
})

describe('continuing a reply', () => {
  const user: Message = {
    id: 'u1',
    role: 'user',
    createdAt: 't0',
    content: 'Tell me a story',
  }
  function reply(...timeline: TimelineBlock[]): Message {
    return { id: 'a1', role: 'assistant', createdAt: 't1', timeline }
  }
  function run(window: Message[], ...events: Frame['event'][]) {
    let state = initialChat()
    for (const [id, event] of [
      {
        type: 'RUN_STARTED',
        threadId: 't',
        runId: 'run-2',
        instance: 'instance-1',
        messageId: 'a1',
      },
      { type: 'MESSAGES_SNAPSHOT', messages: window, hasOlder: false },
      ...events,
      {
        type: 'RUN_FINISHED',
        threadId: 't',
        runId: 'run-2',
        metadata: {
          messages: [{ id: 'a1', isError: false, isInterrupted: false }],
        },
      },
    ].entries())
      state = reduceEvent(state, { id, event: event as Frame['event'] })
    return state
  }

  it('extends the trailing text of the reply RUN_STARTED names', () => {
    const state = run(
      [
        user,
        reply(
          { id: 'r', type: 'thinking', content: 'plan' },
          { id: 'c', type: 'content', content: 'Once upon' },
        ),
      ],
      {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: 'a1',
        role: 'assistant',
        delta: ' a time',
      },
    )
    expect(state.messages).toHaveLength(2)
    expect(state.messages[1].timeline).toEqual([
      { id: 'r', type: 'thinking', content: 'plan' },
      { id: 'c', type: 'content', content: 'Once upon a time' },
    ])
    expect(state.messages[1].isError).toBe(false)
  })

  it('starts new blocks after a reply that ended in reasoning or a tool call', () => {
    const state = run(
      [
        user,
        reply(
          { id: 'r', type: 'thinking', content: 'plan' },
          {
            id: 'call',
            type: 'tool_call',
            toolCallId: 'call',
            name: 'render_chart',
            arguments: '{}',
            complete: true,
          },
        ),
      ],
      {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: 'a1',
        role: 'assistant',
        delta: 'Here it is.',
      },
    )
    expect(state.messages[1].timeline?.map((block) => block.type)).toEqual([
      'thinking',
      'tool_call',
      'content',
    ])
    expect(state.messages[1].timeline?.[2]).toMatchObject({
      id: 'a1_content_2',
      content: 'Here it is.',
    })
  })

  it('keeps finished reasoning apart from new reasoning', () => {
    const state = run(
      [user, reply({ id: 'r', type: 'thinking', content: 'first' })],
      {
        type: 'REASONING_MESSAGE_CHUNK',
        messageId: 'a1-reasoning',
        delta: 'second',
      },
    )
    expect(state.messages[1].timeline).toEqual([
      { id: 'r', type: 'thinking', content: 'first' },
      { id: 'a1_thinking_1', type: 'thinking', content: 'second' },
    ])
  })

  it('does not add new reasoning to a thought the stored reply finished', () => {
    const state = run(
      [
        user,
        reply(
          { id: 'r', type: 'thinking', content: 'first' },
          { id: 'c', type: 'content', content: 'Once upon' },
        ),
      ],
      {
        type: 'REASONING_MESSAGE_CHUNK',
        messageId: 'a1-reasoning',
        delta: 'second',
      },
    )
    expect(state.messages[1].timeline).toEqual([
      { id: 'r', type: 'thinking', content: 'first' },
      { id: 'c', type: 'content', content: 'Once upon' },
      { id: 'a1_thinking_2', type: 'thinking', content: 'second' },
    ])
  })
})

describe('compacting a chat', () => {
  // A chat whose compaction keeps its latest exchange, u2 and a2, before
  // the run's question.
  const window: Message[] = [
    { id: 'u1', role: 'user', createdAt: 't0', content: 'first' },
    {
      id: 'a1',
      role: 'assistant',
      createdAt: 't1',
      timeline: [{ id: 'b1', type: 'content', content: 'first answer' }],
    },
    { id: 'u2', role: 'user', createdAt: 't2', content: 'second' },
    {
      id: 'a2',
      role: 'assistant',
      createdAt: 't2',
      timeline: [{ id: 'b2', type: 'content', content: 'second answer' }],
    },
    { id: 'u3', role: 'user', createdAt: 't2', content: 'third' },
  ]
  const marker: Message = {
    id: 'c1',
    role: 'compaction',
    createdAt: 't3',
    content: '## Goals and context\nThe user asked a first question.',
    compaction: {
      messages: 2,
      startedAt: 1,
      endedAt: 2,
      model: 'long-summary',
      version: 1,
    },
  }
  const started: Frame['event'] = {
    type: 'COMPACTION_START',
    messageId: 'c1',
    beforeMessageId: 'u2',
    timestamp: 't3',
  }
  const ended = (
    outcome: string,
    closing?: Message,
    before = 'u2',
  ): Frame['event'] => ({
    type: 'COMPACTION_END',
    messageId: 'c1',
    beforeMessageId: before,
    outcome,
    ...(closing ? { marker: closing } : {}),
  })
  const completed = ended('completed', marker)
  const chunk = (delta: string): Frame['event'] => ({
    type: 'TEXT_MESSAGE_CHUNK',
    messageId: 'a3',
    role: 'assistant',
    delta,
  })
  // Applies a run's frames, numbered from its start, after its window.
  function run(events: Frame['event'][], state = initialChat()) {
    return [
      {
        type: 'RUN_STARTED',
        threadId: 't',
        runId: 'run-1',
        instance: 'instance-1',
      } as const,
      { type: 'MESSAGES_SNAPSHOT', messages: window, hasOlder: false } as const,
      ...events,
    ].reduce((chat, event, id) => reduceEvent(chat, { id, event }), state)
  }

  it('opens a marker before the message it names and keeps the summary that closes it', () => {
    const opened = run([started])
    expect(opened.messages).toEqual([
      ...window.slice(0, 2),
      { id: 'c1', role: 'compaction', createdAt: 't3' },
      ...window.slice(2),
    ])

    const closed = run([started, completed, chunk('Third answer.')])
    expect(closed.messages).toEqual([
      ...window.slice(0, 2),
      marker,
      ...window.slice(2),
      {
        id: 'a3',
        role: 'assistant',
        createdAt: '',
        timeline: [
          { id: 'a3_content_0', type: 'content', content: 'Third answer.' },
        ],
      },
    ])
  })

  it('opens a marker before the message it names while a reply streams', () => {
    const state = run([chunk('Looking'), started, chunk(' it up.')])
    expect(state.messages.map(({ id }) => id)).toEqual([
      'u1',
      'a1',
      'c1',
      'u2',
      'a2',
      'u3',
      'a3',
    ])
    expect(state.messages[6].timeline).toEqual([
      { id: 'a3_content_0', type: 'content', content: 'Looking it up.' },
    ])
  })

  it.each([
    ['failed', 'failed', marker],
    ['ended in a way this client does not know', 'abandoned', marker],
    ['completed without its marker', 'completed', undefined],
  ])('leaves no marker for a compaction that %s', (_, outcome, closing) => {
    const state = run([started, ended(outcome, closing)])
    expect(state.messages).toEqual(window)
  })

  it('opens a marker at the end of the chat when it names no message', () => {
    const opened = run([
      {
        type: 'COMPACTION_START',
        messageId: 'c1',
        beforeMessageId: CHAT_END,
        timestamp: 't3',
      },
    ])
    expect(opened.messages).toEqual([
      ...window,
      { id: 'c1', role: 'compaction', createdAt: 't3' },
    ])

    const closed = run([ended('completed', marker, CHAT_END)])
    expect(closed.messages).toEqual([...window, marker])
  })

  it('shows no marker before a message that is not loaded', () => {
    const state = run([
      { type: 'COMPACTION_START', messageId: 'c1', beforeMessageId: 'u0' },
      ended('completed', marker, 'u0'),
    ])
    expect(state.messages).toEqual(window)
  })

  it('keeps a completed marker whose opening a new window replaced', () => {
    const state = run([
      started,
      { type: 'MESSAGES_SNAPSHOT', messages: window, hasOlder: false },
      completed,
    ])
    expect(state.messages).toEqual([
      ...window.slice(0, 2),
      marker,
      ...window.slice(2),
    ])
  })

  it('shows one marker however often its frames arrive', () => {
    const events = [started, completed, chunk('Third answer.')]
    const once = run(events)
    expect(run(events, once)).toBe(once)

    // Frames without a cursor apply again: a compaction opened again does
    // not reopen the marker its summary closed.
    const reapplied = [started, completed, started, completed]
      .map((event) => ({ event }))
      .reduce((chat, frame) => reduceEvent(chat, frame, 'run-1'), run([]))
    expect(reapplied.messages).toEqual([
      ...window.slice(0, 2),
      marker,
      ...window.slice(2),
    ])
  })

  it('takes the run of a compaction the chat asked for for one until it ends, keeping one that failed to retry', () => {
    const begun = (runId: string): Frame => ({
      id: 0,
      event: { type: 'RUN_STARTED', threadId: 't', runId, instance: 'i' },
    })
    const compacting = reduceEvent(
      { ...initialChat(), status: 'submitting', compactTurn: true },
      begun('compact'),
    )
    expect(compacting).toMatchObject({ status: 'streaming', compactTurn: true })

    const compacted = reduceEvent(compacting, {
      id: 1,
      event: {
        type: 'RUN_FINISHED',
        threadId: 't',
        runId: 'compact',
        metadata: {},
      },
    })
    const failed = reduceEvent(compacting, {
      id: 1,
      event: {
        type: 'RUN_ERROR',
        threadId: 't',
        runId: 'compact',
        code: 'COMPACTION_FAILED',
        message: 'failed',
        action: 'retry',
      },
    })

    expect(compacted).not.toHaveProperty('compactTurn')
    expect(failed).toMatchObject({ status: 'error', compactTurn: true })
    // A turn queued behind the failed compaction streams its own reply.
    const replying = reduceEvent(failed, begun('queued'))
    expect(replying.runId).toBe('queued')
    expect(replying).not.toHaveProperty('compactTurn')
  })

  it('stops a compaction the chat asked for without canceling the question it left unanswered', () => {
    const stopping = {
      ...initialChat(),
      messages: window,
      runId: 'compact',
      status: 'streaming' as const,
      stopping: true,
    }
    const stopped: TerminalEvent = {
      type: 'RUN_FINISHED',
      threadId: 't',
      runId: 'compact',
      metadata: { cancelled: true, messages: [] },
    }
    expect(canceledBy(stopping, stopped)).toEqual(['u3'])

    expect(canceledBy({ ...stopping, compactTurn: true }, stopped)).toEqual([])
  })
})

describe('attested harness transport', () => {
  beforeEach(() => {
    stubChatAccess()
  })
  it('disposal aborts a request already sent through the attested transport', async () => {
    const secure = transport()
    let sent!: () => void
    const started = new Promise<void>((resolve) => {
      sent = resolve
    })
    secure.fetch.mockImplementation(
      (_url, options: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = options.signal!
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          })
          sent()
        }),
    )
    const client = new HarnessClient(
      'https://harness.example',
      async () => 'session',
      async () => secure,
    )
    const pending = client
      .post('/v1/session', {})
      .catch((error: unknown) => error)
    await started
    client.dispose()
    expect(await pending).toMatchObject({ name: 'AbortError' })
    await expect(client.post('/v1/session', {})).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(secure.fetch).toHaveBeenCalledTimes(1)
  })
  // The harness's refusal of an expired Clerk session.
  const expiredSession = () =>
    Response.json(
      {
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Expired session',
          action: 'reauthenticate',
        },
      },
      { status: 401, headers: SEALED },
    )
  it('refreshes an expired Clerk JWT once while retaining the same turn nonce and body', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['fr-FR', 'fr'])
    const secure = transport()
    secure.fetch
      .mockResolvedValueOnce(expiredSession())
      .mockResolvedValueOnce(new Response('{"ok":true}'))
    const getToken = vi
      .fn()
      .mockResolvedValueOnce('old')
      .mockResolvedValueOnce('fresh')
    const client = new HarnessClient(
      'https://harness.example',
      getToken,
      async () => secure,
    )
    const body = { key: 'cek', clientRequestId: 'nonce' }
    await expect(client.post('/v1/threads/turn', body)).resolves.toEqual({
      ok: true,
    })
    expect(getToken).toHaveBeenLastCalledWith({ skipCache: true })
    expect(
      secure.fetch.mock.calls.map((call) =>
        new Headers(call[1].headers).get('Authorization'),
      ),
    ).toEqual(['Bearer old', 'Bearer fresh'])
    expect(
      secure.fetch.mock.calls.map((call) =>
        new Headers(call[1].headers).get('Accept-Language'),
      ),
    ).toEqual(['fr-FR,fr', 'fr-FR,fr'])
    expect(
      secure.fetch.mock.calls.every(
        (call) =>
          call[0] === 'https://harness.example/v1/threads/turn' &&
          call[1].body === JSON.stringify(body),
      ),
    ).toBe(true)
  })
  it('names the app and its version as it opens a session, and with no other request', async () => {
    const secure = transport()
    secure.fetch.mockImplementation(async () => new Response('{}'))
    const client = new HarnessClient(
      'https://harness.example',
      async () => 'clerk',
      async () => secure,
    )
    await client.post(ROUTES.session, {})
    await client.post(ROUTES.changes, {})
    // The client another workspace is reached with is the same app.
    await client.forWorkspace(null).post(ROUTES.session, {})
    client.app = null
    await client.post(ROUTES.session, {})
    expect(
      secure.fetch.mock.calls.map((call) => [
        new URL(call[0]).pathname,
        new Headers(call[1].headers).get(APP_HEADER),
      ]),
    ).toEqual([
      [ROUTES.session, `web/${APP_VERSION}`],
      [ROUTES.changes, null],
      [ROUTES.session, `web/${APP_VERSION}`],
      [ROUTES.session, null],
    ])
  })
  it('reads a token for each request', async () => {
    const secure = transport()
    secure.fetch.mockImplementation(async () => new Response('{}'))
    const client = new HarnessClient(
      'https://harness.example',
      vi.fn().mockResolvedValueOnce('first').mockResolvedValueOnce('second'),
      async () => secure,
    )
    await client.post('/v1/session', {})
    await client.post('/v1/session', {})
    expect(
      secure.fetch.mock.calls.map((call) =>
        new Headers(call[1].headers).get('Authorization'),
      ),
    ).toEqual(['Bearer first', 'Bearer second'])
  })
  it('never downgrades rejected authentication to anonymous', async () => {
    const secure = transport()
    secure.fetch.mockResolvedValueOnce(expiredSession())
    const client = new HarnessClient(
      'https://harness.example',
      vi.fn().mockResolvedValueOnce('old').mockResolvedValueOnce(null),
      async () => secure,
    )
    await expect(client.post('/v1/session', {})).rejects.toMatchObject({
      status: 401,
    })
    expect(secure.fetch).toHaveBeenCalledTimes(1)
  })
  // An account whose renewed session or chat access the harness refuses too
  // is signed in: its request was not answered in time, and signing in again
  // would change nothing.
  it.each([
    { renewed: 'session', refusal: expiredSession },
    {
      renewed: 'chat access',
      refusal: () =>
        Response.json(
          {
            error: {
              code: 'CREDENTIAL_REQUIRED',
              message: 'Chat access expired',
              action: 'reauthenticate',
            },
          },
          { status: 401, headers: SEALED },
        ),
    },
  ])(
    'fails a signed-in request whose renewed $renewed is refused too as one to send again',
    async ({ refusal }) => {
      const secure = transport()
      secure.fetch.mockImplementation(async () => refusal())
      const client = new HarnessClient(
        'https://harness.example',
        vi.fn().mockResolvedValueOnce('old').mockResolvedValue('fresh'),
        async () => secure,
      )
      const failure = await client
        .post('/v1/threads/turn', {})
        .catch((error: unknown) => error)
      expect(failure).toBeInstanceOf(HarnessError)
      expect(failure).toMatchObject({
        status: undefined,
        detail: { code: 'SIGN_IN_UNCONFIRMED', action: 'retry' },
      })
      expect(
        secure.fetch.mock.calls.map((call) =>
          new Headers(call[1].headers).get('Authorization'),
        ),
      ).toEqual(['Bearer old', 'Bearer fresh'])
    },
  )
  it("keeps the harness's refusal of a signed-out caller whose new key is refused too", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () =>
        Response.json({
          key: 'free_key',
          expires_at: new Date(Date.now() + 60_000).toISOString(),
          is_free_tier: true,
        }),
      ),
    )
    const secure = transport()
    secure.fetch.mockImplementation(async () => expiredSession())
    const client = new HarnessClient(
      'https://harness.example',
      async () => null,
      async () => secure,
    )
    await expect(client.post('/v1/session', {})).rejects.toMatchObject({
      status: 401,
      detail: { code: 'UNAUTHENTICATED', action: 'reauthenticate' },
    })
    expect(secure.fetch).toHaveBeenCalledTimes(2)
  })
  // A refusal signing in again cannot change: a key this device must unlock,
  // or a stored chat a signed-out caller asked for.
  it.each([
    { code: 'KEY_REQUIRED', action: 'unlock' },
    { code: 'UNAUTHENTICATED', action: 'stop' },
  ])(
    'sends a request the harness refused with $action once',
    async ({ code, action }) => {
      const secure = transport()
      secure.fetch.mockResolvedValueOnce(
        Response.json(
          { error: { code, message: 'Refused', action } },
          { status: 401, headers: SEALED },
        ),
      )
      const getToken = vi.fn().mockResolvedValue('clerk')
      const client = new HarnessClient(
        'https://harness.example',
        getToken,
        async () => secure,
      )
      await expect(client.post('/v1/threads/get', {})).rejects.toMatchObject({
        status: 401,
        detail: { code, action },
      })
      expect(secure.fetch).toHaveBeenCalledTimes(1)
      expect(getToken).not.toHaveBeenCalledWith({ skipCache: true })
    },
  )
  // A refusal the protocol does not allow fails as it is: the client does
  // not guess what it asks for.
  it.each([
    {
      refusal: 'names no action',
      response: () =>
        Response.json(
          { error: { code: 'UNAUTHENTICATED', message: 'Expired session' } },
          { status: 401, headers: SEALED },
        ),
    },
    {
      refusal: 'is not the harness envelope',
      response: () =>
        new Response('Unauthorized', { status: 401, headers: SEALED }),
    },
  ])(
    'fails a 401 that $refusal without signing in again',
    async ({ response }) => {
      const secure = transport()
      secure.fetch.mockResolvedValueOnce(response())
      const getToken = vi.fn().mockResolvedValue('clerk')
      const client = new HarnessClient(
        'https://harness.example',
        getToken,
        async () => secure,
      )
      await expect(client.post('/v1/session', {})).rejects.toMatchObject({
        status: 401,
        detail: { code: 'INVALID_RESPONSE', action: 'stop' },
      })
      expect(secure.fetch).toHaveBeenCalledOnce()
      expect(getToken).not.toHaveBeenCalledWith({ skipCache: true })
    },
  )
  // Only the harness's answers are sealed: a refusal that is not came from
  // something in front of the enclave and is neither shown nor acted on.
  it('fails a refusal the enclave did not seal as a lost connection', async () => {
    const secure = transport()
    secure.fetch.mockResolvedValueOnce(
      Response.json(
        {
          error: {
            code: 'UNAUTHENTICATED',
            message: 'Sign in again',
            action: 'reauthenticate',
          },
        },
        { status: 401 },
      ),
    )
    const getToken = vi.fn().mockResolvedValue('clerk')
    const client = new HarnessClient(
      'https://harness.example',
      getToken,
      async () => secure,
    )
    const refusal = await client
      .post('/v1/threads/delete', { id: 't' })
      .catch((error: unknown) => error)
    expect(refusal).toBeInstanceOf(HarnessError)
    expect(refusal).toMatchObject({
      status: undefined,
      detail: { code: 'CONNECTION', action: 'retry' },
    })
    expect(secure.fetch).toHaveBeenCalledOnce()
    expect(getToken).not.toHaveBeenCalledWith({ skipCache: true })
  })
  it('fails an answer that is not JSON as one the protocol does not allow', async () => {
    const secure = transport()
    secure.fetch.mockResolvedValueOnce(new Response('<html>Bad gateway</html>'))
    const client = new HarnessClient(
      'https://harness.example',
      async () => 'clerk',
      async () => secure,
    )
    await expect(
      client.post('/v1/threads/search', { query: 'peroxide' }),
    ).rejects.toMatchObject({
      status: 200,
      detail: { code: 'INVALID_RESPONSE', action: 'stop' },
    })
  })
  it('asks for nothing more on an action this client does not know', async () => {
    const secure = transport()
    secure.fetch.mockResolvedValueOnce(
      Response.json(
        {
          error: {
            code: 'ESCALATED',
            message: 'A person must review this',
            action: 'escalate',
          },
        },
        { status: 409, headers: SEALED },
      ),
    )
    const client = new HarnessClient(
      'https://harness.example',
      async () => 'clerk',
      async () => secure,
    )
    await expect(client.post('/v1/threads/get', {})).rejects.toMatchObject({
      detail: {
        code: 'ESCALATED',
        message: 'A person must review this',
        action: 'stop',
      },
    })
  })
  it('names the last event a follow applied in Last-Event-ID, apart from its body', async () => {
    const secure = transport()
    secure.fetch.mockImplementation(
      async () =>
        new Response(
          stream(
            `id: 3\ndata: ${JSON.stringify({ type: 'RUN_FINISHED', threadId: 't', runId: 'r', metadata: {} })}\n\n`,
          ),
          { headers: { 'Content-Type': 'text/event-stream' } },
        ),
    )
    const client = new HarnessClient(
      'https://harness.example',
      async () => 'clerk',
      async () => secure,
    )
    const ids: (number | undefined)[] = []
    for (const lastEventId of [2, undefined])
      for await (const frame of client.events('/v1/threads/follow', {
        threadId: 't',
        runId: 'r',
        ...(lastEventId === undefined ? {} : { lastEventId }),
      }))
        ids.push(frame.id)
    expect(ids).toEqual([3, 3])
    expect(
      secure.fetch.mock.calls.map(([, init]) => [
        new Headers(init.headers).get('Last-Event-ID'),
        JSON.parse(init.body),
      ]),
    ).toEqual([
      ['2', { threadId: 't', runId: 'r' }],
      [null, { threadId: 't', runId: 'r' }],
    ])
  })
  it("sends requests about a chat's run to the instance its run named", async () => {
    const secure = transport()
    const client = new HarnessClient(
      'https://harness.example',
      async () => 'clerk',
      async () => secure,
    )
    const run = (instance: string) =>
      new Response(
        stream(
          `id: 0\ndata: ${JSON.stringify({ type: 'RUN_STARTED', threadId: 't', runId: 'r', instance })}\n\n` +
            `id: 1\ndata: ${JSON.stringify({ type: 'RUN_FINISHED', threadId: 't', runId: 'r', metadata: {} })}\n\n`,
        ),
        { headers: { 'Content-Type': 'text/event-stream' } },
      )
    secure.fetch.mockImplementation(async (url: string) =>
      url.endsWith('/v1/threads/follow')
        ? run('instance-2')
        : Response.json({}),
    )
    secure.fetch.mockResolvedValueOnce(run('instance-1'))
    // Each run is read to its end, as the client reads it.
    const typesOf = async (frames: AsyncIterable<Frame>) => {
      const types: string[] = []
      for await (const frame of frames) types.push(frame.event.type)
      return types
    }
    expect(
      await typesOf(
        client.events('/v1/threads/turn', {
          clientRequestId: 'nonce',
          threadId: 't',
        }),
      ),
    ).toEqual(['RUN_STARTED', 'RUN_FINISHED'])
    await client.post('/v1/threads/cancel', { threadId: 't', runId: 'r' })
    await client.post('/v1/threads/notify', {
      threadId: 't',
      runId: 'r',
      tag: 'tag-0123456789abcdef',
    })
    await client.post('/v1/threads/queue/send', { threadId: 't', queueId: 'q' })
    await client.post('/v1/threads/queue/remove', {
      threadId: 't',
      queueId: 'q',
    })
    await client.post('/v1/threads/approve', {
      threadId: 't',
      runId: 'r',
      approvalId: 'a',
      approved: true,
    })
    await client.steerResearch({
      key: 'cek',
      threadId: 't',
      runId: 'r',
      clientRequestId: '00000000-0000-4000-8000-000000000099',
      content: 'Focus on European filings',
    })
    await client.post('/v1/threads/cancel', { threadId: 'other', runId: 'o' })
    expect(
      await typesOf(
        client.events('/v1/threads/follow', { threadId: 't', runId: 'r' }),
      ),
    ).toEqual(['RUN_STARTED', 'RUN_FINISHED'])
    // A run another instance holds now names that one.
    await client.post('/v1/threads/cancel', { threadId: 't', runId: 'r' })
    await client.steerResearch({
      threadId: 't',
      runId: 'r',
      clientRequestId: '00000000-0000-4000-8000-000000000100',
      content: 'Include 2025 tables',
    })
    // A chat's running hint names the instance of a run this client did not
    // see start.
    client.locate('other', 'instance-3')
    await client.post('/v1/threads/cancel', { threadId: 'other', runId: 'o' })
    expect(
      secure.fetch.mock.calls.map(([url, init]) => [
        new URL(url).pathname,
        new Headers(init.headers).get('X-Tinfoil-Harness-Instance'),
      ]),
    ).toEqual([
      ['/v1/threads/turn', null],
      ['/v1/threads/cancel', 'instance-1'],
      ['/v1/threads/notify', 'instance-1'],
      ['/v1/threads/queue/send', 'instance-1'],
      ['/v1/threads/queue/remove', 'instance-1'],
      ['/v1/threads/approve', 'instance-1'],
      ['/v1/threads/steer', 'instance-1'],
      ['/v1/threads/cancel', null],
      ['/v1/threads/follow', 'instance-1'],
      ['/v1/threads/cancel', 'instance-2'],
      ['/v1/threads/steer', 'instance-2'],
      ['/v1/threads/cancel', 'instance-3'],
    ])
    expect(JSON.parse(secure.fetch.mock.calls[6][1].body)).toEqual({
      key: 'cek',
      threadId: 't',
      runId: 'r',
      clientRequestId: '00000000-0000-4000-8000-000000000099',
      content: 'Focus on European filings',
    })
  })
  it("sends requests about a voice session's runs to the instance that holds it", async () => {
    const secure = transport()
    const client = new HarnessClient(
      'https://harness.example',
      async () => 'clerk',
      async () => secure,
    )
    secure.fetch.mockImplementation(async () => Response.json({ runId: null }))
    const instanceOf = (call: number) =>
      new Headers(secure.fetch.mock.calls[call][1].headers).get(
        'X-Tinfoil-Harness-Instance',
      )

    await client.post('/v1/voice/runs', { ticket: 'ticket-1' })
    client.locate('ticket-1', 'instance-7')
    await client.post('/v1/voice/runs', { ticket: 'ticket-1' })
    await client.post('/v1/voice/runs', { ticket: 'ticket-2' })

    expect([instanceOf(0), instanceOf(1), instanceOf(2)]).toEqual([
      null,
      'instance-7',
      null,
    ])
  })
  it("presents the free key a signed-out chat's turn was sent with in requests about its runs", async () => {
    const keys = ['free_monday', 'free_tuesday']
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () =>
        Response.json({
          key: keys.shift(),
          expires_at: new Date(Date.now() + 60_000).toISOString(),
          is_free_tier: true,
        }),
      ),
    )
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const secure = transport()
      const run = (threadId: string) =>
        new Response(
          stream(
            `id: 0\ndata: ${JSON.stringify({ type: 'RUN_STARTED', threadId, runId: 'r', instance: 'i' })}\n\n` +
              `id: 1\ndata: ${JSON.stringify({ type: 'RUN_FINISHED', threadId, runId: 'r', metadata: {} })}\n\n`,
          ),
          { headers: { 'Content-Type': 'text/event-stream' } },
        )
      secure.fetch.mockImplementation(async (url: string, init: RequestInit) =>
        url.endsWith('/v1/threads/turn')
          ? run(JSON.parse(init.body as string).threadId)
          : Response.json({}),
      )
      const client = new HarnessClient(
        'https://harness.example',
        async () => null,
        async () => secure,
      )
      const turn = async (threadId: string) => {
        for await (const _ of client.events('/v1/threads/turn', {
          clientRequestId: `nonce-${threadId}`,
          threadId,
        }));
      }
      await turn('monday-chat')
      // The key's day ends, and the next request fetches another.
      vi.setSystemTime(Date.now() + 2 * 60_000)
      await client.post('/v1/threads/cancel', {
        threadId: 'monday-chat',
        runId: 'r',
      })
      await turn('tuesday-chat')
      await client.post('/v1/threads/cancel', {
        threadId: 'tuesday-chat',
        runId: 'r',
      })
      // A harness that refuses the expired key is asked with the current one.
      secure.fetch.mockResolvedValueOnce(
        Response.json(
          {
            error: {
              code: 'UNAUTHENTICATED',
              message: 'The free key expired',
              action: 'reauthenticate',
            },
          },
          { status: 401, headers: SEALED },
        ),
      )
      await client.post('/v1/threads/queue/remove', {
        threadId: 'monday-chat',
        queueId: 'q',
      })

      expect(
        secure.fetch.mock.calls.map(([url, init]) => [
          new URL(url).pathname,
          new Headers(init.headers).get('Authorization'),
        ]),
      ).toEqual([
        ['/v1/threads/turn', 'Bearer free_monday'],
        ['/v1/threads/cancel', 'Bearer free_monday'],
        ['/v1/threads/turn', 'Bearer free_tuesday'],
        ['/v1/threads/cancel', 'Bearer free_tuesday'],
        ['/v1/threads/queue/remove', 'Bearer free_monday'],
        ['/v1/threads/queue/remove', 'Bearer free_tuesday'],
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it('uses the same verified connection for multipart, binary, and follow requests', async () => {
    const secure = transport()
    const client = new HarnessClient(
      'https://harness.example',
      async () => 'clerk',
      async () => secure,
    )
    secure.fetch.mockResolvedValueOnce(new Response('{"id":"attachment"}'))
    await client.upload(
      '/v1/attachments/upload',
      new File(['hello'], 'file.txt'),
      { ephemeral: 'true' },
    )
    const form = secure.fetch.mock.calls[0][1].body as FormData
    expect(form.get('ephemeral')).toBe('true')
    expect((form.get('file') as File).name).toBe('file.txt')
    expect(
      new Headers(secure.fetch.mock.calls[0][1].headers).has('Content-Type'),
    ).toBe(false)
    secure.fetch.mockResolvedValueOnce(new Response('file'))
    expect((await client.download('/v1/export', {})).size).toBe(4)
    secure.fetch.mockResolvedValueOnce(
      new Response(stream('data: {"type":"RUN_FINISHED"}\n\n'), {
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    )
    for await (const frame of client.events('/v1/threads/follow', {
      threadId: 't',
      runId: 'r',
    }))
      expect(frame.event.type).toBe('RUN_FINISHED')
    expect(JSON.parse(secure.fetch.mock.calls[2][1].body)).toEqual({
      threadId: 't',
      runId: 'r',
    })
  })
  // The harness reads an upload's fields as it reaches them, and refuses a
  // file that comes before the ids it is filed under.
  it("sends an upload's fields before its file, in the order given", async () => {
    const secure = transport()
    const client = new HarnessClient(
      'https://harness.example',
      async () => 'clerk',
      async () => secure,
    )
    secure.fetch.mockResolvedValueOnce(new Response('{"id":"doc-notes"}'))

    await client.upload(
      '/v1/projects/documents/upload',
      new File(['model preview'], 'preview.jpg'),
      {
        key: 'Y29udGVudC1rZXk=',
        projectId: 'project-one',
        documentId: 'doc-notes',
      },
      undefined,
      new File(['source photo'], 'original.png'),
    )

    const form = secure.fetch.mock.calls[0][1].body as FormData
    expect(
      [...form.entries()].map(([name, value]) => [
        name,
        value instanceof File ? value.name : value,
      ]),
    ).toEqual([
      ['key', 'Y29udGVudC1rZXk='],
      ['projectId', 'project-one'],
      ['documentId', 'doc-notes'],
      ['file', 'preview.jpg'],
      ['original', 'original.png'],
    ])
    expect(await (form.get('original') as File).text()).toBe('source photo')
  })
  it('verifies the enclave of the chat service against the release or the registry project of the harness', async () => {
    const secure = transport()
    secure.fetch.mockImplementation(async () => new Response('{"ok":true}'))
    const create = vi.mocked(EnclaveHTTPClient.create)
    create.mockReset().mockResolvedValue(secure as never)
    const client = new HarnessClient(
      'https://harness.example:8443',
      async () => 'clerk',
    )

    await client.post('/v1/session', {})
    await client.post('/v1/session', {})

    expect(create).toHaveBeenCalledExactlyOnceWith(
      'harness.example:8443',
      {
        kind: 'eitherPin',
        repo: 'tinfoilsh/confidential-tinfoil-harness',
        project: 'tinfoil/chat-harness',
      },
      {
        signal: expect.any(AbortSignal),
        onVerificationAttempt: expect.any(Function),
      },
    )
    expect(secure.fetch.mock.calls.map(([url]) => url)).toEqual([
      'https://harness.example:8443/v1/session',
      'https://harness.example:8443/v1/session',
    ])
  })
  it('tells its watchers of every attempt to verify the enclave, the failed first one included', async () => {
    const secure = transport()
    secure.fetch.mockImplementation(async () => new Response('{"ok":true}'))
    const report = { steps: [] }
    const rejected = new Error('Attestation failed')
    const connect = vi
      .fn<
        (
          signal: AbortSignal,
          onVerificationAttempt: (host: string, attempt: unknown) => void,
        ) => Promise<ReturnType<typeof transport>>
      >()
      .mockImplementationOnce(async (_signal, onVerificationAttempt) => {
        onVerificationAttempt('harness.example', { error: rejected })
        throw rejected
      })
      .mockImplementationOnce(async (_signal, onVerificationAttempt) => {
        onVerificationAttempt('harness.example', { report })
        return secure
      })
    const client = new HarnessClient(
      'https://harness.example',
      async () => 'clerk',
      connect as never,
    )
    const watcher = vi.fn()
    const stop = client.watchVerification(watcher)

    await expect(client.post('/v1/session', {})).rejects.toBe(rejected)
    await client.post('/v1/session', {})
    // The connection tells the client of the attempts it makes later, as
    // when it verifies the enclave again; a watcher that stopped is not told.
    const later = connect.mock.calls[1][1]
    later('harness.example', { error: rejected })
    stop()
    later('harness.example', { report })

    expect(watcher.mock.calls).toEqual([
      [{ error: rejected }],
      [{ report }],
      [{ error: rejected }],
    ])
  })
  it('abandons an attestation that stalls and verifies the enclave again', async () => {
    fakeTimeouts()
    const fresh = transport()
    fresh.fetch.mockResolvedValue(new Response('{"ok":true}'))
    const connect = vi
      .fn<(signal: AbortSignal) => Promise<ReturnType<typeof transport>>>()
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValueOnce(fresh)
    const client = new HarnessClient(
      'https://harness.example',
      async () => 'clerk',
      connect,
    )

    const stuck = expect(client.post('/v1/session', {})).rejects.toMatchObject({
      code: 'CONNECTION',
      message:
        'The chat service could not be verified in time. Check your connection and try again.',
    })
    await vi.advanceTimersByTimeAsync(20_000)
    await stuck
    expect(connect.mock.calls[0][0].aborted).toBe(true)

    await expect(client.post('/v1/session', {})).resolves.toEqual({
      ok: true,
    })
    expect(connect).toHaveBeenCalledTimes(2)
    expect(fresh.fetch).toHaveBeenCalledExactlyOnceWith(
      'https://harness.example/v1/session',
      expect.objectContaining({ method: 'POST', body: '{}' }),
    )
  })
  it('verifies the enclave again after a verification that failed', async () => {
    const secure = transport()
    secure.fetch.mockImplementation(async () => new Response('{"ok":true}'))
    const rejected = new Error('Attestation failed')
    const connect = vi
      .fn<(signal: AbortSignal) => Promise<ReturnType<typeof transport>>>()
      .mockRejectedValueOnce(rejected)
      .mockResolvedValueOnce(secure)
    const client = new HarnessClient(
      'https://harness.example',
      async () => 'clerk',
      connect,
    )

    await expect(client.post('/v1/session', {})).rejects.toBe(rejected)
    expect(secure.fetch).not.toHaveBeenCalled()

    await expect(client.post('/v1/session', {})).resolves.toEqual({
      ok: true,
    })
    expect(connect).toHaveBeenCalledTimes(2)
  })
  it('does not send a request while an expired verification cannot be made again in time', async () => {
    fakeTimeouts()
    const secure = transport()
    secure.fetch.mockImplementation(async () => new Response('{"ok":true}'))
    const client = new HarnessClient(
      'https://harness.example',
      async () => 'clerk',
      async () => secure,
    )
    await client.post('/v1/session', {})
    secure.fetch.mockClear()
    secure.ensureVerified.mockReturnValueOnce(new Promise(() => {}))

    const stuck = expect(client.post('/v1/session', {})).rejects.toMatchObject({
      code: 'CONNECTION',
      message:
        'The chat service could not be verified in time. Check your connection and try again.',
    })
    await vi.advanceTimersByTimeAsync(20_000)
    await stuck
    expect(secure.ensureVerified.mock.lastCall?.[0].signal.aborted).toBe(true)
    expect(secure.fetch).not.toHaveBeenCalled()

    await expect(client.post('/v1/session', {})).resolves.toEqual({
      ok: true,
    })
  })
  describe('a connection that stalls', () => {
    function deferred<T>() {
      let resolve!: (value: T) => void
      const promise = new Promise<T>((done) => {
        resolve = done
      })
      return { promise, resolve }
    }
    // A transport whose requests never answer, and fail as fetch does when
    // their signal ends them.
    function stalled() {
      const secure = transport()
      secure.fetch.mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(init.signal!.reason),
            )
          }),
      )
      const client = new HarnessClient(
        'https://harness.example',
        async () => 'clerk',
        async () => secure,
      )
      const signalOf = (call: number): AbortSignal | undefined =>
        secure.fetch.mock.calls[call][1].signal
      return { secure, client, signalOf }
    }
    function track<T>(request: Promise<T>) {
      const outcome: { settled: boolean; failure?: unknown } = {
        settled: false,
      }
      void request.then(
        () => {
          outcome.settled = true
        },
        (failure: unknown) => {
          outcome.settled = true
          outcome.failure = failure
        },
      )
      return outcome
    }

    it.each([
      { path: '/v1/voice/session', input: { threadId: 't' } },
      { path: '/v1/voice/runs', input: { ticket: 'ticket-1' } },
      { path: '/v1/threads/delete', input: { id: 't', local: true } },
      { path: '/v1/threads/search', input: { query: 'peroxide', limit: 20 } },
      { path: '/v1/threads/steer', input: { threadId: 't', runId: 'r' } },
      { path: '/v1/metadata/image', input: { url: 'https://a.example/p' } },
    ] as const)(
      'fails a request to $path it does not answer in time as a lost connection',
      async ({ path, input }) => {
        fakeTimeouts()
        const { secure, client, signalOf } = stalled()
        const request = track(client.post(path, input))
        await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1)
        expect(secure.fetch).toHaveBeenCalledOnce()
        expect(request.settled).toBe(false)

        await vi.advanceTimersByTimeAsync(1)

        expect(request.failure).toBeInstanceOf(HarnessError)
        expect(request.failure).toMatchObject({
          status: undefined,
          detail: { code: 'CONNECTION', action: 'retry' },
        })
        expect(signalOf(0)?.aborted).toBe(true)
      },
    )

    it.each([
      { path: '/v1/threads/delete', input: { id: 't' } },
      { path: '/v1/threads/delete', input: { id: 't', bunker: true } },
      { path: '/v1/threads/delete-all', input: { bunker: true } },
    ] as const)(
      'allows a cold start for Bunker cleanup but still bounds a stalled $path',
      async ({ path, input }) => {
        fakeTimeouts()
        const { client, signalOf } = stalled()
        const request = track(client.post(path, input))
        await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)
        expect(request.settled).toBe(false)
        expect(signalOf(0)?.aborted).toBe(false)
        await vi.advanceTimersByTimeAsync(
          BUNKER_DELETE_TIMEOUT_MS - REQUEST_TIMEOUT_MS,
        )
        expect(request.failure).toMatchObject({
          detail: { code: 'CONNECTION', action: 'retry' },
        })
        expect(signalOf(0)?.aborted).toBe(true)
      },
    )

    it('fails a request about a chat in time while the account token it waits for stalls', async () => {
      fakeTimeouts()
      const secure = transport()
      const client = new HarnessClient(
        'https://harness.example',
        () => new Promise<string>(() => {}),
        async () => secure,
      )
      const listing = track(client.post('/v1/threads/list', {}))

      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)

      expect(listing.failure).toBeInstanceOf(HarnessError)
      expect(listing.failure).toMatchObject({
        detail: { code: 'CONNECTION', action: 'retry' },
      })
      expect(secure.fetch).not.toHaveBeenCalled()
    })

    it('gives a request about a chat the time its body takes to send', async () => {
      fakeTimeouts()
      const { secure, client, signalOf } = stalled()
      const answered = deferred<Response>()
      secure.fetch.mockReturnValueOnce(answered.promise)
      const editing = track(
        client.post('/v1/threads/messages/update', {
          threadId: 't',
          messageId: 'm',
          local: true,
          thread: { messages: [{ content: 'x'.repeat(1 << 20) }] },
        }),
      )

      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS * 2)
      expect(editing.settled).toBe(false)
      expect(signalOf(0)?.aborted).toBe(false)
      answered.resolve(Response.json({ thread: null }))
      await vi.advanceTimersByTimeAsync(0)

      expect(editing).toEqual({ settled: true })
    })

    // A character outside ASCII takes more than one byte to send: each of
    // these takes three.
    it('gives a request about a chat the time each byte of its text takes to send', async () => {
      fakeTimeouts()
      const { client, signalOf } = stalled()
      const text = '€'.repeat(1 << 20)
      const editing = track(
        client.post('/v1/threads/messages/update', {
          threadId: 't',
          messageId: 'm',
          content: text,
        }),
      )

      // Past the time its characters, counted as bytes, would take.
      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS * 3)

      expect(editing.settled).toBe(false)
      expect(signalOf(0)?.aborted).toBe(false)
    })

    it('ends a request its caller ended as the caller did', async () => {
      fakeTimeouts()
      const { client } = stalled()
      const caller = new AbortController()
      const listing = track(client.post('/v1/threads/list', {}, caller.signal))
      await vi.advanceTimersByTimeAsync(0)

      caller.abort()
      await vi.advanceTimersByTimeAsync(0)

      expect(listing.failure).toBeInstanceOf(DOMException)
      expect(listing.failure).toMatchObject({ name: 'AbortError' })
    })

    it('leaves a request that may take long, as deleting every chat, to finish', async () => {
      fakeTimeouts()
      const { client, signalOf } = stalled()
      const deleting = track(client.post('/v1/threads/delete-all', {}))

      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS * 2)

      expect(signalOf(0)?.aborted).not.toBe(true)
      expect(deleting.settled).toBe(false)
    })
  })
  it('does not send keys or JWTs to arbitrary URLs', async () => {
    const secure = transport()
    const client = new HarnessClient(
      'https://harness.example',
      async () => 'clerk',
      async () => secure,
    )
    for (const path of [
      'https://other.example/v1/session',
      '//other.example/v1/session',
      '/v1/../session',
      '/v1/session?key=secret',
    ])
      await expect(
        client.post(path as HarnessRoute, { key: 'cek' }),
      ).rejects.toBeInstanceOf(HarnessError)
    expect(secure.fetch).not.toHaveBeenCalled()
    expect(
      () =>
        new HarnessClient(
          'http://harness.example',
          async () => null,
          async () => secure,
        ),
    ).toThrow(HarnessError)
  })
})

describe('chat access a signed-in client mints', () => {
  const CONTROLPLANE = API_BASE_URL || 'https://api.tinfoil.sh'
  const expiresAt = () => new Date(Date.now() + 15 * 60_000).toISOString()
  // What each request to the harness carried as its chat access.
  const access = (secure: ReturnType<typeof transport>) =>
    secure.fetch.mock.calls.map((call) =>
      new Headers(call[1].headers).get(INFERENCE_KEY_HEADER),
    )
  const connect = (secure: ReturnType<typeof transport>) => {
    const client = new HarnessClient(
      'https://harness.example',
      async () => 'clerk',
      async () => secure,
    )
    const reported: RateLimit[] = []
    client.onRateLimit = (rateLimit) => reported.push(rateLimit)
    return { client, reported }
  }
  const needsAccess = () =>
    Response.json(
      {
        error: {
          code: 'CREDENTIAL_REQUIRED',
          message: 'Chat access expired',
          action: 'reauthenticate',
        },
      },
      { status: 401, headers: SEALED },
    )

  it('publishes Pro and standard Chat usage windows and clears them on a token-only plan', async () => {
    const proWindows = ['session', 'day', 'month'].map((id, index) => ({
      id,
      used_percent: [15, 30, 80][index],
      resets_at: '2030-01-01T00:00:00Z',
    }))
    const chatWindows = [
      {
        id: 'session',
        window_hours: 3,
        used_percent: 25,
        resets_at: '2030-01-01T03:00:00Z',
        resets_in_full: true,
      },
      {
        id: 'day',
        window_hours: 24,
        used_percent: 12.5,
        resets_at: '2030-01-02T00:00:00Z',
        resets_in_full: true,
      },
      {
        id: 'month',
        used_percent: 4,
        resets_at: '2030-02-01T00:00:00Z',
        resets_in_full: true,
      },
    ]
    let rateLimit: Record<string, unknown> = {
      plan: 'pro',
      plan_name: ' Tinfoil Plus ',
      windows: [...proWindows].reverse(),
    }
    vi.stubGlobal('fetch', async () =>
      Response.json({
        key: 'chat-token',
        expires_at: expiresAt(),
        rate_limit: rateLimit,
      }),
    )
    const { client, reported } = connect(transport())
    await client.refreshUsage()
    expect(reported.at(-1)).toEqual({
      kind: 'hourly',
      plan: 'pro',
      plan_name: 'Tinfoil Plus',
      windows: proWindows,
    })
    rateLimit = { plan: 'chat', windows: [...chatWindows].reverse() }
    await client.refreshUsage()
    expect(reported.at(-1)).toEqual({
      kind: 'hourly',
      plan: 'chat',
      windows: chatWindows,
    })
    rateLimit = { plan: 'max', windows: proWindows }
    await client.refreshUsage()
    expect(reported.at(-1)).toEqual({ kind: 'hourly' })

    // Organization workspaces accept standard Chat windows, never Max.
    const workspaceReported: RateLimit[] = []
    const workspaceClient = new HarnessClient(
      'https://harness.example',
      async () => 'clerk',
      async () => transport(),
      'org_acme',
    )
    workspaceClient.onRateLimit = (limit) => workspaceReported.push(limit)
    rateLimit = { plan: 'chat', windows: chatWindows }
    await workspaceClient.refreshUsage()
    expect(workspaceReported.at(-1)).toEqual({
      kind: 'hourly',
      plan: 'chat',
      windows: chatWindows,
    })
    rateLimit = { plan: 'pro', plan_name: 'Tinfoil Plus', windows: proWindows }
    const count = workspaceReported.length
    await workspaceClient.refreshUsage()
    expect(workspaceReported.slice(count)).toEqual([{ kind: 'hourly' }])
    workspaceClient.dispose()
  })

  it('reuses subscriber access until a refill needs a fresh count', async () => {
    const controlplane = vi.fn<typeof fetch>(async () =>
      Response.json({
        key: 'chat-token',
        expires_at: expiresAt(),
        is_free_tier: false,
        rate_limit: {
          max_input_tokens: 1000,
          input_tokens_used: 10,
          input_tokens_remaining: 990,
          window_hours: 5,
          resets_at: '2026-10-23T00:00:00Z',
        },
      }),
    )
    vi.stubGlobal('fetch', controlplane)
    const secure = transport()
    secure.fetch.mockImplementation(async () => Response.json({}))
    const { client, reported } = connect(secure)
    await client.post('/v1/session', {})
    await client.post('/v1/threads/turn', {})
    expect(controlplane).toHaveBeenCalledTimes(1)
    expect(String(controlplane.mock.calls[0][0])).toBe(
      `${CONTROLPLANE}/api/chat/token`,
    )
    expect(
      new Headers(controlplane.mock.calls[0][1]?.headers).get('Authorization'),
    ).toBe('Bearer clerk')
    expect(access(secure)).toEqual(['chat-token', 'chat-token'])
    expect(reported).toEqual([
      {
        kind: 'hourly',
        inputTokens: { max: 1000, used: 10, remaining: 990 },
        windowHours: 5,
        resetsAt: '2026-10-23T00:00:00Z',
      },
    ])

    controlplane.mockImplementation(async () =>
      Response.json({
        key: 'renewed-token',
        expires_at: expiresAt(),
        rate_limit: {
          window_hours: 5,
          max_input_tokens: 1000,
          input_tokens_used: 4,
          input_tokens_remaining: 996,
          resets_at: '2026-10-23T02:00:00Z',
        },
      }),
    )
    await Promise.all([client.refreshUsage(), client.refreshUsage()])
    expect(controlplane).toHaveBeenCalledTimes(2)
    expect(reported.at(-1)).toEqual({
      kind: 'hourly',
      windowHours: 5,
      inputTokens: { max: 1000, used: 4, remaining: 996 },
      resetsAt: '2026-10-23T02:00:00Z',
    })
  })

  it("sends the account's free key only without a subscription", async () => {
    const controlplane = vi.fn<typeof fetch>(async (url) =>
      String(url).endsWith('/api/chat/token')
        ? new Response('{}', { status: 402 })
        : Response.json({
            key: 'free_key',
            expires_at: expiresAt(),
            is_free_tier: true,
            rate_limit: { max_requests: 10, remaining: 7 },
          }),
    )
    vi.stubGlobal('fetch', controlplane)
    const secure = transport()
    secure.fetch.mockImplementation(async () => Response.json({}))
    const { client, reported } = connect(secure)
    await client.post('/v1/threads/turn', {})
    expect(controlplane.mock.calls.map((call) => String(call[0]))).toEqual([
      `${CONTROLPLANE}/api/chat/token`,
      `${CONTROLPLANE}/api/keys/chat`,
    ])
    expect(access(secure)).toEqual(['free_key'])
    expect(reported).toEqual([
      { kind: 'free_daily', maxRequests: 10, remaining: 7 },
    ])
  })

  it('asks for chat access again a minute after a run stops at the free daily limit, which an account that subscribed meanwhile gets', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    let subscribed = false
    const controlplane = vi.fn<typeof fetch>(async (url) =>
      String(url).endsWith('/api/chat/token')
        ? subscribed
          ? Response.json({ key: 'chat-token', expires_at: expiresAt() })
          : new Response('{}', { status: 402 })
        : Response.json({
            key: 'free_key',
            expires_at: expiresAt(),
            is_free_tier: true,
            rate_limit: { max_requests: 10, remaining: 0 },
          }),
    )
    vi.stubGlobal('fetch', controlplane)
    const secure = transport()
    secure.fetch.mockImplementation(async (url: string) =>
      url.endsWith('/v1/threads/follow')
        ? new Response(
            stream(
              `id: 1\ndata: ${JSON.stringify({ type: 'RUN_ERROR', threadId: 't', runId: 'r', message: 'The daily quota is exhausted', code: 'QUOTA_EXHAUSTED', kind: 'free_daily', action: 'wait' })}\n\n`,
            ),
            { headers: { 'Content-Type': 'text/event-stream' } },
          )
        : Response.json({}),
    )
    const { client } = connect(secure)
    onTestFinished(() => client.dispose())
    const minted = () =>
      controlplane.mock.calls.map((call) => new URL(String(call[0])).pathname)
    for await (const _frame of client.events('/v1/threads/follow', {
      threadId: 't',
      runId: 'r',
    }));
    expect(minted()).toEqual(['/api/chat/token', '/api/keys/chat'])

    // The account subscribes after its run stopped at the limit. The free
    // key goes on until it is due to be checked, without asking each time.
    subscribed = true
    await client.post('/v1/threads/list', {})
    expect(minted()).toHaveLength(2)
    vi.advanceTimersByTime(60_000)
    await client.post('/v1/threads/list', {})
    expect(minted().at(-1)).toBe('/api/chat/token')
    expect(access(secure)).toEqual(['free_key', 'free_key', 'chat-token'])
  })

  it('keeps an hourly cap until it lifts and shows it where access is needed', async () => {
    const resetsAt = new Date(Date.now() + 30 * 60_000).toISOString()
    const controlplane = vi.fn<typeof fetch>(async () =>
      Response.json(
        {
          error: 'You have reached your hourly usage limit.',
          code: 'HOURLY_LIMIT_REACHED',
          resets_at: resetsAt,
          rate_limit: {
            window_hours: 4,
            max_output_tokens: 100,
            output_tokens_used: 100,
            output_tokens_remaining: 0,
          },
        },
        { status: 429 },
      ),
    )
    vi.stubGlobal('fetch', controlplane)
    const secure = transport()
    secure.fetch.mockImplementation(async (url: string, init: RequestInit) =>
      url.endsWith('/v1/threads/turn') &&
      !new Headers(init.headers).has(INFERENCE_KEY_HEADER)
        ? needsAccess()
        : Response.json({ ok: true }),
    )
    const { client, reported } = connect(secure)
    await expect(client.post('/v1/session', {})).resolves.toEqual({ ok: true })
    await expect(client.post('/v1/threads/turn', {})).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
      detail: {
        kind: 'hourly',
        resetsAt,
        message: 'You have reached your 4-hour usage limit.',
      },
    })
    // Neither asked again with each request nor downgraded to a free key.
    expect(controlplane).toHaveBeenCalledTimes(1)
    expect(reported).toEqual([
      {
        kind: 'hourly',
        windowHours: 4,
        outputTokens: { max: 100, used: 100, remaining: 0 },
        maxRequests: 0,
        remaining: 0,
        resetsAt,
      },
    ])
    // Renewing asks again, as when the cap may have lifted.
    controlplane.mockImplementation(async () =>
      Response.json({ key: 'chat-token', expires_at: expiresAt() }),
    )
    await client.renewCredential()
    expect(reported.at(-1)).toEqual({ kind: null })
    await expect(client.post('/v1/threads/turn', {})).resolves.toEqual({
      ok: true,
    })
    expect(controlplane).toHaveBeenCalledTimes(2)
  })

  it("shows a subscriber's last token only to an import at the hourly cap, and forgets it once the subscription ends", async () => {
    const capped = () =>
      Response.json(
        {
          error: 'You have reached your hourly usage limit.',
          code: 'HOURLY_LIMIT_REACHED',
        },
        { status: 429 },
      )
    const controlplane = vi.fn<typeof fetch>(async () => capped())
    // The first token is due for renewal at once.
    controlplane.mockImplementationOnce(async () =>
      Response.json({
        key: 'chat-token',
        expires_at: new Date(Date.now() + 60_000).toISOString(),
      }),
    )
    vi.stubGlobal('fetch', controlplane)
    const secure = transport()
    // The chat service takes an import from a subscriber alone.
    const needsSubscription = () =>
      Response.json(
        {
          error: {
            code: 'SUBSCRIPTION_REQUIRED',
            message: 'This needs a Tinfoil Chat subscription',
            action: 'stop',
          },
        },
        { status: 403, headers: SEALED },
      )
    secure.fetch.mockImplementation(async (url: string, init: RequestInit) =>
      url.endsWith('/v1/import') &&
      !new Headers(init.headers).has(INFERENCE_KEY_HEADER)
        ? needsSubscription()
        : Response.json({ ok: true }),
    )
    const archive = () => {
      const form = new FormData()
      form.append('file', new Blob(['{}']), 'conversations.json')
      return form
    }
    const { client } = connect(secure)
    await client.post('/v1/threads/list', {})
    await client.post('/v1/threads/list', {})
    await client.multipart('/v1/import', archive())
    expect(access(secure)).toEqual(['chat-token', null, 'chat-token'])

    // A subscriber this page was given no token for is told of the cap.
    const fresh = connect(secure).client
    await expect(
      fresh.multipart('/v1/import', archive()),
    ).rejects.toMatchObject({ code: 'QUOTA_EXHAUSTED' })

    // The subscription ends, and the free key cannot be had for now.
    controlplane.mockImplementation(async (url) =>
      String(url).endsWith('/api/chat/token')
        ? new Response('{}', { status: 402 })
        : new Response('{}', { status: 503 }),
    )
    await client.renewCredential().catch(() => {})
    await expect(
      client.multipart('/v1/import', archive()),
    ).rejects.toMatchObject({ status: 503 })
    expect(access(secure).slice(3)).toEqual([null, null])
  })

  it.each([
    { status: 429, code: 'RATE_LIMITED', retryAfter: null, heldMs: 60_000 },
    { status: 503, code: 'UPSTREAM_REFUSED', retryAfter: null, heldMs: 60_000 },
    { status: 403, code: 'UPSTREAM_REFUSED', retryAfter: null, heldMs: 60_000 },
    { status: 429, code: 'RATE_LIMITED', retryAfter: '120', heldMs: 120_000 },
  ])(
    'keeps a $status refusal (Retry-After: $retryAfter) for $heldMs ms before asking again',
    async ({ status, code, retryAfter, heldMs }) => {
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        const controlplane = vi.fn<typeof fetch>(
          async () =>
            new Response('{}', {
              status,
              headers: retryAfter ? { 'Retry-After': retryAfter } : {},
            }),
        )
        vi.stubGlobal('fetch', controlplane)
        const secure = transport()
        secure.fetch.mockImplementation(async () => needsAccess())
        const { client } = connect(secure)
        const first = await client
          .post('/v1/threads/turn', {})
          .catch((cause: unknown) => cause)
        expect(first).toBeInstanceOf(HarnessError)
        expect(first).toMatchObject({ status, code })
        expect(controlplane).toHaveBeenCalledOnce()

        vi.advanceTimersByTime(heldMs - 1)
        await expect(client.post('/v1/threads/turn', {})).rejects.toBe(first)
        expect(controlplane).toHaveBeenCalledOnce()

        vi.advanceTimersByTime(1)
        const next = await client
          .post('/v1/threads/turn', {})
          .catch((cause: unknown) => cause)
        expect(next).toBeInstanceOf(HarnessError)
        expect(next).not.toBe(first)
        expect(next).toMatchObject({ status, code })
        expect(controlplane).toHaveBeenCalledTimes(2)
        expect(access(secure)).toEqual([null, null, null, null, null, null])
      } finally {
        vi.useRealTimers()
      }
    },
  )

  it('mints again when the harness refuses the access it was sent', async () => {
    const keys = ['old-token', 'new-token']
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () =>
        Response.json({ key: keys.shift(), expires_at: expiresAt() }),
      ),
    )
    const secure = transport()
    secure.fetch
      .mockResolvedValueOnce(needsAccess())
      .mockResolvedValueOnce(Response.json({ ok: true }))
    const { client } = connect(secure)
    await expect(client.post('/v1/threads/turn', {})).resolves.toEqual({
      ok: true,
    })
    expect(access(secure)).toEqual(['old-token', 'new-token'])
  })

  it('mints with the refreshed Clerk session before retrying a turn', async () => {
    const controlplane = vi.fn<typeof fetch>(async (_url, init) =>
      new Headers(init?.headers).get('Authorization') === 'Bearer expired'
        ? new Response('{}', { status: 401 })
        : Response.json({ key: 'fresh-chat-token', expires_at: expiresAt() }),
    )
    vi.stubGlobal('fetch', controlplane)
    const secure = transport()
    secure.fetch.mockImplementation(async (_url: string, init: RequestInit) => {
      const headers = new Headers(init.headers)
      if (headers.get('Authorization') === 'Bearer expired')
        return Response.json(
          {
            error: {
              code: 'UNAUTHENTICATED',
              message: 'Expired session',
              action: 'reauthenticate',
            },
          },
          { status: 401, headers: SEALED },
        )
      return headers.has(INFERENCE_KEY_HEADER)
        ? Response.json({ ok: true })
        : needsAccess()
    })
    const client = new HarnessClient(
      'https://harness.example',
      vi.fn().mockResolvedValueOnce('expired').mockResolvedValue('fresh'),
      async () => secure,
    )
    await expect(client.post('/v1/threads/turn', {})).resolves.toEqual({
      ok: true,
    })
    expect(access(secure)).toEqual([null, 'fresh-chat-token'])
    expect(
      controlplane.mock.calls.map((call) =>
        new Headers(call[1]?.headers).get('Authorization'),
      ),
    ).toEqual(['Bearer expired', 'Bearer fresh'])
  })

  it('keeps valid access through transient refresh failures but honors a cap', async () => {
    const controlplane = stubChatAccess('held-token')
    const secure = transport()
    secure.fetch.mockImplementation(async (_url: string, init: RequestInit) =>
      new Headers(init.headers).has(INFERENCE_KEY_HEADER)
        ? Response.json({ ok: true })
        : needsAccess(),
    )
    const { client } = connect(secure)
    await client.post('/v1/threads/turn', {})
    controlplane.mockImplementation(
      async () => new Response('{}', { status: 503 }),
    )
    await expect(client.renewCredential()).rejects.toMatchObject({
      status: 503,
    })
    await expect(client.post('/v1/threads/turn', {})).resolves.toEqual({
      ok: true,
    })
    expect(access(secure)).toEqual(['held-token', 'held-token'])

    controlplane.mockImplementation(async () =>
      Response.json(
        {
          code: 'HOURLY_LIMIT_REACHED',
          resets_at: expiresAt(),
        },
        { status: 429 },
      ),
    )
    await expect(client.renewCredential()).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
    })
    await expect(client.post('/v1/threads/turn', {})).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
    })
    expect(access(secure).slice(2)).toEqual([null, null])
  })

  it('replaces a pending mint without letting its late answer restore old access', async () => {
    let release!: (response: Response) => void
    let started!: () => void
    const reached = new Promise<void>((resolve) => {
      started = resolve
    })
    const held = new Promise<Response>((resolve) => {
      release = resolve
    })
    const controlplane = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(() => {
        started()
        return held
      })
      .mockImplementation(async () =>
        Response.json({ key: 'renewed-token', expires_at: expiresAt() }),
      )
    vi.stubGlobal('fetch', controlplane)
    const secure = transport()
    secure.fetch.mockImplementation(async () => Response.json({ ok: true }))
    const { client, reported } = connect(secure)
    const previous = client.post('/v1/session', {})
    await reached
    const renewal = client.renewCredential()
    try {
      await vi.waitFor(() => expect(controlplane).toHaveBeenCalledTimes(2))
      await renewal
    } finally {
      release(
        Response.json({
          key: 'old-token',
          expires_at: expiresAt(),
          rate_limit: { max_requests: 5, remaining: 0 },
        }),
      )
    }
    await previous
    await client.post('/v1/threads/turn', {})
    expect(access(secure)).not.toContain('old-token')
    expect(access(secure).at(-1)).toBe('renewed-token')
    expect(reported).toEqual([{ kind: null }])
  })

  it.each([true, false])(
    'drops only denied subscriber access when the free-key fallback fails (subscriber: %s)',
    async (subscriber) => {
      let lostSubscription = false
      const controlplane = vi.fn<typeof fetch>(async (url) => {
        if (String(url).endsWith('/api/chat/token'))
          return subscriber && !lostSubscription
            ? Response.json({
                key: 'subscriber-token',
                expires_at: expiresAt(),
              })
            : new Response('{}', { status: 402 })
        return lostSubscription
          ? new Response('{}', { status: 503 })
          : Response.json({ key: 'free_key', expires_at: expiresAt() })
      })
      vi.stubGlobal('fetch', controlplane)
      const secure = transport()
      secure.fetch.mockImplementation(
        async (_url: string, init: RequestInit) =>
          new Headers(init.headers).has(INFERENCE_KEY_HEADER)
            ? Response.json({ ok: true })
            : needsAccess(),
      )
      const { client } = connect(secure)
      await client.post('/v1/threads/turn', {})
      lostSubscription = true
      await expect(client.renewCredential()).rejects.toMatchObject({
        status: 503,
      })
      const next = client.post('/v1/threads/turn', {})
      if (subscriber) {
        await expect(next).rejects.toMatchObject({ status: 503 })
        expect(access(secure)).toEqual(['subscriber-token', null, null])
      } else {
        await expect(next).resolves.toEqual({ ok: true })
        expect(access(secure)).toEqual(['free_key', 'free_key'])
      }
    },
  )
})

describe('chat paid with API credits past the hourly limit', () => {
  const MINUTE_MS = 60_000
  const BALANCE_DOLLARS = 12.34
  const exhausted = {
    max_output_tokens: 100,
    output_tokens_used: 100,
    output_tokens_remaining: 0,
  }
  // The control plane's refusal at the hourly limit, with what it says of
  // paying with API credits where it offers them.
  const capped = (resetsAt: number, credits?: object) =>
    Response.json(
      {
        error: 'You have reached your hourly usage limit.',
        code: 'HOURLY_LIMIT_REACHED',
        resets_at: new Date(resetsAt).toISOString(),
        rate_limit: exhausted,
        ...(credits ? { credits } : {}),
      },
      { status: 429 },
    )
  // Chat access the control plane gives, billed to the owner's API credits
  // where it says so. It lasts longer than the hourly limit has left.
  const granted = (key: string, resetsAt: number, billing?: string) =>
    Response.json({
      key,
      expires_at: new Date(Date.now() + 10 * MINUTE_MS).toISOString(),
      is_free_tier: false,
      rate_limit: { ...exhausted, resets_at: new Date(resetsAt).toISOString() },
      ...(billing
        ? {
            billing,
            credits: { available: true, balance_dollars: BALANCE_DOLLARS },
          }
        : {}),
    })
  // The query each mint of chat access asked the control plane with.
  const mints = (controlplane: ReturnType<typeof vi.fn<typeof fetch>>) =>
    controlplane.mock.calls.map(([url]) => new URL(String(url)).search)
  // What each request to the harness carried as its chat access.
  const access = (secure: ReturnType<typeof transport>) =>
    secure.fetch.mock.calls.map((call) =>
      new Headers(call[1].headers).get(INFERENCE_KEY_HEADER),
    )
  // A harness that takes a turn only with chat access.
  const harness = () => {
    const secure = transport()
    secure.fetch.mockImplementation(async (_url: string, init: RequestInit) =>
      new Headers(init.headers).has(INFERENCE_KEY_HEADER)
        ? Response.json({ ok: true })
        : Response.json(
            {
              error: {
                code: 'CREDENTIAL_REQUIRED',
                message: 'Chat access expired',
                action: 'reauthenticate',
              },
            },
            { status: 401, headers: SEALED },
          ),
    )
    return secure
  }
  const connect = (secure: ReturnType<typeof transport>) => {
    const client = new HarnessClient(
      'https://harness.example',
      async () => 'clerk',
      async () => secure,
    )
    const reported: (ChatCredits | null)[] = []
    client.onCredits = (credits) => reported.push(credits)
    onTestFinished(() => client.dispose())
    return { client, reported }
  }

  it('pays with API credits only once the offer is accepted, and not past the limit', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const resetsAt = Date.now() + 3 * MINUTE_MS
    const controlplane = vi.fn<typeof fetch>(async () =>
      capped(resetsAt, { available: true, balance_dollars: BALANCE_DOLLARS }),
    )
    vi.stubGlobal('fetch', controlplane)
    const secure = harness()
    const { client, reported } = connect(secure)
    await expect(client.post('/v1/threads/turn', {})).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
      detail: { kind: 'hourly' },
    })
    expect(reported).toEqual([
      { mode: 'offered', until: resetsAt, balanceDollars: BALANCE_DOLLARS },
    ])

    controlplane.mockImplementation(async () =>
      granted('credits-token', resetsAt, 'credits'),
    )
    await client.acceptCredits(resetsAt)
    await client.post('/v1/threads/turn', {})
    expect(mints(controlplane)).toEqual(['', '?billing=credits'])
    expect(reported.at(-1)).toEqual({
      mode: 'credits',
      until: resetsAt,
      balanceDollars: BALANCE_DOLLARS,
    })
    expect(access(secure)).toEqual([null, null, 'credits-token'])

    // The token outlives the hourly limit, whose reset sends new requests
    // back to the subscription.
    controlplane.mockImplementation(async () =>
      granted('included-token', resetsAt + 60 * MINUTE_MS),
    )
    vi.advanceTimersByTime(resetsAt - Date.now())
    expect(reported.at(-1)).toBeNull()
    await client.post('/v1/threads/turn', {})
    expect(mints(controlplane)).toEqual(['', '?billing=credits', ''])
    expect(access(secure).at(-1)).toBe('included-token')
  })

  it('requires confirmation for each limit even with the workspace switch enabled', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const firstReset = Date.now() + 3 * MINUTE_MS
    const secondReset = firstReset + 60 * MINUTE_MS
    let reset = firstReset
    const controlplane = vi.fn<typeof fetch>(async (url) =>
      new URL(String(url)).searchParams.has('billing')
        ? granted('confirmed', reset, 'credits')
        : capped(reset, { available: true }),
    )
    vi.stubGlobal('fetch', controlplane)
    const secure = harness()
    const { client, reported } = connect(secure)
    client.allowCredits(true)
    await expect(client.post('/v1/threads/turn', {})).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
    })
    expect(mints(controlplane)).toEqual([''])
    await client.acceptCredits(firstReset)
    await client.post('/v1/threads/turn', {})
    expect(access(secure).at(-1)).toBe('confirmed')

    // The limit resets, and is reached again.
    reset = secondReset
    vi.advanceTimersByTime(firstReset - Date.now())
    await expect(client.post('/v1/threads/turn', {})).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
    })
    expect(reported.at(-1)).toEqual({ mode: 'offered', until: secondReset })
    await expect(client.acceptCredits(firstReset)).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
    })
    expect(mints(controlplane)).toEqual(['', '?billing=credits', '', ''])
    await client.acceptCredits(secondReset)
    expect(mints(controlplane).at(-1)).toBe('?billing=credits')
  })

  it('drops a failed acceptance and refuses a paid token after the earlier reset', async () => {
    const until = Date.now() + 30 * MINUTE_MS
    const controlplane = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => capped(until, { available: true }))
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockImplementationOnce(async () => capped(until, { available: true }))
      .mockImplementationOnce(async () =>
        granted('expired', Date.now() - MINUTE_MS, 'credits'),
      )
    vi.stubGlobal('fetch', controlplane)
    const secure = harness()
    const { client } = connect(secure)
    client.allowCredits(true)
    await expect(client.renewCredential()).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
    })
    await expect(client.acceptCredits(until)).rejects.toThrow('offline')
    await expect(client.renewCredential()).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
    })
    await expect(client.acceptCredits(until)).rejects.toThrow(/expired/)
    controlplane.mockImplementationOnce(async () =>
      capped(until, { available: true }),
    )
    await expect(client.post('/v1/threads/turn', {})).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
    })
    expect(mints(controlplane)).toEqual([
      '',
      '?billing=credits',
      '',
      '?billing=credits',
      '',
    ])
    expect(access(secure)).toEqual([null, null])
  })

  it('allows no credits for an offer that lapsed before it was accepted', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const resetsAt = Date.now() + 3 * MINUTE_MS
    const controlplane = vi.fn<typeof fetch>(async () =>
      capped(resetsAt, { available: true }),
    )
    vi.stubGlobal('fetch', controlplane)
    const secure = harness()
    const { client, reported } = connect(secure)
    await expect(client.post('/v1/threads/turn', {})).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
    })
    expect(reported.at(-1)).toEqual({ mode: 'offered', until: resetsAt })

    // The limit resets before the user answers.
    controlplane.mockImplementation(async () =>
      granted('included-token', resetsAt + 60 * MINUTE_MS),
    )
    vi.advanceTimersByTime(resetsAt - Date.now())
    await expect(client.acceptCredits(resetsAt)).resolves.toBe(false)
    await client.post('/v1/threads/turn', {})
    expect(mints(controlplane)).toEqual(['', ''])
    expect(access(secure).at(-1)).toBe('included-token')
  })

  it('stops paying with API credits as soon as the user turns them off', async () => {
    const resetsAt = Date.now() + 30 * MINUTE_MS
    const controlplane = vi.fn<typeof fetch>(async () =>
      granted('credits-token', resetsAt, 'credits'),
    )
    vi.stubGlobal('fetch', controlplane)
    const secure = harness()
    const { client, reported } = connect(secure)
    controlplane.mockImplementationOnce(async () =>
      capped(resetsAt, { available: true }),
    )
    await expect(client.post('/v1/threads/turn', {})).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
    })
    await client.acceptCredits(resetsAt)
    await client.post('/v1/threads/turn', {})
    expect(access(secure).at(-1)).toBe('credits-token')

    controlplane.mockImplementation(async () =>
      capped(resetsAt, { available: true }),
    )
    client.allowCredits(false)
    expect(reported.at(-1)).toBeNull()
    await expect(client.post('/v1/threads/turn', {})).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
      detail: { kind: 'hourly' },
    })
    expect(mints(controlplane)).toEqual(['', '?billing=credits', ''])
    expect(access(secure).slice(-3)).toEqual(['credits-token', null, null])
    expect(reported.at(-1)).toEqual({ mode: 'offered', until: resetsAt })
  })

  it('goes back to included access whenever the control plane gives it, while credits are allowed', async () => {
    const resetsAt = Date.now() + 30 * MINUTE_MS
    const controlplane = vi.fn<typeof fetch>(async () =>
      capped(resetsAt, { available: true }),
    )
    vi.stubGlobal('fetch', controlplane)
    const secure = harness()
    const { client, reported } = connect(secure)
    await expect(client.post('/v1/threads/turn', {})).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
    })
    // An invoiced owner has no balance to show.
    expect(reported).toEqual([{ mode: 'offered', until: resetsAt }])
    controlplane.mockImplementation(async () =>
      granted('credits-token', resetsAt, 'credits'),
    )
    await client.acceptCredits(resetsAt)
    expect(reported.at(-1)).toMatchObject({ mode: 'credits' })

    // The hourly limit lifted early.
    controlplane.mockImplementation(async () =>
      granted('included-token', resetsAt),
    )
    await client.renewCredential()
    await client.post('/v1/threads/turn', {})
    expect(mints(controlplane)).toEqual([
      '',
      '?billing=credits',
      '?billing=credits',
    ])
    expect(reported.at(-1)).toBeNull()
    expect(access(secure).at(-1)).toBe('included-token')
  })

  it('offers nothing and never asks for credits where the control plane offers none', async () => {
    const resetsAt = Date.now() + 30 * MINUTE_MS
    const controlplane = vi.fn<typeof fetch>(async () => capped(resetsAt))
    vi.stubGlobal('fetch', controlplane)
    const { client, reported } = connect(harness())
    await expect(client.post('/v1/threads/turn', {})).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
    })
    await expect(client.acceptCredits(resetsAt)).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
    })
    expect(mints(controlplane)).toEqual(['', ''])
    expect(reported).toEqual([null, null])
  })

  it('asks again once a run stops at the hourly limit, keeping no answer to a mint that was in flight', async () => {
    const resetsAt = Date.now() + 30 * MINUTE_MS
    let release!: (response: Response) => void
    const held = new Promise<Response>((resolve) => {
      release = resolve
    })
    let minting!: () => void
    const inFlight = new Promise<void>((resolve) => {
      minting = resolve
    })
    const controlplane = vi
      .fn<typeof fetch>()
      // Access due for renewal at once.
      .mockImplementationOnce(async () =>
        Response.json({
          key: 'short-token',
          expires_at: new Date(Date.now() + MINUTE_MS).toISOString(),
        }),
      )
      .mockImplementationOnce(() => {
        minting()
        return held
      })
      .mockImplementation(async () => capped(resetsAt, { available: true }))
    vi.stubGlobal('fetch', controlplane)
    let stop!: () => void
    const stopped = new Promise<void>((resolve) => {
      stop = resolve
    })
    const secure = transport()
    secure.fetch.mockImplementation(async (url: string, init: RequestInit) => {
      if (url.endsWith('/v1/threads/follow'))
        return new Response(
          new ReadableStream({
            async start(controller) {
              await stopped
              controller.enqueue(
                new TextEncoder().encode(
                  `id: 1\ndata: ${JSON.stringify({ type: 'RUN_ERROR', threadId: 't', runId: 'r', message: 'Quota', code: 'QUOTA_EXHAUSTED', kind: 'hourly', action: 'wait' })}\n\n`,
                ),
              )
              controller.close()
            },
          }),
          { headers: { 'Content-Type': 'text/event-stream' } },
        )
      return url.endsWith('/v1/threads/turn') &&
        !new Headers(init.headers).has(INFERENCE_KEY_HEADER)
        ? Response.json(
            {
              error: {
                code: 'CREDENTIAL_REQUIRED',
                message: 'Chat access expired',
                action: 'reauthenticate',
              },
            },
            { status: 401, headers: SEALED },
          )
        : Response.json({ ok: true })
    })
    const { client, reported } = connect(secure)
    const following = (async () => {
      for await (const _frame of client.events('/v1/threads/follow', {
        threadId: 't',
        runId: 'r',
      }));
    })()
    await vi.waitFor(() => expect(secure.fetch).toHaveBeenCalledOnce())
    const listing = client.post('/v1/threads/list', {})
    await inFlight
    try {
      stop()
      await following
      await vi.waitFor(() =>
        expect(reported).toEqual([null, { mode: 'offered', until: resetsAt }]),
      )
    } finally {
      release(granted('stale-token', resetsAt))
    }
    await listing
    await expect(client.post('/v1/threads/turn', {})).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
    })
    expect(mints(controlplane)).toEqual(['', '', ''])
    expect(access(secure)).not.toContain('stale-token')
  })

  it('asks for an offer once a run stops at the hourly limit, and ends the access credits paid for once they run out', async () => {
    const resetsAt = Date.now() + 30 * MINUTE_MS
    const controlplane = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => granted('chat-token', resetsAt))
      .mockImplementation(async () => capped(resetsAt, { available: true }))
    vi.stubGlobal('fetch', controlplane)
    let failure = { code: 'QUOTA_EXHAUSTED', kind: 'hourly', action: 'wait' }
    const secure = transport()
    secure.fetch.mockImplementation(
      async () =>
        new Response(
          stream(
            `id: 1\ndata: ${JSON.stringify({ type: 'RUN_ERROR', threadId: 't', runId: 'r', message: 'Quota', ...failure })}\n\n`,
          ),
          { headers: { 'Content-Type': 'text/event-stream' } },
        ),
    )
    const { client, reported } = connect(secure)
    const follow = async () => {
      for await (const _frame of client.events('/v1/threads/follow', {
        threadId: 't',
        runId: 'r',
      }));
    }
    await follow()
    await vi.waitFor(() =>
      expect(reported).toEqual([null, { mode: 'offered', until: resetsAt }]),
    )
    expect(mints(controlplane)).toEqual(['', ''])

    controlplane.mockImplementation(async () =>
      granted('credits-token', resetsAt, 'credits'),
    )
    await client.acceptCredits(resetsAt)
    failure = { code: 'QUOTA_EXHAUSTED', kind: 'credits', action: 'stop' }
    // The control plane cannot be reached as the credits run out, which
    // still ends their use.
    controlplane.mockImplementation(async () => {
      throw new TypeError('Failed to fetch')
    })
    await follow()
    await vi.waitFor(() => expect(controlplane).toHaveBeenCalledTimes(4))
    expect(reported.at(-1)).toBeNull()

    controlplane.mockImplementation(async () =>
      capped(resetsAt, { available: false, reason: 'not_yet_known' }),
    )
    await expect(client.renewCredential()).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
    })
    expect(reported.at(-1)).toEqual({ mode: 'unavailable', reason: 'inactive' })
    // Access is asked for with the credits the user allowed, which the
    // control plane refuses while they cannot pay.
    expect(mints(controlplane)).toEqual(['', '', '?billing=credits', '', ''])
    // An import at the limit shows the subscription with the included
    // token, never the one the credits paid for.
    const archive = new FormData()
    archive.append('file', new Blob(['{}']), 'conversations.json')
    await client.multipart('/v1/import', archive)
    expect(access(secure)).toEqual([
      'chat-token',
      'credits-token',
      'chat-token',
    ])
  })
})

describe("an organization workspace's requests", () => {
  const CONTROLPLANE = API_BASE_URL || 'https://api.tinfoil.sh'
  const ORG = 'org_acme'
  const expiresAt = () => new Date(Date.now() + 15 * 60_000).toISOString()
  const session = (org?: string) => ({
    user: { id: 'user_alice', anonymous: false, ...(org ? { org } : {}) },
  })
  // Each request the harness received: its route, workspace and chat access.
  const sent = (secure: ReturnType<typeof transport>) =>
    secure.fetch.mock.calls.map((call) => {
      const headers = new Headers(call[1].headers)
      return [
        String(call[0]),
        headers.get(WORKSPACE_HEADER),
        headers.get(INFERENCE_KEY_HEADER),
      ]
    })
  const connect = (secure: ReturnType<typeof transport>) => {
    const client = new HarnessClient(
      'https://harness.example',
      async () => 'clerk',
      async () => secure,
      ORG,
    )
    const onSeatLost = vi.fn()
    client.onSeatLost = onSeatLost
    return { client, onSeatLost }
  }

  it("sends each request with the workspace and its organization's chat token, once the session names it", async () => {
    const controlplane = vi.fn<typeof fetch>(async () =>
      Response.json({ key: 'org-token', expires_at: expiresAt() }),
    )
    vi.stubGlobal('fetch', controlplane)
    const secure = transport()
    secure.fetch.mockImplementation(async (url: string) =>
      Response.json(url.endsWith('/v1/session') ? session(ORG) : { ok: true }),
    )
    const { client } = connect(secure)
    await expect(client.post('/v1/threads/list', {})).resolves.toEqual({
      ok: true,
    })
    expect(controlplane.mock.calls.map((call) => String(call[0]))).toEqual([
      `${CONTROLPLANE}/api/chat/token?org_id=${ORG}`,
    ])
    expect(sent(secure)).toEqual([
      ['https://harness.example/v1/session', ORG, 'org-token'],
      ['https://harness.example/v1/threads/list', ORG, 'org-token'],
    ])
  })

  it("sends every kind of request with the workspace and its organization's chat token", async () => {
    stubChatAccess('org-token')
    const secure = transport()
    secure.fetch.mockImplementation(async (url: string) =>
      url.endsWith('/v1/session')
        ? Response.json(session(ORG))
        : url.endsWith('/v1/threads/follow')
          ? new Response('data: {"type":"RUN_FINISHED"}\n\n', {
              headers: { 'Content-Type': 'text/event-stream' },
            })
          : Response.json({}),
    )
    const { client } = connect(secure)
    await client.post('/v1/threads/list', {})
    await client.upload(
      '/v1/attachments/upload',
      new File(['notes'], 'notes.txt'),
      {},
    )
    await client.stream('/v1/speech', {})
    await client.download('/v1/export', {})
    await client.multipart('/v1/import', new FormData())
    const followed: Frame[] = []
    for await (const frame of client.events('/v1/threads/follow', {
      threadId: 'chat',
      runId: 'run',
    }))
      followed.push(frame)

    expect(followed.map(({ event }) => event.type)).toEqual(['RUN_FINISHED'])
    expect(
      sent(secure).map(([url]) =>
        String(url).replace('https://harness.example', ''),
      ),
    ).toEqual([
      '/v1/session',
      '/v1/threads/list',
      '/v1/attachments/upload',
      '/v1/speech',
      '/v1/export',
      '/v1/import',
      '/v1/threads/follow',
    ])
    expect(
      sent(secure).filter(([, org, key]) => org !== ORG || key !== 'org-token'),
    ).toEqual([])
  })

  it('leaves the workspace when its seat is gone, without falling back to the free key', async () => {
    const controlplane = vi.fn<typeof fetch>(async () =>
      Response.json(
        { error: 'No active seat', code: 'CHAT_SEAT_REQUIRED' },
        { status: 402 },
      ),
    )
    vi.stubGlobal('fetch', controlplane)
    const secure = transport()
    const { client, onSeatLost } = connect(secure)
    await expect(client.post('/v1/session', {})).rejects.toMatchObject({
      code: 'SEAT_REQUIRED',
      detail: { action: 'stop' },
    })
    expect(controlplane.mock.calls.map((call) => String(call[0]))).toEqual([
      `${CONTROLPLANE}/api/chat/token?org_id=${ORG}`,
    ])
    expect(secure.fetch).not.toHaveBeenCalled()
    expect(onSeatLost).toHaveBeenCalledOnce()
  })

  it('sends nothing while the control plane refuses the chat access, which a personal request would go without', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => new Response('{}', { status: 503 })),
    )
    const secure = transport()
    const { client, onSeatLost } = connect(secure)
    await expect(client.post('/v1/session', {})).rejects.toMatchObject({
      status: 503,
    })
    expect(secure.fetch).not.toHaveBeenCalled()
    expect(onSeatLost).not.toHaveBeenCalled()
  })

  it('sends no request of the workspace when the session does not name it', async () => {
    stubChatAccess('org-token')
    const secure = transport()
    secure.fetch.mockImplementation(async (url: string) =>
      Response.json(url.endsWith('/v1/session') ? session() : { ok: true }),
    )
    const { client } = connect(secure)
    await expect(client.post('/v1/session', {})).rejects.toMatchObject({
      code: 'WORKSPACE_UNCONFIRMED',
    })
    await expect(client.post('/v1/threads/list', {})).rejects.toMatchObject({
      code: 'WORKSPACE_UNCONFIRMED',
    })
    expect(sent(secure)).toEqual([
      ['https://harness.example/v1/session', ORG, 'org-token'],
    ])
  })

  it('leaves the workspace when the harness refuses its seat', async () => {
    stubChatAccess('org-token')
    const secure = transport()
    secure.fetch.mockImplementation(async (url: string) =>
      url.endsWith('/v1/session')
        ? Response.json(session(ORG))
        : Response.json(
            {
              error: {
                code: 'SEAT_REQUIRED',
                message: 'No active seat',
                action: 'stop',
              },
            },
            { status: 403, headers: SEALED },
          ),
    )
    const { client, onSeatLost } = connect(secure)
    await client.post('/v1/session', {})
    expect(onSeatLost).not.toHaveBeenCalled()
    await expect(client.post('/v1/threads/list', {})).rejects.toMatchObject({
      code: 'SEAT_REQUIRED',
    })
    expect(onSeatLost).toHaveBeenCalledOnce()
  })

  it("keeps sending the workspace's last token while the hourly cap refuses a new one, and fails model work with the cap", async () => {
    const resetsAt = new Date(Date.now() + 30 * 60_000).toISOString()
    const controlplane = vi.fn<typeof fetch>(async () =>
      Response.json(
        {
          error: 'You have reached your hourly usage limit.',
          code: 'HOURLY_LIMIT_REACHED',
          resets_at: resetsAt,
        },
        { status: 429 },
      ),
    )
    // The first token is due for renewal at once.
    controlplane.mockImplementationOnce(async () =>
      Response.json({
        key: 'org-token',
        expires_at: new Date(Date.now() + 60_000).toISOString(),
      }),
    )
    vi.stubGlobal('fetch', controlplane)
    const secure = transport()
    secure.fetch.mockImplementation(async (url: string) =>
      url.endsWith('/v1/session')
        ? Response.json(session(ORG))
        : url.endsWith('/v1/threads/turn')
          ? Response.json(
              {
                error: {
                  code: 'CREDENTIAL_REQUIRED',
                  message: 'Chat access expired',
                  action: 'reauthenticate',
                },
              },
              { status: 401, headers: SEALED },
            )
          : Response.json({ ok: true }),
    )
    const { client, onSeatLost } = connect(secure)
    await client.post('/v1/session', {})

    await expect(client.post('/v1/threads/list', {})).resolves.toEqual({
      ok: true,
    })
    await expect(client.post('/v1/threads/turn', {})).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
    })
    // A turn refused the last token, which still reads the workspace.
    await expect(client.post('/v1/threads/list', {})).resolves.toEqual({
      ok: true,
    })
    expect(
      sent(secure).every(([, org, key]) => org === ORG && key === 'org-token'),
    ).toBe(true)
    expect(sent(secure).map(([url]) => url)).toEqual([
      'https://harness.example/v1/session',
      'https://harness.example/v1/threads/list',
      'https://harness.example/v1/threads/turn',
      'https://harness.example/v1/threads/turn',
      'https://harness.example/v1/threads/list',
    ])
    expect(onSeatLost).not.toHaveBeenCalled()
  })

  it('sends a request whose token mint a renewal replaced with the renewed token', async () => {
    const controlplane = vi.fn<typeof fetch>(async () =>
      Response.json({
        key: 'org-token',
        expires_at: new Date(Date.now() + 60_000).toISOString(),
      }),
    )
    vi.stubGlobal('fetch', controlplane)
    const secure = transport()
    secure.fetch.mockImplementation(async (url: string) =>
      Response.json(url.endsWith('/v1/session') ? session(ORG) : { ok: true }),
    )
    const { client } = connect(secure)
    await client.post('/v1/session', {})

    // The first token is due for renewal, so the request mints another.
    let answerMint: ((response: Response) => void) | undefined
    controlplane.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          answerMint = resolve
        }),
    )
    const list = client.post('/v1/threads/list', {})
    await vi.waitFor(() => expect(answerMint).toBeDefined())
    controlplane.mockImplementationOnce(async () =>
      Response.json({ key: 'renewed-token', expires_at: expiresAt() }),
    )
    await client.renewCredential()
    answerMint!(
      Response.json({ key: 'replaced-token', expires_at: expiresAt() }),
    )

    await expect(list).resolves.toEqual({ ok: true })
    expect(sent(secure)).toEqual([
      ['https://harness.example/v1/session', ORG, 'org-token'],
      ['https://harness.example/v1/threads/list', ORG, 'renewed-token'],
    ])
  })

  it("forgets the workspace's last token once the account is suspended", async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const controlplane = vi.fn<typeof fetch>(async () =>
        Response.json({
          key: 'org-token',
          expires_at: new Date(Date.now() + 60_000).toISOString(),
        }),
      )
      vi.stubGlobal('fetch', controlplane)
      const secure = transport()
      secure.fetch.mockImplementation(async (url: string) =>
        Response.json(url.endsWith('/v1/session') ? session(ORG) : {}),
      )
      const { client } = connect(secure)
      await client.post('/v1/session', {})

      controlplane.mockImplementation(
        async () => new Response('{}', { status: 403 }),
      )
      await expect(client.post('/v1/threads/list', {})).rejects.toMatchObject({
        status: 403,
      })
      // Once the suspension's refusal lapses, the control plane cannot be
      // reached.
      vi.advanceTimersByTime(60_000)
      controlplane.mockImplementation(
        async () => new Response('{}', { status: 503 }),
      )
      await expect(client.post('/v1/threads/list', {})).rejects.toMatchObject({
        status: 503,
      })
      expect(sent(secure).map(([url]) => url)).toEqual([
        'https://harness.example/v1/session',
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends nothing at the hourly cap before the workspace was given any token', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () =>
        Response.json(
          { error: 'Capped', code: 'HOURLY_LIMIT_REACHED' },
          { status: 429 },
        ),
      ),
    )
    const secure = transport()
    const { client } = connect(secure)
    await expect(client.post('/v1/session', {})).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
    })
    expect(secure.fetch).not.toHaveBeenCalled()
  })

  it("does not send the workspace's last token once its seat is gone", async () => {
    const controlplane = vi.fn<typeof fetch>(async () =>
      Response.json(
        { error: 'No active seat', code: 'CHAT_SEAT_REQUIRED' },
        { status: 402 },
      ),
    )
    controlplane.mockImplementationOnce(async () =>
      Response.json({
        key: 'org-token',
        expires_at: new Date(Date.now() + 60_000).toISOString(),
      }),
    )
    vi.stubGlobal('fetch', controlplane)
    const secure = transport()
    secure.fetch.mockImplementation(async () => Response.json(session(ORG)))
    const { client, onSeatLost } = connect(secure)
    await client.post('/v1/session', {})

    await expect(client.post('/v1/threads/list', {})).rejects.toMatchObject({
      code: 'SEAT_REQUIRED',
    })
    expect(sent(secure).map(([url]) => url)).toEqual([
      'https://harness.example/v1/session',
    ])
    expect(onSeatLost).toHaveBeenCalledOnce()
  })

  it('stops waiting for the workspace to be confirmed once a request is aborted', async () => {
    stubChatAccess('org-token')
    const secure = transport()
    secure.fetch.mockImplementation(() => new Promise<Response>(() => {}))
    const { client } = connect(secure)
    const request = new AbortController()

    const listed = client.post('/v1/threads/list', {}, request.signal)
    request.abort()

    await expect(listed).rejects.toMatchObject({ name: 'AbortError' })
  })

  it("reads another workspace's registry over the same verified connection", async () => {
    stubChatAccess('token')
    const secure = transport()
    secure.fetch.mockImplementation(async (url: string, init: RequestInit) =>
      Response.json(
        url.endsWith('/v1/session')
          ? session(
              new Headers(init.headers).get(WORKSPACE_HEADER) ?? undefined,
            )
          : { key_id: null, bundles: {} },
      ),
    )
    const connection = vi.fn(async () => secure)
    const client = new HarnessClient(
      'https://harness.example',
      async () => 'clerk',
      connection,
      ORG,
    )
    await client.post('/v1/session', {})

    const personal = client.forWorkspace(null)
    await personal.post('/v1/keys/current', {})
    personal.dispose()

    expect(connection).toHaveBeenCalledOnce()
    expect(sent(secure).map(([url, org]) => [url, org])).toEqual([
      ['https://harness.example/v1/session', ORG],
      ['https://harness.example/v1/keys/current', null],
    ])
  })
})

describe("a personal workspace's session", () => {
  it('is refused when it names an organization', async () => {
    stubChatAccess('token')
    const secure = transport()
    secure.fetch.mockImplementation(async () =>
      Response.json({
        user: { id: 'user_alice', anonymous: false, org: 'org_acme' },
      }),
    )
    const client = new HarnessClient(
      'https://harness.example',
      async () => 'clerk',
      async () => secure,
    )
    await expect(client.post('/v1/session', {})).rejects.toMatchObject({
      code: 'WORKSPACE_UNCONFIRMED',
    })
  })
})
