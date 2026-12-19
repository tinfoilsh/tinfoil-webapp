import {
  ImageGalleryProvider,
  useImageGallery,
} from '@/components/chat/image-gallery-context'
import { DocumentList } from '@/components/chat/renderers/components/DocumentList'
import type { Message } from '@/components/chat/types'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { recordBlobLinks } from '../../blob-url-fixture'
import { stubIntersections } from '../../intersection-fixture'
import {
  followMotionPreference,
  preferReducedMotion,
} from '../../motion-fixture'

followMotionPreference()

const SENT = new Date('2026-11-04T12:00:00Z')

const question: Message = {
  id: 'question',
  role: 'user',
  content: 'What is in this picture?',
  timestamp: SENT,
  attachments: [
    {
      id: 'att_sunset',
      type: 'image',
      fileName: 'sunset.jpg',
      mimeType: 'image/jpeg',
      thumbnailBase64: 'c3Vuc2V0',
    },
  ],
}

const reply = (content: string): Message => ({
  id: 'reply',
  role: 'assistant',
  content,
  timestamp: SENT,
})

// A question with a photo and a GIF, shown in a gallery whose full images
// load when the test says.
function showGif() {
  const attachments = [
    ...question.attachments!,
    {
      id: 'att_gif',
      type: 'image' as const,
      fileName: 'blink.gif',
      mimeType: 'image/jpeg',
      thumbnailBase64: 'dGh1bWI=',
      animated: true,
    },
  ]
  const original = new Blob(['GIF89a'], { type: 'image/gif' })
  let finish!: (blob: Blob) => void
  const loadImage = vi.fn(
    () =>
      new Promise<Blob>((resolve) => {
        finish = resolve
      }),
  )
  const links = recordBlobLinks()
  const view = render(
    <ImageGalleryProvider
      messages={[{ ...question, attachments }]}
      loadImage={loadImage}
    >
      <DocumentList attachments={attachments} messageIndex={0} />
    </ImageGalleryProvider>,
  )
  return {
    ...view,
    gif: attachments[1],
    links,
    loadImage,
    load: () => act(async () => finish(original)),
  }
}

it('shows the still of a GIF until its pile comes into view, then loads its animation', async () => {
  const intersections = stubIntersections()
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const { gif, links, loadImage, load, unmount } = showGif()
  const still = 'data:image/jpeg;base64,dGh1bWI='

  expect(screen.getByAltText('blink.gif')).toHaveAttribute('src', still)
  const [pile] = intersections.observed()
  expect(intersections.observed()).toHaveLength(1)
  expect(pile).toContainElement(
    screen.getByRole('button', { name: 'View image blink.gif' }),
  )
  expect(loadImage).not.toHaveBeenCalled()

  act(() => intersections.reveal())
  expect(loadImage).toHaveBeenCalledExactlyOnceWith(
    gif,
    expect.any(AbortSignal),
  )
  expect(screen.getByAltText('blink.gif')).toHaveAttribute('src', still)
  await load()

  const animation = screen.getByAltText('blink.gif')
  // The animation's link serves the GIF only to download when opened on
  // its own.
  expect(await links.served(animation)).toEqual({
    type: 'application/octet-stream',
    text: 'GIF89a',
  })
  expect(screen.getByAltText('sunset.jpg')).toHaveAttribute(
    'src',
    'data:image/jpeg;base64,c3Vuc2V0',
  )
  expect(screen.queryByRole('dialog')).toBeNull()
  const link = animation.getAttribute('src')
  unmount()
  expect(revoke).toHaveBeenCalledExactlyOnceWith(link)
})

it('loads the animation of a GIF opened before it comes into view', async () => {
  stubIntersections()
  const { gif, links, loadImage, load } = showGif()

  fireEvent.click(screen.getByRole('button', { name: 'View image blink.gif' }))
  expect(loadImage).toHaveBeenCalledExactlyOnceWith(
    gif,
    expect.any(AbortSignal),
  )
  await load()

  const gallery = screen.getByRole('region', { name: 'Photo gallery' })
  const [shown, ...others] = within(gallery)
    .getAllByRole('img', { name: 'blink.gif' })
    .filter((img) => !img.closest('[inert]'))
  expect(others).toEqual([])
  expect(await links.served(shown)).toEqual({
    type: 'application/octet-stream',
    text: 'GIF89a',
  })
})

it('keeps the still of a GIF in view for someone who asks for less motion, and plays it only when opened', async () => {
  preferReducedMotion(true)
  const intersections = stubIntersections()
  const { gif, links, loadImage, load } = showGif()
  const tile = screen.getByRole('button', { name: 'View image blink.gif' })
  const still = 'data:image/jpeg;base64,dGh1bWI='

  act(() => intersections.reveal())
  expect(loadImage).not.toHaveBeenCalled()
  fireEvent.click(tile)
  expect(loadImage).toHaveBeenCalledExactlyOnceWith(
    gif,
    expect.any(AbortSignal),
  )
  await load()

  const gallery = screen.getByRole('region', { name: 'Photo gallery' })
  const [shown] = within(gallery)
    .getAllByRole('img', { name: 'blink.gif' })
    .filter((img) => !img.closest('[inert]'))
  expect(await links.served(shown)).toEqual({
    type: 'application/octet-stream',
    text: 'GIF89a',
  })
  expect(within(tile).getByRole('img', { hidden: true })).toHaveAttribute(
    'src',
    still,
  )
})

it('keeps the gallery as it was while a reply streams, and changes it when an image is added', () => {
  const seen: ReturnType<typeof useImageGallery>[] = []
  function Images() {
    const gallery = useImageGallery()
    if (seen.at(-1) !== gallery) seen.push(gallery)
    return null
  }
  const shown = (messages: Message[]) => (
    <ImageGalleryProvider messages={messages}>
      <Images />
    </ImageGalleryProvider>
  )

  const { rerender } = render(shown([question, reply('A')]))
  rerender(shown([question, reply('A sun')]))
  rerender(shown([question, reply('A sunset over the sea')]))

  expect(seen).toHaveLength(1)
  expect(seen[0]?.imageByKey('0:0')).toMatchObject({
    src: 'data:image/jpeg;base64,c3Vuc2V0',
    failed: false,
  })

  const withImage: Message = {
    ...reply('A sunset over the sea'),
    attachments: [
      {
        id: 'att_drawing',
        type: 'image',
        fileName: 'drawing.png',
        mimeType: 'image/png',
        thumbnailBase64: 'ZHJhd2luZw==',
      },
    ],
  }
  rerender(shown([question, withImage]))

  expect(seen).toHaveLength(2)
  expect(seen[1]?.imageByKey('1:0')).toMatchObject({
    src: 'data:image/png;base64,ZHJhd2luZw==',
  })
  expect(seen[1]?.imageByKey('0:0')?.src).toBe(
    'data:image/jpeg;base64,c3Vuc2V0',
  )
})
