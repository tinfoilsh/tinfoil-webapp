import { ChatInterface } from '@/components/chat/chat-interface'
import { ProjectProvider } from '@/components/project/project-provider'
import { UI_SIDEBAR_OPEN } from '@/constants/storage-keys'
import { localThreadStore } from '@/services/harness/local-threads'
import { publish } from '@/services/harness/runtime'
import { HarnessError } from '@/services/harness/sse'
import type {
  Artifact,
  ArtifactPage,
  Frame,
  StoredThread,
  Thread,
  ThreadArtifact,
  ThreadSummary,
  TimelineBlock,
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
import { MotionGlobalConfig } from 'framer-motion'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { client, KEY, signIn, testSession } from '../../harness-fixture'
import {
  resetChatStoresAroundEachTest,
  storedThread,
} from '../../services/harness/thread-fixture'
import { refuseFetch } from './chat-interface-fixture'
import { chatPage } from './chat-page-mocks'

vi.mock('@clerk/react', async () => ({
  ...(await import('./chat-page-mocks')).clerk,
  useReverification: (callback: unknown) => callback,
}))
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

// The sidebars and their sections swap at once instead of animating.
beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true
})
afterAll(() => {
  MotionGlobalConfig.skipAnimations = false
})

const DESKTOP_WIDTH = 1440
const MS_PER_DAY = 86_400_000
const project = {
  id: 'project-one',
  name: 'Research',
  description: '',
  systemInstructions: '',
  createdAt: '2026-10-22T12:00:00Z',
  updatedAt: '2026-10-22T12:00:00Z',
  documents: [],
}
const summary = (
  id: string,
  title: string,
  projectId: string | null,
): ThreadSummary => ({
  ...storedThread(id, { title, titleState: 'generated' }),
  createdAt: '2026-04-01T09:00:00Z',
  updatedAt: '2026-04-01T09:00:00Z',
  activityAt: '2026-04-01T09:00:00Z',
  projectId,
  activeRun: null,
  contextUsage: null,
  messageCount: 2,
})
const weekend = summary('weekend-chat', 'Weekend plans', null)
const survey = summary('survey-chat', 'Survey results', project.id)

// An artifact's version as the harness lists it, drawn three days ago.
const artifact = (
  thread: ThreadSummary,
  toolCallId: string,
  artifactId: string,
  fields: Partial<Artifact> = {},
): Artifact => ({
  artifactId,
  threadId: thread.id,
  threadTitle: thread.title,
  projectId: thread.projectId,
  messageId: `${thread.id}-reply`,
  toolCallId,
  title: '',
  sourceType: 'markdown',
  createdAt: new Date(Date.now() - 3 * MS_PER_DAY).toISOString(),
  ...fields,
})
const itinerary = artifact(weekend, 'call_itinerary', '00000000000000a1', {
  title: 'Trip itinerary',
  sourceType: 'url',
})
const packing = artifact(weekend, 'call_packing', '00000000000000a2', {
  title: 'Packing list',
})
const budget = artifact(weekend, 'call_budget', '00000000000000a3', {
  title: 'Trip budget',
})
const chart = artifact(survey, 'call_chart', '00000000000000a4', {
  title: 'Response chart',
  sourceType: 'html',
})
const findings = artifact(survey, 'call_findings', '00000000000000a5', {
  title: 'Findings',
})
// A page of artifacts as the harness lists it: the last, with every older
// chat's artifacts found, unless told otherwise.
const listing = (
  artifacts: Artifact[],
  { nextCursor = '', indexing = false }: Partial<ArtifactPage> = {},
): ArtifactPage => ({ artifacts, nextCursor, indexing })
// A Markdown source whose only heading names it in the artifact sidebar.
const markdownSource = (heading: string) => ({
  type: 'markdown',
  markdown: `# ${heading}`,
})
const opened = (listed: Artifact, source: unknown) => ({
  artifact: listed,
  arguments: JSON.stringify({ title: listed.title, source }),
})

// The harness's answer to each route a test expects, by path.
let routes: Record<string, (input: Record<string, unknown>) => unknown>
const requested = (path: string) =>
  client.post.mock.calls
    .filter(([called]) => called === path)
    .map(([, input]) => input as Record<string, unknown>)

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

// Answers each listing of artifacts with the next of answers, and refuses
// any listing after them.
function answerListings(...answers: (ArtifactPage | Promise<ArtifactPage>)[]) {
  routes['/v1/artifacts/list'] = () => {
    const answer = answers.shift()
    if (!answer) throw new Error('Unexpected artifact listing')
    return answer
  }
}

// Signs in to a harness that lists artifacts unless told it does not, and
// keeps them apart from the chats as versions only when told it does.
function signInTo({
  artifacts = true,
  artifactVersions = false,
  projectDocumentPromote = false,
}: {
  artifacts?: boolean
  artifactVersions?: boolean
  projectDocumentPromote?: boolean
} = {}) {
  signIn({
    cloud: true,
    session: {
      ...testSession,
      features: {
        ...testSession.features,
        artifacts,
        artifactVersions,
        projectDocumentPromote,
      },
    },
  })
  client.post.mockImplementation(
    async (path: string, input: Record<string, unknown>) => {
      const route = routes[path]
      if (!route) throw new Error(`Unexpected request: ${path}`)
      return route(input)
    },
  )
}

