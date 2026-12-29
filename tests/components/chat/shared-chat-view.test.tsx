import { initializeRenderers } from '@/components/chat/renderers/client'
import { SharedChatView } from '@/components/chat/shared-chat-view'
import type { BaseModel } from '@/config/models'
import { harnessAPI } from '@/services/harness/runtime'
import { HarnessError } from '@/services/harness/sse'
import { speechPlayer } from '@/services/speech/player'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { recordBlobLinks } from '../../blob-url-fixture'
import { client, signIn } from '../../harness-fixture'
import { stubIntersections } from '../../intersection-fixture'
import { FakeAudioContext } from '../../services/speech/fixtures'

const audio = vi.hoisted(() => ({ context: vi.fn() }))
vi.mock('@/utils/audio-context', () => ({
  getAudioContextClass: () => audio.context,
}))

const model: BaseModel = {
  id: 'test-model',
  label: 'Test model',
  shortLabel: 'Test',
  compactLabel: 'Test',
  icon: '',
  description: '',
  badges: [],
  reasoning: null,
  deprecated: false,
  multimodal: false,
}

beforeAll(() => initializeRenderers())
afterEach(() => speechPlayer.stop())

it("keeps loading a shared image when the viewer's content key changes", async () => {
  let finish!: (image: Blob) => void
  // Like a fetch, the download fails once its signal aborts.
  vi.mocked(harnessAPI().client.download).mockImplementation(
    (_path, _input, signal) =>
      new Promise((resolve, reject) => {
        finish = resolve
        signal?.addEventListener('abort', () => reject(signal.reason))
      }),
  )
  render(
    <SharedChatView
      model={model}
      isDarkMode={false}
      chatData={{
        title: 'Shared chat',
        createdAt: '2026-01-01T00:00:00.000Z',
        messages: [
          {
            id: 'message-1',
            role: 'user',
            content: 'Look at this',
            createdAt: '2026-01-01T00:00:00.000Z',
            attachments: [
              {
                id: 'att_photo',
                kind: 'image',
                fileName: 'photo.png',
                mimeType: 'image/png',
                size: 3,
                attKey: 'share-attachment-key',
              },
            ],
          },
        ],
      }}
    />,
  )
  expect(harnessAPI().client.download).toHaveBeenCalledExactlyOnceWith(
    '/v1/attachments/get-public',
    { id: 'att_photo', attKey: 'share-attachment-key' },
    expect.any(AbortSignal),
  )

  const photo = new Blob(['photo'], { type: 'image/png' })
  const links = recordBlobLinks()

  act(() => harnessAPI().invalidateKey())
  await act(async () => finish(photo))

  expect(
    await links.served(await screen.findByRole('img', { name: 'photo.png' })),
  ).toEqual({ type: 'application/octet-stream', text: 'photo' })
})

it('plays a shared GIF using the key for its original even when the preview is a JPEG', async () => {
  stubIntersections({ inView: true })
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:animation')
  client.download.mockResolvedValue(new Blob(['GIF89a'], { type: 'image/gif' }))
  const createdAt = '2026-01-01T00:00:00.000Z'
  render(
    <SharedChatView
      model={model}
      isDarkMode={false}
      chatData={{
        title: 'Shared animation',
        createdAt,
        messages: [
          {
            id: 'earlier-message',
            role: 'user',
            content: 'Still picture',
            createdAt,
            attachments: [
              {
                id: 'att_preview',
                kind: 'image',
                fileName: 'other.jpg',
                mimeType: 'image/jpeg',
                thumbnail: 'b3RoZXI=',
                attKey: 'other-key',
                original: { id: 'att_other', attKey: 'other-original-key' },
              },
            ],
          },
          {
            id: 'message-1',
            role: 'user',
            content: 'Look at this',
            createdAt,
            attachments: [
              {
                id: 'att_preview',
                kind: 'image',
                fileName: 'preview.jpg',
                mimeType: 'image/jpeg',
                thumbnail: 'dGh1bWI=',
                attKey: 'preview-key',
                originalMimeType: 'image/gif',
                original: { id: 'att_animation', attKey: 'animation-key' },
              },
            ],
          },
        ],
      }}
    />,
  )
  await waitFor(() =>
    expect(screen.getByAltText('preview.jpg')).toHaveAttribute(
      'src',
      'blob:animation',
    ),
  )
  expect(client.download).toHaveBeenCalledExactlyOnceWith(
    '/v1/attachments/get-public',
    { id: 'att_animation', attKey: 'animation-key', original: true },
    expect.any(AbortSignal),
  )
})

