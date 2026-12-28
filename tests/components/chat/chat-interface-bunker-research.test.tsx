import { ChatInterface } from '@/components/chat/chat-interface'
import { ProjectProvider } from '@/components/project/project-provider'
import { HarnessError } from '@/services/harness/sse'
import type {
  Frame,
  MessageAttachment,
  Session,
  Turn,
} from '@/services/harness/types'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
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

const CHAT_ID = '8233746419000_1c4e7a52-9a2b-4f7e-8d1a-5b6c7d8e9f99'
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const BUNKER_RESEARCH_SESSION: Session = {
  ...testSession,
  widgets: ['render_artifact_preview', 'render_questions'],
  features: {
    ...testSession.features,
    research: true,
    researchSteer: true,
    bunker: true,
    bunkerManagedKeys: true,
    artifacts: true,
    artifactVersions: true,
  },
}

const EXPORTED_CSV: MessageAttachment = {
  id: 'att_stations_csv',
  kind: 'document',
  fileName: 'maine-stations.csv',
  mimeType: 'text/csv',
  size: 1024,
  hasOriginal: true,
}

beforeEach(() => {
  vi.stubGlobal('innerWidth', 1440)
  chatPage.auth = { isLoaded: true, isSignedIn: true, userId: 'alice' }
  chatPage.premium = true
  chatPage.router.pathname = `/chat/${CHAT_ID}`
  chatPage.router.query = { slug: [CHAT_ID] }
  chatPage.router.asPath = `/chat/${CHAT_ID}`
  chatPage.router.replace.mockReset().mockResolvedValue(true)
  chatPage.router.push.mockReset().mockResolvedValue(true)
  refuseFetch()
})

