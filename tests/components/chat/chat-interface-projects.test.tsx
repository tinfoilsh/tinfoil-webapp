import { ChatInterface } from '@/components/chat/chat-interface'
import { ProjectProvider } from '@/components/project/project-provider'
import {
  UI_SIDEBAR_CHAT_HISTORY_EXPANDED,
  UI_SIDEBAR_OPEN,
  UI_SIDEBAR_PROJECTS_EXPANDED,
} from '@/constants/storage-keys'
import { publish } from '@/services/harness/runtime'
import { HarnessError } from '@/services/harness/sse'
import type { Thread, ThreadSummary } from '@/services/harness/types'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MotionGlobalConfig } from 'framer-motion'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest'
import { client, KEY, signIn, testSession } from '../../harness-fixture'
import {
  resetChatStoresAroundEachTest,
  storedThread,
} from '../../services/harness/thread-fixture'
import { refuseFetch } from './chat-interface-fixture'
import { chatPage } from './chat-page-mocks'

const page = vi.hoisted(() => ({ toast: vi.fn() }))

vi.mock('@clerk/react', async () => ({
  ...(await import('./chat-page-mocks')).clerk,
  useReverification: (callback: unknown) => callback,
}))
vi.mock('next/router', async () => (await import('./chat-page-mocks')).router)
vi.mock('next/head', async () => (await import('./chat-page-mocks')).head)
// Lazy UI renders once loaded, so the Add to project prompt can be answered;
// the verification sidebar is not part of these tests.
vi.mock('next/dynamic', async () => {
  const { lazy, Suspense } = await import('react')
  return {
    default: (
      load: () => Promise<React.ComponentType<Record<string, unknown>>>,
    ) => {
      const Component = lazy(async () => ({ default: await load() }))
      return function Loaded(props: Record<string, unknown>) {
        return (
          <Suspense fallback={null}>
            <Component {...props} />
          </Suspense>
        )
      }
    },
  }
})
vi.mock('@/components/verification-sidebar', () => ({
  VerifierSidebar: () => null,
}))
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
  SidebarAccountMenu: ({
    variant,
    onOpenSettings,
  }: {
    variant?: 'sidebar' | 'rail'
    onOpenSettings?: () => void
  }) =>
    variant === 'rail' ? (
      <button
        type="button"
        aria-label="Settings"
        onClick={() => onOpenSettings?.()}
      />
    ) : null,
}))
vi.mock('@/hooks/use-upgrade-to-pro', () => ({
  useUpgradeToPro: () => ({ startUpgrade: vi.fn() }),
}))
vi.mock(
  '@/utils/error-handling',
  async () => (await import('./chat-page-mocks')).errorHandling,
)
vi.mock('@/hooks/use-toast', () => ({
  toast: page.toast,
  useToast: () => ({ toast: page.toast }),
}))

resetChatStoresAroundEachTest()

// The sidebars swap at once instead of animating, so no test waits on time.
beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true
})
// The lazy settings modal loads before the tests, so opening it is not timed
// with loading its module.
beforeAll(async () => {
  await import('@/components/chat/settings-modal')
})
afterAll(() => {
  MotionGlobalConfig.skipAnimations = false
})
afterEach(() => {
  vi.useRealTimers()
})

const DESKTOP_WIDTH = 1440
const project = {
  id: 'project-one',
  name: 'Research',
  description: '',
  systemInstructions: '',
  createdAt: '2026-10-22T12:00:00Z',
  updatedAt: '2026-10-22T12:00:00Z',
  documents: [],
}
const projectChat: ThreadSummary = {
  ...storedThread('project-chat', { title: 'Project discussion' }),
  createdAt: '2026-04-01T09:00:00Z',
  updatedAt: '2026-04-01T09:00:00Z',
  activityAt: '2026-04-01T09:00:00Z',
  projectId: project.id,
  activeRun: null,
  contextUsage: null,
  messageCount: 2,
}
const mainChat: ThreadSummary = {
  ...storedThread('main-chat', { title: 'Weekend plans' }),
  createdAt: '2026-04-01T09:00:00Z',
  updatedAt: '2026-04-01T09:00:00Z',
  activityAt: '2026-04-01T09:00:00Z',
  projectId: null,
  activeRun: null,
  contextUsage: null,
  messageCount: 2,
}
const openProjectChat: Thread = {
  ...storedThread(projectChat.id, {
    title: projectChat.title,
    messages: [
      {
        id: 'project-question',
        role: 'user',
        createdAt: '2026-10-22T12:00:00Z',
        content: 'What did the survey find?',
      },
    ],
  }),
  createdAt: '2026-04-01T09:00:00Z',
  updatedAt: '2026-04-01T09:00:00Z',
  activityAt: '2026-10-22T12:00:00Z',
  projectId: project.id,
  activeRun: null,
  contextUsage: null,
  messageCount: 1,
  hasOlder: false,
}
const planning = { ...project, id: 'project-two', name: 'Planning' }
const projectDocument = (id: string, filename: string) => ({
  id,
  projectId: project.id,
  filename,
  contentType: 'text/markdown',
  sizeBytes: 12,
  createdAt: '2026-10-22T12:00:00Z',
  updatedAt: '2026-10-22T12:00:00Z',
  content: `The text of ${filename}`,
})
const notes = projectDocument('doc-notes', 'notes.md')
const plan = projectDocument('doc-plan', 'plan.md')
// A Markdown file the user drops, named as `document` is.
const droppedFile = (document: { filename: string }, text: string) =>
  new File([text], document.filename, { type: 'text/markdown' })
