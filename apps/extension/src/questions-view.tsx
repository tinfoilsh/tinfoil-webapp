import type { TimelineBlock } from '@tinfoil/chat-client/types'
import {
  QuestionsCard,
  type QuestionAnswering,
  type QuestionsArgs,
} from '@tinfoil/chat-ui/questions-card'
import { createContext, useContext } from 'react'
import { callId } from './questions'

// What the open chat lets its questions cards do, and the cards that take
// answers now, by widget call. Without it, a card shows its answers and
// takes none.
export interface Answering extends QuestionAnswering {
  answerable: readonly string[]
}

const AnsweringContext = createContext<Answering | null>(null)
export const AnsweringProvider = AnsweringContext.Provider

// The questions a reply asks the user, in a card they answer in while the
// chat takes answers to it.
export function Questions({
  block,
  asked,
  messageId,
  streaming,
}: {
  block: TimelineBlock
  asked: QuestionsArgs
  // The reply the call is in.
  messageId: string
  streaming: boolean
}) {
  const answering = useContext(AnsweringContext)
  const toolCallId = callId(block)
  const open = !!answering?.answerable.includes(toolCallId)
  return (
    <div className="w-full px-4 py-2">
      <QuestionsCard
        args={asked}
        toolCallId={toolCallId}
        messageId={messageId}
        answers={block.answers}
        written={block.written}
        isStreaming={streaming}
        answering={
          answering && {
            ...answering,
            canAnswer: answering.canAnswer && open,
            canSubmit: answering.canSubmit && open,
          }
        }
        className="rounded-2xl border border-border-subtle shadow-sm"
      />
    </div>
  )
}

// What a reply shows in place of questions that cannot be shown.
export function QuestionsUnshown() {
  return (
    <p className="w-full px-4 py-2 text-sm text-content-muted">
      The questions could not be shown. Ask for them again.
    </p>
  )
}
