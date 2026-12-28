import { Logo } from '@/components/logo'
import { sanitizeRelativeRedirect } from '@/utils/redirect-url'
import { AuthenticateWithRedirectCallback } from '@clerk/react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useEffect, useState } from 'react'
import { PiSpinner } from 'react-icons/pi'

const DEFAULT_REDIRECT_URL = '/'
const SIGNIN_RESUME_URL = '/signin?resume=1'

export default function SsoCallbackPage() {
  const router = useRouter()
  const [isDarkMode, setIsDarkMode] = useState(false)

  useEffect(() => {
    const root = document.documentElement
    const update = () => setIsDarkMode(root.classList.contains('dark'))
    update()
    const observer = new MutationObserver(update)
    observer.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  // Wait for the query string so a redirect_url carried on the callback
  // survives into the resumed sign-in flow.
  const redirectUrl = router.isReady
    ? sanitizeRelativeRedirect(router.query.redirect_url)
    : null
  const fallbackRedirectUrl = redirectUrl ?? DEFAULT_REDIRECT_URL
  const resumeUrl = redirectUrl
    ? `${SIGNIN_RESUME_URL}&redirect_url=${encodeURIComponent(redirectUrl)}`
    : SIGNIN_RESUME_URL

  return (
    <>
      <main className="flex min-h-screen items-center justify-center bg-surface-chat-background px-6 py-16 font-aeonik">
        <section className="w-full max-w-sm font-aeonik">
          <Link
            href="/"
            aria-label="Back to chat"
            className="mx-auto mb-10 block w-fit transition-opacity hover:opacity-70"
          >
            <Logo dark={isDarkMode} className="h-9 w-auto" />
          </Link>

          <div
            role="status"
            className="flex items-center gap-3 rounded-lg border border-highlight/30 bg-primary/10 p-4 text-sm font-medium text-content-primary"
          >
            <PiSpinner
              className="h-4 w-4 shrink-0 animate-spin text-highlight"
              aria-hidden="true"
            />
            Finishing sign-in...
          </div>
        </section>
      </main>

      {router.isReady && (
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
      )}
    </>
  )
}
