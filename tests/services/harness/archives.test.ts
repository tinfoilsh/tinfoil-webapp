import {
  exportArchive,
  exportProjectArchive,
  ImportSequenceError,
  runImports,
  type ImportStatusResponse,
} from '@/services/harness/archives'
import { localThreadStore } from '@/services/harness/local-threads'
import { harnessAPI } from '@/services/harness/runtime'
import { HarnessError } from '@/services/harness/sse'
import type { StoredThread } from '@/services/harness/types'
import { indexedDBStorage } from '@/services/storage/indexed-db'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { client, KEY, signIn } from '../../harness-fixture'
import { resetChatStoresAroundEachTest, storedThread } from './thread-fixture'

// The sync service runs one import per account, so the order of uploads and
// status polls is the contract under test.
let events: string[]
// The device chats each upload returns before its last line.
let deviceChats: Record<string, StoredThread[]>
let jobs: number
let statuses: Record<string, (ImportStatusResponse | Error)[]>
const noWait = async () => {}

function namedFile(name: string): File {
  return new File([new TextEncoder().encode(`[${name}]`)], name, {
    type: 'application/json',
  })
}

function job(
  status: ImportStatusResponse['status'],
  imported = 0,
  extra: Partial<ImportStatusResponse> = {},
): ImportStatusResponse {
  return { status, imported, failed: 0, total: imported, errors: [], ...extra }
}

// An import's response: a line per chat for this device, then the last line.
function importResponse(threads: StoredThread[], done: object) {
  return new Response(
    [...threads.map((thread) => ({ thread })), { done }]
      .map((line) => `${JSON.stringify(line)}\n`)
      .join(''),
  )
}

// The options and file name of each import request.
const importRequests = () =>
  (client.multipart.mock.calls as [string, FormData][]).map(([path, form]) => [
    path,
    JSON.parse(form.get('options') as string),
    (form.get('file') as File).name,
  ])

resetChatStoresAroundEachTest()

beforeEach(() => {
  events = []
  jobs = 0
  statuses = {}
  deviceChats = {}
  signIn()
  client.multipart.mockImplementation(async (_path: string, form: FormData) => {
    const file = form.get('file') as File
    const { target } = JSON.parse(form.get('options') as string)
    const threads = deviceChats[file.name] ?? []
    if (target === 'device') {
      events.push(`upload ${file.name} for this device`)
      return importResponse(threads, { jobId: null, warnings: [] })
    }
    jobs++
    events.push(`upload ${file.name} as job-${jobs}`)
    return importResponse(threads, {
      jobId: `job-${jobs}`,
      warnings: [`${file.name} had a note`],
    })
  })
  client.post.mockImplementation(
    async (path: string, input: { jobId: string }) => {
      if (path !== '/v1/import/status') throw new Error(`Unexpected ${path}`)
      const { jobId } = input
      // The first status after an upload is the kickoff snapshot.
      const next = statuses[jobId]?.shift() ?? job('running')
      if (next instanceof Error) {
        events.push(`status ${jobId} error`)
        throw next
      }
      events.push(`status ${jobId} ${next.status}`)
      return next
    },
  )
})

