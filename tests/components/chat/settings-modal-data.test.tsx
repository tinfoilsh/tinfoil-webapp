import { SettingsModal } from '@/components/chat/settings-modal'
import { SETTINGS_LOCAL_ONLY_MODE_ENABLED } from '@/constants/storage-keys'
import { localThreadStore } from '@/services/harness/local-threads'
import { HarnessError } from '@/services/harness/sse'
import type { ErrorAction, ErrorCode } from '@/services/harness/types'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { client, KEY, signIn, testSession } from '../../harness-fixture'
import {
  rawRows,
  resetChatStoresAroundEachTest,
  storedThread,
} from '../../services/harness/thread-fixture'

const page = vi.hoisted(() => ({
  isSignedIn: true,
  toast: vi.fn(),
}))

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: page.toast }),
}))
vi.mock('@clerk/react', () => ({
  useAuth: () => ({
    getToken: async () => null,
    signOut: vi.fn(),
    isSignedIn: page.isSignedIn,
  }),
  useUser: () => ({
    user: page.isSignedIn ? { id: 'alice' } : null,
  }),
}))
vi.mock('@/services/passkey', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/passkey')>()),
  loadPasskeyCredentials: vi.fn().mockResolvedValue([]),
}))
vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}))

const LOCAL_ID = '8233746419000_1c4e7a52-9a2b-4f7e-8d1a-5b6c7d8e9f00'

let downloads: { name: string; blob: Blob }[]

function connect({ cloud = false }: { cloud?: boolean } = {}) {
  signIn({ userId: page.isSignedIn ? 'alice' : null, cloud })
}

function renderData(props: Partial<Parameters<typeof SettingsModal>[0]> = {}) {
  render(
    <SettingsModal
      isOpen
      setIsOpen={vi.fn()}
      isDarkMode={false}
      themeMode="light"
      setThemeMode={vi.fn()}
      isClient
      onOpenPromptLibrary={vi.fn()}
      onDeleteAllChats={vi.fn()}
      encryptionKey={null}
      initialTab="data"
      isSignedIn={page.isSignedIn}
      isPremium={false}
      {...props}
    />,
  )
}

const deviceChat = storedThread(LOCAL_ID, {
  title: 'Garden plans',
  titleState: 'manual',
  createdAt: '2026-04-01T09:00:00Z',
  updatedAt: '2026-04-01T09:05:00Z',
  messages: [
    {
      id: 'u1',
      role: 'user',
      createdAt: '2026-04-01T09:00:01Z',
      content: 'When do I plant?',
    },
    {
      id: 'a1',
      role: 'assistant',
      createdAt: '2026-04-01T09:00:05Z',
      content: 'In May.',
      timeline: [{ id: 'a1-c', type: 'content', content: 'In May.' }],
    },
  ],
})

resetChatStoresAroundEachTest()

beforeEach(() => {
  page.isSignedIn = true
  page.toast.mockReset()
  downloads = []
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    downloads.push({ name: '', blob: blob as Blob })
    return `blob:export-${downloads.length}`
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads[downloads.length - 1].name = this.download
  })
})

async function exportChats() {
  fireEvent.click(screen.getByRole('button', { name: 'Export Chats' }))
  await waitFor(() => expect(page.toast).toHaveBeenCalled())
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Export Chats' })).toBeEnabled(),
  )
}

const FORK_ID = '8233746418000_2d5f8b63-0a3c-4f8e-9e2b-6c7d8e9f0a11'
const photo = {
  id: 'att_photo',
  kind: 'image' as const,
  fileName: 'photo.png',
  mimeType: 'image/jpeg',
  size: 5,
  base64: 'bW9kZWw=',
}
const ORIGINAL = { base64: 'b3JpZ2luYWw=', mimeType: 'image/png' }
// A chat with an image whose picked file this device keeps, and its fork,
// which keeps the same attachment.
const photoChat = storedThread(LOCAL_ID, {
  ...deviceChat,
  messages: [{ ...deviceChat.messages[0], attachments: [photo] }],
})
const photoFork = storedThread(FORK_ID, {
  ...photoChat,
  id: FORK_ID,
  title: 'Garden plans (fork)',
  updatedAt: '2026-04-01T09:00:00Z',
})
const ARCHIVE = new Uint8Array([80, 75, 3, 4, 1])

async function keepPhotoChats(scope: 'device' | 'tab') {
  const store = localThreadStore(scope)
  for (const thread of [photoChat, photoFork])
    await store.update(thread.id, () => thread, new Map([[photo.id, ORIGINAL]]))
}

function answerExport() {
  client.multipart.mockResolvedValue(
    new Response(new Blob([ARCHIVE]), {
      headers: { 'Content-Type': 'application/zip' },
    }),
  )
}

// The account's cloud chats, of which the harness lists the first.
function answerCloudChats(threads: object[]) {
  client.post.mockImplementation(async (path: string) => {
    if (path !== '/v1/threads/list') throw new Error(`Unexpected ${path}`)
    return { threads: threads.slice(0, 1), nextCursor: null }
  })
}

// The parts of the one multipart request, in order: JSON parts parsed, and
// files by name, type and content.
async function sentForm() {
  expect(client.multipart).toHaveBeenCalledOnce()
  const [path, form] = client.multipart.mock.calls[0] as [string, FormData]
  return {
    path,
    parts: await Promise.all(
      [...form.entries()].map(async ([name, value]) =>
        typeof value === 'string'
          ? [name, JSON.parse(value)]
          : [name, value.name, value.type, await value.text()],
      ),
    ),
  }
}

