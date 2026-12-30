import {
  BUNKER_PANEL_ID,
  useBunkerPanel,
} from '@/components/chat/bunker-panel-context'
import type { TimelineBunkerStepBlock } from '@/components/chat/types'
import { BUNKER_FAILURE_CODES, ERROR_CODES } from '@/services/harness/protocol'
import { memo } from 'react'
import { StepHeader } from './WorkStep'

// What a failed step says, by its failure's code.
const FAILURES: Readonly<Record<string, string>> = {
  [ERROR_CODES.bunkerStarting]: 'The Tinfoil Bunker is still starting',
  [ERROR_CODES.bunkerUnavailable]: 'The Tinfoil Bunker could not be reached',
  [ERROR_CODES.bunkerKeyMismatch]: 'The Tinfoil Bunker could not be opened',
  [BUNKER_FAILURE_CODES.callInterrupted]:
    'The connection was lost while this ran',
}

const WORKING = 'Working within a Tinfoil Bunker'
// What a finished step says when it is a reply's only work, so no group
// line above it names the Bunker.
const WORKED_ALONE = 'Worked in a Tinfoil Bunker'

// What a Bunker step is doing, or how it ended.
export function bunkerStepTitle(step: TimelineBunkerStepBlock): string {
  switch (step.status) {
    case 'running':
      return step.starting ? 'Starting a Tinfoil Bunker…' : WORKING
    case 'completed':
      return 'Finished working'
    case 'stopped':
      return WORKING
    case 'failed':
      return (
        (step.failureCode && FAILURES[step.failureCode]) ??
        'This step did not finish'
      )
  }
}

// What a Bunker step's header says it is doing, or how it ended.
export function BunkerStepLabel({
  step,
  alone = false,
}: {
  step: TimelineBunkerStepBlock
  alone?: boolean
}) {
  return (
    <span>
      <span className="font-medium">
        {alone && step.status === 'completed'
          ? WORKED_ALONE
          : bunkerStepTitle(step)}
      </span>
      {step.status === 'stopped' && (
        <span className="font-normal"> — stopped</span>
      )}
    </span>
  )
}

interface BunkerStepProcessProps {
  step: TimelineBunkerStepBlock
  runningSteps?: number
  // Whether the step stands outside a group of work.
  alone?: boolean
}

export function bunkerStepBadge(count: number, hasElapsed = false) {
  if (count < 2) return undefined
  return (
    <span className="inline-flex items-center gap-1.5 tabular-nums text-content-muted">
      {' '}
      <span aria-hidden="true">·</span>
      <span>{count} steps</span>
      {hasElapsed && <span aria-hidden="true">·</span>}
    </span>
  )
}

// A Bunker tool's call as one step of the reply's work, with the model's
// summary of the call below once its arguments name one, which opens the
// reply's Bunker panel at the step where the chat has one.
export const BunkerStepProcess = memo(function BunkerStepProcess({
  step,
  runningSteps = 0,
  alone = false,
}: BunkerStepProcessProps) {
  const panel = useBunkerPanel()
  return (
    <StepHeader
      label={<BunkerStepLabel step={step} alone={alone} />}
      extra={bunkerStepBadge(runningSteps, step.status === 'running')}
      detail={step.summary}
      isRunning={step.status === 'running'}
      startedAt={step.startedAt}
      isExpanded={!!panel?.shownStepIds.has(step.id)}
      onToggle={() => panel?.open(step.id)}
      detailsId={panel ? BUNKER_PANEL_ID : undefined}
      detailsBeside
      labelClassName={
        step.status === 'failed' ? 'text-destructive/80' : undefined
      }
    />
  )
})
