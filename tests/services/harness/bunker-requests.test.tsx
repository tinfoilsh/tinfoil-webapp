import { localSummary } from '@/services/harness/local-threads'
import { ROUTES } from '@/services/harness/protocol'
import { HarnessError } from '@/services/harness/sse'
import type {
  BunkerKeys,
  Frame,
  Session,
  ThreadSummary,
  Turn,
} from '@/services/harness/types'
import { useThread } from '@/services/harness/use-thread'
import { BUNKER_TURN_WAIT_MS } from '@/services/keys/bunker-keys'
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { client, KEY, signIn, testSession } from '../../harness-fixture'
import { resetChatStoresAroundEachTest, storedThread } from './thread-fixture'

vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}))

resetChatStoresAroundEachTest()

const BUNKER_SESSION: Session = {
  ...testSession,
  features: { ...testSession.features, bunker: true },
}
const MANAGED_SESSION: Session = {
  ...BUNKER_SESSION,
  features: { ...BUNKER_SESSION.features, bunkerManagedKeys: true },
}
const base64 = (byte: number) =>
  btoa(String.fromCharCode(...Array(32).fill(byte)))
const STORED: BunkerKeys = { owner: base64(1), workspace: base64(2) }
// The keys of the Bunker made after the account starts fresh.
const FRESH: BunkerKeys = { owner: base64(3), workspace: base64(4) }
const RECORD_VERSION = 1

// Answers the session, the chat list, the Bunker routes, and what
// `routes` names.
function harness(
  session: Session,
  routes: Record<string, (body: any) => unknown> = {},
  stored: () => BunkerKeys | null = () => STORED,
) {
  client.post.mockImplementation(async (path: string, body: unknown) => {
    if (path === ROUTES.session) return structuredClone(session)
    const route = routes[path]
    if (route) return route(body)
    if (path === ROUTES.list) return { threads: [], nextCursor: null }
    if (path === ROUTES.bunkerKeysCurrent) return { bunkerKeys: stored() }
    if (path === ROUTES.bunkerEnsure) return { status: 'running' }
    throw new Error(`Unexpected ${path}`)
  })
}

// A run that answers a chat's first turn, and hands a device chat back.
async function* reply(_path: string, input: Turn): AsyncGenerator<Frame> {
  const thread = storedThread(input.threadId!, {
    messages: [
      {
        id: input.clientRequestId,
        role: 'user',
        content: input.content ?? '',
        createdAt: new Date().toISOString(),
      },
    ],
  })
  const events: Frame['event'][] = [
    {
      type: 'RUN_STARTED',
      threadId: input.threadId!,
      runId: 'run-1',
      instance: 'instance-1',
    },
    {
      type: 'STATE_SNAPSHOT',
      snapshot: {
        thread: localSummary(thread) as ThreadSummary,
        queue: [],
        rateLimit: { kind: null },
      },
    },
    {
      type: 'RUN_FINISHED',
      threadId: input.threadId!,
      runId: 'run-1',
      metadata: input.local
        ? { thread: { ...thread, recordVersion: RECORD_VERSION } }
        : {},
    },
  ]
  for (const [id, event] of events.entries()) yield { id, event }
}

// The turn a new chat of a kind sends first, without the ids each send
// makes anew.
async function firstTurn(
  kind: 'cloud' | 'local' | 'temporary',
  session: Session,
) {
  signIn({ cloud: true, session })
  harness(session)
  client.events.mockImplementation(reply)
  const { result, unmount } = renderHook(() =>
    useThread(null, null, { newChatLocal: kind === 'local' }),
  )
  await waitFor(() => expect(result.current.loadingChats).toBe(false))
  if (kind === 'temporary') act(() => result.current.setTemporary(true))
  await act(async () => {
    await result.current.send({ content: 'Count the rows.' })
  })
  expect(client.events).toHaveBeenCalledOnce()
  const turn = client.events.mock.calls[0][1] as Turn
  unmount()
  const { clientRequestId, threadId, ...rest } = turn
  expect(clientRequestId).toEqual(expect.any(String))
  expect(threadId).toEqual(expect.any(String))
  return rest
}

