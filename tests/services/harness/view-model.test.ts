import { CHAT_END } from '@/services/harness/protocol'
import type { Message } from '@/services/harness/types'
import {
  compactable,
  compactionViews,
  messageView,
  shownMessages,
  type ShownMessage,
} from '@/services/harness/view-model'
import { describe, expect, it } from 'vitest'

// A reply with the steps a later harness may store.
const reply = (timeline: ShownMessage['timeline']): ShownMessage => ({
  id: 'a1',
  role: 'assistant',
  createdAt: '2026-10-28T09:00:00Z',
  timeline,
})

describe('a message holding values a later harness may send', () => {
  it('leaves out a block of a type this client does not know', () => {
    const view = messageView(
      reply([
        {
          id: 'card',
          type: 'citation_card',
          name: 'web_search',
          display: { query: 'later', status: 'completed', sources: [] },
        },
        { id: 'c', type: 'content', content: 'Answer.' },
      ]),
    )

    expect(view.timeline).toEqual([
      { id: 'c', type: 'content', content: 'Answer.' },
    ])
  })

  it.each([
    ['while its reply streams', true],
    ['once its reply stopped', false],
  ])(
    'shows a tool status this client does not know as completed %s',
    (_, streaming) => {
      const view = messageView(
        reply([
          {
            id: 's',
            type: 'tool_call',
            toolCallId: 's',
            name: 'web_search',
            arguments: '{"query":"trip"}',
            display: { query: 'trip', status: 'paused', sources: [] },
          },
          {
            id: 'f',
            type: 'tool_call',
            toolCallId: 'f',
            name: 'web_fetch',
            arguments: '{"url":"https://tinfoil.sh/"}',
            display: {
              url: 'https://tinfoil.sh/',
              status: 'paused',
              sources: [],
            },
          },
        ]),
        streaming,
      )

      expect(view.timeline).toEqual([
        {
          type: 'web_search',
          id: 's',
          state: { query: 'trip', status: 'completed', sources: [] },
        },
        {
          type: 'url_fetches',
          id: 'f',
          fetches: [
            {
              id: 'f',
              url: 'https://tinfoil.sh/',
              status: 'completed',
              sources: [],
            },
          ],
        },
      ])
    },
  )

  it('shows an attachment of a kind this client does not know as a file', () => {
    const view = messageView({
      id: 'u1',
      role: 'user',
      createdAt: '2026-10-28T09:00:00Z',
      content: 'Watch this.',
      attachments: [
        {
          id: 'v1',
          kind: 'video',
          fileName: 'clip.mp4',
          mimeType: 'video/mp4',
          size: 2048,
        },
      ],
    })

    expect(view.attachments).toEqual([
      {
        id: 'v1',
        type: 'document',
        fileName: 'clip.mp4',
        mimeType: 'video/mp4',
        fileSize: 2048,
      },
    ])
  })

  it('maps prompt-injection check outcomes on searches and page reads', () => {
    const view = messageView(
      reply([
        {
          id: 's',
          type: 'tool_call',
          toolCallId: 's',
          name: 'web_search',
          arguments: '{"query":"cats"}',
          display: {
            query: 'cats',
            status: 'completed',
            promptInjection: { status: 'passed', passed: 1 },
            sources: [
              {
                url: 'https://cats.test',
                title: 'Cats',
                injectionCheck: 'passed',
              },
            ],
          },
        },
        {
          id: 'f',
          type: 'tool_call',
          toolCallId: 'f',
          name: 'web_fetch',
          arguments:
            '{"urls":["https://a.test","https://u.test","https://b.test"]}',
          display: {
            status: 'completed',
            promptInjection: {
              status: 'partial',
              passed: 1,
              blocked: 1,
              unchecked: 1,
            },
            sources: [
              { url: 'https://a.test', title: 'A', injectionCheck: 'passed' },
              {
                url: 'https://u.test',
                title: 'U',
                injectionCheck: 'unchecked',
              },
            ],
            failed: [{ url: 'https://b.test', injectionCheck: 'blocked' }],
          },
        },
        {
          id: 'f2',
          type: 'tool_call',
          toolCallId: 'f2',
          name: 'web_fetch',
          arguments: '{"urls":["https://c.test"]}',
          display: {
            status: 'failed',
            promptInjection: { status: 'unavailable' },
            sources: [],
          },
        },
      ]),
    )

    expect(view.timeline).toEqual([
      {
        type: 'web_search',
        id: 's',
        state: {
          query: 'cats',
          status: 'completed',
          promptInjection: { status: 'passed', passed: 1 },
          sources: [
            {
              url: 'https://cats.test',
              title: 'Cats',
              injectionCheck: 'passed',
            },
          ],
        },
      },
      {
        type: 'url_fetches',
        id: 'f',
        fetches: [
          {
            id: 'f',
            url: 'https://a.test',
            status: 'completed',
            injectionCheck: 'passed',
            sources: [
              { url: 'https://a.test', title: 'A', injectionCheck: 'passed' },
            ],
          },
          {
            id: 'f-1',
            url: 'https://u.test',
            status: 'completed',
            injectionCheck: 'unchecked',
            sources: [
              {
                url: 'https://u.test',
                title: 'U',
                injectionCheck: 'unchecked',
              },
            ],
          },
          {
            id: 'f-2',
            url: 'https://b.test',
            status: 'blocked',
            injectionCheck: 'blocked',
            sources: [],
          },
          {
            id: 'f2',
            url: 'https://c.test',
            status: 'failed',
            injectionCheck: 'unavailable',
            sources: [],
          },
        ],
      },
    ])
  })
})