const listPage = (threads: ThreadSummary[]) => ({
  threads,
  pinned: [],
  nextCursor: null,
})

// The harness's answer to each route a test expects, by path.
let routes: Record<string, (input: Record<string, unknown>) => unknown>
const answerRoutes = () =>
  client.post.mockImplementation(
    async (path: string, input: Record<string, unknown>) => {
      const route = routes[path]
      if (!route) throw new Error(`Unexpected request: ${path}`)
      return route(input)
    },
  )
const requested = (path: string) =>
  client.post.mock.calls
    .filter(([called]) => called === path)
    .map(([, input]) => input as Record<string, unknown>)

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (cause: Error) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

// The open project's Documents section, once the project has loaded.
async function openDocuments() {
  fireEvent.click(
    await screen.findByRole('button', { name: /^Documents \(\d+\)/ }),
  )
}

// The chat page at a route, as the router renders it.
function routeView({
  projectId = null,
  chatId = null,
}: {
  projectId?: string | null
  chatId?: string | null
}) {
  return (
    <ProjectProvider initialProjectId={projectId}>
      <ChatInterface
        initialProjectId={projectId}
        initialChatId={chatId}
        suppressIntroModals
      />
    </ProjectProvider>
  )
}

const projectView = (id = project.id) => routeView({ projectId: id })

// A drag's data, shared by the events of one drag as a browser shares it.
function dragData() {
  const data = new Map<string, string>()
  return {
    get types() {
      return [...data.keys()]
    },
    setData: (type: string, value: string) => void data.set(type, value),
    getData: (type: string) => data.get(type) ?? '',
  }
}

// The row a chat is dragged by; its link is never draggable itself.
const listItem = (title: string) =>
  screen
    .getByRole('link', { name: title })
    .parentElement!.closest('[draggable]')!

// How long a chat must be held over Exit Project to leave the project.
const EXIT_HOVER_DELAY_MS = 400

// Timeouts run on a clock that keeps real time but that a test can move
// past the Exit Project hover; installed before rendering, so no timer
// started meanwhile is lost.
function installHoverClock() {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout'],
    shouldAdvanceTime: true,
  })
}

// Drags a project chat onto Exit Project and holds it there until the
// project closes; the drag goes on.
function dragOntoExitProject(title: string) {
  const drag = dragData()
  fireEvent.dragStart(listItem(title), { dataTransfer: drag })
  fireEvent.dragEnter(screen.getByRole('button', { name: 'Exit Project' }), {
    dataTransfer: drag,
  })
  act(() => vi.advanceTimersByTime(EXIT_HOVER_DELAY_MS))
  return drag
}

beforeEach(() => {
  vi.stubGlobal('innerWidth', DESKTOP_WIDTH)
  sessionStorage.setItem(UI_SIDEBAR_OPEN, 'true')
  chatPage.premium = true
  chatPage.router.push.mockReset().mockResolvedValue(true)
  chatPage.router.replace.mockReset().mockResolvedValue(true)
  page.toast.mockReset()
  refuseFetch()
  signIn({ cloud: true })
  routes = {
    '/v1/projects/list': () => ({ projects: [project], nextCursor: null }),
    '/v1/projects/get': () => structuredClone(project),
    '/v1/threads/list': (input) =>
      listPage(input.projectId ? [projectChat] : [mainChat, projectChat]),
  }
  answerRoutes()
})

it("shows a project route's project loading until the content key opens it", async () => {
  publish({ keyReady: false, profileReady: false })
  render(projectView())

  expect(
    screen.getByRole('heading', { name: 'Loading...' }),
  ).toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Projects' }),
  ).not.toBeInTheDocument()
  expect(requested('/v1/projects/get')).toEqual([])

  act(() => publish({ keyReady: true, profileReady: true }))

  expect(
    await screen.findByRole('heading', { name: project.name }),
  ).toBeInTheDocument()
  expect(requested('/v1/projects/get')).toEqual([{ key: KEY, id: project.id }])
})

it('keeps the document controls usable while the open project refreshes', async () => {
  routes['/v1/projects/get'] = () => ({
    ...structuredClone(project),
    documents: [notes],
  })
  render(projectView())
  await openDocuments()
  const upload = screen.getByRole('button', { name: 'Upload documents' })
  const remove = screen.getByRole('button', { name: 'Remove notes.md' })
  expect(upload).toBeEnabled()
  expect(remove).toBeEnabled()

  const refreshed = deferred<unknown>()
  routes['/v1/projects/get'] = () => refreshed.promise
  act(() => publish({ projectRevision: 'remote-change' }))
  await waitFor(() => expect(requested('/v1/projects/get')).toHaveLength(2))

  expect(upload).toBeEnabled()
  expect(remove).toBeEnabled()
  await act(async () =>
    refreshed.resolve({
      ...structuredClone(project),
      documents: [notes, plan],
    }),
  )
  expect(screen.getByRole('button', { name: 'Remove plan.md' })).toBeEnabled()
  expect(upload).toBeEnabled()
})

