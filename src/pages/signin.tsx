'use client'

import { LegalConsent } from '@/components/legal-consent'
import { Logo } from '@/components/logo'
import { Button } from '@/components/ui/button'
import { getClerkErrorMessage, hasClerkErrorCode } from '@/utils/clerk-errors'
import { logError } from '@/utils/error-handling'
import { sanitizeRelativeRedirect } from '@/utils/redirect-url'
import { useAuth, useClerk, useSignIn, useSignUp } from '@clerk/react'
import { isClerkAPIResponseError } from '@clerk/react/errors'
import { TfBuilding, TfCheckmarkCircle } from '@tinfoilsh/tinfoil-icons'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useEffect, useRef, useState } from 'react'
import { FaApple } from 'react-icons/fa'
import { FcGoogle } from 'react-icons/fc'
import { PiSpinner } from 'react-icons/pi'

const POST_AUTH_REDIRECT_URL = '/'
const SSO_CALLBACK_URL = '/sso-callback'
const SUPPORTED_MISSING_FIELDS = new Set([
  'first_name',
  'last_name',
  'legal_accepted',
])
const AUTH_ERROR_MESSAGE = 'Something went wrong. Please try again.'
const AUTH_LOADING_NOTICE_DELAY_MS = 15_000
const LEGAL_CONSENT_REQUIRED_MESSAGE =
  'Please confirm that you have read and agree to the Terms of Service and Privacy Policy.'
const UNSUPPORTED_REQUIREMENTS_MESSAGE =
  'Your account needs additional setup. Please contact support.'
const ENTERPRISE_SSO_STRATEGY = 'enterprise_sso'
const EMAIL_CODE_STRATEGY = 'email_code'
const IDENTIFIER_NOT_FOUND_ERROR_CODE = 'form_identifier_not_found'
const TRANSFERABLE_VERIFICATION_STATUS = 'transferable'
const SSO_UNAVAILABLE_MESSAGE =
  'Single sign-on is not set up for this email address.'
const SSO_INCOMPLETE_MESSAGE =
  'Single sign-on did not finish. Continue to try again.'
const SSO_PASSWORD_RESET_MESSAGE =
  'Your organization requires single sign-on, so this account has no password to reset. Sign in with SSO instead.'
const EMAIL_ADDRESS_FIELD = 'email_address'

type AuthMode = 'signin' | 'signup'
type AuthStep =
  | 'email'
  | 'sso'
  | 'sso-bypass'
  | 'code'
  | 'details'
  | 'reset-email'
  | 'reset-password'
type VerificationKind =
  'primary' | 'bypass' | 'signup' | 'mfa' | 'totp' | 'backup' | 'reset'
type PendingAction =
  | 'google'
  | 'apple'
  | 'sso'
  | 'email'
  | 'verify'
  | 'resend'
  | 'details'
  | 'reset'
  | null
type ActiveAuthAction = Exclude<PendingAction, null>

type SignInFinalizeParams = NonNullable<
  Parameters<ReturnType<typeof useSignIn>['signIn']['finalize']>[0]
>
type FinalizeNavigateParams = Parameters<
  NonNullable<SignInFinalizeParams['navigate']>
>[0]

type SignInPageProps = {
  initialMode?: AuthMode
}

function AuthLoading() {
  const [showRecovery, setShowRecovery] = useState(false)

  useEffect(() => {
    const timer = setTimeout(
      () => setShowRecovery(true),
      AUTH_LOADING_NOTICE_DELAY_MS,
    )
    return () => clearTimeout(timer)
  }, [])

  return (
    <main className="flex min-h-screen items-center justify-center bg-surface-chat-background px-6 font-aeonik">
      {showRecovery ? (
        <div className="max-w-sm space-y-4 text-center">
          <p role="alert" className="text-content-secondary">
            Sign-in is taking longer than expected. Reload the page to try
            again.
          </p>
          <Button onClick={() => window.location.reload()}>Reload page</Button>
          <Link
            href="/"
            className="block text-sm text-content-secondary underline"
          >
            Back to chat
          </Link>
        </div>
      ) : (
        <div role="status" aria-label="Loading sign-in">
          <PiSpinner className="h-6 w-6 animate-spin text-content-secondary" />
        </div>
      )}
    </main>
  )
}

