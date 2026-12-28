import { WebTimerManager } from '@/services/harness/web-timers'
import { act, fireEvent, render, screen } from '@testing-library/react'
import {
  extractLatestTimerDirective,
  isTimerWakeupMessage,
  nextTimerFireAt,
  parseScheduledTimer,
  timerWakeupPrompt,
  type ScheduledTimer,
} from '@tinfoil/chat-client/timers'
import {
  TimerBanner,
  TimerCallStep,
  TimerWakeupLabel,
} from '@tinfoil/chat-ui/timer-banner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

function sampleTimer(overrides: Partial<ScheduledTimer> = {}): ScheduledTimer {
  return {
    id: 'tmr_1',
    fireAt: new Date(Date.now() + 60_000).toISOString(),
    delaySeconds: 60,
    repeat: false,
    reason: 'Check NVDA stock price',
    ...overrides,
  }
}

describe('timer helpers', () => {
  it('picks the latest timer directive in the most recent assistant message', () => {
    const earlierTimer = sampleTimer({
      id: 'tmr_old',
      reason: 'Older check',
    })
    const timer = sampleTimer()
    const directive = extractLatestTimerDirective([
      {
        role: 'assistant',
        timeline: [
          {
            id: 't0',
            type: 'tool_call',
            toolCallId: 'c0',
            name: 'set_timer',
            result: { status: 'scheduled', timer: earlierTimer },
          },
        ],
      },
      {
        role: 'user',
      },
      {
        role: 'assistant',
        timeline: [
          {
            id: 't1',
            type: 'tool_call',
            toolCallId: 'c1',
            name: 'set_timer',
            result: { status: 'scheduled', timer },
          },
          {
            id: 't2',
            type: 'tool_call',
            toolCallId: 'c2',
            name: 'cancel_timer',
            result: { status: 'cancelled' },
          },
        ],
      },
    ])
    expect(directive).toEqual({ kind: 'cancel' })
  })

  it('advances repeating timers by interval or next wall-clock occurrence', () => {
    const base = new Date(2026, 11, 27, 10, 30, 0).getTime()
    const intervalNext = nextTimerFireAt(
      sampleTimer({ delaySeconds: 300, repeat: true }),
      base,
    )
    expect(Date.parse(intervalNext)).toBe(base + 300_000)

    const laterToday = nextTimerFireAt(
      sampleTimer({
        delaySeconds: undefined,
        timeOfDay: '14:15',
        repeat: true,
      }),
      base,
    )
    const laterDate = new Date(laterToday)
    expect(laterDate.getFullYear()).toBe(2026)
    expect(laterDate.getMonth()).toBe(11)
    expect(laterDate.getDate()).toBe(27)
    expect(laterDate.getHours()).toBe(14)
    expect(laterDate.getMinutes()).toBe(15)

    const tomorrow = nextTimerFireAt(
      sampleTimer({
        delaySeconds: undefined,
        timeOfDay: '08:00',
        repeat: true,
      }),
      base,
    )
    const tomorrowDate = new Date(tomorrow)
    expect(tomorrowDate.getDate()).toBe(28)
    expect(tomorrowDate.getHours()).toBe(8)
    expect(tomorrowDate.getMinutes()).toBe(0)
  })

  it('prefixes wake-up prompts clearly and detects synthetic wake-up messages', () => {
    expect(timerWakeupPrompt('  Check daily news  ')).toBe(
      '[Scheduled timer] Check daily news',
    )
    expect(
      isTimerWakeupMessage({
        role: 'user',
        content: '[Scheduled timer] Check daily news',
      }),
    ).toBe(true)
    expect(
      isTimerWakeupMessage({
        role: 'user',
        content: 'Can you check the news?',
      }),
    ).toBe(false)
    expect(
      isTimerWakeupMessage({
        role: 'assistant',
        content: '[Scheduled timer] Check daily news',
      }),
    ).toBe(false)
    expect(
      parseScheduledTimer(sampleTimer({ delaySeconds: 1 }))?.delaySeconds,
    ).toBe(1)
    expect(
      parseScheduledTimer(sampleTimer({ delaySeconds: 0 })),
    ).toBeUndefined()
  })
})

