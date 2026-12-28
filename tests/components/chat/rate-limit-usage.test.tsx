import {
  formatTokenCount,
  RateLimitUsage,
} from '@/components/chat/rate-limit-usage'
import { getView, harnessAPI } from '@/services/harness/runtime'
import type { Frame, RateLimit } from '@/services/harness/types'
import { useThread } from '@/services/harness/use-thread'
import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
} from '@testing-library/react'
import { formatResetCountdown } from '@tinfoil/chat-ui/reset-countdown'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { client, testSession } from '../../harness-fixture'

vi.mock('@/components/chat/genui/registry', () => ({ GENUI_WIDGETS: [] }))
vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}))

const NOW = new Date('2026-07-24T10:15:30Z')

const hourly = (
  used: number,
  resetsAt = '2026-07-24T11:00:00Z',
): RateLimit => ({
  kind: 'hourly',
  resetsAt,
  inputTokens: { max: 2_000_000, used, remaining: 2_000_000 - used },
  outputTokens: { max: 100_000, used: 1_000, remaining: 99_000 },
})

async function refreshSession(rateLimit: RateLimit) {
  vi.mocked(harnessAPI().client.post).mockImplementation(async (path) => {
    if (path !== '/v1/session') throw new Error(`Unexpected request: ${path}`)
    return { ...structuredClone(testSession), rateLimit }
  })
  await act(async () => {
    await harnessAPI().refresh()
  })
}

describe('formatResetCountdown', () => {
  const now = NOW.getTime()

  it('shows only minutes under an hour and rounds up partial minutes', () => {
    expect(formatResetCountdown('2026-07-24T10:27:00Z', now)).toBe('12m')
  })

  it('shows hours and minutes past an hour', () => {
    expect(formatResetCountdown('2026-07-24T14:27:00Z', now)).toBe('4h 12m')
  })

  it('omits the minute part on an exact hour boundary', () => {
    expect(formatResetCountdown('2026-07-24T12:15:30Z', now)).toBe('2h')
  })

  it('returns null for past, empty, or invalid timestamps', () => {
    expect(formatResetCountdown('2026-07-24T10:15:30Z', now)).toBeNull()
    expect(formatResetCountdown('2026-07-24T09:00:00Z', now)).toBeNull()
    expect(formatResetCountdown('', now)).toBeNull()
    expect(formatResetCountdown('not-a-date', now)).toBeNull()
  })
})

describe('formatTokenCount', () => {
  it('clamps negative counts and preserves compact rounding', () => {
    expect(formatTokenCount(-1)).toBe('0')
    expect(formatTokenCount(750_000)).toBe('750K')
    expect(formatTokenCount(2_000_000)).toBe('2M')
    expect(formatTokenCount(1_250_000)).toBe('1.3M')
    expect(formatTokenCount(0)).toBe('0')
  })
})

