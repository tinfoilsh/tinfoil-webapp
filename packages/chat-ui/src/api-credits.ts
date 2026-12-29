import type {
  CreditsOffer,
  CreditsReason,
} from '@tinfoil/chat-client/chat-credential'

// Where the owner of a workspace adds the API credits that pay for chat past
// the hourly limit.
export const API_CREDITS_URL = 'https://dash.tinfoil.sh/?tab=billing#credits'

export const USE_API_CREDITS = 'Use API credits'
export const DECLINE_API_CREDITS = 'Not now'
export const ADD_API_CREDITS = 'Add API credits'
export const API_CREDITS_TITLE =
  'Limit reached. Would you like to continue with API credits?'
export const CONTINUE_WITH_CREDITS = 'Continue'
export const API_CREDITS_RAN_OUT = 'API credits ran out'
export const API_CREDITS_RAN_OUT_SUGGESTION =
  'Add API credits, or wait for your usage limit to reset.'

const BALANCE_FORMAT = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
})

// The time the hourly limit resets, in the user's local time.
export const formatCreditsTime = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

// Whose API credits pay in a workspace: the user's own in the personal
// workspace, else its organization's, by name where it is known.
function payer(organization: { name: string } | null) {
  if (!organization) return 'your API credits'
  const name = organization.name.trim()
  return name ? `${name}'s API credits` : "the organization's API credits"
}

export const API_CREDITS_SETTING_LABEL = 'Use API credits past the usage limit'

// What the setting that keeps the choice to pay with API credits does.
export const apiCreditsSettingDetail = (
  organization: { name: string } | null,
) =>
  `We’ll ask before charging ${payer(organization)} at each usage limit. Continuing turns this on. Turn it off to stop using credits for the current limit.`

// What the user agrees to by keeping chatting with the API credits offered,
// which the account keeps until they turn it off.
export function apiCreditsTerms(
  offer: CreditsOffer,
  organization: { name: string } | null,
): string {
  const terms = `Until ${formatCreditsTime(offer.until)}, replies will be charged to ${payer(organization)} at API rates, including web search. Continuing turns on API credits for this workspace. We’ll ask again at the next limit.`
  return offer.balanceDollars === undefined
    ? terms
    : `${terms} Balance: ${BALANCE_FORMAT.format(offer.balanceDollars)}`
}

export const apiCreditsIndicator = (until: number) =>
  `Using API credits until ${formatCreditsTime(until)}`

// What the hourly limit's message adds when the owner cannot pay with API
// credits, where the user can put that right.
export function creditsUnavailableNote(
  reason: CreditsReason,
): { text: string; href?: string } | undefined {
  switch (reason) {
    case 'insufficient_credits':
      return {
        text: 'Add API credits to keep chatting now.',
        href: API_CREDITS_URL,
      }
    case 'spend_limit':
      return { text: 'Your API spend limit has been reached.' }
    default:
      return undefined
  }
}