it('shows the still image a shared GIF keeps when its original fails to load', async () => {
  stubIntersections({ inView: true })
  const still = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' })
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:still')
  client.download.mockImplementation(async (_path, input) => {
    if ((input as { original?: boolean }).original)
      throw new HarnessError(
        {
          code: 'THREAD_NOT_FOUND',
          message: 'The original was not found',
          action: 'stop',
        },
        404,
      )
    return still
  })
  render(
    <SharedChatView
      model={model}
      isDarkMode={false}
      chatData={{
        title: 'Shared animation',
        createdAt: '2026-01-01T00:00:00.000Z',
        messages: [
          {
            id: 'message-1',
            role: 'user',
            content: 'Look at this',
            createdAt: '2026-01-01T00:00:00.000Z',
            attachments: [
              {
                id: 'att_preview',
                kind: 'image',
                fileName: 'preview.jpg',
                mimeType: 'image/jpeg',
                thumbnail: 'dGh1bWI=',
                attKey: 'preview-key',
                originalMimeType: 'image/gif',
                original: { id: 'att_animation', attKey: 'animation-key' },
              },
            ],
          },
        ],
      }}
    />,
  )

  await waitFor(() =>
    expect(screen.getByAltText('preview.jpg')).toHaveAttribute(
      'src',
      'blob:still',
    ),
  )
  expect(client.download.mock.calls).toEqual([
    [
      '/v1/attachments/get-public',
      { id: 'att_animation', attKey: 'animation-key', original: true },
      expect.any(AbortSignal),
    ],
    [
      '/v1/attachments/get-public',
      { id: 'att_preview', attKey: 'preview-key' },
      expect.any(AbortSignal),
    ],
  ])
})

it('reads a shared document described as a GIF from its own copy, not its original', async () => {
  client.download.mockResolvedValue(new Blob(['Frame notes']))
  render(
    <SharedChatView
      model={model}
      isDarkMode={false}
      chatData={{
        title: 'Shared notes',
        createdAt: '2026-01-01T00:00:00.000Z',
        messages: [
          {
            id: 'message-1',
            role: 'user',
            content: 'Read this',
            createdAt: '2026-01-01T00:00:00.000Z',
            attachments: [
              {
                id: 'att_notes',
                kind: 'document',
                fileName: 'notes.gif',
                mimeType: 'image/gif',
                originalMimeType: 'image/gif',
                attKey: 'notes-key',
                original: { id: 'att_uploaded', attKey: 'uploaded-key' },
              },
            ],
          },
        ],
      }}
    />,
  )

  expect(await screen.findByText('Frame notes')).toBeInTheDocument()
  expect(client.download).toHaveBeenCalledExactlyOnceWith(
    '/v1/attachments/get-public',
    { id: 'att_notes', attKey: 'notes-key' },
    expect.any(AbortSignal),
  )
})

