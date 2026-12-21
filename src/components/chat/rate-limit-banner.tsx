'use client'

import { cn } from '@/components/ui/utils'
import { DAILY_RATE_LIMIT_MESSAGE } from '@/constants/rate-limits'
import type { RateLimit as RateLimitInfo } from '@/services/harness/types'
import { logError } from '@/utils/error-handling'
import type { ChatCredits } from '@tinfoil/chat-client/chat-credential'
import {
  usageLimit,
  usageResetTime,
  usageWindows,
} from '@tinfoil/chat-client/usage-limit'
import {
  apiCreditsIndicator,
  creditsUnavailableNote,
  USE_API_CREDITS,
} from '@tinfoil/chat-ui/api-credits'
import { useState } from 'react'

const RATE_LIMIT_WARNING_THRESHOLD = 3
const WRAPPER_CLASS_NAME =
  'pointer-events-none relative z-10 flex w-full flex-none justify-center px-3'

interface RateLimitBannerProps {
  rateLimit: RateLimitInfo & { remaining: number }
  /** Tailwind classes applied to the outer wrapper (positioning, visibility). */
  className?: string
  /** Tailwind classes applied to the inner pill (e.g. corner radius). */
  pillClassName?: string
  /** Reads the quota again, as a capped subscriber's may lift early. */
  onCheckAgain?: () => Promise<unknown>
  /** What the control plane says of paying with API credits at the hourly limit. */
  credits?: Readonly<ChatCredits> | null
  /** Asks the user to keep chatting with the API credits offered. */
  onUseCredits?: () => void
}

// A subscriber has no request quota until the hourly cap refuses requests.
export function shouldShowRateLimitBanner(
  rateLimit: RateLimitInfo | null,
): rateLimit is RateLimitInfo & { remaining: number } {
  return (
    rateLimit !== null &&
    rateLimit.kind !== null &&
    typeof rateLimit.remaining === 'number' &&
    rateLimit.remaining <= RATE_LIMIT_WARNING_THRESHOLD
  )
}

function formatResetTime(resetsAt?: string): string | null {
  if (!resetsAt) return null
  const at = new Date(resetsAt)
  if (Number.isNaN(at.getTime())) return null
  return at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

export function RateLimitBanner({
  rateLimit,
  className,
  pillClassName,
  onCheckAgain,
  credits,
  onUseCredits,
}: RateLimitBannerProps) {
  const [isChecking, setIsChecking] = useState(false)
  const exhausted = rateLimit.remaining <= 0
  const isHourly = rateLimit.kind === 'hourly'
  const hasWindows = !!usageWindows(rateLimit)
  const resetLabel =
    hasWindows &&
    rateLimit.resetsAt &&
    Number.isFinite(Date.parse(rateLimit.resetsAt))
      ? usageResetTime(rateLimit.resetsAt).toLocaleString()
      : formatResetTime(rateLimit.resetsAt)
  const resetAction = hasWindows ? 'try again at' : 'resets at'
  const creditsNote =
    isHourly && credits?.mode === 'unavailable'
      ? creditsUnavailableNote(credits.reason)
      : undefined

  const checkAgain = async () => {
    if (!onCheckAgain) return
    setIsChecking(true)
    try {
      await onCheckAgain()
    } catch (error) {
      // The limit stays shown until a check reads that it lifted.
      logError('Failed to check the usage limit again', error, {
        component: 'RateLimitBanner',
        action: 'checkAgain',
      })
    } finally {
      setIsChecking(false)
    }
  }

  return (
    <div className={cn(WRAPPER_CLASS_NAME, className)}>
      <div
        role="status"
        aria-live={exhausted ? 'assertive' : 'polite'}
        className={cn(
          'pointer-events-auto flex items-center gap-2 rounded-b-xl border-x border-b border-highlight/30 bg-primary/10 px-4 py-1.5 text-highlight transition-colors',
          pillClassName,
        )}
      >
        <span className="font-aeonik text-xs font-medium">
          {isHourly
            ? `You've reached your ${usageLimit(rateLimit.windowHours)}${resetLabel ? ` — ${resetAction} ${resetLabel}` : ''}`
            : exhausted
              ? DAILY_RATE_LIMIT_MESSAGE
              : `You have ${rateLimit.remaining} free request${rateLimit.remaining === 1 ? '' : 's'} left today`}
        </span>
        {creditsNote &&
          (creditsNote.href ? (
            <a
              href={creditsNote.href}
              target="_blank"
              rel="noopener noreferrer"
              className="font-aeonik text-xs text-link underline underline-offset-2"
            >
              {creditsNote.text}
            </a>
          ) : (
            <span className="font-aeonik text-xs">{creditsNote.text}</span>
          ))}
        {isHourly && credits?.mode === 'offered' && onUseCredits && (
          <button
            type="button"
            onClick={onUseCredits}
            className="shrink-0 font-aeonik text-xs font-medium underline underline-offset-2"
          >
            {USE_API_CREDITS}
          </button>
        )}
        {isHourly && onCheckAgain && (
          <button
            type="button"
            onClick={checkAgain}
            disabled={isChecking}
            className="shrink-0 font-aeonik text-xs underline underline-offset-2 disabled:opacity-50"
          >
            {isChecking ? 'Checking…' : 'Check again'}
          </button>
        )}
      </div>
    </div>
  )
}

// Takes the hourly limit's place while chat is paid with API credits.
export function ApiCreditsIndicator({
  until,
  className,
  pillClassName,
}: {
  until: number
  className?: string
  pillClassName?: string
}) {
  return (
    <div className={cn(WRAPPER_CLASS_NAME, className)}>
      <div
        role="status"
        aria-live="polite"
        className={cn(
          'pointer-events-auto flex items-center gap-2 rounded-b-xl border-x border-b border-highlight/30 bg-surface-chat-background px-4 py-1.5 text-content-secondary transition-colors',
          pillClassName,
        )}
      >
        <span className="font-aeonik text-xs">
          {apiCreditsIndicator(until)}
        </span>
      </div>
    </div>
  )
}
