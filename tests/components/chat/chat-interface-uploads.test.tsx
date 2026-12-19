import { ChatInterface } from '@/components/chat/chat-interface'
import { Toaster } from '@/components/ui/toaster'
import { useToast } from '@/hooks/use-toast'
import { HarnessError } from '@/services/harness/sse'
import type { Frame, Turn } from '@/services/harness/types'
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { recordBlobLinks } from '../../blob-url-fixture'
import { client, fakeTimeouts, signIn } from '../../harness-fixture'
import {
  followMotionPreference,
  preferReducedMotion,
} from '../../motion-fixture'
import { resetChatStoresAroundEachTest } from '../../services/harness/thread-fixture'
import { refuseFetch } from './chat-interface-fixture'
import { chatPage, errorHandling } from './chat-page-mocks'

vi.mock('@clerk/react', async () => (await import('./chat-page-mocks')).clerk)
vi.mock('next/router', async () => (await import('./chat-page-mocks')).router)
vi.mock('next/head', async () => (await import('./chat-page-mocks')).head)
vi.mock('next/dynamic', async () => (await import('./chat-page-mocks')).dynamic)
vi.mock(
  '@/components/ui/logo-loading',
  async () => (await import('./chat-page-mocks')).logoLoading,
)
vi.mock(
  '@/hooks/use-projects',
  async () => (await import('./chat-page-mocks')).projects,
)
vi.mock(
  '@/hooks/use-subscription-status',
  async () => (await import('./chat-page-mocks')).subscription,
)
vi.mock(
  '@/hooks/use-passkey-backup',
  async () => (await import('./chat-page-mocks')).passkeyBackup,
)
vi.mock(
  '@/components/project',
  async () => (await import('./chat-page-mocks')).project,
)
vi.mock(
  '@/components/chat/chat-sidebar',
  async () => (await import('./chat-page-mocks')).chatSidebar,
)
vi.mock(
  '@/utils/error-handling',
  async () => (await import('./chat-page-mocks')).errorHandling,
)

const UPLOAD = '/v1/attachments/upload'

resetChatStoresAroundEachTest()
followMotionPreference()
beforeEach(() => {
  chatPage.premium = false
  errorHandling.logError.mockClear()
  refuseFetch()
  signIn()
})

// The toast module keeps its toasts across tests.
afterEach(() => {
  const { result, unmount } = renderHook(() => useToast())
  act(() => result.current.dismiss())
  unmount()
})

function gate() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const attachment = (fileName: string) => ({
  id: `att-${fileName}`,
  kind: 'document',
  fileName,
  mimeType: 'text/plain',
  size: 4,
})

// Each file's upload is answered once the test releases it, or ends when its
// signal aborts, as the client's request does.
function holdUploads(...names: string[]) {
  const held = new Map(names.map((name) => [name, gate()]))
  client.upload.mockImplementation(
    async (
      _path: string,
      file: File,
      _fields: Record<string, string>,
      signal: AbortSignal,
    ) => {
      await Promise.race([
        held.get(file.name)?.promise,
        new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason)),
        ),
      ])
      return { attachment: attachment(file.name) }
    },
  )
  return (name: string) => held.get(name)!.resolve()
}

const uploaded = () =>
  client.upload.mock.calls.map(([path, file]) => [path, (file as File).name])

// The harness's refusal while its upload slots are full.
const busy = (retryAfter: number) =>
  new HarnessError(
    {
      code: 'UPSTREAM_REFUSED',
      action: 'retry',
      message: 'The service is at capacity; retry shortly',
      retryAfter,
    },
    503,
  )

// Each turn's run answers and finishes at once.
function answerTurns() {
  client.events.mockImplementation(async function* (
    _path: string,
    input: Turn,
  ): AsyncGenerator<Frame> {
    yield {
      id: 0,
      event: {
        type: 'RUN_STARTED',
        runId: 'reply',
        threadId: input.threadId!,
        instance: 'instance-1',
      },
    }
    yield {
      id: 1,
      event: {
        type: 'RUN_FINISHED',
        runId: 'reply',
        threadId: input.threadId!,
        metadata: {},
      },
    }
  })
}

const sentTurns = () =>
  client.events.mock.calls.map(([, input]) => input as Turn)

async function showPage() {
  render(
    <>
      <ChatInterface />
      <Toaster />
    </>,
  )
  await screen.findByRole('textbox', { name: 'Message' })
}

function attach(...names: string[]) {
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files: names.map((name) => new File(['text'], name)) },
  })
}

const fileRow = (name: string) =>
  within(screen.getByRole('button', { name: `Remove ${name}` }).parentElement!)

