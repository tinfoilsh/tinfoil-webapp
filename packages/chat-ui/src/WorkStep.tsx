import { TfChevronRightAnimated } from '@tinfoilsh/tinfoil-icons/animated'
import { useEffect, useState, type ReactNode } from 'react'
import { formatElapsed } from './format-duration'
import { LoadingDots } from './LoadingDots'
import { cn } from './utils'

// The box a step's details show in, below its header.
export const STEP_BOX_CLASS_NAME = 'rounded-lg border border-border-subtle'

const MS_PER_SECOND = 1000

// How long a running step has run, counted once a second from when it
// started, or from when it first showed running if it has no start.
function ElapsedTime({ startedAt }: { startedAt?: number }) {
  const [shownAt] = useState(() => Date.now())
  const [now, setNow] = useState(shownAt)
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), MS_PER_SECOND)
    return () => clearInterval(tick)
  }, [])
  return (
    <span className="flex h-6 shrink-0 items-center tabular-nums text-content-muted">
      {formatElapsed((now - (startedAt ?? shownAt)) / MS_PER_SECOND)}
    </span>
  )
}

function Chevron({ isExpanded }: { isExpanded: boolean }) {
  return (
    <TfChevronRightAnimated
      className={cn(
        'h-3.5 w-3.5 shrink-0 text-content-primary/40 transition-transform motion-reduce:transition-none',
        isExpanded && 'rotate-90',
      )}
      aria-hidden="true"
      focusable="false"
    />
  )
}

interface StepHeaderProps {
  label: ReactNode
  // A line below the label, as what a step's call said it does. The time
  // and chevron stay beside the label.
  detail?: ReactNode
  // Shown after the label, as the favicons of the pages a step found.
  extra?: ReactNode
  // A running step leads with a progress indicator and counts how long it
  // has run.
  isRunning: boolean
  // What a running step leads with in place of the progress indicator.
  runningIcon?: ReactNode
  // What the step leads with once it is no longer running.
  icon?: ReactNode
  // When the step started, in epoch milliseconds.
  startedAt?: number
  isExpanded: boolean
  onToggle: () => void
  // The details the header shows and hides; a step without details has none.
  detailsId?: string
  // The details open in a panel beside the chat, so the chevron keeps
  // pointing at it.
  detailsBeside?: boolean
  truncate?: boolean
  labelClassName?: string
}

// The row naming a step: its progress indicator while it runs, what it
// does, how long it has run, and a chevron right after the text when it has
// details to show.
export function StepHeader({
  label,
  detail,
  extra,
  isRunning,
  runningIcon,
  icon,
  startedAt,
  isExpanded,
  onToggle,
  detailsId,
  detailsBeside = false,
  truncate = false,
  labelClassName = 'text-content-primary/50',
}: StepHeaderProps) {
  const canExpand = detailsId !== undefined
  const row = (
    <>
      <span className={cn('min-w-0', truncate && 'truncate', labelClassName)}>
        {label}
      </span>
      {extra && <span className="flex h-6 shrink-0 items-center">{extra}</span>}
      {/* The space keeps the label and the time apart in the header's name. */}
      {isRunning && (
        <>
          {' '}
          <ElapsedTime startedAt={startedAt} />
        </>
      )}
      {canExpand && (
        <span className="flex h-6 shrink-0 items-center">
          <Chevron isExpanded={isExpanded && !detailsBeside} />
        </span>
      )}
    </>
  )
  const leading = isRunning
    ? (runningIcon ?? <LoadingDots size="small" />)
    : icon
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={!canExpand}
      aria-expanded={canExpand ? isExpanded : undefined}
      aria-controls={detailsId}
      className={cn(
        'group -mx-1 flex min-w-0 max-w-full items-start gap-1.5 rounded-md px-1 py-1 text-left text-base transition-colors',
        canExpand
          ? 'hover:bg-surface-secondary/50 cursor-pointer'
          : 'cursor-default',
      )}
    >
      {leading && (
        <span className="flex h-6 shrink-0 items-center" aria-hidden="true">
          {leading}
        </span>
      )}
      {detail ? (
        <span className="flex min-w-0 flex-col">
          <span className="flex min-w-0 items-start gap-1.5">{row}</span>
          {/* The space keeps the label and the detail apart in the header's
              name. */}{' '}
          <span className="min-w-0 text-sm text-content-primary/50">
            {detail}
          </span>
        </span>
      ) : (
        row
      )}
    </button>
  )
}

interface StepDetailsProps {
  id: string
  isExpanded: boolean
  // A step of a group shows its details in the group's box.
  inGroup?: boolean
  boxClassName?: string
  children: ReactNode
}

export function StepDetails({
  id,
  isExpanded,
  inGroup = false,
  boxClassName = 'px-3 py-2',
  children,
}: StepDetailsProps) {
  return (
    <div
      id={id}
      inert={!isExpanded}
      className="grid overflow-hidden transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none"
      style={{ gridTemplateRows: isExpanded ? '1fr' : '0fr' }}
    >
      <div className="min-h-0 overflow-hidden">
        <div
          className={inGroup ? 'pb-2' : cn(STEP_BOX_CLASS_NAME, boxClassName)}
        >
          {children}
        </div>
      </div>
    </div>
  )
}