it('removes a document at once and keeps it gone through a refresh read before the removal', async () => {
  routes['/v1/projects/get'] = () => ({
    ...structuredClone(project),
    documents: [notes, plan],
  })
  const removal = deferred<unknown>()
  routes['/v1/projects/documents/delete'] = () => removal.promise
  render(projectView())
  await openDocuments()

  fireEvent.click(screen.getByRole('button', { name: 'Remove notes.md' }))
  expect(
    screen.queryByRole('button', { name: 'Remove notes.md' }),
  ).not.toBeInTheDocument()
  act(() => publish({ projectRevision: 'remote-change' }))
  await waitFor(() => expect(requested('/v1/projects/get')).toHaveLength(2))
  expect(
    screen.queryByRole('button', { name: 'Remove notes.md' }),
  ).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Remove plan.md' })).toBeEnabled()

  routes['/v1/projects/get'] = () => ({
    ...structuredClone(project),
    documents: [plan],
  })
  await act(async () => removal.resolve({}))
  await waitFor(() => expect(requested('/v1/projects/get')).toHaveLength(3))
  expect(
    screen.queryByRole('button', { name: 'Remove notes.md' }),
  ).not.toBeInTheDocument()
  expect(requested('/v1/projects/documents/delete')).toEqual([
    { key: KEY, projectId: project.id, documentId: notes.id },
  ])
  expect(page.toast).not.toHaveBeenCalled()
})

it('returns a document whose removal fails', async () => {
  routes['/v1/projects/get'] = () => ({
    ...structuredClone(project),
    documents: [notes, plan],
  })
  const removal = deferred<unknown>()
  routes['/v1/projects/documents/delete'] = () => removal.promise
  render(projectView())
  await openDocuments()

  fireEvent.click(screen.getByRole('button', { name: 'Remove notes.md' }))
  expect(
    screen.queryByRole('button', { name: 'Remove notes.md' }),
  ).not.toBeInTheDocument()
  await act(async () => removal.reject(new Error('Sync is unavailable')))

  expect(screen.getByRole('button', { name: 'Remove notes.md' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Remove plan.md' })).toBeEnabled()
  expect(page.toast).toHaveBeenCalledExactlyOnceWith({
    title: 'Failed to delete document',
    description: 'The document could not be deleted. Please try again.',
    variant: 'destructive',
  })
  expect(requested('/v1/projects/get')).toHaveLength(1)
})

// The files the page saves to the device, by the name and bytes of each.
function captureSavedFiles() {
  const saved: { name: string; blob: Blob }[] = []
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    saved.push({ name: '', blob: blob as Blob })
    return `blob:saved-${saved.length}`
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved[saved.length - 1].name = this.download
  })
  return saved
}

it('lists project metadata and reads only the selected text on download', async () => {
  signIn({
    cloud: true,
    session: {
      ...testSession,
      features: { ...testSession.features, projectDocumentMetadata: true },
    },
  })
  answerRoutes()
  routes['/v1/projects/get'] = () => ({
    ...project,
    documents: [notes, plan].map((doc) => ({
      ...doc,
      content: undefined,
      hasText: true,
    })),
  })
  routes['/v1/projects/documents/get'] = () => notes
  const saved = captureSavedFiles()
  render(projectView())
  await openDocuments()
  expect(requested('/v1/projects/get')).toEqual([
    { key: KEY, id: project.id, metadataOnly: true },
  ])
  expect(requested('/v1/projects/documents/get')).toEqual([])
  expect(screen.queryByText('No readable content')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Download notes.md' }))
  await waitFor(() => expect(saved).toHaveLength(1))
  expect(requested('/v1/projects/documents/get')).toEqual([
    { key: KEY, projectId: project.id, documentId: notes.id },
  ])
  expect(await saved[0].blob.text()).toBe(notes.content)
})

it("downloads a document's uploaded file under the document's name and type", async () => {
  const report = {
    ...projectDocument('doc-report', 'report.pdf'),
    contentType: 'application/pdf',
    hasFile: true,
  }
  routes['/v1/projects/get'] = () => ({
    ...structuredClone(project),
    documents: [report],
  })
  client.download.mockResolvedValue(
    new Blob(['%PDF-1.7'], { type: 'application/octet-stream' }),
  )
  const saved = captureSavedFiles()
  render(projectView())
  await openDocuments()

  fireEvent.click(screen.getByRole('button', { name: 'Download report.pdf' }))

  await waitFor(() => expect(saved).toHaveLength(1))
  expect(client.download).toHaveBeenCalledExactlyOnceWith(
    '/v1/projects/documents/download',
    { key: KEY, projectId: project.id, documentId: report.id },
    expect.any(AbortSignal),
  )
  expect(saved[0].name).toBe('report.pdf')
  expect(saved[0].blob.type).toBe('application/pdf')
  expect(await saved[0].blob.text()).toBe('%PDF-1.7')
  expect(page.toast).not.toHaveBeenCalled()
})

it.each([
  { filename: 'notes.md', savedAs: 'notes.md', type: 'text/markdown' },
  { filename: 'TODO.TXT', savedAs: 'TODO.TXT', type: 'text/plain' },
  { filename: 'report.pdf', savedAs: 'report.pdf.md', type: 'text/markdown' },
])(
  'saves the text of $filename, whose file is not kept, as $savedAs',
  async ({ filename, savedAs, type }) => {
    const textOnly = projectDocument('doc-text', filename)
    routes['/v1/projects/get'] = () => ({
      ...structuredClone(project),
      documents: [textOnly],
    })
    const saved = captureSavedFiles()
    render(projectView())
    await openDocuments()

    fireEvent.click(
      screen.getByRole('button', { name: `Download ${filename}` }),
    )

    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0].name).toBe(savedAs)
    expect(saved[0].blob.type).toBe(`${type};charset=utf-8`)
    expect(await saved[0].blob.text()).toBe(textOnly.content)
    expect(client.download).not.toHaveBeenCalled()
  },
)

