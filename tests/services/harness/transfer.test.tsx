import { AUTH_ACTIVE_USER_ID } from '@/constants/storage-keys'
import { claimGuestChats } from '@/services/harness/guest-history'
import { localThreadStore } from '@/services/harness/local-threads'
import { REJOIN_DELAYS_MS } from '@/services/harness/run-controller'
import { HarnessError } from '@/services/harness/sse'
import type { DeviceChatCopy } from '@/services/harness/transfer'
import type { StoredThread, ThreadSummary } from '@/services/harness/types'
import { useThread } from '@/services/harness/use-thread'
import { deletedChatsTracker } from '@/services/storage/deleted-chats-tracker'
import { indexedDBStorage } from '@/services/storage/indexed-db'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  client,
  fakeTimeouts,
  KEY,
  passRejoinWaits,
  signIn,
} from '../../harness-fixture'
import { resetChatStoresAroundEachTest, storedThread } from './thread-fixture'

vi.mock('@/components/chat/genui/registry', () => ({ GENUI_WIDGETS: [] }))
vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}))

const CHAT_ID = '8233746419000_1c4e7a52-9a2b-4f7e-8d1a-5b6c7d8e9f00'
const OTHER_ID = '8233746418000_2d5f8b63-0b3c-4a8f-9e2b-6c7d8e9fa011'

function summary(id: string, title: string): ThreadSummary {
  return {
    id,
    title,
    titleState: 'generated',
    createdAt: '2026-04-01T09:00:00Z',
    updatedAt: '2026-04-01T09:05:00Z',
    activityAt: '2026-04-01T09:00:00Z',
    model: 'test-model',
    projectId: null,
    pinned: false,
    webSearchEnabled: true,
    messageCount: 2,
    activeRun: null,
    contextUsage: null,
  }
}

// The harness's transcript of a stored chat: the thread, with every
// attachment's content inline.
const deviceCopy: StoredThread = storedThread(CHAT_ID, {
  title: 'Garden plans',
  titleState: 'manual',
  updatedAt: '2026-04-01T09:05:00Z',
  webSearchEnabled: false,
  lastRequestId: 'request-1',
  messages: [
    {
      id: 'u1',
      role: 'user',
      createdAt: '2026-04-01T09:00:00Z',
      content: 'Look at these',
      attachments: [
        {
          id: 'a'.repeat(36),
          kind: 'image',
          fileName: 'bed.png',
          mimeType: 'image/png',
          size: 5,
          thumbnail: 'dGh1bWI=',
          base64: 'aW1hZ2U=',
        },
        {
          id: 'b'.repeat(36),
          kind: 'document',
          fileName: 'plan.pdf',
          mimeType: 'application/pdf',
          size: 14,
          textContent: 'Plant tomatoes',
          pages: [
            {
              page: 1,
              text: 'Plant tomatoes',
              image: 'cGFnZQ==',
              is_scanned: false,
            },
          ],
        },
      ],
    },
    {
      id: 'r1',
      role: 'assistant',
      createdAt: '2026-04-01T09:00:02Z',
      content: 'Nice beds',
      model: 'test-model',
      timeline: [
        { id: 'r1_thinking_0', type: 'thinking', content: 'Looking' },
        { id: 'r1_content_1', type: 'content', content: 'Nice beds' },
      ],
    },
  ],
})
const transcript = () => ({
  thread: structuredClone(deviceCopy),
  revision: 'transfer-revision',
})

const stored = (id: string) => localThreadStore('device').get(id)
const posted = () =>
  client.post.mock.calls.map(([path, input]) => [path, input])
const transfers = () => posted().filter(([path]) => path !== '/v1/threads/list')

async function renderThreads(cloud: ThreadSummary[]) {
  const hook = renderHook(() => useThread())
  await waitFor(() =>
    expect(
      hook.result.current.chats
        .filter((chat) => !chat.isLocalOnly)
        .map((chat) => chat.id),
    ).toEqual(cloud.map((t) => t.id)),
  )
  return hook
}

resetChatStoresAroundEachTest()

