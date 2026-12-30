import { useBunkerPanelState } from '@/components/chat/bunker-panel'
import { ChatInterface } from '@/components/chat/chat-interface'
import { ProjectProvider } from '@/components/project/project-provider'
import { useToast } from '@/hooks/use-toast'
import { HarnessError } from '@/services/harness/sse'
import type {
  MessageAttachment as AttachmentDescriptor,
  Frame,
  Session,
} from '@/services/harness/types'
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { client, KEY, signIn, testSession } from '../../harness-fixture'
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
})

type Block = Record<string, unknown>

const SCRIPT = 'wc -l sales.csv'
const DIGEST =
  'sha256:9f2c4e71b0a83d5e6c1f27a94b8d03e5f6a1c2d7e8b94f0a3c5d6e7f8a9b0c1d'

const bash = (
  id: string,
  summary: string,
  result: unknown,
  metadata?: unknown,
): Block => ({
  id,
  type: 'tool_call',
  toolCallId: id,
  name: 'remote_bash',
  arguments: JSON.stringify({ script: `${SCRIPT} # ${id}`, summary }),
  result,
  ...(metadata ? { metadata } : {}),
})
const ran = (fields: Record<string, unknown> = {}) => ({
  exitCode: 0,
  stdout: '41 sales.csv',
  stderr: '',
  truncated: false,
  ...fields,
})
const chart: AttachmentDescriptor = {
  id: 'att_chart',
  kind: 'image',
  fileName: 'chart.png',
  mimeType: 'image/png',
  size: 2048,
  hasOriginal: true,
}
const exported: Block = {
  id: 'export',
  type: 'tool_call',
  toolCallId: 'export',
  name: 'bunker_export',
  arguments: JSON.stringify({ path: 'chart.png', summary: 'Saving the chart' }),
  result: { attachmentId: 'att_chart', fileName: 'chart.png', size: 2048 },
  metadata: { attachment: chart },
}

// Opens a stored chat whose reply works in the Bunker with these blocks.
function openChat(
  timeline: Block[],
  attachments?: AttachmentDescriptor[],
  session?: Session,
) {
  signIn({ cloud: true, ...(session ? { session } : {}) })
  client.download.mockResolvedValue(
    new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
  )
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
              content: 'Count the rows',
            },
            {
              id: 'a1',
              role: 'assistant',
              createdAt: '2026-10-22T12:00:30Z',
              content: 'There are 41 rows.',
              timeline: [
                ...timeline,
                { id: 'text', type: 'content', content: 'There are 41 rows.' },
              ],
              ...(attachments ? { attachments } : {}),
            },
          ] as never,
        }),
        titleState: 'generated',
        messageCount: 2,
        hasOlder: false,
      }
    throw new Error(`Unexpected ${path}`)
  })
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:chart')
  render(
    <ProjectProvider>
      <ChatInterface suppressIntroModals initialChatId={CHAT_ID} />
    </ProjectProvider>,
  )
}

const panel = () => screen.getByRole('region', { name: 'Tinfoil Bunker' })

// Opens the panel from the reply's only step, or the row its steps group
// behind.
async function openPanel() {
  await screen.findByText('There are 41 rows.')
  const opener =
    screen.queryByRole('button', { name: /^Worked in a Tinfoil Bunker/ }) ??
    screen.getByRole('button', { name: /Counting rows|Charting revenue/ })
  opener.focus()
  fireEvent.click(opener)
  return panel()
}