describe('exporting chats from the Data tab', () => {
  it('sends the chats on this device and their originals once without cloud sync', async () => {
    connect()
    await keepPhotoChats('device')
    answerExport()
    renderData()

    await exportChats()

    expect(await sentForm()).toEqual({
      path: '/v1/export',
      parts: [
        ['options', { format: 'conversations' }],
        ['thread', photoFork],
        ['file', photo.id, 'image/png', 'original'],
        ['thread', photoChat],
      ],
    })
    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Export complete',
      description: 'Exported 2 conversations successfully.',
    })
    expect(downloads.map(({ name }) => name)).toEqual(['tinfoil-chats.zip'])
    expect(new Uint8Array(await downloads[0].blob.arrayBuffer())).toEqual(
      ARCHIVE,
    )
  })

  it('sends the content key with cloud sync, for the stored chats', async () => {
    connect({ cloud: true })
    await keepPhotoChats('device')
    answerExport()
    renderData()

    await exportChats()

    expect((await sentForm()).parts).toEqual([
      ['options', { format: 'conversations', key: KEY }],
      ['thread', photoFork],
      ['file', photo.id, 'image/png', 'original'],
      ['thread', photoChat],
    ])
    expect(downloads.map(({ name }) => name)).toEqual(['tinfoil-chats.zip'])
  })

  it('says when there is nothing to export', async () => {
    connect()
    renderData()

    await exportChats()

    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'No chats to export',
      description: 'You have no chats to export yet.',
      variant: 'destructive',
    })
    expect(client.multipart).not.toHaveBeenCalled()
    expect(downloads).toEqual([])
  })

  it('says when a cloud account has nothing to export', async () => {
    connect({ cloud: true })
    answerCloudChats([])
    renderData()

    await exportChats()

    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'No chats to export',
      description: 'You have no chats to export yet.',
      variant: 'destructive',
    })
    expect(client.post).toHaveBeenCalledExactlyOnceWith(
      '/v1/threads/list',
      { key: KEY, limit: 1 },
      expect.any(AbortSignal),
    )
    expect(client.multipart).not.toHaveBeenCalled()
    expect(downloads).toEqual([])
  })

  it("keeps the chat service's reason an export failed in the Data tab, and tries again", async () => {
    connect({ cloud: true })
    answerCloudChats([deviceChat])
    client.multipart.mockRejectedValueOnce(
      new HarnessError(
        {
          code: 'UPSTREAM_REFUSED',
          message: 'The storage service could not fetch the data in time',
          action: 'retry',
        },
        502,
      ),
    )
    renderData()

    await exportChats()

    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Export failed',
      description: 'The storage service could not fetch the data in time',
      variant: 'destructive',
    })
    // The report outlasts the toast, as the user moves around the settings.
    fireEvent.click(screen.getAllByRole('button', { name: 'General' })[0])
    fireEvent.click(screen.getAllByRole('button', { name: 'Data' })[0])
    expect(screen.getByRole('status')).toHaveTextContent(
      'The storage service could not fetch the data in time',
    )
    expect(downloads).toEqual([])

    answerExport()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Your chats were exported.',
      ),
    )
    expect(client.multipart).toHaveBeenCalledTimes(2)
    expect(downloads.map(({ name }) => name)).toEqual(['tinfoil-chats.zip'])
  })

  it('shows what a running export has received, and cancels it', async () => {
    connect()
    await keepPhotoChats('device')
    // An archive that arrives as it is sent, and ends when its request is
    // aborted, as a fetched body does.
    let send!: ReadableStreamDefaultController<Uint8Array>
    client.multipart.mockImplementation(
      async (_path: string, _form: FormData, signal: AbortSignal) =>
        new Response(
          new ReadableStream<Uint8Array>({
            start: (controller) => {
              send = controller
              signal.addEventListener(
                'abort',
                () => controller.error(signal.reason),
                { once: true },
              )
            },
          }),
        ),
    )
    renderData()

    fireEvent.click(screen.getByRole('button', { name: 'Export Chats' }))
    expect(await screen.findByText(/Preparing your chats/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Exporting...' })).toBeDisabled()
    await waitFor(() => expect(send).toBeDefined())
    send.enqueue(new Uint8Array(2048))
    expect(
      await screen.findByText(/Downloading archive\.\.\. 2\.0 KB/),
    ).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(
      await screen.findByText('Export canceled. No file was saved.'),
    ).toBeVisible()
    expect((client.multipart.mock.calls[0][2] as AbortSignal).aborted).toBe(
      true,
    )
    expect(page.toast).not.toHaveBeenCalled()
    expect(downloads).toEqual([])
  })

  it('says how many items an export could not include', async () => {
    connect()
    await keepPhotoChats('device')
    const { BlobWriter, TextReader, ZipWriter } = await import('@zip.js/zip.js')
    const zip = new ZipWriter(new BlobWriter('application/zip'), {
      useWebWorkers: false,
    })
    await zip.add('conversations.json', new TextReader('[]'))
    await zip.add(
      'manifest.json',
      new TextReader(
        JSON.stringify({
          version: 1,
          warnings: [
            'Could not fetch attachment att_photo',
            'Could not read chat chat-2',
          ],
        }),
      ),
    )
    client.multipart.mockResolvedValue(new Response(await zip.close()))
    renderData()

    await exportChats()

    const leftOut =
      "2 items could not be included. The archive's manifest.json lists them."
    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Export complete',
      description: `Exported 2 conversations successfully. ${leftOut}`,
    })
    expect(screen.getByRole('status')).toHaveTextContent(leftOut)
  })

  it("exports guest chats when signed out, never an account's chats on this device", async () => {
    await localThreadStore('device').update(FORK_ID, () =>
      storedThread(FORK_ID, { title: 'Account chat' }),
    )
    page.isSignedIn = false
    connect()
    const tabChat = storedThread(LOCAL_ID, { title: 'Tab chat' })
    await localThreadStore('guest').update(LOCAL_ID, () => tabChat)
    answerExport()
    renderData()

    await exportChats()

    expect(await sentForm()).toEqual({
      path: '/v1/export',
      parts: [
        ['options', { format: 'conversations' }],
        ['thread', tabChat],
      ],
    })
    expect(screen.getByRole('status')).toHaveTextContent(
      'Exported 1 conversation successfully.',
    )
    expect(downloads.map(({ name }) => name)).toEqual(['tinfoil-chats.zip'])
  })

  it('explains an export refused while other archives fill the temporary space', async () => {
    connect({ cloud: true })
    answerCloudChats([deviceChat])
    client.multipart.mockRejectedValue(
      new HarnessError(
        {
          code: 'TEMP_SPACE_BUSY',
          message: 'retry shortly',
          action: 'retry',
          retryAfter: 30,
        },
        503,
      ),
    )
    renderData()

    await exportChats()

    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Export failed',
      description:
        'The chat service is busy with other archives. Try again shortly.',
      variant: 'destructive',
    })
    expect(downloads).toEqual([])
  })

  it('explains a Claude projects export refused while other archives fill the temporary space', async () => {
    connect({ cloud: true })
    client.multipart.mockRejectedValue(
      new HarnessError(
        {
          code: 'TEMP_SPACE_BUSY',
          message: 'retry shortly',
          action: 'retry',
          retryAfter: 30,
        },
        503,
      ),
    )
    renderData({ isPremium: true })

    fireEvent.click(
      screen.getByRole('button', { name: 'Export Projects for Claude' }),
    )

    expect(
      await screen.findByText(
        'The chat service is busy with other archives. Try again shortly.',
      ),
    ).toBeVisible()
    const [path, form] = client.multipart.mock.calls[0] as [string, FormData]
    expect([path, JSON.parse(form.get('options') as string)]).toEqual([
      '/v1/export',
      { format: 'claude-projects', key: KEY },
    ])
    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Export failed',
      description:
        'The chat service is busy with other archives. Try again shortly.',
      variant: 'destructive',
    })
    expect(downloads).toEqual([])
  })

  // Claude's projects.json, as the chat service writes it.
  const claudeProject = (uuid: string, docs: string[]) => ({
    uuid,
    name: uuid,
    description: '',
    prompt_template: '',
    created_at: '2026-04-01T09:00:00.000Z',
    updated_at: '2026-04-01T09:00:00.000Z',
    docs: docs.map((filename) => ({
      uuid: `${uuid}-${filename}`,
      filename,
      content: `The text of ${filename}`,
      created_at: '2026-04-01T09:00:00.000Z',
    })),
  })

  async function exportProjects(projects: unknown, cloud = true) {
    connect({ cloud })
    client.multipart.mockResolvedValue(
      new Response(JSON.stringify(projects), {
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    renderData({ isPremium: true })
    fireEvent.click(
      screen.getByRole('button', { name: 'Export Projects for Claude' }),
    )
    await waitFor(() => expect(page.toast).toHaveBeenCalled())
  }

  it.each([true, false])(
    'saves the projects for Claude and says how many were exported (cloud sync: %s)',
    async (cloud) => {
      const projects = [
        claudeProject('garden', ['beds.md', 'seeds.md']),
        claudeProject('kitchen', ['pantry.md']),
      ]
      await exportProjects(projects, cloud)

      const [path, form] = client.multipart.mock.calls[0] as [string, FormData]
      expect([path, JSON.parse(form.get('options') as string)]).toEqual([
        '/v1/export',
        { format: 'claude-projects', key: KEY },
      ])

      expect(page.toast).toHaveBeenCalledExactlyOnceWith({
        title: 'Export complete',
        description: 'Exported 2 projects for Claude.',
      })
      expect(screen.getByRole('status')).toHaveTextContent(
        'Exported 2 projects and 3 documents.',
      )
      expect(downloads.map(({ name }) => name)).toEqual(['projects.json'])
      expect(JSON.parse(await downloads[0].blob.text())).toEqual(projects)
    },
  )

  it('saves nothing and reports an export for Claude that is not a project list', async () => {
    await exportProjects({ projects: [] })

    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Export failed',
      description: 'The chat service returned an invalid export.',
      variant: 'destructive',
    })
    expect(screen.getByRole('status')).toHaveTextContent(
      'The chat service returned an invalid export.',
    )
    expect(downloads).toEqual([])
  })

  it('saves nothing when there are no projects to export for Claude', async () => {
    await exportProjects([])

    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'No projects exported',
      description: 'You have no projects to export yet.',
      variant: 'destructive',
    })
    expect(screen.getByRole('status')).toHaveTextContent(
      'Exported 0 projects and 0 documents.',
    )
    expect(downloads).toEqual([])
  })
})

