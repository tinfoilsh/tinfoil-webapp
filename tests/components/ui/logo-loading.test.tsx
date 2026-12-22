import { LOCK_FRAMES } from '@/components/onboarding/lock-frames'
import { LogoLoading } from '@/components/ui/logo-loading'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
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

function ring(container: HTMLElement) {
  return container.querySelector('svg > circle')!
}

// The zoom-out is a stylesheet transition: jsdom runs none, so the test ends it.
function zooming(container: HTMLElement) {
  return animation(container).classList.contains('loading-lock-finished')
}

function endZoom(container: HTMLElement) {
  fireEvent.transitionEnd(animation(container))
}

it('zooms out through a stylesheet transition, which ends the loading screen', () => {
  const css = readFileSync('src/styles/tailwind.css', 'utf8')
  expect(css).toMatch(/\.loading-lock \{\s*transition:/)
  expect(css).toMatch(/\.loading-lock-finished \{/)
})

it('keeps the server-rendered ring and open lock out of view before styles load', () => {
  const html = renderToStaticMarkup(<LogoLoading />)
  // style-src 'self' blocks a style attribute in the prerendered HTML
  expect(html).not.toContain('style=')
  const { container } = render(
    <div dangerouslySetInnerHTML={{ __html: html }} />,
  )
  expect(lockPath(container)).toBe(OPEN)
  const [ring, lock] = container.querySelectorAll('svg')
  expect(ring).not.toBeVisible()
  expect(lock).not.toBeVisible()
  expect([ring.getAttribute('width'), ring.getAttribute('height')]).toEqual([
    '64',
    '64',
  ])
  expect([lock.getAttribute('width'), lock.getAttribute('height')]).toEqual([
    '32',
    '32',
  ])
})

it.each([true, false])(
  'holds open, closes, then zooms away before revealing Chat (initially loading: %s)',
  async (initiallyLoading) => {
    const onFinished = vi.fn()
    const view = render(
      <LogoLoading isLoading={initiallyLoading} onFinished={onFinished} />,
    )
    expect(lockPath(view.container)).toBe(OPEN)
    expect(ring(view.container).hasAttribute('stroke-dasharray')).toBe(
      initiallyLoading,
    )
    if (initiallyLoading) {
      await act(() => vi.advanceTimersByTimeAsync(ANIMATION_TIMEOUT_MS))
      expect(lockPath(view.container)).toBe(OPEN)
      expect(onFinished).not.toHaveBeenCalled()
      view.rerender(<LogoLoading isLoading={false} onFinished={onFinished} />)
    }

    expect(ring(view.container).hasAttribute('stroke-dasharray')).toBe(false)
    expect(ring(view.container).hasAttribute('mask')).toBe(false)
    const readyAt = Date.now()

    await act(() => vi.advanceTimersByTimeAsync(OPEN_HOLD_MS - FRAME_MS))
    expect(lockPath(view.container)).toBe(OPEN)
    expect(onFinished).not.toHaveBeenCalled()
    await advanceUntil(() => lockPath(view.container) !== OPEN)
    expect(lockPath(view.container)).not.toBe(CLOSED)
    expect(zooming(view.container)).toBe(false)
    expect(onFinished).not.toHaveBeenCalled()

    await advanceUntil(() => zooming(view.container))
    expect(lockPath(view.container)).toBe(CLOSED)
    expect(Date.now() - readyAt).toBeLessThanOrEqual(READY_ANIMATION_LIMIT_MS)
    expect(onFinished).not.toHaveBeenCalled()
    endZoom(view.container)
    expect(onFinished).toHaveBeenCalledTimes(1)
    // opacity and transform end separately; the reveal happens once
    endZoom(view.container)
    await act(() => vi.advanceTimersByTimeAsync(ANIMATION_TIMEOUT_MS))
    expect(onFinished).toHaveBeenCalledTimes(1)
  },
)

it('cancels a pending reveal if loading resumes during the zoom', async () => {
  const onFinished = vi.fn()
  const view = render(<LogoLoading isLoading={false} onFinished={onFinished} />)
  await advanceUntil(() => zooming(view.container))
  expect(onFinished).not.toHaveBeenCalled()
  view.rerender(<LogoLoading isLoading onFinished={onFinished} />)
  expect(lockPath(view.container)).toBe(OPEN)
  expect(ring(view.container).hasAttribute('stroke-dasharray')).toBe(true)
  expect(ring(view.container).hasAttribute('mask')).toBe(true)
  expect(zooming(view.container)).toBe(false)
  endZoom(view.container)
  await act(() => vi.advanceTimersByTimeAsync(ANIMATION_TIMEOUT_MS))
  expect(onFinished).not.toHaveBeenCalled()
  view.rerender(<LogoLoading isLoading={false} onFinished={onFinished} />)
  await act(() => vi.advanceTimersByTimeAsync(OPEN_HOLD_MS - FRAME_MS))
  expect(lockPath(view.container)).toBe(OPEN)
  expect(onFinished).not.toHaveBeenCalled()
  await advanceUntil(() => zooming(view.container))
  endZoom(view.container)
  expect(onFinished).toHaveBeenCalledTimes(1)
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
  // no transition to wait for: the reveal follows the closed lock directly
  expect(onFinished).toHaveBeenCalledTimes(1)
  expect(zooming(view.container)).toBe(true)
})
