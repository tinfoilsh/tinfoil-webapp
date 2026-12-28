// @vitest-environment jsdom
import { GenUIToolCallRenderer } from '@/components/chat/genui/GenUIToolCallRenderer'
import { MessageContent } from '@/components/chat/renderers/components/MessageContent'
import { loadRemoteImage } from '@/services/harness/remote-images'
import type { RemoteImageRequest } from '@/services/harness/types'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { client, signIn } from '../../harness-fixture'

const SOURCE = 'https://images.example/private-token'
const GIF =
  'R0lGODlhAgACAPAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAFAAAACwAAAAAAgACAAACAoRRACH5BAAUAAAALAAAAAACAAIAgP///wAAAAIChFEAOw=='
const DATA_URL = `data:image/gif;base64,${GIF}`
const PAGE = 'https://example.com/article'

beforeEach(() => {
  signIn()
  client.post.mockImplementation(async (path, input) => {
    if (path === '/v1/metadata/link')
      return { url: PAGE, title: 'Article', image: SOURCE }
    if (path === '/v1/metadata/image')
      return (input as RemoteImageRequest).animated
        ? { image_bytes: GIF, image_content_type: 'image/gif' }
        : { image_bytes: 'AQID', image_content_type: 'image/png' }
    if (path === '/v1/metadata/favicon') return { status: 'missing' }
    throw new Error('Unexpected request')
  })
})

function widget(name: string, args: object) {
  return (
    <GenUIToolCallRenderer
      isStreaming={false}
      toolCalls={[{ id: 'image-call', name, arguments: JSON.stringify(args) }]}
    />
  )
}

it('loads Markdown images through the harness', async () => {
  render(
    <MessageContent
      content={`![Private image](${SOURCE})`}
      isDarkMode={false}
    />,
  )
  await waitFor(() =>
    expect(screen.getByRole('img', { name: 'Private image' })).toHaveAttribute(
      'src',
      DATA_URL,
    ),
  )
  expect(document.querySelector(`img[src="${SOURCE}"]`)).toBeNull()
})

it('keeps the animation fetched for a website preview', async () => {
  render(widget('render_link_preview', { url: PAGE, title: 'Article' }))
  await waitFor(() =>
    expect(
      screen.getByRole('link').querySelector('img[alt=""]'),
    ).toHaveAttribute('src', DATA_URL),
  )
  expect(document.querySelector(`img[src="${SOURCE}"]`)).toBeNull()
})

it('asks for a still of a website preview when the user prefers less motion, kept apart from its animation', async () => {
  let reduce = true
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduce && query === '(prefers-reduced-motion: reduce)',
  }))
  render(widget('render_link_preview', { url: PAGE, title: 'Article' }))
  await waitFor(() =>
    expect(
      screen.getByRole('link').querySelector('img[alt=""]'),
    ).toHaveAttribute('src', 'data:image/png;base64,AQID'),
  )
  expect(client.post).toHaveBeenCalledWith(
    '/v1/metadata/image',
    { url: SOURCE },
    expect.any(AbortSignal),
  )

  reduce = false
  expect(await loadRemoteImage(SOURCE)).toBe(DATA_URL)
  expect(client.post).toHaveBeenLastCalledWith(
    '/v1/metadata/image',
    { url: SOURCE, animated: true },
    expect.any(AbortSignal),
  )
})

it('refuses an animation it did not ask for', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(prefers-reduced-motion: reduce)',
  }))
  client.post.mockResolvedValue({
    image_bytes: GIF,
    image_content_type: 'image/gif',
  })
  await expect(loadRemoteImage(SOURCE)).rejects.toMatchObject({
    code: 'INVALID_RESPONSE',
  })
})

it('uses the same private image bytes in the gallery and lightbox', async () => {
  render(widget('render_image', { images: [{ url: SOURCE, alt: 'Photo' }] }))
  await waitFor(() =>
    expect(screen.getByRole('img', { name: 'Photo' })).toHaveAttribute(
      'src',
      DATA_URL,
    ),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Open image preview' }))
  await waitFor(() => {
    const pictures = screen.getAllByRole('img', { name: 'Photo' })
    expect(pictures).toHaveLength(2)
    for (const picture of pictures)
      expect(picture).toHaveAttribute('src', DATA_URL)
  })
  expect(
    client.post.mock.calls.filter(([path]) => path === '/v1/metadata/image'),
  ).toHaveLength(1)
})

it('embeds fetched bytes when printing a recipe', async () => {
  const printDocument = {
    open: vi.fn(),
    write: vi.fn(),
    close: vi.fn(),
    readyState: 'complete',
  }
  const printWindow = {
    document: printDocument,
    focus: vi.fn(),
    print: vi.fn(),
    closed: false,
    opener: window as Window | null,
  }
  vi.spyOn(window, 'open').mockReturnValue(printWindow as unknown as Window)
  render(
    widget('render_recipe_card', {
      title: 'Soup',
      image: SOURCE,
      ingredients: [],
      steps: [],
    }),
  )
  await act(async () =>
    fireEvent.click(screen.getByRole('button', { name: /print/i })),
  )
  await waitFor(() => expect(printDocument.write).toHaveBeenCalledTimes(1))
  const html = String(printDocument.write.mock.calls[0][0])
  expect(html).toContain(DATA_URL)
  expect(html).not.toContain(SOURCE)
  expect(printWindow.print).toHaveBeenCalledTimes(1)
  expect(printWindow.opener).toBeNull()
})