describe('a turn', () => {
  it('offers Bunker tools without sending keys or starting a workspace', async () => {
    const plain = await firstTurn('cloud', testSession)
    client.post.mockClear()
    const managed = await firstTurn('cloud', MANAGED_SESSION)
    expect(managed).toEqual({ ...plain, bunker: true })
    expect(managed).not.toHaveProperty('bunkerKeys')
    expect(
      client.post.mock.calls.filter(([path]) => path.startsWith('/v1/bunker')),
    ).toEqual([])
  })

  it('of a stored chat carries the Bunker keys while the session offers Bunkers', async () => {
    const without = await firstTurn('cloud', testSession)
    const bunkerCallsWithout = client.post.mock.calls.filter(([path]) =>
      path.startsWith('/v1/bunker'),
    )
    client.post.mockClear()
    const withBunker = await firstTurn('cloud', BUNKER_SESSION)

    expect(bunkerCallsWithout).toEqual([])
    expect(without).toMatchObject({ key: KEY })
    expect(without).not.toHaveProperty('bunkerKeys')
    expect(withBunker).toEqual({ ...without, bunkerKeys: STORED })
    expect(withBunker.options ?? {}).not.toHaveProperty('bunker')
    expect(
      client.post.mock.calls
        .filter(([path]) => path.startsWith('/v1/bunker'))
        .map(([path, body]) => [path, body]),
    ).toEqual([
      [ROUTES.bunkerKeysCurrent, { key: KEY }],
      [ROUTES.bunkerEnsure, { key: KEY, bunkerKeys: STORED }],
    ])
  })

  it.each(['local', 'temporary'] as const)(
    'of a %s chat sends nothing of the Bunker',
    async (kind) => {
      const without = await firstTurn(kind, testSession)
      client.post.mockClear()
      const withBunker = await firstTurn(kind, MANAGED_SESSION)

      expect(without).not.toHaveProperty('key')
      expect(withBunker).toEqual(without)
      expect(withBunker).not.toHaveProperty('bunkerKeys')
      expect(
        client.post.mock.calls.filter(([path]) =>
          path.startsWith('/v1/bunker'),
        ),
      ).toEqual([])
    },
  )
})

it('sent again carries the Bunker keys as they are then, not as it first sent them', async () => {
  const api = signIn({ cloud: true, session: BUNKER_SESSION })
  let stored = STORED
  harness(BUNKER_SESSION, { [ROUTES.profileGet]: () => ({}) }, () => stored)
  client.events.mockImplementationOnce(async function* () {
    throw new HarnessError(
      {
        code: 'RATE_LIMITED',
        message: 'Chat access is busy; retry shortly',
        action: 'retry',
      },
      429,
    )
  })
  const { result } = renderHook(() => useThread())
  await waitFor(() => expect(result.current.loadingChats).toBe(false))
  await act(async () => {
    await result.current.send({ content: 'Count the rows.' })
  })
  expect(result.current.errorDetail).toMatchObject({ code: 'RATE_LIMITED' })

  // The account starts fresh meanwhile: its content key changes, and its
  // new Bunker stores new keys.
  stored = FRESH
  api.invalidateKey()
  await api.refreshProfile()
  client.events.mockImplementation(reply)
  await act(() => result.current.retry())

  const sent = client.events.mock.calls.map(([, input]) => input as Turn)
  expect(sent).toHaveLength(2)
  expect(sent[0].bunkerKeys).toEqual(STORED)
  expect(sent[1]).toEqual({ ...sent[0], bunkerKeys: FRESH })
})

