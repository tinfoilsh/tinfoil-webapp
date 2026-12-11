import type { TimelineToolCallBlock } from '@/components/chat/types'
import { localThreadStore } from '@/services/harness/local-threads'
import { publish } from '@/services/harness/runtime'
import { HarnessError } from '@/services/harness/sse'
import type {
  AnswerChanges,
  Frame,
  Message,
  SavedAnswers,
  Thread,
  ThreadMessage,
  Turn,
  WrittenAnswers,
} from '@/services/harness/types'
import { useThread } from '@/services/harness/use-thread'
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { client, KEY, signIn, testSession } from '../../harness-fixture'
import { resetChatStoresAroundEachTest, storedThread } from './thread-fixture'

vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}))

const THREAD_ID = '8233746419000_1c4e7a52-9a2b-4f7e-8d1a-5b6c7d8e9f00'
const session = { ...testSession, widgets: ['render_questions'] }

const QUIZ = JSON.stringify({
  title: 'Driving quiz',
  questions: [
    {
      id: 'q1',
      prompt: 'A red curb means',
      selection: 'single',
      freeText: true,
      options: [
        { id: 'a', label: 'No stopping' },
        { id: 'b', label: 'Buses only' },
      ],
    },
    {
      id: 'q2',
      prompt: 'Which lights are on at night?',
      selection: 'multiple',
      freeText: true,
      options: [
        { id: 'x', label: 'Headlights' },
        { id: 'y', label: 'Hazards' },
      ],
    },
  ],
})

// A chat whose reply asks the quiz, answered as given.
const quiz = (
  answers?: SavedAnswers,
  written?: WrittenAnswers,
): ThreadMessage[] => [
  {
    id: 'u1',
    role: 'user',
    createdAt: '2026-04-01T09:00:00Z',
    content: 'quiz me',
  },
  {
    id: 'a1',
    role: 'assistant',
    createdAt: '2026-04-01T09:00:01Z',
    content: 'Here you go.',
    timeline: [
      { id: 'text', type: 'content', content: 'Here you go.' },
      {
        id: 'quiz',
        type: 'tool_call',
        toolCallId: 'quiz',
        name: 'render_questions',
        arguments: QUIZ,
        complete: true,
        ...(answers ? { answers } : {}),
        ...(written ? { written } : {}),
      },
    ],
  },
]

const wire = (message: ThreadMessage): Message =>
  message.role === 'assistant'
    ? {
        id: message.id,
        role: 'assistant',
        createdAt: message.createdAt,
        timeline: message.timeline,
      }
    : {
        id: message.id,
        role: 'user',
        createdAt: message.createdAt,
        content: message.content,
      }

function cloudThread(messages: ThreadMessage[]): Thread {
  return {
    id: THREAD_ID,
    title: 'Quiz',
    titleState: 'generated',
    createdAt: '2026-04-01T09:00:00Z',
    updatedAt: '2026-04-01T09:00:01Z',
    activityAt: '2026-04-01T09:00:01Z',
    model: 'test-model',
    projectId: null,
    presetId: null,
    pinned: false,
    webSearchEnabled: true,
    contextUsage: null,
    messageCount: messages.length,
    activeRun: null,
    hasOlder: false,
    messages: messages.map(wire),
  }
}

// A run that answers the question its turn sent.
function answeredRun(window: Message[]) {
  return async function* (): AsyncGenerator<Frame> {
    const events: Frame['event'][] = [
      {
        type: 'RUN_STARTED',
        threadId: THREAD_ID,
        runId: 'run-1',
        instance: 'instance-1',
      },
      { type: 'MESSAGES_SNAPSHOT', messages: window, hasOlder: false },
      {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: 'msg_graded',
        role: 'assistant',
        delta: 'Both right.',
      },
      {
        type: 'RUN_FINISHED',
        threadId: THREAD_ID,
        runId: 'run-1',
        metadata: {},
      },
    ]
    for (const [id, event] of events.entries()) yield { id, event }
  }
}

const turn = (call = 0) => client.events.mock.calls[call][1] as Turn
const posted = (path: string) =>
  client.post.mock.calls
    .filter(([called]) => called === path)
    .map(([, input]) => input)
const saveOf = (changes: AnswerChanges) => ({
  key: KEY,
  threadId: THREAD_ID,
  messageId: 'a1',
  toolCallId: 'quiz',
  ...changes,
})

type Hook = ReturnType<typeof renderHook<ReturnType<typeof useThread>, void>>