describe('the compaction markers of a chat', () => {
  const question = (id: string): Message => ({
    id,
    role: 'user',
    createdAt: '2026-10-28T09:00:00Z',
    content: id,
  })
  const answer = (id: string): Message => ({
    id,
    role: 'assistant',
    createdAt: '2026-10-28T09:00:01Z',
    timeline: [{ id: `${id}-text`, type: 'content', content: id }],
  })
  const messages: Message[] = [
    question('u1'),
    answer('a1'),
    {
      id: 'c1',
      role: 'compaction',
      createdAt: '2026-10-28T09:01:00Z',
      content: '## Goals and context\nA first question.',
      compaction: {
        messages: 2,
        startedAt: 1,
        endedAt: 2,
        model: 'long-summary',
        version: 1,
      },
    },
    question('u2'),
    answer('a2'),
    // A summary a run is still writing, which shows before the next message
    // shown, past one of a role this client does not know.
    { id: 'c2', role: 'compaction', createdAt: '2026-10-28T09:02:00Z' },
    { id: 'n1', role: 'narrator', createdAt: '2026-10-28T09:02:00Z' },
    question('u3'),
  ]
  const summarized = {
    id: 'c1',
    isRunning: false,
    summary: '## Goals and context\nA first question.',
    messageCount: 2,
  }

  it('shows each before the message after it, and leaves them out of the messages the actions name', () => {
    expect(compactionViews(messages, true)).toEqual({
      u2: summarized,
      u3: {
        id: 'c2',
        isRunning: true,
        summary: '',
        messageCount: 0,
        startedAt: Date.parse('2026-10-28T09:02:00Z'),
      },
    })
    expect(shownMessages(messages).map(({ id }) => id)).toEqual([
      'u1',
      'a1',
      'u2',
      'a2',
      'u3',
    ])
  })

  it('shows no summary being written once the run writing it is over', () => {
    expect(compactionViews(messages, false)).toEqual({ u2: summarized })
  })

  // A compaction of the latest exchange too leaves its marker after the last
  // reply, until a question follows it.
  const endsChat: Message[] = [
    question('u1'),
    answer('a1'),
    { ...messages[2], id: 'c3' },
  ]

  it('shows one that ends the chat after its last message', () => {
    expect(compactionViews(endsChat, false)).toEqual({
      [CHAT_END]: { ...summarized, id: 'c3' },
    })
  })

  it('offers to compact a chat only while a reply follows its latest marker', () => {
    expect(compactable(endsChat.slice(0, 2), true)).toBe(true)
    expect(compactable(endsChat, true)).toBe(false)
    expect(compactable([...endsChat, question('u2')], true)).toBe(false)
    expect(compactable([...endsChat, question('u2'), answer('a2')], true)).toBe(
      true,
    )
  })

  it('offers a harness that keeps the latest exchange only what comes before it', () => {
    const exchange = endsChat.slice(0, 2)
    const kept = [question('u2'), answer('a2')]
    expect(compactable(exchange, false)).toBe(false)
    expect(compactable([...exchange, ...kept], false)).toBe(true)
    expect(compactable([...endsChat, ...kept], false)).toBe(false)
    expect(compactable([...endsChat, ...kept, question('u3')], false)).toBe(
      true,
    )
  })
})