const page = (projectId: string | null = null) => (
  <ProjectProvider initialProjectId={projectId}>
    <ChatInterface initialProjectId={projectId} suppressIntroModals />
  </ProjectProvider>
)

// The rows of the open artifact list, by what each shows.
const rows = () => screen.getAllByRole('listitem').map((row) => row.textContent)

async function openAllArtifacts() {
  fireEvent.click(await screen.findByRole('button', { name: 'Artifacts' }))
  return screen.findByRole('dialog', { name: 'Artifacts' })
}

beforeEach(() => {
  vi.stubGlobal('innerWidth', DESKTOP_WIDTH)
  sessionStorage.setItem(UI_SIDEBAR_OPEN, 'true')
  chatPage.premium = true
  chatPage.router.push.mockReset().mockResolvedValue(true)
  chatPage.router.replace.mockReset().mockResolvedValue(true)
  refuseFetch()
  routes = {
    '/v1/projects/list': () => ({ projects: [project], nextCursor: null }),
    '/v1/projects/get': () => structuredClone(project),
    '/v1/threads/list': (input) => ({
      threads: input.projectId ? [survey] : [weekend, survey],
      pinned: [],
      nextCursor: null,
    }),
  }
  signInTo()
})

it('lists the artifacts of every stored chat a page at a time, each once', async () => {
  // The list can change between two pages.
  routes['/v1/artifacts/list'] = ({ cursor }) =>
    cursor === 'page-2'
      ? listing([packing, chart])
      : listing([itinerary, packing], { nextCursor: 'page-2' })
  render(page())

  const dialog = await openAllArtifacts()

  await within(dialog).findByText('Trip itinerary')
  expect(rows()).toEqual([
    'Trip itineraryHosted preview · Weekend plans · 3d ago',
    'Packing listMarkdown artifact · Weekend plans · 3d ago',
  ])
  expect(requested('/v1/artifacts/list')).toEqual([{ key: KEY }])

  fireEvent.click(within(dialog).getByRole('button', { name: 'Load more' }))

  await within(dialog).findByText('Response chart')
  expect(rows()).toEqual([
    'Trip itineraryHosted preview · Weekend plans · 3d ago',
    'Packing listMarkdown artifact · Weekend plans · 3d ago',
    'Response chartHTML artifact · Survey results · 3d ago',
  ])
  expect(requested('/v1/artifacts/list')).toEqual([
    { key: KEY },
    { key: KEY, cursor: 'page-2' },
  ])
  expect(
    within(dialog).queryByRole('button', { name: 'Load more' }),
  ).not.toBeInTheDocument()
})

it('lists each artifact once by its id, and opens its latest version, from a harness that keeps versions', async () => {
  signInTo({ artifactVersions: true })
  // Another chat's reply revised the packing list between the two pages.
  const revisedPacking = artifact(survey, 'call_repack', packing.artifactId, {
    messageId: 'survey-chat-later-reply',
    title: 'Packing list',
  })
  routes['/v1/artifacts/list'] = ({ cursor }) =>
    cursor === 'page-2'
      ? listing([revisedPacking, chart])
      : listing([itinerary, packing], { nextCursor: 'page-2' })
  routes['/v1/artifacts/get'] = () =>
    opened(revisedPacking, markdownSource('Pack lighter'))
  render(page())
  const dialog = await openAllArtifacts()
  fireEvent.click(
    await within(dialog).findByRole('button', { name: 'Load more' }),
  )

  await within(dialog).findByText('Response chart')
  expect(rows()).toEqual([
    'Trip itineraryHosted preview · Weekend plans · 3d ago',
    'Packing listMarkdown artifact · Weekend plans · 3d ago',
    'Response chartHTML artifact · Survey results · 3d ago',
  ])

  fireEvent.click(within(dialog).getByText('Packing list'))

  expect(
    await screen.findByRole('heading', { name: 'Pack lighter' }),
  ).toBeInTheDocument()
  expect(requested('/v1/artifacts/get')).toEqual([
    { key: KEY, artifactId: packing.artifactId },
  ])
})

it.each([true, false])(
  'refreshes the drawing and its save state on chat changes (versions: %s)',
  async (artifactVersions) => {
    signInTo({ artifactVersions, projectDocumentPromote: true })
    const previous = {
      threadId: survey.id,
      messageId: findings.messageId,
      toolCallId: findings.toolCallId,
    }
    const revised = {
      ...findings,
      messageId: 'edited',
      toolCallId: 'new-drawing',
      title: 'Revised findings',
    }
    const doc = {
      id: 'report',
      projectId: project.id,
      filename: 'report.md',
      contentType: 'text/markdown',
      sizeBytes: 42,
      promotedFrom: previous,
    }
    const documents = [doc]
    routes['/v1/projects/get'] = () => ({
      ...project,
      documents: [...documents],
    })
    routes['/v1/artifacts/list'] = () => listing([findings])
    render(page(project.id))
    fireEvent.click(await screen.findByRole('button', { name: 'Artifacts' }))
    const dialog = await screen.findByRole('dialog', {
      name: 'Project artifacts',
    })
    expect(
      await within(dialog).findByRole('button', {
        name: 'Added Findings to project files',
      }),
    ).toBeDisabled()
    routes['/v1/artifacts/list'] = () => listing([revised])
    const promotedFrom = {
      threadId: survey.id,
      messageId: revised.messageId,
      toolCallId: revised.toolCallId,
    }
    routes['/v1/projects/documents/promote'] = () => {
      const stored = { ...doc, id: 'revised', promotedFrom }
      documents.push(stored)
      return stored
    }
    await act(async () => publish({ chatRevision: 'updated' }))
    fireEvent.click(
      await within(dialog).findByRole('button', {
        name: 'Add Revised findings to project files',
      }),
    )
    expect(
      await within(dialog).findByRole('button', {
        name: 'Added Revised findings to project files',
      }),
    ).toBeDisabled()
    expect(requested('/v1/projects/documents/promote')).toEqual([
      { key: KEY, projectId: project.id, ...promotedFrom },
    ])
  },
)

