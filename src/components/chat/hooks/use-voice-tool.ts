import type { Message } from '@/components/chat/types'
import { VOICE_TOOL } from '@/services/harness/protocol'
import { readVoiceChange, type VoiceChange } from '@/services/harness/voice'
import { useEffect, useRef } from 'react'

const isRefusal = (result: unknown) =>
  typeof result === 'object' &&
  result !== null &&
  (result as { status?: unknown }).status === 'error'

/**
 * Carries out what the replies of a spoken conversation ask of the
 * assistant's own voice: each call of the voice tool the harness passed on,
 * once. A call that was in the chat before the conversation, or that the
 * harness refused, changes nothing.
 */
export function useVoiceTool(
  messages: Message[],
  {
    active,
    adjust,
  }: {
    /** A conversation is open. */
    active: boolean
    adjust: (change: VoiceChange) => void
  },
) {
  const seen = useRef(new Set<string>())
  useEffect(() => {
    for (const message of messages) {
      for (const block of message.timeline ?? []) {
        if (block.type !== 'tool_call' || block.name !== VOICE_TOOL) continue
        if (seen.current.has(block.toolCallId)) continue
        // A call that no conversation was open for is nobody's to carry
        // out, whenever it is answered.
        if (!active) {
          seen.current.add(block.toolCallId)
          continue
        }
        // The harness answers a call once it has held it to the tool.
        if (block.result === undefined) continue
        seen.current.add(block.toolCallId)
        const change = readVoiceChange(block.arguments)
        if (change && !isRefusal(block.result)) adjust(change)
      }
    }
  }, [messages, active, adjust])
}