it('previews same-named documents separately and sends only the one kept', async () => {
  const name = 'notes.pdf'
  const first = {
    ...attachment(name),
    mimeType: 'application/pdf',
    textContent: 'First draft',
  }
  const second = {
    ...attachment(name),
    id: 'att-revised',
    mimeType: 'application/pdf',
    pages: [
      { page: 1, text: 'Final draft', image: '', is_scanned: false },
      { page: 2, text: '', image: 'c2Nhbg==', is_scanned: true },
    ],
  }
  client.upload
    .mockResolvedValueOnce({ attachment: first })
    .mockResolvedValueOnce({ attachment: second })
  answerTurns()
  await showPage()
  fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), {
    target: { value: 'Review the final draft' },
  })
  attach(name, name)
  const previews = () =>
    screen.getAllByRole('button', { name: `Preview ${name}` })
  await waitFor(() => expect(previews()[1]).toBeEnabled())
  fireEvent.click(previews()[1])
  const dialog = within(await screen.findByRole('dialog', { name }))
  expect(dialog.getByText('Final draft')).toBeInTheDocument()
  expect(dialog.getByRole('img', { name: 'Page 2' })).toHaveAttribute(
    'src',
    'data:image/png;base64,c2Nhbg==',
  )
  fireEvent.click(dialog.getByRole('button', { name: 'Close' }))
  fireEvent.click(previews()[0])
  const draft = await screen.findByRole('dialog', { name })
  expect(within(draft).getByText('First draft')).toBeInTheDocument()
  fireEvent.keyDown(draft, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog', { name })).toBeNull())
  fireEvent.click(screen.getAllByRole('button', { name: `Remove ${name}` })[0])
  expect(previews()).toHaveLength(1)
  expect(screen.queryByRole('dialog', { name })).toBeNull()
  expect(sentTurns()).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  expect(sentTurns()[0]).toMatchObject({
    content: 'Review the final draft',
    attachments: [second],
  })
})

// A GIF the user picks, and the still copy the harness makes of it.
const GIF =
  'R0lGODlhAgACAPAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAFAAAACwAAAAAAgACAAACAoRRACH5BAAUAAAALAAAAAACAAIAgP///wAAAAIChFEAOw=='
const PICKED_GIF = new File([Buffer.from(GIF, 'base64')], 'blink.gif', {
  type: 'image/gif',
})
const animation = {
  id: 'att-animation',
  fileName: PICKED_GIF.name,
  kind: 'image',
  mimeType: 'image/jpeg',
  thumbnail: 'dGh1bWI=',
  base64: 'Y29weQ==',
}
// What an image's link serves of the picked GIF: its bytes, served only to
// download when opened on their own.
const servedGif = async () => ({
  type: 'application/octet-stream',
  text: await PICKED_GIF.text(),
})

function pick(...files: File[]) {
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files },
  })
}

it('shows the picked GIF in the composer and preview from links to the file while sending only the processed copy', async () => {
  const links = recordBlobLinks()
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  client.upload.mockResolvedValueOnce({ attachment: animation })
  answerTurns()
  await showPage()
  pick(PICKED_GIF)
  const preview = () =>
    screen.getByRole('button', { name: 'Preview blink.gif' })
  await waitFor(() => expect(preview()).toBeEnabled())
  const chip = () => within(preview()).getByRole('img')
  await waitFor(() => expect(chip()).toHaveAttribute('src', 'blob:0'))
  expect(await links.served(chip())).toEqual(await servedGif())
  fireEvent.click(preview())
  const dialog = within(
    await screen.findByRole('dialog', { name: animation.fileName }),
  )
  await waitFor(() =>
    expect(dialog.getByRole('img')).toHaveAttribute('src', 'blob:1'),
  )
  expect(await links.served(dialog.getByRole('img'))).toEqual(await servedGif())
  expect(document.body.innerHTML).not.toContain(GIF)
  fireEvent.click(dialog.getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:1'))
  expect(sentTurns()).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  expect(sentTurns()[0].attachments).toEqual([animation])
  await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:0'))
  expect(URL.createObjectURL).toHaveBeenCalledTimes(2)
})

it('shows the still of a picked GIF in the composer to someone who asks for less motion, and plays it in the preview', async () => {
  preferReducedMotion(true)
  const links = recordBlobLinks()
  client.upload.mockResolvedValueOnce({ attachment: animation })
  await showPage()
  pick(PICKED_GIF)
  const preview = () =>
    screen.getByRole('button', { name: 'Preview blink.gif' })
  await waitFor(() => expect(preview()).toBeEnabled())

  expect(within(preview()).getByRole('img')).toHaveAttribute(
    'src',
    'data:image/jpeg;base64,dGh1bWI=',
  )
  expect(URL.createObjectURL).not.toHaveBeenCalled()
  fireEvent.click(preview())
  const dialog = within(
    await screen.findByRole('dialog', { name: animation.fileName }),
  )
  await waitFor(() =>
    expect(dialog.getByRole('img')).toHaveAttribute('src', 'blob:0'),
  )
  expect(await links.served(dialog.getByRole('img'))).toEqual(await servedGif())
})

it('plays a picked GIF in a message held for another upload from one link to the file, revoked once it sends', async () => {
  const links = recordBlobLinks()
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const notes = gate()
  client.upload.mockImplementation(async (_path: string, file: File) => {
    if (file === PICKED_GIF) return { attachment: animation }
    await notes.promise
    return { attachment: attachment(file.name) }
  })
  answerTurns()
  await showPage()
  pick(PICKED_GIF, new File(['text'], 'notes.txt'))
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Preview blink.gif' }),
    ).toBeEnabled(),
  )
  fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), {
    target: { value: 'Look at this' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))

  const queued = () =>
    within(
      screen.getByText('Sends when uploads finish').parentElement!,
    ).getByRole('img', { name: 'blink.gif' })
  await waitFor(() => expect(queued().getAttribute('src')).toMatch(/^blob:/))
  const link = queued().getAttribute('src')
  expect(await links.served(queued())).toEqual(await servedGif())
  expect(document.body.innerHTML).not.toContain(GIF)

  await act(async () => notes.resolve())
  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  expect(sentTurns()[0].attachments).toEqual([
    animation,
    attachment('notes.txt'),
  ])
  await waitFor(() => expect(revoke).toHaveBeenCalledWith(link))
})

