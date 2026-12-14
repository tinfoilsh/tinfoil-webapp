import { localThreadStore } from '@/services/harness/local-threads'
import { HarnessError } from '@/services/harness/sse'
import type {
  AttachmentDescriptor,
  StoredThread,
} from '@/services/harness/types'
import { chatEvents } from '@/services/storage/chat-events'
import { indexedDBStorage } from '@/services/storage/indexed-db'
import { logError } from '@/utils/error-handling'
import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it, vi } from 'vitest'
import { client, signIn } from '../../harness-fixture'
import {
  rawRows,
  resetChatStoresAroundEachTest,
  storedThread,
} from './thread-fixture'

vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}))

const CHAT_ID = '8233746419999_8a3b4f1e-6f7d-4d52-9c3a-0e1f2a3b4c5d'
const OTHER_ID = '8233746418888_9b4c5f2e-7a8e-4e63-8d4b-1f2a3b4c5d6e'
const IMAGE: AttachmentDescriptor = {
  id: 'att_image',
  kind: 'image',
  fileName: 'photo.png',
  mimeType: 'image/png',
  size: 4,
  thumbnail: 'dGh1bWI=',
  base64: 'cGhvdG8=',
}

const thread = (fields: Partial<StoredThread> = {}) =>
  storedThread(CHAT_ID, fields)

resetChatStoresAroundEachTest()

