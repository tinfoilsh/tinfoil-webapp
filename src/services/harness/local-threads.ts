import type { Chat } from '@/components/chat/types'
import { PLACEHOLDER_CHAT_TITLE } from '@/constants/chat'
import { chatEvents } from '@/services/storage/chat-events'
import { deletedChatsTracker } from '@/services/storage/deleted-chats-tracker'
import {
  guestIndexedDBStorage,
  indexedDBStorage,
  type AttachmentOriginal,
  type ChatInsert,
  type IndexedDBStorage,
  type Chat as StoredChatRow,
} from '@/services/storage/indexed-db'
import { sessionChatStorage } from '@/services/storage/session-storage'
import { logError } from '@/utils/error-handling'
import {
  heldImages,
  withHeldImages,
  withoutBytes,
  type ImagesById,
} from '@tinfoil/chat-client/held-images'
import {
  COMPACTION_ROLE,
  ERROR_ACTIONS,
  ERROR_CODES,
  QUESTIONS_WIDGET,
  ROUTES,
} from './protocol'
import { sameAnswers, sentAnswers } from './question-answers'
import { harnessAPI } from './runtime'
import { HarnessError } from './sse'
import type {
  AttachmentDescriptor,
  Message,
  StoredThread,
  Thread,
  ThreadMessage,
  ThreadSort,
  ThreadSummary,
} from './types'

// A chat kept on this device is a thread in the harness's format. A turn
// sends it back as the thread, and the run's final event returns the
// updated thread, which replaces it.

// The files a user picked for image attachments, by attachment id. A thread
// holds the copy models read; the originals are only shown and downloaded,
// and never sent with a turn.
export type Originals = ReadonlyMap<string, AttachmentOriginal>

export interface LocalThreadStore {
  // The chats newest first, by their latest activity unless `sort` names
  // their creation.
  list(sort?: ThreadSort): Promise<ThreadSummary[]>
  get(id: string): Promise<StoredThread | null>
  // Reads, changes, and writes one thread at a time, so concurrent runs of
  // the same chat cannot lose each other's messages. Returning null skips
  // the write, as does a chat deleted in the meantime. Originals of the
  // written thread's attachments are kept with it.
  update(
    id: string,
    change: (current: StoredThread | null) => StoredThread | null,
    originals?: Originals,
  ): Promise<StoredThread | null>
  // Stores a chat that arrives from elsewhere, such as the cloud, under its
  // own id, even one deleted from this device before. A chat already stored
  // under the id is kept, and null is returned.
  add(
    thread: StoredThread,
    originals?: Originals,
    insert?: ChatInsert,
  ): Promise<StoredThread | null>
  originals(id: string, attachmentIds: readonly string[]): Promise<Originals>
  originalIds(id: string): Promise<ReadonlySet<string>>
  delete(id: string): Promise<void>
  deleteAll(): Promise<number>
  // Deletes every chat but the favorites, and returns the ids of the
  // favorites it kept.
  deleteAllButFavorites(): Promise<string[]>
}

// Rows the browser writes hold a thread under this marker, which tells them
// from rows the previous client wrote.
const THREAD_FORMAT = 1
// Statuses with which the harness refuses an old row itself, rather than
// the request that carried it.
const REFUSED_ROW_STATUSES = new Set([400, 413])
// How long the harness has to upgrade one old row, which may carry its
// images.
const UPGRADE_TIMEOUT_MS = 120_000
// The name of the DOMException a full web storage throws.
const QUOTA_EXCEEDED = 'QuotaExceededError'
const READ_FAILED = 'Failed to read a chat stored on this device'
const UPGRADE_FAILED = 'Failed to upgrade a chat stored on this device'
const GUEST_DELETION_PREFIX = 'guest:'

// How rewriting one old row as a thread ended.
type Upgrade =
  | { status: 'written' | 'skipped' | 'unreadable' }
  | { status: 'failed'; cause: unknown }

// An old chat the harness refused to upgrade, or this device cannot read.
const cannotOpen = () =>
  new HarnessError({
    code: ERROR_CODES.localChatUnreadable,
    action: ERROR_ACTIONS.stop,
    message:
      'This chat was saved by an earlier version of Tinfoil Chat and could not be opened.',
  })

type Value = Record<string, unknown>
const str = (value: unknown): string => (typeof value === 'string' ? value : '')
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const obj = (value: unknown): Value =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Value)
    : {}