it('opens a reply’s Bunker panel from the row its steps group behind, with each step’s command, output and saved file', async () => {
  openChat(
    [
      bash(
        'count',
        'Counting rows',
        ran({ stderr: 'warning: CRLF line ends' }),
      ),
      exported,
    ],
    [chart],
  )

  await screen.findByText('There are 41 rows.')
  // The panel holds nothing of the reply until a step opens it.
  expect(screen.queryByText(/wc -l/)).toBeNull()
  const shown = await openPanel()

  expect(shown).not.toHaveAttribute('aria-hidden', 'true')
  expect(
    screen.getByRole('button', { name: 'Worked in a Tinfoil Bunker' }),
  ).toHaveAttribute('aria-expanded', 'true')
  // The row opens the panel in place of listing the steps below it.
  expect(screen.queryByRole('button', { name: /Saving the chart$/ })).toBeNull()
  const steps = within(shown).getAllByRole('heading', { level: 3 })
  expect(steps.map((step) => step.textContent)).toEqual([
    'Counting rows',
    'Saving the chart',
  ])
  // It opens at the group's first step.
  expect(steps[0]).toHaveFocus()
  expect(within(shown).getByLabelText('Code block, bash')).toHaveTextContent(
    `${SCRIPT} # count`,
  )
  const output = within(shown).getByRole('region', { name: 'Output' })
  expect(output).toHaveTextContent('41 sales.csv')
  expect(output).toHaveTextContent('stderrwarning: CRLF line ends')
  expect(within(shown).getByText('Saved chart.png')).toBeInTheDocument()
  expect(within(shown).getByText('2.0 KB')).toBeInTheDocument()

  // Its download saves the file the export saved, by the chat and its id.
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const saved: string[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push(this.download)
  })
  fireEvent.click(
    within(shown).getByRole('button', { name: 'Download chart.png' }),
  )
  await waitFor(() => expect(saved).toEqual(['chart.png']))
  expect(client.download).toHaveBeenLastCalledWith(
    '/v1/attachments/get',
    { key: KEY, id: 'att_chart', threadId: CHAT_ID, original: true },
    expect.any(AbortSignal),
  )

  fireEvent.click(
    within(shown).getByRole('button', { name: 'Close Tinfoil Bunker' }),
  )
  expect(screen.queryByRole('region', { name: 'Tinfoil Bunker' })).toBeNull()
  expect(screen.queryByText(/wc -l/)).toBeNull()
  // Focus goes back to the row that opened it.
  expect(
    screen.getByRole('button', { name: 'Worked in a Tinfoil Bunker' }),
  ).toHaveFocus()
})

it('shows a command’s non-zero exit as its own answer, and notes output the Bunker shortened', async () => {
  openChat([
    bash('grep', 'Finding refunds', ran({ exitCode: 1, stdout: '' })),
    bash('dump', 'Printing the log', ran({ truncated: true })),
  ])

  const shown = await openPanel()

  const [grep, dump] = within(shown)
    .getAllByRole('listitem')
    .filter((item) => item.hasAttribute('data-bunker-step'))
  expect(grep).toHaveTextContent('No output')
  expect(grep).toHaveTextContent('exit 1')
  expect(grep).not.toHaveTextContent('did not finish')
  expect(grep).not.toHaveTextContent('Output was shortened')
  expect(dump).toHaveTextContent('Output was shortened')
  expect(dump).not.toHaveTextContent('exit')
})

it('says why a step failed', async () => {
  openChat([
    bash('lost', 'Charting revenue', {
      error: 'The connection was lost.',
      code: 'BUNKER_CALL_INTERRUPTED',
    }),
  ])

  const shown = await openPanel()

  expect(within(shown).getByLabelText('Code block, bash')).toHaveTextContent(
    `${SCRIPT} # lost`,
  )
  expect(
    within(shown).getByText('The connection was lost while this ran'),
  ).toBeInTheDocument()
  expect(within(shown).queryByRole('region', { name: 'Output' })).toBeNull()
})

