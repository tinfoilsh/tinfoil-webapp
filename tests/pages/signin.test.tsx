import SignInPage from '@/pages/signin'
import type { useSignIn } from '@clerk/react'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type FinalizeParams = NonNullable<
  Parameters<ReturnType<typeof useSignIn>['signIn']['finalize']>[0]
>
type NavigateContext = Parameters<NonNullable<FinalizeParams['navigate']>>[0]

function navigationSession(
  currentTask?: NavigateContext['session']['currentTask'],
): NavigateContext['session'] {
  const unexpected = (): never => {
    throw new Error('Unexpected session resource call')
  }
  const createdAt = new Date('2026-01-01T00:00:00Z')
  return {
    id: 'session-completed',
    pathRoot: '/sessions',
    status: currentTask ? 'pending' : 'active',
    createdAt,
    updatedAt: createdAt,
    lastActiveAt: createdAt,
    expireAt: new Date('2027-01-01T00:00:00Z'),
    abandonAt: new Date('2027-01-01T00:00:00Z'),
    factorVerificationAge: null,
    lastActiveToken: null,
    lastActiveOrganizationId: null,
    actor: null,
    agent: null,
    tasks: currentTask ? [currentTask] : [],
    currentTask,
    user: null,
    publicUserData: {
      firstName: 'New',
      lastName: 'Person',
      imageUrl: '',
      hasImage: false,
      identifier: 'person@example.com',
    },
    end: unexpected,
    remove: unexpected,
    touch: unexpected,
    getToken: unexpected,
    checkAuthorization: unexpected,
    clearCache: unexpected,
    reload: unexpected,
    startVerification: unexpected,
    prepareFirstFactorVerification: unexpected,
    attemptFirstFactorVerification: unexpected,
    prepareSecondFactorVerification: unexpected,
    attemptSecondFactorVerification: unexpected,
    verifyWithPasskey: unexpected,
    __internal_toSnapshot: unexpected,
    __internal_touch: unexpected,
  }
}

const auth = vi.hoisted(() => {
  const signIn = {
    id: undefined as string | undefined,
    status: 'needs_identifier',
    supportedSecondFactors: [] as Array<{ strategy: string }>,
    supportedFirstFactors: [] as Array<{ strategy: string }>,
    ssoBypassFirstFactors: [] as Array<{
      strategy: string
      emailAddressId: string
      safeIdentifier?: string
    }>,
    identifier: null as string | null,
    firstFactorVerification: {
      status: null as string | null,
      strategy: null as string | null,
      error: null as { code: string; longMessage: string } | null,
    },
    create: vi.fn(),
    password: vi.fn(),
    emailCode: {
      sendCode: vi.fn(),
      verifyCode: vi.fn(),
    },
    mfa: {
      sendEmailCode: vi.fn(),
      verifyEmailCode: vi.fn(),
      verifyTOTP: vi.fn(),
      verifyBackupCode: vi.fn(),
    },
    sso: vi.fn(),
    resetPasswordEmailCode: {
      sendCode: vi.fn(),
      verifyCode: vi.fn(),
      submitPassword: vi.fn(),
    },
    finalize:
      vi.fn<
        (
          params: FinalizeParams,
        ) => Promise<{ error: { longMessage: string } | null }>
      >(),
    reset: vi.fn(),
  }
  const signUp = {
    id: undefined as string | undefined,
    status: 'missing_requirements',
    emailAddress: null as string | null,
    missingFields: [] as string[],
    unverifiedFields: [] as string[],
    create: vi.fn(),
    update: vi.fn(),
    password: vi.fn(),
    sso: vi.fn(),
    verifications: {
      externalAccount: {
        status: null as string | null,
        error: null as { code: string; longMessage: string } | null,
      },
      sendEmailCode: vi.fn(),
      verifyEmailCode: vi.fn(),
    },
    finalize: vi.fn(),
    reset: vi.fn(),
  }
  const signInResource = {
    prepareFirstFactor: vi.fn(),
  }

  const router = {
    isReady: true,
    query: {} as Record<string, string | undefined>,
  }

  return {
    clerkLoaded: true,
    isAuthLoaded: true,
    isSignedIn: false,
    signIn,
    signUp,
    signInResource,
    router,
    routerPush: vi.fn(),
    routerReplace: vi.fn(),
    signInErrors: {} as Record<string, unknown>,
    signUpErrors: {} as Record<string, unknown>,
  }
})

vi.mock('@clerk/react', () => ({
  useAuth: () => ({
    isLoaded: auth.isAuthLoaded,
    isSignedIn: auth.isSignedIn,
  }),
  useClerk: () => ({
    loaded: auth.clerkLoaded,
    client: { signIn: auth.signInResource },
  }),
  useSignIn: () => ({
    signIn: auth.signIn,
    errors: { fields: auth.signInErrors },
    fetchStatus: 'idle',
  }),
  useSignUp: () => ({
    signUp: auth.signUp,
    errors: { fields: auth.signUpErrors },
    fetchStatus: 'idle',
  }),
}))

vi.mock('next/router', () => ({
  useRouter: () => ({
    push: auth.routerPush,
    replace: auth.routerReplace,
    ...auth.router,
  }),
}))