const defined = <T extends object>(value: T): T =>
  Object.fromEntries(
    Object.entries(value).filter(([, field]) => field !== undefined),
  ) as T

export const now = () => new Date().toISOString()

// The copy of a new chat this device lists until the harness returns the
// chat its first turn made.
export function newThread(id: string): StoredThread {
  const createdAt = now()
  return {
    id,
    title: PLACEHOLDER_CHAT_TITLE,
    titleState: 'placeholder',
    createdAt,
    updatedAt: createdAt,
    model: '',
    projectId: null,
    presetId: null,
    pinned: false,
    webSearchEnabled: true,
    messages: [],
    activeRun: null,
  }
}

// A chat on this device belongs to no project and has no run the harness
// could report.
export function localSummary(thread: StoredThread): ThreadSummary {
  return summaryOf(
    { ...thread, activityAt: activityAt(thread.createdAt, thread.messages) },
    thread.messages.length,
  )
}

function activityAt(
  createdAt: string | undefined,
  messages: readonly ThreadMessage[],
): string {
  let latest = Date.parse(createdAt ?? '') || 0
  for (const message of messages) {
    const time = Date.parse(message.createdAt)
    if (time > latest) latest = time
  }
  return new Date(latest).toISOString()
}

function summaryOf(
  thread: Omit<StoredThread, 'messages'> & { activityAt?: string },
  messageCount: number,
): ThreadSummary {
  return {
    id: thread.id,
    title: thread.title,
    titleState: thread.titleState,
    createdAt: thread.createdAt ?? null,
    updatedAt: thread.updatedAt ?? null,
    activityAt: thread.activityAt ?? thread.createdAt ?? '',
    model: thread.model ?? '',
    projectId: null,
    pinned: thread.pinned === true,
    webSearchEnabled: thread.webSearchEnabled ?? true,
    ...(typeof thread.reasoningEffort === 'string'
      ? { reasoningEffort: thread.reasoningEffort }
      : {}),
    ...(typeof thread.thinkingEnabled === 'boolean'
      ? { thinkingEnabled: thread.thinkingEnabled }
      : {}),
    messageCount,
    activeRun: null,
    contextUsage: thread.contextUsage ?? null,
    ...(thread.flagged ? { flagged: true } : {}),
  }
}

// An old row as the list shows it until the harness rewrites it.
function legacySummary(row: Value, messageCount: number): ThreadSummary {
  const title = str(row.title)
  const createdAt = str(row.createdAt) || undefined
  const updatedAt = str(row.updatedAt) || undefined
  return summaryOf(
    {
      id: str(row.id),
      title: title || PLACEHOLDER_CHAT_TITLE,
      titleState: str(row.titleState) || (title ? 'generated' : 'placeholder'),
      createdAt,
      updatedAt,
      activityAt: str(row.activityAt) || updatedAt || createdAt,
      model: str(row.model),
      projectId: null,
      presetId: null,
      pinned: false,
      webSearchEnabled:
        typeof row.webSearchEnabled === 'boolean' ? row.webSearchEnabled : true,
      activeRun: null,
    },
    messageCount,
  )
}

// The chat as the view shows it, without the image bytes and page images
// its attachments hold.
export function localThreadView(
  thread: StoredThread,
  originalIds: ReadonlySet<string> = new Set(),
): Thread {
  return {
    ...localSummary(thread),
    presetId: thread.presetId ?? null,
    messages: thread.messages.map(({ attachments, ...message }): Message =>
      attachments
        ? {
            ...message,
            attachments: attachments.map(
              ({ base64: _, pages: __, ...shown }) =>
                originalIds.has(shown.id)
                  ? { ...shown, hasOriginal: true }
                  : shown,
            ),
          }
        : message,
    ),
    hasOlder: false,
  }
}

// A document's text as the harness reads a stored one: its extracted text,
// or else the text of its pages.
export function localDocumentText(attachment: AttachmentDescriptor): string {
  if (attachment.textContent) return attachment.textContent
  return (attachment.pages ?? [])
    .map((page) => page.text)
    .filter(Boolean)
    .join('\n\n')
}