it('offers copy and sources on shared messages but nothing that changes the chat', () => {
  render(
    <SharedChatView
      model={model}
      isDarkMode={false}
      chatData={{
        title: 'Shared chat',
        createdAt: '2026-01-01T00:00:00.000Z',
        messages: [
          {
            id: 'u1',
            role: 'user',
            content: 'What is new?',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
          {
            id: 'a1',
            role: 'assistant',
            content: 'Plenty.',
            createdAt: '2026-01-01T00:00:00.000Z',
            timeline: [
              {
                id: 'search',
                toolCallId: 'search',
                type: 'tool_call',
                name: 'web_search',
                display: {
                  status: 'completed',
                  query: 'news',
                  sources: [{ url: 'https://example.org', title: 'Source' }],
                },
              },
              { id: 'text', type: 'content', content: 'Plenty.' },
            ],
            annotations: [
              {
                type: 'url_citation',
                url_citation: {
                  url: 'https://example.org',
                  title: 'Source',
                  start_index: 0,
                  end_index: 7,
                },
              },
            ],
          },
        ],
      }}
    />,
  )

  const [question, reply] = screen.getAllByRole('article')
  expect(
    within(question)
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label')),
  ).toEqual(['Copy message'])
  expect(
    within(reply)
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label') ?? button.textContent),
  ).toEqual([
    'Searched the web for "news"',
    'Show 1 source',
    'Copy message',
    'Read aloud',
  ])
})

it("asks the harness to read a shared reply's text aloud, without a key", async () => {
  signIn({ cloud: true })
  const context = new FakeAudioContext()
  audio.context.mockImplementation(function () {
    return context
  })
  // Two samples at half scale.
  client.stream.mockResolvedValue(
    new Response(new Uint8Array([0, 64, 0, 192]), {
      headers: { 'Content-Type': 'audio/pcm' },
    }),
  )
  const message = (
    id: string,
    role: 'user' | 'assistant',
    content: string,
  ) => ({
    id,
    role,
    content,
    createdAt: '2026-01-01T00:00:00.000Z',
  })
  render(
    <SharedChatView
      model={model}
      isDarkMode={false}
      chatData={{
        title: 'Shared chat',
        createdAt: '2026-01-01T00:00:00.000Z',
        messages: [
          message('u1', 'user', 'Hi'),
          message('a1', 'assistant', 'Hello.'),
          message('u2', 'user', 'What is 2 + 2?'),
          message('a2', 'assistant', 'It is **4**.'),
        ],
      }}
    />,
  )

  const buttons = screen.getAllByRole('button', { name: 'Read aloud' })
  expect(buttons).toHaveLength(2)
  fireEvent.click(buttons[1])

  await waitFor(() => expect(context.scheduled).toHaveLength(1))
  expect(Array.from(context.scheduled[0].buffer!.getChannelData())).toEqual([
    0.5, -0.5,
  ])
  expect(client.stream).toHaveBeenCalledExactlyOnceWith(
    '/v1/speech',
    { text: 'It is **4**.' },
    expect.any(AbortSignal),
  )
})

it('excludes folded mid-work narration when reading a shared reply aloud', async () => {
  signIn({ cloud: true })
  const context = new FakeAudioContext()
  audio.context.mockImplementation(function () {
    return context
  })
  client.stream.mockResolvedValue(
    new Response(new Uint8Array([0, 64, 0, 192]), {
      headers: { 'Content-Type': 'audio/pcm' },
    }),
  )
  render(
    <SharedChatView
      model={model}
      isDarkMode={false}
      chatData={{
        title: 'Shared chat',
        createdAt: '2026-01-01T00:00:00.000Z',
        messages: [
          {
            id: 'u1',
            role: 'user',
            content: 'Check the numbers',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
          {
            id: 'a1',
            role: 'assistant',
            createdAt: '2026-01-01T00:00:01.000Z',
            content: 'Checking another source.Final verified result.',
            timeline: [
              {
                id: 's1',
                type: 'tool_call',
                toolCallId: 's1',
                name: 'web_search',
                arguments: '{"query":"first"}',
                display: { query: 'first', status: 'completed', sources: [] },
                complete: true,
              },
              {
                id: 'c1',
                type: 'content',
                content: 'Checking another source.',
              },
              {
                id: 's2',
                type: 'tool_call',
                toolCallId: 's2',
                name: 'web_search',
                arguments: '{"query":"second"}',
                display: { query: 'second', status: 'completed', sources: [] },
                complete: true,
              },
              {
                id: 'c2',
                type: 'content',
                content: 'Final verified result.',
              },
            ],
          },
        ],
      }}
    />,
  )

  fireEvent.click(screen.getByRole('button', { name: 'Read aloud' }))

  await waitFor(() => expect(context.scheduled).toHaveLength(1))
  expect(client.stream).toHaveBeenCalledExactlyOnceWith(
    '/v1/speech',
    { text: 'Final verified result.' },
    expect.any(AbortSignal),
  )
})

// A share whose question attaches a document, and what the share says of the
// file the document was uploaded as.
function sharedReport(file: {
  hasOriginal?: boolean
  original?: { id: string; attKey: string }
}) {
  return (
    <SharedChatView
      model={model}
      isDarkMode={false}
      chatData={{
        title: 'Shared chat',
        createdAt: '2026-01-01T00:00:00.000Z',
        messages: [
          {
            id: 'message-1',
            role: 'user',
            content: 'Summarize this',
            createdAt: '2026-01-01T00:00:00.000Z',
            attachments: [
              {
                id: 'att_report',
                kind: 'document',
                fileName: 'report.pdf',
                mimeType: 'application/pdf',
                size: 8,
                textContent: 'Revenue grew.',
                attKey: 'share-attachment-key',
                ...file,
              },
            ],
          },
        ],
      }}
    />
  )
}

it('downloads the file a shared document was uploaded as with the id and key the share names for it', async () => {
  const saved: { name: string; blob: Blob }[] = []
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    saved.push({ name: '', blob: blob as Blob })
    return 'blob:saved'
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved[saved.length - 1].name = this.download
  })
  vi.mocked(harnessAPI().client.download).mockResolvedValue(
    new Blob(['%PDF-1.7'], { type: 'application/octet-stream' }),
  )
  render(
    sharedReport({
      hasOriginal: true,
      original: { id: 'att_uploaded', attKey: 'share-original-key' },
    }),
  )
  fireEvent.click(screen.getByRole('button', { name: /report\.pdf/ }))

  fireEvent.click(screen.getByRole('button', { name: 'Download original' }))

  await waitFor(() => expect(saved).toHaveLength(1))
  expect(harnessAPI().client.download).toHaveBeenCalledExactlyOnceWith(
    '/v1/attachments/get-public',
    { id: 'att_uploaded', attKey: 'share-original-key', original: true },
    expect.any(AbortSignal),
  )
  expect(saved[0].name).toBe('report.pdf')
  expect(saved[0].blob.type).toBe('application/pdf')
  expect(await saved[0].blob.text()).toBe('%PDF-1.7')
})

