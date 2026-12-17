import { pause } from '@/utils/pause'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const DELAY_MS = 1000

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

it('lets go of the signal once the delay passes', async () => {
  const controller = new AbortController()
  const added = vi.spyOn(controller.signal, 'addEventListener')
  const removed = vi.spyOn(controller.signal, 'removeEventListener')

  const paused = pause(DELAY_MS, controller.signal)
  await vi.advanceTimersByTimeAsync(DELAY_MS)
  await paused

  expect(removed).toHaveBeenCalledExactlyOnceWith(
    'abort',
    added.mock.calls[0][1],
  )
})

it('rejects with the reason the signal aborts with', async () => {
  const controller = new AbortController()
  const paused = pause(DELAY_MS, controller.signal)

  controller.abort(new Error('stopped'))

  await expect(paused).rejects.toThrow('stopped')
})