// The copy of a thread a share carries. A share holds image thumbnails and
// document text, never image bytes or page images; a document whose text is
// only in its pages keeps that text.
export function shareThread(thread: StoredThread): StoredThread {
  return {
    ...thread,
    messages: thread.messages.map((message) =>
      message.attachments
        ? {
            ...message,
            attachments: message.attachments.map((attachment) => {
              const { base64: _, pages: __, ...shared } = attachment
              const text = localDocumentText(attachment)
              return text ? { ...shared, textContent: text } : shared
            }),
          }
        : message,
    ),
  }
}

// Whether the messages before a compaction marker hold a questions widget
// whose answers the chat's next question sends.
function coversUnsentAnswers(
  messages: readonly ThreadMessage[],
  marker: number,
): boolean {
  const sent = sentAnswers(messages)
  return messages
    .slice(0, marker)
    .some(
      ({ role, timeline }) =>
        role === 'assistant' &&
        timeline?.some(
          (block) =>
            block.type === 'tool_call' &&
            block.name === QUESTIONS_WIDGET &&
            !sameAnswers(block, sent[block.toolCallId ?? block.id]),
        ),
    )
}

// A chat from its latest compaction marker on: the marker, whose summary
// covers every message before it, and the messages after it. The harness
// reads no more of the chat, unless a request is about a message the marker
// covers, which sends the chat whole. To answer a question it also reads the
// exchange before that question, so a turn sends the chat whole unless an
// earlier question follows the marker too. A question also sends the answers
// the user gave to questions widgets since a message last sent them, so a
// turn sends the chat whole while the marker covers a widget with such
// answers.
export function fromLatestCompaction(
  thread: StoredThread,
  about?: string,
  answering = false,
): StoredThread {
  const { messages } = thread
  const marker = messages.findLastIndex(({ role }) => role === COMPACTION_ROLE)
  if (marker <= 0) return thread
  const subject =
    about === undefined
      ? messages.length
      : messages.findIndex(({ id }) => id === about)
  // The question a turn answers: the message itself, or the one its reply
  // answers.
  const question =
    messages[subject]?.role === 'assistant'
      ? messages.findLastIndex(
          ({ role }, index) => index < subject && role === 'user',
        )
      : subject
  const sent = answering
    ? messages.some(
        ({ role }, index) =>
          index > marker && index < question && role === 'user',
      ) && !coversUnsentAnswers(messages, marker)
    : subject > marker
  return sent ? { ...thread, messages: messages.slice(marker) } : thread
}

// The messages of a chat once the harness answered with it. An answer that
// starts at a compaction marker is the chat from that marker on, as it was
// sent: it follows the messages this device holds before the first one the
// answer holds too.
export function afterEarlier(
  stored: readonly ThreadMessage[],
  returned: ThreadMessage[],
): ThreadMessage[] {
  if (returned[0]?.role !== COMPACTION_ROLE) return returned
  const held = new Set(returned.map(({ id }) => id))
  const from = stored.findIndex(({ id }) => held.has(id))
  return [...(from < 0 ? stored : stored.slice(0, from)), ...returned]
}

export function isThread(value: unknown): value is StoredThread {
  return (
    !!value && typeof value === 'object' && Array.isArray(obj(value).messages)
  )
}

const requestUpgrade = (row: Value) =>
  harnessAPI().post<{ threads?: unknown }>(
    ROUTES.upgrade,
    { threads: [row] },
    { keyless: true, signal: AbortSignal.timeout(UPGRADE_TIMEOUT_MS) },
  )

// A row the harness refuses itself is handed back as null; the failure of
// the request that carried it is thrown.
function refusedAsNull(cause: unknown): null {
  if (
    cause instanceof HarnessError &&
    REFUSED_ROW_STATUSES.has(cause.status ?? 0)
  )
    return null
  throw cause
}

// An old row without its attachments' bytes: an image keeps its id and
// thumbnail, and a document its pages' text.
function withoutAttachmentBytes(row: Value): Value {
  return {
    ...row,
    messages: arr(row.messages).map((item) => {
      const message = obj(item)
      if (!Array.isArray(message.attachments)) return message
      return {
        ...message,
        attachments: message.attachments.map((value) => {
          const { base64: _, ...attachment } = obj(value)
          return Array.isArray(attachment.pages)
            ? {
                ...attachment,
                pages: attachment.pages.map((page) => ({
                  ...obj(page),
                  image: '',
                })),
              }
            : attachment
        }),
      }
    }),
  }
}