// Confirms a deletion in the dialog that asks for it.
async function confirmDeletion(dialog: string) {
  fireEvent.click(
    within(await screen.findByRole('dialog', { name: dialog })).getByRole(
      'button',
      { name: 'Delete' },
    ),
  )
}

describe('deleting all projects from the Data tab', () => {
  it.each([
    { deleted: 3, cloud: true, description: 'Deleted 3 projects.' },
    { deleted: 1, cloud: false, description: 'Deleted 1 project.' },
  ])(
    'says how many projects the chat service deleted ($deleted, cloud sync: $cloud)',
    async ({ deleted, cloud, description }) => {
      connect({ cloud })
      client.post.mockImplementation(async (path: string) => {
        if (path === '/v1/projects/delete-all') return { deleted }
        if (path === '/v1/projects/list')
          return { projects: [], nextCursor: null }
        throw new Error(`Unexpected request: ${path}`)
      })
      renderData({ isPremium: true })

      fireEvent.click(
        screen.getByRole('button', { name: 'Delete all projects' }),
      )
      await confirmDeletion('Delete all projects?')

      await waitFor(() =>
        expect(page.toast).toHaveBeenCalledExactlyOnceWith({
          title: 'All projects deleted',
          description,
        }),
      )
      expect(
        client.post.mock.calls
          .filter(([path]) => path === '/v1/projects/delete-all')
          .map(([, input]) => input),
      ).toEqual([{ key: KEY }])
    },
  )
})

describe('deleting all chats from the Data tab', () => {
  const keepingFavorites = {
    ...testSession,
    features: { ...testSession.features, keepPinned: true },
  }
  const deleteAll = async () => {
    fireEvent.click(
      await screen.findByRole('button', { name: 'Delete all saved chats' }),
    )
    await confirmDeletion('Delete all saved chats?')
  }

  it('keeps the favorites unless the user unchecks them', async () => {
    signIn({ userId: 'alice', cloud: true, session: keepingFavorites })
    const onDeleteAllChats = vi.fn(async () => ({
      cloudDeletionCompleted: true,
    }))
    renderData({ onDeleteAllChats })

    await deleteAll()
    const keepFavorites = screen.getByRole('checkbox', {
      name: 'Keep favorites',
    })
    // The box ignores clicks until the deletion finishes.
    await waitFor(() => expect(keepFavorites).toBeEnabled())
    fireEvent.click(keepFavorites)
    await deleteAll()

    await waitFor(() => expect(onDeleteAllChats).toHaveBeenCalledTimes(2))
    expect(onDeleteAllChats.mock.calls).toEqual([
      [{ keepFavorites: true }],
      [{ keepFavorites: false }],
    ])
  })

  it('deletes nothing until the dialog confirms it', async () => {
    connect()
    const onDeleteAllChats = vi.fn(async () => ({
      cloudDeletionCompleted: false,
    }))
    renderData({ onDeleteAllChats })

    fireEvent.click(
      screen.getByRole('button', { name: 'Delete all saved chats' }),
    )
    fireEvent.click(
      within(
        await screen.findByRole('dialog', { name: 'Delete all saved chats?' }),
      ).getByRole('button', { name: 'Cancel' }),
    )
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: 'Delete all saved chats?' }),
      ).not.toBeInTheDocument(),
    )
    expect(onDeleteAllChats).not.toHaveBeenCalled()
    await deleteAll()

    await waitFor(() =>
      expect(onDeleteAllChats).toHaveBeenCalledExactlyOnceWith({
        keepFavorites: false,
      }),
    )
  })
})

