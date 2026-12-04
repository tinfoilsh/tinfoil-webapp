import { localSummary } from '@/services/harness/local-threads'
import { HarnessError } from '@/services/harness/sse'
import type { Frame, Turn } from '@/services/harness/types'
import { useThread } from '@/services/harness/use-thread'
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, onTestFinished } from 'vitest'
import { client, KEY, signIn } from '../../harness-fixture'
import { resetChatStoresAroundEachTest, storedThread } from './thread-fixture'

resetChatStoresAroundEachTest()

const RUN_ID = 'run-1'
const TAG = '0f8fad5b-d9cb-469f-a165-70867728950e'
const RECORD_VERSION = 1

function gate() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

// Scripts the run of the next turn: it starts once `start` opens and ends
// once `finish` does, both of which open when the test ends.
function scriptRun() {
  const start = gate()
  const finish = gate()
  onTestFinished(() => {
    start.resolve()
    finish.resolve()
  })
  client.events.mockImplementation(async function* (
    _path: string,
    input: Turn,
  ): AsyncGenerator<Frame> {
    const threadId = input.threadId!
    await start.promise
    yield {
      id: 0,
      event: {
        type: 'RUN_STARTED',
        threadId,
        runId: RUN_ID,
        instance: 'instance-1',
      },
    }
    await finish.promise
    const thread = storedThread(threadId)
    yield {
      id: 1,
      event: {
        type: 'STATE_SNAPSHOT',
        snapshot: {
          thread: localSummary(thread),
          queue: [],
          rateLimit: { kind: null },
        },
      },
    }
    yield {
      id: 2,
      event: {
        type: 'RUN_FINISHED',
        threadId,
        runId: RUN_ID,
        metadata: input.local
          ? { thread: { ...thread, recordVersion: RECORD_VERSION } }
          : {},
      },
    }
  })
  return { start, finish }
}

// Answers every request but the notification's, which the test scripts.
function answerRequests(notify: () => Promise<unknown>) {
  client.post.mockImplementation(async (path: string) => {
    if (path === '/v1/threads/notify') return notify()
    if (path === '/v1/threads/cancel') return {}
    if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
    throw new Error(`Unexpected ${path}`)
  })
}

const notifyRequests = () =>
  client.post.mock.calls
    .filter(([path]) => path === '/v1/threads/notify')
    .map(([, input]) => input)

// A signed-in account's new chat with a reply streaming, stored by the
// harness or kept on this device.
async function streamReply({
  local = false,
  notify = async () => ({}),
}: { local?: boolean; notify?: () => Promise<unknown> } = {}) {
  signIn({ cloud: true })
  answerRequests(notify)
  const run = scriptRun()
  run.start.resolve()
  const { result } = renderHook(() =>
    useThread(null, null, { newChatLocal: local }),
  )
  await waitFor(() => expect(result.current.loadingChats).toBe(false))
  act(() => {
    void result.current.send({ content: 'Why?' })
  })
  await waitFor(() => expect(result.current.replyRun).not.toBeNull())
  return { result, run }
}

describe('the run whose reply the open chat streams', () => {
  it('is named from when it starts until it ends', async () => {
    signIn({ cloud: true })
    answerRequests(async () => ({}))
    const run = scriptRun()
    const { result } = renderHook(() => useThread())
    await waitFor(() => expect(result.current.loadingChats).toBe(false))
    expect(result.current.replyRun).toBeNull()

    act(() => {
      void result.current.send({ content: 'Why?' })
    })
    expect(result.current.running).toBe(true)
    expect(result.current.replyRun).toBeNull()

    await act(async () => run.start.resolve())
    await waitFor(() =>
      expect(result.current.replyRun).toEqual({
        threadId: result.current.chat.id,
        runId: RUN_ID,
      }),
    )

    await act(async () => run.finish.resolve())
    await waitFor(() => expect(result.current.running).toBe(false))
    expect(result.current.replyRun).toBeNull()
  })

  it('is no longer named once the user stops it', async () => {
    const { result } = await streamReply()

    await act(() => result.current.cancel())

    expect(result.current.running).toBe(true)
    expect(result.current.replyRun).toBeNull()
  })
})

describe('asking to be notified when a run ends', () => {
  it('carries the content key for a chat the harness stores', async () => {
    const { result } = await streamReply()
    const { threadId, runId } = result.current.replyRun!

    await expect(
      result.current.notifyWhenDone(threadId, runId, TAG),
    ).resolves.toBe(true)

    expect(notifyRequests()).toStrictEqual([
      { key: KEY, threadId, runId: RUN_ID, tag: TAG },
    ])
  })

  it('carries no key for a chat kept on this device', async () => {
    const { result } = await streamReply({ local: true })
    const { threadId, runId } = result.current.replyRun!

    await expect(
      result.current.notifyWhenDone(threadId, runId, TAG),
    ).resolves.toBe(true)

    expect(notifyRequests()).toStrictEqual([
      { threadId, runId: RUN_ID, tag: TAG },
    ])
  })

  it.each([
    ['is ending', 'RUN_IN_FLIGHT', 409],
    ['has ended', 'RUN_NOT_FOUND', 404],
  ] as const)(
    'needs no notification for a run that %s',
    async (_name, code, status) => {
      const { result } = await streamReply({
        notify: async () => {
          throw new HarnessError(
            { code, action: 'reload', message: 'The run is over.' },
            status,
          )
        },
      })
      const { threadId, runId } = result.current.replyRun!

      await expect(
        result.current.notifyWhenDone(threadId, runId, TAG),
      ).resolves.toBe(false)
    },
  )

  it('fails when the harness refuses for another reason', async () => {
    const refusal = new HarnessError(
      {
        code: 'UNAUTHENTICATED',
        action: 'reauthenticate',
        message: 'Sign in to be notified.',
      },
      401,
    )
    const { result } = await streamReply({
      notify: async () => {
        throw refusal
      },
    })
    const { threadId, runId } = result.current.replyRun!

    await expect(
      result.current.notifyWhenDone(threadId, runId, TAG),
    ).rejects.toBe(refusal)
  })
})