describe('device store', () => {
  const store = localThreadStore('device')

  it('keeps image bytes in the payload store and restores them on read', async () => {
    const saved = thread({
      title: 'Photos',
      titleState: 'generated',
      messages: [
        {
          id: 'm1',
          role: 'user',
          createdAt: '2026-05-01T10:00:01Z',
          content: 'What is this?',
          attachments: [IMAGE, { ...IMAGE, id: 'att_seen', base64: undefined }],
        },
      ],
    })

    await store.update(CHAT_ID, () => saved)

    const [row] = await rawRows('chats')
    expect(row).toMatchObject({ isLocalOnly: true, threadFormat: 1 })
    const [storedMessage] = row.messages as Record<string, unknown>[]
    expect(storedMessage.attachments).toEqual([
      {
        id: 'att_image',
        kind: 'image',
        fileName: 'photo.png',
        mimeType: 'image/png',
        size: 4,
        thumbnail: 'dGh1bWI=',
        storagePayloadId: `${CHAT_ID}:att_image`,
      },
      {
        id: 'att_seen',
        kind: 'image',
        fileName: 'photo.png',
        mimeType: 'image/png',
        size: 4,
        thumbnail: 'dGh1bWI=',
        storagePayloadId: `${CHAT_ID}:att_seen`,
      },
    ])
    expect(await rawRows('attachmentPayloads')).toEqual([
      { id: `${CHAT_ID}:att_image`, chatId: CHAT_ID, base64: 'cGhvdG8=' },
      { id: `${CHAT_ID}:att_seen`, chatId: CHAT_ID, textContent: '' },
    ])
    expect(await store.get(CHAT_ID)).toEqual({
      ...saved,
      messages: [
        {
          ...saved.messages[0],
          attachments: [IMAGE, { ...IMAGE, id: 'att_seen', base64: undefined }],
        },
      ],
    })
    expect(
      (await store.get(CHAT_ID))?.messages[0].attachments?.[1],
    ).not.toHaveProperty('textContent')
  })

  it('lists only local chats, newest first, without their messages', async () => {
    await store.update(CHAT_ID, () =>
      thread({ title: 'Older', updatedAt: '2026-05-01T10:00:00Z' }),
    )
    await store.update(OTHER_ID, () =>
      storedThread(OTHER_ID, {
        title: 'Newer',
        updatedAt: '2026-05-02T10:00:00.5Z',
        messages: [
          {
            id: 'm1',
            role: 'user',
            createdAt: '2026-05-02T10:00:00Z',
            content: 'hi',
          },
        ],
      }),
    )
    await indexedDBStorage.saveChat({
      id: 'cloud-copy',
      title: 'Cloud copy from the previous client',
      messages: [],
      createdAt: '2026-05-03T00:00:00.000Z',
      updatedAt: '2026-05-03T00:00:00.000Z',
      isLocalOnly: false,
    })

    const summaries = await store.list()
    expect(
      summaries.map((summary) => [summary.id, summary.messageCount]),
    ).toEqual([
      [OTHER_ID, 1],
      [CHAT_ID, 0],
    ])
    expect(await store.get('cloud-copy')).toBeNull()
  })

  it('lists chats newest created first when asked, placing one stored without its creation time by its activity', async () => {
    const message = (createdAt: string) => ({
      id: `message-${createdAt}`,
      role: 'user' as const,
      createdAt,
      content: 'hi',
    })
    await store.update(CHAT_ID, () =>
      thread({
        createdAt: '2026-05-01T10:00:00Z',
        messages: [message('2026-05-05T10:00:00Z')],
      }),
    )
    await store.update(OTHER_ID, () =>
      storedThread(OTHER_ID, { createdAt: '2026-05-03T10:00:00Z' }),
    )
    await store.update('undated', () =>
      storedThread('undated', {
        createdAt: undefined,
        messages: [message('2026-05-02T10:00:00Z')],
      }),
    )

    expect((await store.list()).map(({ id }) => id)).toEqual([
      CHAT_ID,
      OTHER_ID,
      'undated',
    ])
    expect((await store.list('created')).map(({ id }) => id)).toEqual([
      OTHER_ID,
      'undated',
      CHAT_ID,
    ])
  })

  describe('with chats the previous client stored', () => {
    const legacyRow = (id: string, title: string) => ({
      id,
      title,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
      isLocalOnly: true,
      messages: [
        {
          role: 'user' as const,
          content: 'Look at this',
          timestamp: new Date('2026-01-01T00:00:01.000Z'),
          imageData: [{ base64: 'aW1n', mimeType: 'image/jpeg' }],
        },
      ],
    })
    const upgraded = (id: string, title: string) =>
      storedThread(id, {
        title,
        titleState: 'generated',
        messages: [
          {
            id: `${id}-message-0`,
            role: 'user',
            createdAt: '2026-01-01T00:00:01Z',
            content: 'Look at this',
            attachments: [
              {
                id: `${id}-message-0-attachment-0`,
                kind: 'image',
                fileName: 'image-0',
                mimeType: 'image/jpeg',
                size: 3,
                base64: 'aW1n',
              },
            ],
          },
        ],
      })
    const upgrades = () =>
      client.post.mock.calls.filter(([path]) => path === '/v1/threads/upgrade')

    // Resolves with the chats the next save names, as a listing's rewrite in
    // the background saves the chats it rewrote.
    const nextSave = () =>
      new Promise<string[] | undefined>((resolve) => {
        const off = chatEvents.on(({ reason, ids }) => {
          if (reason !== 'save') return
          off()
          resolve(ids)
        })
      })
    const sent = () =>
      upgrades().map(([, input]) =>
        input.threads.map((row: { id: string }) => row.id),
      )
    const listedIds = async () =>
      (await store.list()).map((summary) => summary.id).sort()
    const cannotOpen = {
      detail: { code: 'LOCAL_CHAT_UNREADABLE', action: 'stop' },
    }

    it('lists each one at once and rewrites it in the thread format once, in the background', async () => {
      signIn()
      await indexedDBStorage.saveChat(legacyRow(CHAT_ID, 'Cats'))
      let answer!: () => void
      const answered = new Promise<void>((resolve) => {
        answer = resolve
      })
      client.post.mockImplementation(async (path: string) => {
        if (path !== '/v1/threads/upgrade')
          throw new Error(`Unexpected ${path}`)
        await answered
        return { threads: [upgraded(CHAT_ID, 'Cats')] }
      })
      const saved = nextSave()

      expect(await store.list()).toEqual([
        expect.objectContaining({
          id: CHAT_ID,
          title: 'Cats',
          messageCount: 1,
          activityAt: '2026-01-02T00:00:00.000Z',
        }),
      ])
      answer()

      expect(await saved).toEqual([CHAT_ID])
      expect(upgrades()).toHaveLength(1)
      expect(upgrades()[0][1]).toEqual({
        threads: [
          expect.objectContaining({
            id: CHAT_ID,
            title: 'Cats',
            messages: [
              expect.objectContaining({
                content: 'Look at this',
                imageData: [{ base64: 'aW1n', mimeType: 'image/jpeg' }],
              }),
            ],
          }),
        ],
      })
      expect(await store.get(CHAT_ID)).toEqual(upgraded(CHAT_ID, 'Cats'))
      const [row] = await rawRows('chats')
      expect(row).toMatchObject({ id: CHAT_ID, threadFormat: 1 })
      await store.list()
      await store.update(CHAT_ID, (current) => current)
      expect(upgrades()).toHaveLength(1)
    })

    it("keeps each old image as the original of the harness's copy", async () => {
      signIn()
      const row = legacyRow(CHAT_ID, 'Cats')
      await indexedDBStorage.saveChat({
        ...row,
        messages: [
          ...row.messages,
          {
            role: 'user',
            content: 'And this one',
            timestamp: new Date('2026-01-01T00:00:02.000Z'),
            attachments: [
              {
                id: 'att-cat',
                type: 'image',
                fileName: 'cat.png',
                mimeType: 'image/png',
                base64: 'Y2F0',
              },
            ],
          },
        ],
      })
      const modelCopy = (id: string, base64: string) => ({
        id,
        kind: 'image' as const,
        fileName: 'image.webp',
        mimeType: 'image/webp',
        size: 5,
        base64,
      })
      const returned = storedThread(CHAT_ID, {
        title: 'Cats',
        titleState: 'generated',
        messages: [
          {
            id: `${CHAT_ID}-message-0`,
            role: 'user',
            createdAt: '2026-01-01T00:00:01Z',
            content: 'Look at this',
            attachments: [
              modelCopy(`${CHAT_ID}-message-0-attachment-0`, 'Y29weTA='),
            ],
          },
          {
            id: `${CHAT_ID}-message-1`,
            role: 'user',
            createdAt: '2026-01-01T00:00:02Z',
            content: 'And this one',
            attachments: [modelCopy('att-cat', 'Y29weTE=')],
          },
        ],
      })
      client.post.mockImplementation(async (path: string) => {
        if (path === '/v1/threads/upgrade') return { threads: [returned] }
        throw new Error(`Unexpected ${path}`)
      })

      expect(await store.get(CHAT_ID)).toEqual(returned)
      expect(
        await store.originals(CHAT_ID, [
          `${CHAT_ID}-message-0-attachment-0`,
          'att-cat',
        ]),
      ).toEqual(
        new Map([
          [
            `${CHAT_ID}-message-0-attachment-0`,
            { base64: 'aW1n', mimeType: 'image/jpeg' },
          ],
          ['att-cat', { base64: 'Y2F0', mimeType: 'image/png' }],
        ]),
      )
    })

    it('lists one the harness refuses, says it cannot be opened, and sends it once', async () => {
      signIn()
      await indexedDBStorage.saveChat(legacyRow(CHAT_ID, 'Cats'))
      await indexedDBStorage.saveChat(legacyRow(OTHER_ID, 'Unreadable'))
      const refusal = new HarnessError(
        {
          code: 'BAD_REQUEST',
          message: 'The chat cannot be read',
          action: 'stop',
        },
        400,
      )
      client.post.mockImplementation(
        async (path: string, input: { threads: { id: string }[] }) => {
          if (path !== '/v1/threads/upgrade')
            throw new Error(`Unexpected ${path}`)
          if (input.threads.some((row) => row.id === OTHER_ID)) throw refusal
          return { threads: [upgraded(CHAT_ID, 'Cats')] }
        },
      )
      const saved = nextSave()

      expect(await listedIds()).toEqual([CHAT_ID, OTHER_ID].sort())
      expect(await saved).toEqual([CHAT_ID])

      expect(sent()).toEqual([[OTHER_ID], [CHAT_ID]])
      expect(await store.get(CHAT_ID)).toEqual(upgraded(CHAT_ID, 'Cats'))
      await expect(store.get(OTHER_ID)).rejects.toMatchObject(cannotOpen)
      expect(await listedIds()).toEqual([CHAT_ID, OTHER_ID].sort())
      expect(sent()).toEqual([[OTHER_ID], [CHAT_ID]])
      const unreadable = (await rawRows('chats')).find(
        (row) => row.id === OTHER_ID,
      )
      expect(unreadable).toMatchObject({ title: 'Unreadable' })
      expect(unreadable).not.toHaveProperty('threadFormat')
    })

    it('sends one too large to send again without its attachments’ bytes, keeping its images’ originals', async () => {
      signIn()
      const page = {
        page: 1,
        text: 'Page one',
        image: 'cGFnZQ==',
        is_scanned: false,
      }
      await indexedDBStorage.saveChat({
        ...legacyRow(CHAT_ID, 'Large'),
        messages: [
          {
            role: 'user',
            content: 'Look at these',
            timestamp: new Date('2026-01-01T00:00:01.000Z'),
            attachments: [
              {
                id: 'att-photo',
                type: 'image',
                fileName: 'photo.png',
                mimeType: 'image/png',
                base64: 'cGhvdG8=',
                thumbnailBase64: 'dGh1bWI=',
              },
              {
                id: 'att-doc',
                type: 'document',
                fileName: 'doc.pdf',
                textContent: 'Page one',
                pages: [page],
              },
            ],
          },
        ],
      })
      const tooLarge = new HarnessError(
        {
          code: 'PAYLOAD_TOO_LARGE',
          message: 'The request exceeds the size limit',
          action: 'revise',
        },
        413,
      )
      const returned = storedThread(CHAT_ID, {
        title: 'Large',
        titleState: 'generated',
        messages: [
          {
            id: `${CHAT_ID}-message-0`,
            role: 'user',
            createdAt: '2026-01-01T00:00:01Z',
            content: 'Look at these',
            attachments: [
              {
                id: 'att-photo',
                kind: 'image',
                fileName: 'photo.png',
                mimeType: 'image/png',
                thumbnail: 'dGh1bWI=',
              },
              {
                id: 'att-doc',
                kind: 'document',
                fileName: 'doc.pdf',
                mimeType: '',
                textContent: 'Page one',
                pages: [{ ...page, image: '' }],
              },
            ],
          },
        ],
      })
      client.post.mockImplementation(async (path: string) => {
        if (path !== '/v1/threads/upgrade')
          throw new Error(`Unexpected ${path}`)
        if (upgrades().length === 1) throw tooLarge
        return { threads: [returned] }
      })

      expect(await store.get(CHAT_ID)).toEqual(returned)

      const [first, retry] = upgrades().map(
        ([, input]) => input.threads[0].messages[0].attachments,
      )
      const [photo, doc] = first
      expect(photo).toMatchObject({ base64: 'cGhvdG8=' })
      expect(doc).toMatchObject({ pages: [page] })
      const { base64: _, ...photoWithoutBytes } = photo
      expect(retry).toEqual([
        photoWithoutBytes,
        { ...doc, pages: [{ ...page, image: '' }] },
      ])
      expect(await store.originals(CHAT_ID, ['att-photo'])).toEqual(
        new Map([['att-photo', { base64: 'cGhvdG8=', mimeType: 'image/png' }]]),
      )
    })

    it('lists one the harness fails on, opens it once it can, and rewrites it on a later listing', async () => {
      signIn()
      await indexedDBStorage.saveChat(legacyRow(CHAT_ID, 'Cats'))
      await indexedDBStorage.saveChat(legacyRow(OTHER_ID, 'Dogs'))
      const failure = new HarnessError(
        {
          code: 'UPSTREAM_REFUSED',
          message: 'The chat service is busy',
          action: 'retry',
        },
        503,
      )
      let failing = true
      client.post.mockImplementation(
        async (path: string, input: { threads: { id: string }[] }) => {
          if (path !== '/v1/threads/upgrade')
            throw new Error(`Unexpected ${path}`)
          const [{ id }] = input.threads
          if (id === OTHER_ID && failing) throw failure
          return { threads: [upgraded(id, id === CHAT_ID ? 'Cats' : 'Dogs')] }
        },
      )
      const saved = nextSave()

      expect(await listedIds()).toEqual([CHAT_ID, OTHER_ID].sort())
      expect(await saved).toEqual([CHAT_ID])
      expect(logError).toHaveBeenCalledWith(
        'Failed to upgrade a chat stored on this device',
        failure,
        expect.objectContaining({ metadata: { chatId: OTHER_ID } }),
      )
      await expect(store.get(OTHER_ID)).rejects.toBe(failure)
      failing = false

      const later = nextSave()
      expect(await listedIds()).toEqual([CHAT_ID, OTHER_ID].sort())
      expect(await later).toEqual([OTHER_ID])
      expect(await store.get(OTHER_ID)).toEqual(upgraded(OTHER_ID, 'Dogs'))
    })

    it('lists one this device cannot read, and says it cannot be opened', async () => {
      signIn()
      // An attachment the previous client stored without its content, which
      // no read of the row can restore.
      await indexedDBStorage.saveChat({
        ...legacyRow(OTHER_ID, 'Lost photo'),
        messages: [
          {
            role: 'user',
            content: 'Look at this',
            timestamp: new Date('2026-01-01T00:00:01.000Z'),
            attachments: [
              { id: 'att-lost', type: 'image', fileName: 'lost.png' },
            ],
          },
        ],
      })
      await indexedDBStorage.saveChat(legacyRow(CHAT_ID, 'Cats'))
      client.post.mockImplementation(async (path: string) => {
        if (path === '/v1/threads/upgrade')
          return { threads: [upgraded(CHAT_ID, 'Cats')] }
        throw new Error(`Unexpected ${path}`)
      })
      const saved = nextSave()

      expect(
        (await store.list()).map(({ id, title }) => ({ id, title })),
      ).toEqual(
        expect.arrayContaining([
          { id: CHAT_ID, title: 'Cats' },
          { id: OTHER_ID, title: 'Lost photo' },
        ]),
      )
      expect(await saved).toEqual([CHAT_ID])

      expect(sent()).toEqual([[CHAT_ID]])
      expect(await store.get(CHAT_ID)).toEqual(upgraded(CHAT_ID, 'Cats'))
      await expect(store.get(OTHER_ID)).rejects.toMatchObject(cannotOpen)
      expect(logError).toHaveBeenCalledWith(
        'Failed to read a chat stored on this device',
        expect.objectContaining({ name: 'AttachmentPayloadMissingError' }),
        expect.objectContaining({ metadata: { chatId: OTHER_ID } }),
      )
      const unreadable = (await rawRows('chats')).find(
        (row) => row.id === OTHER_ID,
      )
      expect(unreadable).toMatchObject({ title: 'Lost photo' })
      expect(unreadable).not.toHaveProperty('threadFormat')
    })
  })

  it('does not write back a chat deleted while its run was finishing', async () => {
    await store.update(CHAT_ID, () => thread())
    const deleted = vi.fn()
    chatEvents.on(deleted)

    await store.delete(CHAT_ID)
    const late = await store.update(CHAT_ID, (current) =>
      thread({ ...current, title: 'Late write' }),
    )

    expect(late).toBeNull()
    expect(await rawRows('chats')).toEqual([])
    expect(deleted).toHaveBeenCalledExactlyOnceWith({
      reason: 'delete',
      ids: [CHAT_ID],
    })
  })

  it('serializes updates so concurrent runs keep each other’s changes', async () => {
    await store.update(CHAT_ID, () => thread())
    await Promise.all([
      store.update(CHAT_ID, (current) => ({ ...current!, title: 'Renamed' })),
      store.update(CHAT_ID, (current) => ({
        ...current!,
        model: 'other-model',
      })),
    ])
    expect(await store.get(CHAT_ID)).toMatchObject({
      title: 'Renamed',
      model: 'other-model',
    })
  })
})

