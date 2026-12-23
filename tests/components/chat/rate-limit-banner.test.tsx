import {
  RateLimitBanner,
  shouldShowRateLimitBanner,
} from '@/components/chat/rate-limit-banner'
import { useRateLimit } from '@/hooks/use-rate-limit'
import { harnessAPI } from '@/services/harness/runtime'
import type { RateLimit } from '@/services/harness/types'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { testSession } from '../../harness-fixture'

vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}))

const RESET_AT = '2026-09-26T11:00:00Z'

describe('shouldShowRateLimitBanner', () => {
  it.each([
    { name: 'no quota', rateLimit: null, visible: false },
    {
      name: 'an unmetered account',
      rateLimit: { kind: null, maxRequests: 0, remaining: 0 },
      visible: false,
    },
    {
      name: 'a quota above the warning threshold',
      rateLimit: { kind: 'free_daily', maxRequests: 10, remaining: 4 },
      visible: false,
    },
    {
      name: 'a quota at the warning threshold',
      rateLimit: { kind: 'free_daily', maxRequests: 10, remaining: 3 },
      visible: true,
    },
  ])('returns $visible for $name', ({ rateLimit, visible }) => {
    expect(shouldShowRateLimitBanner(rateLimit as RateLimit | null)).toBe(
      visible,
    )
  })
})

describe('RateLimitBanner', () => {
  it.each(['max', 'chat'] as const)(
    'shows the first whole second to retry when multiple %s limits apply',
    (plan) => {
      const limit = {
        kind: 'hourly' as const,
        plan,
        remaining: 0,
        resetsAt: '2026-09-26T11:00:00.512473Z',
        windows: [
          {
            id: 'session',
            used_percent: 100,
            resets_at: '2026-09-26T10:00:00Z',
          },
          {
            id: 'day',
            used_percent: 100,
            resets_at: '2026-09-26T11:00:00.512473Z',
          },
          { id: 'month', used_percent: 10, resets_at: '2026-10-01T00:00:00Z' },
        ],
      }
      render(<RateLimitBanner rateLimit={limit} />)
      const retry = new Date('2026-09-26T11:00:01Z').toLocaleString()
      expect(screen.getByRole('status')).toHaveTextContent(
        `try again at ${retry}`,
      )
    },
  )

  it.each([
    { remaining: 1, text: '1 free message left today' },
    { remaining: 3, text: '3 free messages left today' },
  ])(
    'counts down the remaining free messages politely ($remaining left)',
    ({ remaining, text }) => {
      render(
        <RateLimitBanner
          rateLimit={{ kind: 'free_daily', maxRequests: 10, remaining }}
        />,
      )
      const status = screen.getByRole('status')
      expect(status).toHaveTextContent(new RegExp(`^${text}$`))
      expect(status).toHaveAttribute('aria-live', 'polite')
    },
  )

  it('announces an exhausted free daily quota without an hourly recheck', () => {
    render(
      <RateLimitBanner
        rateLimit={{
          maxRequests: 3,
          remaining: 0,
          resetsAt: RESET_AT,
          kind: 'free_daily',
        }}
        onCheckAgain={vi.fn()}
      />,
    )
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent(/^No free messages left today$/)
    expect(status).toHaveAttribute('aria-live', 'assertive')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it.each([
    {
      resetsAt: RESET_AT,
      text: /^You've reached your 5-hour usage limit — resets at \d{1,2}:\d{2}/,
    },
    {
      resetsAt: 'not-a-date',
      text: /^You've reached your 5-hour usage limit$/,
    },
  ])(
    'shows when an hourly limit resets only for a valid time: $resetsAt',
    ({ resetsAt, text }) => {
      render(
        <RateLimitBanner
          rateLimit={{
            maxRequests: 50,
            remaining: 0,
            windowHours: 5,
            resetsAt,
            kind: 'hourly',
          }}
        />,
      )
      expect(screen.getByRole('status')).toHaveTextContent(text)
    },
  )

  it.each([
    {
      kind: 'hourly',
      reason: 'insufficient_credits',
      note: 'Add API credits to keep chatting now.',
      linked: true,
    },
    {
      kind: 'hourly',
      reason: 'spend_limit',
      note: 'Your API spend limit has been reached.',
      linked: false,
    },
    { kind: 'hourly', reason: 'restricted', note: null, linked: false },
    {
      kind: 'free_daily',
      reason: 'insufficient_credits',
      note: null,
      linked: false,
    },
  ] as const)(
    'says what the user can do about a $kind limit the owner cannot pay past ($reason)',
    ({ kind, reason, note, linked }) => {
      render(
        <RateLimitBanner
          rateLimit={{ kind, maxRequests: 3, remaining: 0, resetsAt: RESET_AT }}
          credits={{ mode: 'unavailable', reason }}
        />,
      )
      const status = screen.getByRole('status')
      if (note) expect(status).toHaveTextContent(note)
      else expect(status).not.toHaveTextContent(/API (credits|spend)/)
      if (linked)
        expect(screen.getByRole('link', { name: note })).toHaveAttribute(
          'href',
          'https://dash.tinfoil.sh/?tab=billing#credits',
        )
      else expect(screen.queryByRole('link')).not.toBeInTheDocument()
    },
  )
})

describe('hourly limit recheck', () => {
  const capped: RateLimit = {
    kind: 'hourly',
    windowHours: 2,
    maxRequests: 0,
    remaining: 0,
    resetsAt: RESET_AT,
    inputTokens: { max: 1_000, used: 1_000, remaining: 0 },
  }
  const session = vi.fn<() => Promise<unknown>>()

  function LiveBanner() {
    const rateLimit = useRateLimit()
    return shouldShowRateLimitBanner(rateLimit) ? (
      <RateLimitBanner
        rateLimit={rateLimit}
        onCheckAgain={() => harnessAPI().refresh()}
      />
    ) : null
  }

  beforeEach(async () => {
    session.mockReset().mockResolvedValueOnce({
      ...structuredClone(testSession),
      rateLimit: capped,
    })
    vi.mocked(harnessAPI().client.post).mockImplementation(async (path) => {
      if (path !== '/v1/session') throw new Error(`Unexpected request: ${path}`)
      return session()
    })
    await act(async () => {
      await harnessAPI().refresh()
    })
  })

  it('rechecks the session, disables duplicate clicks, and removes the banner when access returns', async () => {
    render(<LiveBanner />)
    expect(screen.getByRole('status')).toHaveTextContent('2-hour usage limit')
    let respond!: (value: unknown) => void
    session.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          respond = resolve
        }),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    expect(screen.getByRole('button', { name: 'Checking…' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Checking…' }))
    expect(session).toHaveBeenCalledTimes(2)

    await act(async () =>
      respond({
        ...structuredClone(testSession),
        rateLimit: {
          kind: 'hourly',
          resetsAt: RESET_AT,
          inputTokens: { max: 1_000, used: 1_000, remaining: 0 },
        },
      }),
    )
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('keeps the limit visible and re-enables the action after a failed recheck', async () => {
    render(<LiveBanner />)
    session.mockRejectedValueOnce(new Error('offline'))

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    })

    expect(screen.getByRole('status')).toHaveTextContent('2-hour usage limit')
    expect(screen.getByRole('button', { name: 'Check again' })).toBeEnabled()
  })
})
