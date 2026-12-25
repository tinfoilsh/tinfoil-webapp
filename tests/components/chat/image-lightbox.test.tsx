import {
  ImageLightbox,
  type GalleryImage,
} from '@/components/chat/image-gallery-context'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

// Longer than the lightbox's swipe animation, after which it reports the
// image it moved to.
const NAVIGATION_SETTLED_MS = 1000

afterEach(() => {
  vi.useRealTimers()
})

const image = (key: string): GalleryImage => ({
  key,
  src: `data:image/png;base64,${key}`,
  alt: key,
})

function pressNext(images: GalleryImage[]) {
  const views: number[] = []
  const { unmount } = render(
    <ImageLightbox
      images={images}
      index={0}
      open
      onClose={() => {}}
      onIndexChange={(index) => views.push(index)}
    />,
  )
  const arrows = ['Previous', 'Next'].filter((label) =>
    screen.queryByRole('button', { name: label }),
  )
  fireEvent.keyDown(document.querySelector('.yarl__container')!, {
    key: 'ArrowRight',
  })
  act(() => vi.advanceTimersByTime(NAVIGATION_SETTLED_MS))
  unmount()
  return { arrows, views }
}

it('moves between several images but keeps one image from wrapping around to itself', () => {
  vi.useFakeTimers()

  expect(pressNext([image('a'), image('b')])).toEqual({
    arrows: ['Previous', 'Next'],
    views: [0, 1],
  })
  expect(pressNext([image('a')])).toEqual({ arrows: [], views: [0] })
})

it('scales an image when pinched with two touch pointers', async () => {
  const originalClientWidth = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'clientWidth',
  )
  const originalClientHeight = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'clientHeight',
  )
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    value: 400,
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    value: 800,
  })

  try {
    render(
      <ImageLightbox
        images={[image('pinch')]}
        index={0}
        open
        onClose={() => {}}
        onIndexChange={() => {}}
      />,
    )

    const img = screen.getByRole('img', { name: 'pinch' })
    Object.defineProperty(img, 'naturalWidth', {
      configurable: true,
      value: 400,
    })
    Object.defineProperty(img, 'naturalHeight', {
      configurable: true,
      value: 400,
    })
    fireEvent.load(img)

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Zoom in' })).toBeEnabled(),
    )

    const wrapper = img.closest('.yarl__slide_wrapper') as HTMLElement | null
    expect(wrapper).not.toBeNull()
    expect(wrapper!.style.transform).toContain('scale(1)')

    fireEvent.pointerDown(img, {
      pointerId: 1,
      pointerType: 'touch',
      clientX: 150,
      clientY: 400,
    })
    fireEvent.pointerDown(img, {
      pointerId: 2,
      pointerType: 'touch',
      clientX: 250,
      clientY: 400,
    })
    fireEvent.pointerMove(img, {
      pointerId: 2,
      pointerType: 'touch',
      clientX: 350,
      clientY: 400,
    })

    const match = wrapper!.style.transform.match(/scale\(([^)]+)\)/)
    expect(match).not.toBeNull()
    expect(Number(match![1])).toBeCloseTo(2, 1)
  } finally {
    if (originalClientWidth) {
      Object.defineProperty(
        HTMLElement.prototype,
        'clientWidth',
        originalClientWidth,
      )
    } else {
      delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth
    }
    if (originalClientHeight) {
      Object.defineProperty(
        HTMLElement.prototype,
        'clientHeight',
        originalClientHeight,
      )
    } else {
      delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight
    }
  }
})
