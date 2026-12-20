import { ChatMessages } from '@/components/chat/chat-messages'
import {
  asSpoken,
  lettersOf,
  partReached,
  useSpokenMessages,
  type SpokenReply,
} from '@/components/chat/hooks/use-spoken-messages'
import { initializeRenderers } from '@/components/chat/renderers/client'
import { resetRendererRegistry } from '@/components/chat/renderers/registry'
import type { Message } from '@/components/chat/types'
import { render, renderHook, screen, within } from '@testing-library/react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { testSession } from '../../harness-fixture'

const at = new Date('2026-12-19T09:00:00Z')
const said = (id: string, content: string): Message => ({
  id,
  role: 'user',
  content,
  timestamp: at,
})
const reply = (id: string, content: string): Message => ({
  id,
  role: 'assistant',
  content,
  timestamp: at,
  timeline: [{ type: 'content', id: `${id}-text`, content }],
})

describe('the part of a text the voice has reached', () => {
  const TEXT = 'The second door, on the left.'

  it('ends with the last word reached, however the space is written', () => {
    expect(partReached(TEXT, 0)).toBe('')
    expect(partReached(TEXT, lettersOf('The second'))).toBe('The second')
    // The voice's words come without the line break the text has.
    expect(partReached('The\n\nsecond door', lettersOf('The second'))).toBe(
      'The\n\nsecond',
    )
    expect(partReached(TEXT, lettersOf(TEXT))).toBe(TEXT)
    expect(partReached(TEXT, 1000)).toBe(TEXT)
  })

  it('shows a word whole where the voice is inside it', () => {
    expect(partReached(TEXT, lettersOf('The sec'))).toBe('The second')
    expect(partReached('door 🚪🚪 left', lettersOf('door 🚪'))).toBe(
      'door 🚪🚪',
    )
  })
})

describe('a reply as far as it was spoken', () => {
  const message: Message = {
    id: 'reply-1',
    role: 'assistant',
    content: 'It rains. Take a coat.',
    timestamp: at,
    timeline: [
      { type: 'content', id: 'first', content: 'It rains.' },
      {
        type: 'tool_call',
        id: 'call',
        toolCallId: 'call-1',
        name: 'weather',
        arguments: '{}',
      } as NonNullable<Message['timeline']>[number],
      { type: 'content', id: 'second', content: 'Take a coat.' },
    ],
  }
  const shown = (reached: number) =>
    asSpoken(message, reached).timeline?.map((block) =>
      block.type === 'content' ? block.content : block.type,
    )

  it('holds the text up to the voice and nothing of what follows it', () => {
    expect(shown(0)).toEqual([])
    expect(shown(lettersOf('It'))).toEqual(['It'])
    expect(asSpoken(message, lettersOf('It')).content).toBe('It')
  })

  it('shows what the reply did between two texts once the first was said', () => {
    expect(shown(lettersOf('It rains.'))).toEqual(['It rains.', 'tool_call'])
    expect(shown(lettersOf('It rains. Take'))).toEqual([
      'It rains.',
      'tool_call',
      'Take',
    ])
  })
})