// Upgrades a chat this device stored in the previous client's format into a
// thread through the harness's reader of old chats, one chat per request. A
// chat too large to send goes again without its attachments' bytes; this
// device keeps the originals of its images, which it still shows. A chat the
// harness refuses is handed back as null.
async function upgradeRow(row: Value): Promise<StoredThread | null> {
  let result: { threads?: unknown }
  try {
    result = await requestUpgrade(row)
  } catch (cause) {
    if (
      !(cause instanceof HarnessError) ||
      cause.code !== ERROR_CODES.payloadTooLarge
    )
      return refusedAsNull(cause)
    try {
      result = await requestUpgrade(withoutAttachmentBytes(row))
    } catch (retry) {
      return refusedAsNull(retry)
    }
  }
  const [thread, ...rest] = arr(result?.threads)
  if (rest.length || !isThread(thread))
    throw new HarnessError({
      code: ERROR_CODES.upstreamRefused,
      action: ERROR_ACTIONS.retry,
      message: 'The chat service returned an invalid chat.',
    })
  return { ...thread, id: str(row.id) || thread.id }
}

// The images of an old row, as the originals of the image attachments the
// harness upgraded them into; the upgraded thread holds the copy models
// read. An attachment keeps its id, and an image the row kept on its message
// is matched in order to the message's upgraded images.
function legacyOriginals(row: Value, thread: StoredThread): Originals {
  const originals = new Map<string, AttachmentOriginal>()
  arr(row.messages).forEach((item, index) => {
    const message = obj(item)
    const images = (thread.messages[index]?.attachments ?? []).filter(
      (attachment) => attachment.kind === 'image',
    )
    const keep = (attachment: AttachmentDescriptor | undefined, old: Value) => {
      const base64 = str(old.base64)
      if (attachment && base64)
        originals.set(attachment.id, {
          base64,
          mimeType: str(old.mimeType) || attachment.mimeType,
        })
    }
    const listed = arr(message.attachments).map(obj)
    if (listed.length) {
      for (const old of listed)
        keep(
          images.find((image) => image.id === str(old.id)),
          old,
        )
      return
    }
    const kept = arr(message.imageData)
      .map(obj)
      .filter((old) => str(old.base64))
    if (kept.length === images.length)
      kept.forEach((old, at) => keep(images[at], old))
  })
  return originals
}

// A chat as a row the previous client's storage reads: its messages stay on
// the row, so IndexedDB keeps their attachments' content apart, and the
// rest of the thread is kept with it as it is.
interface ThreadRow {
  activityAt: string
  id: string
  isLocalOnly: true
  threadFormat: typeof THREAD_FORMAT
  title: string
  createdAt?: string
  updatedAt?: string
  messages: ThreadMessage[]
  thread: Omit<StoredThread, 'messages'>
}

function rowOf({ messages, ...thread }: StoredThread): ThreadRow {
  return {
    activityAt: activityAt(thread.createdAt, messages),
    id: thread.id,
    isLocalOnly: true,
    threadFormat: THREAD_FORMAT,
    title: thread.title,
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
    messages,
    thread,
  }
}

const isThreadRow = (row: Value) => row.threadFormat === THREAD_FORMAT

// A row read back, without what storage added to its messages.
function threadOf(row: Value): StoredThread {
  return {
    ...(obj(row.thread) as Omit<StoredThread, 'messages'>),
    id: str(row.id),
    messages: arr(row.messages).map((item) => {
      const { timestamp: _, attachments, ...message } = obj(item)
      return defined({
        ...message,
        ...(Array.isArray(attachments)
          ? {
              attachments: attachments.map((value) => {
                const { storagePayloadId: __, ...attachment } = obj(value)
                // An image's payload placeholder.
                if (
                  attachment.kind === 'image' &&
                  attachment.textContent === ''
                )
                  delete attachment.textContent
                return defined(attachment)
              }),
            }
          : {}),
      }) as ThreadMessage
    }),
  }
}

interface Backend {
  summaries(): Promise<{ row: Value; messageCount: number }[]>
  read(id: string): Promise<Value | null>
  write(
    thread: StoredThread,
    originals: Originals,
    insert?: ChatInsert,
  ): Promise<boolean>
  originals(id: string, attachmentIds: readonly string[]): Promise<Originals>
  originalIds(id: string): Promise<ReadonlySet<string>>
  remove(id: string): Promise<void>
  ids(): Promise<string[]>
  removeAll(): Promise<void>
}