export default function SignInPage({
  initialMode = 'signin',
}: SignInPageProps) {
  const router = useRouter()
  const clerk = useClerk()
  const { isLoaded: isAuthLoaded, isSignedIn } = useAuth()
  const { signIn, errors: signInErrors } = useSignIn()
  const { signUp, errors: signUpErrors } = useSignUp()
  const mode = initialMode
  const [isDarkMode, setIsDarkMode] = useState(false)
  const [step, setStep] = useState<AuthStep>('email')
  const [verificationKind, setVerificationKind] =
    useState<VerificationKind>('primary')
  const [emailAddress, setEmailAddress] = useState('')
  const [code, setCode] = useState('')
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [password, setPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [legalAccepted, setLegalAccepted] = useState(false)
  const [pendingAction, setPendingAction] = useState<PendingAction>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [emailMfaAvailable, setEmailMfaAvailable] = useState(false)
  const [backupCodeAvailable, setBackupCodeAvailable] = useState(false)
  const [ssoBypassEmailAddressId, setSsoBypassEmailAddressId] = useState<
    string | null
  >(null)
  const pendingRef = useRef(false)
  // Sending a bypass code goes around SignInFuture, so Clerk keeps the error
  // an earlier wrong code left until the next code is checked.
  const [codeErrorCleared, setCodeErrorCleared] = useState(false)

  useEffect(() => {
    const root = document.documentElement
    const update = () => setIsDarkMode(root.classList.contains('dark'))
    update()
    const observer = new MutationObserver(update)
    observer.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  // Optional relative return path (e.g. /signin?redirect_url=/some/page) so
  // entry points like the subscribe prompt can send users back where they
  // were after authenticating.
  const postAuthRedirectUrl =
    sanitizeRelativeRedirect(router.query.redirect_url) ??
    POST_AUTH_REDIRECT_URL

  // Carry the return path on the callback URL so resumed flows (MFA,
  // sign-up details) can restore it when they land back on /signin.
  const redirectCallbackUrl =
    postAuthRedirectUrl === POST_AUTH_REDIRECT_URL
      ? SSO_CALLBACK_URL
      : `${SSO_CALLBACK_URL}?redirect_url=${encodeURIComponent(postAuthRedirectUrl)}`

  useEffect(() => {
    if (!router.isReady || !isAuthLoaded || !isSignedIn) return
    void router.replace(postAuthRedirectUrl)
  }, [isAuthLoaded, isSignedIn, postAuthRedirectUrl, router])

  const navigateAfterAuth = async ({
    session,
    decorateUrl,
  }: FinalizeNavigateParams) => {
    if (session?.currentTask) {
      setErrorMessage(UNSUPPORTED_REQUIREMENTS_MESSAGE)
      return
    }

    const url = decorateUrl(postAuthRedirectUrl)
    if (url.startsWith('http')) {
      window.location.href = url
      return
    }

    await router.push(url)
  }

  const finalizeSignIn = async () => {
    const { error } = await signIn.finalize({ navigate: navigateAfterAuth })
    if (error) {
      setErrorMessage(getClerkErrorMessage(error, AUTH_ERROR_MESSAGE))
    }
  }

  const finalizeSignUp = async () => {
    const { error } = await signUp.finalize({ navigate: navigateAfterAuth })
    if (error) {
      setErrorMessage(getClerkErrorMessage(error, AUTH_ERROR_MESSAGE))
    }
  }

  // A sign-up whose details are complete can still need its email
  // confirmed, which the code step does.
  const needsSignUpEmailCode = () =>
    signUp.missingFields.length === 0 &&
    signUp.unverifiedFields.includes(EMAIL_ADDRESS_FIELD)

  const askForSignUpEmailCode = async () => {
    const { error } = await signUp.verifications.sendEmailCode()
    if (error) {
      setErrorMessage(getClerkErrorMessage(error, AUTH_ERROR_MESSAGE))
      return
    }
    if (signUp.emailAddress) setEmailAddress(signUp.emailAddress)
    setCode('')
    setVerificationKind('signup')
    setStep('code')
  }

  const showAdditionalRequirements = async () => {
    if (needsSignUpEmailCode()) {
      await askForSignUpEmailCode()
      return
    }

    const missingFields = signUp.missingFields
    if (missingFields.some((field) => !SUPPORTED_MISSING_FIELDS.has(field))) {
      setErrorMessage(UNSUPPORTED_REQUIREMENTS_MESSAGE)
      return
    }

    setStep('details')
  }

  const continueSignIn = async () => {
    if (signIn.status === 'complete') {
      await finalizeSignIn()
      return
    }

    if (
      signIn.status === 'needs_second_factor' ||
      signIn.status === 'needs_client_trust'
    ) {
      const hasTotp = signIn.supportedSecondFactors.some(
        (factor) => factor.strategy === 'totp',
      )
      const hasEmailCode = signIn.supportedSecondFactors.some(
        (factor) => factor.strategy === 'email_code',
      )
      const hasBackupCode = signIn.supportedSecondFactors.some(
        (factor) => factor.strategy === 'backup_code',
      )

      // Prefer the authenticator app when enrolled; it needs no send step.
      if (hasTotp) {
        setCode('')
        setEmailMfaAvailable(hasEmailCode)
        setBackupCodeAvailable(hasBackupCode)
        setVerificationKind('totp')
        setStep('code')
        return
      }

      if (!hasEmailCode && !hasBackupCode) {
        setErrorMessage(UNSUPPORTED_REQUIREMENTS_MESSAGE)
        return
      }

      if (!hasEmailCode) {
        setCode('')
        setBackupCodeAvailable(false)
        setVerificationKind('backup')
        setStep('code')
        return
      }

      const { error } = await signIn.mfa.sendEmailCode()
      if (error) {
        setErrorMessage(getClerkErrorMessage(error, AUTH_ERROR_MESSAGE))
        return
      }

      setCode('')
      setBackupCodeAvailable(hasBackupCode)
      setVerificationKind('mfa')
      setStep('code')
      return
    }

    setErrorMessage(UNSUPPORTED_REQUIREMENTS_MESSAGE)
  }

  const runAuthAction = async (
    pending: ActiveAuthAction,
    logMessage: string,
    action: string,
    operation: () => Promise<void>,
  ) => {
    // A second click can arrive before the disabled buttons render.
    if (pendingRef.current) return
    pendingRef.current = true
    setPendingAction(pending)
    setErrorMessage(null)

    try {
      await operation()
    } catch (error) {
      logError(logMessage, error, {
        component: 'SignInPage',
        action,
      })
      setErrorMessage(AUTH_ERROR_MESSAGE)
    } finally {
      pendingRef.current = false
      setPendingAction(null)
    }
  }

  const handleSocialSignIn = async (
    strategy: 'oauth_google' | 'oauth_apple',
  ) => {
    const provider = strategy === 'oauth_google' ? 'google' : 'apple'
    await runAuthAction(
      provider,
      'Could not start social sign-in',
      'handleSocialSignIn',
      async () => {
        const params = {
          strategy,
          redirectCallbackUrl,
          redirectUrl: postAuthRedirectUrl,
        }
        // An earlier email attempt leaves a sign-in or sign-up behind, which
        // sso() would continue instead of starting a new one, and for a
        // sign-in it then neither calls Clerk nor leaves the page.
        const { error } = await (mode === 'signup'
          ? signUp.reset().then(() => signUp.sso({ ...params, legalAccepted }))
          : signIn.reset().then(() => signIn.sso(params)))
        if (error) {
          setErrorMessage(getClerkErrorMessage(error, AUTH_ERROR_MESSAGE))
        }
      },
    )
  }

  const requiresEnterpriseSso = () =>
    signIn.supportedFirstFactors.some(
      (factor) => factor.strategy === ENTERPRISE_SSO_STRATEGY,
    )

  // Sends the current sign-in to its organization's identity provider.
  const redirectToIdentityProvider = async () => {
    const { error } = await signIn.sso({
      strategy: ENTERPRISE_SSO_STRATEGY,
      redirectCallbackUrl,
      redirectUrl: postAuthRedirectUrl,
    })
    if (error) {
      setErrorMessage(getClerkErrorMessage(error, AUTH_ERROR_MESSAGE))
    }
  }

  // An organization can let chosen members sign in with an email code when
  // its identity provider is unavailable. Clerk reports that factor apart
  // from the ones the sign-in supports, which only offer SSO.
  const findSsoBypassFactor = () => {
    for (const factor of signIn.ssoBypassFirstFactors) {
      if (factor.strategy === EMAIL_CODE_STRATEGY) return factor
    }
    return null
  }

  // Shows the choice between the identity provider and an emailed code. A
  // sign-in that came back from Google or Apple names no identifier, so the
  // address the code goes to comes from the bypass factor.
  const offerSsoBypass = (
    factor: NonNullable<ReturnType<typeof findSsoBypassFactor>>,
  ) => {
    setEmailAddress(
      (current) => current || signIn.identifier || factor.safeIdentifier,
    )
    setSsoBypassEmailAddressId(factor.emailAddressId)
    setStep('sso-bypass')
  }

  // Sends the current sign-in to its organization's identity provider, or
  // offers an account allowed to bypass SSO the choice first.
  const continueWithEnterpriseSso = async () => {
    const bypassFactor = findSsoBypassFactor()
    if (!bypassFactor) {
      await redirectToIdentityProvider()
      return
    }
    offerSsoBypass(bypassFactor)
  }

  // SignInFuture's emailCode.sendCode() only accepts an email address ID
  // among the factors the sign-in supports, which leave out the bypass
  // factor, so the code is requested through the sign-in resource itself,
  // as Clerk's own sign-in component does.
  const sendSsoBypassCode = async () => {
    const resource = clerk.client?.signIn
    if (!resource || !ssoBypassEmailAddressId) {
      throw new Error('There is no sign-in that can bypass SSO')
    }
    try {
      await resource.prepareFirstFactor({
        strategy: EMAIL_CODE_STRATEGY,
        emailAddressId: ssoBypassEmailAddressId,
      })
      setCodeErrorCleared(true)
      return { error: null }
    } catch (error) {
      if (isClerkAPIResponseError(error)) return { error }
      throw error
    }
  }

  // Starts a new sign-in for the email first: signIn.sso() would otherwise
  // reuse an earlier attempt made with a different email.
  const startEnterpriseSso = async () => {
    const { error } = await signIn.create({ identifier: emailAddress })
    if (error) return { started: false, error }
    if (!requiresEnterpriseSso()) return { started: false, error: null }
    await continueWithEnterpriseSso()
    return { started: true, error: null }
  }

  // Sends the current sign-up to its organization's identity provider.
  const redirectSignUpToIdentityProvider = async () => {
    const { error } = await signUp.sso({
      strategy: ENTERPRISE_SSO_STRATEGY,
      redirectCallbackUrl,
      redirectUrl: postAuthRedirectUrl,
    })
    if (error) {
      setErrorMessage(getClerkErrorMessage(error, AUTH_ERROR_MESSAGE))
    }
  }

  // An email without an account can still belong to an organization that
  // requires SSO, which Clerk reports on a sign-up for it.
  const startEnterpriseSsoSignUp = async () => {
    // The failed sign-in lookup would otherwise keep showing its own error
    // while the sign-up is checked or sent to the identity provider.
    await signIn.reset()
    const { error } = await signUp.create({ emailAddress })
    if (error) return { started: false, error }
    if (!signUp.missingFields.includes(ENTERPRISE_SSO_STRATEGY)) {
      // The sign-up only checked the email; leaving it open would carry it
      // into a later sign-up or social sign-in.
      await signUp.reset()
      return { started: false, error: null }
    }
    await redirectSignUpToIdentityProvider()
    return { started: true, error: null }
  }

  const handleSsoSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    await runAuthAction(
      'sso',
      'Could not start SSO sign-in',
      'handleSsoSubmit',
      async () => {
        let { started, error } = await startEnterpriseSso()
        if (
          error &&
          hasClerkErrorCode(error, IDENTIFIER_NOT_FOUND_ERROR_CODE)
        ) {
          ;({ started, error } = await startEnterpriseSsoSignUp())
        }
        if (started) return
        setErrorMessage(
          error
            ? getClerkErrorMessage(error, AUTH_ERROR_MESSAGE)
            : SSO_UNAVAILABLE_MESSAGE,
        )
      },
    )
  }

  const handleContinueWithSso = async () => {
    await runAuthAction(
      'sso',
      'Could not start SSO sign-in',
      'handleContinueWithSso',
      redirectToIdentityProvider,
    )
  }

  const handleSsoBypass = async () => {
    await runAuthAction(
      'resend',
      'Could not send sign-in code',
      'handleSsoBypass',
      async () => {
        const { error } = await sendSsoBypassCode()
        if (error) {
          setErrorMessage(getClerkErrorMessage(error, AUTH_ERROR_MESSAGE))
          return
        }
        setCode('')
        setVerificationKind('bypass')
        setStep('code')
      },
    )
  }

  const handleEmailSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (mode === 'signup' && !legalAccepted) {
      setErrorMessage(LEGAL_CONSENT_REQUIRED_MESSAGE)
      return
    }
    await runAuthAction(
      'email',
      mode === 'signup' ? 'Could not create account' : 'Could not sign in',
      'handleEmailSubmit',
      async () => {
        if (mode === 'signup') {
          // The sign-up is created without the password first so that an
          // email whose organization requires SSO never has one sent for it.
          const { error: createError } = await signUp.create({
            emailAddress,
            firstName: firstName || undefined,
            lastName: lastName || undefined,
            legalAccepted,
          })
          if (createError) {
            setErrorMessage(
              getClerkErrorMessage(createError, AUTH_ERROR_MESSAGE),
            )
            return
          }
          if (signUp.missingFields.includes(ENTERPRISE_SSO_STRATEGY)) {
            await redirectSignUpToIdentityProvider()
            return
          }

          const { error } = await signUp.password({ emailAddress, password })
          if (error) {
            setErrorMessage(getClerkErrorMessage(error, AUTH_ERROR_MESSAGE))
            return
          }

          if (signUp.status === 'complete') {
            await finalizeSignUp()
            return
          }

          if (signUp.missingFields.includes(ENTERPRISE_SSO_STRATEGY)) {
            await redirectSignUpToIdentityProvider()
            return
          }

          if (signUp.unverifiedFields.includes('email_address')) {
            setVerificationKind('signup')
            setCode('')
            setStep('code')
            const { error: sendError } =
              await signUp.verifications.sendEmailCode()
            if (sendError) {
              setErrorMessage(
                getClerkErrorMessage(sendError, AUTH_ERROR_MESSAGE),
              )
              return
            }
            return
          }

          if (signUp.status === 'missing_requirements') {
            await showAdditionalRequirements()
            return
          }

          setErrorMessage(AUTH_ERROR_MESSAGE)
          return
        }

        // The email is looked up first so that an account whose organization
        // requires SSO never has a password sent for it.
        const { started, error: lookupError } = await startEnterpriseSso()
        if (started) return
        if (lookupError) {
          if (hasClerkErrorCode(lookupError, IDENTIFIER_NOT_FOUND_ERROR_CODE)) {
            const signUpCheck = await startEnterpriseSsoSignUp()
            if (signUpCheck.started) return
            setErrorMessage(
              getClerkErrorMessage(
                signUpCheck.error ?? lookupError,
                AUTH_ERROR_MESSAGE,
              ),
            )
            return
          }
          setErrorMessage(getClerkErrorMessage(lookupError, AUTH_ERROR_MESSAGE))
          return
        }

        // Without an identifier, Clerk submits the password for the email
        // the sign-in already looked up.
        const { error } = await signIn.password({ password })
        if (error) {
          setErrorMessage(getClerkErrorMessage(error, AUTH_ERROR_MESSAGE))
          return
        }

        await continueSignIn()
      },
    )
  }

  const verifyCode = () => {
    switch (verificationKind) {
      case 'signup':
        return signUp.verifications.verifyEmailCode({ code })
      case 'reset':
        return signIn.resetPasswordEmailCode.verifyCode({ code })
      case 'primary':
      case 'bypass':
        return signIn.emailCode.verifyCode({ code })
      case 'mfa':
        return signIn.mfa.verifyEmailCode({ code })
      case 'backup':
        return signIn.mfa.verifyBackupCode({ code })
      case 'totp':
        return signIn.mfa.verifyTOTP({ code })
    }
  }

  const resendCode = () => {
    switch (verificationKind) {
      case 'signup':
        return signUp.verifications.sendEmailCode()
      case 'reset':
        return signIn.resetPasswordEmailCode.sendCode()
      case 'primary':
        return signIn.emailCode.sendCode()
      case 'bypass':
        return sendSsoBypassCode()
      case 'mfa':
        return signIn.mfa.sendEmailCode()
      case 'backup':
      case 'totp':
        throw new Error('This verification strategy does not send codes')
    }
  }

  const handleCodeSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    await runAuthAction(
      'verify',
      'Could not verify sign-in code',
      'handleCodeSubmit',
      async () => {
        setCodeErrorCleared(false)
        const { error } = await verifyCode()

        if (error) {
          setErrorMessage(getClerkErrorMessage(error, AUTH_ERROR_MESSAGE))
          return
        }

        if (verificationKind === 'signup') {
          if (signUp.status === 'complete') {
            await finalizeSignUp()
          } else if (signUp.status === 'missing_requirements') {
            await showAdditionalRequirements()
          } else {
            setErrorMessage(UNSUPPORTED_REQUIREMENTS_MESSAGE)
          }
          return
        }

        if (verificationKind === 'reset') {
          if (signIn.status === 'needs_new_password') {
            setCode('')
            setStep('reset-password')
          } else {
            setErrorMessage(AUTH_ERROR_MESSAGE)
          }
          return
        }

        await continueSignIn()
      },
    )
  }

  const handleResendCode = async () => {
    await runAuthAction(
      'resend',
      'Could not resend sign-in code',
      'handleResendCode',
      async () => {
        const { error } = await resendCode()
        if (error) {
          setErrorMessage(getClerkErrorMessage(error, AUTH_ERROR_MESSAGE))
        }
      },
    )
  }

  const handleUseEmailMfa = async () => {
    await runAuthAction(
      'resend',
      'Could not send sign-in code',
      'handleUseEmailMfa',
      async () => {
        const { error } = await signIn.mfa.sendEmailCode()
        if (error) {
          setErrorMessage(getClerkErrorMessage(error, AUTH_ERROR_MESSAGE))
          return
        }
        setCode('')
        setVerificationKind('mfa')
      },
    )
  }

  const handleUseBackupCode = () => {
    setErrorMessage(null)
    setCode('')
    setVerificationKind('backup')
  }

  const handleDetailsSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (signUp.missingFields.includes('legal_accepted') && !legalAccepted) {
      setErrorMessage(LEGAL_CONSENT_REQUIRED_MESSAGE)
      return
    }
    await runAuthAction(
      'details',
      'Could not complete sign-up',
      'handleDetailsSubmit',
      async () => {
        const { error } = await signUp.update({
          firstName: signUp.missingFields.includes('first_name')
            ? firstName
            : undefined,
          lastName: signUp.missingFields.includes('last_name')
            ? lastName
            : undefined,
          legalAccepted: signUp.missingFields.includes('legal_accepted')
            ? legalAccepted
            : undefined,
        })
        if (error) {
          setErrorMessage(getClerkErrorMessage(error, AUTH_ERROR_MESSAGE))
          return
        }

        if (signUp.status === 'complete') {
          await finalizeSignUp()
          return
        }

        if (needsSignUpEmailCode()) {
          await askForSignUpEmailCode()
          return
        }

        setErrorMessage(UNSUPPORTED_REQUIREMENTS_MESSAGE)
      },
    )
  }

  const handleResetEmailSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    await runAuthAction(
      'reset',
      'Could not send password reset code',
      'handleResetEmailSubmit',
      async () => {
        const { error: createError } = await signIn.create({
          identifier: emailAddress,
        })
        if (createError) {
          setErrorMessage(getClerkErrorMessage(createError, AUTH_ERROR_MESSAGE))
          return
        }
        if (requiresEnterpriseSso()) {
          setErrorMessage(SSO_PASSWORD_RESET_MESSAGE)
          return
        }

        const { error: sendError } =
          await signIn.resetPasswordEmailCode.sendCode()
        if (sendError) {
          setErrorMessage(getClerkErrorMessage(sendError, AUTH_ERROR_MESSAGE))
          return
        }

        setCode('')
        setVerificationKind('reset')
        setStep('code')
      },
    )
  }

  const handleNewPasswordSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    await runAuthAction(
      'reset',
      'Could not reset password',
      'handleNewPasswordSubmit',
      async () => {
        const { error } = await signIn.resetPasswordEmailCode.submitPassword({
          password: newPassword,
          signOutOfOtherSessions: true,
        })
        if (error) {
          setErrorMessage(getClerkErrorMessage(error, AUTH_ERROR_MESSAGE))
          return
        }

        await continueSignIn()
      },
    )
  }

  const landingAttemptCheckedRef = useRef(false)
  useEffect(() => {
    if (!router.isReady || !clerk.loaded || landingAttemptCheckedRef.current) {
      return
    }

    landingAttemptCheckedRef.current = true
    if (router.query.resume === '1') return

    if (signUp.id) {
      void signUp.reset()
    }
    if (signIn.id) {
      void signIn.reset()
    }
  }, [
    clerk.loaded,
    mode,
    router.isReady,
    router.query.resume,
    signIn,
    signIn.id,
    signUp,
    signUp.id,
  ])

  // Social sign-ins that still need MFA, client trust, or sign-up details
  // come back from the SSO callback with ?resume=1 — pick the flow back up
  // instead of dropping the user on the blank email form.
  const resumeAttemptedRef = useRef(false)
  useEffect(() => {
    if (!router.isReady || !clerk.loaded || router.query.resume !== '1') return
    if (resumeAttemptedRef.current) return

    if (
      signIn.status === 'needs_second_factor' ||
      signIn.status === 'needs_client_trust'
    ) {
      resumeAttemptedRef.current = true
      if (signIn.identifier) {
        setEmailAddress(signIn.identifier)
      }
      void runAuthAction(
        'verify',
        'Could not resume social sign-in',
        'resumeSsoSignIn',
        continueSignIn,
      )
      return
    }

    // Clerk asks for a new password when the old one turned up in a breach.
    if (signIn.status === 'needs_new_password') {
      resumeAttemptedRef.current = true
      setStep('reset-password')
      return
    }

    // A transferable verification carries an error that only says which
    // flow continues the attempt, so it is not a failure.
    const isTransferable = (verification: { status: string | null }) =>
      verification.status === TRANSFERABLE_VERIFICATION_STATUS

    // A failed attempt is shown rather than continued another way or sent
    // back to the provider that refused it.
    const failedVerification = [
      signIn.firstFactorVerification,
      signUp.verifications.externalAccount,
    ].find(
      (verification) => verification.error && !isTransferable(verification),
    )
    if (failedVerification?.error) {
      resumeAttemptedRef.current = true
      // A member allowed to bypass SSO can still get in while their
      // identity provider fails.
      const bypassFactor =
        failedVerification === signIn.firstFactorVerification &&
        requiresEnterpriseSso()
          ? findSsoBypassFactor()
          : null
      if (bypassFactor) {
        offerSsoBypass(bypassFactor)
      }
      setErrorMessage(
        getClerkErrorMessage(failedVerification.error, AUTH_ERROR_MESSAGE),
      )
      return
    }

    // A sign-in handed over to a sign-up is continued there instead.
    if (
      signIn.status === 'needs_first_factor' &&
      !isTransferable(signIn.firstFactorVerification)
    ) {
      resumeAttemptedRef.current = true
      if (signIn.identifier) {
        setEmailAddress(signIn.identifier)
      }
      const hasEmailCode = signIn.supportedFirstFactors.some(
        (factor) => factor.strategy === 'email_code',
      )
      if (!hasEmailCode) {
        if (!requiresEnterpriseSso()) {
          setErrorMessage(UNSUPPORTED_REQUIREMENTS_MESSAGE)
        } else if (
          signIn.firstFactorVerification.strategy === ENTERPRISE_SSO_STRATEGY
        ) {
          // Back from the identity provider without a result: sending the
          // user straight back to it could repeat forever.
          const bypassFactor = findSsoBypassFactor()
          if (bypassFactor) {
            offerSsoBypass(bypassFactor)
          } else {
            setStep('sso')
          }
          setErrorMessage(SSO_INCOMPLETE_MESSAGE)
        } else {
          void runAuthAction(
            'sso',
            'Could not continue SSO sign-in',
            'resumeEnterpriseSso',
            continueWithEnterpriseSso,
          )
        }
        return
      }
      void runAuthAction(
        'email',
        'Could not resume social sign-in',
        'resumeSsoFirstFactor',
        async () => {
          const { error } = await signIn.emailCode.sendCode()
          if (error) {
            setErrorMessage(getClerkErrorMessage(error, AUTH_ERROR_MESSAGE))
            return
          }
          setVerificationKind('primary')
          setStep('code')
        },
      )
      return
    }

    // Clerk reports missing requirements for a sign-up that was never
    // started, so only one with an ID is resumed.
    if (signUp.id && signUp.status === 'missing_requirements') {
      resumeAttemptedRef.current = true
      if (signUp.missingFields.includes(ENTERPRISE_SSO_STRATEGY)) {
        void runAuthAction(
          'sso',
          'Could not continue SSO sign-up',
          'resumeEnterpriseSsoSignUp',
          redirectSignUpToIdentityProvider,
        )
        return
      }
      void runAuthAction(
        'details',
        'Could not resume social sign-up',
        'resumeSsoSignUp',
        showAdditionalRequirements,
      )
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clerk.loaded, router.isReady, router.query.resume, signIn, signUp])

  // Field errors live on the sign-in attempt, so a new step starts a new one
  // rather than showing the previous step's error.
  const switchStep = (next: AuthStep) => {
    setErrorMessage(null)
    void signIn.reset()
    setStep(next)
  }

  const startOver = () => {
    signIn.reset()
    signUp.reset()
    setCode('')
    setPassword('')
    setNewPassword('')
    setLegalAccepted(false)
    setErrorMessage(null)
    setVerificationKind('primary')
    setEmailMfaAvailable(false)
    setBackupCodeAvailable(false)
    setSsoBypassEmailAddressId(null)
    setCodeErrorCleared(false)
    setStep('email')
  }

  const isPending = pendingAction !== null
  const codeFieldError = codeErrorCleared ? undefined : signInErrors.fields.code

  if (!isAuthLoaded) return <AuthLoading />

  if (isSignedIn) {
    return (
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
            className="rounded-lg border border-highlight/30 bg-primary/10 p-4"
          >
            <div className="flex items-center gap-3 text-sm font-medium text-content-primary">
              <TfCheckmarkCircle
                className="h-5 w-5 shrink-0 text-highlight"
                aria-hidden="true"
              />
              You’re signed in
            </div>
            <div className="mt-2 flex items-center gap-2 pl-8 text-sm text-content-secondary">
              <PiSpinner
                className="h-3.5 w-3.5 animate-spin text-highlight"
                aria-hidden="true"
              />
              Taking you to Tinfoil Chat...
            </div>
          </div>

          <Link
            href={postAuthRedirectUrl}
            className="mx-auto mt-6 block w-fit text-sm text-content-secondary transition-colors hover:text-content-primary"
          >
            Continue
          </Link>
        </section>
      </main>
    )
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-surface-chat-background px-6 py-16 font-aeonik">
      <section className="w-full max-w-sm font-aeonik">
        <Link
          href="/"
          aria-label="Back to chat"
          className="mx-auto mb-10 block w-fit transition-opacity hover:opacity-70"
        >
          <Logo dark={isDarkMode} className="h-9 w-auto" />
        </Link>

        <div className="mb-8">
          <h1 className="text-2xl font-medium leading-tight text-content-primary">
            {step === 'email'
              ? mode === 'signup'
                ? 'Create your account'
                : 'Welcome back'
              : step === 'sso' || step === 'sso-bypass'
                ? 'Continue with SSO'
                : step === 'details'
                  ? 'Complete your account'
                  : step === 'reset-email'
                    ? 'Reset your password'
                    : step === 'reset-password'
                      ? 'Choose a new password'
                      : verificationKind === 'backup'
                        ? 'Use a recovery code'
                        : verificationKind === 'totp'
                          ? 'Two-step verification'
                          : verificationKind === 'signup'
                            ? 'Verify your email'
                            : 'Check your email'}
          </h1>
          <p className="mt-1 text-lg leading-tight text-content-muted">
            {step === 'email'
              ? mode === 'signup'
                ? 'Sign up with Google, Apple, or email'
                : 'Sign in with Google, Apple, or email'
              : step === 'sso'
                ? 'Enter your work email to continue'
                : step === 'sso-bypass'
                  ? 'Your organization requires single sign-on'
                  : step === 'details'
                    ? 'Complete the required information below'
                    : step === 'reset-email'
                      ? 'Enter the email address for your account'
                      : step === 'reset-password'
                        ? 'Use a strong password you do not use elsewhere'
                        : verificationKind === 'backup'
                          ? 'Enter one of your saved recovery codes'
                          : verificationKind === 'totp'
                            ? 'Enter the code from your authenticator app'
                            : verificationKind === 'signup'
                              ? `Enter the verification code for ${emailAddress}`
                              : `We sent a verification code to ${emailAddress}`}
          </p>
        </div>

        {step === 'email' && (
          <>
            <div className="space-y-3">
              <Button
                type="button"
                variant="landingOutline"
                size="landing"
                disabled={isPending}
                onClick={() => handleSocialSignIn('oauth_google')}
                className="w-full"
              >
                {pendingAction === 'google' ? (
                  <PiSpinner
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <FcGoogle className="h-4 w-4" aria-hidden="true" />
                )}
                Continue with Google
              </Button>
              <Button
                type="button"
                variant="landingOutline"
                size="landing"
                disabled={isPending}
                onClick={() => handleSocialSignIn('oauth_apple')}
                className="w-full"
              >
                {pendingAction === 'apple' ? (
                  <PiSpinner
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <FaApple className="h-4 w-4" aria-hidden="true" />
                )}
                Continue with Apple
              </Button>
              <Button
                type="button"
                variant="landingOutline"
                size="landing"
                disabled={isPending}
                onClick={() => switchStep('sso')}
                className="w-full"
              >
                {pendingAction === 'sso' ? (
                  <PiSpinner
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <TfBuilding className="h-4 w-4" aria-hidden="true" />
                )}
                Continue with SSO
              </Button>
            </div>

            <div className="my-6 flex items-center gap-3">
              <div className="h-px flex-1 bg-border-subtle" />
              <span className="text-xs text-content-muted">or</span>
              <div className="h-px flex-1 bg-border-subtle" />
            </div>

            <form onSubmit={handleEmailSubmit} className="space-y-5">
              {mode === 'signup' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="first-name"
                      className="mb-2 block text-sm text-content-secondary"
                    >
                      First name
                    </label>
                    <input
                      id="first-name"
                      name="firstName"
                      type="text"
                      autoComplete="given-name"
                      required
                      value={firstName}
                      onChange={(event) => setFirstName(event.target.value)}
                      className="h-11 w-full rounded-lg border border-border-subtle bg-surface-chat px-3 text-sm text-content-primary outline-none transition-colors focus:border-border-strong"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="last-name"
                      className="mb-2 block text-sm text-content-secondary"
                    >
                      Last name
                    </label>
                    <input
                      id="last-name"
                      name="lastName"
                      type="text"
                      autoComplete="family-name"
                      required
                      value={lastName}
                      onChange={(event) => setLastName(event.target.value)}
                      className="h-11 w-full rounded-lg border border-border-subtle bg-surface-chat px-3 text-sm text-content-primary outline-none transition-colors focus:border-border-strong"
                    />
                  </div>
                </div>
              )}
              <div>
                <label
                  htmlFor="email"
                  className="mb-2 block text-sm text-content-secondary"
                >
                  Email
                </label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={emailAddress}
                  onChange={(event) => setEmailAddress(event.target.value)}
                  placeholder="you@example.com"
                  aria-describedby={
                    errorMessage || signInErrors.fields.identifier
                      ? 'auth-error'
                      : undefined
                  }
                  className="h-11 w-full rounded-lg border border-border-subtle bg-surface-chat px-3 text-sm text-content-primary outline-none transition-colors placeholder:text-content-muted focus:border-border-strong"
                />
              </div>
              <div>
                <label
                  htmlFor="password"
                  className="mb-2 block text-sm text-content-secondary"
                >
                  Password
                </label>
                <input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete={
                    mode === 'signup' ? 'new-password' : 'current-password'
                  }
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="h-11 w-full rounded-lg border border-border-subtle bg-surface-chat px-3 text-sm text-content-primary outline-none transition-colors focus:border-border-strong"
                />
              </div>
              {mode === 'signup' && (
                <LegalConsent
                  checked={legalAccepted}
                  disabled={isPending}
                  onChange={setLegalAccepted}
                />
              )}
              <Button
                type="submit"
                variant="solid"
                size="landing"
                chevron
                disabled={isPending || (mode === 'signup' && !legalAccepted)}
                className="w-full"
              >
                {pendingAction === 'email' && (
                  <PiSpinner
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                )}
                {mode === 'signup' ? 'Create account' : 'Sign in'}
              </Button>
              {mode === 'signin' && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => switchStep('reset-email')}
                  className="mx-auto block text-sm text-content-secondary underline transition-colors hover:text-content-primary disabled:opacity-60"
                >
                  Forgot password?
                </button>
              )}
            </form>
            <p className="mt-6 text-center text-sm text-content-secondary">
              {mode === 'signup' ? 'Already signed up? ' : 'New to Tinfoil? '}
              <Link
                href={
                  mode === 'signup'
                    ? `/signin?redirect_url=${encodeURIComponent(postAuthRedirectUrl)}`
                    : `/signup?redirect_url=${encodeURIComponent(postAuthRedirectUrl)}`
                }
                className="underline hover:text-content-primary"
              >
                {mode === 'signup' ? 'Log in' : 'Create account'}
              </Link>
            </p>
          </>
        )}

        {step === 'sso' && (
          <form onSubmit={handleSsoSubmit} className="space-y-5">
            <div>
              <label
                htmlFor="sso-email"
                className="mb-2 block text-sm text-content-secondary"
              >
                Work email
              </label>
              <input
                id="sso-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                autoFocus
                value={emailAddress}
                onChange={(event) => setEmailAddress(event.target.value)}
                className="h-11 w-full rounded-lg border border-border-subtle bg-surface-chat px-3 text-sm text-content-primary outline-none transition-colors placeholder:text-content-muted focus:border-border-strong"
              />
            </div>
            <Button
              type="submit"
              variant="solid"
              size="landing"
              chevron
              disabled={isPending}
              className="w-full"
            >
              {pendingAction === 'sso' && (
                <PiSpinner
                  className="h-4 w-4 animate-spin"
                  aria-hidden="true"
                />
              )}
              Continue
            </Button>
            <button
              type="button"
              disabled={isPending}
              onClick={startOver}
              className="mx-auto block text-sm text-content-secondary transition-colors hover:text-content-primary disabled:opacity-60"
            >
              Use another method
            </button>
          </form>
        )}

        {step === 'sso-bypass' && (
          <div className="space-y-5">
            <Button
              type="button"
              variant="solid"
              size="landing"
              chevron
              disabled={isPending}
              onClick={handleContinueWithSso}
              className="w-full"
            >
              {pendingAction === 'sso' && (
                <PiSpinner
                  className="h-4 w-4 animate-spin"
                  aria-hidden="true"
                />
              )}
              Continue
            </Button>
            <div className="flex flex-wrap justify-center gap-4 text-sm">
              <button
                type="button"
                disabled={isPending}
                onClick={handleSsoBypass}
                className="text-content-secondary transition-colors hover:text-content-primary disabled:opacity-60"
              >
                {pendingAction === 'resend' ? 'Sending...' : "Can't use SSO?"}
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={startOver}
                className="text-content-secondary transition-colors hover:text-content-primary disabled:opacity-60"
              >
                Use another method
              </button>
            </div>
          </div>
        )}

        {step === 'code' && (
          <form onSubmit={handleCodeSubmit} className="space-y-5">
            {verificationKind === 'bypass' && (
              <p className="rounded-lg border border-highlight/30 bg-primary/10 p-4 text-sm text-content-secondary">
                Your organization requires single sign-on. Continuing without it
                is recorded.
              </p>
            )}
            <div>
              <label
                htmlFor="code"
                className="mb-2 block text-sm text-content-secondary"
              >
                {verificationKind === 'backup'
                  ? 'Recovery code'
                  : 'Verification code'}
              </label>
              <input
                id="code"
                name="code"
                type="text"
                inputMode={
                  verificationKind === 'backup' ? undefined : 'numeric'
                }
                autoComplete="one-time-code"
                required
                autoFocus
                value={code}
                onChange={(event) => setCode(event.target.value)}
                aria-describedby={
                  errorMessage || codeFieldError ? 'auth-error' : undefined
                }
                className="h-11 w-full rounded-lg border border-border-subtle bg-surface-chat px-3 text-sm tracking-[0.25em] text-content-primary outline-none transition-colors placeholder:text-content-muted focus:border-border-strong"
              />
            </div>
            <Button
              type="submit"
              variant="solid"
              size="landing"
              chevron
              disabled={isPending}
              className="w-full"
            >
              {pendingAction === 'verify' && (
                <PiSpinner
                  className="h-4 w-4 animate-spin"
                  aria-hidden="true"
                />
              )}
              Verify
            </Button>
            <div className="flex flex-wrap justify-center gap-4 text-sm">
              {verificationKind !== 'totp' && verificationKind !== 'backup' ? (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={handleResendCode}
                  className="text-content-secondary transition-colors hover:text-content-primary disabled:opacity-60"
                >
                  {pendingAction === 'resend' ? 'Sending...' : 'Resend code'}
                </button>
              ) : (
                emailMfaAvailable && (
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={handleUseEmailMfa}
                    className="text-content-secondary transition-colors hover:text-content-primary disabled:opacity-60"
                  >
                    {pendingAction === 'resend'
                      ? 'Sending...'
                      : 'Email me a code instead'}
                  </button>
                )
              )}
              {backupCodeAvailable && verificationKind !== 'backup' && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={handleUseBackupCode}
                  className="text-content-secondary transition-colors hover:text-content-primary disabled:opacity-60"
                >
                  Use a recovery code
                </button>
              )}
              <button
                type="button"
                disabled={isPending}
                onClick={startOver}
                className="text-content-secondary transition-colors hover:text-content-primary disabled:opacity-60"
              >
                Use another email
              </button>
            </div>
          </form>
        )}

        {step === 'reset-email' && (
          <form onSubmit={handleResetEmailSubmit} className="space-y-5">
            <div>
              <label
                htmlFor="reset-email"
                className="mb-2 block text-sm text-content-secondary"
              >
                Email
              </label>
              <input
                id="reset-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                autoFocus
                value={emailAddress}
                onChange={(event) => setEmailAddress(event.target.value)}
                className="h-11 w-full rounded-lg border border-border-subtle bg-surface-chat px-3 text-sm text-content-primary outline-none transition-colors placeholder:text-content-muted focus:border-border-strong"
              />
            </div>
            <Button
              type="submit"
              variant="solid"
              size="landing"
              chevron
              disabled={isPending}
              className="w-full"
            >
              {pendingAction === 'reset' && (
                <PiSpinner
                  className="h-4 w-4 animate-spin"
                  aria-hidden="true"
                />
              )}
              Send reset code
            </Button>
            <button
              type="button"
              disabled={isPending}
              onClick={startOver}
              className="mx-auto block text-sm text-content-secondary transition-colors hover:text-content-primary disabled:opacity-60"
            >
              Back to log in
            </button>
          </form>
        )}

        {step === 'reset-password' && (
          <form onSubmit={handleNewPasswordSubmit} className="space-y-5">
            <div>
              <label
                htmlFor="new-password"
                className="mb-2 block text-sm text-content-secondary"
              >
                New password
              </label>
              <input
                id="new-password"
                name="newPassword"
                type="password"
                autoComplete="new-password"
                required
                autoFocus
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                className="h-11 w-full rounded-lg border border-border-subtle bg-surface-chat px-3 text-sm text-content-primary outline-none transition-colors focus:border-border-strong"
              />
            </div>
            <Button
              type="submit"
              variant="solid"
              size="landing"
              chevron
              disabled={isPending}
              className="w-full"
            >
              {pendingAction === 'reset' && (
                <PiSpinner
                  className="h-4 w-4 animate-spin"
                  aria-hidden="true"
                />
              )}
              Reset password
            </Button>
          </form>
        )}

        {step === 'details' && (
          <form onSubmit={handleDetailsSubmit} className="space-y-5">
            {signUp.missingFields.includes('first_name') && (
              <div>
                <label
                  htmlFor="first-name"
                  className="mb-2 block text-sm text-content-secondary"
                >
                  First name
                </label>
                <input
                  id="first-name"
                  name="firstName"
                  type="text"
                  autoComplete="given-name"
                  required
                  value={firstName}
                  onChange={(event) => setFirstName(event.target.value)}
                  className="h-11 w-full rounded-lg border border-border-subtle bg-surface-chat px-3 text-sm text-content-primary outline-none transition-colors focus:border-border-strong"
                />
              </div>
            )}
            {signUp.missingFields.includes('last_name') && (
              <div>
                <label
                  htmlFor="last-name"
                  className="mb-2 block text-sm text-content-secondary"
                >
                  Last name
                </label>
                <input
                  id="last-name"
                  name="lastName"
                  type="text"
                  autoComplete="family-name"
                  required
                  value={lastName}
                  onChange={(event) => setLastName(event.target.value)}
                  className="h-11 w-full rounded-lg border border-border-subtle bg-surface-chat px-3 text-sm text-content-primary outline-none transition-colors focus:border-border-strong"
                />
              </div>
            )}
            {signUp.missingFields.includes('legal_accepted') && (
              <LegalConsent
                checked={legalAccepted}
                disabled={isPending}
                onChange={setLegalAccepted}
              />
            )}
            <Button
              type="submit"
              variant="solid"
              size="landing"
              chevron
              disabled={
                isPending ||
                (signUp.missingFields.includes('legal_accepted') &&
                  !legalAccepted)
              }
              className="w-full"
            >
              {pendingAction === 'details' && (
                <PiSpinner
                  className="h-4 w-4 animate-spin"
                  aria-hidden="true"
                />
              )}
              Create account
            </Button>
          </form>
        )}

        {(errorMessage ||
          signInErrors.fields.identifier ||
          codeFieldError ||
          signUpErrors.fields.emailAddress ||
          signUpErrors.fields.password ||
          signUpErrors.fields.legalAccepted) && (
          <p
            id="auth-error"
            role="alert"
            className="mx-auto mt-4 w-full break-words rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-center text-sm leading-relaxed text-red-500"
          >
            {errorMessage ||
              signInErrors.fields.identifier?.longMessage ||
              codeFieldError?.longMessage ||
              signUpErrors.fields.emailAddress?.longMessage ||
              signUpErrors.fields.password?.longMessage ||
              signUpErrors.fields.legalAccepted?.longMessage}
          </p>
        )}

        <div id="clerk-captcha" />
      </section>
    </main>
  )
}
