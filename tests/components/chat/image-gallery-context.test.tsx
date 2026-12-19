import {
  ImageGalleryProvider,
  useImageGallery,
} from '@/components/chat/image-gallery-context'
import { DocumentList } from '@/components/chat/renderers/components/DocumentList'
import type { Message } from '@/components/chat/types'
import { render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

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

it.each(['image/gif', 'image/jpeg'])(
  'replaces the %s preview of a GIF with the full animation without opening the gallery',
  async (mimeType) => {
    const attachments = [
      ...question.attachments!,
      {
        id: 'att_gif',
        type: 'image' as const,
        fileName: 'blink.gif',
        mimeType,
        thumbnailBase64: 'dGh1bWI=',
        animated: true,
      },
    ]
    const original = new Blob(['GIF89a'], { type: 'image/gif' })
    const loadImage = vi.fn(async () => original)
    const create = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:animation')
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const { unmount } = render(
      <ImageGalleryProvider
        messages={[{ ...question, attachments }]}
        loadImage={loadImage}
      >
        <DocumentList attachments={attachments} messageIndex={0} />
      </ImageGalleryProvider>,
    )
    await waitFor(() =>
      expect(screen.getByAltText('blink.gif')).toHaveAttribute(
        'src',
        'blob:animation',
      ),
    )
    expect(screen.getByAltText('sunset.jpg')).toHaveAttribute(
      'src',
      'data:image/jpeg;base64,c3Vuc2V0',
    )
    expect(loadImage).toHaveBeenCalledExactlyOnceWith(
      attachments[1],
      expect.any(AbortSignal),
    )
    expect(create).toHaveBeenCalledWith(original)
    expect(screen.queryByRole('dialog')).toBeNull()
    unmount()
    expect(revoke).toHaveBeenCalledWith('blob:animation')
  },
)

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
