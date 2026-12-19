import {
  asSpoken,
  lettersOf,
  partReached,
  useSpokenMessages,
  type SpokenReply,
} from '@/components/chat/hooks/use-spoken-messages'
import type { Message } from '@/components/chat/types'
import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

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