describe('deleting stored chats', () => {
  const bunkerError = (code: string, retryAfter?: number) =>
    new HarnessError(
      {
        code,
        action: 'retry',
        message: 'The Bunker is not ready.',
        ...(retryAfter === undefined ? {} : { retryAfter }),
      },
      code === 'BUNKER_KEY_MISMATCH' ? 409 : 503,
    )
  // The deletions the harness was sent, in order.
  const deletions = () =>
    client.post.mock.calls
      .filter(([path]) => path === ROUTES.delete || path === ROUTES.deleteAll)
      .map(([path, body]) => [path, body])

  // Opens the chat list, which lists `chat-1`, under a harness that answers
  // deletions with `answer`.
  async function openList(
    session: Session,
    answer: (path: string, body: any) => unknown = (path) =>
      path === ROUTES.delete ? {} : { deleted: 0 },
    stored: () => BunkerKeys | null = () => STORED,
  ) {
    const api = signIn({ cloud: true, session })
    harness(
      session,
      {
        [ROUTES.list]: () => ({
          threads: [localSummary(storedThread('chat-1'))],
          nextCursor: null,
        }),
        [ROUTES.delete]: (body) => answer(ROUTES.delete, body),
        [ROUTES.deleteAll]: (body) => answer(ROUTES.deleteAll, body),
      },
      stored,
    )
    const view = renderHook(() => useThread())
    await waitFor(() =>
      expect(view.result.current.chats.map(({ id }) => id)).toContain('chat-1'),
    )
    return { api, result: view.result }
  }

  it('carry the Bunker keys while the session offers Bunkers', async () => {
    const { result } = await openList(BUNKER_SESSION)

    await act(() => result.current.remove('chat-1'))
    await act(async () => {
      await result.current.removeAll()
    })

    expect(deletions()).toEqual([
      [ROUTES.delete, { key: KEY, id: 'chat-1', bunkerKeys: STORED }],
      [ROUTES.deleteAll, { key: KEY, bunkerKeys: STORED }],
      // The device's own chats are told of without any key.
      [ROUTES.deleteAll, { local: true }],
    ])
  })

  it('requests managed cleanup for stored chats, including retries, without fetching keys', async () => {
    let starting = true
    const { result } = await openList(MANAGED_SESSION, (path) => {
      if (starting) {
        starting = false
        throw bunkerError('BUNKER_STARTING', 0)
      }
      return path === ROUTES.delete ? {} : { deleted: 0 }
    })
    await act(() => result.current.remove('chat-1'))
    await act(async () => {
      await result.current.removeAll()
    })
    const single = [ROUTES.delete, { key: KEY, id: 'chat-1', bunker: true }]
    expect(deletions()).toEqual([
      single,
      single,
      [ROUTES.deleteAll, { key: KEY, bunker: true }],
      [ROUTES.deleteAll, { local: true }],
    ])
    expect(
      client.post.mock.calls.filter(([path]) => path.startsWith('/v1/bunker')),
    ).toEqual([])
  })

  it('send what they did before while the session does not offer Bunkers', async () => {
    const { result } = await openList(testSession)

    await act(() => result.current.remove('chat-1'))
    await act(async () => {
      await result.current.removeAll()
    })

    expect(deletions()).toEqual([
      [ROUTES.delete, { key: KEY, id: 'chat-1' }],
      [ROUTES.deleteAll, { key: KEY }],
      [ROUTES.deleteAll, { local: true }],
    ])
  })

  it('are sent again while the Bunker starts', async () => {
    let starting = 2
    const { result } = await openList(BUNKER_SESSION, () => {
      if (starting-- > 0) throw bunkerError('BUNKER_STARTING', 0)
      return {}
    })

    await act(() => result.current.remove('chat-1'))

    const sent = [ROUTES.delete, { key: KEY, id: 'chat-1', bunkerKeys: STORED }]
    expect(deletions()).toEqual([sent, sent, sent])
    expect(result.current.chats.map(({ id }) => id)).not.toContain('chat-1')
  })

  it('read the stored Bunker keys again when refused theirs, and are sent once more with them', async () => {
    let stored = STORED
    let refused = false
    const { api, result } = await openList(
      BUNKER_SESSION,
      (_path, body) => {
        if (body.bunkerKeys.owner !== FRESH.owner) {
          refused = true
          throw bunkerError('BUNKER_KEY_MISMATCH')
        }
        return { deleted: 1 }
      },
      () => stored,
    )
    expect(await api.bunkerKeys()).toEqual(STORED)
    // Another device made a new Bunker meanwhile.
    stored = FRESH

    await act(async () => {
      await result.current.removeAll()
    })

    expect(refused).toBe(true)
    expect(deletions()).toEqual([
      [ROUTES.deleteAll, { key: KEY, bunkerKeys: STORED }],
      [ROUTES.deleteAll, { key: KEY, bunkerKeys: FRESH }],
      [ROUTES.deleteAll, { local: true }],
    ])
  })

  it.each([
    ['the Bunker cannot be reached', () => bunkerError('BUNKER_UNAVAILABLE')],
    ['the Bunker keeps starting', () => bunkerError('BUNKER_STARTING', 0)],
    [
      'the stored keys are refused too',
      () => bunkerError('BUNKER_KEY_MISMATCH'),
    ],
  ])('fail, keeping the chat, when %s', async (_name, refusal) => {
    const { result } = await openList(BUNKER_SESSION, () => {
      throw refusal()
    })

    const removing = act(() => result.current.remove('chat-1'))

    await expect(removing).rejects.toThrow(
      'This chat could not be deleted right now. Try again in a moment.',
    )
    await expect(removing).rejects.toMatchObject({ status: undefined })
    expect(result.current.chats.map(({ id }) => id)).toContain('chat-1')
    // Sent once, or again a bounded number of times.
    expect(deletions().length).toBeGreaterThan(0)
    expect(deletions().length).toBeLessThanOrEqual(6)
  })

  // Asks for a deletion while the first Bunker check never answers, so the
  // keys are not held, and the harness then stores `later`.
  async function removeWhileChecking(later: BunkerKeys | null) {
    let stored: BunkerKeys | null = STORED
    const { result } = await openList(BUNKER_SESSION, undefined, () => stored)
    const scripted = client.post.getMockImplementation()!
    client.post.mockImplementation((path: string, body: unknown) =>
      path === ROUTES.bunkerEnsure
        ? new Promise(() => {})
        : scripted(path, body),
    )
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const removing = result.current.remove('chat-1')
      await vi.advanceTimersByTimeAsync(BUNKER_TURN_WAIT_MS - 1)
      expect(deletions()).toEqual([])
      stored = later
      await vi.advanceTimersByTimeAsync(1)
      await act(() => removing)
    } finally {
      vi.useRealTimers()
    }
  }

  it('wait for the first Bunker check no longer than a turn does, then read the stored keys and send them', async () => {
    await removeWhileChecking(FRESH)

    expect(deletions()).toEqual([
      [ROUTES.delete, { key: KEY, id: 'chat-1', bunkerKeys: FRESH }],
    ])
  })

  it('go without the keys when the account stores none, as it has no Bunker', async () => {
    await removeWhileChecking(null)

    expect(deletions()).toEqual([[ROUTES.delete, { key: KEY, id: 'chat-1' }]])
  })

  it('fail, keeping the chat, when the keys are not held and cannot be read', async () => {
    const { result } = await openList(BUNKER_SESSION, undefined, () => {
      throw bunkerError('BUNKER_UNAVAILABLE')
    })

    const removing = act(() => result.current.remove('chat-1'))

    await expect(removing).rejects.toThrow(
      'This chat could not be deleted right now. Try again in a moment.',
    )
    expect(deletions()).toEqual([])
    expect(result.current.chats.map(({ id }) => id)).toContain('chat-1')
  })

  it('never carry the Bunker keys to a fork', async () => {
    const { api } = await openList(BUNKER_SESSION, undefined)
    client.post.mockImplementationOnce(async () => ({ id: 'fork-1' }))

    await api.post(ROUTES.fork, { threadId: 'chat-1', messageId: 'm1' })

    expect(client.post).toHaveBeenLastCalledWith(
      ROUTES.fork,
      { key: KEY, threadId: 'chat-1', messageId: 'm1' },
      expect.any(AbortSignal),
    )
  })
})

it('uploads a stored chat’s file as before while the session offers Bunkers', async () => {
  signIn({ cloud: true, session: BUNKER_SESSION })
  harness(BUNKER_SESSION)
  const descriptor = {
    id: 'att_1',
    kind: 'document',
    fileName: 'rows.txt',
    mimeType: 'text/plain',
    size: 4,
  }
  client.upload.mockResolvedValue({ attachment: descriptor })
  const { result } = renderHook(() => useThread())
  const picked = new File(['a,b\n'], 'rows.txt', { type: 'text/plain' })

  await expect(result.current.upload(picked)).resolves.toEqual(descriptor)

  expect(client.upload).toHaveBeenCalledExactlyOnceWith(
    ROUTES.attachmentUpload,
    picked,
    { key: KEY },
    expect.any(AbortSignal),
  )
  expect(
    client.post.mock.calls.filter(([path]) => path.startsWith('/v1/bunker')),
  ).toEqual([])
})
