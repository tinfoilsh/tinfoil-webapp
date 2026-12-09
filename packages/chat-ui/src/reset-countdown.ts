import { useEffect, useState } from 'react'

const COUNTDOWN_TICK_MS = 60 * 1000
const MS_PER_MINUTE = 60 * 1000
const MINUTES_PER_HOUR = 60

/**
 * Human-readable countdown to the reset instant, rounded up to whole
 * minutes. Returns null when the timestamp is missing, unparseable, or
 * already past so the caller can fall back to a neutral label.
 */
export function formatResetCountdown(
  resetsAt: string,
  now: number = Date.now(),
): string | null {
  if (!resetsAt) return null
  const at = new Date(resetsAt).getTime()
  if (Number.isNaN(at)) return null
  const remainingMs = at - now
  if (remainingMs <= 0) return null
  const totalMinutes = Math.ceil(remainingMs / MS_PER_MINUTE)
  const hours = Math.floor(totalMinutes / MINUTES_PER_HOUR)
  const minutes = totalMinutes % MINUTES_PER_HOUR
  if (hours === 0) return `${minutes}m`
  if (minutes === 0) return `${hours}h`
  return `${hours}h ${minutes}m`
}

/**
 * Re-renders on each whole-minute boundary before the reset instant so the
 * displayed minute count is never stale, then stops once the reset passes.
 */
export function useResetCountdown(resetsAt: string): string | null {
  const [, setTick] = useState(0)

  useEffect(() => {
    const at = new Date(resetsAt).getTime()
    if (Number.isNaN(at)) return

    let timeout: ReturnType<typeof setTimeout> | null = null
    const scheduleNextTick = () => {
      const remainingMs = at - Date.now()
      if (remainingMs <= 0) return
      const untilBoundary = remainingMs % COUNTDOWN_TICK_MS || COUNTDOWN_TICK_MS
      timeout = setTimeout(() => {
        setTick((t) => t + 1)
        scheduleNextTick()
      }, untilBoundary)
    }
    scheduleNextTick()

    return () => {
      if (timeout !== null) clearTimeout(timeout)
    }
  }, [resetsAt])

  return formatResetCountdown(resetsAt)
}
