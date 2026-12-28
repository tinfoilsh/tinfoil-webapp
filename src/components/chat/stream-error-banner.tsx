'use client'

import { cn } from '@/components/ui/utils'
import { REQUEST_UPGRADE_EVENT } from '@/constants/chat-events'
import { BUNKERS_URL } from '@/constants/external-links'
import {
  ERROR_ACTIONS,
  ERROR_CODES,
  FREE_CHAT_KIND,
  QUOTA_KINDS,
} from '@/services/harness/protocol'
import type { ErrorAction, HarnessErrorBody } from '@/services/harness/types'
import { usageLabel } from '@tinfoil/chat-client/usage-limit'
import {
  ADD_API_CREDITS,
  API_CREDITS_RAN_OUT,
  API_CREDITS_RAN_OUT_SUGGESTION,
  API_CREDITS_URL,
} from '@tinfoil/chat-ui/api-credits'
import {
  FREE_DAILY_LIMIT_TITLE,
  FREE_PLAN_LIMIT_TITLE,
  freeDailyLimitMessage,
  freePlanLimitMessage,
} from '@tinfoil/chat-ui/free-plan'
import { TfBoxX } from '@tinfoilsh/tinfoil-icons'
import {
  TfChevronDownAnimated,
  TfRefreshTwoArrowsAnimated,
} from '@tinfoilsh/tinfoil-icons/animated'
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'

export type StreamErrorInfo = {
  message: string
  display?: HarnessErrorBody['display']
  code?: string
  // For an exhausted quota: which one (hourly or free_daily), and when it
  // resets.
  kind?: string
  windowHours?: number
  resetsAt?: string
  // Seconds the harness asks the client to wait before retrying.
  retryAfter?: number
  // A document conversion failure's document_* code.
  upstreamCode?: string
  // What the client does about an error it has no copy for.
  action?: ErrorAction
  // The failed turn compacted the chat on request rather than sending a
  // message.
  compactTurn?: boolean
  // When the error happened; a retry wait counts from then.
  timestamp?: number
  // The chat held messages before the one the error refused.
  hasEarlierMessages?: boolean
  // The reply that failed had used the chat's Bunker.
  usedBunker?: boolean
}

interface StreamErrorBannerProps {
  error: StreamErrorInfo
  onDismiss: () => void
  onRetry?: () => void
  // Opens the key recovery for a turn the locked content key refused.
  onUnlock?: () => void
  isDarkMode: boolean
}

// Behavioral class of a stream failure. Drives both the explanation copy
// and the retry affordance so the same error always produces a coherent
// combination of message and action.
type ErrorKind =
  | 'connection'
  | 'auth'
  | 'key'
  | 'rate-limit'
  | 'busy'
  | 'queue-full'
  | 'context-length'
  | 'compaction'
  | 'too-large'
  | 'model'
  | 'document'
  | 'server'
  | 'storage'
  | 'revise'
  | 'refused'
  | 'time-limit'
  // A limit of the free plan, which only Premium lifts.
  | 'free-plan'

type ErrorClassification = {
  kind: ErrorKind
  title: string
  suggestion: ReactNode
}

function subscribeToConnectivity(onChange: () => void): () => void {
  window.addEventListener('online', onChange)
  window.addEventListener('offline', onChange)
  return () => {
    window.removeEventListener('online', onChange)
    window.removeEventListener('offline', onChange)
  }
}

function getIsOnline(): boolean {
  return navigator.onLine !== false
}

/** Live `navigator.onLine` mirror; updates as connectivity changes. */
function useIsOnline(): boolean {
  return useSyncExternalStore(subscribeToConnectivity, getIsOnline, () => true)
}

function freeChatClassification(error: StreamErrorInfo): ErrorClassification {
  return {
    kind: 'free-plan',
    title: FREE_PLAN_LIMIT_TITLE,
    suggestion: freePlanLimitMessage(
      error.code ?? '',
      !!error.hasEarlierMessages,
    ),
  }
}

const CLASSIFICATIONS: Record<
  Exclude<ErrorKind, 'free-plan'>,
  ErrorClassification
