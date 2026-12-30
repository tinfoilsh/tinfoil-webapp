import {
  formatCountdown,
  formatTimerSchedule,
  parseTimerResult,
  type ScheduledTimer,
} from '@tinfoil/chat-client/timers'
import { TfClock, TfXmark } from '@tinfoilsh/tinfoil-icons'
import { useEffect, useState } from 'react'

const COUNTDOWN_TICK_MS = 1_000

export function TimerBanner({
  timer,
  onCancel,
}: {
  timer: ScheduledTimer
  onCancel: () => void
}) {
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    setNowMs(Date.now())
    const id = window.setInterval(() => setNowMs(Date.now()), COUNTDOWN_TICK_MS)
    return () => window.clearInterval(id)
  }, [timer.id, timer.fireAt])

  const remainingMs = Date.parse(timer.fireAt) - nowMs
  const countdown =
    remainingMs > 0 ? `Wakes in ${formatCountdown(remainingMs)}` : 'Waking up…'
  const schedule = formatTimerSchedule(timer)

  return (
    <div
      className="mb-2 flex items-center justify-between gap-2.5 rounded-xl border border-highlight/30 bg-surface-raised px-3 py-2 text-xs shadow-sm"
      role="region"
      aria-label="Scheduled timer"
    >
      <div className="flex min-w-0 items-center gap-2">
        <TfClock className="h-4 w-4 shrink-0 text-highlight" aria-hidden />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="font-medium tabular-nums text-content-primary">
              {countdown}
            </span>
            <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium text-content-secondary">
              {schedule}
            </span>
          </div>
          <p className="truncate text-content-muted">{timer.reason}</p>
        </div>
      </div>
      <button
        type="button"
        onClick={onCancel}
        aria-label="Cancel timer"
        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border-subtle bg-surface-canvas px-2 py-1 text-xs font-medium text-content-secondary transition-colors hover:bg-surface-muted hover:text-content-primary"
      >
        <TfXmark className="h-3.5 w-3.5" aria-hidden />
        <span>Cancel</span>
      </button>
    </div>
  )
}

export function TimerCallStep({
  name,
  result,
}: {
  name?: string
  result?: unknown
}) {
  const directive = parseTimerResult(name, result)
  if (!directive) return null

  if (directive.kind === 'cancel') {
    return (
      <div className="my-2 inline-flex items-center gap-2 rounded-lg border border-border-subtle bg-surface-raised px-3 py-1.5 text-xs text-content-secondary">
        <TfClock
          className="h-3.5 w-3.5 shrink-0 text-content-muted"
          aria-hidden
        />
        <span>Timer cancelled</span>
      </div>
    )
  }

  const { timer } = directive
  return (
    <div className="my-2 flex items-start gap-2 rounded-lg border border-highlight/25 bg-surface-raised px-3 py-2 text-xs">
      <TfClock
        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-highlight"
        aria-hidden
      />
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="font-medium text-content-primary">
            Timer scheduled
          </span>
          <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium text-content-secondary">
            {formatTimerSchedule(timer)}
          </span>
        </div>
        <p className="mt-0.5 text-content-muted">{timer.reason}</p>
      </div>
    </div>
  )
}

function formatWakeupTime(
  timestamp: Date | string | number | undefined,
): string | undefined {
  if (timestamp === undefined) return undefined
  const date = timestamp instanceof Date ? timestamp : new Date(timestamp)
  if (!Number.isFinite(date.getTime())) return undefined
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  }).format(date)
}

export function TimerWakeupLabel({
  timestamp,
}: {
  timestamp?: Date | string | number
}) {
  const time = formatWakeupTime(timestamp)
  return (
    <div className="mx-auto my-2 flex w-full max-w-3xl items-center gap-3 px-4 text-[11px] text-content-muted">
      <span className="h-px flex-1 bg-border-subtle/70" aria-hidden />
      <span className="inline-flex shrink-0 items-center gap-1 tabular-nums">
        <TfClock className="h-3 w-3 opacity-70" aria-hidden />
        <span>{time ? `Timer · ${time}` : 'Timer'}</span>
      </span>
      <span className="h-px flex-1 bg-border-subtle/70" aria-hidden />
    </div>
  )
}