it('says so when a document cannot be downloaded', async () => {
  routes['/v1/projects/get'] = () => ({
    ...structuredClone(project),
    documents: [{ ...notes, hasFile: true }],
  })
  client.download.mockRejectedValue(
    new HarnessError({
      code: 'THREAD_NOT_FOUND',
      action: 'stop',
      message: 'The document has no file',
    }),
  )
  const saved = captureSavedFiles()
  render(projectView())
  await openDocuments()

  fireEvent.click(screen.getByRole('button', { name: 'Download notes.md' }))

  await waitFor(() =>
    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Failed to download document',
      description: 'The document could not be downloaded. Please try again.',
      variant: 'destructive',
    }),
  )
  expect(saved).toEqual([])
})

// Signs in to a harness that replaces a project document an upload names.
function signInWithDocumentVersions() {
  signIn({
    cloud: true,
    session: {
      ...testSession,
      features: { ...testSession.features, documentVersions: true },
    },
  })
  answerRoutes()
}

// Picks a file in the picker the page opens next, as the user would.
function pickWhenAsked(file: File) {
  vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (
    this: HTMLInputElement,
  ) {
    fireEvent.change(this, { target: { files: [file] } })
  })
}

it('replaces a document with the file picked for it, as a new version', async () => {
  signInWithDocumentVersions()
  routes['/v1/projects/get'] = () => ({
    ...structuredClone(project),
    documents: [notes, plan],
  })
  const held = holdUploads()
  render(projectView())
  await openDocuments()
  const revised = new File(['# Revised'], 'notes-v2.md', {
    type: 'text/markdown',
  })
  pickWhenAsked(revised)

  fireEvent.click(screen.getByRole('button', { name: 'Replace notes.md' }))

  await waitFor(() => expect(client.upload).toHaveBeenCalledOnce())
  const [path, file, fields, signal] = client.upload.mock.calls[0]
  expect(path).toBe('/v1/projects/documents/upload')
  expect(file).toBe(revised)
  // The harness reads the ids before the file, so the form names them first.
  expect(Object.entries(fields)).toEqual([
    ['key', KEY],
    ['projectId', project.id],
    ['documentId', notes.id],
  ])
  expect(signal).toBeInstanceOf(AbortSignal)
  expect(screen.getByText('Uploading...')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Remove notes.md' })).toBeEnabled()

  const replaced = { ...notes, filename: revised.name, content: '# Revised' }
  routes['/v1/projects/get'] = () => ({
    ...structuredClone(project),
    documents: [replaced, plan],
  })
  await act(async () => held.get(revised.name)!.resolve(replaced))

  expect(
    await screen.findByRole('button', { name: 'Replace notes-v2.md' }),
  ).toBeEnabled()
  expect(
    screen.queryByRole('button', { name: 'Replace notes.md' }),
  ).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Replace plan.md' })).toBeEnabled()
  expect(screen.queryByText('Uploading...')).not.toBeInTheDocument()
  expect(requested('/v1/projects/get')).toHaveLength(2)
  expect(page.toast).not.toHaveBeenCalled()
})

it("refuses a replacement over the session's limit before uploading it", async () => {
  signInWithDocumentVersions()
  routes['/v1/projects/get'] = () => ({
    ...structuredClone(project),
    documents: [notes],
  })
  render(projectView())
  await openDocuments()
  // The session takes project documents up to 500 bytes.
  pickWhenAsked(new File([new Uint8Array(501)], 'notes.md'))

  fireEvent.click(screen.getByRole('button', { name: 'Replace notes.md' }))

  await waitFor(() =>
    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Upload failed',
      description: 'Text file exceeds the limit of 500 B.',
      variant: 'destructive',
    }),
  )
  expect(client.upload).not.toHaveBeenCalled()
  expect(screen.queryByText('Uploading...')).not.toBeInTheDocument()
  expect(requested('/v1/projects/get')).toHaveLength(1)
})

it('offers no replacement from a harness that only adds documents', async () => {
  routes['/v1/projects/get'] = () => ({
    ...structuredClone(project),
    documents: [notes],
  })
  render(projectView())
  await openDocuments()

  expect(
    screen.getByRole('button', { name: 'Download notes.md' }),
  ).toBeEnabled()
  expect(
    screen.queryByRole('button', { name: 'Replace notes.md' }),
  ).not.toBeInTheDocument()
})

it('opens the project list in the chat sidebar after leaving a project, keeping the chats open', async () => {
  sessionStorage.setItem(UI_SIDEBAR_CHAT_HISTORY_EXPANDED, 'true')
  render(projectView())
  await screen.findByRole('heading', { name: project.name })

  fireEvent.click(screen.getByRole('button', { name: 'Exit Project' }))

  expect(
    await screen.findByRole('button', { name: 'Projects', expanded: true }),
  ).toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: 'Chats', expanded: true }),
  ).toBeInTheDocument()
  expect(
    await screen.findByRole('link', { name: new RegExp(`^${project.name}`) }),
  ).toBeInTheDocument()
})