it('expands a group that also thought, offers its Bunker panel beside the row, and opens the panel at a step', async () => {
  openChat([
    { id: 'think', type: 'thinking', content: 'Count them.', complete: true },
    bash('count', 'Counting rows', ran()),
    bash('sum', 'Adding the totals', ran()),
  ])
  await screen.findByText('There are 41 rows.')

  const group = screen.getByRole('button', {
    name: 'Thought and worked in a Tinfoil Bunker',
  })
  fireEvent.click(group)
  expect(group).toHaveAttribute('aria-expanded', 'true')
  expect(screen.queryByRole('region', { name: 'Tinfoil Bunker' })).toBeNull()

  fireEvent.click(
    screen.getByRole('button', { name: 'Finished working Adding the totals' }),
  )
  const steps = within(panel()).getAllByRole('heading', { level: 3 })
  expect(steps[1]).toHaveTextContent('Adding the totals')
  expect(steps[1]).toHaveFocus()

  fireEvent.click(
    within(panel()).getByRole('button', { name: 'Close Tinfoil Bunker' }),
  )
  const offer = screen.getByRole('button', {
    name: 'View the work in the Tinfoil Bunker',
  })
  expect(offer).toHaveAttribute('aria-expanded', 'false')
  offer.focus()
  fireEvent.click(offer)
  expect(offer).toHaveAttribute('aria-expanded', 'true')
  const first = within(panel()).getAllByRole('heading', { level: 3 })[0]
  expect(first).toHaveFocus()

  fireEvent.keyDown(first, { key: 'Escape' })
  expect(offer).toHaveAttribute('aria-expanded', 'false')
  expect(offer).toHaveFocus()
})

it('folds narration between Bunker steps into the work chevron while keeping View work focused on Bunker steps', async () => {
  openChat([
    bash('count', 'Counting rows', ran()),
    {
      id: 'mid',
      type: 'content',
      content: 'Rows counted. Saving the chart now.',
    },
    exported,
  ])
  await screen.findByText('There are 41 rows.')

  const group = screen.getByRole('button', {
    name: 'Worked in a Tinfoil Bunker',
  })
  const details = document.getElementById(
    group.getAttribute('aria-controls') ?? '',
  ) as HTMLElement
  expect(details).toHaveAttribute('inert')
  expect(
    within(details).getByText('Rows counted. Saving the chart now.'),
  ).toBeInTheDocument()

  fireEvent.click(group)
  expect(details).not.toHaveAttribute('inert')
  expect(screen.queryByRole('region', { name: 'Tinfoil Bunker' })).toBeNull()

  fireEvent.click(
    screen.getByRole('button', { name: 'View the work in the Tinfoil Bunker' }),
  )
  const shown = panel()
  expect(
    within(shown)
      .getAllByRole('heading', { level: 3 })
      .map((step) => step.textContent),
  ).toEqual(['Counting rows', 'Saving the chart'])
  expect(shown).not.toHaveTextContent('Rows counted. Saving the chart now.')
})

it('closes a chat’s Bunker panel when another chat opens, so it is closed on coming back', () => {
  const step = {
    type: 'bunker_step',
    id: 'count',
    tool: 'remote_bash',
    status: 'completed',
  }
  const messages = [{ id: 'a1', role: 'assistant', timeline: [step] }] as never
  const { result, rerender } = renderHook(
    ({ chatId }) => useBunkerPanelState(chatId, messages, () => {}),
    { initialProps: { chatId: CHAT_ID } },
  )
  act(() => result.current.context.open('count'))
  expect(result.current.isOpen).toBe(true)

  rerender({ chatId: 'other-chat' })
  expect(result.current.isOpen).toBe(false)
  rerender({ chatId: CHAT_ID })
  expect(result.current.isOpen).toBe(false)
})

it('notes when the Bunker was last verified when the steps say', async () => {
  const verifiedAt = new Date(Date.now() - 5 * 60_000).toISOString()
  openChat([
    bash('count', 'Counting rows', ran(), {
      bunker: { configDigest: DIGEST, verifiedAt },
    }),
  ])

  const shown = await openPanel()

  expect(within(shown).getByText('5m ago').closest('span')).toHaveTextContent(
    'Verified 5m ago',
  )
  expect(shown).not.toHaveTextContent('sha256')
})

it('notes no verification when the steps name none', async () => {
  openChat([bash('count', 'Counting rows', ran())])

  const shown = await openPanel()

  expect(
    within(shown).getByRole('link', {
      name: 'Read more about how Tinfoil Bunkers are secured',
    }),
  ).toBeInTheDocument()
  expect(shown).not.toHaveTextContent(/Verified \d/)
})