> = {
  revise: {
    kind: 'revise',
    title: 'This message cannot be sent as it is',
    suggestion:
      'Change it, for example by removing an attachment or shortening it, then send it again. Your message was not lost.',
  },
  refused: {
    kind: 'refused',
    title: 'This request could not be completed',
    suggestion: 'Sending it again would not help. The details below say why.',
  },
  'time-limit': {
    kind: 'time-limit',
    title: 'This job reached the 30-minute limit',
    suggestion: (
      <>
        Files made so far are still in this chat, so you can ask Chat to
        continue. For longer jobs, use{' '}
        <a
          href={BUNKERS_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="underline underline-offset-2"
        >
          a Bunker of your own
        </a>
        .
      </>
    ),
  },
  auth: {
    kind: 'auth',
    title: 'Unable to confirm your sign-in',
    suggestion:
      'Sign in again, then resend your message. Your message was not lost.',
  },
  key: {
    kind: 'key',
    title: 'Your encryption key is locked',
    suggestion:
      'Unlock it to keep chatting with cloud sync. Your message was not lost.',
  },
  connection: {
    kind: 'connection',
    title: 'Connection problem',
    suggestion:
      'Check your internet connection, then resend your message. Your message was not lost.',
  },
  'rate-limit': {
    kind: 'rate-limit',
    title: 'Usage limit reached',
    suggestion: 'Please wait for the limit to reset before trying again.',
  },
  busy: {
    kind: 'busy',
    title: 'Too many requests right now',
    suggestion:
      'Wait a moment, then resend your message. Your message was not lost.',
  },
  'queue-full': {
    kind: 'queue-full',
    title: 'Too many messages are waiting in this chat',
    suggestion:
      'Wait for a queued message to be sent, then resend yours. Your message was not lost.',
  },
  'too-large': {
    kind: 'too-large',
    title: 'This chat is too large to save',
    suggestion:
      'Start a new chat, or fork this one from an earlier message to continue with less history.',
  },
  model: {
    kind: 'model',
    title: 'This model is unavailable right now',
    suggestion: 'Switch to another model, or try again in a moment.',
  },
  document: {
    kind: 'document',
    title: 'A document could not be processed',
    suggestion: 'Try again, or remove the document and resend your message.',
  },
  'context-length': {
    kind: 'context-length',
    title: 'This conversation is too long for the model',
    suggestion:
      'Remove an attachment, shorten your message, or switch to a model with a larger context window.',
  },
  compaction: {
    kind: 'compaction',
    title: 'Earlier messages could not be summarized to make room',
    suggestion: 'Try again. Your message was not lost.',
  },
  storage: {
    kind: 'storage',
    title: 'This chat could not be saved on this device',
    suggestion:
      'The reply arrived, but this browser could not store it, so it may be missing when the chat is opened again.',
  },
  server: {
    kind: 'server',
    title: 'The service is having trouble right now',
    suggestion:
      'Our servers may be briefly overloaded. Please try again, or switch to a different model.',
  },
}

// The time the error says a limit resets, formatted in local time.
function formatResetTime(error: StreamErrorInfo): string | null {
  const at = error.resetsAt
    ? Date.parse(error.resetsAt)
    : error.retryAfter
      ? (error.timestamp ?? Date.now()) + error.retryAfter * 1000
      : NaN
  if (Number.isNaN(at)) return null
  return new Date(at).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  })
}

function quotaClassification(error: StreamErrorInfo): ErrorClassification {
  const resetLabel = formatResetTime(error)
  if (error.kind === QUOTA_KINDS.credits)
    return {
      kind: 'rate-limit',
      title: API_CREDITS_RAN_OUT,
      suggestion: API_CREDITS_RAN_OUT_SUGGESTION,
    }
  if (error.kind === 'hourly')
    return {
      kind: 'rate-limit',
      title: `${usageLabel(error.windowHours)} limit reached`,
      suggestion: resetLabel
        ? `Your limit resets at ${resetLabel}. Your message was not lost.`
        : 'Please wait for the limit to reset before trying again.',
    }
  if (error.kind === QUOTA_KINDS.freeDaily)
    return {
      kind: 'free-plan',
      title: FREE_DAILY_LIMIT_TITLE,
      suggestion: freeDailyLimitMessage(resetLabel),
    }
  return resetLabel
    ? {
        ...CLASSIFICATIONS['rate-limit'],
        suggestion: `The limit resets at ${resetLabel}. Your message was not lost.`,
      }
    : CLASSIFICATIONS['rate-limit']
}