function renderAndSubmitPasswordSignIn(password = 'account password') {
  render(<SignInPage />)
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), {
    target: { value: 'person@example.com' },
  })
  fireEvent.change(screen.getByLabelText('Password'), {
    target: { value: password },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}

function renderAndSubmitWorkEmail(email = 'person@acme.example') {
  render(<SignInPage />)
  fireEvent.click(screen.getByRole('button', { name: 'Continue with SSO' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Work email' }), {
    target: { value: email },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
}

const ENTERPRISE_SSO_REDIRECT = {
  strategy: 'enterprise_sso',
  redirectCallbackUrl: '/sso-callback',
  redirectUrl: '/',
}

function renderAndSubmitPasswordSignUp() {
  render(<SignInPage initialMode="signup" />)
  fireEvent.change(screen.getByRole('textbox', { name: 'First name' }), {
    target: { value: 'New' },
  })
  fireEvent.change(screen.getByRole('textbox', { name: 'Last name' }), {
    target: { value: 'Person' },
  })
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), {
    target: { value: 'new@example.com' },
  })
  fireEvent.change(screen.getByLabelText('Password'), {
    target: { value: 'new account password' },
  })
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
}

describe('SignInPage', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    auth.clerkLoaded = true
    auth.isAuthLoaded = true
    auth.isSignedIn = false
    auth.router.isReady = true
    auth.router.query = {}
    auth.signIn.id = undefined
    auth.signIn.status = 'needs_identifier'
    auth.signIn.supportedSecondFactors = []
    auth.signIn.supportedFirstFactors = []
    auth.signIn.ssoBypassFirstFactors = []
    auth.signIn.identifier = null
    auth.signIn.firstFactorVerification.status = null
    auth.signIn.firstFactorVerification.strategy = null
    auth.signIn.firstFactorVerification.error = null
    auth.signUp.verifications.externalAccount.status = null
    auth.signUp.verifications.externalAccount.error = null
    auth.signUp.status = 'missing_requirements'
    auth.signUp.id = undefined
    auth.signUp.missingFields = []
    auth.signUp.unverifiedFields = []
    auth.signUp.emailAddress = null
    auth.signInErrors = {}
    auth.signUpErrors = {}
    auth.signIn.create.mockResolvedValue({ error: null })
    auth.signIn.password.mockResolvedValue({ error: null })
    auth.signIn.emailCode.sendCode.mockResolvedValue({ error: null })
    auth.signIn.emailCode.verifyCode.mockResolvedValue({ error: null })
    auth.signIn.mfa.sendEmailCode.mockResolvedValue({ error: null })
    auth.signIn.mfa.verifyEmailCode.mockResolvedValue({ error: null })
    auth.signIn.mfa.verifyTOTP.mockResolvedValue({ error: null })
    auth.signIn.mfa.verifyBackupCode.mockResolvedValue({ error: null })
    auth.signIn.sso.mockResolvedValue({ error: null })
    auth.signIn.resetPasswordEmailCode.sendCode.mockResolvedValue({
      error: null,
    })
    auth.signIn.resetPasswordEmailCode.verifyCode.mockResolvedValue({
      error: null,
    })
    auth.signIn.resetPasswordEmailCode.submitPassword.mockResolvedValue({
      error: null,
    })
    auth.signIn.finalize.mockResolvedValue({ error: null })
    auth.signIn.reset.mockResolvedValue({ error: null })
    auth.signInResource.prepareFirstFactor.mockResolvedValue({})
    auth.signUp.create.mockResolvedValue({ error: null })
    auth.signUp.update.mockResolvedValue({ error: null })
    auth.signUp.password.mockResolvedValue({ error: null })
    auth.signUp.sso.mockResolvedValue({ error: null })
    auth.signUp.verifications.sendEmailCode.mockResolvedValue({ error: null })
    auth.signUp.verifications.verifyEmailCode.mockResolvedValue({ error: null })
    auth.signUp.finalize.mockResolvedValue({ error: null })
    auth.signUp.reset.mockResolvedValue({ error: null })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('offers a manual reload when auth loading stalls', async () => {
    vi.useFakeTimers()
    auth.clerkLoaded = false
    auth.isAuthLoaded = false
    const reload = vi
      .spyOn(window.location, 'reload')
      .mockImplementation(() => {})
    const { container } = render(<SignInPage />)
    expect(container.querySelector('.animate-spin')).not.toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()

    const noticeDelay = 15_000
    await act(() => vi.advanceTimersByTimeAsync(noticeDelay - 1))
    expect(screen.queryByRole('alert')).toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(1))

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Sign-in is taking longer than expected',
    )
    expect(container.querySelector('.animate-spin')).toBeNull()
    expect(reload).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Reload page' }))
    expect(reload).toHaveBeenCalledTimes(1)
    expect(auth.signIn.create).not.toHaveBeenCalled()
    expect(auth.signUp.password).not.toHaveBeenCalled()
  })

  it.each([1_000, 120_000])(
    'shows the sign-in form when Clerk finishes loading after %i ms',
    async (loadingTime) => {
      vi.useFakeTimers()
      auth.clerkLoaded = false
      auth.isAuthLoaded = false
      const { rerender, unmount } = render(<SignInPage />)
      await act(() => vi.advanceTimersByTimeAsync(loadingTime))

      auth.clerkLoaded = true
      auth.isAuthLoaded = true
      rerender(<SignInPage />)
      expect(vi.getTimerCount()).toBe(0)
      const twoMinutes = 120_000
      await act(() => vi.advanceTimersByTimeAsync(twoMinutes))

      expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled()
      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Reload page' })).toBeNull()
      unmount()
      expect(vi.getTimerCount()).toBe(0)
    },
  )

  it.each(['returned', 'thrown'] as const)(
    'recovers a %s verification-email failure without creating another signup',
    async (failureType) => {
      auth.signUp.password.mockImplementation(async () => {
        auth.signUp.id = 'pending-sign-up'
        auth.signUp.unverifiedFields = ['email_address']
        return { error: null }
      })
      const rateLimitError = {
        code: 'too_many_requests',
        longMessage: 'Too many requests. Please try again later.',
      }
      if (failureType === 'returned') {
        auth.signUp.verifications.sendEmailCode.mockResolvedValueOnce({
          error: rateLimitError,
        })
      } else {
        auth.signUp.verifications.sendEmailCode.mockRejectedValueOnce(
          new TypeError('Network unavailable'),
        )
      }
      renderAndSubmitPasswordSignUp()

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(
        failureType === 'returned'
          ? rateLimitError.longMessage
          : 'Something went wrong. Please try again.',
      )
      expect(
        screen.getByRole('heading', { name: 'Verify your email' }),
      ).toBeVisible()
      expect(screen.queryByText(/We sent a verification code/)).toBeNull()
      expect(
        screen.queryByRole('button', { name: 'Create account' }),
      ).toBeNull()
      expect(auth.signUp.finalize).not.toHaveBeenCalled()

      auth.signUp.verifications.sendEmailCode.mockResolvedValueOnce({
        error: rateLimitError,
      })
      fireEvent.click(screen.getByRole('button', { name: 'Resend code' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(
        rateLimitError.longMessage,
      )
      expect(screen.getByRole('button', { name: 'Resend code' })).toBeEnabled()
      expect(auth.signUp.password).toHaveBeenCalledTimes(1)

      fireEvent.click(screen.getByRole('button', { name: 'Resend code' }))
      await waitFor(() => {
        expect(auth.signUp.verifications.sendEmailCode).toHaveBeenCalledTimes(3)
        expect(screen.getByRole('button', { name: 'Verify' })).toBeEnabled()
      })
      expect(screen.queryByRole('alert')).toBeNull()
      expect(auth.signUp.password).toHaveBeenCalledTimes(1)
      expect(auth.signUp.reset).not.toHaveBeenCalled()

      auth.signUp.verifications.verifyEmailCode.mockImplementation(async () => {
        auth.signUp.status = 'complete'
        auth.signUp.unverifiedFields = []
        return { error: null }
      })
      fireEvent.change(
        screen.getByRole('textbox', { name: 'Verification code' }),
        {
          target: { value: '654321' },
        },
      )
      fireEvent.click(screen.getByRole('button', { name: 'Verify' }))
      await waitFor(() => expect(auth.signUp.finalize).toHaveBeenCalledTimes(1))
      expect(auth.signUp.verifications.verifyEmailCode).toHaveBeenCalledWith({
        code: '654321',
      })
    },
  )

  it('redirects an already signed-in user to the requested page', async () => {
    auth.isAuthLoaded = true
    auth.isSignedIn = true
    auth.router.query = { redirect_url: '/project/example' }

    render(<SignInPage />)

    const status = within(screen.getByRole('main')).getByRole('status', {
      hidden: false,
    })
    expect(status).toBeVisible()
    expect(status.querySelector('svg.animate-spin')).toHaveAttribute(
      'aria-hidden',
      'true',
    )
    expect(
      screen.getByRole('link', { name: 'Back to chat' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Continue' })).toHaveAttribute(
      'href',
      '/project/example',
    )

    await waitFor(() => {
      expect(auth.routerReplace).toHaveBeenCalledWith('/project/example')
    })
  })

  it('clears an abandoned sign-in attempt on a fresh landing', async () => {
    auth.signIn.id = 'stale_sign_in'

    render(<SignInPage />)

    await waitFor(() => {
      expect(auth.signIn.reset).toHaveBeenCalledTimes(1)
    })
  })

  it('preserves a sign-in attempt resumed from the OAuth callback', () => {
    auth.router.query = { resume: '1' }
    auth.signIn.id = 'resumed_sign_in'

    render(<SignInPage />)

    expect(auth.signIn.reset).not.toHaveBeenCalled()
  })

  it('does not reset a sign-in attempt started after landing', () => {
    const { rerender } = render(<SignInPage />)

    auth.signIn.id = 'new_sign_in'
    rerender(<SignInPage />)

    expect(auth.signIn.reset).not.toHaveBeenCalled()
  })

  it('clears an abandoned sign-up attempt on a fresh signup landing', async () => {
    auth.signUp.id = 'stale_sign_up'

    render(<SignInPage initialMode="signup" />)

    await waitFor(() => {
      expect(auth.signUp.reset).toHaveBeenCalledTimes(1)
    })
  })

  it.each([
    { page: 'sign-in', initialMode: 'signin' as const },
    { page: 'sign-up', initialMode: 'signup' as const },
  ])(
    'clears both abandoned attempts on a fresh $page landing',
    async ({ initialMode }) => {
      auth.signIn.id = 'stale_sign_in'
      auth.signUp.id = 'stale_sign_up'

      render(<SignInPage initialMode={initialMode} />)

      await waitFor(() => {
        expect(auth.signIn.reset).toHaveBeenCalledTimes(1)
        expect(auth.signUp.reset).toHaveBeenCalledTimes(1)
      })
    },
  )

  it.each([
    { button: 'Continue with SSO', heading: 'Continue with SSO' },
    { button: 'Forgot password?', heading: 'Reset your password' },
  ])(
    'does not carry an email error into $heading',
    async ({ button, heading }) => {
      auth.signIn.create.mockImplementation(async () => {
        auth.signInErrors = {
          identifier: { longMessage: "Couldn't find your account." },
        }
        return {
          error: {
            errors: [
              {
                code: 'form_password_incorrect',
                longMessage: "Couldn't find your account.",
              },
            ],
          },
        }
      })
      auth.signIn.reset.mockImplementation(async () => {
        auth.signInErrors = {}
        return { error: null }
      })
      renderAndSubmitPasswordSignIn()
      await screen.findByRole('alert')

      fireEvent.click(screen.getByRole('button', { name: button }))

      expect(
        await screen.findByRole('heading', { name: heading }),
      ).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    },
  )

  it.each(['relative', 'decorated', 'pending task'] as const)(
    'signs in an existing account with its password and handles %s navigation',
    async (navigation) => {
      const destination = '/project/example'
      const decoratedDestination =
        'https://accounts.example.com/redirect?to=project'
      auth.router.query = { redirect_url: destination }
      const setLocation = vi
        .spyOn(window.location, 'href', 'set')
        .mockImplementation(() => {})
      const calls: string[] = []
      auth.signIn.create.mockImplementation(async () => {
        calls.push('create')
        auth.signIn.status = 'needs_first_factor'
        auth.signIn.supportedFirstFactors = [{ strategy: 'password' }]
        return { error: null }
      })
      auth.signIn.password.mockImplementation(async () => {
        calls.push('password')
        auth.signIn.status = 'complete'
        return { error: null }
      })
      renderAndSubmitPasswordSignIn('correct horse battery staple')

      await waitFor(() => {
        expect(auth.signIn.password).toHaveBeenCalledWith({
          password: 'correct horse battery staple',
        })
        expect(auth.signIn.finalize).toHaveBeenCalledWith({
          navigate: expect.any(Function),
        })
      })
      expect(auth.signIn.create).toHaveBeenCalledExactlyOnceWith({
        identifier: 'person@example.com',
      })
      expect(calls).toEqual(['create', 'password'])
      const navigate = auth.signIn.finalize.mock.calls[0][0].navigate
      expect(navigate).toBeTypeOf('function')
      if (!navigate) throw new Error('Missing finalizer navigation callback')
      const decorateUrl = vi.fn((url: string) =>
        navigation === 'decorated' ? decoratedDestination : url,
      )
      await act(async () => {
        await navigate({
          session: navigationSession(
            navigation === 'pending task' ? { key: 'setup-mfa' } : undefined,
          ),
          decorateUrl,
        })
      })
      if (navigation === 'pending task') {
        expect(screen.getByRole('alert')).toHaveTextContent(
          'Your account needs additional setup. Please contact support.',
        )
        expect(decorateUrl).not.toHaveBeenCalled()
        expect(auth.routerPush).not.toHaveBeenCalled()
        expect(setLocation).not.toHaveBeenCalled()
      } else {
        expect(decorateUrl).toHaveBeenCalledExactlyOnceWith(destination)
        if (navigation === 'decorated') {
          expect(setLocation).toHaveBeenCalledExactlyOnceWith(
            decoratedDestination,
          )
          expect(auth.routerPush).not.toHaveBeenCalled()
        } else {
          expect(auth.routerPush).toHaveBeenCalledExactlyOnceWith(destination)
          expect(setLocation).not.toHaveBeenCalled()
        }
      }
    },
  )

  it('verifies an authenticator app code when TOTP is the second factor', async () => {
    auth.signIn.password.mockImplementation(async () => {
      auth.signIn.status = 'needs_second_factor'
      auth.signIn.supportedSecondFactors = [{ strategy: 'totp' }]
      return { error: null }
    })
    auth.signIn.mfa.verifyTOTP.mockImplementation(async () => {
      auth.signIn.status = 'complete'
      return { error: null }
    })
    renderAndSubmitPasswordSignIn()

    expect(
      await screen.findByRole('heading', { name: 'Two-step verification' }),
    ).toBeInTheDocument()
    expect(auth.signIn.mfa.sendEmailCode).not.toHaveBeenCalled()

    fireEvent.change(
      screen.getByRole('textbox', { name: 'Verification code' }),
      { target: { value: '987654' } },
    )
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }))

    await waitFor(() => {
      expect(auth.signIn.mfa.verifyTOTP).toHaveBeenCalledWith({
        code: '987654',
      })
      expect(auth.signIn.finalize).toHaveBeenCalledWith({
        navigate: expect.any(Function),
      })
    })
  })

  it('resets a forgotten password with an email code', async () => {
    auth.signIn.resetPasswordEmailCode.verifyCode.mockImplementation(
      async () => {
        auth.signIn.status = 'needs_new_password'
        return { error: null }
      },
    )
    auth.signIn.resetPasswordEmailCode.submitPassword.mockImplementation(
      async () => {
        auth.signIn.status = 'complete'
        return { error: null }
      },
    )
    render(<SignInPage />)

    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), {
      target: { value: 'person@example.com' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send reset code' }))

    await waitFor(() => {
      expect(auth.signIn.create).toHaveBeenCalledWith({
        identifier: 'person@example.com',
      })
      expect(auth.signIn.resetPasswordEmailCode.sendCode).toHaveBeenCalled()
    })

    fireEvent.change(
      await screen.findByRole('textbox', { name: 'Verification code' }),
      { target: { value: '123456' } },
    )
    expect(auth.signIn.finalize).not.toHaveBeenCalled()
    expect(screen.queryByLabelText('New password')).not.toBeInTheDocument()
    expect(
      auth.signIn.resetPasswordEmailCode.submitPassword,
    ).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }))
    fireEvent.change(await screen.findByLabelText('New password'), {
      target: { value: 'replacement password' },
    })
    expect(
      auth.signIn.resetPasswordEmailCode.verifyCode,
    ).toHaveBeenCalledExactlyOnceWith({ code: '123456' })
    expect(auth.signIn.finalize).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }))

    await waitFor(() => {
      expect(
        auth.signIn.resetPasswordEmailCode.submitPassword,
      ).toHaveBeenCalledWith({
        password: 'replacement password',
        signOutOfOtherSessions: true,
      })
      expect(auth.signIn.finalize).toHaveBeenCalled()
    })
  })

  it('shows password sign-in errors without finishing the sign-in', async () => {
    auth.signIn.password.mockResolvedValue({
      error: { longMessage: 'The password is incorrect.' },
    })
    renderAndSubmitPasswordSignIn('incorrect password')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The password is incorrect.',
    )
    expect(auth.signIn.finalize).not.toHaveBeenCalled()
  })

  it('shows an error returned while activating the session', async () => {
    auth.signIn.password.mockImplementation(async () => {
      auth.signIn.status = 'complete'
      return { error: null }
    })
    auth.signIn.finalize.mockResolvedValue({
      error: { longMessage: 'The session could not be activated.' },
    })
    renderAndSubmitPasswordSignIn()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The session could not be activated.',
    )
  })

  it('lets the user fall back to an email MFA code from the TOTP prompt', async () => {
    auth.signIn.password.mockImplementation(async () => {
      auth.signIn.status = 'needs_second_factor'
      auth.signIn.supportedSecondFactors = [
        { strategy: 'totp' },
        { strategy: 'email_code' },
      ]
      return { error: null }
    })
    renderAndSubmitPasswordSignIn()

    fireEvent.click(
      await screen.findByRole('button', { name: 'Email me a code instead' }),
    )

    await waitFor(() => {
      expect(auth.signIn.mfa.sendEmailCode).toHaveBeenCalledTimes(1)
    })
    expect(
      await screen.findByRole('heading', { name: 'Check your email' }),
    ).toBeInTheDocument()

    fireEvent.change(
      screen.getByRole('textbox', { name: 'Verification code' }),
      { target: { value: '555555' } },
    )
    auth.signIn.mfa.verifyEmailCode.mockImplementation(async () => {
      auth.signIn.status = 'complete'
      return { error: null }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }))

    await waitFor(() => {
      expect(auth.signIn.mfa.verifyEmailCode).toHaveBeenCalledWith({
        code: '555555',
      })
      expect(auth.signIn.finalize).toHaveBeenCalled()
    })
  })

  it('lets the user authenticate with a recovery code', async () => {
    auth.signIn.password.mockImplementation(async () => {
      auth.signIn.status = 'needs_second_factor'
      auth.signIn.supportedSecondFactors = [
        { strategy: 'totp' },
        { strategy: 'backup_code' },
      ]
      return { error: null }
    })
    auth.signIn.mfa.verifyBackupCode.mockImplementation(async () => {
      auth.signIn.status = 'complete'
      return { error: null }
    })
    renderAndSubmitPasswordSignIn()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Use a recovery code' }),
    )
    fireEvent.change(screen.getByRole('textbox', { name: 'Recovery code' }), {
      target: { value: 'recovery-code' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }))

    await waitFor(() => {
      expect(auth.signIn.mfa.verifyBackupCode).toHaveBeenCalledWith({
        code: 'recovery-code',
      })
      expect(auth.signIn.finalize).toHaveBeenCalled()
    })
  })

  it.each([
    ['Google', 'oauth_google'],
    ['Apple', 'oauth_apple'],
  ] as const)(
    'starts %s sign-in in the current tab',
    async (provider, strategy) => {
      const openSpy = vi.spyOn(window, 'open')
      render(<SignInPage />)

      fireEvent.click(
        screen.getByRole('button', { name: `Continue with ${provider}` }),
      )

      await waitFor(() => {
        expect(openSpy).not.toHaveBeenCalled()
        expect(auth.signIn.sso).toHaveBeenCalledWith({
          strategy,
          redirectCallbackUrl: '/sso-callback',
          redirectUrl: '/',
        })
      })
    },
  )

  it.each(['signin', 'signup'] as const)(
    'keeps a supplied chat prompt out of both Clerk URLs on %s',
    async (initialMode) => {
      auth.router.query = {
        redirect_url: '/newchat?q=private&storage=local#send=cHJpdmF0ZQ==',
      }
      render(<SignInPage initialMode={initialMode} />)

      fireEvent.click(
        screen.getByRole('button', { name: 'Continue with Google' }),
      )

      const signup = initialMode === 'signup'
      await waitFor(() => {
        expect(
          signup ? auth.signUp.sso : auth.signIn.sso,
        ).toHaveBeenCalledExactlyOnceWith({
          strategy: 'oauth_google',
          redirectCallbackUrl:
            '/sso-callback?redirect_url=%2Fnewchat%3Fstorage%3Dlocal',
          redirectUrl: '/newchat?storage=local',
          ...(signup ? { legalAccepted: false } : {}),
        })
      })
    },
  )

  it.each([
    ['Google', 'oauth_google'],
    ['Apple', 'oauth_apple'],
  ] as const)(
    'sends explicit consent when starting %s sign-up',
    async (provider, strategy) => {
      auth.router.query = { redirect_url: '/project/example' }
      render(<SignInPage initialMode="signup" />)

      fireEvent.click(screen.getByRole('checkbox'))
      fireEvent.click(
        screen.getByRole('button', { name: `Continue with ${provider}` }),
      )

      await waitFor(() => {
        expect(auth.signUp.sso).toHaveBeenCalledWith({
          strategy,
          redirectCallbackUrl:
            '/sso-callback?redirect_url=%2Fproject%2Fexample',
          redirectUrl: '/project/example',
          legalAccepted: true,
        })
        expect(auth.signIn.sso).not.toHaveBeenCalled()
      })
    },
  )

  it.each([
    ['Google', 'oauth_google'],
    ['Apple', 'oauth_apple'],
  ] as const)(
    'starts %s sign-up unchecked and leaves consent for after SSO',
    async (provider, strategy) => {
      render(<SignInPage initialMode="signup" />)
      expect(screen.getByRole('checkbox')).not.toBeChecked()
      const providerButton = screen.getByRole('button', {
        name: `Continue with ${provider}`,
      })
      expect(providerButton).toBeEnabled()
      fireEvent.click(providerButton)

      await waitFor(() => {
        expect(auth.signUp.sso).toHaveBeenCalledExactlyOnceWith({
          strategy,
          redirectCallbackUrl: '/sso-callback',
          redirectUrl: '/',
          legalAccepted: false,
        })
      })
      expect(auth.signUp.password).not.toHaveBeenCalled()
      expect(auth.signUp.finalize).not.toHaveBeenCalled()
    },
  )

  it('keeps the email consent checkbox separate from SSO buttons', () => {
    render(<SignInPage initialMode="signup" />)

    const consent = screen.getByRole('checkbox', {
      name: /I have read and agree to the Terms of Service and Privacy Policy/,
    })
    expect(consent).not.toBeChecked()
    const socialButtons = [
      screen.getByRole('button', { name: 'Continue with Google' }),
      screen.getByRole('button', { name: 'Continue with Apple' }),
      screen.getByRole('button', { name: 'Continue with SSO' }),
    ]
    const emailButton = screen.getByRole('button', { name: 'Create account' })
    const emailForm = emailButton.closest('form')!
    expect(within(emailForm).getByRole('checkbox')).toBe(consent)
    expect(emailButton).toBeDisabled()
    for (const button of socialButtons) {
      expect(button).toBeEnabled()
      expect(button.closest('form')).toBeNull()
    }
    const terms = screen.getByRole('link', { name: 'Terms of Service' })
    const privacy = screen.getByRole('link', { name: 'Privacy Policy' })
    expect(terms).toHaveAttribute('href', 'https://tinfoil.sh/terms')
    expect(privacy).toHaveAttribute('href', 'https://tinfoil.sh/privacy')
    for (const link of [terms, privacy]) {
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
      link.addEventListener('click', (event) => event.preventDefault(), {
        once: true,
      })
      fireEvent.click(link)
    }
    expect(consent).not.toBeChecked()

    fireEvent.submit(emailForm)
    expect(screen.getByRole('alert')).toHaveTextContent(
      /Please confirm that you have read and agree/,
    )
    expect(auth.signUp.password).not.toHaveBeenCalled()
    expect(auth.signUp.sso).not.toHaveBeenCalled()

    fireEvent.click(consent)
    expect(emailButton).toBeEnabled()
    for (const button of socialButtons) expect(button).toBeEnabled()
    fireEvent.click(consent)
    expect(emailButton).toBeDisabled()
    for (const button of socialButtons) expect(button).toBeEnabled()
  })

  it('waits for Clerk to load before resuming social consent', async () => {
    auth.router.query = { resume: '1' }
    auth.clerkLoaded = false
    auth.signUp.id = 'social-sign-up'
    auth.signUp.missingFields = ['legal_accepted']
    const { rerender } = render(<SignInPage />)

    expect(
      screen.queryByRole('heading', { name: 'Complete your account' }),
    ).not.toBeInTheDocument()
    expect(auth.signUp.update).not.toHaveBeenCalled()

    auth.clerkLoaded = true
    rerender(<SignInPage />)

    await screen.findByRole('heading', { name: 'Complete your account' })
    expect(screen.getByRole('checkbox')).not.toBeChecked()
    expect(auth.signUp.update).not.toHaveBeenCalled()
  })

  it('never auto-accepts consent when resuming a social sign-up', async () => {
    auth.router.query = { resume: '1' }
    auth.signUp.id = 'social-sign-up'
    auth.signUp.missingFields = ['legal_accepted']
    render(<SignInPage />)

    await screen.findByRole('heading', { name: 'Complete your account' })
    const consent = screen.getByRole('checkbox')
    expect(consent).not.toBeChecked()
    expect(auth.signUp.reset).not.toHaveBeenCalled()
    expect(auth.signUp.update).not.toHaveBeenCalled()
    expect(auth.signUp.finalize).not.toHaveBeenCalled()
    const submit = screen.getByRole('button', { name: 'Create account' })
    expect(submit).toBeDisabled()

    fireEvent.submit(submit.closest('form')!)
    expect(auth.signUp.update).not.toHaveBeenCalled()

    auth.signUp.update.mockImplementation(async () => {
      auth.signUp.status = 'complete'
      auth.signUp.missingFields = []
      return { error: null }
    })
    await waitFor(() => expect(consent).toBeEnabled())
    fireEvent.click(consent)
    await waitFor(() => expect(submit).toBeEnabled())
    fireEvent.click(submit)

    await waitFor(() => {
      expect(auth.signUp.update).toHaveBeenCalledExactlyOnceWith({
        firstName: undefined,
        lastName: undefined,
        legalAccepted: true,
      })
      expect(auth.signUp.finalize).toHaveBeenCalledTimes(1)
    })
    expect(auth.signUp.password).not.toHaveBeenCalled()
    expect(auth.signUp.sso).not.toHaveBeenCalled()
  })

  it('collects consent together with missing social profile details', async () => {
    auth.router.query = { resume: '1' }
    auth.signUp.id = 'social-sign-up'
    auth.signUp.missingFields = ['first_name', 'last_name', 'legal_accepted']
    render(<SignInPage />)

    await screen.findByRole('heading', { name: 'Complete your account' })
    fireEvent.change(screen.getByRole('textbox', { name: 'First name' }), {
      target: { value: 'New' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: 'Last name' }), {
      target: { value: 'Person' },
    })
    const submit = screen.getByRole('button', { name: 'Create account' })
    expect(submit).toBeDisabled()
    fireEvent.submit(submit.closest('form')!)
    expect(auth.signUp.update).not.toHaveBeenCalled()

    auth.signUp.update.mockImplementation(async () => {
      auth.signUp.status = 'complete'
      auth.signUp.missingFields = []
      return { error: null }
    })
    await waitFor(() => expect(screen.getByRole('checkbox')).toBeEnabled())
    fireEvent.click(screen.getByRole('checkbox'))
    await waitFor(() => expect(submit).toBeEnabled())
    fireEvent.click(submit)

    await waitFor(() => {
      expect(auth.signUp.update).toHaveBeenCalledWith({
        firstName: 'New',
        lastName: 'Person',
        legalAccepted: true,
      })
      expect(auth.signUp.finalize).toHaveBeenCalledTimes(1)
    })
  })

  it('asks for the email code when a completed sign-up still needs its email confirmed', async () => {
    auth.router.query = { resume: '1' }
    auth.signUp.id = 'social-sign-up'
    auth.signUp.missingFields = ['legal_accepted']
    auth.signUp.update.mockImplementation(async () => {
      auth.signUp.missingFields = []
      auth.signUp.unverifiedFields = ['email_address']
      auth.signUp.emailAddress = 'new@example.com'
      return { error: null }
    })
    auth.signUp.verifications.verifyEmailCode.mockImplementation(async () => {
      auth.signUp.status = 'complete'
      return { error: null }
    })
    render(<SignInPage />)

    await screen.findByRole('heading', { name: 'Complete your account' })
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))

    fireEvent.change(
      await screen.findByRole('textbox', { name: 'Verification code' }),
      { target: { value: '112233' } },
    )
    expect(
      screen.getByText('Enter the verification code for new@example.com'),
    ).toBeVisible()
    expect(auth.signUp.verifications.sendEmailCode).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }))

    await waitFor(() => {
      expect(
        auth.signUp.verifications.verifyEmailCode,
      ).toHaveBeenCalledExactlyOnceWith({ code: '112233' })
      expect(auth.signUp.finalize).toHaveBeenCalledOnce()
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('asks a returned sign-up with nothing left but its email for the email code', async () => {
    auth.router.query = { resume: '1' }
    auth.signUp.id = 'returned-sign-up'
    auth.signUp.emailAddress = 'new@example.com'
    auth.signUp.unverifiedFields = ['email_address']

    render(<SignInPage />)

    expect(
      await screen.findByText(
        'Enter the verification code for new@example.com',
      ),
    ).toBeVisible()
    expect(auth.signUp.verifications.sendEmailCode).toHaveBeenCalledOnce()
    expect(
      screen.queryByRole('heading', { name: 'Complete your account' }),
    ).not.toBeInTheDocument()
  })

  it('asks a returned sign-in that needs a new password for one', async () => {
    auth.router.query = { resume: '1' }
    auth.signIn.id = 'returned-sign-in'
    auth.signIn.status = 'needs_new_password'
    auth.signIn.resetPasswordEmailCode.submitPassword.mockImplementation(
      async () => {
        auth.signIn.status = 'complete'
        return { error: null }
      },
    )

    render(<SignInPage />)

    fireEvent.change(await screen.findByLabelText('New password'), {
      target: { value: 'a fresh password' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }))

    await waitFor(() => {
      expect(
        auth.signIn.resetPasswordEmailCode.submitPassword,
      ).toHaveBeenCalledExactlyOnceWith({
        password: 'a fresh password',
        signOutOfOtherSessions: true,
      })
      expect(auth.signIn.finalize).toHaveBeenCalledOnce()
    })
  })

  it('does not offer a password reset to an account whose organization requires SSO', async () => {
    auth.signIn.create.mockImplementation(async () => {
      auth.signIn.status = 'needs_first_factor'
      auth.signIn.supportedFirstFactors = [{ strategy: 'enterprise_sso' }]
      return { error: null }
    })
    render(<SignInPage />)

    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), {
      target: { value: 'person@acme.example' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send reset code' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your organization requires single sign-on',
    )
    expect(auth.signIn.resetPasswordEmailCode.sendCode).not.toHaveBeenCalled()
    expect(
      screen.queryByRole('textbox', { name: 'Verification code' }),
    ).not.toBeInTheDocument()
  })

  it('does not ask again when Clerk has already recorded social consent', async () => {
    auth.router.query = { resume: '1' }
    auth.signUp.id = 'social-sign-up'
    auth.signUp.missingFields = ['first_name']
    render(<SignInPage />)

    await screen.findByRole('heading', { name: 'Complete your account' })
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    fireEvent.change(screen.getByRole('textbox', { name: 'First name' }), {
      target: { value: 'New' },
    })
    auth.signUp.update.mockImplementation(async () => {
      auth.signUp.status = 'complete'
      auth.signUp.missingFields = []
      return { error: null }
    })
    const submit = screen.getByRole('button', { name: 'Create account' })
    await waitFor(() => expect(submit).toBeEnabled())
    fireEvent.click(submit)

    await waitFor(() => {
      expect(auth.signUp.update).toHaveBeenCalledWith({
        firstName: 'New',
        lastName: undefined,
        legalAccepted: undefined,
      })
      expect(auth.signUp.finalize).toHaveBeenCalledTimes(1)
    })
  })

  it('keeps a failed consent update retryable without restarting SSO', async () => {
    auth.router.query = { resume: '1' }
    auth.signUp.id = 'social-sign-up'
    auth.signUp.missingFields = ['legal_accepted']
    auth.signUp.update.mockResolvedValueOnce({
      error: { longMessage: 'Could not save your consent. Please try again.' },
    })
    render(<SignInPage />)

    await screen.findByRole('heading', { name: 'Complete your account' })
    await waitFor(() => expect(screen.getByRole('checkbox')).toBeEnabled())
    fireEvent.click(screen.getByRole('checkbox'))
    const submit = screen.getByRole('button', { name: 'Create account' })
    await waitFor(() => expect(submit).toBeEnabled())
    fireEvent.click(submit)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not save your consent. Please try again.',
    )
    expect(auth.signUp.finalize).not.toHaveBeenCalled()
    expect(screen.getByRole('checkbox')).toBeChecked()

    auth.signUp.update.mockImplementation(async () => {
      auth.signUp.status = 'complete'
      auth.signUp.missingFields = []
      return { error: null }
    })
    fireEvent.click(submit)

    await waitFor(() => {
      expect(auth.signUp.update).toHaveBeenCalledTimes(2)
      expect(auth.signUp.finalize).toHaveBeenCalledTimes(1)
    })
    expect(auth.signUp.sso).not.toHaveBeenCalled()
    expect(auth.signUp.reset).not.toHaveBeenCalled()
  })

  it('does not finalize when consent is accepted but requirements remain', async () => {
    auth.router.query = { resume: '1' }
    auth.signUp.id = 'social-sign-up'
    auth.signUp.missingFields = ['legal_accepted']
    render(<SignInPage />)

    await screen.findByRole('heading', { name: 'Complete your account' })
    await waitFor(() => expect(screen.getByRole('checkbox')).toBeEnabled())
    fireEvent.click(screen.getByRole('checkbox'))
    auth.signUp.update.mockImplementation(async () => {
      auth.signUp.missingFields = []
      auth.signUp.unverifiedFields = ['phone_number']
      return { error: null }
    })
    const submit = screen.getByRole('button', { name: 'Create account' })
    await waitFor(() => expect(submit).toBeEnabled())
    fireEvent.click(submit)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your account needs additional setup. Please contact support.',
    )
    expect(auth.signUp.finalize).not.toHaveBeenCalled()
  })

  it('clears consent when starting an email sign-up over', async () => {
    auth.signUp.password.mockImplementation(async () => {
      auth.signUp.unverifiedFields = ['email_address']
      return { error: null }
    })
    renderAndSubmitPasswordSignUp()
    fireEvent.change(
      await screen.findByRole('textbox', { name: 'Verification code' }),
      { target: { value: '654321' } },
    )
    fireEvent.click(
      await screen.findByRole('button', { name: 'Use another email' }),
    )

    expect(screen.getByRole('checkbox')).not.toBeChecked()
    expect(screen.getByLabelText('Password')).toHaveValue('')
    expect(
      screen.queryByRole('textbox', { name: 'Verification code' }),
    ).not.toBeInTheDocument()
    expect(auth.signIn.reset).toHaveBeenCalledOnce()
    expect(auth.signUp.reset).toHaveBeenCalledOnce()
    expect(auth.signUp.create).toHaveBeenCalledExactlyOnceWith({
      firstName: 'New',
      lastName: 'Person',
      emailAddress: 'new@example.com',
      legalAccepted: true,
    })
    expect(auth.signUp.password).toHaveBeenCalledExactlyOnceWith({
      emailAddress: 'new@example.com',
      password: 'new account password',
    })
    expect(
      screen.getByRole('button', { name: 'Create account' }),
    ).toBeDisabled()
  })

  it('shows legal acceptance validation errors from Clerk', () => {
    auth.signUpErrors.legalAccepted = {
      longMessage: 'You must accept the legal documents.',
    }
    render(<SignInPage initialMode="signup" />)

    expect(screen.getByRole('alert')).toHaveTextContent(
      'You must accept the legal documents.',
    )
  })

  it('shows the Clerk error when social sign-in cannot start', async () => {
    auth.signIn.sso.mockResolvedValue({
      error: { longMessage: 'Google sign-in is unavailable.' },
    })
    render(<SignInPage />)

    fireEvent.click(
      screen.getByRole('button', { name: 'Continue with Google' }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Google sign-in is unavailable.',
    )
  })

  it.each([
    { mode: 'signin' as const, button: 'Continue with Apple' },
    { mode: 'signup' as const, button: 'Continue with Google' },
  ])(
    'starts a fresh social $mode after a failed email attempt',
    async ({ mode, button }) => {
      const flow = mode === 'signup' ? auth.signUp : auth.signIn
      const providerRedirects: string[] = []
      // Like Clerk, sso() continues an existing attempt without starting a
      // new one, which for a social sign-in never reaches the provider.
      flow.sso.mockImplementation(async ({ strategy }) => {
        if (!flow.id) providerRedirects.push(strategy)
        return { error: null }
      })
      flow.reset.mockImplementation(async () => {
        flow.id = undefined
        return { error: null }
      })
      const failure = {
        error: {
          errors: [
            {
              code: 'form_password_incorrect',
              longMessage: 'Password is incorrect.',
            },
          ],
        },
      }
      if (mode === 'signup') {
        auth.signUp.create.mockImplementation(async () => {
          auth.signUp.id = 'email_sign_up'
          return { error: null }
        })
        auth.signUp.password.mockImplementation(async () => {
          auth.signUp.id = 'email_sign_up'
          return failure
        })
        renderAndSubmitPasswordSignUp()
      } else {
        auth.signIn.create.mockImplementation(async () => {
          auth.signIn.id = 'password_attempt'
          auth.signIn.status = 'needs_first_factor'
          auth.signIn.supportedFirstFactors = [{ strategy: 'password' }]
          return { error: null }
        })
        auth.signIn.password.mockResolvedValue(failure)
        renderAndSubmitPasswordSignIn()
      }
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Password is incorrect.',
      )

      fireEvent.click(screen.getByRole('button', { name: button }))

      await waitFor(() => {
        expect(providerRedirects).toEqual([
          button === 'Continue with Apple' ? 'oauth_apple' : 'oauth_google',
        ])
      })
    },
  )

  it('starts a new sign-in for the work email before sending it to the identity provider', async () => {
    const calls: string[] = []
    auth.router.query = {
      redirect_url: '/settings?q=private#send=cHJpdmF0ZQ==',
    }
    auth.signIn.id = 'attempt_for_another_email'
    auth.signIn.create.mockImplementation(async () => {
      calls.push('create')
      auth.signIn.status = 'needs_first_factor'
      auth.signIn.supportedFirstFactors = [{ strategy: 'enterprise_sso' }]
      return { error: null }
    })
    auth.signIn.sso.mockImplementation(async () => {
      calls.push('sso')
      return { error: null }
    })

    renderAndSubmitWorkEmail()

    await waitFor(() => {
      expect(auth.signIn.sso).toHaveBeenCalledWith({
        strategy: 'enterprise_sso',
        redirectCallbackUrl: '/sso-callback?redirect_url=%2Fsettings',
        redirectUrl: '/settings',
      })
    })
    expect(auth.signIn.create).toHaveBeenCalledWith({
      identifier: 'person@acme.example',
    })
    expect(calls).toEqual(['create', 'sso'])
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each([
    {
      name: 'an account that signs in another way',
      factors: [{ strategy: 'password' }],
      error: null,
      message: 'Single sign-on is not set up for this email address.',
    },
    {
      name: 'an unknown email, even after an earlier SSO attempt',
      factors: [{ strategy: 'enterprise_sso' }],
      error: {
        errors: [
          {
            code: 'form_identifier_not_found',
            longMessage: 'Could not find your account.',
          },
        ],
      },
      message: 'Single sign-on is not set up for this email address.',
    },
    {
      name: 'a request Clerk refused',
      factors: [{ strategy: 'enterprise_sso' }],
      error: {
        errors: [
          { code: 'too_many_requests', longMessage: 'Too many requests.' },
        ],
      },
      message: 'Too many requests.',
    },
    {
      name: 'an unknown email whose sign-up Clerk refused',
      factors: [],
      error: {
        errors: [
          {
            code: 'form_identifier_not_found',
            longMessage: 'Could not find your account.',
          },
        ],
      },
      signUpError: {
        errors: [
          { code: 'too_many_requests', longMessage: 'Too many requests.' },
        ],
      },
      message: 'Too many requests.',
    },
  ])(
    'does not leave for an identity provider for $name',
    async ({ factors, error, signUpError, message }) => {
      auth.signIn.supportedFirstFactors = factors
      auth.signIn.create.mockResolvedValue({ error })
      auth.signUp.create.mockResolvedValue({ error: signUpError ?? null })

      renderAndSubmitWorkEmail()

      expect(await screen.findByRole('alert')).toHaveTextContent(message)
      expect(auth.signIn.sso).not.toHaveBeenCalled()
      expect(auth.signUp.sso).not.toHaveBeenCalled()
      expect(screen.getByRole('textbox', { name: 'Work email' })).toHaveValue(
        'person@acme.example',
      )
    },
  )

  it('sends a work email without an account to the identity provider through a sign-up', async () => {
    auth.signIn.create.mockResolvedValue({
      error: {
        errors: [
          {
            code: 'form_identifier_not_found',
            longMessage: 'Could not find your account.',
          },
        ],
      },
    })
    auth.signUp.create.mockImplementation(async () => {
      auth.signUp.missingFields = ['enterprise_sso', 'legal_accepted']
      return { error: null }
    })

    renderAndSubmitWorkEmail()

    await waitFor(() => {
      expect(auth.signUp.sso).toHaveBeenCalledWith(ENTERPRISE_SSO_REDIRECT)
    })
    expect(auth.signUp.create).toHaveBeenCalledWith({
      emailAddress: 'person@acme.example',
    })
    expect(auth.signIn.sso).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('sends a password sign-in to the identity provider without the password when the organization requires SSO', async () => {
    auth.signIn.create.mockImplementation(async () => {
      auth.signIn.status = 'needs_first_factor'
      auth.signIn.supportedFirstFactors = [{ strategy: 'enterprise_sso' }]
      auth.signIn.ssoBypassFirstFactors = []
      return { error: null }
    })

    renderAndSubmitPasswordSignIn()

    await waitFor(() => {
      expect(auth.signIn.sso).toHaveBeenCalledWith(ENTERPRISE_SSO_REDIRECT)
    })
    expect(auth.signIn.create).toHaveBeenCalledExactlyOnceWith({
      identifier: 'person@example.com',
    })
    expect(auth.signIn.password).not.toHaveBeenCalled()
    expect(
      screen.queryByRole('button', { name: "Can't use SSO?" }),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('lets an account allowed to bypass SSO sign in with an emailed code instead', async () => {
    const calls: string[] = []
    auth.signIn.create.mockImplementation(async () => {
      auth.signIn.status = 'needs_first_factor'
      auth.signIn.supportedFirstFactors = [{ strategy: 'enterprise_sso' }]
      auth.signIn.ssoBypassFirstFactors = [
        { strategy: 'email_code', emailAddressId: 'idn_bypass' },
      ]
      return { error: null }
    })
    auth.signInResource.prepareFirstFactor.mockImplementation(async () => {
      calls.push('send')
      return {}
    })
    auth.signIn.emailCode.verifyCode.mockImplementation(async () => {
      calls.push('verify')
      auth.signIn.status = 'needs_second_factor'
      auth.signIn.supportedSecondFactors = [{ strategy: 'totp' }]
      return { error: null }
    })
    auth.signIn.mfa.verifyTOTP.mockImplementation(async () => {
      auth.signIn.status = 'complete'
      return { error: null }
    })

    renderAndSubmitPasswordSignIn()

    const bypass = await screen.findByRole('button', {
      name: "Can't use SSO?",
    })
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled()
    expect(auth.signIn.sso).not.toHaveBeenCalled()
    expect(auth.signIn.password).not.toHaveBeenCalled()
    expect(auth.signInResource.prepareFirstFactor).not.toHaveBeenCalled()

    fireEvent.click(bypass)

    const codeInput = await screen.findByRole('textbox', {
      name: 'Verification code',
    })
    expect(
      auth.signInResource.prepareFirstFactor,
    ).toHaveBeenCalledExactlyOnceWith({
      strategy: 'email_code',
      emailAddressId: 'idn_bypass',
    })
    expect(screen.getByText(/Continuing without it is recorded/)).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Resend code' }))
    await waitFor(() => {
      expect(auth.signInResource.prepareFirstFactor).toHaveBeenCalledTimes(2)
      expect(screen.getByRole('button', { name: 'Verify' })).toBeEnabled()
    })
    expect(auth.signInResource.prepareFirstFactor).toHaveBeenLastCalledWith({
      strategy: 'email_code',
      emailAddressId: 'idn_bypass',
    })
    expect(auth.signIn.emailCode.sendCode).not.toHaveBeenCalled()

    fireEvent.change(codeInput, { target: { value: '424242' } })
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }))

    expect(
      await screen.findByRole('heading', { name: 'Two-step verification' }),
    ).toBeInTheDocument()
    expect(auth.signIn.emailCode.verifyCode).toHaveBeenCalledExactlyOnceWith({
      code: '424242',
    })
    expect(auth.signIn.finalize).not.toHaveBeenCalled()
    fireEvent.change(
      screen.getByRole('textbox', { name: 'Verification code' }),
      { target: { value: '135790' } },
    )
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }))

    await waitFor(() => {
      expect(auth.signIn.mfa.verifyTOTP).toHaveBeenCalledWith({
        code: '135790',
      })
      expect(auth.signIn.finalize).toHaveBeenCalledWith({
        navigate: expect.any(Function),
      })
    })
    expect(calls).toEqual(['send', 'send', 'verify'])
    expect(auth.signIn.sso).not.toHaveBeenCalled()
    expect(auth.signIn.password).not.toHaveBeenCalled()
  })

  it('clears a wrong bypass code error once a new code is sent', async () => {
    auth.signIn.create.mockImplementation(async () => {
      auth.signIn.status = 'needs_first_factor'
      auth.signIn.supportedFirstFactors = [{ strategy: 'enterprise_sso' }]
      auth.signIn.ssoBypassFirstFactors = [
        { strategy: 'email_code', emailAddressId: 'idn_bypass' },
      ]
      return { error: null }
    })
    // Like Clerk, a failed check leaves its error on the sign-in until the
    // next check through SignInFuture.
    auth.signIn.emailCode.verifyCode.mockImplementation(async () => {
      auth.signInErrors = { code: { longMessage: 'Incorrect code.' } }
      return { error: { longMessage: 'Incorrect code.' } }
    })

    renderAndSubmitPasswordSignIn()
    fireEvent.click(
      await screen.findByRole('button', { name: "Can't use SSO?" }),
    )
    fireEvent.change(
      await screen.findByRole('textbox', { name: 'Verification code' }),
      { target: { value: '000000' } },
    )
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Incorrect code.',
    )

    fireEvent.click(screen.getByRole('button', { name: 'Resend code' }))

    await waitFor(() => {
      expect(auth.signInResource.prepareFirstFactor).toHaveBeenCalledTimes(2)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })
  })

  it('sends an account allowed to bypass SSO to its identity provider when it chooses SSO', async () => {
    auth.signIn.create.mockImplementation(async () => {
      auth.signIn.status = 'needs_first_factor'
      auth.signIn.supportedFirstFactors = [{ strategy: 'enterprise_sso' }]
      auth.signIn.ssoBypassFirstFactors = [
        { strategy: 'email_code', emailAddressId: 'idn_bypass' },
      ]
      return { error: null }
    })

    renderAndSubmitWorkEmail()

    await screen.findByRole('button', { name: "Can't use SSO?" })
    expect(auth.signIn.sso).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))

    await waitFor(() => {
      expect(auth.signIn.sso).toHaveBeenCalledExactlyOnceWith(
        ENTERPRISE_SSO_REDIRECT,
      )
    })
    expect(auth.signInResource.prepareFirstFactor).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each([
    {
      name: 'an account without a password that does not use SSO',
      code: 'strategy_for_user_invalid',
      factors: [{ strategy: 'oauth_google' }],
    },
    {
      name: 'a wrong password',
      code: 'form_password_incorrect',
      factors: [{ strategy: 'password' }],
    },
  ])('keeps the password error for $name', async ({ code, factors }) => {
    auth.signIn.password.mockResolvedValue({
      error: { errors: [{ code, longMessage: 'Password sign-in failed.' }] },
    })
    auth.signIn.create.mockImplementation(async () => {
      auth.signIn.status = 'needs_first_factor'
      auth.signIn.supportedFirstFactors = factors
      return { error: null }
    })

    renderAndSubmitPasswordSignIn()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Password sign-in failed.',
    )
    expect(auth.signIn.create).toHaveBeenCalledExactlyOnceWith({
      identifier: 'person@example.com',
    })
    expect(auth.signIn.password).toHaveBeenCalledExactlyOnceWith({
      password: 'account password',
    })
    expect(auth.signIn.sso).not.toHaveBeenCalled()
    expect(auth.signIn.finalize).not.toHaveBeenCalled()
  })

  it.each([
    {
      name: 'to the identity provider when its organization requires SSO',
      missingFields: ['enterprise_sso', 'legal_accepted'],
      requiresSso: true,
    },
    {
      name: 'nowhere when its organization does not require SSO',
      missingFields: ['password', 'legal_accepted'],
      requiresSso: false,
    },
  ])(
    'sends an unknown email from the password form $name',
    async ({ missingFields, requiresSso }) => {
      auth.signIn.create.mockImplementation(async () => {
        auth.signInErrors = {
          identifier: { longMessage: 'Could not find your account.' },
        }
        return {
          error: {
            errors: [
              {
                code: 'form_identifier_not_found',
                longMessage: 'Could not find your account.',
              },
            ],
          },
        }
      })
      auth.signIn.reset.mockImplementation(async () => {
        auth.signInErrors = {}
        return { error: null }
      })
      auth.signUp.reset.mockImplementation(async () => {
        auth.signUp.id = undefined
        return { error: null }
      })
      auth.signUp.create.mockImplementation(async () => {
        auth.signUp.id = 'sign_up_for_unknown_email'
        auth.signUp.missingFields = missingFields
        return { error: null }
      })

      renderAndSubmitPasswordSignIn()

      if (requiresSso) {
        await waitFor(() => {
          expect(auth.signUp.sso).toHaveBeenCalledWith(ENTERPRISE_SSO_REDIRECT)
        })
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
        expect(auth.signUp.id).toBe('sign_up_for_unknown_email')
      } else {
        expect(await screen.findByRole('alert')).toHaveTextContent(
          'Could not find your account.',
        )
        expect(auth.signUp.sso).not.toHaveBeenCalled()
        // The sign-up only checked the email and is not left open.
        expect(auth.signUp.id).toBeUndefined()
      }
      expect(auth.signUp.create).toHaveBeenCalledExactlyOnceWith({
        emailAddress: 'person@example.com',
      })
      expect(auth.signIn.password).not.toHaveBeenCalled()
      expect(auth.signIn.sso).not.toHaveBeenCalled()
    },
  )

  it('sends an email sign-up to the identity provider without its password when the organization requires SSO', async () => {
    auth.signUp.create.mockImplementation(async () => {
      auth.signUp.status = 'missing_requirements'
      auth.signUp.missingFields = ['enterprise_sso']
      auth.signUp.unverifiedFields = ['email_address']
      return { error: null }
    })

    renderAndSubmitPasswordSignUp()

    await waitFor(() => {
      expect(auth.signUp.sso).toHaveBeenCalledWith(ENTERPRISE_SSO_REDIRECT)
    })
    expect(auth.signUp.password).not.toHaveBeenCalled()
    expect(auth.signUp.verifications.sendEmailCode).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('sends a returned sign-in that only SSO can finish to the identity provider', async () => {
    auth.router.query = { resume: '1' }
    auth.signIn.id = 'google_attempt'
    auth.signIn.status = 'needs_first_factor'
    auth.signIn.supportedFirstFactors = [{ strategy: 'enterprise_sso' }]

    render(<SignInPage />)

    await waitFor(() => {
      expect(auth.signIn.sso).toHaveBeenCalledWith(ENTERPRISE_SSO_REDIRECT)
    })
    expect(auth.signIn.create).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('offers a returned sign-in allowed to bypass SSO an emailed code before the identity provider', async () => {
    auth.router.query = { resume: '1' }
    auth.signIn.id = 'google_attempt'
    auth.signIn.status = 'needs_first_factor'
    auth.signIn.identifier = 'person@acme.example'
    auth.signIn.supportedFirstFactors = [{ strategy: 'enterprise_sso' }]
    auth.signIn.ssoBypassFirstFactors = [
      { strategy: 'email_code', emailAddressId: 'idn_bypass' },
    ]

    render(<SignInPage />)

    const bypassButton = await screen.findByRole('button', {
      name: "Can't use SSO?",
    })
    await waitFor(() => expect(bypassButton).toBeEnabled())
    fireEvent.click(bypassButton)

    expect(
      await screen.findByText(
        'We sent a verification code to person@acme.example',
      ),
    ).toBeVisible()
    expect(
      auth.signInResource.prepareFirstFactor,
    ).toHaveBeenCalledExactlyOnceWith({
      strategy: 'email_code',
      emailAddressId: 'idn_bypass',
    })
    expect(auth.signIn.sso).not.toHaveBeenCalled()
    expect(auth.signIn.create).not.toHaveBeenCalled()
  })

  it('shows why the identity provider refused instead of sending the user back to it', async () => {
    auth.router.query = { resume: '1' }
    auth.signIn.id = 'sso_attempt'
    auth.signIn.status = 'needs_first_factor'
    auth.signIn.supportedFirstFactors = [{ strategy: 'enterprise_sso' }]
    auth.signIn.firstFactorVerification.error = {
      code: 'enterprise_sso_user_attribute_missing',
      longMessage: 'Your identity provider did not send an email address.',
    }

    render(<SignInPage />)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your identity provider did not send an email address.',
    )
    expect(auth.signIn.sso).not.toHaveBeenCalled()
  })

  it('shows a refused social sign-in instead of emailing a code', async () => {
    auth.router.query = { resume: '1' }
    auth.signIn.id = 'google_attempt'
    auth.signIn.status = 'needs_first_factor'
    auth.signIn.identifier = 'person@example.com'
    auth.signIn.supportedFirstFactors = [{ strategy: 'email_code' }]
    auth.signIn.firstFactorVerification.status = 'unverified'
    auth.signIn.firstFactorVerification.strategy = 'oauth_google'
    auth.signIn.firstFactorVerification.error = {
      code: 'oauth_access_denied',
      longMessage: 'You did not grant access to your Google account.',
    }

    render(<SignInPage />)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You did not grant access to your Google account.',
    )
    expect(auth.signIn.emailCode.sendCode).not.toHaveBeenCalled()
    expect(
      screen.queryByRole('textbox', { name: 'Verification code' }),
    ).not.toBeInTheDocument()
  })

  it('offers an emailed code to a member allowed to bypass SSO when the identity provider fails', async () => {
    auth.router.query = { resume: '1' }
    auth.signIn.id = 'sso_attempt'
    auth.signIn.status = 'needs_first_factor'
    auth.signIn.supportedFirstFactors = [{ strategy: 'enterprise_sso' }]
    auth.signIn.ssoBypassFirstFactors = [
      {
        strategy: 'email_code',
        emailAddressId: 'idn_bypass',
        safeIdentifier: 'admin@acme.example',
      },
    ]
    auth.signIn.firstFactorVerification.status = 'unverified'
    auth.signIn.firstFactorVerification.strategy = 'enterprise_sso'
    auth.signIn.firstFactorVerification.error = {
      code: 'saml_response_invalid',
      longMessage: 'Your identity provider returned an invalid response.',
    }

    render(<SignInPage />)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your identity provider returned an invalid response.',
    )
    fireEvent.click(screen.getByRole('button', { name: "Can't use SSO?" }))

    expect(
      await screen.findByText(
        'We sent a verification code to admin@acme.example',
      ),
    ).toBeVisible()
    expect(
      auth.signInResource.prepareFirstFactor,
    ).toHaveBeenCalledExactlyOnceWith({
      strategy: 'email_code',
      emailAddressId: 'idn_bypass',
    })
    expect(auth.signIn.sso).not.toHaveBeenCalled()
  })

  it('does not send a sign-in back to the identity provider it returned from unfinished', async () => {
    auth.router.query = { resume: '1' }
    auth.signIn.id = 'sso_attempt'
    auth.signIn.status = 'needs_first_factor'
    auth.signIn.identifier = 'person@acme.example'
    auth.signIn.supportedFirstFactors = [{ strategy: 'enterprise_sso' }]
    auth.signIn.firstFactorVerification.status = 'unverified'
    auth.signIn.firstFactorVerification.strategy = 'enterprise_sso'

    render(<SignInPage />)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Single sign-on did not finish.',
    )
    expect(screen.getByRole('textbox', { name: 'Work email' })).toHaveValue(
      'person@acme.example',
    )
    expect(auth.signIn.sso).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => {
      expect(auth.signIn.sso).toHaveBeenCalledExactlyOnceWith(
        ENTERPRISE_SSO_REDIRECT,
      )
    })
  })

  it.each(['sign-in', 'sign-up'] as const)(
    'shows a failed %s returned from the provider',
    async (attempt) => {
      auth.router.query = { resume: '1' }
      const error = {
        code: 'oauth_access_denied',
        longMessage: 'You did not grant access to your Google account.',
      }
      if (attempt === 'sign-in') {
        auth.signIn.firstFactorVerification.status = 'unverified'
        auth.signIn.firstFactorVerification.error = error
      } else {
        auth.signUp.id = 'social-sign-up'
        auth.signUp.verifications.externalAccount.status = 'unverified'
        auth.signUp.verifications.externalAccount.error = error
      }

      render(<SignInPage />)

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'You did not grant access to your Google account.',
      )
      expect(
        screen.queryByRole('heading', { name: 'Complete your account' }),
      ).not.toBeInTheDocument()
    },
  )

  it('shows the sign-in form when a resumed callback left nothing to continue', async () => {
    auth.router.query = { resume: '1' }

    render(<SignInPage />)

    expect(
      await screen.findByRole('button', { name: 'Continue with Google' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Complete your account' }),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each(['needs_identifier', 'needs_first_factor'])(
    'finishes a sign-up handed over from a %s sign-in that found no account',
    async (status) => {
      auth.router.query = { resume: '1' }
      auth.signIn.status = status
      auth.signIn.supportedFirstFactors = [{ strategy: 'enterprise_sso' }]
      auth.signIn.firstFactorVerification.status = 'transferable'
      auth.signIn.firstFactorVerification.error = {
        code: 'external_account_not_found',
        longMessage: 'The External Account was not found.',
      }
      auth.signUp.id = 'social-sign-up'
      auth.signUp.missingFields = ['legal_accepted']

      render(<SignInPage />)

      await screen.findByRole('heading', { name: 'Complete your account' })
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(auth.signIn.sso).not.toHaveBeenCalled()
    },
  )

  it('sends a returned sign-up to the identity provider when the organization requires SSO', async () => {
    auth.router.query = { resume: '1' }
    auth.signUp.id = 'social-sign-up'
    auth.signUp.missingFields = ['enterprise_sso', 'legal_accepted']

    render(<SignInPage />)

    await waitFor(() => {
      expect(auth.signUp.sso).toHaveBeenCalledWith(ENTERPRISE_SSO_REDIRECT)
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows why a returned sign-up failed instead of sending it back to the identity provider', async () => {
    auth.router.query = { resume: '1' }
    auth.signUp.id = 'sso-sign-up'
    auth.signUp.missingFields = ['enterprise_sso']
    auth.signUp.verifications.externalAccount.status = 'unverified'
    auth.signUp.verifications.externalAccount.error = {
      code: 'enterprise_sso_user_attribute_missing',
      longMessage: 'Your identity provider did not send an email address.',
    }

    render(<SignInPage />)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your identity provider did not send an email address.',
    )
    expect(auth.signUp.sso).not.toHaveBeenCalled()
  })
})