it('opens an artifact from the list in the artifact sidebar, leaving the open chat', async () => {
  routes['/v1/artifacts/list'] = () => listing([packing])
  routes['/v1/artifacts/get'] = () =>
    opened(packing, markdownSource('Pack light'))
  render(page())
  const dialog = await openAllArtifacts()

  fireEvent.click(await within(dialog).findByText('Packing list'))

  await screen.findByRole('button', { name: 'Close artifact sidebar' })
  expect(
    await screen.findByRole('heading', { name: 'Pack light' }),
  ).toBeInTheDocument()
  expect(requested('/v1/artifacts/get')).toEqual([
    {
      key: KEY,
      threadId: weekend.id,
      messageId: packing.messageId,
      toolCallId: packing.toolCallId,
    },
  ])
  expect(screen.queryByRole('dialog', { name: 'Artifacts' })).toBeNull()
  expect(requested('/v1/threads/get')).toEqual([])
  expect(chatPage.router.replace).not.toHaveBeenCalled()
})

it('opens only the artifact asked for last', async () => {
  routes['/v1/artifacts/list'] = () => listing([budget, packing])
  const first = deferred<unknown>()
  const second = deferred<unknown>()
  routes['/v1/artifacts/get'] = ({ toolCallId }) =>
    toolCallId === budget.toolCallId ? first.promise : second.promise
  render(page())
  const dialog = await openAllArtifacts()

  fireEvent.click(await within(dialog).findByText('Trip budget'))
  fireEvent.click(within(dialog).getByText('Packing list'))
  await waitFor(() => expect(requested('/v1/artifacts/get')).toHaveLength(2))
  await act(async () =>
    second.resolve(opened(packing, markdownSource('Pack light'))),
  )
  await act(async () =>
    first.resolve(opened(budget, markdownSource('Spend little'))),
  )

  expect(
    await screen.findByRole('heading', { name: 'Pack light' }),
  ).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Spend little' })).toBeNull()
})

it("opens an artifact's chat from the list", async () => {
  routes['/v1/artifacts/list'] = () => listing([itinerary])
  const stored: Thread = {
    ...weekend,
    presetId: null,
    hasOlder: false,
    messages: [
      {
        id: 'weekend-question',
        role: 'user',
        createdAt: '2026-04-01T09:00:00Z',
        content: 'Where should we go?',
      },
    ],
  }
  routes['/v1/threads/get'] = () => structuredClone(stored)
  render(page())
  const dialog = await openAllArtifacts()

  fireEvent.click(
    await within(dialog).findByRole('button', {
      name: 'Open the chat Weekend plans',
    }),
  )

  expect(await screen.findByText('Where should we go?')).toBeInTheDocument()
  expect(requested('/v1/threads/get')).toEqual([{ key: KEY, id: weekend.id }])
  expect(chatPage.router.replace).toHaveBeenCalledWith(
    `/chat/${weekend.id}`,
    undefined,
    { shallow: true },
  )
  expect(screen.queryByRole('dialog', { name: 'Artifacts' })).toBeNull()
  expect(requested('/v1/artifacts/get')).toEqual([])
})

it('keeps an artifact it cannot draw in the list, and opens no sidebar for it', async () => {
  const model = artifact(weekend, 'call_model', '00000000000000a6', {
    title: 'Floor plan',
    sourceType: 'cad',
  })
  routes['/v1/artifacts/list'] = () => listing([model])
  routes['/v1/artifacts/get'] = () =>
    opened(model, { type: 'cad', cad: 'SOLID' })
  render(page())
  const dialog = await openAllArtifacts()
  expect(await within(dialog).findByRole('listitem')).toHaveTextContent(
    'Floor planArtifact · Weekend plans · 3d ago',
  )

  fireEvent.click(within(dialog).getByText('Floor plan'))

  expect(await within(dialog).findByRole('alert')).toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Close artifact sidebar' }),
  ).toBeNull()
  expect(
    within(dialog).getByRole('button', { name: 'Open the chat Weekend plans' }),
  ).toBeEnabled()
})

it('opens a code file from the list highlighted in its language', async () => {
  const script = artifact(weekend, 'call_script', '00000000000000a7', {
    title: 'Packing script',
    sourceType: 'code',
  })
  routes['/v1/artifacts/list'] = () => listing([script])
  routes['/v1/artifacts/get'] = () =>
    opened(script, {
      type: 'code',
      code: 'print("pack light")',
      language: 'python',
      filename: 'pack.py',
    })
  render(page())
  const dialog = await openAllArtifacts()
  expect(await within(dialog).findByRole('listitem')).toHaveTextContent(
    'Packing scriptCode file · Weekend plans · 3d ago',
  )

  fireEvent.click(within(dialog).getByText('Packing script'))

  expect(await screen.findByLabelText('Code block, python')).toHaveTextContent(
    'print("pack light")',
  )
})

