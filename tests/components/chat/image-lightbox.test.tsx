import {
  ImageLightbox,
  type GalleryImage,
} from '@/components/chat/image-gallery-context'
import { act, fireEvent, render, screen } from '@testing-library/react'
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