// The answers the open chat shows in the quiz, and what it shows written.
const shownQuiz = ({ result }: Hook) =>
  result.current.chat.messages[1].timeline?.find(
    (block) => block.type === 'tool_call',
  ) as TimelineToolCallBlock | undefined
const shownAnswers = (hook: Hook) => shownQuiz(hook)?.answers
const shownWritten = (hook: Hook) => shownQuiz(hook)?.written

// Opens the stored quiz. The harness answers each save of answers with the
// next of `saves`, held until the test settles it.
async function openCloud(
  stored: () => Thread | Promise<Thread> = () => cloudThread(quiz()),
) {
  signIn({ cloud: true, session })
  const saves: {
    resolve: (thread: Thread) => void
    reject: (cause: unknown) => void
  }[] = []
  client.post.mockImplementation(async (path: string) => {
    if (path === '/v1/threads/get') return stored()
    if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
    if (path === '/v1/threads/messages/answer')
      return new Promise((resolve, reject) => saves.push({ resolve, reject }))
    throw new Error(`Unexpected ${path}`)
  })
  const hook = renderHook(() => useThread(THREAD_ID, null))
  await waitFor(() => expect(hook.result.current.chat.messages).toHaveLength(2))
  return { hook, saves }
}

resetChatStoresAroundEachTest()