it('lists the projects by their latest activity, counting chats active since they were listed', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-25T13:00:00Z') })
  // As the harness lists them, the last active first. Planning comes from
  // a harness that does not say when a project was last active.
  const taxes = {
    ...project,
    id: 'project-taxes',
    name: 'Taxes',
    updatedAt: '2026-01-01T13:00:00Z',
    activityAt: '2026-10-24T13:00:00Z',
  }
  const planningListed = { ...planning, updatedAt: '2026-10-22T13:00:00Z' }
  const research = { ...project, activityAt: '2026-10-01T13:00:00Z' }
  routes['/v1/projects/list'] = () => ({
    projects: [taxes, planningListed, research],
    nextCursor: null,
  })
  // A chat of Research was active after the projects were listed.
  routes['/v1/threads/list'] = () =>
    listPage([mainChat, { ...projectChat, activityAt: '2026-10-25T12:00:00Z' }])
  const listedProjects = () =>
    screen
      .getAllByRole('link')
      .filter((link) =>
        /^\/project\/[^/]+$/.test(link.getAttribute('href') ?? ''),
      )
      .map((link) => link.textContent)
  render(routeView({}))

  const projectsSection = await screen.findByRole('button', {
    name: 'Projects',
  })
  if (projectsSection.getAttribute('aria-expanded') !== 'true')
    fireEvent.click(projectsSection)
  await waitFor(() =>
    expect(listedProjects()).toEqual([
      'ResearchUpdated 1h ago',
      'TaxesUpdated 1d ago',
      'PlanningUpdated 3d ago',
    ]),
  )
})

it("dates an open project by its chats' latest activity", async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-25T13:00:00Z') })
  routes['/v1/threads/list'] = () =>
    listPage([{ ...projectChat, activityAt: '2026-10-25T12:00:00Z' }])
  render(projectView())

  const heading = await screen.findByRole('heading', { name: project.name })
  expect(
    await within(heading.parentElement!).findByText('Updated 1h ago'),
  ).toBeInTheDocument()
})

it("leaves a project mid-drag for the open chat's own address, which lists every chat", async () => {
  installHoverClock()
  routes['/v1/threads/get'] = () => structuredClone(openProjectChat)
  const { rerender } = render(
    routeView({ projectId: project.id, chatId: projectChat.id }),
  )
  await screen.findByText('What did the survey find?')
  await screen.findByTitle('Rename project')
  await screen.findByRole('link', { name: projectChat.title })
  chatPage.router.replace.mockClear()

  dragOntoExitProject(projectChat.title)

  expect(chatPage.router.replace).toHaveBeenCalledExactlyOnceWith(
    `/chat/${projectChat.id}`,
    undefined,
    { shallow: true },
  )
  rerender(routeView({ chatId: projectChat.id }))
  expect(
    await screen.findByRole('link', { name: mainChat.title }),
  ).toBeInTheDocument()
  expect(screen.getByText('What did the survey find?')).toBeInTheDocument()
  expect(chatPage.router.replace).toHaveBeenCalledOnce()
  expect(chatPage.router.push).not.toHaveBeenCalled()
})

it('opens a project chosen after leaving another mid-drag, before the address has changed', async () => {
  installHoverClock()
  routes['/v1/projects/list'] = () => ({
    projects: [project, planning],
    nextCursor: null,
  })
  const opening = deferred<unknown>()
  routes['/v1/projects/get'] = (input) =>
    input.id === planning.id ? opening.promise : structuredClone(project)
  const { rerender } = render(projectView())
  await screen.findByTitle('Rename project')
  await screen.findByRole('link', { name: projectChat.title })

  dragOntoExitProject(projectChat.title)
  expect(chatPage.router.replace).toHaveBeenLastCalledWith('/', undefined, {
    shallow: true,
  })
  fireEvent.click(await screen.findByRole('link', { name: /^Planning/ }))
  await waitFor(() =>
    expect(requested('/v1/projects/get')).toEqual([
      { key: KEY, id: project.id },
      { key: KEY, id: planning.id },
    ]),
  )
  rerender(routeView({}))
  await act(async () => opening.resolve(structuredClone(planning)))

  expect(await screen.findByTitle('Rename project')).toHaveTextContent(
    planning.name,
  )
  expect(chatPage.router.replace).toHaveBeenLastCalledWith(
    `/project/${planning.id}`,
    undefined,
    { shallow: true },
  )
})

// Drops files on the chat page, as from the desktop.
function dropFiles(files: File[]) {
  fireEvent.drop(screen.getByRole('textbox', { name: 'Message' }), {
    dataTransfer: { files, types: ['Files'] },
  })
}

// Holds each project document upload until the test answers it.
function holdUploads() {
  const held = new Map<string, ReturnType<typeof deferred<unknown>>>()
  client.upload.mockImplementation(async (_path: string, file: File) => {
    const upload = deferred<unknown>()
    held.set(file.name, upload)
    return upload.promise
  })
  return held
}

const uploadsSent = () =>
  client.upload.mock.calls.map(([path, file, fields]) => [
    path,
    (file as File).name,
    fields,
  ])