describe('WebTimerManager', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-27T12:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('fires a one-shot timer once and removes it', () => {
    const fired: Array<{ threadId: string; timer: ScheduledTimer }> = []
    const manager = new WebTimerManager((threadId, timer) => {
      fired.push({ threadId, timer })
    })
    const timer = sampleTimer({
      fireAt: '2026-12-27T12:01:00Z',
      delaySeconds: 60,
      repeat: false,
    })

    manager.set('chat-1', timer)
    expect(manager.get('chat-1')).toEqual(timer)

    vi.advanceTimersByTime(60_000)
    expect(fired).toEqual([{ threadId: 'chat-1', timer }])
    expect(manager.get('chat-1')).toBeUndefined()
    manager.dispose()
  })

  it('re-arms repeating timers after each fire until cancelled', () => {
    const fired: ScheduledTimer[] = []
    const manager = new WebTimerManager((_threadId, timer) => {
      fired.push(timer)
    })
    const timer = sampleTimer({
      fireAt: '2026-12-27T12:00:30Z',
      delaySeconds: 30,
      repeat: true,
    })

    manager.set('chat-1', timer)
    vi.advanceTimersByTime(30_000)
    expect(fired).toHaveLength(1)
    expect(manager.get('chat-1')?.fireAt).toBe('2026-12-27T12:01:00.000Z')

    vi.advanceTimersByTime(30_000)
    expect(fired).toHaveLength(2)

    manager.cancel('chat-1')
    expect(manager.get('chat-1')).toBeUndefined()
    vi.advanceTimersByTime(60_000)
    expect(fired).toHaveLength(2)
    manager.dispose()
  })

  it('retains a due timer when deferred and fires it on flushDue', () => {
    let canDispatch = false
    const fired: ScheduledTimer[] = []
    const manager = new WebTimerManager((_threadId, timer) => {
      if (!canDispatch) return false
      fired.push(timer)
      return true
    })
    const timer = sampleTimer({
      fireAt: '2026-12-27T12:01:00Z',
      repeat: false,
    })

    manager.set('chat-1', timer)
    vi.advanceTimersByTime(60_000)
    expect(fired).toHaveLength(0)
    expect(manager.get('chat-1')).toEqual(timer)

    canDispatch = true
    manager.flushDue()
    expect(fired).toEqual([timer])
    expect(manager.get('chat-1')).toBeUndefined()
    manager.dispose()
  })

  it('automatically stops active timers when the browser goes offline', () => {
    const fired: ScheduledTimer[] = []
    const manager = new WebTimerManager((_threadId, timer) => {
      fired.push(timer)
    })
    manager.set(
      'chat-1',
      sampleTimer({ fireAt: '2026-12-27T12:01:00Z', repeat: true }),
    )

    window.dispatchEvent(new Event('offline'))
    expect(manager.get('chat-1')).toBeUndefined()

    vi.advanceTimersByTime(120_000)
    expect(fired).toHaveLength(0)
    manager.dispose()
  })
})

describe('TimerBanner and TimerCallStep', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-27T12:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows live countdown, schedule, reason, and cancels on click', () => {
    const onCancel = vi.fn()
    render(
      <TimerBanner
        timer={sampleTimer({
          fireAt: '2026-12-27T12:05:00Z',
          delaySeconds: 300,
          repeat: true,
          reason: 'Check NVDA price',
        })}
        onCancel={onCancel}
      />,
    )

    expect(screen.getByText('Wakes in 5m 00s')).toBeInTheDocument()
    expect(screen.getByText('Every 5m')).toBeInTheDocument()
    expect(screen.getByText('Check NVDA price')).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(10_000)
    })
    expect(screen.getByText('Wakes in 4m 50s')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel timer' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('renders scheduled and cancelled inline call steps', () => {
    const timer = sampleTimer({
      delaySeconds: undefined,
      timeOfDay: '08:00',
      repeat: true,
      reason: 'Read morning news',
    })
    const { rerender } = render(
      <TimerCallStep
        name="set_timer"
        result={{ status: 'scheduled', timer }}
      />,
    )
    expect(screen.getByText('Timer scheduled')).toBeInTheDocument()
    expect(screen.getByText('Daily at 08:00')).toBeInTheDocument()
    expect(screen.getByText('Read morning news')).toBeInTheDocument()

    rerender(
      <TimerCallStep name="cancel_timer" result={{ status: 'cancelled' }} />,
    )
    expect(screen.getByText('Timer cancelled')).toBeInTheDocument()

    const wakeupAt = '2026-12-27T12:05:00Z'
    const formattedWakeup = new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(wakeupAt))
    rerender(<TimerWakeupLabel timestamp={wakeupAt} />)
    expect(screen.getByText(`Timer · ${formattedWakeup}`)).toBeInTheDocument()
  })
})