describe('signing in with guest chats', () => {
  const guest = localThreadStore('guest')

  it('keeps the open guest chat, its original photo and the other chats in the personal database', async () => {
    const originals = new Map([
      ['a'.repeat(36), { mimeType: 'image/png', base64: 'b3JpZ2luYWw=' }],
    ])
    await guest.add(deviceCopy, originals)
    const other = storedThread(OTHER_ID, { title: 'Another guest chat' })
    await guest.add(other)
    signIn()
    const { result } = renderHook(() =>
      useThread(CHAT_ID, null, { local: true }),
    )
    await waitFor(() =>
      expect(
        result.current.chat.messages.map(({ content }) => content),
      ).toEqual(['Look at these', 'Nice beds']),
    )
    await waitFor(async () => expect(await guest.list()).toEqual([]))
    expect(await stored(CHAT_ID)).toEqual(deviceCopy)
    expect(await stored(OTHER_ID)).toEqual(other)
    expect(
      await localThreadStore('device').originals(CHAT_ID, [
        ...originals.keys(),
      ]),
    ).toEqual(originals)
    expect(transfers()).toEqual([])
  })

  it('leaves guest chats intact if the active account changes before the local copy is made', async () => {
    await guest.add(deviceCopy)
    const api = signIn()
    const read = guest.originals.bind(guest)
    vi.spyOn(guest, 'originals').mockImplementationOnce(async (...args) => {
      const originals = await read(...args)
      localStorage.setItem(AUTH_ACTIVE_USER_ID, 'bob')
      return originals
    })
    await expect(claimGuestChats(api)).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(await guest.get(CHAT_ID)).toEqual(deviceCopy)
    expect(await stored(CHAT_ID)).toBeNull()
  })

  it('finishes removing the guest copy if the owner changes just after the personal save commits', async () => {
    await guest.add(deviceCopy)
    const api = signIn()
    const personal = localThreadStore('device')
    const add = personal.add.bind(personal)
    vi.spyOn(personal, 'add').mockImplementationOnce(async (...args) => {
      const saved = await add(...args)
      localStorage.setItem(AUTH_ACTIVE_USER_ID, 'bob')
      return saved
    })

    await expect(claimGuestChats(api)).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(await stored(CHAT_ID)).toEqual(deviceCopy)
    expect(await guest.get(CHAT_ID)).toBeNull()
  })

  it('retries an unsaved guest chat on the same account after a failed write', async () => {
    await guest.add(deviceCopy)
    const api = signIn()
    vi.spyOn(indexedDBStorage, 'saveChat').mockRejectedValueOnce(
      new DOMException('Full', 'QuotaExceededError'),
    )
    await claimGuestChats(api)
    expect(await guest.get(CHAT_ID)).toEqual(deviceCopy)
    expect(await stored(CHAT_ID)).toBeNull()

    await claimGuestChats(api)
    expect(await stored(CHAT_ID)).toEqual(deviceCopy)
    expect(await guest.get(CHAT_ID)).toBeNull()
  })

  it('never claims a guest chat into an organization or overwrites an existing personal chat', async () => {
    await guest.add(deviceCopy)
    const api = signIn()
    client.workspace = 'org_acme'
    await claimGuestChats(api)
    expect(await guest.get(CHAT_ID)).toEqual(deviceCopy)
    expect(await stored(CHAT_ID)).toBeNull()
    client.workspace = null
    const other = storedThread(CHAT_ID, { title: 'Already mine' })
    await localThreadStore('device').add(other)
    await claimGuestChats(api)
    expect(await guest.get(CHAT_ID)).toEqual(deviceCopy)
    expect(await stored(CHAT_ID)).toEqual(other)
  })

  it('preserves the full device copy when cloud storage does not confirm the imported ID', async () => {
    await guest.add(deviceCopy)
    const local = storedThread(OTHER_ID, { title: 'Keep local' })
    await localThreadStore('device').add(local)
    signIn({ cloud: true })
    client.post.mockImplementation(async (path) => {
      if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
      if (path === '/v1/threads/import') return summary(OTHER_ID, 'Wrong chat')
      throw new Error(`Unexpected ${path}`)
    })
    const { result } = renderHook(() => useThread())
    await waitFor(() =>
      expect(transfers()).toEqual([
        [
          '/v1/threads/import',
          { key: KEY, threadId: CHAT_ID, thread: deviceCopy },
        ],
      ]),
    )
    expect(await guest.get(CHAT_ID)).toBeNull()
    expect(await stored(CHAT_ID)).toEqual(deviceCopy)
    expect(await stored(OTHER_ID)).toEqual(local)
    expect(result.current.chats.filter((chat) => !chat.isLocalOnly)).toEqual([])
  })
})

