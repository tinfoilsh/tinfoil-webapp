import { CANCEL_TIMER_TOOL, SET_TIMER_TOOL } from './protocol'
import type { Message, TimelineBlock } from './types'

export const MIN_TIMER_DELAY_SECONDS = 1
export const MAX_TIMER_DELAY_SECONDS = 86_400
export const MAX_TIMER_REASON_LENGTH = 500
export const TIMER_STATUS_SCHEDULED = 'scheduled'
export const TIMER_STATUS_CANCELLED = 'cancelled'
export const TIMER_PROMPT_PREFIX = '[Scheduled timer] '

const MS_PER_SECOND = 1_000
const SECONDS_PER_MINUTE = 60
const SECONDS_PER_HOUR = 3_600
const TIME_OF_DAY_PATTERN = /^([01][0-9]|2[0-3]):([0-5][0-9])$/

export interface ScheduledTimer {
  id: string
  fireAt: string
  delaySeconds?: number
  timeOfDay?: string
  repeat: boolean
  reason: string
}

export type TimerDirective =
  { kind: 'set'; timer: ScheduledTimer } | { kind: 'cancel' }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function isTimerTool(name: string | undefined): boolean {
  return name === SET_TIMER_TOOL || name === CANCEL_TIMER_TOOL
}

export function parseScheduledTimer(
  value: unknown,
): ScheduledTimer | undefined {
  if (!isRecord(value)) return undefined
  const reason = typeof value.reason === 'string' ? value.reason.trim() : ''
  if (
    typeof value.id !== 'string' ||
    !value.id ||
    typeof value.fireAt !== 'string' ||
    !Number.isFinite(Date.parse(value.fireAt)) ||
    typeof value.repeat !== 'boolean' ||
    !reason ||
    [...reason].length > MAX_TIMER_REASON_LENGTH
  )
    return undefined
  const delaySeconds =
    typeof value.delaySeconds === 'number' &&
    Number.isInteger(value.delaySeconds) &&
    value.delaySeconds >= MIN_TIMER_DELAY_SECONDS &&
    value.delaySeconds <= MAX_TIMER_DELAY_SECONDS
      ? value.delaySeconds
      : undefined
  const timeOfDay =
    typeof value.timeOfDay === 'string' &&
    TIME_OF_DAY_PATTERN.test(value.timeOfDay)
      ? value.timeOfDay
      : undefined
  if (delaySeconds === undefined && timeOfDay === undefined) return undefined
  return {
    id: value.id,
    fireAt: value.fireAt,
    ...(delaySeconds !== undefined ? { delaySeconds } : {}),
    ...(timeOfDay !== undefined ? { timeOfDay } : {}),
    repeat: value.repeat,
    reason,
  }
}

export function parseTimerResult(
  name: string | undefined,
  result: unknown,
): TimerDirective | undefined {
  if (!isRecord(result)) return undefined
  if (name === SET_TIMER_TOOL && result.status === TIMER_STATUS_SCHEDULED) {
    const timer = parseScheduledTimer(result.timer)
    return timer ? { kind: 'set', timer } : undefined
  }
  if (name === CANCEL_TIMER_TOOL && result.status === TIMER_STATUS_CANCELLED) {
    return { kind: 'cancel' }
  }
  return undefined
}

export function extractTimerDirectiveFromTimeline(
  timeline: readonly TimelineBlock[] | undefined,
): TimerDirective | undefined {
  if (!timeline?.length) return undefined
  let directive: TimerDirective | undefined
  for (const block of timeline) {
    if (block.type !== 'tool_call' || !isTimerTool(block.name)) continue
    const parsed = parseTimerResult(block.name, block.result)
    if (parsed) directive = parsed
  }
  return directive
}

export function extractLatestTimerDirective(
  messages: readonly Pick<Message, 'role' | 'timeline'>[],
): TimerDirective | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message.role !== 'assistant') continue
    return extractTimerDirectiveFromTimeline(message.timeline)
  }
  return undefined
}

export function nextTimerFireAt(
  timer: ScheduledTimer,
  nowMs: number = Date.now(),
): string {
  if (timer.timeOfDay && TIME_OF_DAY_PATTERN.test(timer.timeOfDay)) {
    const [hourText, minuteText] = timer.timeOfDay.split(':')
    const hour = Number(hourText)
    const minute = Number(minuteText)
    const current = new Date(nowMs)
    const candidate = new Date(
      current.getFullYear(),
      current.getMonth(),
      current.getDate(),
      hour,
      minute,
      0,
      0,
    )
    if (candidate.getTime() <= nowMs) {
      candidate.setDate(candidate.getDate() + 1)
    }
    return candidate.toISOString()
  }
  const delaySeconds = timer.delaySeconds ?? MIN_TIMER_DELAY_SECONDS
  return new Date(nowMs + delaySeconds * MS_PER_SECOND).toISOString()
}

export function timerWakeupPrompt(reason: string): string {
  return `${TIMER_PROMPT_PREFIX}${reason.trim()}`
}

export function isTimerWakeupMessage(message: {
  role?: string
  content?: string
  attachments?: readonly unknown[]
  quote?: string | null
  answers?: readonly unknown[]
}): boolean {
  return (
    message.role === 'user' &&
    typeof message.content === 'string' &&
    message.content.startsWith(TIMER_PROMPT_PREFIX) &&
    !message.attachments?.length &&
    !message.quote &&
    !message.answers?.length
  )
}

export function formatTimerInterval(delaySeconds: number): string {
  if (delaySeconds % SECONDS_PER_HOUR === 0) {
    const hours = delaySeconds / SECONDS_PER_HOUR
    return hours === 1 ? '1h' : `${hours}h`
  }
  if (delaySeconds % SECONDS_PER_MINUTE === 0) {
    const minutes = delaySeconds / SECONDS_PER_MINUTE
    return minutes === 1 ? '1m' : `${minutes}m`
  }
  if (delaySeconds >= SECONDS_PER_MINUTE) {
    const minutes = Math.floor(delaySeconds / SECONDS_PER_MINUTE)
    const seconds = delaySeconds % SECONDS_PER_MINUTE
    return `${minutes}m ${seconds}s`
  }
  return `${delaySeconds}s`
}

export function formatTimerSchedule(timer: ScheduledTimer): string {
  if (timer.timeOfDay) {
    return timer.repeat
      ? `Daily at ${timer.timeOfDay}`
      : `At ${timer.timeOfDay}`
  }
  if (timer.delaySeconds) {
    const span = formatTimerInterval(timer.delaySeconds)
    return timer.repeat ? `Every ${span}` : `In ${span}`
  }
  return timer.repeat ? 'Repeating' : 'One-time'
}

export function formatCountdown(remainingMs: number): string {
  if (remainingMs <= 0) return 'now'
  const totalSeconds = Math.ceil(remainingMs / MS_PER_SECOND)
  const hours = Math.floor(totalSeconds / SECONDS_PER_HOUR)
  const minutes = Math.floor(
    (totalSeconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE,
  )
  const seconds = totalSeconds % SECONDS_PER_MINUTE
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds.toString().padStart(2, '0')}s`
  }
  return `${seconds}s`
}
