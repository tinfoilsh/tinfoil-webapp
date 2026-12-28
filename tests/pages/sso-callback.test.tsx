import SsoCallbackPage from '@/pages/sso-callback'
import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const callback = vi.hoisted(() => ({
  props: null as Record<string, unknown> | null,
  isReady: true,
  query: {} as Record<string, string | undefined>,
}))

vi.mock('@clerk/react', () => ({
  AuthenticateWithRedirectCallback: (props: Record<string, unknown>) => {
    callback.props = props
    return null
  },
}))

vi.mock('next/router', () => ({
  useRouter: () => ({ isReady: callback.isReady, query: callback.query }),
}))

describe('SsoCallbackPage', () => {
  beforeEach(() => {
    callback.props = null
    callback.isReady = true
    callback.query = {}
  })

  it('waits for the router query before rendering the callback handler', () => {
    callback.isReady = false
    callback.query = { redirect_url: '/settings' }

    render(<SsoCallbackPage />)

    expect(callback.props).toBeNull()
    expect(
      within(screen.getByRole('main')).getByRole('status', { hidden: false }),
    ).toBeVisible()
  })

  it('shows the sign-in card while the callback is processed', () => {
    render(<SsoCallbackPage />)

    expect(
      within(screen.getByRole('main')).getByRole('status', { hidden: false }),
    ).toBeVisible()
    expect(callback.props).not.toBeNull()
  })

  // Clerk sends steps it cannot finish, and failed attempts, to these URLs.
  // Its defaults leave Chat for the hosted sign-in page.
  it.each([
    ['/settings', '/settings', '/signin?resume=1&redirect_url=%2Fsettings'],
    [
      '/project/p1?tab=files&q=private#send=cHJpdmF0ZQ==',
      '/project/p1?tab=files',
      '/signin?resume=1&redirect_url=%2Fproject%2Fp1%3Ftab%3Dfiles',
    ],
    ['https://example.com/settings', '/', '/signin?resume=1'],
    ['/\t/evil.com', '/', '/signin?resume=1'],
    [undefined, '/', '/signin?resume=1'],
  ])(
    'returns every unfinished or failed attempt to the sign-in page (%s)',
    (redirectUrl, fallbackRedirectUrl, resumeUrl) => {
      callback.query = { redirect_url: redirectUrl }

      render(<SsoCallbackPage />)

      expect(callback.props).toEqual({
        signInUrl: resumeUrl,
        signUpUrl: resumeUrl,
        secondFactorUrl: resumeUrl,
        firstFactorUrl: resumeUrl,
        continueSignUpUrl: resumeUrl,
        signInFallbackRedirectUrl: fallbackRedirectUrl,
        signUpFallbackRedirectUrl: fallbackRedirectUrl,
        enterpriseConnectionsUrl: resumeUrl,
        verifyEmailAddressUrl: resumeUrl,
        verifyPhoneNumberUrl: resumeUrl,
        resetPasswordUrl: resumeUrl,
        signInProtectCheckUrl: resumeUrl,
        signUpProtectCheckUrl: resumeUrl,
      })
    },
  )
})