// Picks files in a source's import panel, as its file picker would.
function pickFiles(provider: string, files: File[], input = 0) {
  const toggle = screen.getByRole('button', { name: `Import from ${provider}` })
  if (toggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(toggle)
  const panel = document.getElementById(toggle.getAttribute('aria-controls')!)!
  fireEvent.change(panel.querySelectorAll('input[type="file"]')[input], {
    target: { files },
  })
}

const chatGptExport = new File(
  ['[{"title":"Plants","mapping":{}}]'],
  'conversations.json',
  { type: 'application/json' },
)

const tinfoilBackup = new File([ARCHIVE], 'tinfoil-backup.zip', {
  type: 'application/zip',
})

async function claudeZip(name: string, entries: Record<string, unknown>) {
  const { BlobWriter, TextReader, ZipWriter } = await import('@zip.js/zip.js')
  const zip = new ZipWriter(new BlobWriter('application/zip'), {
    useWebWorkers: false,
  })
  for (const [filename, data] of Object.entries(entries))
    await zip.add(filename, new TextReader(JSON.stringify(data)))
  return new File([await zip.close()], name, { type: 'application/zip' })
}

function connectForImport() {
  connect({ cloud: true })
  client.post.mockImplementation(async (path: string) => {
    if (path === '/v1/projects/list') return { projects: [], nextCursor: null }
    if (path === '/v1/import/status')
      return { status: 'completed', imported: 1, failed: 0, total: 1 }
    throw new Error(`Unexpected ${path}`)
  })
}

const claudeExportBase =
  'https://claude.ai/export/11111111-2222-4333-8444-555555555555/download/'

function claudePart(category: string, part = 0) {
  return {
    category,
    part,
    filename: `${category}-${String(part).padStart(3, '0')}.zip`,
    export_url: `${claudeExportBase}example-${category}-${part}`,
  }
}

function manifestFile(
  parts: ReturnType<typeof claudePart>[],
  name = 'manifest.json',
) {
  return new File(
    [
      JSON.stringify({
        version: '1.0',
        instructions: 'Untrusted text in the manifest',
        created_at: new Date().toISOString(),
        total_files: parts.length,
        data_files: parts,
      }),
    ],
    name,
  )
}

// A chat the chat service converted for this device, with its image's copy
// for models.
const herbs = {
  id: 'att_herbs',
  kind: 'image' as const,
  fileName: 'herbs.png',
  mimeType: 'image/png',
  size: 8,
  base64: 'bW9kZWw=',
}
const imported = storedThread('import_plants', {
  title: 'Plants',
  titleState: 'generated',
  messages: [
    {
      id: 'u1',
      role: 'user',
      createdAt: '2026-01-01T10:00:01Z',
      content: 'Which herbs?',
      attachments: [herbs],
    },
  ],
})
// The chat as the import's line carries it, with the original inline.
const importedLine = {
  ...imported,
  messages: [
    {
      ...imported.messages[0],
      attachments: [{ ...herbs, originalBase64: 'b3JpZ2luYWw=' }],
    },
  ],
}

// An import's response: a line per chat for this device, then the last line.
function answerImport(threads: object[], done: object) {
  client.multipart.mockResolvedValue(
    new Response(
      [...threads.map((thread) => ({ thread })), { done }]
        .map((line) => `${JSON.stringify(line)}\n`)
        .join(''),
    ),
  )
}

describe('importing chats from the Data tab', () => {
  async function importStaged(label = 'Import conversations') {
    fireEvent.click(await screen.findByRole('button', { name: label }))
    await waitFor(() => expect(page.toast).toHaveBeenCalled())
  }

  it('uses one Tinfoil picker and imports to the cloud even when the Local tab is enabled', async () => {
    connect({ cloud: true })
    localStorage.setItem(SETTINGS_LOCAL_ONLY_MODE_ENABLED, 'true')
    answerImport([], { jobId: 'cloud-import', warnings: [] })
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/projects/list')
        return { projects: [], nextCursor: null }
      if (path !== '/v1/import/status') throw new Error(`Unexpected ${path}`)
      return { status: 'completed', imported: 1, failed: 0, total: 1 }
    })
    renderData({ isPremium: true, encryptionKey: KEY })
    const toggle = screen.getByRole('button', { name: /^Import from Tinfoil/ })
    fireEvent.click(toggle)
    const panel = document.getElementById(
      toggle.getAttribute('aria-controls')!,
    )!
    expect(within(panel).queryByRole('checkbox')).toBeNull()
    const inputs =
      panel.querySelectorAll<HTMLInputElement>('input[type="file"]')
    expect(inputs).toHaveLength(1)
    expect(inputs[0].accept.split(',')).toEqual(
      expect.arrayContaining(['.zip', '.json']),
    )
    const file = new File(['[{"title":"Plants"}]'], 'tinfoil.json', {
      type: 'application/json',
    })
    pickFiles('Tinfoil', [file])

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Import complete.'),
    )
    expect(await sentForm()).toEqual({
      path: '/v1/import',
      parts: [
        ['options', { target: 'cloud', key: KEY }],
        ['file', file.name, file.type, await file.text()],
      ],
    })
    expect(
      client.post.mock.calls.map(([path, input]) => [path, input]),
    ).toEqual([
      ['/v1/import/status', { jobId: 'cloud-import' }],
      ['/v1/projects/list', { key: KEY, cursor: null }],
    ])
  })

  it('requires Cloud Sync for Tinfoil imports even with an existing key', async () => {
    connect()
    renderData({ isPremium: true, encryptionKey: KEY })
    fireEvent.click(screen.getByRole('button', { name: 'Import from Tinfoil' }))
    expect(screen.queryByRole('button', { name: 'Select File' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Import chats' }))
    expect(
      await screen.findByRole('dialog', {
        name: 'Enable Cloud Sync to import chats?',
      }),
    ).toBeVisible()
    expect(client.multipart).not.toHaveBeenCalled()
  })

  it('routes locked Tinfoil imports to Cloud Sync even when a local key exists', () => {
    signIn({ userId: 'alice', cloud: true, locked: true })
    renderData({ isPremium: true, encryptionKey: KEY })
    const toggle = screen.getByRole('button', { name: 'Import from Tinfoil' })
    fireEvent.click(toggle)
    const panel = document.getElementById(
      toggle.getAttribute('aria-controls')!,
    )!
    expect(panel.querySelector('input[type="file"]')).toBeNull()
    fireEvent.click(
      within(panel).getByRole('button', { name: 'Unlock your encryption key' }),
    )
    expect(
      screen.getByRole('checkbox', { name: 'Encrypted Cloud Sync' }),
    ).toBeChecked()
    expect(client.multipart).not.toHaveBeenCalled()
  })

  it('opens only the requested Claude part and submits only confirmed archives', async () => {
    connectForImport()
    renderData({ isPremium: true })
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const first = claudePart('conversations')
    const next = claudePart('conversations', 1)
    const projects = claudePart('projects')
    const manifest = manifestFile([
      claudePart('light_metadata'),
      projects,
      claudePart('memories'),
      claudePart('frames'),
      next,
      first,
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Import from Claude' }))
    const picker = screen.getByLabelText('Claude manifest')
    const choose = vi.spyOn(picker, 'click')
    fireEvent.click(screen.getByRole('button', { name: 'open manifest.json' }))
    expect(choose).toHaveBeenCalledOnce()
    fireEvent.change(picker, { target: { files: [manifest] } })
    const buttons = await screen.findAllByRole('button', {
      name: /^Download .*\.zip$/,
    })
    expect(buttons.map((b) => b.textContent)).toEqual([
      'Download conversations-000.zip',
      'Download conversations-001.zip',
      'Download projects-000.zip',
    ])
    expect(document.body.innerHTML).not.toContain(claudeExportBase)
    expect(document.body.textContent).not.toContain('Untrusted text')
    expect(
      screen.queryByRole('button', { name: 'Import conversations' }),
    ).toBeNull()
    expect(open).not.toHaveBeenCalled()
    fireEvent.click(buttons[1])
    expect(open).toHaveBeenCalledExactlyOnceWith(
      next.export_url,
      '_blank',
      'noopener,noreferrer',
    )
    expect(fetch).not.toHaveBeenCalled()
    expect(client.multipart).not.toHaveBeenCalled()

    const zip = new File(['chats'], next.filename, { type: 'application/zip' })
    pickFiles('Claude', [
      manifest,
      zip,
      new File(['other'], 'memories-000.zip'),
      new File(['other'], projects.filename),
    ])
    expect(
      await screen.findByText('Selected conversations-001.zip'),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Download conversations-000.zip' }),
    ).toBeEnabled()
    expect(client.multipart).not.toHaveBeenCalled()
    answerImport([], { jobId: 'job-1', warnings: [] })
    await importStaged()
    expect(await sentForm()).toEqual({
      path: '/v1/import',
      parts: [
        ['options', { target: 'cloud', key: KEY }],
        ['file', next.filename, 'application/zip', 'chats'],
      ],
    })
    expect(await localThreadStore('device').list()).toEqual([])
  })

  it.each([
    [
      'manifest-abc.json',
      'https://claude.ai.example.org/export/1/download/token',
    ],
    ['renamed.json', `${claudeExportBase}token?redirect=https://example.org`],
    ['manifest (1).json', 'javascript:alert(1)'],
  ])(
    'rejects unsafe downloads in %s even through the projects picker',
    async (name, url) => {
      connect({ cloud: true })
      renderData({ isPremium: true })
      pickFiles(
        'Claude',
        [
          manifestFile(
            [
              claudePart('conversations'),
              { ...claudePart('projects'), export_url: url },
            ],
            name,
          ),
        ],
        1,
      )
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Could not verify',
      )
      expect(
        screen.queryByRole('button', { name: /^Download .*\.zip$/ }),
      ).toBeNull()
      expect(
        screen.queryByRole('button', { name: 'Import projects' }),
      ).toBeNull()
      expect(document.body.innerHTML).not.toContain(url)
      expect(client.multipart).not.toHaveBeenCalled()
    },
  )

  it('keeps damaged, expired and unrelated manifests out of uploads and allows a new selection', async () => {
    connect({ cloud: true })
    renderData({ isPremium: true })
    const part = claudePart('conversations')
    pickFiles('Claude', [new File(['{'], 'manifest.json')])
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not verify',
    )
    pickFiles('Claude', [
      new File(
        [
          JSON.stringify({
            created_at: new Date(0).toISOString(),
            data_files: [part],
          }),
        ],
        'manifest.json',
      ),
    ])
    expect(await screen.findByText(/links have expired/)).toBeInTheDocument()
    pickFiles('Claude', [manifestFile([claudePart('frames')])])
    expect(
      await screen.findByText(/no conversations or projects/),
    ).toBeInTheDocument()
    pickFiles('Claude', [
      new File(
        [JSON.stringify({ created_at: 'unknown', data_files: [part] })],
        'manifest.json',
      ),
    ])
    expect(await screen.findByText(/Could not verify/)).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: `Download ${part.filename}` }),
    ).toBeNull()
    pickFiles('Claude', [manifestFile([part])])
    expect(
      await screen.findByRole('button', { name: `Download ${part.filename}` }),
    ).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss manifest' }))
    expect(
      screen.queryByRole('button', { name: `Download ${part.filename}` }),
    ).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'Import conversations' }),
    ).toBeNull()
    expect(client.multipart).not.toHaveBeenCalled()
  })

  it('excludes the ChatGPT file index alone and alongside actual conversations', async () => {
    connectForImport()
    renderData({ isPremium: true })
    const index = new File(['{"export_files":[]}'], 'export_manifest.json')
    pickFiles('ChatGPT', [index])
    expect(screen.getByRole('alert')).toHaveTextContent('ChatGPT ZIP')
    expect(
      screen.queryByRole('button', { name: 'Import conversations' }),
    ).toBeNull()
    pickFiles('ChatGPT', [index, chatGptExport])
    answerImport([], { jobId: 'job-1', warnings: [] })
    await importStaged()
    expect((await sentForm()).parts[1]).toEqual([
      'file',
      'conversations.json',
      'application/json',
      await chatGptExport.text(),
    ])
  })

  it('sends only the projects in a combined ZIP through the Projects picker', async () => {
    connect({ cloud: true })
    localStorage.setItem(SETTINGS_LOCAL_ONLY_MODE_ENABLED, 'true')
    renderData({ isPremium: true })
    const projects = [
      {
        uuid: 'a',
        name: 'Recipes',
        docs: [{ filename: 'pie.txt', content: 'Apples' }],
      },
    ]
    const chats = [
      {
        uuid: 'c',
        name: 'Other chats',
        chat_messages: [{ sender: 'human', text: 'A separate chat' }],
      },
    ]
    const combined = await claudeZip('export.zip', {
      'conversations.json': chats,
      'conversations-001.json': chats,
      'projects/conversations.json': chats,
      '__MACOSX/projects/._project.json': {},
      'user.json': { name: 'Account' },
      'projects.json': projects,
    })
    answerImport([], { jobId: 'project-job', warnings: [] })
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/projects/list')
        return { projects: [], nextCursor: null }
      if (path !== '/v1/import/status') throw new Error(`Unexpected ${path}`)
      return {
        status: 'completed',
        imported: 2,
        total: 2,
        failed: 0,
        counts: { project: { imported: 1 }, document: { imported: 1 } },
      }
    })
    pickFiles('Claude', [combined], 1)
    await importStaged('Import projects')
    expect(client.multipart).toHaveBeenCalledOnce()
    const [path, form] = client.multipart.mock.calls[0] as [string, FormData]
    expect(path).toBe('/v1/import')
    expect(JSON.parse(form.get('options') as string)).toEqual({
      target: 'cloud',
      key: KEY,
    })
    const { BlobReader, TextWriter, ZipReader } = await import('@zip.js/zip.js')
    const zip = new ZipReader(new BlobReader(form.get('file') as File), {
      useWebWorkers: false,
    })
    try {
      const entries = await zip.getEntries()
      expect(entries.map((e) => e.filename)).toEqual(['projects.json'])
      const entry = entries[0]
      if (entry.directory) throw new Error('Expected a project file')
      expect(JSON.parse(await entry.getData(new TextWriter()))).toEqual(
        projects,
      )
    } finally {
      await zip.close()
    }
    expect(screen.getByRole('status')).toHaveTextContent('1 project imported')
  })

  it('declines a chat-only or damaged ZIP under Projects, without uploading it', async () => {
    connect({ cloud: true })
    renderData({ isPremium: true })
    const chats = await claudeZip('projects-000.zip', {
      'conversations.json': [{ chat_messages: [] }],
    })
    pickFiles('Claude', [chats], 1)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No project files found',
    )
    expect(screen.queryByRole('button', { name: 'Import projects' })).toBeNull()
    pickFiles('Claude', [new File(['broken'], 'projects-000.zip')], 1)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not read')
    expect(screen.queryByRole('button', { name: 'Import projects' })).toBeNull()
    expect(client.multipart).not.toHaveBeenCalled()
  })

  it.each(['completed', 'failed'])(
    'keeps earlier project totals and refreshes stored projects when the last job is %s',
    async (finalStatus) => {
      connect({ cloud: true })
      renderData({ isPremium: true })
      let id = 0
      client.multipart.mockImplementation(
        async () =>
          new Response(
            `${JSON.stringify({ done: { jobId: `job-${++id}`, warnings: [] } })}\n`,
          ),
      )
      let running = true
      client.post.mockImplementation(
        async (path: string, { jobId }: { jobId: string }) => {
          if (path === '/v1/projects/list')
            return { projects: [], nextCursor: null }
          if (path !== '/v1/import/status')
            throw new Error(`Unexpected ${path}`)
          if (jobId === 'job-2' && running)
            return { status: 'running', imported: 0, failed: 0, total: 1 }
          const projects = jobId === 'job-1' ? 2 : 1
          return {
            status: jobId === 'job-1' ? 'completed' : finalStatus,
            imported: projects + 3,
            failed: 0,
            total: projects + 3,
            counts: {
              project: { imported: projects },
              document: { imported: 3 },
            },
          }
        },
      )
      const names = ['projects-000.zip', 'projects-001.zip']
      pickFiles(
        'Claude',
        await Promise.all(
          names.map((name) =>
            claudeZip(name, {
              [`projects/${name}.json`]: { uuid: name, name, docs: [] },
            }),
          ),
        ),
        1,
      )
      await importStaged('Import projects')
      expect(
        client.multipart.mock.calls.map(([, form]) => [
          JSON.parse(form.get('options') as string),
          (form.get('file') as File).name,
        ]),
      ).toEqual(names.map((name) => [{ target: 'cloud', key: KEY }, name]))
      expect(screen.getByRole('status')).toHaveTextContent(
        '2 projects imported',
      )
      running = false
      fireEvent.click(
        screen.getByRole('button', { name: 'Check import progress' }),
      )
      expect(await screen.findByText('3 projects imported')).toBeInTheDocument()
      await waitFor(() =>
        expect(
          client.post.mock.calls.filter(
            ([path]) => path === '/v1/projects/list',
          ),
        ).toHaveLength(2),
      )
    },
  )

  it('keeps device records returned by a Tinfoil backup separate from cloud chats', async () => {
    connectForImport()
    answerImport([importedLine], {
      jobId: null,
      warnings: ['1 attachment could not be read.'],
    })
    renderData({ isPremium: true, encryptionKey: KEY })

    pickFiles('Tinfoil', [tinfoilBackup])
    expect(
      await screen.findByText('1 attachment could not be read.'),
    ).toBeVisible()

    expect(await sentForm()).toEqual({
      path: '/v1/import',
      parts: [
        ['options', { target: 'cloud', key: KEY }],
        [
          'file',
          'tinfoil-backup.zip',
          'application/zip',
          await tinfoilBackup.text(),
        ],
      ],
    })
    expect(await localThreadStore('device').get(imported.id)).toEqual(imported)
    expect(await rawRows('attachmentOriginals')).toEqual([
      {
        chatId: imported.id,
        attachmentId: 'att_herbs',
        base64: 'b3JpZ2luYWw=',
        mimeType: 'image/png',
      },
    ])
    expect(client.post.mock.calls.map(([path]) => path)).toEqual([
      '/v1/projects/list',
    ])
    expect(screen.getByRole('status')).toHaveTextContent(
      'Import finished with warnings.',
    )
  })

  it('keeps Claude download links out of the Tinfoil importer', async () => {
    connectForImport()
    renderData({ isPremium: true, encryptionKey: KEY })
    pickFiles('Tinfoil', [manifestFile([claudePart('conversations')])])
    expect(screen.getByRole('status')).toHaveTextContent('Import from Claude')
    expect(client.multipart).not.toHaveBeenCalled()
  })

  it('counts the chats stored on this device while the import runs', async () => {
    connectForImport()
    const line = (value: object) =>
      new TextEncoder().encode(`${JSON.stringify(value)}\n`)
    let send!: ReadableStreamDefaultController<Uint8Array>
    client.multipart.mockResolvedValue(
      new Response(
        new ReadableStream<Uint8Array>({
          start: (controller) => {
            send = controller
          },
        }),
      ),
    )
    renderData({ isPremium: true, encryptionKey: KEY })

    pickFiles('Tinfoil', [tinfoilBackup])
    send.enqueue(line({ thread: importedLine }))

    expect(await screen.findByText('1 chat imported so far')).toBeVisible()
    expect(page.toast).not.toHaveBeenCalled()
    send.enqueue(line({ done: { jobId: null, warnings: [] } }))
    send.close()
    expect(await screen.findByText('Import complete.')).toBeVisible()
  })

  it('moves the progress bar while a file uploads, before any chat arrives', async () => {
    connectForImport()
    let answer!: (response: Response) => void
    client.multipart.mockReturnValue(
      new Promise<Response>((resolve) => {
        answer = resolve
      }),
    )
    renderData({ isPremium: true })

    pickFiles('ChatGPT', [chatGptExport])
    fireEvent.click(
      screen.getByRole('button', { name: 'Import conversations' }),
    )
    const uploading = await screen.findByRole('progressbar', {
      name: 'Import progress',
    })
    expect(screen.getByRole('status')).toHaveTextContent('Uploading export...')
    expect(uploading).not.toHaveAttribute('aria-valuenow')

    answer(
      new Response(
        `${JSON.stringify({ done: { jobId: 'job-1', warnings: [] } })}\n`,
      ),
    )
    await waitFor(() =>
      expect(page.toast).toHaveBeenCalledExactlyOnceWith({
        title: 'Import complete',
        description: 'Imported 1 chat from ChatGPT',
      }),
    )
  })

  it('keeps the chats stored before an import fails partway and shows why', async () => {
    connectForImport()
    client.multipart.mockResolvedValue(
      new Response(
        [
          { thread: importedLine },
          {
            error: {
              code: 'UPSTREAM_REFUSED',
              message: 'Storage refused the chats.',
              action: 'retry',
            },
          },
        ]
          .map((line) => `${JSON.stringify(line)}\n`)
          .join(''),
      ),
    )
    renderData({ isPremium: true, encryptionKey: KEY })

    pickFiles('Tinfoil', [tinfoilBackup])
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Storage refused the chats. 1 chat was imported before the error.',
    )
    expect(await localThreadStore('device').get(imported.id)).toEqual(imported)
  })

  it('imports to the cloud when local chats and Cloud Sync are both enabled', async () => {
    connect({ cloud: true })
    localStorage.setItem(SETTINGS_LOCAL_ONLY_MODE_ENABLED, 'true')
    answerImport([], { jobId: 'job-1', warnings: [] })
    client.post.mockImplementation(async (path: string) => {
      if (path !== '/v1/import/status') throw new Error(`Unexpected ${path}`)
      return { status: 'running', imported: 0, failed: 0, total: 1 }
    })
    renderData({ isPremium: true })

    pickFiles('ChatGPT', [chatGptExport])
    await importStaged()

    expect((await sentForm()).parts[0]).toEqual([
      'options',
      { target: 'cloud', key: KEY },
    ])
    expect(client.post).toHaveBeenCalledExactlyOnceWith(
      '/v1/import/status',
      { jobId: 'job-1' },
      expect.any(AbortSignal),
    )
    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Import started',
      description:
        "Your ChatGPT export is being imported securely. We'll email you when it's done.",
    })
    expect(await localThreadStore('device').list()).toEqual([])
  })

  it('shows what the cloud job could not import as it was', async () => {
    connect({ cloud: true })
    answerImport([], { jobId: 'job-1', warnings: [] })
    const statuses = [
      {
        status: 'running',
        imported: 0,
        failed: 0,
        total: 2,
        warnings: ['1 project was skipped.'],
      },
      {
        status: 'partial',
        imported: 1,
        failed: 1,
        total: 2,
        warnings: ['1 project was skipped.', '1 chat had no messages.'],
      },
    ]
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/projects/list')
        return { projects: [], nextCursor: null }
      if (path !== '/v1/import/status') throw new Error(`Unexpected ${path}`)
      return statuses.shift()
    })
    renderData({ isPremium: true })

    pickFiles('ChatGPT', [chatGptExport])
    await importStaged()

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        '1 project was skipped.',
      ),
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'Check import progress' }),
    )
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        '1 chat had no messages.',
      ),
    )
    expect(screen.getByRole('status')).toHaveTextContent('1 chat imported')
  })

  it.each([
    [
      { project: 2, document: 3 },
      'Imported 2 projects from Claude',
      '2 projects imported',
    ],
    [
      { chat: 4, project: 1 },
      'Imported 4 chats and 1 project from Claude',
      '4 chats imported, 1 project imported',
    ],
  ])(
    'reports the projects a Claude import stored (%o)',
    async (imported, toast, summary) => {
      connect({ cloud: true })
      answerImport([], { jobId: 'job-1', warnings: [] })
      client.post.mockImplementation(async (path: string) => {
        if (path === '/v1/projects/list')
          return { projects: [], nextCursor: null }
        if (path !== '/v1/import/status') throw new Error(`Unexpected ${path}`)
        const total = Object.values(imported).reduce((sum, n) => sum + n, 0)
        return {
          status: 'completed',
          imported: total,
          failed: 0,
          total,
          counts: Object.fromEntries(
            Object.entries(imported).map(([kind, count]) => [
              kind,
              { imported: count, skipped: 0, failed: 0, blocked: 0 },
            ]),
          ),
        }
      })
      renderData({ isPremium: true })

      pickFiles('Claude', [new File(['{}'], 'claude-export.zip')])
      await importStaged()

      expect(page.toast).toHaveBeenCalledExactlyOnceWith({
        title: 'Import complete',
        description: toast,
      })
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(summary),
      )
    },
  )

  it('offers project downloads and imports just projects when sync is enabled', async () => {
    connect({ cloud: true })
    localStorage.setItem(SETTINGS_LOCAL_ONLY_MODE_ENABLED, 'true')
    answerImport([], { jobId: 'job-1', warnings: [] })
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/projects/list')
        return { projects: [], nextCursor: null }
      if (path !== '/v1/import/status') throw new Error(`Unexpected ${path}`)
      return { status: 'completed', imported: 0, failed: 0, total: 0 }
    })
    renderData({ isPremium: true })

    pickFiles('Claude', [manifestFile([claudePart('projects')])], 1)
    expect(
      await screen.findByRole('button', { name: 'Download projects-000.zip' }),
    ).toBeEnabled()
    pickFiles('Claude', [new File(['{}'], 'projects.json')], 1)
    await importStaged('Import projects')

    expect((await sentForm()).parts[0]).toEqual([
      'options',
      { target: 'cloud', key: KEY },
    ])
    // The imported projects are listed once the job completes.
    await waitFor(() =>
      expect(
        client.post.mock.calls.map(([path, input]) => [path, input]),
      ).toEqual([
        ['/v1/import/status', { jobId: 'job-1' }],
        ['/v1/projects/list', { key: KEY, cursor: null }],
      ]),
    )
  })

  it.each<[ErrorCode, ErrorAction, number, string]>([
    [
      'ARCHIVE_TOO_LARGE',
      'revise',
      413,
      'This archive is too large for the chat service to process.',
    ],
    [
      'TEMP_SPACE_BUSY',
      'retry',
      503,
      'The chat service is busy with other archives. Try again shortly.',
    ],
    [
      'PROJECTS_REQUIRE_CLOUD',
      'stop',
      400,
      'This import accepts chats only. Select the conversations ZIP or JSON files.',
    ],
    [
      'IMPORT_INVALID',
      'revise',
      400,
      'This file could not be read. Select a Tinfoil backup or a ChatGPT, Claude, or Tinfoil export as you downloaded it.',
    ],
    [
      'IMPORT_TOO_LARGE',
      'revise',
      413,
      'This file is larger than the import limits allow. Try a smaller export or backup.',
    ],
    [
      'PAYLOAD_TOO_LARGE',
      'revise',
      413,
      'This is more than the chat service accepts. Remove some large images or documents, or choose a smaller file, then try again.',
    ],
    [
      'SUBSCRIPTION_REQUIRED',
      'stop',
      403,
      'Importing chats and restoring backups requires Premium.',
    ],
  ])(
    'explains an import refused with %s',
    async (code, action, status, copy) => {
      connect({ cloud: true })
      client.multipart.mockRejectedValue(
        new HarnessError(
          { code, message: `harness says ${code}`, action },
          status,
        ),
      )
      renderData({ isPremium: true })

      pickFiles('ChatGPT', [chatGptExport])
      await importStaged()

      expect(page.toast).toHaveBeenCalledExactlyOnceWith({
        title: 'Import failed',
        description: 'Could not start the ChatGPT import',
        variant: 'destructive',
      })
      expect(within(screen.getByRole('status')).getByText(copy)).toBeVisible()
      expect(screen.queryByText(`harness says ${code}`)).toBeNull()
      expect(await localThreadStore('device').list()).toEqual([])
    },
  )
})