const attachmentIdsOf = (thread: StoredThread) =>
  thread.messages.flatMap((message) =>
    (message.attachments ?? []).map((attachment) => attachment.id),
  )

// Originals kept in this page's memory only, by chat and attachment id.
function pageOriginals() {
  const chats = new Map<string, Map<string, AttachmentOriginal>>()
  return {
    write(thread: StoredThread, originals: Originals) {
      const previous = chats.get(thread.id)
      const kept = new Map<string, AttachmentOriginal>()
      for (const id of attachmentIdsOf(thread)) {
        const original = originals.get(id) ?? previous?.get(id)
        if (original) kept.set(id, original)
      }
      if (kept.size) chats.set(thread.id, kept)
      else chats.delete(thread.id)
    },
    async ids(id: string) {
      return new Set(chats.get(id)?.keys())
    },
    async get(id: string, attachmentIds: readonly string[]) {
      const kept = chats.get(id)
      const found = new Map<string, AttachmentOriginal>()
      for (const attachmentId of attachmentIds) {
        const original = kept?.get(attachmentId)
        if (original) found.set(attachmentId, original)
      }
      return found
    },
    remove: (id: string) => chats.delete(id),
    clear: () => chats.clear(),
  }
}

const hasPayload = (attachment: AttachmentDescriptor) =>
  attachment.base64 !== undefined ||
  attachment.textContent !== undefined ||
  attachment.pages !== undefined

function indexedDBBackend(storage: IndexedDBStorage): Backend {
  return {
    async summaries() {
      return (await storage.getChatSummaries())
        .filter((row) => row.isLocalOnly === true)
        .map((row) => ({
          row: obj(row),
          messageCount: row.messageCount ?? 0,
        }))
    },
    async read(id) {
      const row = await storage.getChat(id, { localOnly: true })
      return row ? obj(row) : null
    },
    async write(thread, originals, insert) {
      const row = rowOf(thread)
      const result = await storage.saveChat(
        {
          ...row,
          // Every stored attachment needs some payload for the payload store.
          messages: row.messages.map((message) =>
            message.attachments
              ? {
                  ...message,
                  attachments: message.attachments.map((attachment) =>
                    hasPayload(attachment)
                      ? attachment
                      : { ...attachment, textContent: '' },
                  ),
                }
              : message,
          ),
        } as unknown as StoredChatRow,
        originals,
        insert,
      )
      return result.saved
    },
    originals: (id, attachmentIds) =>
      storage.getAttachmentOriginals(id, attachmentIds),
    originalIds: (id) => storage.originalIds(id),
    remove: (id) => storage.deleteChat(id),
    ids: () => storage.getAllChatIds(),
    async removeAll() {
      await storage.deleteAllChats()
    },
  }
}

// Why a chat could not be kept in this tab's session storage: most often the
// storage is full, which only fewer chats, or signing in, makes room for.
function tabSaveFailure(cause: unknown): HarnessError {
  const full = cause instanceof DOMException && cause.name === QUOTA_EXCEEDED
  return new HarnessError({
    code: ERROR_CODES.localSaveFailed,
    action: full ? ERROR_ACTIONS.revise : ERROR_ACTIONS.stop,
    message: full
      ? 'This browser tab has no room for more chats. Delete some chats, or sign in to keep more.'
      : 'This chat could not be saved in this browser tab.',
  })
}