describe('moving a stored chat to this device', () => {
  const cached = {
    id: CHAT_ID,
    title: 'Outdated cloud copy',
    createdAt: '2026-04-01T09:00:00Z',
    updatedAt: '2026-04-01T09:00:01Z',
    isLocalOnly: false,
    syncUserId: 'alice',
    messages: [],
  }

  it.each([
    { name: 'a cached cloud row', messages: [] },
    {
      name: 'a cloud row missing its cached image',
      messages: [
        {
          role: 'user' as const,
          content: 'Old photo',
          timestamp: new Date(cached.createdAt),
          attachments: [
            {
              id: 'old-photo',
              type: 'image' as const,
              fileName: 'old.png',
              mimeType: 'image/png',
            },
          ],
        },
      ],
    },
  ])('replaces $name with the downloaded transcript', async ({ messages }) => {
    signIn({ cloud: true })
    await indexedDBStorage.saveChat({ ...cached, messages })
    expect(await indexedDBStorage.getChatSummaries()).toMatchObject([
      { id: CHAT_ID, title: cached.title, isLocalOnly: false },
    ])
    const cloud = [summary(CHAT_ID, 'Garden plans')]
    client.post.mockImplementation(async (path) => {
      if (path === '/v1/threads/list')
        return { threads: cloud, nextCursor: null }
      if (path === '/v1/threads/transcript') return transcript()
      if (path === '/v1/threads/delete') return {}
      throw new Error(`Unexpected ${path}`)
    })
    const { result } = await renderThreads(cloud)

    await act(() => result.current.moveToDevice(CHAT_ID))

    expect(await stored(CHAT_ID)).toEqual(deviceCopy)
    expect(transfers()).toEqual([
      ['/v1/threads/transcript', { key: KEY, threadId: CHAT_ID }],
      [
        '/v1/threads/delete',
        { key: KEY, id: CHAT_ID, revision: 'transfer-revision' },
      ],
    ])
  })

  it.each([
    { syncUserId: undefined },
    { syncUserId: 'bob' },
    { locallyModified: true },
    { projectLocallyModified: true },
    { pendingUpload: 1 },
    { syncPending: 1 },
    { pendingGuestSync: 'alice' },
    { isLocalOnly: true },
  ])('keeps a concurrent save with %o and the cloud chat', async (fields) => {
    signIn({ cloud: true })
    const cloud = [summary(CHAT_ID, 'Garden plans')]
    client.post.mockImplementation(async (path) => {
      if (path === '/v1/threads/list')
        return { threads: cloud, nextCursor: null }
      if (path === '/v1/threads/transcript') return transcript()
      throw new Error(`Unexpected ${path}`)
    })
    const { result } = await renderThreads(cloud)

    // A second tab saves the same ID after the local read, before the insert.
    const concurrent = { ...cached, ...fields, title: 'From another tab' }
    const save = indexedDBStorage.saveChat.bind(indexedDBStorage)
    vi.spyOn(indexedDBStorage, 'saveChat').mockImplementationOnce(
      async (...args) => {
        await save(concurrent)
        return save(...args)
      },
    )
    await expect(
      act(() => result.current.moveToDevice(CHAT_ID)),
    ).rejects.toMatchObject({
      code: 'THREAD_EXISTS',
    })
    expect(await indexedDBStorage.getChat(CHAT_ID)).toEqual(concurrent)
    expect(transfers()).toEqual([
      ['/v1/threads/transcript', { key: KEY, threadId: CHAT_ID }],
    ])
  })

  it('stores the transcript under the same id and then deletes the cloud copy', async () => {
    signIn({ cloud: true })
    const cloud = [summary(CHAT_ID, 'Garden plans'), summary(OTHER_ID, 'Other')]
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/list')
        return { threads: cloud, nextCursor: null }
      if (path === '/v1/threads/transcript') return transcript()
      if (path === '/v1/threads/delete') {
        // The device copy is stored before the cloud copy is deleted.
        expect(await stored(CHAT_ID)).toEqual(deviceCopy)
        return {}
      }
      throw new Error(`Unexpected ${path}`)
    })
    const { result } = await renderThreads(cloud)

    await act(() => result.current.moveToDevice(CHAT_ID))

    expect(transfers()).toEqual([
      ['/v1/threads/transcript', { key: KEY, threadId: CHAT_ID }],
      [
        '/v1/threads/delete',
        { key: KEY, id: CHAT_ID, revision: 'transfer-revision' },
      ],
    ])
    expect(await stored(CHAT_ID)).toEqual(deviceCopy)
    expect(
      result.current.chats
        .filter((chat) => !chat.isLocalOnly)
        .map((chat) => chat.id),
    ).toEqual([OTHER_ID])
    expect(
      result.current.chats.map((chat) => [chat.id, chat.isLocalOnly ?? false]),
    ).toEqual([
      [CHAT_ID, true],
      [OTHER_ID, false],
    ])
  })

  it('removes the device copy again when the cloud copy cannot be deleted', async () => {
    signIn({ cloud: true })
    const cloud = [summary(CHAT_ID, 'Garden plans')]
    const refusal = new HarnessError(
      {
        code: 'KEY_MISMATCH',
        message: 'The chat is sealed with another key',
        action: 'unlock',
      },
      409,
    )
    let copied: StoredThread | null = null
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/list')
        return { threads: cloud, nextCursor: null }
      if (path === '/v1/threads/transcript') return transcript()
      if (path === '/v1/threads/delete') {
        copied = await stored(CHAT_ID)
        throw refusal
      }
      throw new Error(`Unexpected ${path}`)
    })
    const { result } = await renderThreads(cloud)

    await expect(act(() => result.current.moveToDevice(CHAT_ID))).rejects.toBe(
      refusal,
    )

    expect(copied).toEqual(deviceCopy)
    expect(await stored(CHAT_ID)).toBeNull()
    expect(await localThreadStore('device').list()).toEqual([])
    expect(
      result.current.chats
        .filter((chat) => !chat.isLocalOnly)
        .map((chat) => chat.id),
    ).toEqual([CHAT_ID])
    expect(result.current.chats.some((chat) => chat.isLocalOnly)).toBe(false)
  })

  // The connection drops after the request was sent, or sync's outcome is
  // unknown, so the harness may have deleted the cloud copy. One whose
  // success could not be read did delete it.
  it.each([
    ['a dropped connection', new TypeError('Failed to fetch')],
    [
      'a server error',
      new HarnessError(
        {
          code: 'SYNC_OUTCOME_UNKNOWN',
          message: 'Sync did not answer',
          action: 'retry',
        },
        503,
      ),
    ],
    [
      'an unreadable success',
      new HarnessError(
        {
          code: 'INVALID_RESPONSE',
          message: 'The chat service sent a response this client cannot read.',
          action: 'stop',
        },
        200,
      ),
    ],
  ])(
    'keeps the device copy after %s deleting the cloud copy',
    async (_, failure) => {
      signIn({ cloud: true })
      const cloud = [summary(CHAT_ID, 'Garden plans')]
      client.post.mockImplementation(async (path: string) => {
        if (path === '/v1/threads/list')
          return { threads: cloud, nextCursor: null }
        if (path === '/v1/threads/transcript') return transcript()
        if (path === '/v1/threads/delete') throw failure
        throw new Error(`Unexpected ${path}`)
      })
      const { result } = await renderThreads(cloud)

      await expect(
        act(() => result.current.moveToDevice(CHAT_ID)),
      ).rejects.toBe(failure)

      expect(transfers()).toEqual([
        ['/v1/threads/transcript', { key: KEY, threadId: CHAT_ID }],
        [
          '/v1/threads/delete',
          { key: KEY, id: CHAT_ID, revision: 'transfer-revision' },
        ],
      ])
      expect(await stored(CHAT_ID)).toEqual(deviceCopy)
    },
  )

  it('leaves a chat in the cloud when the harness cannot read its attachments', async () => {
    signIn({ cloud: true })
    const cloud = [summary(CHAT_ID, 'Garden plans')]
    const unavailable = new HarnessError(
      {
        code: 'ATTACHMENTS_UNAVAILABLE',
        message: '1 attachments in this chat could not be read',
        action: 'retry',
      },
      409,
    )
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/list')
        return { threads: cloud, nextCursor: null }
      if (path === '/v1/threads/transcript') throw unavailable
      throw new Error(`Unexpected ${path}`)
    })
    const { result } = await renderThreads(cloud)

    await expect(act(() => result.current.moveToDevice(CHAT_ID))).rejects.toBe(
      unavailable,
    )

    expect(transfers()).toEqual([
      ['/v1/threads/transcript', { key: KEY, threadId: CHAT_ID }],
    ])
    expect(await stored(CHAT_ID)).toBeNull()
    expect(
      result.current.chats
        .filter((chat) => !chat.isLocalOnly)
        .map((chat) => chat.id),
    ).toEqual([CHAT_ID])
  })

  it('reopens the open chat from this device', async () => {
    signIn({ cloud: true })
    const cloud = [summary(CHAT_ID, 'Garden plans')]
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/list')
        return { threads: cloud, nextCursor: null }
      if (path === '/v1/threads/get')
        return {
          ...summary(CHAT_ID, 'Garden plans'),
          hasOlder: false,
          messages: [
            {
              id: 'u1',
              role: 'user',
              createdAt: '2026-04-01T09:00:00Z',
              content: 'Look at these',
            },
          ],
        }
      if (path === '/v1/threads/transcript') return transcript()
      if (path === '/v1/threads/delete') return {}
      throw new Error(`Unexpected ${path}`)
    })
    const { result } = await renderThreads(cloud)
    await act(() => result.current.open(CHAT_ID))
    expect(result.current.chat.isLocalOnly).toBe(false)
    expect(result.current.chat.messages).toHaveLength(1)

    await act(() => result.current.moveToDevice(CHAT_ID))

    expect(result.current.chat).toMatchObject({
      id: CHAT_ID,
      isLocalOnly: true,
      title: 'Garden plans',
    })
    expect(result.current.chat.messages.map((m) => m.content)).toEqual([
      'Look at these',
      'Nice beds',
    ])
  })

  it('changes nothing in the open chat until its move ends', async () => {
    signIn({ cloud: true })
    const cloud = [summary(CHAT_ID, 'Garden plans')]
    let finishReading!: () => void
    const reading = new Promise<void>((resolve) => {
      finishReading = resolve
    })
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/list')
        return { threads: cloud, nextCursor: null }
      if (path === '/v1/threads/get')
        return {
          ...summary(CHAT_ID, 'Garden plans'),
          hasOlder: false,
          messages: [
            {
              id: 'u1',
              role: 'user',
              createdAt: '2026-04-01T09:00:00Z',
              content: 'Look at these',
            },
            {
              id: 'r1',
              role: 'assistant',
              createdAt: '2026-04-01T09:00:02Z',
              content: 'Nice beds',
            },
          ],
        }
      if (path === '/v1/threads/transcript') {
        await reading
        return transcript()
      }
      if (path === '/v1/threads/delete') return {}
      throw new Error(`Unexpected ${path}`)
    })
    const { result } = await renderThreads(cloud)
    await act(() => result.current.open(CHAT_ID))
    let moving: Promise<void> | undefined
    act(() => {
      moving = result.current.moveToDevice(CHAT_ID)
    })
    await waitFor(() =>
      expect(transfers().map(([path]) => path)).toContain(
        '/v1/threads/transcript',
      ),
    )

    // Each would change the cloud copy after its transcript was read, and
    // be lost when the cloud copy is deleted.
    expect(result.current.send({ content: 'More?' })).toBeUndefined()
    await act(() => result.current.update(CHAT_ID, { title: 'Renamed' }))
    await act(() => result.current.deleteMessage(1))
    await act(async () => {
      finishReading()
      await moving
    })

    expect(client.events).not.toHaveBeenCalled()
    expect(transfers()).toEqual([
      ['/v1/threads/get', { key: KEY, id: CHAT_ID }],
      ['/v1/threads/transcript', { key: KEY, threadId: CHAT_ID }],
      [
        '/v1/threads/delete',
        { key: KEY, id: CHAT_ID, revision: 'transfer-revision' },
      ],
    ])
    expect(await stored(CHAT_ID)).toEqual(deviceCopy)
    expect(result.current.chat).toMatchObject({
      id: CHAT_ID,
      isLocalOnly: true,
    })
  })
})