it('shows inspected image and published artifact steps in the Bunker panel', async () => {
  openChat([
    {
      id: 'view',
      type: 'tool_call',
      toolCallId: 'view',
      name: 'bunker_view_image',
      arguments: JSON.stringify({
        path: 'plots/chart.png',
        summary: 'Checking the revenue chart',
      }),
      result: JSON.stringify({
        path: 'plots/chart.png',
        fileName: 'chart.png',
        size: 2048,
        width: 800,
        height: 600,
        tiles: 1,
      }),
      complete: true,
    },
    {
      id: 'pub',
      type: 'tool_call',
      toolCallId: 'pub',
      name: 'bunker_publish_artifact',
      arguments: JSON.stringify({
        path: 'dashboard.html',
        title: 'Q4 Dashboard',
        kind: 'html',
        summary: 'Publishing Q4 dashboard',
      }),
      result: JSON.stringify({
        artifactId: 'abcdef0123456789',
        title: 'Q4 Dashboard',
        kind: 'html',
        path: 'dashboard.html',
        size: 4096,
      }),
      complete: true,
    },
  ])

  const shown = await openPanel()

  expect(within(shown).getByText('Inspected chart.png')).toBeInTheDocument()
  expect(within(shown).getByText('800×600 · 2.0 KB')).toBeInTheDocument()
  expect(within(shown).getByText('Published Q4 Dashboard')).toBeInTheDocument()
  expect(within(shown).getByText('html · 4.0 KB')).toBeInTheDocument()
})

// Sends a message whose reply works in the Bunker until its time runs out.
async function runOutOfTime({
  research = false,
  code = 'RUN_TIMEOUT',
  kind = 'bunker',
  title = 'This job reached the 45-minute limit',
  session,
}: {
  research?: boolean
  code?: 'RUN_TIMEOUT' | 'MAX_TURNS'
  kind?: 'bunker' | null
  title?: string
  session?: Session
} = {}) {
  openChat([], undefined, session)
  await screen.findByText('There are 41 rows.')
  client.events.mockImplementationOnce(async function* () {
    const frames: Frame['event'][] = [
      {
        type: 'RUN_STARTED',
        threadId: CHAT_ID,
        runId: 'run-long',
        instance: 'instance-1',
      },
      {
        type: 'MESSAGES_SNAPSHOT',
        messages: [
          {
            id: 'u2',
            role: 'user',
            createdAt: '2026-10-22T12:01:00Z',
            content: 'Run the simulation',
            ...(research ? { research: { version: 2 } } : {}),
          },
        ],
        hasOlder: false,
      },
      {
        type: 'TOOL_CALL_START',
        toolCallId: 'simulate',
        toolCallName: 'remote_bash',
        parentMessageId: 'a2',
      },
      {
        type: 'TOOL_CALL_ARGS',
        toolCallId: 'simulate',
        delta: JSON.stringify({
          script: 'python simulate.py',
          summary: 'Running the simulation',
        }),
      },
      { type: 'TOOL_CALL_END', toolCallId: 'simulate' },
      {
        type: 'RUN_ERROR',
        threadId: CHAT_ID,
        runId: 'run-long',
        code,
        ...(!research
          ? {
              ...(kind ? { kind } : {}),
              action: 'stop',
              message: title,
              ...(kind
                ? {
                    display: {
                      title,
                      suggestion:
                        'Files made so far are still in this chat, so you can ask Chat to continue.',
                    },
                  }
                : {}),
              metadata: {
                messages: [{ id: 'a2', isError: true, isInterrupted: true }],
              },
            }
          : {
              message: 'The reply ran out of time',
              action: 'retry',
            }),
      },
    ]
    for (const [id, event] of frames.entries()) yield { id, event }
  })
  const input = screen.getByRole('textbox', { name: /message/i })
  fireEvent.change(input, { target: { value: 'Run the simulation' } })
  fireEvent.submit(input.closest('form')!)
  return screen.findByRole('alert')
}