it('opens a previous tab chat from guest history without overwriting newer device data', async () => {
  const tab = localThreadStore('tab')
  const guest = localThreadStore('guest')
  const recent = thread({ title: 'Newer title' })
  const old = storedThread(OTHER_ID, { title: 'Only in the tab' })
  await guest.add(recent)
  await tab.add(thread({ title: 'Old title' }))
  await tab.add(old)
  const [opened, listed] = await Promise.all([
    guest.get(OTHER_ID),
    guest.list(),
  ])
  expect(opened).toEqual(old)
  expect(listed.map(({ title }) => title).sort()).toEqual([
    'Newer title',
    'Only in the tab',
  ])
  expect(await tab.list()).toEqual([])
  sessionStorage.clear()
  expect(await guest.get(OTHER_ID)).toEqual(old)
  expect(await guest.get(CHAT_ID)).toEqual(recent)
})

describe('tab storage fallback', () => {
  it('refuses a chat the full session storage cannot hold instead of reporting it kept', async () => {
    const store = localThreadStore('tab')
    const kept = storedThread(OTHER_ID, { title: 'Kept' })
    await store.add(kept)
    const full = vi.spyOn(sessionStorage, 'setItem').mockImplementation(() => {
      throw new DOMException(
        'The quota has been exceeded.',
        'QuotaExceededError',
      )
    })
    try {
      await expect(
        store.add(thread({ title: 'Too much' })),
      ).rejects.toMatchObject({
        detail: {
          code: 'LOCAL_SAVE_FAILED',
          action: 'revise',
          message:
            'This browser tab has no room for more chats. Delete some chats, or sign in to keep more.',
        },
      })
    } finally {
      full.mockRestore()
    }
    expect((await store.list()).map(({ id }) => id)).toEqual([OTHER_ID])
    expect(await store.get(CHAT_ID)).toBeNull()
  })

  it('lists an old chat it has no room to rewrite, and says why it cannot open it', async () => {
    const store = localThreadStore('tab')
    const kept = storedThread(OTHER_ID, { title: 'Kept' })
    await store.add(kept)
    const [row] = JSON.parse(
      sessionStorage.getItem('tinfoil-sync-session-chats')!,
    )
    const old = {
      id: CHAT_ID,
      title: 'Old chat',
      createdAt: '2026-01-01T00:00:00.000Z',
      messages: [
        {
          role: 'user',
          content: 'Hi',
          timestamp: '2026-01-01T00:00:01.000Z',
        },
      ],
    }
    sessionStorage.setItem(
      'tinfoil-sync-session-chats',
      JSON.stringify([row, old]),
    )
    client.post.mockImplementation(async (path: string) => {
      if (path !== '/v1/threads/upgrade') throw new Error(`Unexpected ${path}`)
      return { threads: [storedThread(CHAT_ID, { title: 'Old chat' })] }
    })
    const full = vi.spyOn(sessionStorage, 'setItem').mockImplementation(() => {
      throw new DOMException(
        'The quota has been exceeded.',
        'QuotaExceededError',
      )
    })
    try {
      expect((await store.list()).map(({ id }) => id)).toEqual([
        OTHER_ID,
        CHAT_ID,
      ])
      await vi.waitFor(() =>
        expect(logError).toHaveBeenCalledWith(
          'Failed to upgrade a chat stored on this device',
          expect.objectContaining({ code: 'LOCAL_SAVE_FAILED' }),
          expect.objectContaining({ metadata: { chatId: CHAT_ID } }),
        ),
      )
      await expect(store.get(CHAT_ID)).rejects.toMatchObject({
        detail: { code: 'LOCAL_SAVE_FAILED', action: 'revise' },
      })
    } finally {
      full.mockRestore()
    }
  })

  it('uses session storage without opening a database for a tab-only chat', async () => {
    const shared = globalThis.indexedDB
    const isolated = new IDBFactory()
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: isolated,
    })
    try {
      const store = localThreadStore('tab')
      const saved = thread({
        messages: [
          {
            id: 'm1',
            role: 'user',
            createdAt: '2026-05-01T10:00:01Z',
            content: 'Signed out question',
          },
        ],
      })
      await store.update(CHAT_ID, () => saved)

      const [row] = JSON.parse(
        sessionStorage.getItem('tinfoil-sync-session-chats')!,
      )
      expect(row).toMatchObject({
        id: CHAT_ID,
        isLocalOnly: true,
        threadFormat: 1,
        messages: [{ id: 'm1', content: 'Signed out question' }],
      })
      expect(await store.get(CHAT_ID)).toEqual(saved)
      expect((await store.list()).map((summary) => summary.id)).toEqual([
        CHAT_ID,
      ])
      expect(await isolated.databases()).toEqual([])
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', {
        configurable: true,
        value: shared,
      })
    }
  })

  it("keeps a signed-out chat's image bytes and page images in memory, not session storage", async () => {
    const store = localThreadStore('tab')
    const scan: AttachmentDescriptor = {
      id: 'att_scan',
      kind: 'document',
      fileName: 'scan.pdf',
      mimeType: 'application/pdf',
      size: 8,
      pages: [
        { page: 1, text: 'Typed text', image: '', is_scanned: false },
        { page: 2, text: 'Scanned text', image: 'cGFnZQ==', is_scanned: true },
      ],
    }
    const saved = thread({
      messages: [
        {
          id: 'm1',
          role: 'user',
          createdAt: '2026-05-01T10:00:01Z',
          content: 'What is this?',
          attachments: [IMAGE, scan],
        },
      ],
    })
    try {
      await store.update(CHAT_ID, () => saved)

      const [row] = JSON.parse(
        sessionStorage.getItem('tinfoil-sync-session-chats')!,
      )
      const { base64: _, ...thumbnailOnly } = IMAGE
      expect(row.messages).toEqual([
        {
          id: 'm1',
          role: 'user',
          createdAt: '2026-05-01T10:00:01Z',
          content: 'What is this?',
          attachments: [
            thumbnailOnly,
            {
              ...scan,
              pages: [
                { page: 1, text: 'Typed text', image: '', is_scanned: false },
                { page: 2, text: 'Scanned text', image: '', is_scanned: true },
              ],
            },
          ],
        },
      ])
      expect(await store.get(CHAT_ID)).toEqual(saved)
    } finally {
      await store.deleteAll()
    }
  })
})