describe('moving a chat from this device to the cloud', () => {
  const imported = summary(CHAT_ID, 'Garden plans')

  it('imports the whole transcript under the same id and then deletes the device copy', async () => {
    signIn({ cloud: true })
    await localThreadStore('device').update(CHAT_ID, () => deviceCopy)
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
      if (path === '/v1/threads/import') {
        // The device copy stays until the cloud has the chat.
        expect(await stored(CHAT_ID)).toEqual(deviceCopy)
        return imported
      }
      throw new Error(`Unexpected ${path}`)
    })
    const { result } = await renderThreads([])
    await waitFor(() =>
      expect(result.current.chats.map((chat) => chat.id)).toEqual([CHAT_ID]),
    )

    let original: DeviceChatCopy | undefined
    await act(async () => {
      original = await result.current.moveToCloud(CHAT_ID)
    })

    expect(transfers()).toEqual([
      [
        '/v1/threads/import',
        {
          key: KEY,
          threadId: CHAT_ID,
          thread: deviceCopy,
        },
      ],
    ])
    expect(original?.thread).toEqual(deviceCopy)
    expect(await stored(CHAT_ID)).toBeNull()
    expect(
      result.current.chats
        .filter((chat) => !chat.isLocalOnly)
        .map((chat) => chat.id),
    ).toEqual([imported.id])
    expect(result.current.chats.map((chat) => chat.isLocalOnly)).toEqual([
      undefined,
    ])
  })

  it('keeps the device copy unchanged when the cloud refuses the chat', async () => {
    signIn({ cloud: true })
    await localThreadStore('device').update(CHAT_ID, () => deviceCopy)
    const refusal = new HarnessError(
      {
        code: 'THREAD_EXISTS',
        message: 'This chat is already in the cloud',
        action: 'stop',
      },
      409,
    )
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
      if (path === '/v1/threads/import') throw refusal
      throw new Error(`Unexpected ${path}`)
    })
    const { result } = await renderThreads([])

    await expect(act(() => result.current.moveToCloud(CHAT_ID))).rejects.toBe(
      refusal,
    )

    expect(transfers().map(([path]) => path)).toEqual(['/v1/threads/import'])
    expect(await stored(CHAT_ID)).toEqual(deviceCopy)
    expect(result.current.chats.filter((chat) => !chat.isLocalOnly)).toEqual([])
  })

  it('deletes the cloud copy again when the device copy cannot be deleted', async () => {
    signIn({ cloud: true })
    await localThreadStore('device').update(CHAT_ID, () => deviceCopy)
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
      if (path === '/v1/threads/import') return imported
      if (path === '/v1/threads/delete') return {}
      throw new Error(`Unexpected ${path}`)
    })
    const failure = new Error('Disk is full')
    vi.spyOn(indexedDBStorage, 'deleteChat').mockRejectedValueOnce(failure)
    const { result } = await renderThreads([])

    await expect(act(() => result.current.moveToCloud(CHAT_ID))).rejects.toBe(
      failure,
    )

    expect(transfers()).toEqual([
      ['/v1/threads/import', expect.objectContaining({ threadId: CHAT_ID })],
      ['/v1/threads/delete', { key: KEY, id: CHAT_ID }],
    ])
    expect(await stored(CHAT_ID)).toEqual(deviceCopy)
    expect(result.current.chats.filter((chat) => !chat.isLocalOnly)).toEqual([])
  })

  it('refuses while a reply to the chat streams on this device', async () => {
    signIn({ cloud: true })
    await localThreadStore('device').update(CHAT_ID, () => deviceCopy)
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
      throw new Error(`Unexpected ${path}`)
    })
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    client.events.mockImplementation(async function* () {
      yield {
        id: 0,
        event: { type: 'RUN_STARTED', threadId: CHAT_ID, runId: 'run-1' },
      }
      await held
      yield {
        id: 1,
        event: { type: 'RUN_FINISHED', threadId: CHAT_ID, runId: 'run-1' },
      }
    })
    const { result } = renderHook(() =>
      useThread(CHAT_ID, null, { local: true }),
    )
    await waitFor(() => expect(result.current.chat.messages).toHaveLength(2))
    let sending: Promise<unknown> | undefined
    act(() => {
      sending = result.current.send({ content: 'More?' })
    })
    await waitFor(() => expect(result.current.running).toBe(true))

    const refusal = await result.current.moveToCloud(CHAT_ID).catch((e) => e)

    expect(refusal).toBeInstanceOf(HarnessError)
    expect(refusal).toMatchObject({ code: 'RUN_IN_FLIGHT', status: 409 })
    expect(transfers()).toEqual([])
    await act(async () => {
      release()
      await sending
    })
    expect((await stored(CHAT_ID))?.id).toBe(CHAT_ID)
  })

  describe('after a turn of the chat ended without its reply', () => {
    beforeEach(async () => {
      signIn({ cloud: true })
      await localThreadStore('device').update(CHAT_ID, () => deviceCopy)
      client.post.mockImplementation(async (path: string) => {
        if (path === '/v1/threads/list')
          return { threads: [], nextCursor: null }
        if (path === '/v1/threads/import') return imported
        if (path === '/v1/threads/get')
          return { ...imported, hasOlder: false, messages: [] }
        throw new Error(`Unexpected ${path}`)
      })
    })
    async function openDeviceChat() {
      const hook = renderHook(() => useThread(CHAT_ID, null, { local: true }))
      await waitFor(() =>
        expect(hook.result.current.chat.messages).toHaveLength(2),
      )
      return hook
    }
    async function movesToCloud(result: {
      current: ReturnType<typeof useThread>
    }) {
      const before = transfers().length
      await act(() => result.current.moveToCloud(CHAT_ID))
      expect(
        transfers()
          .slice(before)
          .map(([path]) => path),
      ).toEqual(['/v1/threads/import', '/v1/threads/get'])
      expect(await stored(CHAT_ID)).toBeNull()
    }

    it('moves the chat once a turn queued behind its reply is removed', async () => {
      let finishReply!: () => void
      const replying = new Promise<void>((resolve) => {
        finishReply = resolve
      })
      let endQueued!: () => void
      const queued = new Promise<void>((resolve) => {
        endQueued = resolve
      })
      const answer = client.post.getMockImplementation()!
      client.post.mockImplementation(
        async (path: string, ...rest: unknown[]) =>
          path === '/v1/threads/queue/remove' ? {} : answer(path, ...rest),
      )
      client.events
        .mockImplementationOnce(async function* () {
          yield {
            id: 0,
            event: { type: 'RUN_STARTED', threadId: CHAT_ID, runId: 'run-1' },
          }
          await replying
          yield {
            id: 1,
            event: { type: 'RUN_FINISHED', threadId: CHAT_ID, runId: 'run-1' },
          }
        })
        .mockImplementationOnce(async function* () {
          yield {
            id: 0,
            event: {
              type: 'STATE_DELTA',
              runId: 'queued-1',
              delta: [
                {
                  op: 'add',
                  path: '/queue/-',
                  value: { queueId: 'queued-1', content: 'And then?' },
                },
              ],
            },
          }
          await queued
          yield {
            id: 1,
            event: {
              type: 'RUN_FINISHED',
              threadId: CHAT_ID,
              runId: 'queued-1',
              metadata: { cancelled: true },
            },
          }
        })
      const { result } = await openDeviceChat()
      let replied: Promise<unknown> | undefined
      act(() => {
        replied = result.current.send({ content: 'More?' })
      })
      await waitFor(() => expect(result.current.status).toBe('streaming'))
      let queuedTurn: Promise<unknown> | undefined
      act(() => {
        queuedTurn = result.current.send({ content: 'And then?' })
      })
      await waitFor(() =>
        expect(result.current.queue).toEqual([
          { id: 'queued-1', text: 'And then?' },
        ]),
      )

      await act(() => result.current.removeQueued('queued-1'))

      expect(transfers()).toEqual([
        [
          '/v1/threads/queue/remove',
          { threadId: CHAT_ID, queueId: 'queued-1' },
        ],
      ])
      await act(async () => {
        endQueued()
        await queuedTurn
        finishReply()
        await replied
      })

      expect(result.current.running).toBe(false)
      await movesToCloud(result)
    })

    it('moves the chat once its reply could not be rejoined', async () => {
      const dropped = async function* (): AsyncGenerator<{
        id: number
        event: { type: string; threadId: string; runId: string }
      }> {
        throw new TypeError('network error')
      }
      client.events
        .mockImplementationOnce(async function* () {
          yield {
            id: 0,
            event: { type: 'RUN_STARTED', threadId: CHAT_ID, runId: 'run-1' },
          }
          throw new TypeError('network error')
        })
        .mockImplementation(dropped)
      const { result } = await openDeviceChat()
      fakeTimeouts()

      let sent: Promise<unknown> | undefined
      act(() => {
        sent = result.current.send({ content: 'More?' })
      })
      await vi.waitFor(() => expect(client.events).toHaveBeenCalled())
      await passRejoinWaits()
      await act(() => sent)
      vi.useRealTimers()

      expect(client.events).toHaveBeenCalledTimes(1 + REJOIN_DELAYS_MS.length)
      expect(
        result.current.chats.find((chat) => chat.id === CHAT_ID)?.activeRun,
      ).toBeFalsy()
      await movesToCloud(result)
    })
  })

  it('changes nothing in the open chat until its move ends', async () => {
    signIn({ cloud: true })
    await localThreadStore('device').update(CHAT_ID, () => deviceCopy)
    let finishImport!: () => void
    const importing = new Promise<void>((resolve) => {
      finishImport = resolve
    })
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
      if (path === '/v1/threads/import') {
        await importing
        return imported
      }
      if (path === '/v1/threads/get')
        return { ...imported, hasOlder: false, messages: [] }
      throw new Error(`Unexpected ${path}`)
    })
    const { result } = renderHook(() =>
      useThread(CHAT_ID, null, { local: true }),
    )
    await waitFor(() => expect(result.current.chat.messages).toHaveLength(2))
    let moving: Promise<unknown> | undefined
    act(() => {
      moving = result.current.moveToCloud(CHAT_ID)
    })
    await waitFor(() =>
      expect(transfers().map(([path]) => path)).toEqual(['/v1/threads/import']),
    )

    // Each would change the device copy after the import read it, and be
    // lost when the device copy is deleted.
    expect(result.current.send({ content: 'More?' })).toBeUndefined()
    await act(() => result.current.update(CHAT_ID, { title: 'Renamed' }))
    await act(() => result.current.deleteMessage(1))
    expect(await stored(CHAT_ID)).toEqual(deviceCopy)
    await act(async () => {
      finishImport()
      await moving
    })

    expect(client.events).not.toHaveBeenCalled()
    expect(transfers()).toEqual([
      [
        '/v1/threads/import',
        expect.objectContaining({
          thread: expect.objectContaining({
            title: 'Garden plans',
            messages: deviceCopy.messages,
          }),
        }),
      ],
      ['/v1/threads/get', { key: KEY, id: CHAT_ID }],
    ])
    expect(await stored(CHAT_ID)).toBeNull()
    expect(result.current.chat).toMatchObject({
      id: CHAT_ID,
      isLocalOnly: false,
    })
  })

  describe('deleted during the move', () => {
    let finishImport: () => void
    // What the harness did, in order: the import it stored and the
    // deletions it received.
    let served: string[]
    async function startMove() {
      signIn({ cloud: true })
      await localThreadStore('device').update(CHAT_ID, () => deviceCopy)
      const importing = new Promise<void>((resolve) => {
        finishImport = resolve
      })
      served = []
      client.post.mockImplementation(async (path: string) => {
        if (path === '/v1/threads/list')
          return { threads: [], nextCursor: null }
        if (path === '/v1/threads/import') {
          await importing
          served.push(path)
          return imported
        }
        if (
          path === '/v1/threads/delete' ||
          path === '/v1/threads/delete-all'
        ) {
          served.push(path)
          return {}
        }
        throw new Error(`Unexpected ${path}`)
      })
      const hook = await renderThreads([])
      await waitFor(() =>
        expect(hook.result.current.chats.map((chat) => chat.id)).toEqual([
          CHAT_ID,
        ]),
      )
      let moving: Promise<unknown> | undefined
      act(() => {
        moving = hook.result.current.moveToCloud(CHAT_ID).catch(() => {})
      })
      await waitFor(() =>
        expect(transfers().map(([path]) => path)).toEqual([
          '/v1/threads/import',
        ]),
      )
      return { result: hook.result, moved: () => moving }
    }

    // A deletion the harness received before the import would leave the
    // imported chat in the cloud.
    it('deletes the chat where the move left it', async () => {
      const { result, moved } = await startMove()
      let removing: Promise<void> | undefined
      act(() => {
        removing = result.current.remove(CHAT_ID)
      })
      await act(async () => {
        finishImport()
        await moved()
        await removing
      })

      expect(served).toEqual(['/v1/threads/import', '/v1/threads/delete'])
      expect(transfers()[1]).toEqual([
        '/v1/threads/delete',
        { key: KEY, id: CHAT_ID },
      ])
      expect(await stored(CHAT_ID)).toBeNull()
      expect(result.current.chats).toEqual([])
    })

    it('deletes every chat once the move has ended', async () => {
      const { result, moved } = await startMove()
      let removing: Promise<unknown> | undefined
      act(() => {
        removing = result.current.removeAll()
      })
      await act(async () => {
        finishImport()
        await moved()
        await removing
      })

      // The stored chats are deleted, then the harness hears this device's
      // chats were.
      expect(served).toEqual([
        '/v1/threads/import',
        '/v1/threads/delete-all',
        '/v1/threads/delete-all',
      ])
      expect(transfers().at(-1)).toEqual([
        '/v1/threads/delete-all',
        { local: true },
      ])
      expect(await stored(CHAT_ID)).toBeNull()
      expect(result.current.chats).toEqual([])
      expect(result.current.loadingChats).toBe(false)
    })
  })

  it('puts the device copy back under the same id after a move is undone', async () => {
    signIn({ cloud: true })
    const imageId = deviceCopy.messages[0].attachments![0].id
    const originals = new Map([
      [imageId, { base64: 'b3JpZ2luYWw=', mimeType: 'image/png' }],
    ])
    await localThreadStore('device').update(
      CHAT_ID,
      () => deviceCopy,
      originals,
    )
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
      if (path === '/v1/threads/import') return imported
      if (path === '/v1/threads/delete') return {}
      throw new Error(`Unexpected ${path}`)
    })
    const { result } = await renderThreads([])
    let original: DeviceChatCopy | undefined
    await act(async () => {
      original = await result.current.moveToCloud(CHAT_ID)
    })
    expect(await stored(CHAT_ID)).toBeNull()
    expect(deletedChatsTracker.isDeleted(CHAT_ID)).toBe(true)

    await act(() => result.current.moveToDevice(CHAT_ID, original))

    expect(transfers().map(([path, input]) => [path, input.id])).toEqual([
      ['/v1/threads/import', undefined],
      ['/v1/threads/delete', CHAT_ID],
    ])
    expect(await stored(CHAT_ID)).toEqual(deviceCopy)
    expect(
      await localThreadStore('device').originals(CHAT_ID, [imageId]),
    ).toEqual(originals)
    expect(result.current.chats.filter((chat) => !chat.isLocalOnly)).toEqual([])
    expect(result.current.chats.map((chat) => chat.id)).toEqual([CHAT_ID])
  })
})

