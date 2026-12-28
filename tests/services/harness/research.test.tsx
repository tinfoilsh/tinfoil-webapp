import { HarnessError } from '@/services/harness/sse'
import type { Frame, Session, Thread, Turn } from '@/services/harness/types'
import { useThread } from '@/services/harness/use-thread'
import { setCloudSyncEnabled } from '@/utils/cloud-sync-settings'
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  CACHE_SECRET,
  client,
  KEY,
  signIn,
  testSession,
} from '../../harness-fixture'
import { resetChatStoresAroundEachTest, storedThread } from './thread-fixture'

vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}))

const THREAD_ID = '8233746419000_1c4e7a52-9a2b-4f7e-8d1a-5b6c7d8e9f00'
const researching: Session = {
  ...testSession,
  features: { ...testSession.features, research: true },
}
const bunkerResearching: Session = {
  ...researching,
  features: {
    ...researching.features,
    bunker: true,
    bunkerManagedKeys: true,
    researchSteer: true,
  },
}

const stored: Thread = {
  id: THREAD_ID,
  title: 'Lighthouses',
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
  messageCount: 2,
  activeRun: null,
  hasOlder: false,
  messages: [
    {
      id: 'u1',
      role: 'user',
      createdAt: '2026-04-01T09:00:00Z',
      content: 'Tell me about lighthouses.',
    },
    {
      id: 'a1',
      role: 'assistant',
      createdAt: '2026-04-01T09:00:01Z',
      timeline: [{ id: 'c1', type: 'content', content: 'They guide ships.' }],
    },
  ],
}

// A run that replies.
function reply(id: string) {
  return async function* (): AsyncGenerator<Frame> {
    const events: Frame['event'][] = [
      {
        type: 'RUN_STARTED',
        threadId: THREAD_ID,
        runId: `run-${id}`,
        instance: 'instance-1',
      },
      { type: 'MESSAGES_SNAPSHOT', messages: stored.messages, hasOlder: false },
      {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: id,
        role: 'assistant',
        delta: 'Answered.',
      },
      {
        type: 'RUN_FINISHED',
        threadId: THREAD_ID,
        runId: `run-${id}`,
        metadata: { messages: [{ id }] },
      },
    ]
    for (const [index, event] of events.entries()) yield { id: index, event }
  }
}

const turn = (call: number) => client.events.mock.calls[call][1] as Turn
const options = { model: 'test-model', webSearch: true }
// What a turn sends of those options: this browser's prompt cache secret
// joins them.
const sent = { ...options, cacheSecret: CACHE_SECRET }

async function openCloud(
  session: Session,
  profile: Record<string, unknown> = {},
) {
  signIn({ cloud: true, session, profile })
  client.post.mockImplementation(async (path: string) => {
    if (path === '/v1/session') return structuredClone(session)
    if (path === '/v1/threads/get') return structuredClone(stored)
    if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
    throw new Error(`Unexpected ${path}`)
  })
  const hook = renderHook(() => useThread(THREAD_ID, null))
  await waitFor(() => expect(hook.result.current.chat.messages).toHaveLength(2))
  return hook
}

resetChatStoresAroundEachTest()

