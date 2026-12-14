import SsoCallbackPage from '@/pages/sso-callback'
import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const callback = vi.hoisted(() => ({
  props: null as Record<string, unknown> | null,
  query: {} as Record<string, string | undefined>,
}))

vi.mock('@clerk/react', () => ({
  AuthenticateWithRedirectCallback: (props: Record<string, unknown>) => {
    callback.props = props
    return null
  },
}))

vi.mock('next/router', () => ({
  useRouter: () => ({ isReady: true, query: callback.query }),
}))

describe('SsoCallbackPage', () => {
  beforeEach(() => {
    callback.props = null
    callback.query = {}
  })

  // Clerk sends steps it cannot finish, and failed attempts, to these URLs.
  // Its defaults leave Chat for the hosted sign-in page.
  it.each([
    ['/settings', '/signin?resume=1&redirect_url=%2Fsettings'],
    ['https://example.com/settings', '/signin?resume=1'],
    [undefined, '/signin?resume=1'],
  ])(
    'returns every unfinished or failed attempt to the sign-in page (%s)',
    (redirectUrl, resumeUrl) => {
      callback.query = { redirect_url: redirectUrl }

      render(<SsoCallbackPage />)

      expect(callback.props).toEqual({
        signInUrl: resumeUrl,
        signUpUrl: resumeUrl,
        secondFactorUrl: resumeUrl,
        firstFactorUrl: resumeUrl,
        continueSignUpUrl: resumeUrl,
      })
    },
  )
})
