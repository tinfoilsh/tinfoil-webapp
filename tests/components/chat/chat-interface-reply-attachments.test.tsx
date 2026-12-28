import { ChatInterface } from '@/components/chat/chat-interface'
import { PrintableChat } from '@/components/chat/PrintableChat'
import { ProjectProvider } from '@/components/project/project-provider'
import type { MessageAttachment as AttachmentDescriptor } from '@/services/harness/types'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { recordBlobLinks } from '../../blob-url-fixture'
import { client, KEY, signIn } from '../../harness-fixture'
import {
  resetChatStoresAroundEachTest,
  storedThread,
} from '../../services/harness/thread-fixture'
import { refuseFetch } from './chat-interface-fixture'
import { chatPage } from './chat-page-mocks'

vi.mock('@clerk/react', async () => (await import('./chat-page-mocks')).clerk)
vi.mock('next/router', async () => (await import('./chat-page-mocks')).router)
vi.mock('next/head', async () => (await import('./chat-page-mocks')).head)
vi.mock('next/dynamic', async () => (await import('./chat-page-mocks')).dynamic)
vi.mock(
  '@/components/ui/logo-loading',
  async () => (await import('./chat-page-mocks')).logoLoading,
)
vi.mock(
  '@/hooks/use-subscription-status',
  async () => (await import('./chat-page-mocks')).subscription,
)
vi.mock(
  '@/hooks/use-passkey-backup',
  async () => (await import('./chat-page-mocks')).passkeyBackup,
)
vi.mock('@/components/chat/sidebar-account-menu', () => ({
  SidebarAccountMenu: () => null,
}))
vi.mock('@/hooks/use-upgrade-to-pro', () => ({
  useUpgradeToPro: () => ({ startUpgrade: vi.fn() }),
}))
vi.mock(
  '@/utils/error-handling',
  async () => (await import('./chat-page-mocks')).errorHandling,
)

resetChatStoresAroundEachTest()

const CHAT_ID = 'bunker-chat'
const CHART = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })
let links: ReturnType<typeof recordBlobLinks>

beforeEach(() => {
  vi.stubGlobal('innerWidth', 1440)
  chatPage.auth = { isLoaded: true, isSignedIn: true, userId: 'alice' }
  chatPage.premium = false
  chatPage.router.pathname = '/'
  chatPage.router.query = {}
  chatPage.router.asPath = '/'
  chatPage.router.replace.mockReset().mockResolvedValue(true)
  chatPage.router.push.mockReset().mockResolvedValue(true)
  refuseFetch()
  links = recordBlobLinks()
})

// A reply's files arrive as a user's do, on the reply's message view: a
// harness keeps the file a reply's tool saved, such as one copied out of the
// chat's Bunker, as an attachment of that reply.
const report: AttachmentDescriptor = {
  id: 'att_report',
  kind: 'document',
  fileName: 'report.csv',
  mimeType: 'text/csv',
  size: 8,
  hasOriginal: true,
}
const chart: AttachmentDescriptor = {
  id: 'att_chart',
  kind: 'image',
  fileName: 'chart.png',
  mimeType: 'image/png',
  size: 3,
}
// A file of a reply that is not text, which the harness previews with a
// note saying to download it.
const archive: AttachmentDescriptor = {
  id: 'att_archive',
  kind: 'document',
  fileName: 'sales.zip',
  mimeType: 'application/zip',
  size: 3,
  hasOriginal: true,
}
const ARCHIVE_NOTE =
  "[sales.zip, a file from the chat's Bunker. Download the original file to open it.]"
const notes: AttachmentDescriptor = {
  id: 'att_notes',
  kind: 'document',
  fileName: 'notes.txt',
  mimeType: 'text/plain',
  size: 5,
}

// The text of the CSVs below: a table of 12 rows and 7 columns, and one
// whose quote never closes.
const TABLES: Record<string, string> = {
  att_table: [
    'month,north,south,total,share,change,orders',
    ...Array.from(
      { length: 12 },
      (_, i) =>
        `M${i + 1},${40 + i},${30 + i},${70 + 2 * i},"5${i}%",+${i}%,${100 + i}`,
    ),
  ].join('\n'),
  att_broken: 'month,north\n"Jan,42\nFeb,45\n',
}
const table: AttachmentDescriptor = {
  id: 'att_table',
  kind: 'document',
  fileName: 'summary.csv',
  mimeType: 'text/csv',
  size: 400,
  hasOriginal: true,
}
const broken: AttachmentDescriptor = {
  ...table,
  id: 'att_broken',
  fileName: 'broken.csv',
}

