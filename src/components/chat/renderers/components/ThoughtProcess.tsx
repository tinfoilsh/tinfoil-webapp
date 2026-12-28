import {
  ThoughtProcess as SharedThoughtProcess,
  type ThoughtProcessProps,
} from '@tinfoil/chat-ui/ThoughtProcess'
import { memo } from 'react'
import { MessageActions } from './MessageActions'
import { StepMarkdown } from './StepMarkdown'

export { ThinkingLabel } from '@tinfoil/chat-ui/ThoughtProcess'

export const ThoughtProcess = memo(function ThoughtProcess(
  props: Omit<ThoughtProcessProps, 'Markdown' | 'copyAction'>,
) {
  return (
    <SharedThoughtProcess
      {...props}
      Markdown={StepMarkdown}
      copyAction={
        <MessageActions
          content={props.thoughts}
          copyLabel="Copy thought"
          tooltipSide="left"
        />
      }
    />
  )
})