it('previews the processed copy of an image the browser cannot show, in the format it was processed to', async () => {
  const image = {
    id: 'att-photo',
    fileName: 'photo.heic',
    kind: 'image',
    mimeType: 'image/png',
    thumbnail: 'dGh1bWI=',
    base64: 'Y29weQ==',
  }
  client.upload.mockResolvedValueOnce({ attachment: image })
  answerTurns()
  await showPage()
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: {
      files: [new File(['heic'], image.fileName, { type: 'image/heic' })],
    },
  })
  const preview = () =>
    screen.getByRole('button', { name: 'Preview photo.heic' })
  await waitFor(() => expect(preview()).toBeEnabled())
  expect(within(preview()).getByRole('img')).toHaveAttribute(
    'src',
    'data:image/png;base64,dGh1bWI=',
  )
  fireEvent.click(preview())
  const dialog = within(
    await screen.findByRole('dialog', { name: image.fileName }),
  )
  expect(dialog.getByRole('img')).toHaveAttribute(
    'src',
    'data:image/png;base64,Y29weQ==',
  )
})

it('uploads files added together two at a time, in the order given', async () => {
  const release = holdUploads('a.txt', 'b.txt', 'c.txt')
  await showPage()

  attach('a.txt', 'b.txt', 'c.txt')

  await waitFor(() => expect(client.upload).toHaveBeenCalledTimes(2))
  expect(uploaded()).toEqual([
    [UPLOAD, 'a.txt'],
    [UPLOAD, 'b.txt'],
  ])
  for (const name of ['a.txt', 'b.txt', 'c.txt'])
    expect(
      screen.getByRole('button', { name: `Remove ${name}` }),
    ).toBeInTheDocument()

  await act(async () => release('b.txt'))
  await waitFor(() => expect(client.upload).toHaveBeenCalledTimes(3))
  expect(uploaded()[2]).toEqual([UPLOAD, 'c.txt'])

  await act(async () => {
    release('a.txt')
    release('c.txt')
  })
  for (const name of ['a.txt', 'b.txt', 'c.txt'])
    await waitFor(() =>
      expect(fileRow(name).getByText('Document')).toBeInTheDocument(),
    )
  expect(client.upload).toHaveBeenCalledTimes(3)
})

it('sends an upload the harness refused as busy again after the wait it asks for, without a toast', async () => {
  client.upload
    .mockRejectedValueOnce(busy(5))
    .mockResolvedValueOnce({ attachment: attachment('a.txt') })
  await showPage()
  fakeTimeouts()

  attach('a.txt')

  await act(() => vi.advanceTimersByTimeAsync(4_999))
  expect(uploaded()).toEqual([[UPLOAD, 'a.txt']])
  await act(() => vi.advanceTimersByTimeAsync(1))
  vi.useRealTimers()
  await waitFor(() =>
    expect(fileRow('a.txt').getByText('Document')).toBeInTheDocument(),
  )
  expect(uploaded()).toEqual([
    [UPLOAD, 'a.txt'],
    [UPLOAD, 'a.txt'],
  ])
  expect(screen.queryByText('Processing failed')).not.toBeInTheDocument()
})