it('adds files from the composer to the project, showing them all uploading in its documents', async () => {
  sessionStorage.setItem(UI_SIDEBAR_OPEN, 'false')
  const held = holdUploads()
  render(projectView())
  await screen.findByTitle('Rename project')

  dropFiles([droppedFile(notes, '# Notes'), droppedFile(plan, '# Plan')])
  fireEvent.click(
    await screen.findByRole('button', { name: 'Yes, add to project' }),
  )

  await waitFor(() =>
    expect(uploadsSent()).toEqual([
      [
        '/v1/projects/documents/upload',
        notes.filename,
        { key: KEY, projectId: project.id },
      ],
      [
        '/v1/projects/documents/upload',
        plan.filename,
        { key: KEY, projectId: project.id },
      ],
    ]),
  )
  expect(
    screen.getByRole('button', { name: 'Close sidebar' }),
  ).toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: /^Documents/, expanded: true }),
  ).toBeInTheDocument()
  expect(screen.getAllByText('Uploading...')).toHaveLength(2)

  routes['/v1/projects/get'] = () => ({
    ...structuredClone(project),
    documents: [notes, plan],
  })
  await act(async () => {
    held.get(notes.filename)!.resolve(notes)
    held.get(plan.filename)!.resolve(plan)
  })
  await waitFor(() => expect(screen.queryAllByText('Uploading...')).toEqual([]))
  expect(screen.getByRole('button', { name: 'Remove notes.md' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Remove plan.md' })).toBeEnabled()
  expect(page.toast).not.toHaveBeenCalled()
})

it('attaches every file kept for the chat alone at once, uploading them all', async () => {
  holdUploads()
  render(projectView())
  await screen.findByTitle('Rename project')

  dropFiles([droppedFile(notes, '# Notes'), droppedFile(plan, '# Plan')])
  fireEvent.click(
    await screen.findByRole('button', { name: 'No, just this chat' }),
  )

  await waitFor(() =>
    expect(uploadsSent().map(([path, name]) => [path, name])).toEqual([
      ['/v1/attachments/upload', notes.filename],
      ['/v1/attachments/upload', plan.filename],
    ]),
  )
  expect(
    screen.getByRole('button', { name: `Remove ${notes.filename}` }),
  ).toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: `Remove ${plan.filename}` }),
  ).toBeInTheDocument()
})

it('expands the documents of an open sidebar for files added from the composer', async () => {
  holdUploads()
  render(projectView())
  await screen.findByTitle('Rename project')
  expect(
    screen.getByRole('button', { name: /^Documents/, expanded: false }),
  ).toBeInTheDocument()

  dropFiles([droppedFile(notes, '# Notes')])
  fireEvent.click(
    await screen.findByRole('button', { name: 'Yes, add to project' }),
  )

  expect(
    await screen.findByRole('button', { name: /^Documents/, expanded: true }),
  ).toBeInTheDocument()
  expect(screen.getByText('Uploading...')).toBeInTheDocument()
})

it('offers a file dropped while its project loads once the project opens', async () => {
  const opening = deferred<unknown>()
  routes['/v1/projects/get'] = () => opening.promise
  render(projectView())
  await screen.findByRole('heading', { name: 'Loading...' })

  dropFiles([droppedFile(notes, '# Notes')])
  await act(async () => {})
  expect(
    screen.queryByRole('heading', { name: 'Add to project context?' }),
  ).not.toBeInTheDocument()

  await act(async () => opening.resolve(structuredClone(project)))
  expect(
    await screen.findByRole('heading', { name: 'Add to project context?' }),
  ).toBeInTheDocument()
  expect(
    screen.getByText(
      (_, element) =>
        element?.tagName === 'P' &&
        element.textContent ===
          `Would you like to add ${notes.filename} to the project context for ${project.name}?`,
    ),
  ).toBeInTheDocument()
  expect(client.upload).not.toHaveBeenCalled()
  expect(page.toast).not.toHaveBeenCalled()
})

it.each([
  {
    outcome: 'fails to load',
    finish: (opening: ReturnType<typeof deferred<unknown>>) =>
      act(async () => opening.reject(new Error('Project not found'))),
    toast: {
      title: 'Project unavailable',
      description:
        'The file was not attached because the project failed to load.',
    },
  },
  {
    outcome: 'is left for another project',
    finish: async (
      _: ReturnType<typeof deferred<unknown>>,
      rerender: (ui: React.ReactElement) => void,
    ) => {
      routes['/v1/projects/get'] = () => structuredClone(planning)
      rerender(projectView(planning.id))
      await screen.findByTitle('Rename project')
    },
    toast: {
      title: 'Upload canceled',
      description: 'The file was not attached because the project changed.',
    },
  },
])(
  'drops a file waiting for a project that $outcome',
  async ({ finish, toast }) => {
    const opening = deferred<unknown>()
    routes['/v1/projects/get'] = () => opening.promise
    const { rerender } = render(projectView())
    await screen.findByRole('heading', { name: 'Loading...' })

    dropFiles([droppedFile(notes, '# Notes')])
    await finish(opening, rerender)

    await waitFor(() =>
      expect(page.toast).toHaveBeenCalledExactlyOnceWith({
        ...toast,
        variant: 'destructive',
        position: 'top-right',
      }),
    )
    expect(
      screen.queryByRole('heading', { name: 'Add to project context?' }),
    ).not.toBeInTheDocument()
    expect(client.upload).not.toHaveBeenCalled()
  },
)

it('says project mode ended when the page leaves a loading project with a file waiting, after another project failed to load', async () => {
  const opening = deferred<unknown>()
  routes['/v1/projects/get'] = (input) => {
    if (input.id === project.id) throw new Error('Project not found')
    return opening.promise
  }
  const { rerender } = render(projectView())
  await waitFor(() => expect(requested('/v1/projects/get')).toHaveLength(1))
  rerender(projectView(planning.id))
  await waitFor(() => expect(requested('/v1/projects/get')).toHaveLength(2))
  await waitFor(() =>
    expect(screen.getByRole('heading', { name: 'Loading...' })).toBeVisible(),
  )
  dropFiles([droppedFile(notes, '# Notes')])
  await act(async () => {})

  rerender(routeView({}))

  await waitFor(() =>
    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Upload canceled',
      description: 'The file was not attached because project mode ended.',
      variant: 'destructive',
      position: 'top-right',
    }),
  )
  expect(client.upload).not.toHaveBeenCalled()
})

