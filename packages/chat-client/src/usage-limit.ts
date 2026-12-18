export function isUsageWindow(hours: unknown): hours is number {
  return typeof hours === 'number' && Number.isSafeInteger(hours) && hours > 0
}

// The length of a subscriber's chat usage limit, as the user is told it. The
// control plane sets the limit itself; this names it in the copy.
export function usageLabel(windowHours?: number): string {
  return isUsageWindow(windowHours) ? `${windowHours}-hour usage` : 'Usage'
}

export function usageLimit(windowHours?: number): string {
  return `${usageLabel(windowHours).toLowerCase()} limit`
}

export const MAX_WINDOWS = {
  session: '5 hours',
  day: '24 hours',
  month: 'Billing month',
} as const
const FULL_PERCENT = 100
const MS_PER_SECOND = 1000
type MaxWindow = {
  id: keyof typeof MAX_WINDOWS
  used_percent: number
  resets_at: string
  resets_in_full?: boolean
}

export function maxResetTime(resetsAt: string): Date {
  // Date.parse drops sub-millisecond digits from RFC 3339 timestamps.
  const seconds = Math.floor(Date.parse(resetsAt) / MS_PER_SECOND)
  const hasFraction = /\.\d*[1-9]/.test(resetsAt)
  return new Date((hasFraction ? seconds + 1 : seconds) * MS_PER_SECOND)
}

// The account server attaches Max usage to a credential, outside the
// harness protocol. Only display a complete, valid set of windows.
export function maxWindows(value: unknown): MaxWindow[] | undefined {
  if (
    !value ||
    typeof value !== 'object' ||
    !('plan' in value) ||
    value.plan !== 'max' ||
    !('windows' in value) ||
    !Array.isArray(value.windows)
  )
    return undefined
  const ids = Object.keys(MAX_WINDOWS)
  const windows: unknown[] = value.windows
  if (windows.length !== ids.length) return undefined
  const sorted = ids.map((id) =>
    windows.find(
      (item) =>
        !!item && typeof item === 'object' && 'id' in item && item.id === id,
    ),
  )
  return sorted.every(
    (item): item is MaxWindow =>
      !!item &&
      typeof item === 'object' &&
      'used_percent' in item &&
      typeof item.used_percent === 'number' &&
      item.used_percent >= 0 &&
      item.used_percent <= FULL_PERCENT &&
      (!('resets_in_full' in item) ||
        typeof item.resets_in_full === 'boolean') &&
      'resets_at' in item &&
      typeof item.resets_at === 'string' &&
      Number.isFinite(Date.parse(item.resets_at)),
  )
    ? sorted
    : undefined
}