describe('RateLimitUsage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('renders nothing until token budgets are known', async () => {
    const { container } = render(<RateLimitUsage isPremium />)
    expect(container).toBeEmptyDOMElement()

    await refreshSession({ kind: 'free_daily', maxRequests: 7, remaining: 5 })
    expect(container).toBeEmptyDOMElement()
  })

  it("renders the session's input and output budgets with a reset countdown", async () => {
    render(<RateLimitUsage isPremium />)

    await refreshSession({
      kind: 'free_daily',
      maxRequests: 7,
      remaining: 5,
      resetsAt: '2026-07-25T00:00:00Z',
      inputTokens: { max: 2_000_000, used: 500_000, remaining: 1_500_000 },
      outputTokens: { max: 100_000, used: 90_000, remaining: 10_000 },
    })

    expect(screen.getByText('Daily usage')).toBeInTheDocument()
    expect(screen.getByText('Resets in 13h 45m')).toBeInTheDocument()
    expect(screen.getByText('500K / 2M')).toBeInTheDocument()
    expect(screen.getByText('90K / 100K')).toBeInTheDocument()
    expect(
      screen.getByRole('progressbar', { name: 'Input token usage' }),
    ).toHaveAttribute('aria-valuenow', '25')
    expect(
      screen.getByRole('progressbar', { name: 'Output token usage' }),
    ).toHaveAttribute('aria-valuenow', '90')
  })

  it('counts down to the reported refill and reads the next one when it arrives', async () => {
    render(<RateLimitUsage isPremium />)
    await refreshSession({
      ...hourly(500_000, '2026-07-24T13:00:00Z'),
      windowHours: 5,
    })
    expect(screen.getByText('5-hour usage')).toBeInTheDocument()
    expect(screen.getByText('Next refill in 2h 45m')).toBeInTheDocument()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(31 * 1000)
    })
    expect(screen.getByText('Next refill in 2h 44m')).toBeInTheDocument()

    client.refreshUsage.mockImplementationOnce(async () => {
      client.onRateLimit?.({
        ...hourly(100_000, '2026-07-24T15:00:00Z'),
        windowHours: 5,
      })
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(164 * 60 * 1000)
    })
    expect(screen.getByText('Next refill in 2h')).toBeInTheDocument()
    expect(screen.getByText('100K / 2M')).toBeInTheDocument()
  })

  it('shows the Pro session deadline only between first use and reset', async () => {
    const sessionEnd = '2026-07-24T10:16:00.000001Z'
    const dayEnd = '2026-07-25T02:00:00Z'
    const monthEnd = '2026-08-01T00:00:00Z'
    const quota = (used: number, dayUsed: number, label?: string) => ({
      kind: 'hourly' as const,
      plan: 'pro',
      plan_name: 'Tinfoil Plus',
      windows: [
        {
          id: 'session',
          window_hours: 5,
          used_percent: used,
          used_percent_label: label,
          resets_at: used ? sessionEnd : monthEnd,
          resets_in_full: used > 0,
        },
        {
          id: 'day',
          window_hours: 24,
          used_percent: dayUsed,
          resets_at: dayUsed ? dayEnd : monthEnd,
          resets_in_full: dayUsed > 0,
        },
        { id: 'month', used_percent: dayUsed ? 3 : 0, resets_at: monthEnd },
      ],
    })
    const resetLabel = (date: string) =>
      `Resets ${new Date(date).toLocaleString(undefined, {
        dateStyle: 'short',
        timeStyle: 'medium',
      })}`
    const caption = (name: string) =>
      screen.getByRole('progressbar', { name }).nextElementSibling
    render(<RateLimitUsage isPremium />)
    act(() => client.onRateLimit?.(quota(0, 0)))
    expect(screen.getByText('Tinfoil Plus')).toBeInTheDocument()
    expect(screen.getAllByText('0% used')).toHaveLength(3)
    expect(caption('5 hours')).toBeNull()
    expect(caption('24 hours')).toBeNull()
    expect(screen.getByText(resetLabel(monthEnd))).toBeInTheDocument()

    act(() => client.onRateLimit?.(quota(0.0001, 99.9999)))
    for (const [name, percent] of [
      ['5 hours', '0.0001'],
      ['24 hours', '99.9999'],
    ]) {
      const meter = screen.getByRole('progressbar', { name })
      expect(screen.getByText(`${percent}% used`)).toBeInTheDocument()
      expect(meter).toHaveAttribute('aria-valuenow', percent)
      expect(meter).toHaveAttribute('aria-valuetext', `${percent}%`)
    }

    act(() => client.onRateLimit?.(quota(0.01, 30, '<0.1%')))
    expect(screen.getByText('<0.1% used')).toBeInTheDocument()
    expect(
      screen.getByRole('progressbar', { name: '5 hours' }),
    ).toHaveAttribute('aria-valuetext', '<0.1%')
    expect(caption('5 hours')).toHaveTextContent(
      resetLabel('2026-07-24T10:16:01Z'),
    )
    client.refreshUsage.mockImplementationOnce(async () => {
      client.onRateLimit?.(quota(0, 30))
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(31 * 1000)
    })
    expect(caption('5 hours')).toBeNull()
    expect(screen.getByText(resetLabel(dayEnd))).toBeInTheDocument()
    expect(screen.getByText(resetLabel(monthEnd))).toBeInTheDocument()
    expect(
      screen.getByRole('progressbar', { name: '5 hours' }),
    ).toHaveAttribute('aria-valuenow', '0')
  })

  it('shows Ultra daily and billing month usage without a session', () => {
    render(<RateLimitUsage isPremium />)
    const ultraUsage = {
      kind: 'hourly',
      plan: 'ultra',
      plan_name: 'Tinfoil Premier',
      windows: [
        { id: 'month', used_percent: 12, resets_at: '2026-08-01T00:00:00Z' },
        {
          id: 'day',
          window_hours: 24,
          used_percent: 45,
          resets_at: '2026-07-25T10:00:00Z',
        },
      ],
    }
    act(() => client.onRateLimit?.(ultraUsage))
    expect(screen.getByText('Tinfoil Premier')).toBeInTheDocument()
    expect(screen.getAllByRole('progressbar')).toHaveLength(2)
    expect(
      screen.getByRole('progressbar', { name: '24 hours' }),
    ).toHaveAttribute('aria-valuenow', '45')
    expect(
      screen.getByRole('progressbar', { name: 'Billing month' }),
    ).toHaveAttribute('aria-valuenow', '12')
  })

  it('keeps pro usage without guessing missing names or durations', () => {
    render(<RateLimitUsage isPremium />)
    const proUsage = {
      kind: 'hourly' as const,
      plan: 'pro',
      windows: [
        { id: 'session', used_percent: 25, resets_at: '2026-07-24T13:00:00Z' },
        { id: 'day', used_percent: 15, resets_at: '2026-07-25T10:00:00Z' },
        { id: 'month', used_percent: 5, resets_at: '2026-08-01T00:00:00Z' },
      ],
    }
    act(() => client.onRateLimit?.(proUsage))
    expect(screen.getByText('Usage')).toBeInTheDocument()
    for (const plan_name of ['  ', 42]) {
      const unnamed = { ...proUsage, plan_name }
      act(() => client.onRateLimit?.(unnamed))
      expect(screen.getByText('Usage')).toBeInTheDocument()
    }
    expect(
      screen.getByRole('progressbar', { name: 'Session' }),
    ).toHaveAttribute('aria-valuenow', '25')
    expect(screen.getByRole('progressbar', { name: 'Day' })).toHaveAttribute(
      'aria-valuenow',
      '15',
    )
  })

  it('renders the reported Chat durations without labeling the plan Tinfoil Pro', () => {
    const sessionEnd = '2026-07-24T13:00:00Z'
    const dayEnd = '2026-07-25T10:00:00Z'
    const monthEnd = '2026-08-01T00:00:00Z'
    const chatUsage = {
      kind: 'hourly' as const,
      plan: 'chat',
      plan_name: 'Tinfoil Chat',
      windows: [
        {
          id: 'session',
          window_hours: 4,
          used_percent: 42.9,
          resets_at: sessionEnd,
          resets_in_full: true,
        },
        {
          id: 'day',
          window_hours: 12,
          used_percent: 21,
          resets_at: dayEnd,
          resets_in_full: true,
        },
        {
          id: 'month',
          used_percent: 5,
          resets_at: monthEnd,
          resets_in_full: true,
        },
      ],
    }
    render(<RateLimitUsage isPremium />)
    act(() => client.onRateLimit?.(chatUsage))
    expect(screen.getByText('Usage')).toBeInTheDocument()
    expect(screen.queryByText('Tinfoil Pro')).not.toBeInTheDocument()
    expect(
      screen.getByRole('progressbar', { name: '4 hours' }),
    ).toHaveAttribute('aria-valuenow', '42.9')
    expect(
      screen.getByRole('progressbar', { name: '12 hours' }),
    ).toHaveAttribute('aria-valuenow', '21')
    expect(
      screen.getByRole('progressbar', { name: 'Billing month' }),
    ).toHaveAttribute('aria-valuenow', '5')
    expect(screen.getByText('42.9% used')).toBeInTheDocument()
    expect(screen.getByText('21% used')).toBeInTheDocument()
    expect(screen.getByText('5% used')).toBeInTheDocument()

    const updatedUsage = {
      ...chatUsage,
      windows: [
        { ...chatUsage.windows[0], used_percent: 100 },
        {
          ...chatUsage.windows[1],
          used_percent: 99.99,
          used_percent_label: '>99.9%',
        },
        {
          ...chatUsage.windows[2],
          used_percent: 0.87,
          used_percent_label: '0.9%',
        },
      ],
    }
    act(() => client.onRateLimit?.(updatedUsage))
    expect(screen.getByText('100% used')).toBeInTheDocument()
    expect(screen.getByText('>99.9% used')).toBeInTheDocument()
    expect(screen.getByText('0.9% used')).toBeInTheDocument()
    const month = screen.getByRole('progressbar', { name: 'Billing month' })
    expect(month).toHaveAttribute('aria-valuenow', '0.87')
    expect(month).toHaveAttribute('aria-valuetext', '0.9%')
  })

  it('refreshes rolling usage without promising a daily reset', async () => {
    const quota = (used: number, refill: string) => ({
      kind: 'hourly' as const,
      plan: 'pro',
      windows: [
        { id: 'session', used_percent: 0, resets_at: '2026-07-24T15:15:30Z' },
        { id: 'day', window_hours: 24, used_percent: used, resets_at: refill },
        { id: 'month', used_percent: 7, resets_at: '2026-08-01T00:00:00Z' },
      ],
    })
    render(<RateLimitUsage isPremium />)
    act(() => client.onRateLimit?.(quota(13, '2026-07-24T10:15:31Z')))
    expect(screen.getByText('Refills gradually')).toBeInTheDocument()
    expect(screen.getAllByText(/^Resets /)).toHaveLength(1)
    expect(
      screen.getByRole('progressbar', { name: '24 hours' }),
    ).toHaveAttribute('aria-valuenow', '13')
    client.refreshUsage.mockImplementationOnce(async () => {
      client.onRateLimit?.(quota(12, '2026-07-24T10:16:01Z'))
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(
      screen.getByRole('progressbar', { name: '24 hours' }),
    ).toHaveAttribute('aria-valuenow', '12')
    expect(screen.getByText('Refills gradually')).toBeInTheDocument()
  })

  it('hides known budgets without a confirmed subscription and after it ends', async () => {
    const { container, rerender } = render(<RateLimitUsage isPremium={false} />)
    await refreshSession(hourly(0))
    expect(container).toBeEmptyDOMElement()

    rerender(<RateLimitUsage isPremium />)
    expect(screen.getByText('Usage')).toBeInTheDocument()
    expect(screen.getByText('0 / 2M')).toBeInTheDocument()

    rerender(<RateLimitUsage isPremium={false} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('clears an old quota when renewed access has no usage limits', async () => {
    const { container } = render(<RateLimitUsage isPremium />)
    await refreshSession(hourly(500_000))
    expect(screen.getByText('500K / 2M')).toBeInTheDocument()
    act(() => client.onRateLimit?.({ kind: null }))
    expect(getView().rateLimit).toEqual({ kind: null })
    expect(container).toBeEmptyDOMElement()
  })

  it('shows no daily quota once one of a kind this client does not know is reported', async () => {
    const { container } = render(<RateLimitUsage isPremium />)
    await refreshSession({ ...hourly(500_000), kind: 'free_daily' })
    expect(screen.getByText('500K / 2M')).toBeInTheDocument()

    await refreshSession({ ...hourly(1_500_000), kind: 'monthly' })

    expect(getView().rateLimit).toBeUndefined()
    expect(container).toBeEmptyDOMElement()
  })
})

describe('usage reported by runs', () => {
  beforeEach(() => {
    // A finished run refreshes the session.
    client.post.mockImplementation(async (path: string) => {
      if (path !== '/v1/session') throw new Error(`Unexpected request: ${path}`)
      return structuredClone(testSession)
    })
  })

  afterEach(cleanup)

  function run(runId: string, started: RateLimit, ended: Frame['event']) {
    return async function* (): AsyncGenerator<Frame> {
      const frames: Frame['event'][] = [
        {
          type: 'RUN_STARTED',
          threadId: 'thread-1',
          runId,
          instance: 'instance-1',
        },
        {
          type: 'STATE_SNAPSHOT',
          snapshot: {
            thread: {
              id: 'thread-1',
              title: 'New Chat',
              titleState: 'placeholder',
              createdAt: '2026-07-24T10:15:30Z',
              updatedAt: '2026-07-24T10:15:30Z',
              activityAt: '2026-07-24T10:15:30Z',
              projectId: null,
              model: 'test-model',
              webSearchEnabled: true,
              pinned: false,
              contextUsage: null,
              activeRun: {
                runId,
                expiresAt: '2026-07-24T10:25:30Z',
                instance: 'instance-1',
              },
              messageCount: 1,
            },
            queue: [],
            rateLimit: started,
          },
        },
        ended,
      ]
      for (const [id, event] of frames.entries()) yield { id, event }
    }
  }

  it('shows the quota each run reports as it ends, as the harness counted it', async () => {
    render(<RateLimitUsage isPremium />)
    const { result } = renderHook(() => useThread())

    client.events.mockImplementationOnce(
      run('run-1', hourly(500_000), {
        type: 'RUN_FINISHED',
        threadId: 'thread-1',
        runId: 'run-1',
        metadata: {
          rateLimit: hourly(600_000),
          usage: {
            prompt_tokens: 100_000,
            completion_tokens: 0,
            total_tokens: 100_000,
          },
        },
      }),
    )
    await act(() => result.current.send({ content: 'first' }))
    expect(getView().rateLimit).toEqual(hourly(600_000))
    expect(screen.getByText('600K / 2M')).toBeInTheDocument()

    // A later count may be lower, as when the harness refunds a stopped run.
    client.events.mockImplementationOnce(
      run('run-2', hourly(600_000), {
        type: 'RUN_FINISHED',
        threadId: 'thread-1',
        runId: 'run-2',
        metadata: { rateLimit: hourly(450_000) },
      }),
    )
    await act(() => result.current.send({ content: 'second' }))
    expect(getView().rateLimit).toEqual(hourly(450_000))
    expect(screen.getByText('450K / 2M')).toBeInTheDocument()

    const exhausted: RateLimit = {
      kind: 'hourly',
      resetsAt: '2026-07-24T11:00:00Z',
      inputTokens: { max: 2_000_000, used: 2_000_000, remaining: 0 },
      outputTokens: { max: 100_000, used: 4_000, remaining: 96_000 },
    }
    client.events.mockImplementationOnce(
      run('run-3', hourly(450_000), {
        type: 'RUN_ERROR',
        threadId: 'thread-1',
        runId: 'run-3',
        code: 'QUOTA_EXHAUSTED',
        message: 'The hourly usage limit is reached',
        action: 'wait',
        metadata: { rateLimit: exhausted },
      }),
    )
    await act(() => result.current.send({ content: 'third' }))
    expect(getView().rateLimit).toEqual(exhausted)
    expect(screen.getByText('2M / 2M')).toBeInTheDocument()
  })

  it('debits the mint quota when the terminal report has no quota kind', async () => {
    const { result } = renderHook(() => useThread())
    client.events.mockImplementationOnce(
      run('run-1', hourly(500_000), {
        type: 'RUN_FINISHED',
        threadId: 'thread-1',
        runId: 'run-1',
        metadata: {
          rateLimit: { kind: null },
          usage: {
            prompt_tokens: 100_000,
            completion_tokens: 0,
            total_tokens: 100_000,
          },
        },
      }),
    )
    await act(() => result.current.send({ content: 'first' }))
    expect(getView().rateLimit).toEqual(hourly(600_000))
  })

  it('debits the mint quota when the run reports a quota of a kind this client does not know', async () => {
    render(<RateLimitUsage isPremium />)
    const { result } = renderHook(() => useThread())
    act(() => client.onRateLimit?.(hourly(500_000)))
    const monthly: RateLimit = { ...hourly(1_500_000), kind: 'monthly' }
    client.events.mockImplementationOnce(
      run('run-1', monthly, {
        type: 'RUN_FINISHED',
        threadId: 'thread-1',
        runId: 'run-1',
        metadata: {
          rateLimit: monthly,
          usage: {
            prompt_tokens: 100_000,
            completion_tokens: 0,
            total_tokens: 100_000,
          },
        },
      }),
    )
    await act(() => result.current.send({ content: 'first' }))
    expect(getView().rateLimit).toEqual(hourly(600_000))
    expect(screen.getByText('600K / 2M')).toBeInTheDocument()
  })
})