it('shows the harness Bunker timeout inline under the reply without a retry button or banner', async () => {
  const alert = await runOutOfTime({
    session: {
      ...testSession,
      bunker: {
        runTimeoutSeconds: 2700,
        commandTimeoutSeconds: 300,
        maxFileBytes: 50 * 1024 * 1024,
        maxExportBytes: 50 * 1024 * 1024,
        dedicatedUrl: 'https://tinfoil.sh/bunkers',
      },
    },
  })
  expect(alert).toHaveTextContent('This job reached the 45-minute limit.')
  expect(alert).toHaveTextContent('you can ask Chat to continue')
  expect(
    within(alert).getByRole('link', { name: 'a Bunker of your own' }),
  ).toHaveAttribute('href', 'https://tinfoil.sh/bunkers')
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  expect(screen.queryByText('Something went wrong')).toBeNull()
})

it('leaves the Bunker timeout notice off a deep research that ran out of time', async () => {
  const alert = await runOutOfTime({ research: true })
  expect(alert).not.toHaveTextContent('45-minute limit')
  expect(alert).not.toHaveTextContent('a Bunker of your own')
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
})

it('shows the Bunker step-limit MAX_TURNS notice inline under the reply without a retry button', async () => {
  const alert = await runOutOfTime({
    code: 'MAX_TURNS',
    title: 'This job reached the step limit',
    session: {
      ...testSession,
      bunker: {
        runTimeoutSeconds: 1800,
        commandTimeoutSeconds: 300,
        maxFileBytes: 50 * 1024 * 1024,
        maxExportBytes: 50 * 1024 * 1024,
        dedicatedUrl: 'https://tinfoil.sh/bunkers',
      },
    },
  })
  expect(alert).toHaveTextContent('This job reached the step limit.')
  expect(alert).toHaveTextContent('you can ask Chat to continue')
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
})

it('falls back to the inline Bunker step-limit notice for unkinded MAX_TURNS on a Bunker reply', async () => {
  const alert = await runOutOfTime({
    code: 'MAX_TURNS',
    kind: null,
    title: 'This reply took too many steps',
  })
  expect(alert).toHaveTextContent('This job reached the step limit.')
  expect(alert).toHaveTextContent('you can ask Chat to continue')
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
})