// The paths requested after the first request to `path`.
const requestedAfter = (path: string) => {
  const paths = client.post.mock.calls.map(([called]) => called as string)
  const index = paths.indexOf(path)
  expect(index).toBeGreaterThanOrEqual(0)
  return paths.slice(index + 1)
}

it('confirms a chat moved out of its project and lists the project without it', async () => {
  routes['/v1/threads/update'] = (input) => ({ ...projectChat, ...input })
  render(projectView())
  await screen.findByTitle('Rename project')
  await screen.findByRole('link', { name: projectChat.title })
  routes['/v1/threads/list'] = (input) =>
    listPage(
      input.projectId ? [] : [mainChat, { ...projectChat, projectId: null }],
    )

  fireEvent.click(screen.getByRole('button', { name: 'More chat options' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Move out of project' }))

  await waitFor(() =>
    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Chat removed from project',
      description: 'The chat is now in your main chat list.',
    }),
  )
  expect(requested('/v1/threads/update')).toEqual([
    { key: KEY, id: projectChat.id, projectId: null },
  ])
  expect(requestedAfter('/v1/threads/update')).toContain('/v1/threads/list')
  expect(
    await screen.findByText('No chats in this project yet.'),
  ).toBeInTheDocument()
})

it('reports a chat dropped out of its project that stays in it', async () => {
  installHoverClock()
  routes['/v1/threads/update'] = () => {
    throw new Error('Sync is unavailable')
  }
  const { rerender } = render(projectView())
  await screen.findByTitle('Rename project')
  await screen.findByRole('link', { name: projectChat.title })
  const drag = dragOntoExitProject(projectChat.title)
  rerender(routeView({}))
  const chats = await screen.findByRole('button', { name: 'Chats' })
  fireEvent.dragEnter(chats, { dataTransfer: drag })

  await act(async () => {
    fireEvent.drop(chats, { dataTransfer: drag })
  })

  await waitFor(() =>
    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Failed to remove chat',
      description: 'Please try again.',
      variant: 'destructive',
    }),
  )
  expect(requested('/v1/threads/update')).toEqual([
    { key: KEY, id: projectChat.id, projectId: null },
  ])
  expect(requestedAfter('/v1/threads/update')).toContain('/v1/threads/list')
})

it('names a new project after the projects listed and opens it', async () => {
  sessionStorage.setItem(UI_SIDEBAR_PROJECTS_EXPANDED, 'true')
  const created = { ...project, id: 'project-new', name: 'My Project #2' }
  routes['/v1/projects/create'] = () => structuredClone(created)
  routes['/v1/projects/get'] = (input) =>
    structuredClone(input.id === created.id ? created : project)
  render(routeView({}))
  await screen.findByRole('link', { name: /^Research/ })

  fireEvent.click(screen.getByRole('button', { name: 'New Project' }))

  expect(await screen.findByTitle('Rename project')).toHaveTextContent(
    created.name,
  )
  expect(requested('/v1/projects/create')).toEqual([
    { key: KEY, name: 'My Project #2', description: '' },
  ])
  expect(chatPage.router.replace).toHaveBeenLastCalledWith(
    `/project/${created.id}`,
    undefined,
    { shallow: true },
  )
  expect(page.toast).not.toHaveBeenCalled()
})

it('reports a project that could not be created', async () => {
  sessionStorage.setItem(UI_SIDEBAR_PROJECTS_EXPANDED, 'true')
  routes['/v1/projects/create'] = () => {
    throw new Error('Sync is unavailable')
  }
  render(routeView({}))
  await screen.findByRole('link', { name: /^Research/ })

  fireEvent.click(screen.getByRole('button', { name: 'New Project' }))

  await waitFor(() =>
    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Failed to create project',
      description: 'Please try again.',
      variant: 'destructive',
    }),
  )
  expect(screen.getByRole('button', { name: 'New Project' })).toBeEnabled()
  expect(requested('/v1/projects/get')).toEqual([])
})

it('says why the harness refused to create a project', async () => {
  sessionStorage.setItem(UI_SIDEBAR_PROJECTS_EXPANDED, 'true')
  routes['/v1/projects/create'] = () => {
    throw new HarnessError(
      {
        code: 'KEY_MISMATCH',
        message: 'Your chats are sealed with another key.',
        action: 'unlock',
      },
      409,
    )
  }
  render(routeView({}))
  await screen.findByRole('link', { name: /^Research/ })

  fireEvent.click(screen.getByRole('button', { name: 'New Project' }))

  await waitFor(() =>
    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Failed to create project',
      description: 'Your chats are sealed with another key.',
      variant: 'destructive',
    }),
  )
  expect(requested('/v1/projects/get')).toEqual([])
})

it('says the projects are locked while the key is refused, without listing them', async () => {
  sessionStorage.setItem(UI_SIDEBAR_PROJECTS_EXPANDED, 'true')
  publish({ keyReady: false, keyLocked: true, profileReady: false })
  render(routeView({}))
  expect(
    await screen.findByText('Your projects are locked'),
  ).toBeInTheDocument()
  expect(screen.queryByText('No projects yet')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'New Project' }),
  ).not.toBeInTheDocument()
  expect(requested('/v1/projects/list')).toEqual([])
})

