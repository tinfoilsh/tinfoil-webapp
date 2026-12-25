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

export const MAX_PLAN = 'max'
export const PRO_PLAN = 'pro'
export const ULTRA_PLAN = 'ultra'
export const CHAT_PLAN = 'chat'
export const USAGE_WINDOW_IDS = ['session', 'day', 'month'] as const
const ULTRA_WINDOW_IDS = ['day', 'month'] as const
export type UsagePlan =
  typeof MAX_PLAN | typeof PRO_PLAN | typeof ULTRA_PLAN | typeof CHAT_PLAN
export type UsageWindowID = (typeof USAGE_WINDOW_IDS)[number]

const USAGE_PLANS: ReadonlySet<string> = new Set([
  MAX_PLAN,
  PRO_PLAN,
  ULTRA_PLAN,
  CHAT_PLAN,
])
const DEFAULT_MAX_SESSION_HOURS = 5
const DEFAULT_CHAT_SESSION_HOURS = 3
const DEFAULT_DAY_HOURS = 24
const MAX_PLAN_TITLE = 'Tinfoil Pro'
const ULTRA_PLAN_TITLE = 'Tinfoil Ultra'
const CHAT_USAGE_TITLE = 'Usage'
const FULL_PERCENT = 100
const MS_PER_SECOND = 1000

export type UsageWindow = {
  id: UsageWindowID
  window_hours?: number
  used_percent: number
  used_percent_label?: string
  resets_at: string
  resets_in_full?: boolean
}

export type PlanUsageWindows = {
  plan: UsagePlan
  windows: UsageWindow[]
}

export function usagePlanTitle(plan: UsagePlan): string {
  if (plan === ULTRA_PLAN) return ULTRA_PLAN_TITLE
  return plan === MAX_PLAN || plan === PRO_PLAN
    ? MAX_PLAN_TITLE
    : CHAT_USAGE_TITLE
}

export function usageWindowLabel(
  window: Pick<UsageWindow, 'id' | 'window_hours'>,
  plan: UsagePlan,
): string {
  if (window.id === 'month') {
    return 'Billing month'
  }
  const hours = isUsageWindow(window.window_hours)
    ? window.window_hours
    : window.id === 'session'
      ? plan === MAX_PLAN || plan === PRO_PLAN
        ? DEFAULT_MAX_SESSION_HOURS
        : DEFAULT_CHAT_SESSION_HOURS
      : DEFAULT_DAY_HOURS
  return `${hours} ${hours === 1 ? 'hour' : 'hours'}`
}

export function usageResetTime(resetsAt: string): Date {
  // Date.parse drops sub-millisecond digits from RFC 3339 timestamps.
  const seconds = Math.floor(Date.parse(resetsAt) / MS_PER_SECOND)
  const hasFraction = /\.\d*[1-9]/.test(resetsAt)
  return new Date((hasFraction ? seconds + 1 : seconds) * MS_PER_SECOND)
}

// The account server attaches multi-window usage to a credential, outside the
// harness protocol. Only display a complete, valid set of windows.
export function usageWindows(
  value: unknown,
  options?: { allowMax?: boolean },
): PlanUsageWindows | undefined {
  if (
    !value ||
    typeof value !== 'object' ||
    !('plan' in value) ||
    typeof value.plan !== 'string' ||
    !USAGE_PLANS.has(value.plan) ||
    (options?.allowMax === false && value.plan !== CHAT_PLAN) ||
    !('windows' in value) ||
    !Array.isArray(value.windows)
  )
    return undefined
  const windows: unknown[] = value.windows
  const ids = value.plan === ULTRA_PLAN ? ULTRA_WINDOW_IDS : USAGE_WINDOW_IDS
  if (windows.length !== ids.length) return undefined
  const sorted = ids.map((id) =>
    windows.find(
      (item) =>
        !!item && typeof item === 'object' && 'id' in item && item.id === id,
    ),
  )
  return sorted.every(
    (item): item is UsageWindow =>
      !!item &&
      typeof item === 'object' &&
      'used_percent' in item &&
      typeof item.used_percent === 'number' &&
      item.used_percent >= 0 &&
      item.used_percent <= FULL_PERCENT &&
      (!('used_percent_label' in item) ||
        item.used_percent_label === undefined ||
        typeof item.used_percent_label === 'string') &&
      (!('window_hours' in item) ||
        item.window_hours === undefined ||
        isUsageWindow(item.window_hours)) &&
      (!('resets_in_full' in item) ||
        typeof item.resets_in_full === 'boolean') &&
      'resets_at' in item &&
      typeof item.resets_at === 'string' &&
      Number.isFinite(Date.parse(item.resets_at)),
  )
    ? { plan: value.plan as UsagePlan, windows: sorted }
    : undefined
}