it('sends a live note without replacing the running Bunker reply or its earlier steps', async () => {
  openChat([], undefined, {
    ...testSession,
    features: {
      ...testSession.features,
      bunker: true,
      bunkerManagedKeys: true,
      bunkerSteer: true,
    },
  })
  await screen.findByText('There are 41 rows.')
  const note = 'Just use a simple cartoon hat and export'
  let finishStep!: () => void
  const stepRunning = new Promise<void>((resolve) => {
    finishStep = resolve
  })
  let releaseAnswer!: () => void
  const holdAnswer = new Promise<void>((resolve) => {
    releaseAnswer = resolve
  })
  let releaseEnd!: () => void
  const holdEnd = new Promise<void>((resolve) => {
    releaseEnd = resolve
  })
  const basePost = client.post.getMockImplementation()
  client.post.mockImplementation(
    async (path: string, body: unknown, signal?: AbortSignal) => {
      if (path === '/v1/threads/steer')
        return { accepted: true, toolCallId: 'steer-1' }
      if (basePost) return basePost(path, body, signal)
      throw new Error(`Unexpected POST ${path}`)
    },
  )
  client.events.mockImplementationOnce(async function* () {
    const opening: Frame['event'][] = [
      {
        type: 'RUN_STARTED',
        threadId: CHAT_ID,
        runId: 'run-steer-bunker',
        instance: 'instance-1',
      },
      {
        type: 'MESSAGES_SNAPSHOT',
        messages: [
          {
            id: 'u2',
            role: 'user',
            createdAt: '2026-10-22T12:01:00Z',
            content: 'Add a hat to the photo',
          },
        ],
        hasOlder: false,
      },
      {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: 'a2',
        role: 'assistant',
        delta: 'Opening the photo to add a hat.',
      },
      {
        type: 'REASONING_MESSAGE_CHUNK',
        messageId: 'a2-reasoning',
        delta: 'Original work summary.',
      },
      {
        type: 'TOOL_CALL_START',
        toolCallId: 'step-1',
        toolCallName: 'remote_bash',
        parentMessageId: 'a2',
      },
      {
        type: 'TOOL_CALL_ARGS',
        toolCallId: 'step-1',
        delta: JSON.stringify({ script: 'echo 1', summary: 'Drawing outline' }),
      },
      { type: 'TOOL_CALL_END', toolCallId: 'step-1' },
      {
        type: 'TOOL_CALL_RESULT',
        messageId: 'res-1',
        toolCallId: 'step-1',
        role: 'tool',
        content: JSON.stringify({ exitCode: 0, stdout: '1\n', stderr: '' }),
      },
      {
        type: 'TOOL_CALL_START',
        toolCallId: 'step-2',
        toolCallName: 'remote_bash',
        parentMessageId: 'a2',
      },
      {
        type: 'TOOL_CALL_ARGS',
        toolCallId: 'step-2',
        delta: JSON.stringify({ script: 'echo 2', summary: 'Refining curves' }),
      },
      { type: 'TOOL_CALL_END', toolCallId: 'step-2' },
    ]
    let seq = 0
    for (const event of opening) yield { id: seq++, event }
    await holdAnswer
    yield {
      id: seq++,
      event: {
        type: 'TOOL_CALL_RESULT',
        messageId: 'res-2',
        toolCallId: 'step-2',
        role: 'tool',
        content: JSON.stringify({ exitCode: 0, stdout: '2\n', stderr: '' }),
      },
    }
    const continued: Frame['event'][] = [
      {
        type: 'TOOL_CALL_START',
        toolCallId: 'steer-1',
        toolCallName: 'research_steer',
        parentMessageId: 'a2',
      },
      {
        type: 'TOOL_CALL_ARGS',
        toolCallId: 'steer-1',
        delta: JSON.stringify({ content: note }),
      },
      { type: 'TOOL_CALL_END', toolCallId: 'steer-1' },
      {
        type: 'TOOL_CALL_RESULT',
        messageId: 'steered',
        toolCallId: 'steer-1',
        role: 'tool',
        content: JSON.stringify({ status: 'applied' }),
      },
      {
        type: 'TOOL_CALL_START',
        toolCallId: 'step-3',
        toolCallName: 'remote_bash',
        parentMessageId: 'a2',
      },
      {
        type: 'TOOL_CALL_ARGS',
        toolCallId: 'step-3',
        delta: JSON.stringify({
          script: 'echo 3',
          summary: 'Drawing cartoon hat',
        }),
      },
      { type: 'TOOL_CALL_END', toolCallId: 'step-3' },
      {
        type: 'TOOL_CALL_RESULT',
        messageId: 'res-3',
        toolCallId: 'step-3',
        role: 'tool',
        content: JSON.stringify({ exitCode: 0, stdout: '3\n', stderr: '' }),
      },
    ]
    for (const event of continued) {
      if (event.type === 'TOOL_CALL_RESULT' && event.toolCallId === 'step-3')
        await stepRunning
      yield { id: seq++, event }
    }
    yield {
      id: seq++,
      event: {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: 'a2',
        role: 'assistant',
        delta: 'Switched to a simple cartoon hat.',
      },
    }
    await holdEnd
    yield {
      id: seq++,
      event: {
        type: 'RUN_FINISHED',
        threadId: CHAT_ID,
        runId: 'run-steer-bunker',
        metadata: { messages: [{ id: 'a2' }] },
      },
    }
  })

  const input = screen.getByRole('textbox', { name: /message/i })
  const placeholder = input.getAttribute('placeholder')
  fireEvent.change(input, { target: { value: 'Add a hat to the photo' } })
  fireEvent.submit(input.closest('form')!)

  expect(await screen.findByText(/2 steps/)).toBeInTheDocument()
  expect(input.getAttribute('placeholder')).toBe(placeholder)
  fireEvent.click(screen.getByText(/2 steps/))
  const thought = screen.getByRole('button', { name: /^Thought$/ })
  fireEvent.click(thought)
  expect(await screen.findByText('Original work summary.')).toBeInTheDocument()
  fireEvent.click(
    screen.getByRole('button', { name: 'View the work in the Tinfoil Bunker' }),
  )
  expect(
    await within(panel()).findByRole('heading', { name: 'Drawing outline' }),
  ).toBeInTheDocument()

  client.upload.mockRejectedValueOnce(
    new HarnessError(
      {
        code: 'ATTACHMENT_UNSUPPORTED',
        action: 'revise',
        message: 'Unreadable file',
      },
      415,
    ),
  )
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files: [new File(['invalid'], 'notes.txt')] },
  })
  await screen.findByText('Unsupported format')
  fireEvent.change(input, { target: { value: note } })
  expect(screen.queryByRole('button', { name: 'Steer Bunker' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))

  const steerCalls = () =>
    client.post.mock.calls.filter(([path]) => path === '/v1/threads/steer')
  await waitFor(() => expect(steerCalls()).toHaveLength(1))
  expect(steerCalls()[0]).toEqual([
    '/v1/threads/steer',
    {
      key: KEY,
      threadId: CHAT_ID,
      runId: 'run-steer-bunker',
      clientRequestId: expect.any(String),
      content: 'Just use a simple cartoon hat and export',
    },
    expect.any(AbortSignal),
  ])
  await waitFor(() => expect(input).toHaveValue(''))
  expect(screen.queryByRole('button', { name: 'Remove notes.txt' })).toBeNull()
  expect(screen.getByText(note)).toBeVisible()
  expect(screen.getByText(/Waiting for next step/)).toBeVisible()
  expect(thought).toHaveAttribute('aria-expanded', 'true')
  expect(
    within(panel()).getByRole('heading', { name: 'Refining curves' }),
  ).toBeInTheDocument()

  await act(async () => {
    releaseAnswer()
  })
  expect(await screen.findByText(/3 steps/)).toBeVisible()
  expect(await screen.findByText('Steering')).toBeVisible()
  expect(screen.getAllByText(note)).toHaveLength(1)
  expect(screen.queryByText(/Waiting for next step/)).toBeNull()
  expect(screen.getByText('Original work summary.')).toBeInTheDocument()
  expect(thought).toHaveAttribute('aria-expanded', 'true')
  expect(
    within(panel()).getByRole('heading', { name: 'Drawing outline' }),
  ).toBeInTheDocument()
  expect(
    within(panel()).getByRole('heading', { name: 'Drawing cartoon hat' }),
  ).toBeInTheDocument()
  await act(async () => {
    finishStep()
    releaseEnd()
  })
  expect(
    await screen.findByText('Switched to a simple cartoon hat.'),
  ).toBeInTheDocument()
  await waitFor(() => expect(screen.queryByText(/3 steps/)).toBeNull())
  expect(screen.getAllByText(note)).toHaveLength(1)
  const bubble = screen.getByRole('group', { name: 'Your steering message' })
  expect(within(bubble).getByText(note)).toBeVisible()
  expect(within(bubble).queryByRole('button')).toBeNull()
  expect(client.events.mock.calls.map(([route]) => route)).toEqual([
    '/v1/threads/turn',
  ])
  expect(
    client.post.mock.calls.some(
      ([path]) =>
        path === '/v1/threads/cancel' || path === '/v1/threads/queue/send',
    ),
  ).toBe(false)
})

