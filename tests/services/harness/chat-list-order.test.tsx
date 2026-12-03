import { CLOUD_CHAT_LIST_CACHE_PREFIX } from '@/constants/storage-keys'
import { setChatOrder } from '@/services/harness/chat-order'
import { publish } from '@/services/harness/runtime'
import type { Session, ThreadSummary } from '@/services/harness/types'
import { useThread } from '@/services/harness/use-thread'
import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { client, KEY, signIn, testSession } from '../../harness-fixture'
import { resetChatStoresAroundEachTest } from './thread-fixture'

vi.mock('@/components/chat/genui/registry', () => ({ GENUI_WIDGETS: [] }))
vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}))
resetChatStoresAroundEachTest()

// A harness that lists the stored chats in the order a listing names.
const sortingSession: Session = {
  ...testSession,
  features: { ...testSession.features, threadSort: true },
}

// The chats a page holds, as the harness lists them.
const PAGE_SIZE = 100
const MINUTE_MS = 60_000
const START = Date.parse('2026-10-01T00:00:00Z')
const at = (minutes: number) =>
  new Date(START + minutes * MINUTE_MS).toISOString()

function summary(
  id: string,
  createdAt: string,
  activityAt: string,
): ThreadSummary {
  return {
    id,
    title: id,
    titleState: 'manual',
    model: 'gpt-oss-120b',
    createdAt,
    updatedAt: activityAt,
    activityAt,
    projectId: null,
    pinned: false,
    webSearchEnabled: true,
    contextUsage: null,
    messageCount: 2,
    activeRun: null,
  }
}

// The account's chats, each created after the one before and last active
// before it: the chat created first is the one last active. There is one
// more than a page holds, so the first page of each order leaves out a chat
// the other's lists.
const chats = Array.from({ length: PAGE_SIZE + 1 }, (_, index) =>
  summary(`chat-${index}`, at(PAGE_SIZE + index), at(3 * PAGE_SIZE - index)),
)
const byActivity = chats.slice(0, PAGE_SIZE)
const byCreation = [...chats].reverse().slice(0, PAGE_SIZE)
// The page after the first in the created order: the chat created first.
const createdFirst = chats.slice(0, 1)

// The listings the harness received, as sent.
const listings = () =>
  client.post.mock.calls
    .filter(([path]) => path === '/v1/threads/list')
    .map(([, input]) => JSON.parse(JSON.stringify(input)))
const ids = (chats: { id: string }[]) => chats.map((chat) => chat.id)

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

it('lists the stored chats again from their first page in the created order, and loads more in it', async () => {
  signIn({ cloud: true, session: sortingSession })
  const created = deferred<unknown>()
  const relisted = deferred<unknown>()
  let activityListings = 0
  client.post.mockImplementation(async (path, input) => {
    if (path !== '/v1/threads/list') throw new Error(`Unexpected ${path}`)
    const { sort, cursor } = input as { sort?: string; cursor?: string }
    if (sort !== 'created')
      return ++activityListings === 1
        ? { threads: byActivity, pinned: [], nextCursor: 'activity-2' }
        : relisted.promise
    if (cursor === 'created-2')
      return { threads: createdFirst, pinned: null, nextCursor: '' }
    return created.promise
  })
  const { result } = renderHook(() => useThread())
  await waitFor(() => expect(result.current.loadingChats).toBe(false))
  expect(ids(result.current.chats)).toEqual(ids(byActivity))
  expect(result.current.hasMoreChats).toBe(true)
  expect(listings()).toEqual([{ key: KEY, limit: PAGE_SIZE }])

  act(() => setChatOrder('created'))
  expect(listings()).toEqual([
    { key: KEY, limit: PAGE_SIZE },
    { key: KEY, limit: PAGE_SIZE, sort: 'created' },
  ])
  // Until the first page in that order arrives, the list shows nothing of
  // the other order and offers no page past it.
  expect(result.current.chats).toEqual([])
  expect(result.current.hasMoreChats).toBe(false)
  expect(result.current.loadingChats).toBe(true)

  await act(async () =>
    created.resolve({
      threads: byCreation,
      pinned: [],
      nextCursor: 'created-2',
    }),
  )
  expect(ids(result.current.chats)).toEqual(ids(byCreation))
  expect(result.current.hasMoreChats).toBe(true)

  await act(() => result.current.loadMoreChats())
  expect(listings().slice(2)).toEqual([
    { key: KEY, limit: PAGE_SIZE, cursor: 'created-2', sort: 'created' },
  ])
  expect(ids(result.current.chats)).toEqual([
    ...ids(byCreation),
    ...ids(createdFirst),
  ])
  expect(result.current.hasMoreChats).toBe(false)

  // Back in the activity order, the list cached in it shows until its first
  // page arrives again.
  act(() => setChatOrder('activity'))
  expect(listings().slice(3)).toEqual([{ key: KEY, limit: PAGE_SIZE }])
  expect(ids(result.current.chats)).toEqual(ids(byActivity))
  expect(result.current.hasMoreChats).toBe(false)
  await act(async () =>
    relisted.resolve({
      threads: byActivity,
      pinned: [],
      nextCursor: 'activity-2',
    }),
  )
  expect(ids(result.current.chats)).toEqual(ids(byActivity))
  expect(result.current.hasMoreChats).toBe(true)
})

