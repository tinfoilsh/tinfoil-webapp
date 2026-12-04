import {
  clearReplyTags,
  forgetReplyTag,
  rememberReplyTag,
  REPLY_TAG_RETENTION_MS,
} from '@/services/notifications/reply-tags'
import { IDBKeyRange as FakeIDBKeyRange, IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { storedReplyTags } from './reply-tags-fixture'

const RECORDED_AT = Date.UTC(2026, 9, 1)

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IDBKeyRange', FakeIDBKeyRange)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(RECORDED_AT)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('the chats reply notifications open', () => {
  it('keeps a tag until its retention ends, then drops it as the next is recorded', async () => {
    await rememberReplyTag('tag-first', '/chat/first')

    vi.setSystemTime(RECORDED_AT + REPLY_TAG_RETENTION_MS - 1)
    await rememberReplyTag('tag-second', '/chat/second')
    expect(await storedReplyTags()).toEqual([
      {
        tag: 'tag-first',
        path: '/chat/first',
        expiresAt: RECORDED_AT + REPLY_TAG_RETENTION_MS,
      },
      {
        tag: 'tag-second',
        path: '/chat/second',
        expiresAt: RECORDED_AT + 2 * REPLY_TAG_RETENTION_MS - 1,
      },
    ])

    vi.setSystemTime(RECORDED_AT + REPLY_TAG_RETENTION_MS)
    await rememberReplyTag('tag-third', '/chat/third')
    expect(await storedReplyTags()).toEqual([
      {
        tag: 'tag-second',
        path: '/chat/second',
        expiresAt: RECORDED_AT + 2 * REPLY_TAG_RETENTION_MS - 1,
      },
      {
        tag: 'tag-third',
        path: '/chat/third',
        expiresAt: RECORDED_AT + 2 * REPLY_TAG_RETENTION_MS,
      },
    ])
  })

  it('forgets one tag and leaves the others', async () => {
    await rememberReplyTag('tag-first', '/chat/first')
    await rememberReplyTag('tag-second', '/chat/local/second')

    await forgetReplyTag('tag-first')

    expect(await storedReplyTags()).toEqual([
      {
        tag: 'tag-second',
        path: '/chat/local/second',
        expiresAt: RECORDED_AT + REPLY_TAG_RETENTION_MS,
      },
    ])
  })

  it('clears every tag', async () => {
    await rememberReplyTag('tag-first', '/chat/first')
    await rememberReplyTag('tag-second', '/chat/second')
    expect(await storedReplyTags()).toHaveLength(2)

    await clearReplyTags()

    expect(await storedReplyTags()).toEqual([])
  })
})
