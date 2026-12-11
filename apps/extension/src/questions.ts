import { QUESTIONS_WIDGET } from '@tinfoil/chat-client/protocol'
import { sameAnswers, sentAnswers } from '@tinfoil/chat-client/question-answers'
import type {
  Message,
  ThreadMessage,
  TimelineBlock,
  WidgetAnswers,
} from '@tinfoil/chat-client/types'
import type { QuestionsArgs } from '@tinfoil/chat-ui/questions-card'
import { z } from 'zod'
import {
  MAX_QUESTION_ID_CHARS,
  MAX_QUESTION_OPTIONS,
  MAX_QUESTIONS,
} from './config'

// The arguments of a questions card's call, as the chat service declares
// them and the card draws them.
const cardId = z.string().min(1).max(MAX_QUESTION_ID_CHARS)
const questionsSchema: z.ZodType<QuestionsArgs> = z.object({
  title: z.string().optional(),
  questions: z
    .array(
      z.object({
        id: cardId,
        prompt: z.string(),
        selection: z.enum(['single', 'multiple']),
        options: z
          .array(z.object({ id: cardId, label: z.string() }))
          .min(1)
          .max(MAX_QUESTION_OPTIONS),
        freeText: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(MAX_QUESTIONS),
})

// Whether a block of a reply is a call of the questions card.
export const isQuestionsCall = (block: TimelineBlock) =>
  block.type === 'tool_call' && block.name === QUESTIONS_WIDGET

// The id a tool call is answered and saved under.
export const callId = (block: TimelineBlock) => block.toolCallId ?? block.id

// The questions a call of the questions card asks. A call whose arguments
// are still streaming, or that the chat service refused, asks none.
export function questionsOf(block: TimelineBlock): QuestionsArgs | undefined {
  if (!isQuestionsCall(block) || block.invalidArguments) return undefined
  try {
    return questionsSchema.safeParse(JSON.parse(block.arguments ?? '')).data
  } catch {
    return undefined
  }
}

// The answers a chat's next message sends the model, as the chat service
// gathers them: what each questions card holds answered, where that changed
// since a message last sent it.
export function pendingAnswers(
  messages: readonly Pick<Message, 'role' | 'timeline' | 'answers'>[],
): WidgetAnswers[] {
  const sent = sentAnswers(messages)
  return messages.flatMap((message) =>
    message.role !== 'assistant'
      ? []
      : (message.timeline ?? []).flatMap((block) => {
          const asked = questionsOf(block)
          const toolCallId = callId(block)
          if (!asked || sameAnswers(block, sent[toolCallId])) return []
          return [
            {
              toolCallId,
              ...(asked.title ? { title: asked.title } : {}),
              questions: asked.questions.map((question) => {
                const picked = block.answers?.[question.id]
                const written = block.written?.[question.id]
                return {
                  id: question.id,
                  prompt: question.prompt,
                  answered: picked !== undefined || !!written,
                  selected: question.options.filter((option) =>
                    picked?.includes(option.id),
                  ),
                  ...(written ? { written } : {}),
                }
              }),
            },
          ]
        }),
  )
}

// The messages a chat shows, with the answers of one questions card as the
// chat's record holds them.
export function withRecordedAnswers(
  messages: Message[],
  record: readonly ThreadMessage[],
  messageId: string,
  toolCallId: string,
): Message[] {
  const recorded = record
    .find((message) => message.id === messageId)
    ?.timeline?.find((block) => callId(block) === toolCallId)
  return messages.map((message) =>
    message.id !== messageId
      ? message
      : {
          ...message,
          timeline: message.timeline?.map((block) => {
            if (callId(block) !== toolCallId) return block
            const { answers: _answers, written: _written, ...rest } = block
            return {
              ...rest,
              ...(recorded?.answers ? { answers: recorded.answers } : {}),
              ...(recorded?.written ? { written: recorded.written } : {}),
            }
          }),
        },
  )
}
