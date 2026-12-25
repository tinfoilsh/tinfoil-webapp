import { DAILY_RATE_LIMIT_MESSAGE } from '@/constants/rate-limits'
import { ERROR_CODES, QUOTA_KINDS } from '@/services/harness/protocol'
import { HarnessError } from '@/services/harness/sse'
import { usageLimit } from '@tinfoil/chat-client/usage-limit'
import {
  API_CREDITS_RAN_OUT,
  API_CREDITS_RAN_OUT_SUGGESTION,
} from '@tinfoil/chat-ui/api-credits'
import { FREE_MESSAGES_USED_MESSAGE } from '@tinfoil/chat-ui/free-plan'

// What an upload refusal tells the user. A document the harness could not
// convert carries the document service's own explanation as its message.
export function uploadErrorMessage(
  error: unknown,
  fallback = 'Failed to process document',
): string {
  if (error instanceof HarnessError) {
    const { code, kind, retryAfter, upstreamCode } = error.detail
    if (code === ERROR_CODES.rateLimited) {
      const subject = upstreamCode?.startsWith('document_')
        ? 'The document service is busy.'
        : 'Too many requests right now.'
      const wait = retryAfter
        ? `in ${retryAfter} second${retryAfter === 1 ? '' : 's'}`
        : 'in a moment'
      return `${subject} Try again ${wait}.`
    }
    if (code === ERROR_CODES.quotaExhausted)
      return kind === QUOTA_KINDS.credits
        ? `${API_CREDITS_RAN_OUT}. ${API_CREDITS_RAN_OUT_SUGGESTION}`
        : kind === 'hourly'
          ? `You've reached your ${usageLimit(error.detail.rateLimit?.windowHours)}.`
          : kind === QUOTA_KINDS.freeDaily
            ? FREE_MESSAGES_USED_MESSAGE
            : DAILY_RATE_LIMIT_MESSAGE
    return error.message || fallback
  }
  return error instanceof Error && error.message ? error.message : fallback
}
