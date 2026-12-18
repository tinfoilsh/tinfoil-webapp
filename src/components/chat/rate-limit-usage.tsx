'use client'

import { Progress } from '@/components/ui/progress'
import { cn } from '@/components/ui/utils'
import { useRateLimit } from '@/hooks/use-rate-limit'
import { harnessAPI } from '@/services/harness/runtime'
import type {
  RateLimit as RateLimitInfo,
  TokenBudget,
} from '@/services/harness/types'
import {
  MAX_WINDOWS,
  maxResetTime,
  maxWindows,
  usageLabel,
} from '@tinfoil/chat-client/usage-limit'
import { useResetCountdown } from '@tinfoil/chat-ui/reset-countdown'
import { useEffect } from 'react'

const PERCENT_MAX = 100
/** Usage fraction at which the bar switches from neutral to warning color. */
const USAGE_WARNING_FRACTION = 0.8

const compactNumber = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 1,
})

export function formatTokenCount(count: number): string {
  return compactNumber.format(Math.max(0, count))
}

export function usagePercent(budget: TokenBudget): number {
  if (budget.max <= 0) return 0
  return Math.min(PERCENT_MAX, (budget.used / budget.max) * PERCENT_MAX)
}

/** Whether the indicator has anything to show for this rate limit. */
export function hasTokenUsage(
  rateLimit: RateLimitInfo | null,
): rateLimit is RateLimitInfo {
  return (
    rateLimit !== null &&
    (maxWindows(rateLimit) !== undefined ||
      rateLimit.inputTokens !== undefined ||
      rateLimit.outputTokens !== undefined)
  )
}

function usageBarClassName(budget: TokenBudget): string {
  const exhausted = budget.remaining <= 0
  const nearLimit = usagePercent(budget) >= USAGE_WARNING_FRACTION * PERCENT_MAX
  return cn(
    'bg-border-subtle',
    exhausted
      ? '[&>div]:bg-destructive'
      : nearLimit
        ? '[&>div]:bg-highlight'
        : '[&>div]:bg-content-muted',
  )
}

interface UsageBarProps {
  label: string
  budget: TokenBudget
}

function UsageBar({ label, budget }: UsageBarProps) {
  const exhausted = budget.remaining <= 0

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] leading-none">
        <span className="text-content-secondary">{label}</span>
        <span
          className={cn(
            'tabular-nums',
            exhausted ? 'text-destructive' : 'text-content-muted',
          )}
        >
          {formatTokenCount(budget.used)} / {formatTokenCount(budget.max)}
        </span>
      </div>
      <Progress
        value={usagePercent(budget)}
        aria-label={`${label} token usage`}
        className={cn('h-1.5', usageBarClassName(budget))}
      />
    </div>
  )
}

interface RateLimitUsageProps {
  isPremium: boolean
}

/**
 * Compact token usage summary for the sidebar account menu. Renders nothing
 * until budgets are known so the menu doesn't show an empty section.
 */
export function RateLimitUsage({ isPremium }: RateLimitUsageProps) {
  const rateLimit = useRateLimit()
  const rolling = rateLimit?.kind === 'hourly'
  const windows = maxWindows(rateLimit)?.map((entry) => ({
    ...entry,
    refreshAt:
      entry.id === 'month' || entry.used_percent > 0
        ? maxResetTime(entry.resets_at)
        : null,
  }))
  const resetsAt = windows
    ? new Date(
        Math.min(
          ...windows.map(({ refreshAt }) => refreshAt?.getTime() ?? Infinity),
        ),
      ).toISOString()
    : (rateLimit?.resetsAt ?? '')
  const countdown = useResetCountdown(resetsAt)
  const expiredReset =
    isPremium && rolling && !countdown && !Number.isNaN(Date.parse(resetsAt))
      ? resetsAt
      : null

  useEffect(() => {
    if (expiredReset) void harnessAPI().client.refreshUsage()
  }, [expiredReset])

  if (!isPremium || !hasTokenUsage(rateLimit)) return null

  if (windows) {
    return (
      <div className="space-y-3 px-3 py-2 text-xs text-content-primary">
        <p className="font-aeonik font-medium">Tinfoil Max</p>
        {windows.map(({ id, used_percent, refreshAt, resets_in_full }) => (
          <div key={id} className="space-y-1">
            <div className="flex justify-between gap-2">
              <span>{MAX_WINDOWS[id]}</span>
              <span>{Math.floor(used_percent)}% used</span>
            </div>
            <Progress
              aria-label={MAX_WINDOWS[id]}
              value={used_percent}
              className="h-1.5"
            />
            <p className="text-content-muted">
              {refreshAt && (id === 'month' || resets_in_full)
                ? `Resets ${refreshAt.toLocaleString(undefined, {
                    dateStyle: 'short',
                    timeStyle: 'medium',
                  })}`
                : used_percent === 0
                  ? 'Starts on first use'
                  : 'Refills gradually'}
            </p>
          </div>
        ))}
      </div>
    )
  }

  const title = rolling ? usageLabel(rateLimit.windowHours) : 'Daily usage'

  return (
    <div className="space-y-2 px-3 py-2">
      <div className="flex items-center justify-between">
        <span className="font-aeonik text-xs font-medium text-content-primary">
          {title}
        </span>
        {countdown && (
          <span className="font-aeonik-fono text-[11px] text-content-muted">
            {rolling ? 'Next refill in' : 'Resets in'} {countdown}
          </span>
        )}
      </div>
      {rateLimit.inputTokens && (
        <UsageBar label="Input" budget={rateLimit.inputTokens} />
      )}
      {rateLimit.outputTokens && (
        <UsageBar label="Output" budget={rateLimit.outputTokens} />
      )}
    </div>
  )
}