describe('answering the questions of a stored chat', () => {
  it('saves picks made during a save together in the next, and keeps showing them', async () => {
    const { hook, saves } = await openCloud()

    act(() => {
      void hook.result.current.answerQuestions('a1', 'quiz', {
        answers: { q1: ['b'] },
      })
    })
    expect(shownAnswers(hook)).toEqual({ q1: ['b'] })
    expect(hook.result.current.answerSaves).toEqual({ quiz: 'saving' })
    await waitFor(() => expect(saves).toHaveLength(1))
    act(() => {
      void hook.result.current.answerQuestions('a1', 'quiz', {
        answers: { q2: ['x'] },
      })
      void hook.result.current.answerQuestions('a1', 'quiz', {
        answers: { q1: null },
      })
    })
    // The first save's answer knows only its own pick.
    await act(async () => saves[0].resolve(cloudThread(quiz({ q1: ['b'] }))))
    expect(shownAnswers(hook)).toEqual({ q2: ['x'] })
    await waitFor(() => expect(saves).toHaveLength(2))
    await act(async () => saves[1].resolve(cloudThread(quiz({ q2: ['x'] }))))

    expect(posted('/v1/threads/messages/answer')).toEqual([
      saveOf({ answers: { q1: ['b'] } }),
      saveOf({ answers: { q2: ['x'], q1: null } }),
    ])
    expect(shownAnswers(hook)).toEqual({ q2: ['x'] })
    expect(hook.result.current.answerSaves).toEqual({})
  })

  it('saves what was written during a save with the picks made meanwhile, and nothing the save held already', async () => {
    const { hook, saves } = await openCloud()
    const answer = (changes: AnswerChanges) =>
      void hook.result.current.answerQuestions('a1', 'quiz', changes)

    act(() => answer({ written: { q1: 'No stopping at all' } }))
    expect(shownWritten(hook)).toEqual({ q1: 'No stopping at all' })
    expect(hook.result.current.answerSaves).toEqual({ quiz: 'saving' })
    await waitFor(() => expect(saves).toHaveLength(1))
    act(() => {
      answer({ written: { q2: 'Fog lights' } })
      answer({ answers: { q2: ['x'] } })
      answer({ written: { q1: 'Taxis only' } })
      // The save out already holds this answer.
      answer({ written: { q1: 'No stopping at all' } })
    })
    // The first save's answer knows only what it saved.
    await act(async () =>
      saves[0].resolve(
        cloudThread(quiz(undefined, { q1: 'No stopping at all' })),
      ),
    )
    expect(shownAnswers(hook)).toEqual({ q2: ['x'] })
    expect(shownWritten(hook)).toEqual({
      q1: 'No stopping at all',
      q2: 'Fog lights',
    })
    await waitFor(() => expect(saves).toHaveLength(2))
    await act(async () =>
      saves[1].resolve(
        cloudThread(
          quiz({ q2: ['x'] }, { q1: 'No stopping at all', q2: 'Fog lights' }),
        ),
      ),
    )

    expect(posted('/v1/threads/messages/answer')).toStrictEqual([
      saveOf({ written: { q1: 'No stopping at all' } }),
      saveOf({ answers: { q2: ['x'] }, written: { q2: 'Fog lights' } }),
    ])
    expect(hook.result.current.answerSaves).toEqual({})
  })

  it('sends a question only once the answers picked before it are saved', async () => {
    const { hook, saves } = await openCloud()
    act(() => {
      void hook.result.current.answerQuestions('a1', 'quiz', {
        answers: { q1: ['b'] },
      })
    })
    await waitFor(() => expect(saves).toHaveLength(1))
    client.events.mockImplementationOnce(answeredRun(quiz().map(wire)))

    let sending!: Promise<boolean> | undefined
    act(() => {
      sending = hook.result.current.send({ content: '' })
    })
    await act(async () => {})
    expect(client.events).not.toHaveBeenCalled()
    await act(async () => saves[0].resolve(cloudThread(quiz({ q1: ['b'] }))))
    await act(async () => {
      await sending
    })

    expect(client.events).toHaveBeenCalledOnce()
    expect(turn()).toMatchObject({
      kind: 'send',
      content: '',
      threadId: THREAD_ID,
    })
  })

  it('forgets picks the chat no longer offers and shows it as stored', async () => {
    let opened = 0
    const { hook, saves } = await openCloud(() =>
      cloudThread(quiz(opened++ ? { q1: ['a'] } : undefined)),
    )
    let answering!: Promise<void>
    act(() => {
      answering = hook.result.current.answerQuestions('a1', 'quiz', {
        answers: { q1: ['b'] },
      })
    })
    await waitFor(() => expect(saves).toHaveLength(1))

    await act(async () => {
      saves[0].reject(
        new HarnessError(
          {
            code: 'REVISION_CONFLICT',
            message: 'The question no longer offers that option',
            action: 'reload',
          },
          409,
        ),
      )
      await answering
    })

    expect(shownAnswers(hook)).toEqual({ q1: ['a'] })
    expect(hook.result.current.answerSaves).toEqual({})
    client.events.mockImplementationOnce(answeredRun(quiz().map(wire)))
    await act(() => hook.result.current.send({ content: 'grade me' }))
    expect(posted('/v1/threads/messages/answer')).toHaveLength(1)
  })

  it('keeps refused picks to save again when the chat cannot be read', async () => {
    let opened = 0
    const { hook, saves } = await openCloud(() => {
      if (opened++) throw new TypeError('Failed to fetch')
      return cloudThread(quiz())
    })
    let answering!: Promise<void>
    act(() => {
      answering = hook.result.current.answerQuestions('a1', 'quiz', {
        answers: { q1: ['b'] },
      })
    })
    await waitFor(() => expect(saves).toHaveLength(1))

    await act(async () => {
      saves[0].reject(
        new HarnessError(
          {
            code: 'REVISION_CONFLICT',
            message: 'The widget was removed',
            action: 'reload',
          },
          409,
        ),
      )
      await answering
    })

    expect(opened).toBe(2)
    expect(shownAnswers(hook)).toEqual({ q1: ['b'] })
    expect(hook.result.current.answerSaves).toEqual({ quiz: 'failed' })
  })

  it('keeps showing picks it failed to save when the chat is read again', async () => {
    const { hook, saves } = await openCloud()
    let answering!: Promise<void>
    act(() => {
      answering = hook.result.current.answerQuestions('a1', 'quiz', {
        answers: { q2: ['y'] },
      })
    })
    await waitFor(() => expect(saves).toHaveLength(1))
    await act(async () => {
      saves[0].reject(new TypeError('Failed to fetch'))
      await answering
    })
    expect(hook.result.current.answerSaves).toEqual({ quiz: 'failed' })
    const reads = () =>
      client.post.mock.calls.filter(([path]) => path === '/v1/threads/get')
        .length
    const before = reads()

    await act(async () => publish({ chatRevision: 'changed' }))
    await waitFor(() => expect(reads()).toBe(before + 1))

    expect(shownAnswers(hook)).toEqual({ q2: ['y'] })
    expect(hook.result.current.answerSaves).toEqual({ quiz: 'failed' })
  })

  it('keeps showing a written answer it failed to save, in place of the option it replaced, when the chat is read again', async () => {
    const { hook, saves } = await openCloud(() =>
      cloudThread(quiz({ q1: ['a'], q2: ['x'] })),
    )
    let answering!: Promise<void>
    act(() => {
      answering = hook.result.current.answerQuestions('a1', 'quiz', {
        answers: { q1: null },
        written: { q1: 'Taxis only' },
      })
    })
    await waitFor(() => expect(saves).toHaveLength(1))
    await act(async () => {
      saves[0].reject(new TypeError('Failed to fetch'))
      await answering
    })
    const reads = () =>
      client.post.mock.calls.filter(([path]) => path === '/v1/threads/get')
        .length
    const before = reads()

    await act(async () => publish({ chatRevision: 'changed' }))
    await waitFor(() => expect(reads()).toBe(before + 1))

    expect(shownAnswers(hook)).toEqual({ q2: ['x'] })
    expect(shownWritten(hook)).toEqual({ q1: 'Taxis only' })
    expect(hook.result.current.answerSaves).toEqual({ quiz: 'failed' })
  })

  it('keeps answers saved while the chat is read again', async () => {
    // The chat opens at once; each later read of it waits for the test.
    const reads: ((thread: Thread) => void)[] = []
    let opened = false
    const { hook, saves } = await openCloud(() => {
      if (opened)
        return new Promise<Thread>((resolve) => {
          reads.push(resolve)
        })
      opened = true
      return cloudThread(quiz())
    })
    await act(async () => publish({ chatRevision: 'changed elsewhere' }))
    await waitFor(() => expect(reads).toHaveLength(1))

    act(() => {
      void hook.result.current.answerQuestions('a1', 'quiz', {
        answers: { q1: ['b'] },
      })
    })
    await waitFor(() => expect(saves).toHaveLength(1))
    await act(async () => saves[0].resolve(cloudThread(quiz({ q1: ['b'] }))))
    expect(shownAnswers(hook)).toEqual({ q1: ['b'] })

    // The copy read before the answers were saved lacks them.
    await act(async () => reads[0](cloudThread(quiz())))

    expect(shownAnswers(hook)).toEqual({ q1: ['b'] })
  })
})