it('shows the projects loading rather than missing until the key lets them be listed', async () => {
  sessionStorage.setItem(UI_SIDEBAR_PROJECTS_EXPANDED, 'true')
  publish({ keyReady: false, profileReady: false })
  const listing = deferred<unknown>()
  routes['/v1/projects/list'] = () => listing.promise
  render(routeView({}))
  await screen.findByRole('button', { name: 'New Project' })
  expect(screen.queryByText('No projects yet')).not.toBeInTheDocument()

  act(() => publish({ keyReady: true, profileReady: true }))
  await waitFor(() => expect(requested('/v1/projects/list')).toHaveLength(1))
  expect(screen.queryByText('No projects yet')).not.toBeInTheDocument()

  await act(async () => listing.resolve({ projects: [], nextCursor: null }))
  expect(screen.getByText('No projects yet')).toBeInTheDocument()
})

it('shows a project chat still replying as generating its response', async () => {
  routes['/v1/threads/list'] = () =>
    listPage([
      {
        ...projectChat,
        activeRun: {
          runId: 'run-1',
          expiresAt: '2026-10-22T12:10:00Z',
          instance: 'instance-1',
        },
      },
    ])
  render(projectView())
  const row = await screen.findByRole('link', { name: /^Project discussion/ })
  expect(within(row).getByText('Generating response')).toBeInTheDocument()
})

it("orders a project's chats by when each was created from its Sort chats menu", async () => {
  signIn({
    cloud: true,
    session: {
      ...testSession,
      features: { ...testSession.features, threadSort: true },
    },
  })
  answerRoutes()
  // The chat created first is the one last active.
  const early = {
    ...projectChat,
    id: 'early-chat',
    createdAt: '2026-10-18T12:00:00Z',
    activityAt: '2026-10-22T12:00:00Z',
  }
  const late = {
    ...projectChat,
    id: 'late-chat',
    createdAt: '2026-10-20T12:00:00Z',
    activityAt: '2026-10-20T12:00:00Z',
  }
  routes['/v1/threads/list'] = (input) =>
    listPage(input.sort === 'created' ? [late, early] : [early, late])
  const listedOrder = () =>
    screen
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'))
      .filter((href) => href?.includes('/chat/'))
  render(projectView())
  await waitFor(() =>
    expect(listedOrder()).toEqual([
      `/project/${project.id}/chat/early-chat`,
      `/project/${project.id}/chat/late-chat`,
    ]),
  )

  fireEvent.click(screen.getByRole('button', { name: 'Sort chats' }))
  fireEvent.click(
    within(await screen.findByRole('menu', { name: 'Sort chats' })).getByRole(
      'menuitemradio',
      { name: 'Date created' },
    ),
  )
  await waitFor(() =>
    expect(listedOrder()).toEqual([
      `/project/${project.id}/chat/late-chat`,
      `/project/${project.id}/chat/early-chat`,
    ]),
  )
  expect(
    requested('/v1/threads/list').map((input) =>
      JSON.parse(JSON.stringify(input)),
    ),
  ).toEqual([
    { key: KEY, projectId: project.id, limit: 100 },
    { key: KEY, projectId: project.id, limit: 100, sort: 'created' },
  ])
})

it('leaves the address of a linked project that fails to open, listing every chat again', async () => {
  routes['/v1/projects/get'] = () => {
    throw new HarnessError(
      {
        code: 'THREAD_NOT_FOUND',
        message: 'Project not found',
        action: 'stop',
      },
      404,
    )
  }
  const { rerender } = render(projectView())
  await waitFor(() =>
    expect(chatPage.router.replace).toHaveBeenCalledExactlyOnceWith(
      '/',
      undefined,
      { shallow: true },
    ),
  )
  rerender(routeView({}))
  expect(
    await screen.findByRole('link', { name: /^Weekend plans/ }),
  ).toBeInTheDocument()
})

it('leaves the address of a linked project while the key is refused, instead of loading it forever', async () => {
  publish({ keyReady: false, keyLocked: true, profileReady: false })
  render(projectView())
  await waitFor(() =>
    expect(chatPage.router.replace).toHaveBeenCalledExactlyOnceWith(
      '/',
      undefined,
      { shallow: true },
    ),
  )
  expect(
    screen.queryByRole('heading', { name: 'Loading...' }),
  ).not.toBeInTheDocument()
  expect(requested('/v1/projects/get')).toEqual([])
})

it('keeps a chat outside every project open when all projects are deleted', async () => {
  routes['/v1/threads/get'] = () =>
    structuredClone({
      ...openProjectChat,
      id: mainChat.id,
      title: mainChat.title,
      projectId: null,
    })
  routes['/v1/projects/delete-all'] = () => ({ deleted: 1 })
  render(routeView({ chatId: mainChat.id }))
  await screen.findByText('What did the survey find?')
  chatPage.router.replace.mockClear()

  fireEvent.click(screen.getByRole('button', { name: 'Close sidebar' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Settings' }))
  const settings = await screen.findByRole('dialog', { name: 'Settings' })
  fireEvent.click(within(settings).getAllByRole('button', { name: 'Data' })[0])
  fireEvent.click(
    within(settings).getByRole('button', { name: 'Delete all projects' }),
  )
  fireEvent.click(
    within(
      await screen.findByRole('dialog', { name: 'Delete all projects?' }),
    ).getByRole('button', { name: 'Delete' }),
  )

  await waitFor(() =>
    expect(page.toast).toHaveBeenCalledWith({
      title: 'All projects deleted',
      description: 'Deleted 1 project.',
    }),
  )
  expect(screen.getByText('What did the survey find?')).toBeInTheDocument()
  expect(chatPage.router.replace).not.toHaveBeenCalled()
  expect(chatPage.router.push).not.toHaveBeenCalled()
})
