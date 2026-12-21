import { ChatInterface } from '@/components/chat/chat-interface'
import type { ChatSidebar } from '@/components/chat/chat-sidebar'
import { authTokenManager } from '@/services/auth'
import { localThreadStore } from '@/services/harness/local-threads'
import { HarnessError } from '@/services/harness/sse'
import type { StoredThread, ThreadSummary } from '@/services/harness/types'
import { resetSafeguards } from '@/services/safeguards'
import { act, render, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { client, KEY, signIn } from '../../harness-fixture'
import {
  resetChatStoresAroundEachTest,
  storedThread,
} from '../../services/harness/thread-fixture'
import { refuseFetch } from './chat-interface-fixture'
import { chatPage } from './chat-page-mocks'

type SidebarProps = ComponentProps<typeof ChatSidebar>
const page = vi.hoisted(() => ({
  sidebar: null as SidebarProps | null,
  toast: vi.fn(),
}))

vi.mock('@clerk/react', async () => (await import('./chat-page-mocks')).clerk)
vi.mock('next/router', async () => (await import('./chat-page-mocks')).router)
vi.mock('next/head', async () => (await import('./chat-page-mocks')).head)
vi.mock('next/dynamic', async () => (await import('./chat-page-mocks')).dynamic)
vi.mock(
  '@/components/ui/logo-loading',
  async () => (await import('./chat-page-mocks')).logoLoading,
)
vi.mock(
  '@/hooks/use-projects',
  async () => (await import('./chat-page-mocks')).projects,
)
vi.mock(
  '@/hooks/use-subscription-status',
  async () => (await import('./chat-page-mocks')).subscription,
)
vi.mock(
  '@/hooks/use-passkey-backup',
  async () => (await import('./chat-page-mocks')).passkeyBackup,
)
vi.mock(
  '@/components/project',
  async () => (await import('./chat-page-mocks')).project,
)
vi.mock('@/components/chat/chat-sidebar', () => ({
  ChatSidebar: (props: SidebarProps) => {
    page.sidebar = props
    return null
  },
}))
vi.mock(
  '@/utils/error-handling',
  async () => (await import('./chat-page-mocks')).errorHandling,
)
vi.mock('@/hooks/use-toast', () => ({
  toast: page.toast,
  useToast: () => ({ toast: page.toast }),
}))

const CHAT_ID = '8233746419000_1c4e7a52-9a2b-4f7e-8d1a-5b6c7d8e9f00'
const deviceChat = storedThread(CHAT_ID, {
  title: 'Garden plans',
  titleState: 'manual',
  createdAt: '2026-04-01T09:00:00Z',
  updatedAt: '2026-04-01T09:05:00Z',
  messages: [
    {
      id: 'u1',
      role: 'user',
      createdAt: '2026-04-01T09:00:00Z',
      content: 'Look at this',
      attachments: [
        {
          id: 'photo',
          kind: 'image',
          fileName: 'bed.png',
          mimeType: 'image/png',
          size: 5,
          base64: 'aW1hZ2U=',
        },
      ],
    },
  ],
})
const imported: ThreadSummary = {
  id: CHAT_ID,
  title: 'Garden plans',
  titleState: 'manual',
  createdAt: '2026-04-01T09:00:00Z',
  updatedAt: '2026-04-02T09:00:00Z',
  activityAt: '2026-04-01T09:00:00Z',
  model: 'test-model',
  projectId: null,
  pinned: false,
  webSearchEnabled: true,
  messageCount: 1,
  activeRun: null,
  contextUsage: null,
}

let cloud: ThreadSummary[]

function connect() {
  cloud = []
  signIn({ cloud: true })
}

const sidebar = () => {
  if (!page.sidebar) throw new Error('The sidebar was not rendered')
  return page.sidebar
}
const calls = () =>
  client.post.mock.calls
    .map(([path, input]) => [path, input])
    .filter(([path]) => path !== '/v1/threads/list')
const stored = () => localThreadStore('device').get(CHAT_ID)

async function renderPage() {
  render(<ChatInterface />)
  await waitFor(() =>
    expect(sidebar().chats.map((chat) => chat.id)).toEqual([CHAT_ID]),
  )
}

resetChatStoresAroundEachTest()

beforeEach(async () => {
  page.sidebar = null
  page.toast.mockReset()
  chatPage.premium = false
  authTokenManager.initialize(async () => 'clerk-jwt')
  refuseFetch()
  await localThreadStore('device').update(CHAT_ID, () => deviceChat)
})

afterEach(() => {
  resetSafeguards()
  authTokenManager.reset()
})

describe('moving chats from the chat page', () => {
  it('pins a device chat where it is kept, and keeps it a favorite in the cloud', async () => {
    connect()
    client.post.mockImplementation(async (path: string, input) => {
      if (path === '/v1/threads/list')
        return {
          threads: cloud,
          pinned: cloud.filter((chat) => chat.pinned),
          nextCursor: null,
        }
      if (path === '/v1/threads/import') {
        // The harness pins a chat it imports as the device kept it.
        const { thread } = input as { thread: StoredThread }
        cloud = [{ ...imported, pinned: thread.pinned }]
        return cloud[0]
      }
      throw new Error(`Unexpected ${path}`)
    })
    await renderPage()

    await act(async () => {
      await sidebar().onToggleFavorite?.({ id: CHAT_ID, title: '' })
    })

    expect(calls()).toEqual([])
    expect(await stored()).toEqual({ ...deviceChat, pinned: true })
    await waitFor(() => expect(sidebar().pinnedChatIds).toEqual([CHAT_ID]))

    await act(async () => {
      await sidebar().onConvertChatToCloud?.(CHAT_ID)
    })

    expect(calls()).toEqual([
      [
        '/v1/threads/import',
        expect.objectContaining({
          key: KEY,
          threadId: CHAT_ID,
          thread: expect.objectContaining({ pinned: true }),
        }),
      ],
    ])
    expect(await stored()).toBeNull()
    await waitFor(() =>
      expect(
        sidebar().chats.map((chat) => [chat.id, !!chat.isLocalOnly]),
      ).toEqual([[CHAT_ID, false]]),
    )
    expect(sidebar().pinnedChatIds).toEqual([CHAT_ID])
  })

  it('unpins a device chat without the harness', async () => {
    await localThreadStore('device').update(CHAT_ID, () => ({
      ...deviceChat,
      pinned: true,
    }))
    signIn()
    client.post.mockImplementation(async (path: string) => {
      throw new Error(`Unexpected ${path}`)
    })
    await renderPage()
    await waitFor(() => expect(sidebar().pinnedChatIds).toEqual([CHAT_ID]))

    await act(async () => {
      await sidebar().onToggleFavorite?.({ id: CHAT_ID, title: '' })
    })

    await waitFor(async () => expect(await stored()).toEqual(deviceChat))
    await waitFor(() => expect(sidebar().pinnedChatIds).toEqual([]))
    expect(calls()).toEqual([])
  })

  it('keeps a device chat on the device when its move to the cloud fails', async () => {
    connect()
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/list')
        return { threads: cloud, nextCursor: null }
      if (path === '/v1/threads/import')
        throw new HarnessError(
          { code: 'UPSTREAM_REFUSED', message: 'No', action: 'retry' },
          502,
        )
      throw new Error(`Unexpected ${path}`)
    })
    await renderPage()

    await act(async () => {
      await sidebar().onConvertChatToCloud?.(CHAT_ID)
    })

    expect(calls().map(([path]) => path)).toEqual(['/v1/threads/import'])
    expect(await stored()).toEqual(deviceChat)
    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Failed to move chat to cloud',
      description: 'Please try again.',
      variant: 'destructive',
    })
  })

  it('files a device chat into a project through the cloud', async () => {
    chatPage.premium = true
    connect()
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/list')
        return { threads: cloud, nextCursor: null }
      if (path === '/v1/threads/import') {
        cloud = [imported]
        return imported
      }
      if (path === '/v1/threads/update') {
        cloud = [{ ...imported, projectId: 'project-1' }]
        return cloud[0]
      }
      throw new Error(`Unexpected ${path}`)
    })
    await renderPage()

    await act(async () => {
      await sidebar().onMoveChatToProject?.(CHAT_ID, 'project-1')
    })

    expect(calls()).toEqual([
      [
        '/v1/threads/import',
        expect.objectContaining({ key: KEY, threadId: CHAT_ID }),
      ],
      ['/v1/threads/update', { key: KEY, id: CHAT_ID, projectId: 'project-1' }],
    ])
    expect(await stored()).toBeNull()
    expect(page.toast).toHaveBeenLastCalledWith({
      title: 'Chat moved to project',
      description: 'The chat has been moved successfully.',
    })
  })

  it('returns a device chat to the device as it was when its project move fails', async () => {
    chatPage.premium = true
    connect()
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/list')
        return { threads: cloud, nextCursor: null }
      if (path === '/v1/threads/import') {
        cloud = [imported]
        return imported
      }
      if (path === '/v1/threads/update')
        throw new HarnessError(
          { code: 'THREAD_NOT_FOUND', message: 'Gone', action: 'stop' },
          404,
        )
      if (path === '/v1/threads/delete') {
        cloud = []
        return {}
      }
      throw new Error(`Unexpected ${path}`)
    })
    await renderPage()

    await act(async () => {
      await sidebar().onMoveChatToProject?.(CHAT_ID, 'project-1')
    })

    expect(calls()).toEqual([
      [
        '/v1/threads/import',
        expect.objectContaining({ key: KEY, threadId: CHAT_ID }),
      ],
      ['/v1/threads/update', { key: KEY, id: CHAT_ID, projectId: 'project-1' }],
      ['/v1/threads/delete', { key: KEY, id: CHAT_ID }],
    ])
    expect(await stored()).toEqual(deviceChat)
    expect(page.toast).toHaveBeenLastCalledWith({
      title: 'Failed to move chat',
      description: 'Please try again.',
      variant: 'destructive',
    })
    await waitFor(() =>
      expect(
        sidebar().chats.map((chat) => [chat.id, chat.isLocalOnly]),
      ).toEqual([[CHAT_ID, true]]),
    )
  })

  it('names unreadable attachments when a synced chat cannot move to the device', async () => {
    await localThreadStore('device').delete(CHAT_ID)
    connect()
    cloud = [imported]
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/list')
        return { threads: cloud, nextCursor: null }
      if (path === '/v1/threads/transcript')
        throw new HarnessError(
          {
            code: 'ATTACHMENTS_UNAVAILABLE',
            message: '1 attachments',
            action: 'retry',
          },
          409,
        )
      throw new Error(`Unexpected ${path}`)
    })
    await renderPage()

    await act(async () => {
      await sidebar().onConvertChatToLocal?.(CHAT_ID)
    })

    expect(calls()).toEqual([
      ['/v1/threads/transcript', { key: KEY, threadId: CHAT_ID }],
    ])
    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Failed to move chat to local',
      description:
        'Some attachments in this chat could not be downloaded. Check your connection and try again.',
      variant: 'destructive',
    })
  })

  it('shows the completed local move without another cloud listing', async () => {
    await localThreadStore('device').delete(CHAT_ID)
    connect()
    cloud = [imported]
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/threads/list')
        return { threads: cloud, nextCursor: null }
      if (path === '/v1/threads/transcript')
        return {
          revision: 'transfer-revision',
          thread: { ...deviceChat, updatedAt: '2026-04-02T09:00:00Z' },
        }
      if (path === '/v1/threads/delete') {
        cloud = []
        return {}
      }
      throw new Error(`Unexpected ${path}`)
    })
    await renderPage()
    client.post.mockClear()

    await act(async () => {
      await sidebar().onConvertChatToLocal?.(CHAT_ID)
    })

    expect(
      client.post.mock.calls.map(([path, input]) => [path, input]),
    ).toEqual([
      ['/v1/threads/transcript', { key: KEY, threadId: CHAT_ID }],
      [
        '/v1/threads/delete',
        { key: KEY, id: CHAT_ID, revision: 'transfer-revision' },
      ],
    ])
    expect(await stored()).toEqual({
      ...deviceChat,
      updatedAt: '2026-04-02T09:00:00Z',
    })
    expect(
      sidebar().chats.map(({ id, isLocalOnly }) => [id, isLocalOnly]),
    ).toEqual([[CHAT_ID, true]])
    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Chat moved to local',
      description: 'The chat is now only stored on this device.',
    })
  })
})