it('gives up on an upload the harness refuses as busy at every attempt, explaining why after the last', async () => {
  client.upload.mockRejectedValue(busy(5))
  await showPage()
  fakeTimeouts()

  attach('a.txt')

  for (const sent of [1, 2]) {
    await act(() => vi.advanceTimersByTimeAsync(4_999))
    expect(uploaded()).toEqual(Array(sent).fill([UPLOAD, 'a.txt']))
    expect(screen.queryByText('Processing failed')).not.toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(1))
  }
  vi.useRealTimers()
  expect(await screen.findByText('Processing failed')).toBeInTheDocument()
  expect(
    screen.getByText('The service is at capacity; retry shortly'),
  ).toBeInTheDocument()
  expect(uploaded()).toEqual(Array(3).fill([UPLOAD, 'a.txt']))
  expect(
    screen.queryByRole('button', { name: 'Remove a.txt' }),
  ).not.toBeInTheDocument()
})

it.each([
  [
    'stops the upload',
    new HarnessError(
      {
        code: 'UPSTREAM_REFUSED',
        action: 'stop',
        message: 'The document service refused this file.',
      },
      503,
    ),
    'The document service refused this file.',
  ],
  // A wait that is not a retry is not one to send the upload again after.
  [
    'waits for a quota to reset',
    new HarnessError(
      {
        code: 'QUOTA_EXHAUSTED',
        action: 'wait',
        kind: 'hourly',
        message: 'Hourly limit reached.',
        rateLimit: { kind: 'hourly', windowHours: 4, remaining: 0 },
        retryAfter: 5,
      },
      429,
    ),
    "You've reached your 4-hour usage limit.",
  ],
  // A conversion that failed downstream would only fail again.
  [
    'asks for a retry without naming a wait',
    new HarnessError(
      {
        code: 'UPSTREAM_REFUSED',
        action: 'retry',
        message: 'The document service could not convert this file.',
      },
      502,
    ),
    'The document service could not convert this file.',
  ],
  // Just over the longest wait the queue takes, which sent again sooner
  // would only be refused again.
  [
    'asks to wait longer than the queue does',
    busy(31),
    'The service is at capacity; retry shortly',
  ],
])(
  'shows a refusal that %s at once, without sending it again',
  async (_, refusal, explanation) => {
    client.upload.mockRejectedValue(refusal)
    await showPage()

    attach('a.txt')

    expect(await screen.findByText('Processing failed')).toBeInTheDocument()
    expect(screen.getByText(explanation)).toBeInTheDocument()
    expect(uploaded()).toEqual([[UPLOAD, 'a.txt']])
    expect(
      screen.queryByRole('button', { name: 'Remove a.txt' }),
    ).not.toBeInTheDocument()
  },
)

it('never uploads a waiting file removed from the composer', async () => {
  const release = holdUploads('a.txt', 'b.txt', 'c.txt')
  await showPage()
  attach('a.txt', 'b.txt', 'c.txt')
  await waitFor(() => expect(client.upload).toHaveBeenCalledTimes(2))

  fireEvent.click(screen.getByRole('button', { name: 'Remove c.txt' }))
  await act(async () => {
    release('a.txt')
    release('b.txt')
  })

  for (const name of ['a.txt', 'b.txt'])
    await waitFor(() =>
      expect(fileRow(name).getByText('Document')).toBeInTheDocument(),
    )
  expect(uploaded()).toEqual([
    [UPLOAD, 'a.txt'],
    [UPLOAD, 'b.txt'],
  ])
  expect(
    screen.queryByRole('button', { name: 'Remove c.txt' }),
  ).not.toBeInTheDocument()
  expect(screen.queryByText('Processing failed')).not.toBeInTheDocument()
})

it('ends the upload of a file removed while it uploads, so the file waiting next goes at once', async () => {
  answerTurns()
  // The upload of a.txt is never answered; that of c.txt is at once.
  const release = holdUploads('a.txt', 'b.txt')
  await showPage()
  attach('a.txt', 'b.txt', 'c.txt')
  await waitFor(() => expect(client.upload).toHaveBeenCalledTimes(2))

  fireEvent.click(screen.getByRole('button', { name: 'Remove a.txt' }))

  await waitFor(() =>
    expect(fileRow('c.txt').getByText('Document')).toBeInTheDocument(),
  )
  await act(async () => release('b.txt'))
  await waitFor(() =>
    expect(fileRow('b.txt').getByText('Document')).toBeInTheDocument(),
  )
  expect(
    screen.queryByRole('button', { name: 'Remove a.txt' }),
  ).not.toBeInTheDocument()

  fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), {
    target: { value: 'Read these' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))

  await waitFor(() => expect(sentTurns()).toHaveLength(1))
  expect(sentTurns()[0].attachments).toEqual([
    attachment('b.txt'),
    attachment('c.txt'),
  ])
  expect(screen.queryByText('Processing failed')).not.toBeInTheDocument()
})