describe('answering the questions of a chat on this device', () => {
  const localThread = (answers?: SavedAnswers, written?: WrittenAnswers) =>
    storedThread(THREAD_ID, {
      title: 'Quiz',
      titleState: 'generated',
      messages: quiz(answers, written),
    })

  it('saves the chat the harness answers with, which the next question sends', async () => {
    signIn({ cloud: false, session })
    await localThreadStore('device').update(THREAD_ID, () => localThread())
    const { result } = renderHook(() =>
      useThread(THREAD_ID, null, { local: true }),
    )
    await waitFor(() => expect(result.current.chat.messages).toHaveLength(2))
    const answered = { ...localThread({ q2: ['x', 'y'] }), recordVersion: 1 }
    client.post.mockResolvedValueOnce({ thread: answered })

    await act(() =>
      result.current.answerQuestions('a1', 'quiz', {
        answers: { q2: ['x', 'y'] },
      }),
    )

    expect(client.post).toHaveBeenCalledExactlyOnceWith(
      '/v1/threads/messages/answer',
      {
        threadId: THREAD_ID,
        messageId: 'a1',
        toolCallId: 'quiz',
        answers: { q2: ['x', 'y'] },
        local: true,
        thread: localThread(),
      },
      expect.any(AbortSignal),
    )
    expect(await localThreadStore('device').get(THREAD_ID)).toEqual(answered)
    client.events.mockImplementationOnce(answeredRun(quiz().map(wire)))
    await act(() => result.current.send({ content: '' }))
    expect(turn().thread).toEqual(answered)
  })

  it('saves what the user wrote, and keeps the chat as the harness answers with it', async () => {
    signIn({ cloud: false, session })
    await localThreadStore('device').update(THREAD_ID, () => localThread())
    const hook = renderHook(() => useThread(THREAD_ID, null, { local: true }))
    await waitFor(() =>
      expect(hook.result.current.chat.messages).toHaveLength(2),
    )
    const answered = {
      ...localThread(undefined, { q1: 'Taxis only' }),
      recordVersion: 1,
    }
    client.post.mockResolvedValueOnce({ thread: answered })

    await act(() =>
      hook.result.current.answerQuestions('a1', 'quiz', {
        written: { q1: 'Taxis only' },
      }),
    )

    expect(client.post).toHaveBeenCalledOnce()
    expect(client.post.mock.calls[0].slice(0, 2)).toStrictEqual([
      '/v1/threads/messages/answer',
      {
        threadId: THREAD_ID,
        messageId: 'a1',
        toolCallId: 'quiz',
        written: { q1: 'Taxis only' },
        local: true,
        thread: localThread(),
      },
    ])
    expect(await localThreadStore('device').get(THREAD_ID)).toEqual(answered)
    expect(shownWritten(hook)).toEqual({ q1: 'Taxis only' })
    client.events.mockImplementationOnce(answeredRun(quiz().map(wire)))
    await act(() => hook.result.current.send({ content: '' }))
    expect(turn().thread).toEqual(answered)
  })
})