// Opens a stored chat whose question carries `asked` and whose reply carries
// `replied`. Every attachment read answers at once: a document with its
// text, and anything else with the chart's bytes.
function openChat({
  asked,
  replied,
}: {
  asked?: AttachmentDescriptor[]
  replied?: AttachmentDescriptor[]
}) {
  signIn({ cloud: true })
  client.download.mockImplementation(async (path: string, input: any) => {
    if (path !== '/v1/attachments/get') throw new Error(`Unexpected ${path}`)
    if (input.original) return new Blob(['a,b\n1,2\n'], { type: 'text/csv' })
    if (input.id === 'att_chart') return CHART
    if (input.id === 'att_archive') return new Blob([ARCHIVE_NOTE])
    if (input.id in TABLES) return new Blob([TABLES[input.id]])
    return new Blob([`text of ${input.id}`], { type: 'text/plain' })
  })
  client.post.mockImplementation(async (path: string) => {
    if (path === '/v1/projects/list') return { projects: [], nextCursor: null }
    if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
    if (path === '/v1/threads/get')
      return {
        ...storedThread(CHAT_ID, {
          title: 'Sales',
          messages: [
            {
              id: 'u1',
              role: 'user',
              createdAt: '2026-10-22T12:00:00Z',
              content: 'Chart the sales',
              ...(asked ? { attachments: asked } : {}),
            },
            {
              id: 'a1',
              role: 'assistant',
              createdAt: '2026-10-22T12:00:30Z',
              content: 'Here is the chart',
              timeline: [
                { id: 'b1', type: 'content', content: 'Here is the chart' },
              ],
              ...(replied ? { attachments: replied } : {}),
            },
          ],
        }),
        titleState: 'generated',
        messageCount: 2,
        hasOlder: false,
      }
    throw new Error(`Unexpected ${path}`)
  })
  render(
    <ProjectProvider>
      <ChatInterface suppressIntroModals initialChatId={CHAT_ID} />
    </ProjectProvider>,
  )
}

const follows = (earlier: Element, later: Element) =>
  !!(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING)

const chip = (name: RegExp) => screen.findByRole('button', { name })

it('shows a reply’s document after the reply and downloads the file it holds', async () => {
  openChat({ replied: [report] })
  const saved: { name: string; blob: Blob }[] = []
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.mocked(URL.createObjectURL).mockImplementation((blob) => {
    saved.push({ name: '', blob: blob as Blob })
    return 'blob:saved'
  })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved[saved.length - 1].name = this.download
  })

  const document = await chip(/report\.csv/)
  expect(follows(await screen.findByText('Here is the chart'), document)).toBe(
    true,
  )
  fireEvent.click(document)
  // A reply's file is the file itself, not an original kept beside a copy.
  fireEvent.click(await screen.findByRole('button', { name: 'Download' }))

  await waitFor(() => expect(saved).toHaveLength(1))
  // The chip's preview reads the document's text, and the download reads
  // the file it holds, both by the chat and the attachment's id.
  expect(client.download.mock.calls).toEqual([
    [
      '/v1/attachments/get',
      { key: KEY, id: 'att_report', threadId: CHAT_ID },
      expect.any(AbortSignal),
    ],
    [
      '/v1/attachments/get',
      { key: KEY, id: 'att_report', threadId: CHAT_ID, original: true },
      expect.any(AbortSignal),
    ],
  ])
  expect(saved[0].name).toBe('report.csv')
  expect(await saved[0].blob.text()).toBe('a,b\n1,2\n')
})

it('downloads a reply’s file that is not text from its chip, without previewing the note that says to', async () => {
  openChat({ replied: [archive] })
  const saved: string[] = []
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push(this.download)
  })

  // The chip offers the download once the note it previews is read.
  const download = await chip(/^Download sales\.zip$/)
  expect(screen.queryByText(/Download the original file/)).toBeNull()
  fireEvent.click(download)

  await waitFor(() => expect(saved).toEqual(['sales.zip']))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(client.download.mock.calls.at(-1)).toEqual([
    '/v1/attachments/get',
    { key: KEY, id: 'att_archive', threadId: CHAT_ID, original: true },
    expect.any(AbortSignal),
  ])
})

it('shows a reply’s image once its copy loads', async () => {
  openChat({ replied: [chart] })

  const tile = await screen.findByRole('button', {
    name: 'View image chart.png',
  })
  await waitFor(async () =>
    expect(
      await links.served(within(tile).getByRole('img', { name: 'chart.png' })),
    ).toEqual({ type: 'application/octet-stream', text: await CHART.text() }),
  )
  expect(client.download).toHaveBeenCalledExactlyOnceWith(
    '/v1/attachments/get',
    { key: KEY, id: 'att_chart', threadId: CHAT_ID },
    expect.any(AbortSignal),
  )
  expect(follows(screen.getByText('Here is the chart'), tile)).toBe(true)
})

it('shows every file a reply holds', async () => {
  openChat({ replied: [report, chart] })

  const document = await chip(/report\.csv/)
  const tile = await chip(/^View image chart\.png$/)
  const reply = screen.getByText('Here is the chart')
  expect(follows(reply, document)).toBe(true)
  expect(follows(reply, tile)).toBe(true)
})