describe('runImports', () => {
  it('keeps originals separate from chat content and exports each under the correct chat', async () => {
    const device = localThreadStore('device')
    const chats = ['paper', 'recording', 'text-only'].map((id, i) =>
      storedThread(id, {
        title: id,
        updatedAt: `2026-04-01T09:0${3 - i}:00Z`,
        messages: [
          {
            id: 'm',
            role: 'user',
            content: 'Read this',
            createdAt: '2026-04-01T09:00:00Z',
            attachments: [
              {
                id: 'shared-id',
                kind: i ? 'audio' : 'document',
                fileName: i ? 'audio.ogg' : 'scan.pdf',
                mimeType: i ? 'audio/ogg' : 'application/pdf',
                originalBase64: id === 'text-only' ? undefined : btoa(id),
                textContent: `Text of ${id}`,
              },
            ],
          },
        ],
      }),
    )
    deviceChats['files.zip'] = chats
    await runImports('device', [namedFile('files.zip')], { wait: noWait })
    for (const { id } of chats) {
      const stored = await device.get(id)
      expect(stored?.messages[0].attachments?.[0]).not.toHaveProperty(
        'originalBase64',
      )
      expect(await device.originalIds(id)).toEqual(
        new Set(id === 'text-only' ? [] : ['shared-id']),
      )
    }
    client.multipart.mockReset()
    client.multipart.mockResolvedValue(new Response(new Blob(['zip'])))
    await exportArchive('conversations', { cloud: false })
    const [, form] = client.multipart.mock.calls[0] as [string, FormData]
    const parts = form.getAll('file') as File[]
    expect(parts).toHaveLength(2)
    expect(form.getAll('thread')).toHaveLength(3)
    for (const row of form.getAll('thread')) {
      const chat = JSON.parse(row as string)
      const attachment = chat.messages[0].attachments[0]
      const file = parts.find((item) => item.name === attachment.id)
      if (chat.id === 'text-only') {
        expect(file).toBeUndefined()
        expect(attachment.textContent).toBe('Text of text-only')
        continue
      }
      expect(file?.type).toBe(attachment.mimeType)
      expect(await file?.text()).toBe(chat.id)
      expect(attachment.textContent).toBe(`Text of ${chat.id}`)
    }
  })

  it.each(['cloud', 'device'] as const)(
    'refuses a signed-out %s import before uploading its archive',
    async (target) => {
      signIn({ userId: null })
      client.multipart.mockResolvedValue(
        importResponse([], { jobId: 'unexpected-job', warnings: [] }),
      )
      await expect(
        runImports(target, [namedFile('private.json')], { wait: noWait }),
      ).rejects.toMatchObject({ cause: { code: 'UNAUTHENTICATED' } })
      expect(client.multipart).not.toHaveBeenCalled()
    },
  )

  it('reports an export saved whose manifest cannot be read', async () => {
    vi.doMock('@zip.js/zip.js', () => {
      throw new Error('The archive reader failed to load')
    })
    try {
      await localThreadStore('device').add(storedThread('device-chat'))
      client.multipart.mockResolvedValue(new Response(new Blob(['zip'])))

      expect(await exportArchive('conversations', { cloud: false })).toEqual({
        chats: 1,
        warnings: [],
      })
    } finally {
      vi.doUnmock('@zip.js/zip.js')
    }
  })

  it('leaves out an old chat on this device that cannot be opened, and says so', async () => {
    const kept = storedThread('kept-chat', { title: 'Kept' })
    await localThreadStore('device').add(kept)
    await indexedDBStorage.saveChat({
      id: 'old-chat',
      title: 'Old trip',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
      isLocalOnly: true,
      messages: [
        {
          role: 'user',
          content: 'Plan a trip',
          timestamp: new Date('2026-01-01T00:00:01.000Z'),
        },
      ],
    })
    client.post.mockImplementation(async (path: string) => {
      if (path !== '/v1/threads/upgrade') throw new Error(`Unexpected ${path}`)
      throw new HarnessError(
        {
          code: 'BAD_REQUEST',
          message: 'The chat cannot be read',
          action: 'stop',
        },
        400,
      )
    })
    client.multipart.mockResolvedValue(new Response(new Blob(['zip'])))

    expect(await exportArchive('native', { cloud: false })).toEqual({
      chats: 1,
      warnings: [
        '"Old trip" was saved by an earlier version of Tinfoil Chat and could not be exported.',
      ],
    })
    const [, form] = client.multipart.mock.calls[0] as [string, FormData]
    expect(
      form.getAll('thread').map((value) => JSON.parse(value as string)),
    ).toEqual([kept])
  })

  it.each(['guest', 'tab'] as const)(
    "exports %s chats, never an account's chats on this device",
    async (scope) => {
      const accountChat = storedThread('account-chat', {
        title: 'Account data',
      })
      await localThreadStore('device').add(accountChat)
      signIn({ userId: null })
      const guestChat = storedThread(`${scope}-chat`, {
        title: `${scope} chat`,
      })
      await localThreadStore(scope).add(guestChat)
      if (scope === 'tab') vi.stubGlobal('indexedDB', undefined)
      client.multipart.mockResolvedValue(new Response(new Blob(['zip'])))

      expect(await exportArchive('conversations', { cloud: true })).toEqual({
        chats: 1,
        warnings: [],
      })
      const [path, form] = client.multipart.mock.calls[0] as [string, FormData]
      expect([
        path,
        ...[...form.entries()].map(([name, value]) => [
          name,
          JSON.parse(value as string),
        ]),
      ]).toEqual([
        '/v1/export',
        ['options', { format: 'conversations' }],
        ['thread', guestChat],
      ])
    },
  )

  it('finishes each file before uploading the next and leaves the last running', async () => {
    statuses = {
      'job-1': [job('running'), job('running', 1), job('completed', 4)],
      'job-2': [job('completed', 3)],
      'job-3': [job('running')],
    }
    const onProcessing = vi.fn()
    const onUpload = vi.fn()

    const result = await runImports(
      'cloud',
      [
        namedFile('conversations-000.json'),
        namedFile('conversations-001.json'),
        namedFile('conversations-002.json'),
      ],
      { wait: noWait, onProcessing, onUpload },
    )

    expect(events).toEqual([
      'upload conversations-000.json as job-1',
      'status job-1 running',
      'status job-1 running',
      'status job-1 completed',
      'upload conversations-001.json as job-2',
      'status job-2 completed',
      'upload conversations-002.json as job-3',
      'status job-3 running',
    ])
    expect(importRequests()).toEqual([
      ['/v1/import', { target: 'cloud', key: KEY }, 'conversations-000.json'],
      ['/v1/import', { target: 'cloud', key: KEY }, 'conversations-001.json'],
      ['/v1/import', { target: 'cloud', key: KEY }, 'conversations-002.json'],
    ])
    expect(result).toEqual({
      status: { ...job('running'), jobId: 'job-3' },
      fileIndex: 2,
      imported: 7,
      projectsImported: 0,
      skipped: 0,
      interrupted: false,
      warnings: [
        'conversations-000.json had a note',
        'conversations-001.json had a note',
        'conversations-002.json had a note',
      ],
    })
    expect(onUpload.mock.calls).toEqual([[0], [1], [2]])
    expect(
      onProcessing.mock.calls.map(([index, status]) => [index, status.status]),
    ).toEqual([
      [0, 'running'],
      [0, 'running'],
      [0, 'completed'],
    ])
  })

  it("keeps what each file's job could not import as it was", async () => {
    statuses = {
      'job-1': [
        job('running', 0, { warnings: ['job-1 skipped a project'] }),
        job('completed', 4, {
          warnings: ['job-1 skipped a project', 'job-1 skipped a document'],
        }),
      ],
      'job-2': [job('running', 0, { warnings: ['job-2 skipped a chat'] })],
    }

    const result = await runImports(
      'cloud',
      [
        namedFile('conversations-000.json'),
        namedFile('conversations-001.json'),
      ],
      { wait: noWait },
    )

    expect(result.warnings).toEqual([
      'conversations-000.json had a note',
      'job-1 skipped a project',
      'job-1 skipped a document',
      'conversations-001.json had a note',
      'job-2 skipped a chat',
    ])
  })

  it('stops at the first file that fails', async () => {
    const failed = job('failed', 0, {
      failure_reason: 'invalid_archive',
      failure_detail: 'unexpected_json',
    })
    statuses = { 'job-1': [failed] }

    const result = await runImports(
      'cloud',
      [namedFile('user.json'), namedFile('conversations-000.json')],
      { wait: noWait },
    )

    expect(events).toEqual(['upload user.json as job-1', 'status job-1 failed'])
    expect(result).toEqual({
      status: { ...failed, jobId: 'job-1' },
      fileIndex: 0,
      imported: 0,
      projectsImported: 0,
      skipped: 0,
      interrupted: false,
      warnings: ['user.json had a note'],
    })
  })

  it('does not upload the next part after Cloud Sync invalidates the key', async () => {
    statuses = { 'job-1': [job('running'), job('completed', 2)] }
    const result = runImports(
      'cloud',
      [namedFile('conversations-000.zip'), namedFile('conversations-001.zip')],
      { wait: async () => harnessAPI().invalidateKey() },
    )
    await expect(result).rejects.toMatchObject({
      name: 'ImportSequenceError',
      cause: { name: 'AbortError' },
    })
    expect(events).toEqual([
      'upload conversations-000.zip as job-1',
      'status job-1 running',
    ])
  })

  it('reports a job that was lost as interrupted without starting the next', async () => {
    const running = job('running', 2, { warnings: ['a chat had no messages'] })
    statuses = {
      'job-1': [
        running,
        new HarnessError(
          { code: 'THREAD_NOT_FOUND', message: 'not found', action: 'stop' },
          404,
        ),
      ],
    }

    const result = await runImports(
      'cloud',
      [namedFile('conversations.json'), namedFile('projects.json')],
      { wait: noWait },
    )

    expect(events).toEqual([
      'upload conversations.json as job-1',
      'status job-1 running',
      'status job-1 error',
    ])
    expect(result).toEqual({
      status: { ...running, jobId: 'job-1' },
      fileIndex: 0,
      imported: 0,
      projectsImported: 0,
      skipped: 0,
      interrupted: true,
      warnings: ['conversations.json had a note', 'a chat had no messages'],
    })
  })

  it('keeps waiting through a transient status failure', async () => {
    statuses = {
      'job-1': [
        job('running'),
        new HarnessError(
          { code: 'UPSTREAM_REFUSED', message: 'busy', action: 'retry' },
          502,
        ),
        job('partial', 5),
      ],
    }

    const result = await runImports(
      'cloud',
      [
        namedFile('conversations-000.json'),
        namedFile('conversations-001.json'),
      ],
      { wait: noWait },
    )

    expect(events).toEqual([
      'upload conversations-000.json as job-1',
      'status job-1 running',
      'status job-1 error',
      'status job-1 partial',
      'upload conversations-001.json as job-2',
      'status job-2 running',
    ])
    expect(result).toMatchObject({ fileIndex: 1, imported: 5 })
  })

  it('gives up once the service stays unreachable instead of starting the next file', async () => {
    const unreachable = new HarnessError(
      { code: 'UPSTREAM_REFUSED', message: 'bad gateway', action: 'retry' },
      502,
    )
    statuses = {
      'job-1': [
        job('running', 6, {
          counts: {
            chat: { imported: 1, skipped: 0, failed: 0, blocked: 0 },
            project: { imported: 2, skipped: 0, failed: 0, blocked: 0 },
            document: { imported: 3, skipped: 0, failed: 0, blocked: 0 },
          },
          warnings: ['a chat had no messages'],
        }),
        ...Array.from({ length: 5 }, () => unreachable),
      ],
    }

    const error = await runImports(
      'cloud',
      [
        namedFile('conversations-000.json'),
        namedFile('conversations-001.json'),
      ],
      { wait: noWait },
    ).catch((cause: unknown) => cause)

    expect(error).toBeInstanceOf(ImportSequenceError)
    expect(error).toMatchObject({
      fileIndex: 0,
      imported: 1,
      projectsImported: 2,
      warnings: ['conversations-000.json had a note', 'a chat had no messages'],
    })
    expect((error as Error).cause).toBe(unreachable)
    expect(client.multipart).toHaveBeenCalledOnce()
  })

  it('keeps the chats and warnings of earlier files when a later file cannot start', async () => {
    statuses = {
      'job-1': [job('completed', 4, { warnings: ['job-1 skipped a project'] })],
    }
    const busy = new HarnessError(
      {
        code: 'UPSTREAM_REFUSED',
        message: 'an import is already in progress',
        action: 'stop',
      },
      409,
    )
    client.multipart
      .mockImplementationOnce(async () => {
        jobs++
        return importResponse([], {
          jobId: 'job-1',
          warnings: ['conversations-000.json had a note'],
        })
      })
      .mockRejectedValueOnce(busy)

    const error = await runImports(
      'cloud',
      [
        namedFile('conversations-000.json'),
        namedFile('conversations-001.json'),
        namedFile('conversations-002.json'),
      ],
      { wait: noWait },
    ).catch((cause: unknown) => cause)

    expect(error).toBeInstanceOf(ImportSequenceError)
    expect(error).toMatchObject({
      message: 'an import is already in progress',
      fileIndex: 1,
      imported: 4,
      warnings: [
        'conversations-000.json had a note',
        'job-1 skipped a project',
      ],
    })
    expect((error as Error).cause).toBe(busy)
  })

  it('stores the chats every file returns for this device without polling a job', async () => {
    const plants = storedThread('import_plants', { title: 'Plants' })
    const soup = storedThread('import_soup', { title: 'Soup' })
    deviceChats = {
      'conversations-000.json': [plants],
      'conversations-001.json': [soup],
    }

    const result = await runImports(
      'device',
      [
        namedFile('conversations-000.json'),
        namedFile('conversations-001.json'),
      ],
      { wait: noWait },
    )

    expect(events).toEqual([
      'upload conversations-000.json for this device',
      'upload conversations-001.json for this device',
    ])
    expect(importRequests().map(([, options]) => options)).toEqual([
      { target: 'device' },
      { target: 'device' },
    ])
    expect(result).toEqual({
      status: null,
      fileIndex: 1,
      imported: 2,
      projectsImported: 0,
      skipped: 0,
      interrupted: false,
      warnings: [],
    })
    expect(await localThreadStore('device').get(plants.id)).toEqual(plants)
    expect(await localThreadStore('device').get(soup.id)).toEqual(soup)
  })

  it('fails a file whose response ends before its last line, keeping the chats it stored', async () => {
    const plants = storedThread('import_plants', { title: 'Plants' })
    client.multipart.mockResolvedValue(
      new Response(`${JSON.stringify({ thread: plants })}\n`),
    )

    const error = await runImports(
      'device',
      [namedFile('conversations.json')],
      {
        wait: noWait,
      },
    ).catch((cause: unknown) => cause)

    expect(error).toBeInstanceOf(ImportSequenceError)
    expect(error).toMatchObject({ fileIndex: 0, imported: 1 })
    expect((error as ImportSequenceError).cause).toMatchObject({
      code: 'STREAM_INTERRUPTED',
    })
    expect(await localThreadStore('device').get(plants.id)).toEqual(plants)
  })

  // A last line without the members the protocol requires of it.
  it.each([
    {
      line: 'an error without an action',
      last: { error: { code: 'UPSTREAM_REFUSED', message: 'Storage refused' } },
    },
    { line: 'an end without warnings', last: { done: { jobId: null } } },
  ])('fails a file whose response ends with $line', async ({ last }) => {
    client.multipart.mockResolvedValue(
      new Response(`${JSON.stringify(last)}\n`),
    )

    const error = await runImports(
      'device',
      [namedFile('conversations.json')],
      {
        wait: noWait,
      },
    ).catch((cause: unknown) => cause)

    expect(error).toBeInstanceOf(ImportSequenceError)
    expect((error as ImportSequenceError).cause).toMatchObject({
      detail: { code: 'INVALID_STREAM', action: 'stop' },
    })
  })
})