// A signed-out visitor's chats last as long as the browser tab. Session
// storage cannot hold large images, so an image's bytes, its original and a
// document's page images stay in this page's memory only, by chat and
// attachment id; after a reload the chat keeps the image's thumbnail and the
// document's text.
function sessionBackend(): Backend {
  const images = new Map<string, ImagesById>()
  const originals = pageOriginals()
  return {
    async summaries() {
      return sessionChatStorage.getAllChats().map((chat) => ({
        row: obj(chat),
        messageCount: chat.messages.length,
      }))
    },
    async read(id) {
      const chat = sessionChatStorage.getChat(id)
      const row = chat && obj(chat)
      const kept = images.get(id)
      if (!row) images.delete(id)
      if (!row || !kept || !isThreadRow(row)) return row
      return {
        ...row,
        messages: withHeldImages(arr(row.messages) as ThreadMessage[], kept),
      }
    },
    async write(thread, picked) {
      const kept = heldImages(thread.messages)
      try {
        sessionChatStorage.saveChat(
          rowOf({
            ...thread,
            messages: thread.messages.map((message) =>
              message.attachments
                ? {
                    ...message,
                    attachments: message.attachments.map((attachment) =>
                      kept.has(attachment.id)
                        ? withoutBytes(attachment)
                        : attachment,
                    ),
                  }
                : message,
            ),
          }) as unknown as Chat,
        )
      } catch (cause) {
        throw tabSaveFailure(cause)
      }
      if (kept.size) images.set(thread.id, kept)
      else images.delete(thread.id)
      originals.write(thread, picked)
      return true
    },
    originals: originals.get,
    originalIds: originals.ids,
    async remove(id) {
      sessionChatStorage.deleteChat(id)
      images.delete(id)
      originals.remove(id)
    },
    async ids() {
      return sessionChatStorage.getAllChats().map((chat) => chat.id)
    },
    async removeAll() {
      sessionChatStorage.clearAll()
      images.clear()
      originals.clear()
    },
  }
}

// A tab restored across an update can still hold guest chats. Finish copying
// them before resolving a local URL or listing the new database.
function guestBackend(): Backend {
  const database = indexedDBBackend(guestIndexedDBStorage)
  let migration: Promise<void> | undefined
  async function migrate() {
    for (const { id } of sessionChatStorage.getAllChats()) {
      if (!id) continue
      try {
        const thread = await localThreadStore('tab').get(id)
        if (!thread) continue
        if (
          !(await database.read(id)) &&
          !(await database.write(thread, new Map(), {}))
        )
          continue
        sessionChatStorage.deleteChat(id)
      } catch (cause) {
        logError('Failed to move a tab chat into guest history', cause, {
          component: 'localThreads',
          action: 'migrate',
        })
      }
    }
  }
  const ready = () => {
    if (!migration && sessionChatStorage.getAllChats().length)
      migration = migrate()
    return migration
  }
  return {
    ...database,
    async summaries() {
      await ready()
      return database.summaries()
    },
    async read(id) {
      await ready()
      return database.read(id)
    },
    async ids() {
      await ready()
      return database.ids()
    },
    async remove(id) {
      await ready()
      await database.remove(id)
      if (sessionChatStorage.getChat(id)) sessionChatStorage.deleteChat(id)
    },
    async removeAll() {
      await database.removeAll()
      sessionChatStorage.clearAll()
    },
  }
}

