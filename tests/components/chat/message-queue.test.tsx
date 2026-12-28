import { MessageQueue } from '@/components/chat/message-queue'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { recordBlobLinks } from '../../blob-url-fixture'
import {
  followMotionPreference,
  preferReducedMotion,
} from '../../motion-fixture'

followMotionPreference()

describe('MessageQueue', () => {
  it('renders image attachments for queued messages', () => {
    render(
      <MessageQueue
        queue={[
          {
            id: 'queued-1',
            text: '',
            attachments: [
              {
                id: 'image-1',
                type: 'image',
                fileName: 'cat.png',
                mimeType: 'image/png',
                thumbnailBase64: 'thumbnail-data',
                base64: 'full-data',
              },
            ],
          },
        ]}
        onRemove={vi.fn()}
        onSend={vi.fn()}
      />,
    )

    const image = screen.getByRole('img', { name: 'cat.png' })
    expect(image).toHaveAttribute('src', 'data:image/png;base64,thumbnail-data')
  })

  it('plays a picked GIF from one link to it while it stays queued, and revokes the link once it leaves', async () => {
    const links = recordBlobLinks()
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const gif = new Blob(['GIF89a'], { type: 'image/gif' })
    const queue = (text: string) => [
      {
        id: 'queued-1',
        text,
        attachments: [
          {
            id: 'image-1',
            type: 'image',
            fileName: 'blink.gif',
            mimeType: 'image/jpeg',
            thumbnailBase64: 'c3RpbGw=',
            pickedGif: gif,
          },
        ],
      },
    ]
    const { rerender } = render(
      <MessageQueue
        queue={queue('Look')}
        onRemove={vi.fn()}
        onSend={vi.fn()}
      />,
    )
    const image = () => screen.getByRole('img', { name: 'blink.gif' })
    await waitFor(() => expect(image()).toHaveAttribute('src', 'blob:0'))
    expect(await links.served(image())).toEqual({
      type: 'application/octet-stream',
      text: 'GIF89a',
    })

    rerender(
      <MessageQueue
        queue={queue('Look at this')}
        onRemove={vi.fn()}
        onSend={vi.fn()}
      />,
    )
    expect(image()).toHaveAttribute('src', 'blob:0')
    expect(URL.createObjectURL).toHaveBeenCalledOnce()
    expect(revoke).not.toHaveBeenCalled()

    rerender(<MessageQueue queue={[]} onRemove={vi.fn()} onSend={vi.fn()} />)
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:0')
  })

  it('shows the still of a picked GIF to someone who asks for less motion', () => {
    preferReducedMotion(true)
    const link = vi.spyOn(URL, 'createObjectURL')
    render(
      <MessageQueue
        queue={[
          {
            id: 'queued-1',
            text: 'Look',
            attachments: [
              {
                id: 'image-1',
                type: 'image',
                fileName: 'blink.gif',
                mimeType: 'image/jpeg',
                thumbnailBase64: 'c3RpbGw=',
                pickedGif: new Blob(['GIF89a'], { type: 'image/gif' }),
              },
            ],
          },
        ]}
        onRemove={vi.fn()}
        onSend={vi.fn()}
      />,
    )

    expect(screen.getByRole('img', { name: 'blink.gif' })).toHaveAttribute(
      'src',
      'data:image/jpeg;base64,c3RpbGw=',
    )
    expect(link).not.toHaveBeenCalled()
  })

  it('sends the clicked queued message via the send button', () => {
    const onSend = vi.fn()
    const onRemove = vi.fn()
    render(
      <MessageQueue
        queue={[
          { id: 'queued-1', text: 'first' },
          { id: 'queued-2', text: 'second' },
        ]}
        onRemove={onRemove}
        onSend={onSend}
      />,
    )

    const sendButtons = screen.getAllByRole('button', {
      name: 'Send queued message now',
    })
    expect(sendButtons).toHaveLength(2)

    fireEvent.click(sendButtons[1])
    expect(onSend).toHaveBeenCalledTimes(1)
    expect(onSend).toHaveBeenCalledWith('queued-2')
    expect(onRemove).not.toHaveBeenCalled()
  })
})
