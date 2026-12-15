import { sanitizeRelativeRedirect } from '@/utils/redirect-url'
import { AuthenticateWithRedirectCallback } from '@clerk/react'
import { useRouter } from 'next/router'

const DEFAULT_REDIRECT_URL = '/'
const SIGNIN_RESUME_URL = '/signin?resume=1'

export default function SsoCallbackPage() {
  const router = useRouter()

  // Wait for the query string so a redirect_url carried on the callback
  // survives into the resumed sign-in flow.
  if (!router.isReady) return null

  const redirectUrl = sanitizeRelativeRedirect(router.query.redirect_url)
  const fallbackRedirectUrl = redirectUrl ?? DEFAULT_REDIRECT_URL
  const resumeUrl = redirectUrl
    ? `${SIGNIN_RESUME_URL}&redirect_url=${encodeURIComponent(redirectUrl)}`
    : SIGNIN_RESUME_URL

  return (
    <AuthenticateWithRedirectCallback
      signInUrl={resumeUrl}
      signUpUrl={resumeUrl}
      secondFactorUrl={resumeUrl}
      firstFactorUrl={resumeUrl}
      continueSignUpUrl={resumeUrl}
      signInFallbackRedirectUrl={fallbackRedirectUrl}
      signUpFallbackRedirectUrl={fallbackRedirectUrl}
      enterpriseConnectionsUrl={resumeUrl}
      verifyEmailAddressUrl={resumeUrl}
      verifyPhoneNumberUrl={resumeUrl}
      resetPasswordUrl={resumeUrl}
      signInProtectCheckUrl={resumeUrl}
      signUpProtectCheckUrl={resumeUrl}
    />
  )
}