// Map a run failure to a behavioral kind plus human-readable copy using the
// chat service's structured error code. Only a failure without a response (a
// transport error, an interrupted stream, a connection that could not be
// verified) is a connection problem; any other code came from the service.
// One refusal is resent the same way: a sign-in that reached the service too
// late to be accepted.
// Both the copy and the retry affordance derive from the same result so they
// can never disagree. The raw message stays available in the expandable
// details section, other than for a free plan limit.
function classifyError(error: StreamErrorInfo): ErrorClassification {
  if (error.kind === FREE_CHAT_KIND) return freeChatClassification(error)
  // A document conversion failure carries the document service's fixed
  // explanation, which describes nothing in the file.
  if (error.upstreamCode?.startsWith('document_'))
    return error.code === ERROR_CODES.rateLimited
      ? {
          ...CLASSIFICATIONS.busy,
          title: 'The document service is busy',
        }
      : { ...CLASSIFICATIONS.document, suggestion: error.message }
  switch (error.code) {
    case ERROR_CODES.unauthenticated:
      return CLASSIFICATIONS.auth
    // The account is signed in, and its request reached the service too late
    // to be accepted. It is sent again, as after a lost connection.
    case ERROR_CODES.signInUnconfirmed:
      return {
        ...CLASSIFICATIONS.connection,
        title: 'Your sign-in could not be confirmed in time',
      }
    case ERROR_CODES.keyRequired:
      return CLASSIFICATIONS.key
    // The chats are sealed with another key than this device holds.
    case ERROR_CODES.keyMismatch:
      return {
        ...CLASSIFICATIONS.key,
        title: 'Your encryption key is out of date',
        suggestion:
          'Recover your current key to keep chatting with cloud sync. Your message was not lost.',
      }
    case ERROR_CODES.quotaExhausted:
      return quotaClassification(error)
    case ERROR_CODES.researchLimitReached: {
      const resetLabel = formatResetTime(error)
      return {
        kind: 'rate-limit',
        title: 'Deep research limit reached',
        suggestion: `You can start another Deep Research request ${resetLabel ? `at ${resetLabel}` : 'later'}. Turn off Deep Research to keep chatting.`,
      }
    }
    case ERROR_CODES.runTimeout:
      return error.usedBunker
        ? CLASSIFICATIONS['time-limit']
        : actionClassification(error)
    case ERROR_CODES.rateLimited:
      return CLASSIFICATIONS.busy
    case ERROR_CODES.queueFull:
      return CLASSIFICATIONS['queue-full']
    case ERROR_CODES.contextTooLarge:
      return CLASSIFICATIONS['context-length']
    case ERROR_CODES.compactionFailed:
      return error.compactTurn
        ? {
            ...CLASSIFICATIONS.compaction,
            title: 'This chat could not be compacted',
            suggestion: 'Try again. The chat is unchanged.',
          }
        : CLASSIFICATIONS.compaction
    case ERROR_CODES.nothingToCompact:
      return {
        ...CLASSIFICATIONS.refused,
        title: 'There is nothing to compact yet',
        suggestion:
          'Compacting summarizes the messages before your latest exchange, and this chat has none to summarize.',
      }
    case ERROR_CODES.threadTooLarge:
      return CLASSIFICATIONS['too-large']
    case ERROR_CODES.modelUnavailable:
      return CLASSIFICATIONS.model
    case ERROR_CODES.localSaveFailed:
      return CLASSIFICATIONS.storage
    case undefined:
    case ERROR_CODES.streamInterrupted:
    case ERROR_CODES.connection:
      return CLASSIFICATIONS.connection
    default:
      return actionClassification(error)
  }
}