describe('deep research', () => {
  it('asks for deep research once, with the question it was turned on for', async () => {
    const hook = await openCloud(researching)
    act(() => hook.result.current.setResearch(true))

    // Deep research turns off as the question is sent, while its research
    // still runs.
    let sending!: Promise<boolean> | undefined
    client.events.mockImplementationOnce(reply('msg_report'))
    act(() => {
      sending = hook.result.current.send({ content: 'Which coast?', options })
    })
    expect(hook.result.current.research).toBe(false)
    await act(async () => {
      await sending
    })
    expect(turn(0).options).toEqual({ ...sent, research: true })

    client.events.mockImplementationOnce(reply('msg_thanks'))
    await act(async () => {
      await hook.result.current.send({ content: 'Thanks.', options })
    })
    expect(turn(1).options).toEqual(sent)
  })

  it('shows the reply a research streams as a research before it is committed', async () => {
    const hook = await openCloud(researching)
    // A run that streams a reply to the question, until it is let finish.
    const streams = (question: Thread['messages'][number]) => {
      let finish!: () => void
      const finished = new Promise<void>((resolve) => {
        finish = resolve
      })
      client.events.mockImplementationOnce(async function* () {
        const runId = `run-${question.id}`
        const events: Frame['event'][] = [
          {
            type: 'RUN_STARTED',
            threadId: THREAD_ID,
            runId,
            instance: 'instance-1',
          },
          {
            type: 'MESSAGES_SNAPSHOT',
            messages: [...stored.messages, question],
            hasOlder: false,
          },
          {
            type: 'TEXT_MESSAGE_CHUNK',
            messageId: `msg_${question.id}`,
            role: 'assistant',
            delta: 'Looking.',
          },
        ]
        for (const [index, event] of events.entries())
          yield { id: index, event }
        await finished
        yield {
          id: events.length,
          event: {
            type: 'RUN_FINISHED',
            threadId: THREAD_ID,
            runId,
            metadata: { messages: [{ id: `msg_${question.id}` }] },
          },
        }
      })
      return finish
    }
    const lastShown = () => hook.result.current.chat.messages.at(-1)

    const finishResearch = streams({
      id: 'u2',
      role: 'user',
      createdAt: '2026-04-01T09:01:00Z',
      content: 'Which coast?',
      research: { version: 2 },
    })
    let sending!: Promise<boolean> | undefined
    act(() => {
      sending = hook.result.current.send({ content: 'Which coast?', options })
    })
    await waitFor(() =>
      expect(lastShown()).toMatchObject({
        id: 'msg_u2',
        content: 'Looking.',
        research: true,
      }),
    )
    await act(async () => {
      finishResearch()
      await sending
    })

    const finishPlain = streams({
      id: 'u3',
      role: 'user',
      createdAt: '2026-04-01T09:02:00Z',
      content: 'And the other?',
    })
    act(() => {
      sending = hook.result.current.send({ content: 'And the other?', options })
    })
    await waitFor(() =>
      expect(lastShown()).toMatchObject({ id: 'msg_u3', content: 'Looking.' }),
    )
    expect(lastShown()).not.toHaveProperty('research')
    await act(async () => {
      finishPlain()
      await sending
    })
  })

  it('never has a turn research that does not answer a question anew', async () => {
    const hook = await openCloud(researching)
    act(() => hook.result.current.setResearch(true))

    client.events.mockImplementationOnce(reply('a1'))
    await act(async () => {
      await hook.result.current.continueReply(1, { options })
    })
    expect(turn(0)).toMatchObject({ kind: 'continue', options })
    expect(turn(0).options).not.toHaveProperty('research')
    expect(hook.result.current.research).toBe(true)
  })

  it('turns off once web search is turned off, and on in a chat that searches nothing else', async () => {
    const hook = await openCloud(researching)
    act(() => hook.result.current.setResearch(true))
    act(() => hook.result.current.setWebSearch(false))
    expect(hook.result.current.research).toBe(false)

    client.events.mockImplementationOnce(reply('msg_answer'))
    await act(async () => {
      await hook.result.current.send({
        content: 'Lighthouses?',
        options: { ...options, webSearch: false },
      })
    })
    expect(turn(0).options).toEqual({ ...sent, webSearch: false })

    // The chat still searches nothing, and its next question is researched.
    act(() => hook.result.current.setResearch(true))
    expect(hook.result.current.research).toBe(true)
    expect(hook.result.current.chat.webSearchEnabled).toBe(false)
    act(() => hook.result.current.setWebSearch(true))
    expect(hook.result.current.research).toBe(true)
  })

  it.each([
    {
      case: 'the session does not offer it',
      session: testSession,
      profile: {},
    },
    {
      case: 'Settings turn web search off',
      session: researching,
      profile: { webSearchAvailable: false },
    },
  ])('researches nothing while $case', async ({ session, profile }) => {
    const hook = await openCloud(session, profile)
    act(() => hook.result.current.setResearch(true))

    client.events.mockImplementationOnce(reply('msg_answer'))
    await act(async () => {
      await hook.result.current.send({ content: 'Lighthouses?', options })
    })
    expect(turn(0).options).toEqual(sent)
  })

  it('sends bunker: true alongside options.research: true on stored chats, and sends neither without Cloud Sync or on local or temporary chats', async () => {
    const cloudHook = await openCloud(bunkerResearching)
    act(() => cloudHook.result.current.setResearch(true))

    client.events.mockImplementationOnce(reply('msg_bunker_report'))
    await act(async () => {
      await cloudHook.result.current.send({
        content: 'Audit USCG beacon filings.',
        options,
      })
    })
    expect(turn(0)).toMatchObject({
      key: KEY,
      bunker: true,
      threadId: THREAD_ID,
      content: 'Audit USCG beacon filings.',
      options: { ...sent, research: true },
    })
    cloudHook.unmount()

    for (const kind of ['local', 'temporary', 'cloud-sync-disabled'] as const) {
      client.events.mockClear()
      signIn({
        cloud: kind !== 'cloud-sync-disabled',
        session: bunkerResearching,
      })
      client.post.mockImplementation(async (path: string) => {
        if (path === '/v1/session') return structuredClone(bunkerResearching)
        if (path === '/v1/threads/list')
          return { threads: [], nextCursor: null }
        if (path === '/v1/threads/delete') return {}
        throw new Error(`Unexpected ${path}`)
      })
      client.events.mockImplementationOnce(async function* (_path, input) {
        const localThread = storedThread(input.threadId!, {
          messages: [
            {
              id: (input as Turn).clientRequestId,
              role: 'user',
              createdAt: '2026-04-01T09:05:00Z',
              content: `Turn (${kind})`,
            },
          ],
        })
        yield {
          id: 0,
          event: {
            type: 'RUN_STARTED',
            threadId: input.threadId!,
            runId: `run-${kind}`,
            instance: 'instance-1',
          },
        }
        yield {
          id: 1,
          event: {
            type: 'RUN_FINISHED',
            threadId: input.threadId!,
            runId: `run-${kind}`,
            metadata: { thread: { ...localThread, recordVersion: 1 } },
          },
        }
      })
      const nonCloudHook = renderHook(() =>
        useThread(null, null, { newChatLocal: kind === 'local' }),
      )
      await waitFor(() =>
        expect(nonCloudHook.result.current.loadingChats).toBe(false),
      )
      if (kind === 'temporary')
        act(() => nonCloudHook.result.current.setTemporary(true))

      act(() => nonCloudHook.result.current.setResearch(true))
      expect(nonCloudHook.result.current.research).toBe(false)

      await act(async () => {
        await nonCloudHook.result.current.send({
          content: `Turn (${kind})`,
          bunker: true,
          options: { ...options, research: true, connectors: true },
        })
      })
      expect(turn(0)).toMatchObject({
        local: true,
        options: sent,
      })
      expect(turn(0).options).not.toHaveProperty('research')
      expect(turn(0).options).not.toHaveProperty('connectors')
      expect(turn(0)).not.toHaveProperty('bunker')
      nonCloudHook.unmount()
    }
  })

  it('resets research when switching a blank cloud chat to temporary mode or disabling Cloud Sync', async () => {
    signIn({ cloud: true, session: bunkerResearching })
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/session') return structuredClone(bunkerResearching)
      if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
      if (path === '/v1/profile/merge') return {}
      if (path === '/v1/profile/get') return {}
      if (path === '/v1/profile/upgrade') return { profile: {} }
      throw new Error(`Unexpected ${path}`)
    })
    const hook = renderHook(() => useThread())
    await waitFor(() => expect(hook.result.current.loadingChats).toBe(false))

    act(() => hook.result.current.setResearch(true))
    expect(hook.result.current.research).toBe(true)

    act(() => hook.result.current.setTemporary(true))
    expect(hook.result.current.research).toBe(false)
    act(() => hook.result.current.setTemporary(false))
    expect(hook.result.current.research).toBe(false)

    act(() => hook.result.current.setResearch(true))
    expect(hook.result.current.research).toBe(true)

    await act(async () => {
      setCloudSyncEnabled(false)
    })
    await waitFor(() => expect(hook.result.current.cloud).toBe(false))
    expect(hook.result.current.research).toBe(false)

    await act(async () => {
      setCloudSyncEnabled(true)
    })
    await waitFor(() => expect(hook.result.current.cloud).toBe(true))
    expect(hook.result.current.research).toBe(false)
  })

  it('allows steering only during an active research exploration phase when researchSteer is enabled', async () => {
    const hook = await openCloud(bunkerResearching)
    expect(hook.result.current.canSteerResearch).toBe(false)
    await expect(
      hook.result.current.steer('Premature steer'),
    ).rejects.toBeInstanceOf(HarnessError)

    let releaseReportPhase!: () => void
    const reportPhaseGate = new Promise<void>((resolve) => {
      releaseReportPhase = resolve
    })
    let releaseFinish!: () => void
    const finishGate = new Promise<void>((resolve) => {
      releaseFinish = resolve
    })

    client.events.mockImplementationOnce(async function* () {
      yield {
        id: 0,
        event: {
          type: 'RUN_STARTED',
          threadId: THREAD_ID,
          runId: 'run-steer-1',
          instance: 'instance-7',
        },
      }
      yield {
        id: 1,
        event: {
          type: 'MESSAGES_SNAPSHOT',
          messages: [
            ...stored.messages,
            {
              id: 'u_res',
              role: 'user',
              createdAt: '2026-04-01T09:10:00Z',
              content: 'Compare New England lighthouse automation.',
              research: { version: 3 },
            },
          ],
          hasOlder: false,
        },
      }
      yield {
        id: 2,
        event: {
          type: 'REASONING_MESSAGE_CHUNK',
          messageId: 'msg_res-reasoning',
          delta: 'Planning subtopics.',
        },
      }
      await reportPhaseGate
      yield {
        id: 3,
        event: {
          type: 'TEXT_MESSAGE_CHUNK',
          messageId: 'msg_res',
          role: 'assistant',
          delta: '# Final Report\nAll stations automated by 1998.',
        },
      }
      await finishGate
      yield {
        id: 4,
        event: {
          type: 'RUN_FINISHED',
          threadId: THREAD_ID,
          runId: 'run-steer-1',
          metadata: {
            messages: [{ id: 'msg_res', research: { version: 3 } }],
          },
        },
      }
    })

    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/session') return structuredClone(bunkerResearching)
      if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
      if (path === '/v1/threads/steer') return { accepted: true }
      throw new Error(`Unexpected ${path}`)
    })

    let running!: Promise<boolean> | undefined
    act(() => {
      hook.result.current.setResearch(true)
      running = hook.result.current.send({
        content: 'Compare New England lighthouse automation.',
        options,
      })
    })

    await waitFor(() => expect(hook.result.current.canSteerResearch).toBe(true))

    const requestId = '00000000-0000-4000-8000-000000000042'
    await act(async () => {
      await expect(
        hook.result.current.steer(
          '  Include Boston Light exception  ',
          requestId,
        ),
      ).resolves.toBe(true)
    })
    expect(client.steerResearch).toHaveBeenCalledExactlyOnceWith(
      {
        key: KEY,
        threadId: THREAD_ID,
        runId: 'run-steer-1',
        clientRequestId: requestId,
        content: 'Include Boston Light exception',
      },
      expect.any(AbortSignal),
    )

    // Once the final report begins streaming outside the trace, steering closes in the UI.
    await act(async () => {
      releaseReportPhase()
    })
    await waitFor(() =>
      expect(hook.result.current.canSteerResearch).toBe(false),
    )

    await act(async () => {
      releaseFinish()
      await running
    })
    expect(hook.result.current.canSteerResearch).toBe(false)
  })

  it('reuses clientRequestId when retrying a failed steer with the same text, and mints a new UUID once changed or accepted', async () => {
    const hook = await openCloud(bunkerResearching)
    let releaseFinish!: () => void
    const finishGate = new Promise<void>((resolve) => {
      releaseFinish = resolve
    })

    client.events.mockImplementationOnce(async function* () {
      yield {
        id: 0,
        event: {
          type: 'RUN_STARTED',
          threadId: THREAD_ID,
          runId: 'run-idempotent-1',
          instance: 'instance-3',
        },
      }
      yield {
        id: 1,
        event: {
          type: 'MESSAGES_SNAPSHOT',
          messages: [
            ...stored.messages,
            {
              id: 'u_idem',
              role: 'user',
              createdAt: '2026-04-01T09:20:00Z',
              content: 'Audit beacons.',
              research: { version: 3 },
            },
          ],
          hasOlder: false,
        },
      }
      yield {
        id: 2,
        event: {
          type: 'REASONING_MESSAGE_CHUNK',
          messageId: 'msg_idem-reasoning',
          delta: 'Searching.',
        },
      }
      await finishGate
      yield {
        id: 3,
        event: {
          type: 'RUN_FINISHED',
          threadId: THREAD_ID,
          runId: 'run-idempotent-1',
          metadata: { messages: [{ id: 'msg_idem' }] },
        },
      }
    })

    let failSteer = true
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/session') return structuredClone(bunkerResearching)
      if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
      if (path === '/v1/threads/steer') {
        if (failSteer) {
          throw new HarnessError({
            code: 'CONNECTION',
            action: 'retry',
            message: 'Network dropped',
          })
        }
        return { accepted: true }
      }
      throw new Error(`Unexpected ${path}`)
    })

    let running!: Promise<boolean> | undefined
    act(() => {
      hook.result.current.setResearch(true)
      running = hook.result.current.send({ content: 'Audit beacons.', options })
    })
    await waitFor(() => expect(hook.result.current.canSteerResearch).toBe(true))

    // Attempt 1 fails with a network drop.
    await expect(
      hook.result.current.steer('  Focus on Maine  '),
    ).rejects.toMatchObject({ code: 'CONNECTION' })
    const firstId = (
      client.steerResearch.mock.calls[0][0] as { clientRequestId: string }
    ).clientRequestId

    // Attempt 2 retries the exact same trimmed text and reuses the same clientRequestId.
    failSteer = false
    await act(async () => {
      await expect(hook.result.current.steer('Focus on Maine')).resolves.toBe(
        true,
      )
    })
    const retryId = (
      client.steerResearch.mock.calls[1][0] as { clientRequestId: string }
    ).clientRequestId
    expect(retryId).toBe(firstId)

    // Once accepted, sending the same text again later mints a fresh UUID.
    await act(async () => {
      await expect(hook.result.current.steer('Focus on Maine')).resolves.toBe(
        true,
      )
    })
    const postAcceptId = (
      client.steerResearch.mock.calls[2][0] as { clientRequestId: string }
    ).clientRequestId
    expect(postAcceptId).not.toBe(firstId)

    // When a failed steer's text is edited before retrying, a new UUID is minted.
    failSteer = true
    await expect(
      hook.result.current.steer('Check New Hampshire'),
    ).rejects.toMatchObject({ code: 'CONNECTION' })
    const nhId = (
      client.steerResearch.mock.calls[3][0] as { clientRequestId: string }
    ).clientRequestId

    failSteer = false
    await act(async () => {
      await expect(
        hook.result.current.steer('Check New Hampshire and Vermont'),
      ).resolves.toBe(true)
    })
    const editedId = (
      client.steerResearch.mock.calls[4][0] as { clientRequestId: string }
    ).clientRequestId
    expect(editedId).not.toBe(nhId)

    await act(async () => {
      releaseFinish()
      await running
    })
  })
})