it('says why the list could not be read, and reads it again when asked', async () => {
  routes['/v1/artifacts/list'] = () => {
    throw new HarnessError({
      code: 'UPSTREAM_REFUSED',
      action: 'retry',
      message: 'The chats could not be read',
    })
  }
  render(page())
  const dialog = await openAllArtifacts()
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'The chats could not be read',
  )

  routes['/v1/artifacts/list'] = () => listing([])
  fireEvent.click(within(dialog).getByRole('button', { name: 'Try again' }))

  expect(
    await within(dialog).findByText('No artifacts yet.'),
  ).toBeInTheDocument()
  expect(within(dialog).queryByRole('alert')).toBeNull()
  expect(requested('/v1/artifacts/list')).toEqual([{ key: KEY }, { key: KEY }])
})

it('keeps the pages read when a later one fails, and offers it again', async () => {
  let refuse = true
  routes['/v1/artifacts/list'] = ({ cursor }) => {
    if (!cursor) return listing([itinerary], { nextCursor: 'page-2' })
    if (refuse)
      throw new HarnessError({
        code: 'UPSTREAM_REFUSED',
        action: 'retry',
        message: 'The chats could not be read',
      })
    return listing([chart])
  }
  render(page())
  const dialog = await openAllArtifacts()
  fireEvent.click(
    await within(dialog).findByRole('button', { name: 'Load more' }),
  )
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'The chats could not be read',
  )
  expect(within(dialog).getByText('Trip itinerary')).toBeInTheDocument()

  refuse = false
  fireEvent.click(within(dialog).getByRole('button', { name: 'Load more' }))

  await within(dialog).findByText('Response chart')
  expect(within(dialog).getByText('Trip itinerary')).toBeInTheDocument()
  expect(within(dialog).queryByRole('alert')).toBeNull()
  expect(requested('/v1/artifacts/list')).toEqual([
    { key: KEY },
    { key: KEY, cursor: 'page-2' },
    { key: KEY, cursor: 'page-2' },
  ])
})

it('lists the first page again while older chats are indexed, in place of what it showed', async () => {
  const relisted = deferred<ArtifactPage>()
  answerListings(
    listing([itinerary, packing], { nextCursor: 'page-2', indexing: true }),
    relisted.promise,
  )
  render(page())
  const dialog = await openAllArtifacts()

  await within(dialog).findByText('Trip itinerary')
  expect(rows()).toEqual([
    'Trip itineraryHosted preview · Weekend plans · 3d ago',
    'Packing listMarkdown artifact · Weekend plans · 3d ago',
  ])
  expect(within(dialog).getByRole('status')).toHaveTextContent(
    'Finding artifacts in older chats…',
  )
  expect(
    within(dialog).queryByRole('button', { name: 'Load more' }),
  ).not.toBeInTheDocument()
  await waitFor(() =>
    expect(requested('/v1/artifacts/list')).toEqual([
      { key: KEY },
      { key: KEY },
    ]),
  )

  await act(async () =>
    relisted.resolve(listing([chart, itinerary], { nextCursor: 'page-2' })),
  )

  await within(dialog).findByText('Response chart')
  expect(rows()).toEqual([
    'Response chartHTML artifact · Survey results · 3d ago',
    'Trip itineraryHosted preview · Weekend plans · 3d ago',
  ])
  expect(within(dialog).queryByRole('status')).toBeNull()
  expect(
    within(dialog).getByRole('button', { name: 'Load more' }),
  ).toBeInTheDocument()
  expect(requested('/v1/artifacts/list')).toEqual([{ key: KEY }, { key: KEY }])
})

it('keeps the artifacts shown when listing them again fails, and reads the list again when asked', async () => {
  let refuse = true
  routes['/v1/artifacts/list'] = () => {
    if (requested('/v1/artifacts/list').length === 1)
      return listing([itinerary], { nextCursor: 'page-2', indexing: true })
    if (refuse)
      throw new HarnessError({
        code: 'UPSTREAM_REFUSED',
        action: 'retry',
        message: 'The chats could not be read',
      })
    return listing([chart, itinerary])
  }
  render(page())
  const dialog = await openAllArtifacts()
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'The chats could not be read',
  )
  expect(rows()).toEqual([
    'Trip itineraryHosted preview · Weekend plans · 3d ago',
  ])
  expect(within(dialog).queryByRole('status')).toBeNull()
  expect(
    within(dialog).queryByRole('button', { name: 'Load more' }),
  ).not.toBeInTheDocument()

  refuse = false
  fireEvent.click(within(dialog).getByRole('button', { name: 'Try again' }))

  await within(dialog).findByText('Response chart')
  expect(rows()).toEqual([
    'Response chartHTML artifact · Survey results · 3d ago',
    'Trip itineraryHosted preview · Weekend plans · 3d ago',
  ])
  expect(within(dialog).queryByRole('alert')).toBeNull()
  expect(requested('/v1/artifacts/list')).toEqual([
    { key: KEY },
    { key: KEY },
    { key: KEY },
  ])
})

