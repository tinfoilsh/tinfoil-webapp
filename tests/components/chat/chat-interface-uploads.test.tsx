import { ChatInterface } from '@/components/chat/chat-interface'
import { Toaster } from '@/components/ui/toaster'
import { useToast } from '@/hooks/use-toast'
import { HarnessError } from '@/services/harness/sse'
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
import { client, fakeTimeouts, signIn } from '../../harness-fixture'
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

// Each file's upload is answered once the test releases it.
function holdUploads(...names: string[]) {
  const held = new Map(names.map((name) => [name, gate()]))
  client.upload.mockImplementation(async (_path: string, file: File) => {
    await held.get(file.name)?.promise
    return { attachment: attachment(file.name) }
  })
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
        retryAfter: 5,
      },
      429,
    ),
    "You've reached your hourly usage limit.",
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