describe('the messages a spoken conversation prints', () => {
  const QUESTION = said('turn-1', 'Which door?')
  const REPLY = reply('reply-1', 'The second door, on the left.')
  const speaking = (reached: number, cut = false, number = 1): SpokenReply => ({
    reply: number,
    reached,
    cut,
  })
  // A reply begins before its run shows its message.
  const begun = (messages: Message[], spoken: SpokenReply) => {
    const page = printed(messages.slice(0, -1), { ...spoken, reached: 0 })
    page.rerender({ messages, spoken, hearing: false, active: true })
    return page
  }
  const printed = (
    messages: Message[],
    spoken: SpokenReply | null,
    hearing = false,
  ) =>
    renderHook(
      (props: {
        messages: Message[]
        spoken: SpokenReply | null
        hearing: boolean
        active: boolean
      }) => useSpokenMessages(props.messages, props),
      { initialProps: { messages, spoken, hearing, active: true } },
    )
  const texts = (page: ReturnType<typeof printed>) =>
    page.result.current.messages.map(({ content }) => content)

  it('holds a reply that arrived before the voice announced it, including on the next turn', () => {
    const before = reply('reply-0', 'Hello.')
    const page = printed([before, QUESTION], null, true)
    const messages = [before, QUESTION, REPLY]
    page.rerender({ messages, spoken: null, hearing: true, active: true })
    expect(texts(page)).toEqual(['Hello.', 'Which door?', ''])
    expect(page.result.current.printing).toBe(true)
    page.rerender({
      messages,
      spoken: speaking(lettersOf('The second')),
      hearing: false,
      active: true,
    })
    expect(page.result.current.waiting).toBe(false)
    expect(texts(page)).toEqual(['Hello.', 'Which door?', 'The second'])
    expect(page.result.current.messages.at(-1)?.timeline).toEqual([
      { type: 'content', id: 'reply-1-text', content: 'The second' },
    ])
    page.rerender({ messages, spoken: null, hearing: false, active: true })
    expect(page.result.current.messages).toBe(messages)

    const next = [
      ...messages,
      said('turn-2', 'Then?'),
      reply('reply-2', 'Go up the stairs.'),
    ]
    page.rerender({ messages: next, spoken: null, hearing: true, active: true })
    expect(texts(page).slice(-3)).toEqual([REPLY.content, 'Then?', ''])
    page.rerender({
      messages: next,
      spoken: speaking(lettersOf('Go up'), false, 2),
      hearing: false,
      active: true,
    })
    expect(texts(page).slice(-3)).toEqual([REPLY.content, 'Then?', 'Go up'])
  })

  it('keeps an unspoken draft hidden when the caller continues and the chat replaces it', () => {
    const page = printed([], null)
    const draft = [QUESTION, reply('draft', 'An early guess.')]
    page.rerender({
      messages: draft,
      spoken: null,
      hearing: true,
      active: true,
    })
    expect(texts(page)).toEqual(['Which door?', ''])
    const rest = said('turn-2', 'On this floor.')
    page.rerender({
      messages: [...draft, rest],
      spoken: null,
      hearing: true,
      active: true,
    })
    expect(texts(page)).toEqual(['Which door?', '', 'On this floor.'])
    page.rerender({
      messages: [QUESTION, rest, REPLY],
      spoken: speaking(lettersOf('The second')),
      hearing: false,
      active: true,
    })
    expect(texts(page)).toEqual(['Which door?', 'On this floor.', 'The second'])
  })

  it('keeps spoken prose on both sides of a tool as the chat catches up', () => {
    const first = {
      type: 'content' as const,
      id: 'first',
      content: 'Let me\ncheck.',
    }
    const tool = {
      type: 'tool_call' as const,
      id: 'lookup',
      toolCallId: 'call-1',
      name: 'weather',
      arguments: '{}',
    }
    const content = 'Let me check. Take a coat.'
    const spoken = {
      ...speaking(lettersOf(content)),
      transcript: { content, timestamp: at },
    }
    const partial = reply('answer', first.content)
    partial.timeline = [first, tool]
    const page = printed([QUESTION], speaking(0))
    page.rerender({
      messages: [QUESTION, partial],
      spoken,
      hearing: false,
      active: true,
    })
    expect(page.result.current.messages.at(-1)?.timeline).toEqual([
      first,
      tool,
      { type: 'content', id: 'answer', content: 'Take a coat.' },
    ])

    const tail = { type: 'content' as const, id: 'second', content: 'Ta' }
    const next = {
      ...partial,
      content: first.content + tail.content,
      timeline: [first, tool, tail],
    }
    page.rerender({
      messages: [QUESTION, next],
      spoken,
      hearing: false,
      active: true,
    })
    expect(page.result.current.messages.at(-1)?.timeline).toEqual([
      first,
      tool,
      { ...tail, content: 'Take a coat.' },
    ])
    expect(tail.content).toBe('Ta')
  })

  it('keeps the whole spoken prefix when earlier text has no timeline block', () => {
    const page = printed([QUESTION], speaking(0))
    const content = 'The second'
    const spoken = {
      ...speaking(lettersOf(content)),
      transcript: { content, timestamp: at },
    }
    for (const timeline of [undefined, []]) {
      const partial = { ...REPLY, content: 'The', timeline }
      page.rerender({
        messages: [QUESTION, partial],
        spoken,
        hearing: false,
        active: true,
      })
      const answer = page.result.current.messages.at(-1)!
      expect(answer.content).toBe(content)
      expect(answer.timeline).toEqual([
        { type: 'content', id: REPLY.id, content },
      ])
    }
  })

  it('shows a single waiting indicator and clears it when playback starts, even before the chat catches up', () => {
    initializeRenderers()
    onTestFinished(resetRendererRegistry)
    const before = reply('reply-0', 'Hello.')
    const page = printed([before], speaking(0))
    const chat = (status: 'thinking' | 'speaking' | 'listening') => (
      <ChatMessages
        chatId="chat-1"
        messages={page.result.current.messages}
        isWaitingForResponse={page.result.current.waiting}
        isStreamingResponse={page.result.current.printing}
        voice={{
          status,
          selection: undefined,
          analyser: () => undefined,
          onStart: vi.fn(),
          onEnd: vi.fn(),
        }}
        isDarkMode={false}
        models={testSession.models}
        selectedModel={testSession.defaultModel}
        autoIntelligence="high"
        setAutoIntelligence={vi.fn()}
      />
    )
    const { rerender } = render(chat('thinking'))
    const log = within(screen.getByRole('log'))
    const indicators = () =>
      log.queryAllByRole('status', {
        name: /^(Waiting for|Streaming) response$/,
      })
    expect(indicators().map((dot) => dot.getAttribute('aria-label'))).toEqual([
      'Waiting for response',
    ])
    rerender(chat('speaking'))
    expect(indicators()).toEqual([])
    const playback = {
      spoken: {
        ...speaking(lettersOf('The second')),
        transcript: { content: 'The second', timestamp: at },
      },
      hearing: false,
      active: true,
    }
    page.rerender({ messages: [before, QUESTION], ...playback })
    rerender(chat('speaking'))
    expect(texts(page)).toEqual(['Hello.', 'Which door?', 'The second'])
    expect(log.getAllByRole('article').at(-1)).toHaveTextContent('The second')
    expect(indicators()).toEqual([])
    const thought = {
      type: 'thinking' as const,
      id: 'thought',
      content: 'Check',
      isThinking: false,
    }
    const partial = reply(REPLY.id!, 'The')
    partial.timeline!.unshift(thought)
    page.rerender({ messages: [before, QUESTION, partial], ...playback })
    expect(texts(page)).toEqual(['Hello.', 'Which door?', 'The second'])
    expect(page.result.current.messages.at(-1)?.timeline).toEqual([
      thought,
      { type: 'content', id: 'reply-1-text', content: 'The second' },
    ])
    const messages = [before, QUESTION, REPLY]
    page.rerender({ messages, ...playback })
    rerender(chat('speaking'))
    expect(texts(page)).toEqual(['Hello.', 'Which door?', 'The second'])
    const answer = log.getAllByRole('article', { name: 'Al said' }).at(-1)!
    expect(answer).toHaveTextContent('The second')
    expect(answer).not.toHaveTextContent('door')
    expect(
      within(answer).queryByRole('button', { name: 'More actions' }),
    ).not.toBeInTheDocument()
    expect(indicators()).toEqual([])
    page.rerender({ messages, spoken: null, hearing: false, active: true })
    rerender(chat('listening'))
    expect(
      within(answer).getByRole('button', { name: 'More actions' }),
    ).toBeVisible()
  })

  it('prints the reply as far as the voice is, and whole once it was said', () => {
    const chat = [QUESTION, REPLY]
    const page = begun(chat, speaking(0))
    expect(texts(page)).toEqual(['Which door?', ''])
    expect(page.result.current.printing).toBe(true)

    page.rerender({
      messages: chat,
      spoken: speaking(lettersOf('The second door,')),
      hearing: false,
      active: true,
    })
    expect(texts(page)).toEqual(['Which door?', 'The second door,'])

    page.rerender({
      messages: chat,
      spoken: null,
      hearing: false,
      active: true,
    })
    expect(page.result.current.messages).toBe(chat)
    expect(page.result.current.printing).toBe(false)
  })

  it('waits for a reply whose run has not shown its message, and leaves the reply before it whole', () => {
    const before = reply('reply-0', 'Hello.')
    // The chat's latest reply is still its last message as the next begins.
    const first = printed([before], speaking(0))
    expect(texts(first)).toEqual(['Hello.'])
    expect(first.result.current.waiting).toBe(true)

    first.rerender({
      messages: [before, QUESTION],
      spoken: speaking(0),
      hearing: false,
      active: true,
    })
    expect(texts(first)).toEqual(['Hello.', 'Which door?'])

    first.rerender({
      messages: [before, QUESTION, REPLY],
      spoken: speaking(0),
      hearing: false,
      active: true,
    })
    expect(texts(first)).toEqual(['Hello.', 'Which door?', ''])
    expect(first.result.current.waiting).toBe(false)
  })

  it('keeps a reply cut short at what was heard, until the chat holds it so', () => {
    const chat = [QUESTION, REPLY]
    const heardSoFar = lettersOf('The second')
    const page = begun(chat, speaking(heardSoFar))
    page.rerender({
      messages: chat,
      spoken: speaking(heardSoFar, true),
      hearing: false,
      active: true,
    })
    expect(texts(page)).toEqual(['Which door?', 'The second'])

    page.rerender({
      messages: [QUESTION, reply('reply-1', `${REPLY.content} More words.`)],
      spoken: speaking(heardSoFar, true),
      hearing: false,
      active: true,
    })
    expect(texts(page)).toEqual(['Which door?', 'The second'])
    expect(page.result.current.printing).toBe(false)

    // The caller goes on: the cut reply is no longer the last message.
    const next = said('turn-2', 'Wait.')
    page.rerender({
      messages: [...chat, next],
      spoken: speaking(heardSoFar, true),
      hearing: true,
      active: true,
    })
    expect(texts(page)).toEqual(['Which door?', 'The second', 'Wait.'])

    // The next reply's run returns the chat as it was heard.
    const asHeard = reply('reply-1', 'The second...')
    page.rerender({
      messages: [QUESTION, asHeard, next],
      spoken: speaking(0, false, 2),
      hearing: false,
      active: true,
    })
    expect(texts(page)).toEqual(['Which door?', 'The second...', 'Wait.'])
  })

  it('marks the turn the caller is saying, and no message a conversation does not hear', () => {
    const page = printed([REPLY, QUESTION], null, true)
    expect(page.result.current.messages.map((m) => !!m.isBeingHeard)).toEqual([
      false,
      true,
    ])
    expect(page.result.current.printing).toBe(true)

    page.rerender({
      messages: [REPLY, QUESTION],
      spoken: null,
      hearing: false,
      active: true,
    })
    expect(page.result.current.messages).toEqual([REPLY, QUESTION])
  })

  it('prints the chat as it is once the conversation is over', () => {
    const chat = [QUESTION, REPLY]
    const page = begun(chat, speaking(lettersOf('The')))
    page.rerender({
      messages: chat,
      spoken: speaking(lettersOf('The'), true),
      hearing: false,
      active: true,
    })
    expect(texts(page)).toEqual(['Which door?', 'The'])

    page.rerender({
      messages: chat,
      spoken: null,
      hearing: false,
      active: false,
    })
    expect(page.result.current.messages).toBe(chat)
  })
})