it('says it is still finding artifacts before any are listed, and stops once the list is closed', async () => {
  const relisted = deferred<ArtifactPage>()
  answerListings(listing([], { indexing: true }), relisted.promise)
  render(page())
  const dialog = await openAllArtifacts()
  expect(
    await within(dialog).findByText('Finding artifacts in older chats…'),
  ).toBeInTheDocument()
  expect(within(dialog).queryByText('No artifacts yet.')).toBeNull()
  await waitFor(() =>
    expect(requested('/v1/artifacts/list')).toEqual([
      { key: KEY },
      { key: KEY },
    ]),
  )

  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Close artifacts' }),
  )
  await waitFor(() =>
    expect(screen.queryByRole('dialog', { name: 'Artifacts' })).toBeNull(),
  )
  await act(async () =>
    relisted.resolve(listing([itinerary], { indexing: true })),
  )

  expect(requested('/v1/artifacts/list')).toEqual([{ key: KEY }, { key: KEY }])
})

it("opens only the project's artifacts and closes the dialog on preview", async () => {
  routes['/v1/artifacts/list'] = () => listing([findings])
  routes['/v1/artifacts/get'] = () =>
    opened(findings, markdownSource('Most agree'))
  render(page(project.id))
  await screen.findByRole('heading', { name: project.name })

  fireEvent.click(screen.getByRole('button', { name: 'Artifacts' }))

  const dialog = await screen.findByRole('dialog', {
    name: 'Project artifacts',
  })
  fireEvent.click(await screen.findByText('Findings'))
  expect(
    await screen.findByRole('heading', { name: 'Most agree' }),
  ).toBeInTheDocument()
  expect(dialog).not.toBeInTheDocument()
  expect(requested('/v1/artifacts/list')).toEqual([
    { key: KEY, projectId: project.id },
  ])
  expect(requested('/v1/artifacts/get')).toEqual([
    {
      key: KEY,
      threadId: survey.id,
      messageId: findings.messageId,
      toolCallId: findings.toolCallId,
    },
  ])
})

it.each([
  { where: 'the chat sidebar', projectId: null, shown: 'Chats' },
  {
    where: "a project's sidebar",
    projectId: project.id,
    shown: 'Exit Project',
  },
])(
  'offers no artifacts in $where from a harness that does not list them',
  async ({ projectId, shown }) => {
    signInTo({ artifacts: false })
    render(page(projectId))

    await screen.findByRole('button', { name: shown })
    expect(screen.queryByRole('button', { name: 'Artifacts' })).toBeNull()
    expect(requested('/v1/artifacts/list')).toEqual([])
  },
)

// The reply in the weekend chat that draws artifacts, and a question before
// it.
const REPLY_ID = 'weekend-reply'
type StoredMessage = StoredThread['messages'][number]
const question: StoredMessage = {
  id: 'weekend-question',
  role: 'user',
  createdAt: '2026-04-01T09:00:00Z',
  content: 'What should we bring?',
}
// A render_artifact_preview call the harness accepted, as a stored chat's
// timeline holds it.
const drawing = (
  toolCallId: string,
  artifactId: string,
  args: { title: string; description: string; heading: string },
): TimelineBlock => ({
  id: toolCallId,
  type: 'tool_call',
  toolCallId,
  name: 'render_artifact_preview',
  arguments: JSON.stringify({
    title: args.title,
    description: args.description,
    source: markdownSource(args.heading),
  }),
  complete: true,
  result: { artifactId },
})
const packingDrawn = drawing('call_packing', packing.artifactId, {
  title: 'Packing list',
  description: 'What to bring',
  heading: 'Pack light',
})
// The weekend chat's reply, of these blocks.
const weekendReply = (...timeline: TimelineBlock[]): StoredMessage => ({
  id: REPLY_ID,
  role: 'assistant',
  createdAt: '2026-04-01T09:00:01Z',
  content: '',
  timeline: [
    { id: 'plan', type: 'content', content: 'Here is the plan.' },
    ...timeline,
  ],
})
// The weekend chat as the harness stores it, with a reply of these blocks.
const weekendChat = (...timeline: TimelineBlock[]): Thread => ({
  ...weekend,
  presetId: null,
  hasOlder: false,
  messages: [question, weekendReply(...timeline)],
})
// A version the weekend chat's reply drew, as /v1/artifacts/thread names it.
const version = (
  toolCallId: string,
  artifactId: string,
  latest?: Artifact,
): ThreadArtifact => ({
  messageId: REPLY_ID,
  toolCallId,
  artifactId,
  ...(latest ? { latest } : {}),
})
// The packing list as a reply of the survey chat revised it.
const packingForTwo = artifact(survey, 'call_repack', packing.artifactId, {
  messageId: 'survey-reply',
  title: 'Packing list for two',
})

const chatView = (chatId: string, { local = false } = {}) => (
  <ProjectProvider initialProjectId={null}>
    <ChatInterface
      initialChatId={chatId}
      isLocalChatUrl={local}
      suppressIntroModals
    />
  </ProjectProvider>
)

const artifactCard = (name: string | RegExp) =>
  screen.findByRole('button', { name, pressed: false })

