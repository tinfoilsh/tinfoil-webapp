import { holdImages, type ImagesById } from '@tinfoil/chat-client/held-images'
import type { ChatState } from '@tinfoil/chat-client/reducer'
import type { ScheduledTimer } from '@tinfoil/chat-client/timers'
import type {
  AttachmentDescriptor,
  BrowserAccess,
  BrowserResult,
  StoredThread,
} from '@tinfoil/chat-client/types'
import { openDB, unwrap, type DBSchema, type IDBPDatabase } from 'idb'
import { outcomeUnknown } from './browser/errors'
import type { SearchEngine } from './browser/search'
import type { SelectedTab, StartTab } from './browser/selected-tab'
import type { NamedPrompt } from './settings'

const DATABASE_NAME = 'tinfoil-browser'
const DATABASE_VERSION = 5

export type TaskPhase =
  'idle' | 'running' | 'review' | 'interrupted' | 'completed'
// A message sent while its chat's reply runs, which waits for the reply to
// complete, with the model it was sent to. Its images' bytes are kept with
// the chat's other images.
export interface QueuedMessage {
  id: string
  content: string
  promptId?: string | null
  tab?: SelectedTab
  attachments?: AttachmentDescriptor[]
  model: string
  effort: 'low' | 'medium' | 'high'
  autoIntelligence?: string
}
export interface Task {
  id: string
  owner: string
  title: string
  updatedAt: number
  thread?: StoredThread
  state: ChatState
  phase: TaskPhase
  lastPrompt: string
  searchEngine?: SearchEngine
  prompt?: NamedPrompt
  model: string
  effort: 'low' | 'medium' | 'high'
  // How hard the router's choice of model works, when the model is Auto.
  autoIntelligence?: string
  error?: string
  // The quota whose end stopped the task's run, or the free plan limit that
  // did, as the chat service named it, with the error it left and that
  // error's code: the task names the quota for as long as it shows that
  // error.
  stoppedBy?: { error: string; kind: string; code?: string; resetsAt?: string }
  // The browser actions of the task whose picture of the page was kept, by
  // the id of the tool call each answered.
  captures?: string[]
  // The messages waiting for the reply, in the order they were sent.
  queue?: QueuedMessage[]
  // The messages that resumed the task, which tell the model how to go on
  // and which the chat does not show.
  resumes?: string[]
  // The tab the task last worked in, or starts in. It tells where the task
  // goes on once the worker it ran in has stopped, and nothing later: the
  // browser numbers its tabs anew each time it starts.
  tab?: StartTab
  timer?: ScheduledTimer
  receipt?: {
    runId: string
    instance: string
    cursor?: number
    browser?: BrowserAccess
  }
}

interface ActionRecord {
  owner: string
  taskId: string
  runId: string
  executionId: string
  status: 'started' | 'finished'
  result?: BrowserResult
}

// The page as a browser action of a task saw it, kept on this device for
// the user to look at.
interface CaptureRecord {
  owner: string
  taskId: string
  toolCallId: string
  // A JPEG, in base64.
  image: string
}

// The bytes of an image a chat sent or holds for a message waiting to be
// sent. The chat service leaves them out of the chat it returns, so the chat
// keeps them to send again with each turn.
interface ImageRecord {
  owner: string
  taskId: string
  attachmentId: string
  // In base64.
  image?: string
  pageImages?: string[]
}

export type TaskSummary = Pick<
  Task,
  'owner' | 'id' | 'title' | 'updatedAt' | 'phase'
>

interface BrowserDatabase extends DBSchema {
  tasks: {
    key: [string, string]
    value: Task
    indexes: {
      summary: [string, number, string, string, TaskPhase]
    }
  }
  actions: {
    key: [string, string, string]
    value: ActionRecord
    indexes: { task: [string, string] }
  }
  captures: {
    key: [string, string, string]
    value: CaptureRecord
    indexes: { task: [string, string] }
  }
  images: {
    key: [string, string, string]
    value: ImageRecord
    indexes: { task: [string, string] }
  }
}