it('keeps the created order through a reload, showing the list cached in it while the session loads', async () => {
  signIn({ cloud: true, session: sortingSession })
  client.post.mockImplementation(async (path, input) => {
    if (path !== '/v1/threads/list') throw new Error(`Unexpected ${path}`)
    return (input as { sort?: string }).sort === 'created'
      ? { threads: byCreation, pinned: [], nextCursor: '' }
      : { threads: byActivity, pinned: [], nextCursor: '' }
  })
  const first = renderHook(() => useThread())
  await waitFor(() =>
    expect(ids(first.result.current.chats)).toEqual(ids(byActivity)),
  )
  act(() => setChatOrder('created'))
  await waitFor(() =>
    expect(ids(first.result.current.chats)).toEqual(ids(byCreation)),
  )
  first.unmount()

  signIn({ cloud: true, session: sortingSession })
  publish({ session: undefined, keyReady: false, profileReady: false })
  const reloaded = deferred<unknown>()
  client.post.mockReturnValue(reloaded.promise)
  const { result } = renderHook(() => useThread())
  // The list cached in the created order, not the one cached by activity,
  // whose first page holds the chat created first.
  expect(ids(result.current.chats)).toEqual(ids(byCreation))
  expect(listings()).toEqual([])

  act(() =>
    publish({ session: sortingSession, keyReady: true, profileReady: true }),
  )
  expect(listings()).toEqual([{ key: KEY, limit: PAGE_SIZE, sort: 'created' }])
  await act(async () =>
    reloaded.resolve({ threads: byCreation, pinned: [], nextCursor: '' }),
  )
  expect(ids(result.current.chats)).toEqual(ids(byCreation))
})

it('restores a list an earlier version cached as the activity order’s, never as the created order’s', async () => {
  signIn({ cloud: true, session: sortingSession })
  // Cached under the key every list had before chats could be listed in
  // another order.
  localStorage.setItem(
    `${CLOUD_CHAT_LIST_CACHE_PREFIX}:alice:null`,
    JSON.stringify({ threads: byActivity, pinned: [] }),
  )
  const listed = deferred<unknown>()
  client.post.mockReturnValue(listed.promise)
  const { result } = renderHook(() => useThread())
  expect(ids(result.current.chats)).toEqual(ids(byActivity))

  act(() => setChatOrder('created'))
  expect(result.current.chats).toEqual([])
  expect(listings()).toEqual([
    { key: KEY, limit: PAGE_SIZE },
    { key: KEY, limit: PAGE_SIZE, sort: 'created' },
  ])
})

it('leaves a chat deleted in one order out of the list cached in the other', async () => {
  signIn({ cloud: true, session: sortingSession })
  const deleted = new Set<string>()
  const relisted = deferred<unknown>()
  let createdListings = 0
  client.post.mockImplementation(async (path, input) => {
    if (path === '/v1/threads/delete') {
      deleted.add((input as { id: string }).id)
      return {}
    }
    if (path !== '/v1/threads/list') throw new Error(`Unexpected ${path}`)
    const kept = (threads: ThreadSummary[]) =>
      threads.filter((thread) => !deleted.has(thread.id))
    if ((input as { sort?: string }).sort !== 'created')
      return { threads: kept(byActivity), pinned: [], nextCursor: '' }
    return ++createdListings === 1
      ? { threads: kept(byCreation), pinned: [], nextCursor: '' }
      : relisted.promise
  })
  const { result } = renderHook(() => useThread())
  await waitFor(() =>
    expect(ids(result.current.chats)).toEqual(ids(byActivity)),
  )
  act(() => setChatOrder('created'))
  await waitFor(() =>
    expect(ids(result.current.chats)).toEqual(ids(byCreation)),
  )
  act(() => setChatOrder('activity'))
  await waitFor(() => expect(result.current.loadingChats).toBe(false))
  const doomed = byActivity[1].id
  await act(() => result.current.remove(doomed))
  expect(deleted).toEqual(new Set([doomed]))

  act(() => setChatOrder('created'))
  expect(ids(result.current.chats)).toEqual(
    ids(byCreation).filter((id) => id !== doomed),
  )
})

it('lists by latest activity, naming no order, from a harness that lists in no other', async () => {
  signIn({ cloud: true })
  setChatOrder('created')
  client.post.mockImplementation(async (path) => {
    if (path !== '/v1/threads/list') throw new Error(`Unexpected ${path}`)
    return { threads: byActivity, pinned: [], nextCursor: '' }
  })
  const { result } = renderHook(() => useThread())
  await waitFor(() => expect(result.current.loadingChats).toBe(false))

  expect(ids(result.current.chats)).toEqual(ids(byActivity))
  expect(listings()).toEqual([{ key: KEY, limit: PAGE_SIZE }])
})