describe('a chat list that fails to reload after an action', () => {
  const failedRefresh = () =>
    vi.fn(async () => {
      throw new TypeError('Network unavailable')
    })

  it('reports an import that stored its chats as complete', async () => {
    connectForImport()
    answerImport([], { jobId: 'job-1', warnings: [] })
    const onChatsUpdated = failedRefresh()
    renderData({ isPremium: true, onChatsUpdated })

    pickFiles('ChatGPT', [chatGptExport])
    fireEvent.click(
      screen.getByRole('button', { name: 'Import conversations' }),
    )

    await waitFor(() => expect(onChatsUpdated).toHaveBeenCalled())
    await waitFor(() =>
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument(),
    )
    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Import complete',
      description: 'Imported 1 chat from ChatGPT',
    })
    expect(screen.getByRole('status')).toHaveTextContent('1 chat imported')
    expect(await localThreadStore('device').list()).toEqual([])
  })

  it('reports deleted chats as deleted', async () => {
    connect()
    const onDeleteAllChats = vi.fn(async () => ({
      cloudDeletionCompleted: false,
    }))
    const onChatsUpdated = failedRefresh()
    renderData({ isClient: true, onDeleteAllChats, onChatsUpdated })

    fireEvent.click(
      screen.getByRole('button', { name: 'Delete all saved chats' }),
    )
    await confirmDeletion('Delete all saved chats?')

    await waitFor(() => expect(page.toast).toHaveBeenCalled())
    expect(onDeleteAllChats).toHaveBeenCalledExactlyOnceWith({
      keepFavorites: false,
    })
    expect(onChatsUpdated).toHaveBeenCalledOnce()
    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'All chats deleted',
      description: 'Removed all chats from this device.',
    })
  })

  it('reports deleted projects as deleted', async () => {
    connect({ cloud: true })
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/projects/delete-all') return { deleted: 2 }
      if (path === '/v1/projects/list')
        return { projects: [], nextCursor: null }
      throw new Error(`Unexpected request: ${path}`)
    })
    const onChatsUpdated = failedRefresh()
    renderData({ isPremium: true, onChatsUpdated })

    fireEvent.click(screen.getByRole('button', { name: 'Delete all projects' }))
    await confirmDeletion('Delete all projects?')

    await waitFor(() => expect(page.toast).toHaveBeenCalled())
    expect(onChatsUpdated).toHaveBeenCalledOnce()
    expect(page.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'All projects deleted',
      description: 'Deleted 2 projects.',
    })
  })
})