it('shows an inline Bunker error notice without a toast when a late steer fails after answer text starts', async () => {
  const { result: toastState } = renderHook(() => useToast())
  act(() => {
    toastState.current.dismiss()
  })
  openChat([], undefined, {
    ...testSession,
    features: {
      ...testSession.features,
      bunker: true,
      bunkerManagedKeys: true,
      bunkerSteer: true,
    },
  })
  await screen.findByText('There are 41 rows.')
  let releaseAnswer!: () => void
  const holdAnswer = new Promise<void>((resolve) => {
    releaseAnswer = resolve
  })
  let releaseEnd!: () => void
  const holdEnd = new Promise<void>((resolve) => {
    releaseEnd = resolve
  })
  let rejectSteer!: (cause: unknown) => void
  const steerPromise = new Promise<never>((_, reject) => {
    rejectSteer = reject
  })
  const basePost = client.post.getMockImplementation()
  client.post.mockImplementation(
    async (path: string, body: unknown, signal?: AbortSignal) => {
      if (path === '/v1/threads/steer') return steerPromise
      if (basePost) return basePost(path, body, signal)
      throw new Error(`Unexpected POST ${path}`)
    },
  )
  client.events.mockImplementationOnce(async function* () {
    const opening: Frame['event'][] = [
      {
        type: 'RUN_STARTED',
        threadId: CHAT_ID,
        runId: 'run-steer-fail',
        instance: 'instance-1',
      },
      {
        type: 'MESSAGES_SNAPSHOT',
        messages: [
          {
            id: 'u2',
            role: 'user',
            createdAt: '2026-10-22T12:01:00Z',
            content: 'Edit image',
          },
        ],
        hasOlder: false,
      },
      {
        type: 'TOOL_CALL_START',
        toolCallId: 'step-1',
        toolCallName: 'remote_bash',
        parentMessageId: 'a2',
      },
      {
        type: 'TOOL_CALL_ARGS',
        toolCallId: 'step-1',
        delta: JSON.stringify({ script: 'echo 1', summary: 'Running' }),
      },
      { type: 'TOOL_CALL_END', toolCallId: 'step-1' },
    ]
    let seq = 0
    for (const event of opening) yield { id: seq++, event }
    await holdAnswer
    yield {
      id: seq++,
      event: {
        type: 'TOOL_CALL_RESULT',
        messageId: 'res-1',
        toolCallId: 'step-1',
        role: 'tool',
        content: JSON.stringify({ exitCode: 0, stdout: '1\n', stderr: '' }),
      },
    }
    yield {
      id: seq++,
      event: {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: 'a2',
        role: 'assistant',
        delta: 'All done.',
      },
    }
    await holdEnd
    yield {
      id: seq++,
      event: {
        type: 'RUN_FINISHED',
        threadId: CHAT_ID,
        runId: 'run-steer-fail',
        metadata: { messages: [{ id: 'a2' }] },
      },
    }
  })

  const input = screen.getByRole('textbox', { name: /message/i })
  fireEvent.change(input, { target: { value: 'Edit image' } })
  fireEvent.submit(input.closest('form')!)

  await screen.findByText('Running')
  fireEvent.change(input, { target: { value: 'Make it blue' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  await screen.findByText('Sending steering message…')
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(
    client.post.mock.calls.filter(([path]) => path === '/v1/threads/steer'),
  ).toHaveLength(1)

  // Transition the run into trailing answer text so steerKind becomes null before steer rejects.
  await act(async () => {
    releaseAnswer()
  })
  await waitFor(() =>
    expect(
      screen.getByRole('main', { name: 'Conversation' }),
    ).toHaveTextContent('All done.'),
  )

  await act(async () => {
    rejectSteer(
      new HarnessError(
        {
          code: 'RUN_IN_FLIGHT',
          action: 'stop',
          message: 'This reply is already finishing',
        },
        409,
      ),
    )
  })

  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('Could not steer Bunker')
  expect(alert).toHaveTextContent('This reply is already finishing')
  expect(input).toHaveValue('Make it blue')
  expect(toastState.current.toasts.filter((item) => item.open)).toEqual([])

  fireEvent.click(
    screen.getByRole('button', { name: 'Dismiss steering error' }),
  )
  expect(screen.queryByText('Could not steer Bunker')).toBeNull()

  await act(async () => {
    releaseEnd()
  })
})