it('shows a card as the version another chat revised it to, and opens and downloads that version', async () => {
  signInTo({ artifactVersions: true })
  routes['/v1/threads/get'] = () => weekendChat(packingDrawn)
  routes['/v1/artifacts/thread'] = () => ({
    artifacts: [version('call_packing', packing.artifactId, packingForTwo)],
  })
  const latest = deferred<unknown>()
  routes['/v1/artifacts/get'] = () => latest.promise
  render(chatView(weekend.id))

  const card = await artifactCard(/^Packing list for two/)
  expect(card).toHaveTextContent(
    'Packing list for twoEdited in “Survey results”',
  )
  expect(requested('/v1/artifacts/thread')).toEqual([
    { key: KEY, threadId: weekend.id },
  ])

  fireEvent.click(card)

  expect(
    await screen.findByText('Loading the latest version…'),
  ).toBeInTheDocument()
  await act(async () =>
    latest.resolve(opened(packingForTwo, markdownSource('Pack for two'))),
  )
  expect(
    await screen.findByRole('heading', { name: 'Pack for two' }),
  ).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Pack light' })).toBeNull()
  expect(requested('/v1/artifacts/get')).toEqual([
    { key: KEY, artifactId: packing.artifactId },
  ])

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
  fireEvent.click(screen.getByRole('button', { name: 'Download artifact' }))

  await waitFor(() => expect(saved).toHaveLength(1))
  expect(saved[0].name).toBe('Packing-list-for-two.md')
  expect(await saved[0].blob.text()).toBe('# Pack for two')
  expect(requested('/v1/artifacts/get')).toEqual([
    { key: KEY, artifactId: packing.artifactId },
    { key: KEY, artifactId: packing.artifactId },
  ])
})

it('shows a card revised later in its own chat as that version, and leaves the latest card as drawn', async () => {
  signInTo({ artifactVersions: true })
  const repacked = artifact(weekend, 'call_repack', packing.artifactId, {
    messageId: REPLY_ID,
    title: 'Packing list for two',
  })
  routes['/v1/threads/get'] = () =>
    weekendChat(
      packingDrawn,
      drawing('call_repack', packing.artifactId, {
        title: 'Packing list for two',
        description: 'For both of us',
        heading: 'Pack for two',
      }),
    )
  routes['/v1/artifacts/thread'] = () => ({
    artifacts: [
      version('call_packing', packing.artifactId, repacked),
      version('call_repack', packing.artifactId),
    ],
  })
  routes['/v1/artifacts/get'] = () =>
    opened(repacked, markdownSource('Pack for two'))
  render(chatView(weekend.id))

  const revisedCard = await artifactCard(/Updated later in this chat/)
  const latestCard = screen.getByRole('button', { name: /For both of us/ })
  expect(revisedCard).toHaveTextContent(
    'Packing list for twoUpdated later in this chat',
  )
  expect(latestCard).toHaveTextContent('Packing list for twoFor both of us')

  // The revised card opens the latest version, and closes it again.
  fireEvent.click(revisedCard)
  expect(
    await screen.findByRole('heading', { name: 'Pack for two' }),
  ).toBeInTheDocument()
  expect(revisedCard).toHaveAttribute('aria-pressed', 'true')
  expect(latestCard).toHaveAttribute('aria-pressed', 'false')
  fireEvent.click(revisedCard)
  expect(revisedCard).toHaveAttribute('aria-pressed', 'false')

  // The latest card opens what it drew, as any card does.
  fireEvent.click(latestCard)
  expect(latestCard).toHaveAttribute('aria-pressed', 'true')
  expect(revisedCard).toHaveAttribute('aria-pressed', 'false')
  expect(
    screen.getByRole('heading', { name: 'Pack for two' }),
  ).toBeInTheDocument()
  expect(requested('/v1/artifacts/get')).toEqual([
    { key: KEY, artifactId: packing.artifactId },
  ])
})

it('shows an error without previewing or downloading an old version when the latest fails', async () => {
  signInTo({ artifactVersions: true })
  routes['/v1/threads/get'] = () => weekendChat(packingDrawn)
  routes['/v1/artifacts/thread'] = () => ({
    artifacts: [version('call_packing', packing.artifactId, packingForTwo)],
  })
  routes['/v1/artifacts/get'] = () => {
    throw new HarnessError({
      code: 'UPSTREAM_REFUSED',
      action: 'retry',
      message: 'The artifact could not be read',
    })
  }
  render(chatView(weekend.id))

  fireEvent.click(await artifactCard(/^Packing list for two/))

  expect(
    await screen.findByText("Couldn't load the latest version."),
  ).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Pack light' })).toBeNull()
  expect(screen.queryByRole('tabpanel')).toBeNull()
  expect(requested('/v1/artifacts/get')).toEqual([
    { key: KEY, artifactId: packing.artifactId },
  ])
})