describe('exportProjectArchive', () => {
  it('posts format project with projectId and key, derives local filename from project name, and reads manifest omissions', async () => {
    const { BlobWriter, TextReader, ZipWriter } = await import('@zip.js/zip.js')
    const writer = new ZipWriter(new BlobWriter('application/zip'), {
      useWebWorkers: false,
    })
    await writer.add(
      'manifest.json',
      new TextReader(
        JSON.stringify({
          format: 'tinfoil-project-export',
          version: 1,
          complete: false,
          omissions: [
            {
              kind: 'original_file',
              source_id: 'doc-1',
              category: 'unavailable',
              reason: 'attachment_unreadable',
            },
          ],
        }),
      ),
    )
    const zipBlob = await writer.close()
    const zipBytes = new Uint8Array(await zipBlob.arrayBuffer())

    let downloadedName = ''
    const createObjectURL = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:project-export')
    const revokeObjectURL = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => {})
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        downloadedName = this.download
      })

    try {
      client.multipart.mockResolvedValueOnce(
        new Response(zipBytes, {
          headers: {
            'Content-Type': 'application/zip',
            'Content-Disposition':
              'attachment; filename="tinfoil-project-export.zip"',
          },
        }),
      )

      const result = await exportProjectArchive('proj-1', 'Atmos Research')

      expect(client.multipart).toHaveBeenCalledOnce()
      const [path, form] = client.multipart.mock.calls[0] as [string, FormData]
      expect(path).toBe('/v1/export')
      expect(JSON.parse(form.get('options') as string)).toEqual({
        format: 'project',
        projectId: 'proj-1',
        key: KEY,
      })
      expect(downloadedName).toBe('atmos-research-export.zip')
      expect(result.warnings).toEqual([
        'The export omitted 1 item.',
        'Check manifest.json before deleting your data.',
      ])
    } finally {
      createObjectURL.mockRestore()
      revokeObjectURL.mockRestore()
      click.mockRestore()
    }
  })

  it('falls back to the generic filename when project name has no ASCII slug', async () => {
    let downloadedName = ''
    const createObjectURL = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:project-export-fallback')
    const revokeObjectURL = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => {})
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        downloadedName = this.download
      })

    try {
      client.multipart.mockResolvedValueOnce(
        new Response(new Uint8Array([0x50, 0x4b, 0x05, 0x06]), {
          headers: { 'Content-Type': 'application/zip' },
        }),
      )

      await exportProjectArchive('proj-2', '!!!')
      expect(downloadedName).toBe('tinfoil-project-export.zip')
    } finally {
      createObjectURL.mockRestore()
      revokeObjectURL.mockRestore()
      click.mockRestore()
    }
  })
})