// A reply imported from another assistant, as an image ChatGPT drew, holds
// its files as a Bunker export's reply does, and shows them the same way.
it('shows the file a reply imported from another assistant holds', async () => {
  const drawn: AttachmentDescriptor = {
    id: 'att_drawn',
    kind: 'image',
    fileName: 'file-drawn.webp',
    mimeType: 'image/webp',
    size: 3,
  }
  openChat({ replied: [drawn] })

  const tile = await chip(/^View image file-drawn\.webp$/)
  expect(follows(screen.getByText('Here is the chart'), tile)).toBe(true)
})

it('shows a user’s files above the question and a reply’s below the reply', async () => {
  openChat({ asked: [notes], replied: [report] })

  const asked = await chip(/notes\.txt/)
  const replied = await chip(/report\.csv/)
  const question = screen.getByText('Chart the sales')
  const reply = screen.getByText('Here is the chart')
  expect(follows(asked, question)).toBe(true)
  expect(follows(question, reply)).toBe(true)
  expect(follows(reply, replied)).toBe(true)
})

it('shows no files for a reply that holds none', async () => {
  openChat({ asked: [notes] })

  await chip(/notes\.txt/)
  await screen.findByText('Here is the chart')
  expect(screen.queryByRole('button', { name: /report\.csv/ })).toBeNull()
  expect(screen.queryByRole('button', { name: /View image/ })).toBeNull()
  // Only the question's document is read, to preview it.
  await waitFor(() =>
    expect(client.download).toHaveBeenCalledExactlyOnceWith(
      '/v1/attachments/get',
      { key: KEY, id: 'att_notes', threadId: CHAT_ID },
      expect.any(AbortSignal),
    ),
  )
})

it('prints a user’s file names above the question and a reply’s below the reply', () => {
  const { container } = render(
    <PrintableChat
      printRef={{ current: null }}
      messages={[
        {
          id: 'u1',
          role: 'user',
          content: 'Chart the sales',
          timestamp: new Date('2026-10-22T12:00:00Z'),
          attachments: [
            { id: 'att_notes', type: 'document', fileName: 'notes.txt' },
          ],
        },
        {
          id: 'a1',
          role: 'assistant',
          content: 'Here is the chart',
          timestamp: new Date('2026-10-22T12:00:30Z'),
          attachments: [
            { id: 'att_report', type: 'document', fileName: 'report.csv' },
          ],
        },
      ]}
    />,
  )

  expect(
    Array.from(container.querySelectorAll('.printable-message'), (message) =>
      message.textContent?.replace(/\s+/g, ' ').trim(),
    ),
  ).toEqual([
    expect.stringMatching(/Attachments:notes\.txt.*Chart the sales/),
    expect.stringMatching(/Here is the chart.*Attachments:report\.csv/),
  ])
})

it('previews a reply’s CSV as a table of its first rows and columns, and downloads it', async () => {
  openChat({ replied: [table] })
  const saved: string[] = []
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push(this.download)
  })

  const preview = await screen.findByRole('region', {
    name: 'Preview of summary.csv',
  })
  const rows = within(preview).getAllByRole('row')
  expect(rows.map((row) => row.textContent)).toEqual([
    'monthnorthsouthtotalsharechange',
    ...Array.from(
      { length: 8 },
      (_, i) => `M${i + 1}${40 + i}${30 + i}${70 + 2 * i}5${i}%+${i}%`,
    ),
  ])
  expect(screen.getByText('+4 more rows, 1 more column')).toBeInTheDocument()
  expect(follows(screen.getByText('Here is the chart'), preview)).toBe(true)
  expect(
    screen.queryByRole('button', { name: /summary\.csv/ }),
  ).toHaveAccessibleName('Download summary.csv')

  fireEvent.click(screen.getByRole('button', { name: 'Download summary.csv' }))
  await waitFor(() => expect(saved).toEqual(['summary.csv']))
  expect(client.download.mock.calls.at(-1)).toEqual([
    '/v1/attachments/get',
    { key: KEY, id: 'att_table', threadId: CHAT_ID, original: true },
    expect.any(AbortSignal),
  ])
})

it('shows a reply’s CSV that does not read as a table as a chip', async () => {
  openChat({ replied: [broken] })

  const document = await chip(/broken\.csv/)
  await waitFor(() => expect(document).toHaveTextContent('"Jan,42'))
  expect(screen.queryByRole('table')).toBeNull()
})

it('shows a user’s CSV as a chip, as before', async () => {
  openChat({ asked: [table] })

  const document = await chip(/summary\.csv/)
  await waitFor(() => expect(document).toHaveTextContent('month,north'))
  expect(screen.queryByRole('table')).toBeNull()
})

it('shows a reply’s image in the reply at its size rather than as a tile', async () => {
  openChat({ replied: [chart] })

  const image = await screen.findByRole('img', { name: 'chart.png' })
  await waitFor(async () =>
    expect(await links.served(image)).toEqual({
      type: 'application/octet-stream',
      text: await CHART.text(),
    }),
  )
  // It is named below it, as a user's image tile is not.
  expect(image.closest('figure')).toHaveTextContent('chart.png')
})