export class TaskStore {
  private readonly database: Promise<IDBPDatabase<BrowserDatabase>>
  constructor(name = DATABASE_NAME) {
    this.database = openDB<BrowserDatabase>(name, DATABASE_VERSION, {
      blocking: () => {
        void this.database.then((database) => database.close())
      },
      upgrade(db, oldVersion, _newVersion, transaction) {
        if (oldVersion < 1) {
          db.createObjectStore('tasks', {
            keyPath: ['owner', 'id'],
          })
          db.createObjectStore('actions', {
            keyPath: ['owner', 'runId', 'executionId'],
          }).createIndex('task', ['owner', 'taskId'])
        }
        if (oldVersion < 2)
          transaction
            .objectStore('tasks')
            .createIndex('summary', [
              'owner',
              'updatedAt',
              'id',
              'title',
              'phase',
            ])
        const tasks = unwrap(transaction.objectStore('tasks'))
        if (oldVersion < 3 && tasks.indexNames.contains('owner'))
          tasks.deleteIndex('owner')
        if (oldVersion < 4)
          db.createObjectStore('captures', {
            keyPath: ['owner', 'taskId', 'toolCallId'],
          }).createIndex('task', ['owner', 'taskId'])
        if (oldVersion < 5)
          db.createObjectStore('images', {
            keyPath: ['owner', 'taskId', 'attachmentId'],
          }).createIndex('task', ['owner', 'taskId'])
      },
    })
  }
  async list(owner: string): Promise<TaskSummary[]> {
    const summaries: TaskSummary[] = []
    const index = (await this.database)
      .transaction('tasks')
      .store.index('summary')
    const range = IDBKeyRange.bound([owner], [owner, []])
    for (
      let cursor = await index.openKeyCursor(range, 'prev');
      cursor;
      cursor = await cursor.continue()
    ) {
      const [, updatedAt, id, title, phase] = cursor.key
      summaries.push({ owner, id, title, updatedAt, phase })
    }
    return summaries
  }
  async get(owner: string, id: string) {
    return (await this.database).get('tasks', [owner, id])
  }
  // Reads the named chats of an account in one transaction, projecting each
  // while its record is in hand so full transcripts do not accumulate.
  async readTasks<Result>(
    owner: string,
    ids: readonly string[],
    read: (task: Task) => Result,
  ): Promise<Map<string, Result>> {
    if (ids.length === 0) return new Map()
    const tx = (await this.database).transaction('tasks')
    const results = new Map<string, Result>()
    for (const id of ids) {
      const task = await tx.store.get([owner, id])
      if (task) results.set(id, read(task))
    }
    await tx.done
    return results
  }
  async put(task: Task) {
    await (await this.database).put('tasks', task)
  }
  async clearActions(owner: string, taskId: string) {
    const tx = (await this.database).transaction('actions', 'readwrite')
    const keys = await tx.store.index('task').getAllKeys([owner, taskId])
    await Promise.all(keys.map((key) => tx.store.delete(key)))
    await tx.done
  }
  async delete(owner: string, taskId: string) {
    const tx = (await this.database).transaction(
      ['tasks', 'actions', 'captures', 'images'],
      'readwrite',
    )
    for (const kept of ['actions', 'captures', 'images'] as const) {
      const store = tx.objectStore(kept)
      const keys = await store.index('task').getAllKeys([owner, taskId])
      await Promise.all(keys.map((key) => store.delete(key)))
    }
    await tx.objectStore('tasks').delete([owner, taskId])
    await tx.done
  }
  // Keeps the page as a browser action of a task saw it.
  async putCapture(
    owner: string,
    taskId: string,
    toolCallId: string,
    image: string,
  ) {
    await (
      await this.database
    ).put('captures', { owner, taskId, toolCallId, image })
  }
  // The picture kept of the page as a browser action of a task saw it, a
  // JPEG in base64.
  async capture(
    owner: string,
    taskId: string,
    toolCallId: string,
  ): Promise<string | undefined> {
    const kept = await (
      await this.database
    ).get('captures', [owner, taskId, toolCallId])
    return kept?.image
  }
  // Keeps the bytes of the images a chat sends.
  async putImages(
    owner: string,
    taskId: string,
    attachments: readonly Pick<
      AttachmentDescriptor,
      'id' | 'base64' | 'pages'
    >[],
  ) {
    const kept = holdImages(attachments)
    if (!kept.size) return
    const tx = (await this.database).transaction('images', 'readwrite')
    for (const [attachmentId, { base64, pageImages }] of kept) {
      await tx.store.put({
        owner,
        taskId,
        attachmentId,
        image: base64,
        pageImages,
      })
    }
    await tx.done
  }
  // The bytes of a chat's images, by attachment id.
  async images(owner: string, taskId: string): Promise<ImagesById> {
    const kept = await (
      await this.database
    ).getAllFromIndex('images', 'task', [owner, taskId])
    return new Map(
      kept.map(({ attachmentId, image, pageImages }) => [
        attachmentId,
        { base64: image, pageImages },
      ]),
    )
  }
  async deleteImages(
    owner: string,
    taskId: string,
    attachmentIds: readonly string[],
  ) {
    const tx = (await this.database).transaction('images', 'readwrite')
    for (const id of attachmentIds) await tx.store.delete([owner, taskId, id])
    await tx.done
  }
  async action(owner: string, runId: string, executionId: string) {
    return (await this.database).get('actions', [owner, runId, executionId])
  }
  async executeOnce(
    owner: string,
    taskId: string,
    runId: string,
    executionId: string,
    execute: () => Promise<BrowserResult>,
  ): Promise<BrowserResult> {
    const db = await this.database
    const tx = db.transaction('actions', 'readwrite')
    const key: [string, string, string] = [owner, runId, executionId]
    const previous = await tx.store.get(key)
    if (previous) {
      await tx.done
      if (previous.status === 'finished' && previous.result)
        return previous.result
      throw outcomeUnknown()
    }
    const record: ActionRecord = {
      owner,
      taskId,
      runId,
      executionId,
      status: 'started',
    }
    await tx.store.add(record)
    await tx.done
    const result = await execute()
    await db.put('actions', { ...record, status: 'finished', result })
    return result
  }
  async close() {
    ;(await this.database).close()
  }
}