it('blocks an unverified drawing after a failed lookup and refreshes an open preview on retry', async () => {
  signInTo({ artifactVersions: true, projectDocumentPromote: true })
  routes['/v1/threads/get'] = () => ({
    ...survey,
    presetId: null,
    hasOlder: false,
    messages: [question, weekendReply(packingDrawn)],
  })
  const refuse = () => {
    throw new HarnessError({
      code: 'UPSTREAM_REFUSED',
      action: 'retry',
      message: 'Unable to check versions',
    })
  }
  routes['/v1/artifacts/thread'] = refuse
  render(
    <ProjectProvider initialProjectId={project.id}>
      <ChatInterface
        initialProjectId={project.id}
        initialChatId={survey.id}
        suppressIntroModals
      />
    </ProjectProvider>,
  )

  const retry = await screen.findByRole('button', { name: 'Retry' })
  expect(screen.queryByRole('button', { name: /^Packing list/ })).toBeNull()
  expect(
    screen.queryByRole('button', { name: 'Add to project files' }),
  ).toBeNull()
  expect(screen.queryByRole('button', { name: 'Download artifact' })).toBeNull()

  routes['/v1/artifacts/thread'] = () => ({
    artifacts: [version('call_packing', packing.artifactId)],
  })
  fireEvent.click(retry)
  fireEvent.click(await artifactCard(/^Packing list/))
  expect(
    await screen.findByRole('heading', { name: 'Pack light' }),
  ).toBeInTheDocument()

  routes['/v1/artifacts/thread'] = refuse
  await act(async () => publish({ chatRevision: 'another-drawing' }))
  await waitFor(() =>
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(2),
  )
  expect(screen.queryByRole('heading', { name: 'Pack light' })).toBeNull()
  expect(
    screen.queryByRole('button', { name: 'Add to project files' }),
  ).toBeNull()
  expect(screen.queryByRole('tabpanel')).toBeNull()

  routes['/v1/artifacts/thread'] = () => ({
    artifacts: [version('call_packing', packing.artifactId, packingForTwo)],
  })
  routes['/v1/artifacts/get'] = () =>
    opened(packingForTwo, markdownSource('Pack for two'))
  fireEvent.click(screen.getAllByRole('button', { name: 'Retry' })[0])
  expect(
    await screen.findByRole('heading', { name: 'Pack for two' }),
  ).toBeInTheDocument()
  expect(requested('/v1/projects/documents/promote')).toEqual([])
})

