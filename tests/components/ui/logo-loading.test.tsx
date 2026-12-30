import { LOCK_FRAMES } from '@/components/onboarding/lock-frames'
import { LogoLoading } from '@/components/ui/logo-loading'
import { act, cleanup, render } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const OPEN = LOCK_FRAMES[0]
const CLOSED = LOCK_FRAMES[LOCK_FRAMES.length - 1]
const OPEN_HOLD_MS = 100
const READY_ANIMATION_LIMIT_MS = 650
const FRAME_MS = 16
const ANIMATION_TIMEOUT_MS = 5000
const media = window.matchMedia('(prefers-reduced-motion)')
const matchMedia = window.matchMedia.bind(window)
let reducedMotion = false

Object.defineProperty(media, 'matches', { get: () => reducedMotion })

beforeEach(() => {
  reducedMotion = false
  media.dispatchEvent(new Event('change'))
  vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
    query.includes('prefers-reduced-motion') ? media : matchMedia(query),
  )
  vi.useFakeTimers()
})

afterEach(() => {
  cleanup()
  vi.clearAllTimers()
  vi.useRealTimers()
})

async function advanceUntil(predicate: () => boolean) {
  for (
    let elapsed = 0;
    elapsed < ANIMATION_TIMEOUT_MS && !predicate();
    elapsed += FRAME_MS
  ) {
    await act(() => vi.advanceTimersByTimeAsync(FRAME_MS))
  }
  expect(predicate()).toBe(true)
}

function lockPath(container: HTMLElement) {
  return container.querySelector('path')?.getAttribute('d')
}

function animation(container: HTMLElement) {
  return container.querySelector('svg')!.parentElement!
}

function screenOpacity(container: HTMLElement) {
  return Number.parseFloat(
    getComputedStyle(container.firstElementChild!).opacity,
  )
}

it('keeps the server-rendered ring and open lock out of view before styles load', () => {
  const html = renderToStaticMarkup(<LogoLoading />)
  const { container } = render(
    <div dangerouslySetInnerHTML={{ __html: html }} />,
  )
  expect(lockPath(container)).toBe(OPEN)
  const [ring, lock] = container.querySelectorAll('svg')
  expect(ring).not.toBeVisible()
  expect(lock).not.toBeVisible()
})

it.each([true, false])(
  'closes, then grows the lock and ring while the whole screen fades (initially loading: %s)',
  async (initiallyLoading) => {
    const onFadeStart = vi.fn()
    const onFinished = vi.fn()
    const callbacks = { onFadeStart, onFinished }
    const view = render(
      <LogoLoading isLoading={initiallyLoading} {...callbacks} />,
    )
    expect(lockPath(view.container)).toBe(OPEN)
    if (initiallyLoading) {
      await act(() => vi.advanceTimersByTimeAsync(ANIMATION_TIMEOUT_MS))
      expect(lockPath(view.container)).toBe(OPEN)
      expect(onFinished).not.toHaveBeenCalled()
      view.rerender(<LogoLoading isLoading={false} {...callbacks} />)
    }

    const readyAt = Date.now()

    await act(() => vi.advanceTimersByTimeAsync(OPEN_HOLD_MS - FRAME_MS))
    expect(lockPath(view.container)).toBe(OPEN)
    expect(onFinished).not.toHaveBeenCalled()
    await advanceUntil(() => lockPath(view.container) !== OPEN)
    expect(lockPath(view.container)).not.toBe(CLOSED)
    expect(screenOpacity(view.container)).toBe(1)
    expect(onFadeStart).not.toHaveBeenCalled()
    expect(onFinished).not.toHaveBeenCalled()

    await advanceUntil(() => screenOpacity(view.container) < 1)
    expect(screenOpacity(view.container)).toBeGreaterThan(0)
    expect(lockPath(view.container)).toBe(CLOSED)
    const group = animation(view.container)
    expect(group).toContainElement(view.container.querySelector('path'))
    const scale = group.style.transform.match(/scale\(([^)]+)\)/)
    expect(Number(scale?.[1])).toBeGreaterThan(1)
    expect(onFadeStart).toHaveBeenCalledOnce()
    expect(onFinished).not.toHaveBeenCalled()
    await advanceUntil(() => onFinished.mock.calls.length === 1)
    expect(screenOpacity(view.container)).toBe(0)
    expect(Date.now() - readyAt).toBeLessThanOrEqual(READY_ANIMATION_LIMIT_MS)
    await act(() => vi.advanceTimersByTimeAsync(ANIMATION_TIMEOUT_MS))
    expect(onFinished).toHaveBeenCalledTimes(1)
  },
)

it('cancels a pending reveal if loading resumes during the zoom', async () => {
  const onFinished = vi.fn()
  const view = render(<LogoLoading isLoading={false} onFinished={onFinished} />)
  await advanceUntil(() => screenOpacity(view.container) < 1)
  expect(onFinished).not.toHaveBeenCalled()
  view.rerender(<LogoLoading isLoading onFinished={onFinished} />)
  expect(lockPath(view.container)).toBe(OPEN)
  expect(screenOpacity(view.container)).toBe(1)
  await act(() => vi.advanceTimersByTimeAsync(ANIMATION_TIMEOUT_MS))
  expect(onFinished).not.toHaveBeenCalled()
  view.rerender(<LogoLoading isLoading={false} onFinished={onFinished} />)
  await act(() => vi.advanceTimersByTimeAsync(OPEN_HOLD_MS - FRAME_MS))
  expect(lockPath(view.container)).toBe(OPEN)
  expect(onFinished).not.toHaveBeenCalled()
  await advanceUntil(() => onFinished.mock.calls.length === 1)
})

it('does not reveal the interface after the loader unmounts', async () => {
  const onFinished = vi.fn()
  const view = render(<LogoLoading isLoading={false} onFinished={onFinished} />)
  await advanceUntil(() => lockPath(view.container) !== OPEN)
  view.unmount()
  await act(() => vi.advanceTimersByTimeAsync(ANIMATION_TIMEOUT_MS))
  expect(onFinished).not.toHaveBeenCalled()
})

it('skips the pause and motion when reduced motion is requested, while waiting for readiness', async () => {
  reducedMotion = true
  media.dispatchEvent(new Event('change'))
  const onFinished = vi.fn()
  const view = render(<LogoLoading isLoading onFinished={onFinished} />)
  await act(() => vi.advanceTimersByTimeAsync(ANIMATION_TIMEOUT_MS))
  expect(onFinished).not.toHaveBeenCalled()
  view.rerender(<LogoLoading isLoading={false} onFinished={onFinished} />)
  expect(lockPath(view.container)).toBe(CLOSED)
  await act(() => vi.advanceTimersByTimeAsync(FRAME_MS))
  expect(onFinished).toHaveBeenCalledTimes(1)
  expect(animation(view.container).style.transform).toBe('none')
})