// A code this client has no copy for is explained by what its error asks
// the client to do.
function actionClassification(error: StreamErrorInfo): ErrorClassification {
  switch (error.action) {
    case ERROR_ACTIONS.reauthenticate:
      return CLASSIFICATIONS.auth
    case ERROR_ACTIONS.unlock:
      return CLASSIFICATIONS.key
    case ERROR_ACTIONS.wait:
      return quotaClassification(error)
    case ERROR_ACTIONS.revise:
      return CLASSIFICATIONS.revise
    case ERROR_ACTIONS.stop:
      return CLASSIFICATIONS.refused
    default:
      return CLASSIFICATIONS.server
  }
}

// Counts down to the moment a retry is allowed, then stops.
function useSecondsUntil(at: number): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!at) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = () => {
      const current = Date.now()
      setNow(current)
      if (at > current) timer = setTimeout(tick, Math.min(1000, at - current))
    }
    tick()
    return () => clearTimeout(timer)
  }, [at])
  return at ? Math.max(0, Math.ceil((at - now) / 1000)) : 0
}

export function StreamErrorBanner({
  error,
  onDismiss,
  onRetry,
  onUnlock,
  isDarkMode,
}: StreamErrorBannerProps) {
  const [isExpanded, setIsExpanded] = useState(false)
  const isOnline = useIsOnline()
  const classification = classifyError(error)
  const { kind } = classification
  const display =
    typeof error.display?.title === 'string' &&
    typeof error.display.suggestion === 'string' &&
    error.display.title.trim() &&
    error.display.suggestion.trim()
      ? error.display
      : undefined
  const { title, suggestion } = display ?? classification
  const [shownAt] = useState(Date.now)
  // An error that names how long to wait allows a retry once the wait has
  // passed.
  const waitSeconds = useSecondsUntil(
    error.retryAfter
      ? (error.timestamp || shownAt) + error.retryAfter * 1000
      : 0,
  )

  // Retrying always re-sends the last message; make the label say so for
  // connection failures instead of the ambiguous "Try again" (which reads
  // like it might just reconnect). While offline the resend is gated —
  // it would only burn the automatic in-request retries and fail again.
  const isConnectionError = kind === 'connection'
  const isResend = isConnectionError || kind === 'busy' || kind === 'queue-full'
  // A request refused for an exhausted quota, the chat's size or a locked
  // key fails identically until that changes, so a retry button is just an
  // invitation to frustration. Retrying a job that ran out of time starts it
  // over, while a new message carries it on.
  const showRetry =
    !!onRetry &&
    kind !== 'rate-limit' &&
    kind !== 'too-large' &&
    kind !== 'key' &&
    kind !== 'storage' &&
    kind !== 'revise' &&
    kind !== 'refused' &&
    kind !== 'time-limit' &&
    kind !== 'free-plan'
  // A free plan limit is a notice that offers Premium, whose fixed copy
  // says all there is to say.
  const isFreePlanLimit = kind === 'free-plan'
  const showDetails = !isFreePlanLimit && !display
  const isOffline = isResend && !isOnline
  const retryDisabled = isOffline || waitSeconds > 0
  const retryLabel = isOffline
    ? 'Offline'
    : waitSeconds > 0
      ? `${isResend ? 'Resend' : 'Try again'} in ${waitSeconds}s`
      : isResend
        ? 'Resend message'
        : 'Try again'
  const showAddCredits =
    kind === 'rate-limit' && error.kind === QUOTA_KINDS.credits
  const showUnlock = kind === 'key' && !!onUnlock

  const handleDismiss = (e: React.MouseEvent) => {
    e.stopPropagation()
    onDismiss()
  }

  return (
    <div
      className={cn(
        'mb-2 overflow-hidden rounded-2xl border shadow-sm transition-colors',
        isFreePlanLimit
          ? 'border-highlight/40 bg-surface-chat text-content-primary'
          : isDarkMode
            ? 'border-red-500/40 bg-red-950/60 text-red-200'
            : 'border-red-300 bg-red-50 text-red-700',
      )}
    >
      <div
        className={cn(
          'flex gap-2 px-3 py-2.5',
          isFreePlanLimit && 'bg-primary/10',
        )}
      >
        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center">
          {/* Only the explanation is announced, not the retry countdown. */}
          <div role="alert" className="min-w-0 flex-1">
            <p
              className={cn(
                'text-sm font-semibold',
                isFreePlanLimit && 'text-highlight',
              )}
            >
              {title}
            </p>
            <p
              className={cn(
                'mt-0.5 text-xs',
                isFreePlanLimit
                  ? 'text-content-secondary'
                  : isDarkMode
                    ? 'text-red-200/80'
                    : 'text-red-700/80',
              )}
            >
              {suggestion}
            </p>
          </div>
          {showRetry && (
            <button
              type="button"
              disabled={retryDisabled}
              title={isOffline ? 'Waiting for connection...' : undefined}
              onClick={(e) => {
                e.stopPropagation()
                onRetry?.()
              }}
              className={cn(
                'flex h-9 shrink-0 items-center gap-1 self-start whitespace-nowrap rounded-site-control border px-3 text-xs font-medium transition-colors sm:self-center',
                isDarkMode
                  ? 'border-red-500/40 hover:bg-red-500/20'
                  : 'border-red-300 hover:bg-red-500/10',
                retryDisabled &&
                  'cursor-default opacity-50 hover:bg-transparent',
              )}
            >
              <TfRefreshTwoArrowsAnimated
                className="h-3.5 w-3.5"
                aria-hidden="true"
              />
              {retryLabel}
            </button>
          )}
          {isFreePlanLimit && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                window.dispatchEvent(new CustomEvent(REQUEST_UPGRADE_EVENT))
              }}
              className="flex h-9 shrink-0 items-center gap-1 self-start whitespace-nowrap rounded-site-control border border-highlight bg-primary px-3 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary-hover sm:self-center"
            >
              Upgrade to Premium
            </button>
          )}
          {showAddCredits && (
            <a
              href={API_CREDITS_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className={cn(
                'flex h-9 shrink-0 items-center gap-1 self-start whitespace-nowrap rounded-site-control border px-3 text-xs font-medium transition-colors sm:self-center',
                isDarkMode
                  ? 'border-red-500/40 hover:bg-red-500/20'
                  : 'border-red-300 hover:bg-red-500/10',
              )}
            >
              {ADD_API_CREDITS}
            </a>
          )}
          {showUnlock && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onUnlock?.()
              }}
              className={cn(
                'flex h-9 shrink-0 items-center gap-1 self-start whitespace-nowrap rounded-site-control border px-3 text-xs font-medium transition-colors sm:self-center',
                isDarkMode
                  ? 'border-red-500/40 hover:bg-red-500/20'
                  : 'border-red-300 hover:bg-red-500/10',
              )}
            >
              Unlock
            </button>
          )}
        </div>
        <div className="flex shrink-0 flex-col justify-between gap-1">
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss error"
            className={cn(
              'rounded p-1 transition-colors',
              isFreePlanLimit
                ? 'text-content-secondary hover:bg-primary/10'
                : isDarkMode
                  ? 'hover:bg-red-500/20'
                  : 'hover:bg-red-500/10',
            )}
          >
            <TfBoxX className="h-4 w-4" aria-hidden="true" />
          </button>
          {showDetails && (
            <button
              type="button"
              onClick={() => setIsExpanded((prev) => !prev)}
              aria-expanded={isExpanded}
              aria-label={`${isExpanded ? 'Collapse' : 'Expand'} error details`}
              className={cn(
                'rounded p-1 transition-colors',
                isDarkMode ? 'hover:bg-red-500/20' : 'hover:bg-red-500/10',
              )}
            >
              <TfChevronDownAnimated
                className={cn(
                  'h-4 w-4 transition-transform',
                  isExpanded && 'rotate-180',
                )}
                aria-hidden="true"
              />
            </button>
          )}
        </div>
      </div>
      {isExpanded && showDetails && (
        <div
          className={cn(
            'border-t px-3 py-2 text-xs',
            isDarkMode ? 'border-red-500/30' : 'border-red-300',
          )}
        >
          <p className="whitespace-pre-wrap break-words">{error.message}</p>
        </div>
      )}
    </div>
  )
}