it('saves the first auto-opened drawing once across preview and card after its version is confirmed', async () => {
  signInTo({ artifactVersions: true, projectDocumentPromote: true })
  const finished = deferred<void>()
  const indexed = deferred<unknown>()
  const saved = deferred<void>()
  const promotedFrom = {
    threadId: survey.id,
    messageId: 'reply-one',
    toolCallId: 'draw-one',
  }
  const doc = {
    id: 'saved-one',
    projectId: project.id,
    filename: 'Survey.md',
    contentType: 'text/markdown',
    sizeBytes: 16,
    promotedFrom,
  }
  let stored = false
  routes['/v1/projects/get'] = () => ({
    ...project,
    documents: stored ? [doc] : [],
  })
  routes['/v1/threads/get'] = () => ({
    ...weekendChat(),
    ...survey,
    messages: [question, { ...weekendReply(), content: 'Here is the plan.' }],
  })
  routes['/v1/artifacts/thread'] = () => indexed.promise
  routes['/v1/projects/documents/promote'] = async () => {
    await saved.promise
    stored = true
    return doc
  }
  client.events.mockImplementationOnce(async function* (
    _path: string,
    input: Turn,
  ): AsyncGenerator<Frame> {
    const run = { runId: 'run-one', threadId: input.threadId! }
    const { messageId, toolCallId } = promotedFrom
    yield {
      id: 0,
      event: { type: 'RUN_STARTED', ...run, instance: 'instance-1' },
    }
    yield {
      id: 1,
      event: {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId,
        role: 'assistant',
        delta: 'Survey response',
      },
    }
    yield {
      id: 2,
      event: {
        type: 'TOOL_CALL_START',
        toolCallId,
        toolCallName: 'render_artifact_preview',
        parentMessageId: messageId,
      },
    }
    yield {
      id: 3,
      event: {
        type: 'TOOL_CALL_ARGS',
        toolCallId,
        delta: JSON.stringify({
          title: 'Survey',
          source: markdownSource('Survey conclusions'),
        }),
      },
    }
    yield { id: 4, event: { type: 'TOOL_CALL_END', toolCallId } }
    yield {
      id: 5,
      event: {
        type: 'TOOL_CALL_RESULT',
        toolCallId,
        messageId: 'result-one',
        role: 'tool',
        content: { artifactId: findings.artifactId },
      },
    }
    await finished.promise
    yield { id: 6, event: { type: 'RUN_FINISHED', ...run, metadata: {} } }
  })
  render(
    <ProjectProvider initialProjectId={project.id}>
      <ChatInterface
        initialProjectId={project.id}
        initialChatId={survey.id}
        suppressIntroModals
      />
    </ProjectProvider>,
  )
  await screen.findByText(question.content!)
  fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
    target: { value: 'Describe the survey' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect(
    await screen.findByRole('heading', { name: 'Survey conclusions' }),
  ).toBeInTheDocument()
  const add = { name: 'Add to project files' }
  expect(screen.queryByRole('button', add)).toBeNull()
  await act(async () => finished.resolve())
  await waitFor(() => expect(requested('/v1/artifacts/thread')).toHaveLength(1))
  expect(screen.queryByRole('button', add)).toBeNull()
  await act(async () =>
    indexed.resolve({
      artifacts: [{ ...promotedFrom, artifactId: findings.artifactId }],
    }),
  )
  await waitFor(() =>
    expect(screen.getAllByRole('button', add)).toHaveLength(2),
  )
  const buttons = screen.getAllByRole('button', add)
  fireEvent.click(buttons[0])
  expect(buttons[1]).toBeDisabled()
  fireEvent.click(buttons[1])
  await act(async () => saved.resolve())
  await waitFor(() =>
    expect(
      screen.getAllByRole('button', { name: 'Added to project files' }),
    ).toHaveLength(2),
  )
  expect(requested('/v1/projects/documents/promote')).toEqual([
    { key: KEY, projectId: project.id, ...promotedFrom },
  ])
})

// A render_artifact_preview call that drew a circle of a color.
const circleDrawing = (
  toolCallId: string,
  artifactId: string,
  title: string,
  fill: string,
): TimelineBlock => ({
  id: toolCallId,
  type: 'tool_call',
  toolCallId,
  name: 'render_artifact_preview',
  arguments: JSON.stringify({
    title,
    source: {
      type: 'svg',
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle r="4" fill="${fill}"/></svg>`,
    },
  }),
  complete: true,
  result: { artifactId },
})

it('shows the picture a card drew, opens it from the picture, and shows none for a version revised since', async () => {
  signInTo({ artifactVersions: true })
  const circleId = '00000000000000a8'
  const blueCircle = artifact(weekend, 'call_blue', circleId, {
    messageId: REPLY_ID,
    title: 'Blue circle',
    sourceType: 'svg',
  })
  routes['/v1/threads/get'] = () =>
    weekendChat(
      circleDrawing('call_red', circleId, 'Red circle', 'red'),
      circleDrawing('call_blue', circleId, 'Blue circle', 'blue'),
    )
  routes['/v1/artifacts/thread'] = () => ({
    artifacts: [
      version('call_red', circleId, blueCircle),
      version('call_blue', circleId),
    ],
  })
  render(chatView(weekend.id))
  const revisedCard = await artifactCard(/Updated later in this chat/)
  const drawnCard = screen.getByRole('button', {
    name: /^Blue circle SVG image/,
  })

  // Both cards are titled for the blue circle, and only the one that drew
  // it shows a picture.
  const pictures = screen.getAllByRole('button', { name: 'Open Blue circle' })
  expect(pictures).toHaveLength(1)

  fireEvent.click(pictures[0])

  await screen.findByRole('button', { name: 'Close artifact sidebar' })
  expect(drawnCard).toHaveAttribute('aria-pressed', 'true')
  expect(revisedCard).toHaveAttribute('aria-pressed', 'false')
  expect(requested('/v1/artifacts/get')).toEqual([])
})

it("follows no chat's artifacts from a harness that keeps no versions", async () => {
  routes['/v1/threads/get'] = () => weekendChat(packingDrawn)
  render(chatView(weekend.id))

  expect(await artifactCard(/^Packing list/)).toHaveTextContent(
    'Packing listWhat to bring',
  )
  expect(requested('/v1/artifacts/thread')).toEqual([])
})

it('follows no artifacts of a chat kept on this device', async () => {
  signInTo({ artifactVersions: true })
  const kept = storedThread('kept-chat', {
    title: 'Kept plans',
    titleState: 'generated',
    messages: [question, weekendReply(packingDrawn)],
  })
  await localThreadStore('device').add(kept)
  render(chatView(kept.id, { local: true }))

  expect(await artifactCard(/^Packing list/)).toHaveTextContent(
    'Packing listWhat to bring',
  )
  expect(requested('/v1/artifacts/thread')).toEqual([])
})

it("reads a chat's artifacts again once a run of it ends, and once the chat is read again", async () => {
  signInTo({ artifactVersions: true })
  routes['/v1/threads/get'] = () => weekendChat(packingDrawn)
  const followed: ThreadArtifact[][] = [
    [version('call_packing', packing.artifactId)],
    [version('call_packing', packing.artifactId, packingForTwo)],
    [
      version('call_packing', packing.artifactId, {
        ...packingForTwo,
        title: 'Packing list for three',
      }),
    ],
  ]
  routes['/v1/artifacts/thread'] = () => {
    const artifacts = followed.shift()
    if (!artifacts) throw new Error('Unexpected artifact read')
    return { artifacts }
  }
  const finished = deferred<void>()
  client.events.mockImplementationOnce(async function* (
    _path: string,
    input: Turn,
  ): AsyncGenerator<Frame> {
    yield {
      id: 0,
      event: {
        type: 'RUN_STARTED',
        runId: 'run-1',
        threadId: input.threadId!,
        instance: 'instance-1',
      },
    }
    yield {
      id: 1,
      event: {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: 'weekend-answer',
        role: 'assistant',
        delta: 'Bring a second towel.',
      },
    }
    await finished.promise
    yield {
      id: 2,
      event: {
        type: 'RUN_FINISHED',
        runId: 'run-1',
        threadId: input.threadId!,
        metadata: {},
      },
    }
  })
  render(chatView(weekend.id))
  expect(await artifactCard(/^Packing list/)).toHaveTextContent(
    'Packing listWhat to bring',
  )

  fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
    target: { value: 'We are two now' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() =>
    expect(screen.getByRole('log', { name: 'Conversation' })).toHaveTextContent(
      'Bring a second towel.',
    ),
  )
  expect(requested('/v1/artifacts/thread')).toHaveLength(1)
  await act(async () => finished.resolve())

  expect(await artifactCard(/^Packing list for two/)).toHaveTextContent(
    'Packing list for twoEdited in “Survey results”',
  )

  await act(async () => publish({ chatRevision: 'revised' }))

  expect(await artifactCard(/^Packing list for three/)).toBeInTheDocument()
  expect(requested('/v1/artifacts/thread')).toEqual([
    { key: KEY, threadId: weekend.id },
    { key: KEY, threadId: weekend.id },
    { key: KEY, threadId: weekend.id },
  ])
})
