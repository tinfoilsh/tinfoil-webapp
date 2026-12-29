import type { TimelineResearchSteerBlock } from '@/components/chat/types'
import { memo } from 'react'
import { StepHeader } from './WorkStep'

export function ResearchSteerLabel({
  step,
}: {
  step: TimelineResearchSteerBlock
}) {
  return (
    <span>
      <span className="font-medium">Steered:</span> {step.content}
    </span>
  )
}

export const ResearchSteerProcess = memo(function ResearchSteerProcess({
  step,
}: {
  step: TimelineResearchSteerBlock
}) {
  return (
    <StepHeader
      label={<ResearchSteerLabel step={step} />}
      isRunning={false}
      isExpanded={false}
      onToggle={() => {}}
    />
  )
})
