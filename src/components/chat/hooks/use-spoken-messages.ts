import type { Message } from '@/components/chat/types'
import { useMemo, useState } from 'react'

/** How far the voice of a spoken conversation is with the reply it speaks. */
export interface SpokenReply {
  /** The reply's number in its conversation, which tells it from the one before it. */
  reply: number
  /** The characters of its text, space aside, that the voice has reached. */
  reached: number
  /** Words heard before the chat stream catches up. */
  transcript?: Pick<Message, 'content' | 'timestamp'>
  /** The reply ended before the voice reached its end. */
  cut: boolean
}

const SPACE = /\s/u

function nextLetter(text: string, reached: number): number {
  let at = 0
  for (const character of text) {
    if (!SPACE.test(character)) {
      if (reached <= 0) break
      reached -= character.length
    }
    at += character.length
  }
  return at
}

/**
 * The start of a text that holds so many characters other than space. The
 * voice's words and the reply's text differ in their space at most, and a
 * word shows whole.
 */
export function partReached(text: string, reached: number): string {
  const at = nextLetter(text, reached)
  if (at === text.length) return text
  const inWord = at > 0 && !SPACE.test(text[at - 1])
  if (!inWord) return text.slice(0, at).trimEnd()
  const rest = text.slice(at).search(SPACE)
  return rest < 0 ? text : text.slice(0, at + rest)
}

/** How many characters other than space a text holds. */
export const lettersOf = (text: string) => text.replace(/\s+/gu, '').length

/**
 * A reply as far as the voice has reached it: the text it wrote up to there,
 * and nothing of what follows that text. What the reply did before the text
 * the voice is in, its thoughts and its steps, shows as the run wrote it.
 */
export function asSpoken(message: Message, reached: number): Message {
  const content = partReached(message.content, reached)
  if (!message.timeline) return { ...message, content }
  const timeline: NonNullable<Message['timeline']> = []
  let left = reached
  for (const block of message.timeline) {
    if (block.type !== 'content') {
      timeline.push(block)
      continue
    }
    const part = partReached(block.content, left)
    if (part) timeline.push({ ...block, content: part })
    if (part !== block.content) break
    left -= lettersOf(part)
  }
  return { ...message, content, timeline }
}

interface Memory {
  /** The latest reply the voice began. */
  reply: number | null
  /** That reply's message, once the chat shows it. */
  id: string | null
  /** The chat's latest reply when this one began, which is not its message. */
  before: string | null | undefined
  /** The reply was cut short, and its message is held in `cuts`. */
  held: boolean
  /** The replies cut short, by message: how far each was heard, and its text then. */
  cuts: ReadonlyMap<string, { reached: number; content: string }>
}

const NOTHING: Memory = {
  reply: null,
  id: null,
  before: undefined,
  held: false,
  cuts: new Map(),
}

function remember(
  memory: Memory,
  messages: Message[],
  spoken: SpokenReply | null,
  hearing: boolean,
): Memory {
  let { reply, id, before, held } = memory
  // The chat can start writing while the voice service is still deciding
  // whether the caller has finished. Only earlier replies belong to history.
  if (before === undefined || (!hearing && !spoken)) {
    before = messages.findLast(({ role }) => role === 'assistant')?.id ?? null
    id = null
    reply = null
    held = false
  }
  if (spoken && spoken.reply !== reply) {
    before = id ?? before
    reply = spoken.reply
    id = null
    held = false
  }
  // The reply's run shows it as the chat's last message.
  const last = messages.at(-1)
  if (spoken && !id && last?.role === 'assistant' && last.id !== before)
    id = last.id ?? null
  const textOf = (messageId: string) =>
    messages.find((shown) => shown.id === messageId)?.content
  const cuts = new Map(memory.cuts)
  let changed = false
  // The next reply's run returns the chat with a cut reply as it was heard.
  for (const [cutId, cut] of memory.cuts) {
    const text = textOf(cutId)
    if (text === cut.content || (cutId === id && text?.startsWith(cut.content)))
      continue
    cuts.delete(cutId)
    changed = true
  }
  const content = id && spoken?.cut && !held ? textOf(id) : undefined
  if (id && spoken && content !== undefined) {
    cuts.set(id, { reached: spoken.reached, content })
    held = true
    changed = true
  }
  return reply === memory.reply &&
    id === memory.id &&
    before === memory.before &&
    held === memory.held &&
    !changed
    ? memory
    : { reply, id, before, held, cuts: changed ? cuts : memory.cuts }
}

/**
 * The chat's messages as a spoken conversation prints them. The reply the
 * voice speaks shows as far as the voice has reached, so its words appear as
 * they are said; a reply cut short stays at what was heard of it until the
 * chat holds it so. The turn the caller is saying is marked as being heard.
 * `printing` is true while words are still to come.
 */
export function useSpokenMessages(
  messages: Message[],
  {
    active,
    hearing,
    spoken,
  }: {
    /** A conversation is open. */
    active: boolean
    /** The caller is saying a turn that no reply answers yet. */
    hearing: boolean
    spoken: SpokenReply | null
  },
): { messages: Message[]; printing: boolean; waiting: boolean } {
  const [memory, setMemory] = useState(NOTHING)
  const now = active ? remember(memory, messages, spoken, hearing) : NOTHING
  if (now !== memory) setMemory(now)
  const last = messages.at(-1)
  const heard = active && hearing && last?.role === 'user'
  const speaking = active && !!spoken && !spoken.cut
  const latest =
    active && hearing
      ? messages.findLast(({ role }) => role === 'assistant')
      : undefined
  const pending =
    latest &&
    !latest.isError &&
    latest.id !== now.before &&
    latest.id !== now.id
      ? latest.id
      : null
  const live = speaking ? now.id : null
  const reached = speaking ? spoken.reached : 0
  const transcript = speaking ? spoken.transcript : undefined

  const printed = useMemo(() => {
    if (!live && !pending && !transcript && now.cuts.size === 0 && !heard)
      return messages
    const shown = messages.map<Message>((message, index) => {
      if (heard && index === messages.length - 1)
        return { ...message, isBeingHeard: true }
      if (!message.id) return message
      if (message.id === live) {
        if (!transcript || lettersOf(message.content) >= reached)
          return asSpoken(message, reached)
        // Only the final text block can still grow. Earlier blocks stay on
        // their own side of each tool call, even if the last word is partial.
        const timeline = message.timeline?.slice() ?? []
        const tail = timeline.at(-1)
        const growing = tail?.type === 'content'
        if (growing) timeline.pop()
        const prior = timeline.reduce(
          (count, block) =>
            block.type === 'content' ? count + lettersOf(block.content) : count,
          0,
        )
        const content = transcript.content
        timeline.push({
          type: 'content',
          id: growing ? tail.id : message.id,
          content: prior ? content.slice(nextLetter(content, prior)) : content,
        })
        return { ...message, content, timeline }
      }
      if (message.id === pending) return asSpoken(message, 0)
      const cut = now.cuts.get(message.id)
      return cut ? asSpoken(message, cut.reached) : message
    })
    if (!live && transcript && !heard)
      shown.push({ role: 'assistant', ...transcript })
    return shown
  }, [messages, live, pending, reached, transcript, now.cuts, heard])

  return {
    messages: printed,
    printing: speaking || heard || !!pending,
    // The reply's run has yet to show its message.
    waiting: speaking && !now.id && !transcript,
  }
}
