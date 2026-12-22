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

function screen(container: HTMLElement) {
  return container.firstElementChild!
}

// The fade and the zoom are stylesheet transitions: jsdom runs none, so the
// test reads the classes and ends the fade itself.
function fading(container: HTMLElement) {
  return screen(container).classList.contains('loading-screen-finished')
}

function zooming(container: HTMLElement) {
  return animation(container).classList.contains('loading-lock-finished')
}

function endFade(container: HTMLElement) {
  fireEvent.transitionEnd(screen(container))
}

it('fades and zooms through stylesheet transitions, which end the loading screen', () => {
  const css = readFileSync('src/styles/tailwind.css', 'utf8')
  expect(css).toMatch(/\.loading-screen \{\s*transition:/)
  expect(css).toMatch(/\.loading-screen-finished \{/)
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
    expect(fading(view.container)).toBe(false)
    expect(zooming(view.container)).toBe(false)
    expect(onFadeStart).not.toHaveBeenCalled()
    expect(onFinished).not.toHaveBeenCalled()

    await advanceUntil(() => fading(view.container))
    expect(lockPath(view.container)).toBe(CLOSED)
    expect(zooming(view.container)).toBe(true)
    expect(animation(view.container)).toContainElement(
      view.container.querySelector('path'),
    )
    expect(Date.now() - readyAt).toBeLessThanOrEqual(READY_ANIMATION_LIMIT_MS)
    expect(onFadeStart).toHaveBeenCalledOnce()
    expect(onFinished).not.toHaveBeenCalled()
    endFade(view.container)
    expect(onFinished).toHaveBeenCalledTimes(1)
    // a repeated end event reveals once
    endFade(view.container)
    await act(() => vi.advanceTimersByTimeAsync(ANIMATION_TIMEOUT_MS))
    expect(onFadeStart).toHaveBeenCalledOnce()
    expect(onFinished).toHaveBeenCalledTimes(1)
  },
)

it('cancels a pending reveal if loading resumes during the zoom', async () => {
  const onFinished = vi.fn()
  const view = render(<LogoLoading isLoading={false} onFinished={onFinished} />)
  await advanceUntil(() => fading(view.container))
  expect(onFinished).not.toHaveBeenCalled()
  view.rerender(<LogoLoading isLoading onFinished={onFinished} />)
  expect(lockPath(view.container)).toBe(OPEN)
  expect(fading(view.container)).toBe(false)
  expect(zooming(view.container)).toBe(false)
  endFade(view.container)
  await act(() => vi.advanceTimersByTimeAsync(ANIMATION_TIMEOUT_MS))
  expect(onFinished).not.toHaveBeenCalled()
  view.rerender(<LogoLoading isLoading={false} onFinished={onFinished} />)
  await act(() => vi.advanceTimersByTimeAsync(OPEN_HOLD_MS - FRAME_MS))
  expect(lockPath(view.container)).toBe(OPEN)
  expect(onFinished).not.toHaveBeenCalled()
  await advanceUntil(() => fading(view.container))
  endFade(view.container)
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
  const onFadeStart = vi.fn()
  const onFinished = vi.fn()
  const callbacks = { onFadeStart, onFinished }
  const view = render(<LogoLoading isLoading {...callbacks} />)
  await act(() => vi.advanceTimersByTimeAsync(ANIMATION_TIMEOUT_MS))
  expect(onFinished).not.toHaveBeenCalled()
  view.rerender(<LogoLoading isLoading={false} {...callbacks} />)
  expect(lockPath(view.container)).toBe(CLOSED)
  await act(() => vi.advanceTimersByTimeAsync(FRAME_MS))
  // no transition to wait for: the reveal follows the closed lock directly
  expect(onFadeStart).toHaveBeenCalledOnce()
  expect(onFinished).toHaveBeenCalledTimes(1)
  expect(fading(view.container)).toBe(true)
})
