import { QUESTIONS_WIDGET } from '@/services/harness/protocol'
import { QuestionsCard } from '@tinfoil/chat-ui/questions-card'
import { useContext } from 'react'
import { QuestionsContext } from '../questions-context'
import { defineGenUIWidget, type GenUIRenderContext } from '../types'
import type { RenderQuestionsArgs } from '../widget-args'

function Questions({
  args,
  ctx: { toolCallId, messageId, answers, written, isStreaming },
}: {
  args: RenderQuestionsArgs
  ctx: GenUIRenderContext
}) {
  const answering = useContext(QuestionsContext)
  return (
    <QuestionsCard
      args={args}
      toolCallId={toolCallId}
      messageId={messageId}
      answers={answers}
      written={written}
      isStreaming={isStreaming}
      answering={answering}
      className="my-3"
    />
  )
}

export const widget = defineGenUIWidget({
  name: QUESTIONS_WIDGET,
  render: (args, ctx) => <Questions args={args} ctx={ctx} />,
})
