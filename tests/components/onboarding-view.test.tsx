import { OnboardingView } from '@/components/onboarding/onboarding-view'
import { SETTINGS_HAS_SEEN_ONBOARDING } from '@/constants/storage-keys'
import OnboardingFlowDevPage from '@/pages/dev/onboarding-flow'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MotionGlobalConfig } from 'framer-motion'
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

const mocks = vi.hoisted(() => ({
  useUser: vi.fn(),
  logError: vi.fn(),
}))

vi.mock('@clerk/react', () => ({
  useUser: mocks.useUser,
}))

vi.mock('@/utils/error-handling', () => ({
  logError: mocks.logError,
}))

async function advanceToPrivacy() {
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  await screen.findByRole('heading', { name: 'Private, by Design.' })
}

async function advanceToSafeguards() {
  await advanceToPrivacy()
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  await screen.findByRole('heading', { name: 'Tending the Garden' })
}

// Get Started closes onboarding once the safeguards check has popped, which
// is at once here, so no test waits on time.
beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true
})
afterAll(() => {
  MotionGlobalConfig.skipAnimations = false
})

describe('OnboardingView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.useUser.mockReturnValue({ user: null })
  })

  it('shows safeguards last and only persists completion after Get Started', async () => {
    const update = vi.fn().mockResolvedValue(undefined)
    mocks.useUser.mockReturnValue({
      user: { unsafeMetadata: { existing: true }, updateMetadata: update },
    })
    const onComplete = vi.fn()
    render(<OnboardingView onComplete={onComplete} />)

    await advanceToPrivacy()
    fireEvent.click(screen.getByRole('button', { name: 'Toggle privacy' }))
    expect(
      screen.queryByRole('button', { name: 'Get Started' }),
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))

    expect(
      await screen.findByRole('heading', { name: 'Tending the Garden' }),
    ).toBeInTheDocument()
    expect(onComplete).not.toHaveBeenCalled()
    expect(localStorage.getItem(SETTINGS_HAS_SEEN_ONBOARDING)).toBeNull()
    expect(update).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Get Started' }))
    // The safeguards check pops before onboarding closes.
    expect(onComplete).not.toHaveBeenCalled()
    expect(localStorage.getItem(SETTINGS_HAS_SEEN_ONBOARDING)).toBeNull()
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1))
    expect(localStorage.getItem(SETTINGS_HAS_SEEN_ONBOARDING)).toBe('true')
    expect(update).toHaveBeenCalledWith({
      unsafeMetadata: { has_completed_onboarding: true },
    })
  })

  it('shows safeguards in the dev flow and reopens without persisting completion', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    const update = vi.fn()
    mocks.useUser.mockReturnValue({
      user: { unsafeMetadata: {}, updateMetadata: update },
    })
    render(<OnboardingFlowDevPage />)

    fireEvent.click(
      await screen.findByRole('button', { name: /Open onboarding/ }),
    )
    expect(
      await screen.findByRole('heading', { name: 'Why Tinfoil Chat' }),
    ).toBeInTheDocument()

    await advanceToSafeguards()
    fireEvent.click(screen.getByRole('button', { name: 'Get Started' }))

    expect(await screen.findByText('onComplete()')).toBeInTheDocument()
    await waitFor(() => {
      expect(
        screen.queryByRole('heading', { name: 'Tending the Garden' }),
      ).not.toBeInTheDocument()
    })
    expect(localStorage.getItem(SETTINGS_HAS_SEEN_ONBOARDING)).toBeNull()
    expect(update).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: /Open onboarding/ }))
    expect(
      await screen.findByRole('heading', { name: 'Why Tinfoil Chat' }),
    ).toBeInTheDocument()
    await advanceToPrivacy()
    expect(
      screen.getByRole('button', { name: 'Toggle privacy' }),
    ).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(
      await screen.findByRole('heading', { name: 'Tending the Garden' }),
    ).toBeInTheDocument()
  })

  it('enables privacy when Continue is pressed without toggling', async () => {
    const onComplete = vi.fn()
    render(<OnboardingView onComplete={onComplete} persistCompletion={false} />)

    await advanceToPrivacy()

    const privacySwitch = screen.getByRole('button', {
      name: 'Toggle privacy',
    })
    expect(privacySwitch).toHaveAttribute('aria-pressed', 'false')

    const continueBtn = screen.getByRole('button', { name: 'Continue' })
    fireEvent.click(continueBtn)
    expect(onComplete).not.toHaveBeenCalled()
    expect(privacySwitch).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await screen.findByRole('heading', { name: 'Tending the Garden' })
    expect(onComplete).not.toHaveBeenCalled()
    const getStarted = screen.getByRole('button', { name: 'Get Started' })
    fireEvent.click(getStarted)
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1))
  })

  it('finishes onboarding and updates the account when local storage throws', async () => {
    const update = vi.fn().mockResolvedValue(undefined)
    mocks.useUser.mockReturnValue({
      user: { unsafeMetadata: { existing: true }, updateMetadata: update },
    })
    const onComplete = vi.fn()
    render(<OnboardingView onComplete={onComplete} />)
    await advanceToSafeguards()

    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage unavailable', 'SecurityError')
    })
    fireEvent.click(screen.getByRole('button', { name: 'Get Started' }))

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1))
    expect(localStorage.getItem(SETTINGS_HAS_SEEN_ONBOARDING)).toBeNull()
    expect(update).toHaveBeenCalledWith({
      unsafeMetadata: { has_completed_onboarding: true },
    })
  })

  it('logs metadata failures without blocking completion', async () => {
    const error = new Error('Clerk unavailable')
    const update = vi.fn().mockRejectedValue(error)
    mocks.useUser.mockReturnValue({
      user: { unsafeMetadata: {}, updateMetadata: update },
    })
    const onComplete = vi.fn()
    render(<OnboardingView onComplete={onComplete} />)

    await advanceToSafeguards()
    fireEvent.click(screen.getByRole('button', { name: 'Get Started' }))

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1))
    expect(localStorage.getItem(SETTINGS_HAS_SEEN_ONBOARDING)).toBe('true')
    await waitFor(() => {
      expect(mocks.logError).toHaveBeenCalledWith(
        'Could not persist onboarding completion',
        error,
        {
          component: 'OnboardingView',
          action: 'markCompleted',
        },
      )
    })
  })
})