function createStore(
  backend: Backend,
  { durable, guest = false }: { durable: boolean; guest?: boolean },
): LocalThreadStore {
  const tails = new Map<string, Promise<unknown>>()
  // Transferring a guest chat keeps its ID in the account's store.
  const deletionId = (id: string) => (guest ? GUEST_DELETION_PREFIX + id : id)
  // Durable stores share the deletion tracker, so a run that finishes after
  // its chat was deleted cannot write the chat back.
  const isDeleted = (id: string) =>
    durable && deletedChatsTracker.isDeleted(deletionId(id))
  const serialize = <T>(id: string, task: () => Promise<T>): Promise<T> => {
    const run = (tails.get(id) ?? Promise.resolve()).catch(() => {}).then(task)
    tails.set(id, run)
    void run
      .finally(() => {
        if (tails.get(id) === run) tails.delete(id)
      })
      .catch(() => {})
    return run
  }
  const emit = (event: Parameters<typeof chatEvents.emit>[0]) => {
    if (durable) chatEvents.emit(event)
  }
  const markDeleted = (ids: string[], deleted: boolean) => {
    if (!durable) return
    for (const id of ids)
      if (deleted) deletedChatsTracker.markAsDeleted(deletionId(id))
      else deletedChatsTracker.removeDeletion(deletionId(id))
  }
  // Deletes one chat, marked deleted first so a run that ends after it
  // cannot write it back. Callers serialize it with the chat's other writes.
  const remove = async (id: string) => {
    markDeleted([id], true)
    try {
      await backend.remove(id)
    } catch (error) {
      markDeleted([id], false)
      throw error
    }
    unreadable.delete(id)
  }
  // Rows the previous client wrote are listed as they are and rewritten as
  // threads one at a time in the background; a chat opened first is
  // rewritten at once. A row the harness refuses, or this device cannot
  // read, such as one missing an attachment's content, stays as it was, is
  // not sent again from this page, and says it cannot be opened. One that
  // failed in any other way is tried again by a later listing.
  const unreadable = new Set<string>()
  const upgrades = new Map<string, Promise<Upgrade>>()
  const logUpgradeFailure = (id: string, message: string, cause: unknown) =>
    logError(message, cause, {
      component: 'localThreads',
      action: 'upgradeOldRows',
      metadata: { chatId: id },
    })
  const upgradeOne = (id: string): Promise<Upgrade> => {
    let upgrade = upgrades.get(id)
    if (upgrade) return upgrade
    upgrade = (async (): Promise<Upgrade> => {
      let row: Value | null
      try {
        row = await backend.read(id)
      } catch (cause) {
        logUpgradeFailure(id, READ_FAILED, cause)
        unreadable.add(id)
        return { status: 'unreadable' }
      }
      if (!row || isThreadRow(row)) return { status: 'skipped' }
      let thread: StoredThread | null
      try {
        thread = await upgradeRow(row)
      } catch (cause) {
        logUpgradeFailure(id, UPGRADE_FAILED, cause)
        return { status: 'failed', cause }
      }
      if (!thread) {
        logUpgradeFailure(id, UPGRADE_FAILED, undefined)
        unreadable.add(id)
        return { status: 'unreadable' }
      }
      // A row this device fails to rewrite, as when its storage is full,
      // stays as it was until a later attempt.
      try {
        const saved = await serialize(id, async () => {
          const current = await backend.read(id)
          if (!current || isThreadRow(current) || isDeleted(id)) return false
          return backend.write({ ...thread, id }, legacyOriginals(row, thread))
        })
        return { status: saved ? 'written' : 'skipped' }
      } catch (cause) {
        logUpgradeFailure(id, UPGRADE_FAILED, cause)
        return { status: 'failed', cause }
      }
    })().finally(() => upgrades.delete(id))
    upgrades.set(id, upgrade)
    return upgrade
  }
  let upgrading: Promise<void> | null = null
  const upgradeOldRows = (ids: string[]) => {
    upgrading ??= (async () => {
      const written: string[] = []
      for (const id of ids)
        if (!unreadable.has(id) && (await upgradeOne(id)).status === 'written')
          written.push(id)
      if (written.length) emit({ reason: 'save', ids: written })
    })().finally(() => {
      upgrading = null
    })
    return upgrading
  }
  const isOldRow = async (id: string) =>
    (await backend.summaries()).some(
      ({ row }) => str(row.id) === id && !isThreadRow(row),
    )
  const readThread = async (id: string): Promise<StoredThread | null> => {
    if (unreadable.has(id)) throw cannotOpen()
    let row: Value | null
    try {
      row = await backend.read(id)
    } catch (cause) {
      if (!(await isOldRow(id))) throw cause
      logUpgradeFailure(id, READ_FAILED, cause)
      unreadable.add(id)
      throw cannotOpen()
    }
    if (row && !isThreadRow(row)) {
      const upgrade = await upgradeOne(id)
      if (upgrade.status === 'unreadable') throw cannotOpen()
      if (upgrade.status === 'failed') throw upgrade.cause
      if (upgrade.status === 'written') emit({ reason: 'save', ids: [id] })
      row = await backend.read(id)
    }
    return row && isThreadRow(row) ? threadOf(row) : null
  }
  return {
    async list(sort) {
      const rows = (await backend.summaries()).filter(
        ({ row }) => !isDeleted(str(row.id)),
      )
      const oldIds = new Set(
        rows
          .filter(({ row }) => !isThreadRow(row))
          .map(({ row }) => str(row.id)),
      )
      // A chat deleted or replaced since, as in another tab, is forgotten.
      for (const id of unreadable) if (!oldIds.has(id)) unreadable.delete(id)
      const old = [...oldIds].filter((id) => !unreadable.has(id))
      if (old.length)
        void upgradeOldRows(old).catch((cause) =>
          logError('Failed to upgrade chats stored on this device', cause, {
            component: 'localThreads',
            action: 'upgradeOldRows',
          }),
        )
      // A chat stored without its creation time is placed by its latest
      // activity.
      const listedAt = ({ createdAt, activityAt }: ThreadSummary) =>
        Date.parse(sort === 'created' ? createdAt || activityAt : activityAt)
      return rows
        .map(({ row, messageCount }) =>
          isThreadRow(row)
            ? summaryOf(
                {
                  ...(obj(row.thread) as Omit<StoredThread, 'messages'>),
                  id: str(row.id),
                  activityAt: str(row.activityAt) || undefined,
                },
                messageCount,
              )
            : legacySummary(row, messageCount),
        )
        .sort((a, b) => listedAt(b) - listedAt(a))
    },
    async get(id) {
      if (isDeleted(id)) return null
      return readThread(id)
    },
    async update(id, change, originals = new Map()) {
      // An old row is upgraded before the change reads it.
      if (!isDeleted(id)) await readThread(id)
      return serialize(id, async () => {
        if (isDeleted(id)) return null
        const row = await backend.read(id)
        const next = change(row && isThreadRow(row) ? threadOf(row) : null)
        if (!next || isDeleted(id)) return null
        if (!(await backend.write(next, originals))) return null
        emit({ reason: 'save', ids: [id] })
        return next
      })
    },
    add(thread, originals = new Map(), insert = {}) {
      return serialize(thread.id, async () => {
        if (await backend.read(thread.id)) return null
        insert.checkOwner?.()
        markDeleted([thread.id], false)
        unreadable.delete(thread.id)
        if (!(await backend.write(thread, originals, insert))) return null
        emit({ reason: 'save', ids: [thread.id] })
        return thread
      })
    },
    async originals(id, attachmentIds) {
      if (isDeleted(id)) return new Map()
      return backend.originals(id, attachmentIds)
    },
    async originalIds(id) {
      if (isDeleted(id)) return new Set<string>()
      return backend.originalIds(id)
    },
    delete(id) {
      return serialize(id, async () => {
        await remove(id)
        emit({ reason: 'delete', ids: [id] })
      })
    },
    async deleteAll() {
      const ids = await backend.ids()
      markDeleted(ids, true)
      try {
        await backend.removeAll()
      } catch (error) {
        markDeleted(ids, false)
        throw error
      }
      unreadable.clear()
      emit({ reason: 'delete-all' })
      return ids.length
    },
    async deleteAllButFavorites() {
      const favorites = new Set(
        (await backend.summaries())
          .filter(
            ({ row }) => isThreadRow(row) && obj(row.thread).pinned === true,
          )
          .map(({ row }) => str(row.id)),
      )
      const deleted: string[] = []
      try {
        for (const id of await backend.ids()) {
          if (favorites.has(id)) continue
          await serialize(id, async () => {
            await remove(id)
            deleted.push(id)
          })
        }
      } finally {
        if (deleted.length) emit({ reason: 'delete', ids: deleted })
      }
      return [...favorites]
    },
  }
}

