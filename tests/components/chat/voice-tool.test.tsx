import { useVoiceTool } from '@/components/chat/hooks/use-voice-tool'
import type { Message } from '@/components/chat/types'
import { VOICE_TOOL } from '@/services/harness/protocol'
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const at = new Date('2026-12-19T14:00:00Z')
const DRAWN = '[rendered for the user]'

// A reply that calls the voice tool: as the call streams, and once the
// harness has answered it.
const reply = (id: string, args: string, result?: unknown): Message => ({
  id,
  role: 'assistant',
  content: 'I will slow down.',
  timestamp: at,
  timeline: [
    {
      type: 'tool_call',
      id: `${id}-call`,
      toolCallId: `${id}-call`,
      name: VOICE_TOOL,
      arguments: args,
      result,
    },
    { type: 'content', id: `${id}-text`, content: 'I will slow down.' },
  ],
})

function watching(messages: Message[], active = true) {
  const adjust = vi.fn()
  const page = renderHook(
    (props: { messages: Message[]; active: boolean }) =>
      useVoiceTool(props.messages, { active: props.active, adjust }),
    { initialProps: { messages, active } },
  )
  return { page, adjust }
}

describe('the calls of the voice tool in a spoken conversation', () => {
  it('carries a call out once the harness has answered it, and only once', () => {
    const { page, adjust } = watching([reply('reply-1', '{"pace":"slo')])
    expect(adjust).not.toHaveBeenCalled()

    const answered = [reply('reply-1', '{"pace":"slower"}', DRAWN)]
    page.rerender({ messages: answered, active: true })
    page.rerender({ messages: [...answered], active: true })

    expect(adjust).toHaveBeenCalledExactlyOnceWith({ pace: 'slower' })
  })

  it("carries out each reply's own call", () => {
    const { page, adjust } = watching([])

    page.rerender({
      messages: [
        reply('reply-1', '{"pace":"slower"}', DRAWN),
        reply('reply-2', '{"voice":"female"}', DRAWN),
      ],
      active: true,
    })

    expect(adjust.mock.calls).toEqual([
      [{ pace: 'slower' }],
      [{ voice: 'female' }],
    ])
  })

  it('leaves out a call the harness refused, and one that asks for nothing it knows', () => {
    const { adjust } = watching([
      reply('reply-1', '{"pace":"twice as fast"}', {
        status: 'error',
        error: 'The arguments did not match',
      }),
      reply('reply-2', '{"pace":"sideways"}', DRAWN),
    ])

    expect(adjust).not.toHaveBeenCalled()
  })

  it('leaves out a call that began before the conversation, though it is answered in it', () => {
    const { page, adjust } = watching([reply('reply-1', '{"pace":"slo')], false)

    page.rerender({
      messages: [reply('reply-1', '{"pace":"slower"}', DRAWN)],
      active: true,
    })

    expect(adjust).not.toHaveBeenCalled()
  })

  it('leaves out the calls the chat held before the conversation began', () => {
    const before = [reply('reply-1', '{"pace":"slower"}', DRAWN)]
    const { page, adjust } = watching(before, false)

    page.rerender({ messages: before, active: true })
    expect(adjust).not.toHaveBeenCalled()

    page.rerender({
      messages: [...before, reply('reply-2', '{"pace":"faster"}', DRAWN)],
      active: true,
    })
    expect(adjust).toHaveBeenCalledExactlyOnceWith({ pace: 'faster' })
  })
})