describe('deleting every chat but the favorites', () => {
  const CLOUD_FAVORITE_ID = '8233746417000_3e6a9c74-1c4d-4b9f-8f3c-7d8e9fa0b122'
  const CLOUD_OTHER_ID = '8233746416000_4f7bad85-2d5e-4cae-9a4d-8e9fa0b1c233'

  it('keeps the favorites stored in the cloud and on this device', async () => {
    signIn({ cloud: true })
    const deviceFavorite = storedThread(OTHER_ID, {
      title: 'Seeds',
      titleState: 'manual',
      createdAt: '2026-04-02T09:00:00Z',
      pinned: true,
    })
    await localThreadStore('device').update(CHAT_ID, () => deviceCopy)
    await localThreadStore('device').update(OTHER_ID, () => deviceFavorite)
    const cloudFavorite = {
      ...summary(CLOUD_FAVORITE_ID, 'Recipes'),
      pinned: true,
    }
    let cloud = [cloudFavorite, summary(CLOUD_OTHER_ID, 'Errands')]
    client.post.mockImplementation(
      async (path: string, input: { keepPinned?: boolean }) => {
        if (path === '/v1/threads/list')
          return { threads: cloud, nextCursor: null, pinned: [cloudFavorite] }
        if (path === '/v1/threads/delete-all') {
          if (input.keepPinned) cloud = [cloudFavorite]
          return { deleted: 1 }
        }
        throw new Error(`Unexpected ${path}`)
      },
    )
    const { result } = await renderThreads(cloud)

    await act(async () => {
      await result.current.removeAll({ keepFavorites: true })
    })

    // The harness keeps the account's favorites, and the replies of the
    // favorites this device kept.
    expect(transfers()).toEqual([
      ['/v1/threads/delete-all', { key: KEY, keepPinned: true }],
      ['/v1/threads/delete-all', { local: true, keep: [OTHER_ID] }],
    ])
    expect(await stored(CHAT_ID)).toBeNull()
    expect(await stored(OTHER_ID)).toEqual(deviceFavorite)
    await waitFor(() =>
      expect(result.current.chats.map((chat) => chat.id)).toEqual([
        OTHER_ID,
        CLOUD_FAVORITE_ID,
      ]),
    )
    expect(result.current.favoriteIds).toEqual([CLOUD_FAVORITE_ID, OTHER_ID])
  })
})