describe('Bunker deep research in ChatInterface', () => {
  it('steers an active research run, folds all research and Bunker steps into one work box, and keeps the report artifact and exported file outside', async () => {
    signIn({ cloud: true, session: BUNKER_RESEARCH_SESSION })

    let steerOutcome: () => unknown = () => ({ accepted: true })
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/session')
        return structuredClone(BUNKER_RESEARCH_SESSION)
      if (path === '/v1/projects/list')
        return { projects: [], nextCursor: null }
      if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
      if (path === '/v1/artifacts/thread') return { artifacts: [] }
      if (path === '/v1/metadata/favicon')
        return {
          status: 'missing',
          favicon_bytes: '',
          favicon_content_type: '',
        }
      if (path === '/v1/threads/steer') return steerOutcome()
      if (path === '/v1/threads/get') {
        return {
          ...storedThread(CHAT_ID, {
            title: 'Lighthouses',
            messages: [
              {
                id: 'u0',
                role: 'user',
                createdAt: '2026-10-22T12:00:00Z',
                content: 'Ready for coastal research.',
              },
              {
                id: 'a0',
                role: 'assistant',
                createdAt: '2026-10-22T12:00:05Z',
                content: 'Send your topic.',
                timeline: [
                  { id: 'c0', type: 'content', content: 'Send your topic.' },
                ],
              },
            ],
          }),
          titleState: 'generated',
          messageCount: 2,
          hasOlder: false,
        }
      }
      throw new Error(`Unexpected ${path}`)
    })

    let releaseAfterSteer!: () => void
    const steeredGate = new Promise<void>((resolve) => {
      releaseAfterSteer = resolve
    })
    let releaseFinish!: () => void
    const finishGate = new Promise<void>((resolve) => {
      releaseFinish = resolve
    })

    const SECRET_SCRIPT = 'python3 tabulate_beacons.py /workspace/sources'
    const SECRET_STDOUT = '65 active Maine stations tabulated'
    const MID_RUN_COMMENTARY =
      'Assembling report.md and exporting CSV in the Bunker now.'

    client.events.mockImplementationOnce(async function* () {
      const exploration: Frame['event'][] = [
        {
          type: 'RUN_STARTED',
          threadId: CHAT_ID,
          runId: 'run-bunker-res',
          instance: 'instance-bunker-1',
        },
        {
          type: 'MESSAGES_SNAPSHOT',
          messages: [
            {
              id: 'u0',
              role: 'user',
              createdAt: '2026-10-22T12:00:00Z',
              content: 'Ready for coastal research.',
            },
            {
              id: 'a0',
              role: 'assistant',
              createdAt: '2026-10-22T12:00:05Z',
              timeline: [
                { id: 'c0', type: 'content', content: 'Send your topic.' },
              ],
            },
            {
              id: 'u1',
              role: 'user',
              createdAt: '2026-10-22T12:01:00Z',
              content: 'Audit Maine lighthouses.',
              research: { version: 3 },
            },
          ],
          hasOlder: false,
        },
        {
          type: 'REASONING_MESSAGE_CHUNK',
          messageId: 'msg_r1-reasoning',
          delta: 'Decomposing coastal sectors.',
        },
        {
          type: 'TOOL_CALL_START',
          parentMessageId: 'msg_r1',
          toolCallId: 's1',
          toolCallName: 'web_search',
        },
        {
          type: 'TOOL_CALL_ARGS',
          toolCallId: 's1',
          delta: '{"query":"maine lighthouses uscg"}',
        },
        { type: 'TOOL_CALL_END', toolCallId: 's1' },
        {
          type: 'TOOL_CALL_RESULT',
          messageId: 'm_s1',
          toolCallId: 's1',
          role: 'tool',
          content: { results: [] },
          display: {
            query: 'maine lighthouses uscg',
            status: 'completed',
            promptInjection: { status: 'passed', passed: 1 },
            sources: [
              {
                url: 'https://lights.test/maine',
                title: 'Lighthouses of Maine',
                injectionCheck: 'passed',
              },
            ],
          },
        },
        {
          type: 'TOOL_CALL_START',
          parentMessageId: 'msg_r1',
          toolCallId: 'dl1',
          toolCallName: 'web_download',
        },
        {
          type: 'TOOL_CALL_ARGS',
          toolCallId: 'dl1',
          delta: '{"url":"https://uscg.test/light-list-2025.pdf"}',
        },
        { type: 'TOOL_CALL_END', toolCallId: 'dl1' },
        {
          type: 'TOOL_CALL_RESULT',
          messageId: 'm_dl1',
          toolCallId: 'dl1',
          role: 'tool',
          content: {
            url: 'https://uscg.test/light-list-2025.pdf',
            contentType: 'application/pdf',
            sizeBytes: 24576,
          },
          display: {
            url: 'https://uscg.test/light-list-2025.pdf',
            status: 'completed',
            promptInjection: { status: 'passed', passed: 1 },
            sources: [
              {
                url: 'https://uscg.test/light-list-2025.pdf',
                title: 'Downloaded file',
                injectionCheck: 'passed',
              },
            ],
          },
        },
        {
          type: 'TOOL_CALL_START',
          parentMessageId: 'msg_r1',
          toolCallId: 'sub1',
          toolCallName: 'research_subtopics',
        },
        {
          type: 'TOOL_CALL_ARGS',
          toolCallId: 'sub1',
          delta: JSON.stringify({
            tasks: [
              {
                id: 'north',
                title: 'Northern Maine sector',
                question: 'Verify northern beacons.',
              },
              {
                id: 'south',
                title: 'Southern Maine sector',
                question: 'Verify southern beacons.',
              },
            ],
          }),
        },
        { type: 'TOOL_CALL_END', toolCallId: 'sub1' },
        {
          type: 'ACTIVITY_SNAPSHOT',
          messageId: 'act_sub1',
          activityType: 'TOOL',
          content: {
            toolCallId: 'sub1',
            tool: 'research_subtopics',
            progress: 0,
            output: [],
          },
        },
        {
          type: 'ACTIVITY_DELTA',
          messageId: 'act_sub1',
          activityType: 'TOOL',
          patch: [
            { op: 'replace', path: '/progress', value: 0.5 },
            {
              op: 'add',
              path: '/output/-',
              value: '[Northern Maine sector] Searching: Quoddy Head Light',
            },
          ],
        },
      ]

      let frameId = 0
      for (const event of exploration) yield { id: frameId++, event }

      await steeredGate

      const conclusion: Frame['event'][] = [
        {
          type: 'TOOL_CALL_RESULT',
          messageId: 'm_sub1',
          toolCallId: 'sub1',
          role: 'tool',
          content: {
            tasks: [
              {
                id: 'north',
                title: 'Northern Maine sector',
                status: 'completed',
                searches: 2,
                pagesRead: 3,
                commandsRun: 1,
              },
              {
                id: 'south',
                title: 'Southern Maine sector',
                status: 'completed',
                searches: 2,
                pagesRead: 4,
              },
            ],
          },
        },
        {
          type: 'TOOL_CALL_START',
          parentMessageId: 'msg_r1',
          toolCallId: 'steer_1',
          toolCallName: 'research_steer',
        },
        {
          type: 'TOOL_CALL_ARGS',
          toolCallId: 'steer_1',
          delta: JSON.stringify({
            content: 'Include post-2024 decommissioning records',
          }),
        },
        { type: 'TOOL_CALL_END', toolCallId: 'steer_1' },
        {
          type: 'TOOL_CALL_RESULT',
          messageId: 'm_steer_1',
          toolCallId: 'steer_1',
          role: 'tool',
          content: { status: 'applied' },
        },
        {
          type: 'TOOL_CALL_START',
          parentMessageId: 'msg_r1',
          toolCallId: 'bash_1',
          toolCallName: 'remote_bash',
        },
        {
          type: 'TOOL_CALL_ARGS',
          toolCallId: 'bash_1',
          delta: JSON.stringify({
            script: SECRET_SCRIPT,
            summary: 'Tabulating Maine stations from USCG Light List PDF',
          }),
        },
        { type: 'TOOL_CALL_END', toolCallId: 'bash_1' },
        {
          type: 'TOOL_CALL_RESULT',
          messageId: 'm_bash_1',
          toolCallId: 'bash_1',
          role: 'tool',
          content: {
            exitCode: 0,
            stdout: SECRET_STDOUT,
            stderr: '',
            truncated: false,
          },
        },
        {
          type: 'TOOL_CALL_START',
          parentMessageId: 'msg_r1',
          toolCallId: 'view_1',
          toolCallName: 'bunker_view_image',
        },
        {
          type: 'TOOL_CALL_ARGS',
          toolCallId: 'view_1',
          delta: JSON.stringify({
            path: 'plots/coast.png',
            summary: 'Checking rendered coastal map',
          }),
        },
        { type: 'TOOL_CALL_END', toolCallId: 'view_1' },
        {
          type: 'TOOL_CALL_RESULT',
          messageId: 'm_view_1',
          toolCallId: 'view_1',
          role: 'tool',
          content: {
            fileName: 'coast.png',
            width: 1200,
            height: 800,
            size: 4096,
          },
        },
        {
          type: 'TEXT_MESSAGE_CHUNK',
          messageId: 'msg_r1',
          role: 'assistant',
          delta: MID_RUN_COMMENTARY,
        },
        {
          type: 'TOOL_CALL_START',
          parentMessageId: 'msg_r1',
          toolCallId: 'pub_1',
          toolCallName: 'bunker_publish_artifact',
        },
        {
          type: 'TOOL_CALL_ARGS',
          toolCallId: 'pub_1',
          delta: JSON.stringify({
            path: 'report.md',
            title: 'Maine Lighthouses Audit',
            kind: 'markdown',
            summary: 'Publishing verified Markdown report',
          }),
        },
        { type: 'TOOL_CALL_END', toolCallId: 'pub_1' },
        {
          type: 'TOOL_CALL_RESULT',
          messageId: 'm_pub_1',
          toolCallId: 'pub_1',
          role: 'tool',
          content: {
            artifactId: 'art_maine_report',
            title: 'Maine Lighthouses Audit',
            kind: 'markdown',
            size: 5120,
          },
        },
        {
          type: 'TOOL_CALL_START',
          parentMessageId: 'msg_r1',
          toolCallId: 'art_preview_1',
          toolCallName: 'render_artifact_preview',
        },
        {
          type: 'TOOL_CALL_ARGS',
          toolCallId: 'art_preview_1',
          delta: JSON.stringify({
            artifactId: 'art_maine_report',
            title: 'Maine Lighthouses Audit',
            source: {
              type: 'markdown',
              markdown:
                '# Maine Lighthouses Audit\n65 active stations [Lighthouses of Maine](https://lights.test/maine).',
            },
          }),
        },
        { type: 'TOOL_CALL_END', toolCallId: 'art_preview_1' },
        {
          type: 'TOOL_CALL_RESULT',
          messageId: 'm_art_1',
          toolCallId: 'art_preview_1',
          role: 'tool',
          content: {
            status: 'rendered',
            artifactId: 'art_maine_report',
            version: 1,
          },
        },
        {
          type: 'TOOL_CALL_START',
          parentMessageId: 'msg_r1',
          toolCallId: 'exp_1',
          toolCallName: 'bunker_export',
        },
        {
          type: 'TOOL_CALL_ARGS',
          toolCallId: 'exp_1',
          delta: JSON.stringify({
            path: 'maine-stations.csv',
            summary: 'Exporting station ledger CSV',
          }),
        },
        { type: 'TOOL_CALL_END', toolCallId: 'exp_1' },
        {
          type: 'TOOL_CALL_RESULT',
          messageId: 'm_exp_1',
          toolCallId: 'exp_1',
          role: 'tool',
          content: {
            attachmentId: EXPORTED_CSV.id,
            fileName: EXPORTED_CSV.fileName,
            size: EXPORTED_CSV.size,
          },
          metadata: { attachment: EXPORTED_CSV },
        },
        {
          type: 'REASONING_MESSAGE_CHUNK',
          messageId: 'msg_r1-reasoning',
          delta: 'Summarizing key findings after publishing the report.',
        },
        {
          type: 'TEXT_MESSAGE_CHUNK',
          messageId: 'msg_r1',
          role: 'assistant',
          delta:
            'Maine operates 65 active lighthouses [Lighthouses of Maine](https://lights.test/maine). The full report and CSV are attached.',
        },
      ]

      for (const event of conclusion) yield { id: frameId++, event }
      await finishGate
      yield {
        id: frameId++,
        event: {
          type: 'RUN_FINISHED',
          threadId: CHAT_ID,
          runId: 'run-bunker-res',
          metadata: {
            messages: [{ id: 'msg_r1', research: { version: 3 } }],
          },
        },
      }
    })

    render(
      <ProjectProvider>
        <ChatInterface suppressIntroModals initialChatId={CHAT_ID} />
      </ProjectProvider>,
    )

    await screen.findByText('Send your topic.')
    expect(screen.queryByRole('button', { name: 'Steer research' })).toBeNull()

    // Turn on Deep research in the "+" menu and submit the stored research turn.
    fireEvent.click(screen.getByRole('button', { name: 'Input options' }))
    fireEvent.click(
      screen.getByRole('menuitemcheckbox', { name: /Deep research/i }),
    )
    const activeComposer = () =>
      screen.getByRole('textbox', { name: 'Message' })
    fireEvent.change(activeComposer(), {
      target: { value: 'Audit Maine lighthouses.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(client.events).toHaveBeenCalledOnce())
    const sentTurn = client.events.mock.calls[0][1] as Turn
    expect(sentTurn).toMatchObject({
      key: KEY,
      bunker: true,
      threadId: CHAT_ID,
      content: 'Audit Maine lighthouses.',
      options: expect.objectContaining({ research: true }),
    })

    // Live subtopic progress note from ACTIVITY_DELTA shows in the active work header.
    const liveHeaders = await screen.findAllByRole('button', {
      name: /Researching 2 subtopics.*\[Northern Maine sector\] Searching: Quoddy Head Light/,
    })
    expect(liveHeaders[0].closest('[inert]')).toBeNull()
    expect(activeComposer()).toHaveAttribute(
      'placeholder',
      'Steer research or reply...',
    )

    // First test a refused steer (e.g. transient conflict/in-flight) keeps the draft intact.
    steerOutcome = () => {
      throw new HarnessError(
        {
          code: 'RUN_IN_FLIGHT',
          action: 'stop',
          message: 'This research is already finishing its report',
        },
        409,
      )
    }
    fireEvent.change(activeComposer(), {
      target: { value: 'Include post-2024 decommissioning records' },
    })
    fireEvent.click(
      await screen.findByRole('button', { name: 'Steer research' }),
    )
    const steerCalls = () =>
      client.post.mock.calls.filter(([path]) => path === '/v1/threads/steer')
    await waitFor(() => expect(steerCalls()).toHaveLength(1))
    expect(activeComposer()).toHaveValue(
      'Include post-2024 decommissioning records',
    )

    // Now allow the live steer and verify payload + draft clear.
    steerOutcome = () => ({ accepted: true })
    fireEvent.click(screen.getByRole('button', { name: 'Steer research' }))
    await waitFor(() => expect(steerCalls()).toHaveLength(2))
    expect(steerCalls()[1]).toEqual([
      '/v1/threads/steer',
      {
        key: KEY,
        threadId: CHAT_ID,
        runId: 'run-bunker-res',
        clientRequestId: expect.stringMatching(UUID_PATTERN),
        content: 'Include post-2024 decommissioning records',
      },
      expect.any(AbortSignal),
    ])
    await waitFor(() => expect(activeComposer()).toHaveValue(''))

    // Release the rest of the research run through report publication and export.
    await act(async () => {
      releaseAfterSteer()
      releaseFinish()
    })

    const main = screen.getByRole('main', { name: 'Conversation' })
    await within(main).findByText(/Maine operates 65 active lighthouses/)
    // Steering closes once the report phase finishes.
    expect(screen.queryByRole('button', { name: 'Steer research' })).toBeNull()

    // Exactly ONE collapsed research work header exists (not split around render_artifact_preview).
    const researchHeaders = screen.getAllByRole('button', {
      name: /^Researched with /,
    })
    expect(researchHeaders).toHaveLength(1)
    expect(researchHeaders[0]).toHaveAccessibleName(
      'Researched with 5 searches, read 7 links, and downloaded a file',
    )

    // Mid-run commentary remains folded inside the collapsed trace (not leaked to main prose or screen-reader announcer), and Bunker scripts/stdout stay hidden.
    const workDetails = document.getElementById(
      researchHeaders[0].getAttribute('aria-controls')!,
    ) as HTMLElement
    expect(workDetails).toHaveAttribute('inert')
    expect(screen.getAllByText(MID_RUN_COMMENTARY)).toEqual([
      within(workDetails).getByText(MID_RUN_COMMENTARY),
    ])
    expect(document.body.textContent).not.toContain(SECRET_SCRIPT)
    expect(document.body.textContent).not.toContain(SECRET_STDOUT)

    // Both the report artifact preview card and exported file attachment remain visible outside the collapsed trace.
    const artifactHeading = screen.getByText('Maine Lighthouses Audit')
    expect(workDetails.contains(artifactHeading)).toBe(false)
    const exportedAttachment = screen.getByText('maine-stations.csv')
    expect(workDetails.contains(exportedAttachment)).toBe(false)

    // Expanding the research work box shows web_download, research_subtopics, research_steer, and Bunker steps.
    fireEvent.click(researchHeaders[0])
    expect(workDetails).not.toHaveAttribute('inert')
    expect(
      within(workDetails).getByRole('button', { name: 'Downloaded 1 file' }),
    ).toBeInTheDocument()
    expect(
      within(workDetails).getByRole('button', {
        name: 'Researched 2 subtopics',
      }),
    ).toBeInTheDocument()
    expect(
      within(workDetails).getByText(
        'Include post-2024 decommissioning records',
      ),
    ).toBeInTheDocument()
    expect(
      within(workDetails).getByText(
        'Tabulating Maine stations from USCG Light List PDF',
      ),
    ).toBeInTheDocument()

    // Clicking "View work" opens the Bunker side panel with all 4 Bunker steps and their distinct outcomes.
    fireEvent.click(
      screen.getByRole('button', {
        name: 'View the work in the Tinfoil Bunker',
      }),
    )
    const bunkerRegion = screen.getByRole('region', { name: 'Tinfoil Bunker' })
    // 1. remote_bash step
    expect(
      within(bunkerRegion).getByRole('heading', {
        name: 'Tabulating Maine stations from USCG Light List PDF',
      }),
    ).toBeInTheDocument()
    expect(within(bunkerRegion).getByText(SECRET_SCRIPT)).toBeInTheDocument()
    expect(within(bunkerRegion).getByText(SECRET_STDOUT)).toBeInTheDocument()
    // 2. bunker_view_image step
    expect(
      within(bunkerRegion).getByRole('heading', {
        name: 'Checking rendered coastal map',
      }),
    ).toBeInTheDocument()
    expect(
      within(bunkerRegion).getByText('Inspected coast.png'),
    ).toBeInTheDocument()
    expect(
      within(bunkerRegion).getByText('1200×800 · 4.0 KB'),
    ).toBeInTheDocument()
    // 3. bunker_publish_artifact step
    expect(
      within(bunkerRegion).getByRole('heading', {
        name: 'Publishing verified Markdown report',
      }),
    ).toBeInTheDocument()
    expect(
      within(bunkerRegion).getByText('Published Maine Lighthouses Audit'),
    ).toBeInTheDocument()
    expect(
      within(bunkerRegion).getByText('markdown · 5.0 KB'),
    ).toBeInTheDocument()
    // 4. bunker_export step
    expect(
      within(bunkerRegion).getByRole('heading', {
        name: 'Exporting station ledger CSV',
      }),
    ).toBeInTheDocument()
    expect(
      within(bunkerRegion).getByText('Saved maine-stations.csv'),
    ).toBeInTheDocument()
    expect(within(bunkerRegion).getByText('1.0 KB')).toBeInTheDocument()
  })

  it('does not erase a draft in a newly opened chat when an in-flight steer from the previous chat resolves', async () => {
    const OTHER_CHAT_ID = '8233746419001_2d5f8b63-1b3c-4a8f-9e2b-6c7d8e9f0a11'
    signIn({ cloud: true, session: BUNKER_RESEARCH_SESSION })

    let resolveSteer!: (value: { accepted: true }) => void
    const heldSteer = new Promise<{ accepted: true }>((resolve) => {
      resolveSteer = resolve
    })

    const firstChat = {
      ...storedThread(CHAT_ID, {
        title: 'First research',
        messages: [
          {
            id: 'u0',
            role: 'user',
            createdAt: '2026-10-22T12:00:00Z',
            content: 'Start.',
          },
          {
            id: 'a0',
            role: 'assistant',
            createdAt: '2026-10-22T12:00:05Z',
            content: 'Ready.',
            timeline: [{ id: 'c0', type: 'content', content: 'Ready.' }],
          },
        ],
      }),
      titleState: 'generated' as const,
      messageCount: 2,
      hasOlder: false,
    }
    const secondChat = {
      ...storedThread(OTHER_CHAT_ID, {
        title: 'Second chat',
        messages: [
          {
            id: 'u_other',
            role: 'user',
            createdAt: '2026-10-22T12:05:00Z',
            content: 'Earlier question.',
          },
          {
            id: 'a_other',
            role: 'assistant',
            createdAt: '2026-10-22T12:05:05Z',
            content: 'Second chat ready.',
            timeline: [
              {
                id: 'c_other',
                type: 'content',
                content: 'Second chat ready.',
              },
            ],
          },
        ],
      }),
      titleState: 'generated' as const,
      messageCount: 2,
      hasOlder: false,
    }

    client.post.mockImplementation(async (path: string, body: unknown) => {
      if (path === '/v1/session')
        return structuredClone(BUNKER_RESEARCH_SESSION)
      if (path === '/v1/projects/list')
        return { projects: [], nextCursor: null }
      if (path === '/v1/artifacts/thread') return { artifacts: [] }
      if (path === '/v1/threads/steer') return heldSteer
      if (path === '/v1/threads/list') {
        return {
          threads: [firstChat, secondChat],
          nextCursor: null,
        }
      }
      if (path === '/v1/threads/get') {
        const id = (body as { id?: string })?.id
        if (id === CHAT_ID) return structuredClone(firstChat)
        if (id === OTHER_CHAT_ID) return structuredClone(secondChat)
      }
      throw new Error(`Unexpected ${path}`)
    })

    let releaseStream!: () => void
    const streamGate = new Promise<void>((resolve) => {
      releaseStream = resolve
    })
    let markStreamDrained!: () => void
    const streamDrained = new Promise<void>((resolve) => {
      markStreamDrained = resolve
    })
    client.events.mockImplementationOnce(async function* () {
      try {
        yield {
          id: 0,
          event: {
            type: 'RUN_STARTED',
            threadId: CHAT_ID,
            runId: 'run-nav-1',
            instance: 'instance-1',
          },
        }
        yield {
          id: 1,
          event: {
            type: 'MESSAGES_SNAPSHOT',
            messages: [
              ...firstChat.messages,
              {
                id: 'u_res',
                role: 'user',
                createdAt: '2026-10-22T12:01:00Z',
                content: 'Research beacons.',
                research: { version: 3 },
              },
            ],
            hasOlder: false,
          },
        }
        yield {
          id: 2,
          event: {
            type: 'REASONING_MESSAGE_CHUNK',
            messageId: 'msg_nav-reasoning',
            delta: 'Investigating.',
          },
        }
        await streamGate
        yield {
          id: 3,
          event: {
            type: 'RUN_FINISHED',
            threadId: CHAT_ID,
            runId: 'run-nav-1',
            metadata: { messages: [{ id: 'msg_nav' }] },
          },
        }
      } finally {
        markStreamDrained()
      }
    })

    render(
      <ProjectProvider>
        <ChatInterface suppressIntroModals initialChatId={CHAT_ID} />
      </ProjectProvider>,
    )

    await screen.findByText('Ready.')
    fireEvent.click(screen.getByRole('button', { name: 'Input options' }))
    fireEvent.click(
      screen.getByRole('menuitemcheckbox', { name: /Deep research/i }),
    )
    const activeComposer = () =>
      screen.getByRole('textbox', { name: 'Message' })
    fireEvent.change(activeComposer(), {
      target: { value: 'Research beacons.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() =>
      expect(activeComposer()).toHaveAttribute(
        'placeholder',
        'Steer research or reply...',
      ),
    )

    // Submit a steer that stays in flight while the user switches to Second chat.
    const SHARED_TEXT = 'Focus on offshore stations'
    fireEvent.change(activeComposer(), { target: { value: SHARED_TEXT } })
    fireEvent.click(
      await screen.findByRole('button', { name: 'Steer research' }),
    )
    await waitFor(() =>
      expect(
        client.post.mock.calls.filter(([path]) => path === '/v1/threads/steer'),
      ).toHaveLength(1),
    )

    // Expand the sidebar and navigate to Second chat while steer is still in flight.
    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }))
    fireEvent.click(await screen.findByText('Second chat'))
    await screen.findByText('Second chat ready.')

    // Even when the user types the exact same text in Second chat, resolving the
    // earlier chat's steer must not clear Second chat's composer draft.
    fireEvent.change(activeComposer(), { target: { value: SHARED_TEXT } })
    expect(activeComposer()).toHaveValue(SHARED_TEXT)

    await act(async () => {
      resolveSteer({ accepted: true })
    })
    expect(activeComposer()).toHaveValue(SHARED_TEXT)

    await act(async () => {
      releaseStream()
      await streamDrained
    })
  })
})