type StorageScope = 'device' | 'guest' | 'tab'
const stores = new Map<StorageScope, LocalThreadStore>()

// Guest history uses a separate database. In the tab-only fallback:
// Signed-in chats live in the device's IndexedDB; a signed-out visitor's live
// in session storage and never touch IndexedDB.
// The tab scope is the fallback for visitors without access to IndexedDB.
export function localThreadStore(scope: StorageScope): LocalThreadStore {
  let store = stores.get(scope)
  if (!store) {
    store = createStore(
      scope === 'guest'
        ? guestBackend()
        : scope === 'device'
          ? indexedDBBackend(indexedDBStorage)
          : sessionBackend(),
      { durable: true, guest: scope === 'guest' },
    )
    stores.set(scope, store)
  }
  return store
}

// A temporary chat that runs as a local thread keeps its transcript in memory
// only, for as long as it stays open.
export function memoryThreadStore(): LocalThreadStore {
  const threads = new Map<string, ThreadRow>()
  const originals = pageOriginals()
  return createStore(
    {
      async summaries() {
        return []
      },
      async read(id) {
        const row = threads.get(id)
        return row ? obj(structuredClone(row)) : null
      },
      async write(thread, picked) {
        threads.set(thread.id, structuredClone(rowOf(thread)))
        originals.write(thread, picked)
        return true
      },
      originals: originals.get,
      originalIds: originals.ids,
      async remove(id) {
        threads.delete(id)
        originals.remove(id)
      },
      async ids() {
        return [...threads.keys()]
      },
      async removeAll() {
        threads.clear()
        originals.clear()
      },
    },
    { durable: false },
  )
}