it('offers no download of a shared document whose share does not name its uploaded file', () => {
  render(sharedReport({ hasOriginal: true }))

  fireEvent.click(screen.getByRole('button', { name: /report\.pdf/ }))

  expect(screen.getByRole('dialog')).toHaveTextContent('Revenue grew.')
  expect(
    screen.queryByRole('button', { name: 'Download original' }),
  ).not.toBeInTheDocument()
})

it('shows what was written in answer to a shared question, and takes no answer', () => {
  render(
    <SharedChatView
      model={model}
      isDarkMode={false}
      chatData={{
        title: 'Shared chat',
        createdAt: '2026-01-01T00:00:00.000Z',
        messages: [
          {
            id: 'u1',
            role: 'user',
            content: 'Plan my trip',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
          {
            id: 'a1',
            role: 'assistant',
            createdAt: '2026-01-01T00:00:01.000Z',
            timeline: [
              {
                id: 'survey',
                toolCallId: 'survey',
                type: 'tool_call',
                name: 'render_questions',
                arguments: JSON.stringify({
                  questions: [
                    {
                      id: 'q1',
                      prompt: 'How do you travel?',
                      selection: 'single',
                      freeText: true,
                      options: [{ id: 'a', label: 'By car' }],
                    },
                    {
                      id: 'q2',
                      prompt: 'What do you pack?',
                      selection: 'multiple',
                      freeText: true,
                      options: [{ id: 'x', label: 'Maps' }],
                    },
                    {
                      id: 'q3',
                      prompt: 'Window or aisle?',
                      selection: 'single',
                      freeText: true,
                      options: [{ id: 'm', label: 'Window' }],
                    },
                  ],
                }),
                complete: true,
                answers: { q2: ['x'] },
                written: { q1: 'By train', q2: 'and a tent' },
              },
            ],
          },
        ],
      }}
    />,
  )

  const asked = (prompt: string) =>
    screen.getByRole('group', { name: (name) => name.includes(prompt) })
  expect(asked('How do you travel?')).toHaveTextContent(
    'By carWritten answer: By train',
  )
  expect(asked('What do you pack?')).toHaveTextContent(
    'MapsWritten answer: and a tent',
  )
  expect(asked('Window or aisle?')).not.toHaveTextContent('Written answer')
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  expect(screen.getByRole('checkbox', { name: 'Maps' })).toBeChecked()
  expect(screen.getByRole('checkbox', { name: 'Maps' })).toBeDisabled()
  expect(screen.getByText('2 of 3 answered')).toBeInTheDocument()
})

it('shows the file a shared reply holds after the reply, and downloads it with the key the share names for it', async () => {
  const saved: Blob[] = []
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    saved.push(blob as Blob)
    return 'blob:saved'
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  vi.mocked(harnessAPI().client.download).mockResolvedValue(
    new Blob(['a,b\n'], { type: 'application/octet-stream' }),
  )
  render(
    <SharedChatView
      isDarkMode={false}
      model={model}
      chatData={{
        title: 'Shared chat',
        createdAt: '2026-01-01T00:00:00.000Z',
        messages: [
          {
            id: 'message-1',
            role: 'user',
            content: 'Chart the sales',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
          {
            id: 'message-2',
            role: 'assistant',
            content: 'Here is the table',
            createdAt: '2026-01-01T00:00:01.000Z',
            timeline: [
              { id: 'b1', type: 'content', content: 'Here is the table' },
            ],
            attachments: [
              {
                id: 'att_table',
                kind: 'document',
                fileName: 'table.csv',
                mimeType: 'text/csv',
                size: 4,
                textContent: 'a,b',
                attKey: 'share-attachment-key',
                hasOriginal: true,
                original: { id: 'att_table_file', attKey: 'share-file-key' },
              },
            ],
          },
        ],
      }}
    />,
  )

  const document = screen.getByRole('button', { name: /table\.csv/ })
  expect(
    screen.getByText('Here is the table').compareDocumentPosition(document) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
  fireEvent.click(document)
  fireEvent.click(screen.getByRole('button', { name: 'Download' }))

  await waitFor(() => expect(saved).toHaveLength(1))
  expect(harnessAPI().client.download).toHaveBeenCalledExactlyOnceWith(
    '/v1/attachments/get-public',
    { id: 'att_table_file', attKey: 'share-file-key', original: true },
    expect.any(AbortSignal),
  )
})

it('shows a shared reply’s Bunker step as a line that opens nothing, without its command or output', () => {
  render(
    <SharedChatView
      isDarkMode={false}
      model={model}
      chatData={{
        title: 'Shared chat',
        createdAt: '2026-01-01T00:00:00.000Z',
        messages: [
          {
            id: 'message-1',
            role: 'user',
            content: 'Count the rows',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
          {
            id: 'message-2',
            role: 'assistant',
            content: 'There are 41 rows.',
            createdAt: '2026-01-01T00:00:01.000Z',
            timeline: [
              {
                id: 'call-1',
                type: 'tool_call',
                toolCallId: 'call-1',
                name: 'remote_bash',
                arguments: JSON.stringify({
                  script: 'wc -l sales.csv',
                  summary: 'Counting rows',
                }),
                result: {
                  exitCode: 0,
                  stdout: '41 sales.csv',
                  stderr: '',
                  truncated: false,
                },
              },
              { id: 'b1', type: 'content', content: 'There are 41 rows.' },
            ],
          },
        ],
      }}
    />,
  )

  const step = screen.getByRole('button', {
    name: 'Worked in a Tinfoil Bunker Counting rows',
  })
  expect(step).toBeDisabled()
  expect(step).not.toHaveAttribute('aria-controls')
  expect(document.body).not.toHaveTextContent('wc -l')
  expect(document.body).not.toHaveTextContent('41 sales.csv')
  expect(screen.queryByRole('region', { name: 'Tinfoil Bunker' })).toBeNull()
})

it('shows stripped result-less shared Bunker steps as completed summaries, not stopped', () => {
  render(
    <SharedChatView
      isDarkMode={false}
      model={model}
      chatData={{
        title: 'Shared chat',
        createdAt: '2026-01-01T00:00:00.000Z',
        messages: [
          {
            id: 'message-1',
            role: 'user',
            content: 'Make a dashboard',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
          {
            id: 'message-2',
            role: 'assistant',
            content: 'Published the chart.',
            createdAt: '2026-01-01T00:00:01.000Z',
            timeline: [
              {
                id: 'view-1',
                type: 'tool_call',
                toolCallId: 'view-1',
                name: 'bunker_view_image',
                complete: true,
                arguments: JSON.stringify({
                  summary: 'Inspecting the rendered chart',
                }),
              },
              {
                id: 'pub-1',
                type: 'tool_call',
                toolCallId: 'pub-1',
                name: 'bunker_publish_artifact',
                complete: true,
                arguments: JSON.stringify({
                  summary: 'Publishing the Q4 dashboard',
                }),
              },
              {
                id: 'b1',
                type: 'content',
                content: 'Published the chart.',
              },
            ],
          },
        ],
      }}
    />,
  )

  expect(document.body).not.toHaveTextContent('stopped')
  const group = screen.getByRole('button', {
    name: /Worked in a Tinfoil Bunker/,
  })
  fireEvent.click(group)
  expect(
    screen.getByRole('button', {
      name: 'Finished working Inspecting the rendered chart',
    }),
  ).toBeDisabled()
  expect(
    screen.getByRole('button', {
      name: 'Finished working Publishing the Q4 dashboard',
    }),
  ).toBeDisabled()
})
