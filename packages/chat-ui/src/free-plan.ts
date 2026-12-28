import { ERROR_CODES } from '@tinfoil/chat-client/protocol'

export const FREE_DAILY_LIMIT_TITLE = 'Daily free limit reached'
export const FREE_PLAN_LIMIT_TITLE = 'Free plan limit'
export const FREE_MESSAGES_USED_MESSAGE = "You've used today's free messages."

// What the free daily limit tells the user, with the local time their free
// messages come back where it is known.
export const freeDailyLimitMessage = (resetLabel: string | null) =>
  `${FREE_MESSAGES_USED_MESSAGE} Upgrade to Premium to keep chatting, or come back ${resetLabel ? `after ${resetLabel}` : 'later'}.`

// What a limit of the free plan tells the user, by the code of the error it
// left. A chat too long for the free plan is told apart from a first message
// too long for it.
export function freePlanLimitMessage(
  code: string,
  hasEarlierMessages: boolean,
): string {
  switch (code) {
    case ERROR_CODES.contextTooLarge:
      return hasEarlierMessages
        ? 'This chat is too long for the free plan. Start a new chat to keep going for free.'
        : 'This message is too long for the free plan. Send a shorter message or a smaller file.'
    case ERROR_CODES.modelUnavailable:
      return 'This model needs Premium. Choose another model to keep going for free.'
    case ERROR_CODES.attachmentTooLarge:
      return 'This file is too large for the free plan. Remove it or choose a smaller file to keep going for free.'
    default:
      return 'This feature needs Premium. Start a new chat to keep going for free.'
  }
}
