import type { TimelineBunkerStepBlock } from '@/components/chat/types'
import { PENDING_BUNKER_FAILURE_CODES } from '@/services/harness/bunker-protocol-pending'
import { ERROR_CODES } from '@/services/harness/protocol'
import { memo } from 'react'
import { StepHeader } from './WorkStep'

// What a failed step says, by its failure's code.
const FAILURES: Readonly<Record<string, string>> = {
  [ERROR_CODES.bunkerStarting]: 'The Tinfoil Bunker is still starting',
  [ERROR_CODES.bunkerUnavailable]: 'The Tinfoil Bunker could not be reached',
  [ERROR_CODES.bunkerKeyMismatch]:
    'The Tinfoil Bunker could not be opened from this device',
  [PENDING_BUNKER_FAILURE_CODES.callInterrupted]:
    'The connection was lost while this ran',
}

const WORKING = 'Working safely within a Tinfoil Bunker'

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

// A Bunker step's header: what it is doing or how it ended, and below, the
// model's summary of the call once its arguments name one.
export function BunkerStepLabel({ step }: { step: TimelineBunkerStepBlock }) {
  return (
    <span className="block">
      <span className="font-medium">{bunkerStepTitle(step)}</span>
      {step.status === 'stopped' && (
        <span className="font-normal"> — stopped</span>
      )}
      {step.summary && (
        <>
          {' '}
          <span className="block text-sm font-normal">{step.summary}</span>
        </>
      )}
    </span>
  )
}

interface BunkerStepProcessProps {
  step: TimelineBunkerStepBlock
}

// A Bunker tool's call as one step of the reply's work.
export const BunkerStepProcess = memo(function BunkerStepProcess({
  step,
}: BunkerStepProcessProps) {
  return (
    <StepHeader
      label={<BunkerStepLabel step={step} />}
      isRunning={step.status === 'running'}
      startedAt={step.startedAt}
      isExpanded={false}
      onToggle={() => {}}
      labelClassName={
        step.status === 'failed' ? 'text-destructive/80' : undefined
      }
    />
  )
})
