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

// A full first page of chats, each created after the one before and last
// active before it: the chat created first is the one last active.
const firstPage = Array.from({ length: PAGE_SIZE }, (_, index) =>
  summary(`chat-${index}`, at(PAGE_SIZE + index), at(3 * PAGE_SIZE - index)),
)
const byActivity = firstPage
const byCreation = [...firstPage].reverse()
// The chats past the first page, older by both dates, newest created first.
const olderPage = [
  summary('older-1', at(2), at(4)),
  summary('older-0', at(1), at(3)),
]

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
  client.post.mockImplementation(async (path, input) => {
    if (path !== '/v1/threads/list') throw new Error(`Unexpected ${path}`)
    const { sort, cursor } = input as { sort?: string; cursor?: string }
    if (sort !== 'created')
      return { threads: byActivity, pinned: [], nextCursor: 'activity-2' }
    if (cursor === 'created-2')
      return { threads: olderPage, pinned: null, nextCursor: '' }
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
    ...ids(olderPage),
  ])
  expect(result.current.hasMoreChats).toBe(false)

  act(() => setChatOrder('activity'))
  await waitFor(() => expect(result.current.loadingChats).toBe(false))
  expect(listings().slice(3)).toEqual([{ key: KEY, limit: PAGE_SIZE }])
  expect(ids(result.current.chats)).toEqual(ids(byActivity))
})

it('keeps the created order through a reload, showing no list cached by activity while the session loads', async () => {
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
  expect(result.current.chats).toEqual([])
  expect(listings()).toEqual([])

  act(() =>
    publish({ session: sortingSession, keyReady: true, profileReady: true }),
  )
  expect(listings()).toEqual([{ key: KEY, limit: PAGE_SIZE, sort: 'created' }])
  expect(result.current.chats).toEqual([])
  await act(async () =>
    reloaded.resolve({ threads: byCreation, pinned: [], nextCursor: '' }),
  )
  expect(ids(result.current.chats)).toEqual(ids(byCreation))
})

it('lists by latest activity, naming no order, from a harness that lists in no other', async () => {
  signIn({ cloud: true })
  setChatOrder('created')
  client.post.mockImplementation(async (path) => {
    if (path !== '/v1/threads/list') throw new Error(`Unexpected ${path}`)
    return { threads: byCreation, pinned: [], nextCursor: '' }
  })
  const { result } = renderHook(() => useThread())
  await waitFor(() => expect(result.current.loadingChats).toBe(false))

  expect(ids(result.current.chats)).toEqual(ids(byActivity))
  expect(listings()).toEqual([{ key: KEY, limit: PAGE_SIZE }])
})
