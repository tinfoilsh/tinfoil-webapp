import type { HarnessClient } from '@tinfoil/chat-client/client'
import type { HarnessRoute } from '@tinfoil/chat-client/protocol'
import { initialChat } from '@tinfoil/chat-client/reducer'
import { SYSTEM_RESPONSE_LANGUAGE } from '@tinfoil/chat-client/response-language'
import { HarnessError } from '@tinfoil/chat-client/sse'
import type {
  BrowserToolRequest,
  Frame,
  SavedAnswers,
  Session,
  StoredThread,
  ThreadMessage,
  Turn,
  WrittenAnswers,
} from '@tinfoil/chat-client/types'
import 'fake-indexeddb/auto'
import { AttestationError, VerificationError } from 'tinfoil'
import { afterEach, expect, test, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import {
  client,
  fakeReport,
  signIn,
  testSession,
  VERIFICATION,
} from '../../../tests/harness-fixture'
import { storedThread } from '../../../tests/services/harness/thread-fixture'
import { AccountChats } from '../src/account-chats'
import {
  BrowserError,
  browserFailure,
  outcomeUnknown,
} from '../src/browser/errors'
import { tabSession } from '../src/browser/selected-tab'
import { TaskController } from '../src/controller'
import { commandSchema, type View } from '../src/messages'
import type { PromptLibrary } from '../src/settings'
import { TaskStore, type Task } from '../src/storage'
import { withTabStorage } from './tab-fixture'

const MODEL = 'gpt-oss-120b'
const session: Session = {
  ...testSession,
  user: { id: 'alice', anonymous: false },
  features: { ...testSession.features, browserTools: true },
  models: [{ ...testSession.models[1], id: MODEL }],
}
// The secret the account keeps for its prompt cache.
const CACHE_SECRET = 'c'.repeat(64)
const close: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const finish of close.splice(0)) await finish()
})

function setup(offered: Session = session) {
  signIn({ userId: 'alice', session: offered })
  const store = new TaskStore(crypto.randomUUID())
  const views: View[] = []
  const observers = new Set<(view: View) => void>()
  let actions = 0
  let browserAllowed = true
  let allowBrowser = async () => {
    browserAllowed = true
  }
  let reviewActions: boolean | Error = false
  let replyLanguage = SYSTEM_RESPONSE_LANGUAGE
  let creditsAllowed = false
  let cacheSecret = async () => CACHE_SECRET
  const library: PromptLibrary = { prompts: [], defaultId: null }
  // What the controller last gave a browser it took: what stops its work,
  // and where it says what interrupted it.
  let taken:
    | { signal: AbortSignal; interrupted: (cause: BrowserError) => void }
    | undefined
  // The tab the user is looking at, the tab each browser the controller
  // took was given to start in, and the tab the browsers say the task last
  // worked in.
  let lookedAt: number | undefined = 1
  const startedIn: Task['tab'][] = []
  let worked: number | undefined
  const browser = {
    execute: async () => ({ text: `Saved ${++actions}` }),
    describe: async () => 'Click Save on the selected tab',
    dispose: async () => {},
    get tab() {
      return worked
    },
  }
  const fake = Object.assign(client, { dispose: vi.fn() })
  const chats = new AccountChats(store, 'alice')
  const controller = new TaskController(
    fake as unknown as HarnessClient,
    'alice',
    store,
    chats,
    (view) => {
      views.push(structuredClone(view))
      for (const observe of observers) observe(view)
    },
    {
      browserAllowed: async () => browserAllowed,
      allowBrowser: () => allowBrowser(),
      reviewActions: async () => {
        if (reviewActions instanceof Error) throw reviewActions
        return reviewActions
      },
      replyLanguage: async () => replyLanguage,
      searchEngine: async () => 'Brave',
      promptLibrary: async () => library,
      creditsAllowed: async () => creditsAllowed,
      allowCredits: async () => {
        creditsAllowed = true
      },
      cacheSecret: () => cacheSecret(),
    },
    (signal, interrupted, _engine, _chat, tab) => {
      taken = { signal, interrupted }
      startedIn.push(tab)
      return browser
    },
    async () => lookedAt,
  )
  const until = (test: (view: View) => boolean) =>
    new Promise<View>((resolve) => {
      const current = views.at(-1)
      if (current && test(current)) {
        resolve(current)
        return
      }
      const observe = (view: View) => {
        if (test(view)) {
          observers.delete(observe)
          resolve(view)
        }
      }
      observers.add(observe)
    })
  close.push(async () => {
    await controller.dispose()
    await store.close()
  })
  return {
    library,
    store,
    chats,
    controller,
    views,
    until,
    browser,
    taken: () => taken!,
    startedIn,
    lookAt: (tab: number | undefined) => {
      lookedAt = tab
    },
    workIn: (tab: number) => {
      worked = tab
    },
    actions: () => actions,
    browserAllowed: () => browserAllowed,
    setBrowserAllowed: (value: boolean) => {
      browserAllowed = value
    },
    setAllowBrowser: (allow: () => Promise<void>) => {
      allowBrowser = allow
    },
    setReviewActions: (value: boolean | Error) => {
      reviewActions = value
    },
    setReplyLanguage: (value: string) => {
      replyLanguage = value
    },
    setCacheSecret: (read: () => Promise<string>) => {
      cacheSecret = read
    },
  }
}

function answerPosts(
  routes: Partial<Record<HarnessRoute, (input: unknown) => unknown>>,
) {
  const fallback = client.post.getMockImplementation()!
  client.post.mockImplementation(
    async (path: HarnessRoute, input: unknown, ...rest: unknown[]) => {
      const answer = routes[path]
      return answer ? answer(input) : fallback(path, input, ...rest)
    },
  )
}

function started(turn: Turn): Frame {
  return {
    id: 0,
    event: {
      type: 'RUN_STARTED',
      threadId: turn.threadId,
      runId: 'run',
      instance: 'instance',
    },
  }
}
function ended(turn: Turn, cancelled = false): Frame {
  const thread = storedThread(turn.threadId, {
    recordVersion: 2,
    title: 'Browser task',
    model: MODEL,
    messages: [
      {
        id: 'question',
        role: 'user',
        content: turn.content!,
        createdAt: '2026-11-12T00:00:00Z',
      },
    ],
  })
  return {
    id: 3,
    event: {
      type: 'RUN_FINISHED',
      threadId: turn.threadId,
      runId: 'run',
      metadata: { thread: { ...thread, recordVersion: 2 }, cancelled },
    },
  }
}
// Scripts runs that each ask for one browser action and are stopped by it:
// a run's stream fails if it is read past the request, and its cancellation
// is answered and followed to the run's end. Holds the turns the runs began
// with, and the last of them.
function stoppedByRequest(
  reason: string,
  prepare: (request: BrowserToolRequest) => void = () => {},
) {
  const run: { turn?: Turn; turns: Turn[] } = { turns: [] }
  client.events.mockImplementation(async function* (path: string, input: Turn) {
    if (path === '/v1/threads/follow') {
      yield ended(run.turn!, true)
      return
    }
    run.turn = input
    run.turns.push(input)
    yield started(input)
    const frame = browserRequest(input)
    prepare(frame.event as BrowserToolRequest)
    yield frame
    throw new Error(reason)
  })
  answerPosts({
    '/v1/threads/cancel': () => ({ cancelled: true }),
  })
  return run
}
function browserRequest(turn: Turn, executionId = 'execution'): Frame {
  const event: BrowserToolRequest = {
    type: 'BROWSER_TOOL_REQUEST',
    executorId: turn.browser!.executorId,
    executionId,
    toolCallId: 'click',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    operation: { action: 'click', tabId: 1, ref: 'ref' },
  }
  return { id: 1, event }
}
// A run the chat service failed.
function failed(
  turn: Turn,
  failure: {
    code: string
    action: string
    retryAfter?: number
    kind?: string
    resetsAt?: string
  },
): Frame {
  return {
    id: 2,
    event: {
      type: 'RUN_ERROR',
      threadId: turn.threadId,
      runId: 'run',
      message: `The chat service says ${failure.code}`,
      ...failure,
    } as Frame['event'],
  }
}
// Scripts a run the chat service fails for each of the failures given, each
// after asking the browser to act where its failure says so, and then one
// that completes. Holds the turns the runs began with.
function failingRuns(
  ...failures: {
    code: string
    action: string
    retryAfter?: number
    kind?: string
    resetsAt?: string
    acts?: boolean
  }[]
) {
  const turns: Turn[] = []
  client.events.mockImplementation(async function* (path: string, turn: Turn) {
    // A run that failed is gone: the task goes on in a turn of its own.
    if (path !== '/v1/threads/turn')
      throw new Error(`Unexpected events route: ${path}`)
    turns.push(turn)
    yield started(turn)
    const failure = failures[turns.length - 1]
    if (failure?.acts) yield browserRequest(turn, `execution-${turns.length}`)
    if (failure) {
      const { acts: _acts, ...sent } = failure
      yield failed(turn, sent)
    } else yield ended(turn)
  })
  answerPosts({
    '/v1/threads/browser/result': () => ({ accepted: true }),
  })
  return turns
}
const MODEL_UNAVAILABLE = { code: 'MODEL_UNAVAILABLE', action: 'retry' }
const BROWSER_TIMEOUT = { code: 'BROWSER_TIMEOUT', action: 'stop' }
const HOURLY_QUOTA = {
  code: 'QUOTA_EXHAUSTED',
  action: 'wait',
  kind: 'hourly',
  resetsAt: '2026-12-08T20:00:00Z',
}
// How long a task waits to take itself up again from a failure the chat
// service says may not happen again.
const RESUME_DELAY_MS = 2_000
// Holds the waits of a task until the test lets them pass. The store's own
// work is not held.
function holdWaits() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  close.push(async () => {
    vi.useRealTimers()
  })
}
const send = {
  kind: 'send' as const,
  content: 'Save the form',
  model: MODEL,
  effort: 'low' as const,
}
// An image as the chat service converts it for a message, with the copy
// models read.
const image = (id: string) => ({
  id,
  kind: 'image' as const,
  fileName: `${id}.png`,
  mimeType: 'image/png',
  thumbnail: `thumbnail of ${id}`,
  base64: `bytes of ${id}`,
})
const pdf = {
  id: 'scan',
  kind: 'document' as const,
  fileName: 'report.pdf',
  mimeType: 'application/pdf',
  pages: [
    { page: 1, text: 'Introduction', is_scanned: false, image: '' },
    { page: 2, text: '', is_scanned: true, image: 'bytes of page two' },
  ],
}
// A run that ends with the chat's earlier messages and the turn's message,
// as the chat service returns them: their images without their bytes.
function endedWithImages(turn: Turn, earlier: ThreadMessage[]): Frame {
  const messages: ThreadMessage[] = [
    ...earlier,
    {
      id: turn.clientRequestId,
      role: 'user',
      content: turn.content!,
      createdAt: '2026-11-12T00:00:00Z',
      ...(turn.attachments
        ? {
            attachments: turn.attachments.map((attachment) => ({
              ...attachment,
              kind: attachment.kind!,
              fileName: attachment.fileName!,
              mimeType: attachment.mimeType!,
            })),
          }
        : {}),
    },
  ]
  const thread = storedThread(turn.threadId, {
    recordVersion: 2,
    model: MODEL,
    messages: messages.map(({ attachments, ...message }) =>
      attachments
        ? {
            ...message,
            attachments: attachments.map(
              ({ base64: _base64, pages, ...attachment }) => ({
                ...attachment,
                ...(pages && {
                  pages: pages.map((page) => ({ ...page, image: '' })),
                }),
              }),
            ),
          }
        : message,
    ),
  })
  return {
    id: 3,
    event: {
      type: 'RUN_FINISHED',
      threadId: turn.threadId,
      runId: 'run',
      metadata: { thread: { ...thread, recordVersion: 2 } },
    },
  }
}
// Scripts runs that each hold their reply until the test finishes it, as a
// stream does until its run ends, or until the controller stops it. A stopped
// run is followed to its cancelled end.
function heldRuns() {
  const turns: Turn[] = []
  const finishes: (() => void)[] = []
  client.events.mockImplementation(async function* (
    path: string,
    input: Turn,
    signal: AbortSignal,
  ) {
    if (path === '/v1/threads/follow') {
      yield ended(turns.at(-1)!, true)
      return
    }
    turns.push(input)
    yield started(input)
    const finished = Promise.withResolvers<void>()
    finishes.push(finished.resolve)
    signal.throwIfAborted()
    signal.addEventListener('abort', () => finished.reject(signal.reason), {
      once: true,
    })
    await finished.promise
    yield ended(input)
  })
  answerPosts({
    '/v1/threads/cancel': () => ({}),
  })
  return {
    turns,
    finish: (index: number) => finishes[index](),
    cancels: () =>
      client.post.mock.calls.filter(([path]) => path === '/v1/threads/cancel'),
  }
}

test('local chats return the saved harness record intact on the next turn', async () => {
  const { controller, until, store } = setup()
  const sent: Turn[] = []
  client.events.mockImplementation(async function* (_path: string, turn: Turn) {
    sent.push(turn)
    yield started(turn)
    yield ended(turn)
  })
  await controller.initialize()
  await controller.command(send)
  const first = await until((view) => view.task?.phase === 'completed')
  const record = (await store.get('alice', first.task!.id))!.thread
  expect(record?.messages).toEqual([
    {
      id: 'question',
      role: 'user',
      content: 'Save the form',
      createdAt: '2026-11-12T00:00:00Z',
    },
  ])
  await controller.command({ ...send, content: 'Now explain it' })
  await until((view) => sent.length === 2 && view.task?.phase === 'completed')
  expect(sent[1]).toMatchObject({
    local: true,
    thread: record,
    content: 'Now explain it',
    options: { model: MODEL },
  })
  expect(client.post.mock.calls.map(([path]) => path)).toEqual(['/v1/session'])
})

test('a message shows in its chat as soon as it is sent, until the chat the service returns takes its place', async () => {
  const { controller, until } = setup()
  let answer!: () => void
  const answered = new Promise<void>((resolve) => {
    answer = resolve
  })
  let sent: Turn | undefined
  const stored = {
    id: 'question',
    role: 'user' as const,
    content: 'Save the form',
    createdAt: '2026-11-12T00:00:00Z',
  }
  client.events.mockImplementation(async function* (_path: string, turn: Turn) {
    sent = turn
    // The service has said nothing of the turn yet.
    await answered
    yield started(turn)
    yield {
      id: 1,
      event: { type: 'MESSAGES_SNAPSHOT', messages: [stored], hasOlder: false },
    } satisfies Frame
    yield ended(turn)
  })
  await controller.initialize()
  await controller.command(send)
  const waiting = await until((view) => view.task?.phase === 'running')
  await vi.waitFor(() => expect(sent).toBeDefined())
  expect(waiting.task?.state.messages).toEqual([
    {
      id: sent!.clientRequestId,
      role: 'user',
      content: 'Save the form',
      createdAt: expect.any(String),
    },
  ])

  answer()
  const done = await until((view) => view.task?.phase === 'completed')
  expect(done.task?.state.messages).toEqual([stored])
})

test.each(['stop', 'dispose'] as const)(
  '%s during the first save leaves the message visibly interrupted without sending it',
  async (action) => {
    const { controller, store } = setup()
    await controller.initialize()
    const saved = Promise.withResolvers<string>()
    const release = Promise.withResolvers<void>()
    const put = store.put.bind(store)
    vi.spyOn(store, 'put').mockImplementationOnce(async (task) => {
      await put(task)
      saved.resolve(task.id)
      await release.promise
    })
    client.events.mockImplementation(async function* (
      _path: string,
      turn: Turn,
    ) {
      yield started(turn)
      yield ended(turn)
    })
    const sending = controller.command(send).catch((cause) => cause)
    const id = await saved.promise
    const before = await store.get('alice', id)
    expect(before?.state.messages).toEqual([
      {
        id: expect.any(String),
        role: 'user',
        content: send.content,
        createdAt: expect.any(String),
      },
    ])

    const stopped = controller[action]()
    release.resolve()
    await Promise.all([sending, stopped])

    expect(client.events).not.toHaveBeenCalled()
    const after = await store.get('alice', id)
    expect(after?.state.messages).toEqual(before?.state.messages)
    expect(after?.phase).toBe('interrupted')
    expect(after?.error).toBe('Task stopped. Check the page before continuing.')
  },
)

test('a task stored in a phase it cannot rest in opens as interrupted', async () => {
  const { controller, until, store } = setup()
  const stored = {
    id: 'task',
    owner: 'alice',
    title: 'Left paused',
    updatedAt: 1,
    state: initialChat(),
    lastPrompt: 'Save the form',
    model: MODEL,
    effort: 'low' as const,
  }
  // A phase an earlier build stored, which this one no longer has.
  await store.put({ ...stored, phase: 'paused' as never })
  await controller.initialize()
  await controller.command({ kind: 'select', id: 'task' })
  const view = await until((view) => !!view.session && !!view.task)
  expect(view.task).toMatchObject({ id: 'task', phase: 'interrupted' })
  expect(view.task?.error).toContain('This task was interrupted')
  expect((await store.get('alice', 'task'))?.phase).toBe('interrupted')
})

test('a panel opens on a new chat, and one that lost its connection goes on in the chat it showed', async () => {
  const { controller, until, store } = setup()
  const stored = {
    owner: 'alice',
    state: initialChat(),
    phase: 'completed' as const,
    lastPrompt: 'Save the form',
    model: MODEL,
    effort: 'low' as const,
  }
  await store.put({ ...stored, id: 'older', title: 'Older', updatedAt: 1 })
  await store.put({ ...stored, id: 'latest', title: 'Latest', updatedAt: 2 })
  await controller.initialize()
  const opened = await until((view) => !!view.session)
  expect(opened.task).toBeUndefined()
  expect(opened.tasks.map((task) => task.id)).toEqual(['latest', 'older'])

  // The chat it was showing need not be the one last written to.
  const again = setup()
  await again.store.put({
    ...stored,
    id: 'older',
    title: 'Older',
    updatedAt: 1,
  })
  await again.store.put({
    ...stored,
    id: 'latest',
    title: 'Latest',
    updatedAt: 2,
  })
  await again.controller.initialize(undefined, 'older')
  const resumed = await again.until((view) => !!view.session)
  expect(resumed.task).toMatchObject({ id: 'older', title: 'Older' })
})

test('a chat closed before the chat it opens on has opened leaves that one for another to open', async () => {
  const { controller, store, chats } = setup()
  await store.put({
    id: 'task',
    owner: 'alice',
    title: 'Kept',
    updatedAt: 1,
    state: initialChat(),
    phase: 'completed',
    lastPrompt: 'Save the form',
    model: MODEL,
    effort: 'low',
  })
  // The chat waits for the chats closing before it, and is closed meanwhile.
  const closing = Promise.withResolvers<void>()
  const opening = controller.initialize(closing.promise, 'task')
  await controller.dispose()
  closing.resolve()
  await opening
  expect(chats.open('task', {})).toBe(true)
})

test('the view shows what verifying the chat service established, or where the verifier rejected it', async () => {
  const verified = setup()
  await verified.controller.initialize()
  const opened = await verified.until((view) => !!view.session)
  expect(opened.verified).toBe(true)
  expect(opened.verification).toMatchObject({
    enclaveHost: client.enclave,
    releaseDigest: VERIFICATION.toJSON().verified_facts!.code_digest,
    securityVerified: true,
  })

  const refused = setup()
  client.verify.mockRejectedValue(
    new AttestationError('launch mismatch', {
      cause: new VerificationError('launch mismatch', {
        layer: 'policy',
        report: fakeReport({
          schema_version: 1,
          steps: [
            { layer: 'envelope', status: 'passed' },
            { layer: 'provenance', status: 'passed' },
            { layer: 'quote', status: 'passed' },
            { layer: 'policy', status: 'failed', message: 'launch mismatch' },
          ],
          metadata: {
            verified_at: '2026-04-01T09:00:00Z',
            host: 'harness.example',
          },
        }),
      }),
    }),
  )
  await refused.controller.initialize()
  const failed = await refused.until((view) => !!view.error)
  expect(failed.verified).toBe(false)
  expect(failed.verification).toMatchObject({
    securityVerified: false,
    steps: {
      verifyEnclave: { status: 'success' },
      compareMeasurements: { status: 'failed', error: 'launch mismatch' },
    },
  })
})

test('every turn offers the browser to the model and answers what it asks of it', async () => {
  const { controller, until, browser } = setup()
  browser.execute = async () => ({ text: 'Article read' })
  let sent!: Turn
  client.events.mockImplementation(async function* (_path: string, turn: Turn) {
    sent = turn
    yield started(turn)
    yield browserRequest(turn)
    yield ended(turn)
  })
  answerPosts({
    '/v1/threads/browser/result': () => ({ accepted: true }),
  })
  await controller.initialize()
  await controller.command(send)
  await until((view) => view.task?.phase === 'completed')
  expect(sent.browser?.executorId).toMatch(/^[0-9a-f-]{36}$/)
  expect(sent.browser?.token).toMatch(/^[0-9a-f]{64}$/)
  expect(
    client.post.mock.calls
      .filter(([path]) => path === '/v1/threads/browser/result')
      .map(([, input]) => input),
  ).toEqual([
    {
      threadId: sent.threadId,
      runId: 'run',
      ...sent.browser,
      executionId: 'execution',
      result: { text: 'Article read' },
    },
  ])
})

test('the picture an action takes of the page is kept with its chat, under the call it answered', async () => {
  const { controller, until, browser, store } = setup()
  const picture = btoa('the page as the task saw it')
  const answers: { text: string; image?: string }[] = [
    { text: 'Viewport', image: picture },
    { text: 'Saved' },
  ]
  browser.execute = async () => answers.shift()!
  client.events.mockImplementation(async function* (_path: string, turn: Turn) {
    yield started(turn)
    const look = browserRequest(turn, 'look')
    yield { ...look, event: { ...look.event, toolCallId: 'look' } }
    yield browserRequest(turn, 'save')
    yield ended(turn)
  })
  // What this device had kept of the chat when each result reached the
  // service.
  const keptAtResult: (string | undefined)[] = []
  answerPosts({
    '/v1/threads/browser/result': async (input) => {
      const { threadId } = input as { threadId: string }
      keptAtResult.push(await store.capture('alice', threadId, 'look'))
      return { accepted: true }
    },
  })
  await controller.initialize()
  await controller.command(send)
  const done = await until((view) => view.task?.phase === 'completed')
  const id = done.task!.id
  expect(done.task?.captures).toEqual(['look'])
  expect(keptAtResult).toEqual([picture, picture])
  expect(await store.capture('alice', id, 'look')).toBe(picture)
  expect(await store.capture('alice', id, 'click')).toBeUndefined()
  expect((await store.get('alice', id))?.captures).toEqual(['look'])
  // The service is still answered with the picture.
  expect(
    client.post.mock.calls
      .filter(([path]) => path === '/v1/threads/browser/result')
      .map(([, input]) => (input as { result: unknown }).result),
  ).toEqual([{ text: 'Viewport', image: picture }, { text: 'Saved' }])

  await controller.command({ kind: 'delete', id })
  expect(await store.capture('alice', id, 'look')).toBeUndefined()
})

test('a picture that cannot be kept does not stop the task that took it', async () => {
  const { controller, until, browser, store } = setup()
  const picture = btoa('the page as the task saw it')
  browser.execute = async () => ({ text: 'Viewport', image: picture })
  const keep = vi
    .spyOn(store, 'putCapture')
    .mockRejectedValue(new DOMException('No room', 'QuotaExceededError'))
  client.events.mockImplementation(async function* (_path: string, turn: Turn) {
    yield started(turn)
    yield browserRequest(turn)
    yield ended(turn)
  })
  answerPosts({
    '/v1/threads/browser/result': () => ({ accepted: true }),
  })
  await controller.initialize()
  await controller.command(send)
  const done = await until((view) => view.task?.phase === 'completed')
  expect(keep).toHaveBeenCalledTimes(1)
  expect(done.task?.error).toBeUndefined()
  expect(done.task?.captures).toEqual([])
  expect(
    client.post.mock.calls
      .filter(([path]) => path === '/v1/threads/browser/result')
      .map(([, input]) => (input as { result: unknown }).result),
  ).toEqual([{ text: 'Viewport', image: picture }])
})

test('reconnecting after a lost browser-result acknowledgment does not click twice', async () => {
  const { controller, until, actions, store, views } = setup()
  let turn!: Turn
  client.events.mockImplementation(async function* (path: string, input: Turn) {
    if (path === '/v1/threads/turn') {
      turn = input
      yield started(turn)
    }
    yield browserRequest(turn)
    yield ended(turn)
  })
  let replies = 0
  answerPosts({
    '/v1/threads/browser/result': () => {
      if (++replies === 1) throw new TypeError('Lost response')
      return { accepted: true }
    },
  })
  await controller.initialize()
  await controller.command(send)
  const final = await until((view) => view.task?.phase === 'completed')
  expect(actions()).toBe(1)
  // The lost connection shows as something the task is getting over.
  expect(
    views.some(
      (view) =>
        view.task?.phase === 'running' &&
        !!view.task.notice &&
        !view.task.error,
    ),
  ).toBe(true)
  const results = client.post.mock.calls
    .filter(([path]) => path === '/v1/threads/browser/result')
    .map(([, body]) => body)
  expect(results).toHaveLength(2)
  expect(results[0]).toEqual(results[1])
  expect(results[0]).toMatchObject({
    executionId: 'execution',
    result: { text: 'Saved 1' },
  })
  expect(final.task?.error).toBeUndefined()
  expect((await store.get('alice', final.task!.id))?.thread?.title).toBe(
    'Browser task',
  )
})

test('actions run unreviewed until review is turned on, and a waiting action stays until it is decided', async () => {
  const { controller, until, actions, setReviewActions } = setup()
  let reachSecond!: () => void
  const beforeSecond = new Promise<void>((resolve) => {
    reachSecond = resolve
  })
  let turnOn!: () => void
  const reviewOn = new Promise<void>((resolve) => {
    turnOn = resolve
  })
  client.events.mockImplementation(async function* (_path: string, turn: Turn) {
    yield started(turn)
    yield browserRequest(turn, 'first')
    reachSecond()
    await reviewOn
    yield browserRequest(turn, 'second')
    yield browserRequest(turn, 'third')
    yield ended(turn)
  })
  answerPosts({
    '/v1/threads/browser/result': () => ({ accepted: true }),
  })
  await controller.initialize()
  await controller.command(send)
  await beforeSecond
  expect(actions()).toBe(1)

  setReviewActions(true)
  turnOn()
  const review = await until((view) => !!view.pending)
  expect(review.pending?.executionId).toBe('second')
  expect(review.task?.phase).toBe('review')
  expect(actions()).toBe(1)

  setReviewActions(false)
  expect(actions()).toBe(1)
  await controller.command({
    kind: 'review',
    executionId: 'second',
    allow: true,
  })
  const done = await until((view) => view.task?.phase === 'completed')
  expect(done.pending).toBeUndefined()
  expect(actions()).toBe(3)
  expect(
    client.post.mock.calls
      .filter(([path]) => path === '/v1/threads/browser/result')
      .map(([, input]) => (input as { executionId: string }).executionId),
  ).toEqual(['first', 'second', 'third'])
})

test('the browser is used once the user allows it, and from then on without asking', async () => {
  const {
    controller,
    views,
    until,
    actions,
    browserAllowed,
    setBrowserAllowed,
  } = setup()
  setBrowserAllowed(false)
  client.events.mockImplementation(async function* (_path: string, turn: Turn) {
    yield started(turn)
    yield browserRequest(turn)
    yield ended(turn)
  })
  answerPosts({
    '/v1/threads/browser/result': () => ({ accepted: true }),
  })
  await controller.initialize()
  await controller.command(send)
  const asking = await until((view) => !!view.askingConsent)
  expect(asking.task?.phase).toBe('review')
  expect(actions()).toBe(0)

  await controller.command({ kind: 'consent', allow: true })
  const done = await until((view) => view.task?.phase === 'completed')
  expect(done.askingConsent).toBe(false)
  expect(browserAllowed()).toBe(true)
  expect(actions()).toBe(1)

  const seen = views.length
  await controller.command(send)
  await until((view) => actions() === 2 && view.task?.phase === 'completed')
  expect(views.slice(seen).some((view) => view.askingConsent)).toBe(false)
})

test('the first answer to the browser question is the one kept, though a later one arrives while it is saved', async () => {
  const {
    controller,
    until,
    actions,
    browserAllowed,
    setBrowserAllowed,
    setAllowBrowser,
  } = setup()
  setBrowserAllowed(false)
  const saving = Promise.withResolvers<void>()
  setAllowBrowser(async () => {
    await saving.promise
    setBrowserAllowed(true)
  })
  client.events.mockImplementation(async function* (_path: string, turn: Turn) {
    yield started(turn)
    yield browserRequest(turn)
    yield ended(turn)
  })
  answerPosts({
    '/v1/threads/browser/result': () => ({ accepted: true }),
  })
  await controller.initialize()
  await controller.command(send)
  await until((view) => !!view.askingConsent)
  const allowing = controller.command({ kind: 'consent', allow: true })
  await controller.command({ kind: 'consent', allow: false })
  saving.resolve()
  await allowing
  await until((view) => view.task?.phase === 'completed')
  expect(browserAllowed()).toBe(true)
  expect(actions()).toBe(1)
})

test('a run the user refuses the browser to tells the model, acts nowhere, and does not ask again', async () => {
  const {
    controller,
    views,
    until,
    actions,
    browserAllowed,
    setBrowserAllowed,
  } = setup()
  setBrowserAllowed(false)
  client.events.mockImplementation(async function* (_path: string, turn: Turn) {
    yield started(turn)
    yield browserRequest(turn, 'first')
    yield browserRequest(turn, 'second')
    yield ended(turn)
  })
  answerPosts({
    '/v1/threads/browser/result': () => ({ accepted: true }),
  })
  await controller.initialize()
  await controller.command(send)
  await until((view) => !!view.askingConsent)
  await controller.command({ kind: 'consent', allow: false })
  await until((view) => view.task?.phase === 'completed')
  expect(actions()).toBe(0)
  expect(browserAllowed()).toBe(false)
  const answers = client.post.mock.calls
    .filter(([path]) => path === '/v1/threads/browser/result')
    .map(([, input]) => {
      const { executionId, result } = input as {
        executionId: string
        result: { text: string }
      }
      return { executionId, answer: JSON.parse(result.text) }
    })
  expect(answers).toEqual([
    {
      executionId: 'first',
      answer: expect.objectContaining({ error: 'BROWSER_NOT_ALLOWED' }),
    },
    {
      executionId: 'second',
      answer: expect.objectContaining({ error: 'BROWSER_NOT_ALLOWED' }),
    },
  ])
  const asks = views.filter(
    (view, index) => view.askingConsent && !views[index - 1]?.askingConsent,
  )
  expect(asks).toHaveLength(1)
})

test('a review setting that cannot be read stops the task before it acts', async () => {
  const { controller, until, actions, setReviewActions } = setup()
  setReviewActions(new Error('Storage unavailable'))
  const run = stoppedByRequest('An unreadable setting must end the stream')
  await controller.initialize()
  await controller.command(send)
  const final = await until((view) => view.task?.phase === 'interrupted')
  expect(final.task?.error).toContain('review setting could not be read')
  expect(final.pending).toBeUndefined()
  expect(actions()).toBe(0)
  expect(
    client.post.mock.calls.filter(
      ([path]) => path === '/v1/threads/browser/result',
    ),
  ).toEqual([])
})

test('a turn on Auto works at a level the session offers, its default when none is chosen', async () => {
  const { controller, until } = setup({
    ...session,
    models: [testSession.models[0], ...session.models],
  })
  const sent: Turn[] = []
  client.events.mockImplementation(async function* (_path: string, turn: Turn) {
    sent.push(turn)
    yield started(turn)
    yield ended(turn)
  })
  const settled = (count: number) =>
    until((view) => sent.length === count && view.task?.phase === 'completed')
  await controller.initialize()
  await expect(
    controller.command({ ...send, model: 'auto', autoIntelligence: 'turbo' }),
  ).rejects.toThrow('Select an available intelligence level.')
  expect(sent).toEqual([])

  await controller.command({ ...send, model: 'auto' })
  await settled(1)
  expect(sent[0].options).toMatchObject({
    model: 'auto',
    autoIntelligence: testSession.auto.default,
  })
  await controller.command({ ...send, model: 'auto', autoIntelligence: 'low' })
  await settled(2)
  expect(sent[1].options?.autoIntelligence).toBe('low')
  // A model chosen by name works at no level of Auto's.
  await controller.command({ ...send, autoIntelligence: 'low' })
  await settled(3)
  expect(sent[2].options).not.toHaveProperty('autoIntelligence')
})

test('new chats use the default, a selected prompt, or none; reopening a chat keeps its original instructions', async () => {
  const { controller, until, library } = setup()
  const research = {
    id: crypto.randomUUID(),
    name: 'Research',
    instructions: 'Cite the primary sources.',
  }
  const forms = {
    id: crypto.randomUUID(),
    name: 'Forms',
    instructions: 'Summarize the fields before filling them.',
  }
  library.prompts = [research, forms]
  library.defaultId = research.id
  const turns = failingRuns()
  async function message(promptId?: string | null) {
    const count = turns.length + 1
    await controller.command({ ...send, promptId })
    await until(
      (view) => turns.length === count && view.task?.phase === 'completed',
    )
    return turns[count - 1]
  }
  await controller.initialize()
  const first = await message()
  expect(first.profile?.additionalContext).toContain(research.instructions)
  expect(first.profile?.additionalContext).not.toContain(forms.instructions)
  await controller.command({ kind: 'new' })
  const overridden = await message(forms.id)
  expect(overridden.profile?.additionalContext).toContain(forms.instructions)
  expect(overridden.profile?.additionalContext).not.toContain(
    research.instructions,
  )
  await controller.command({ kind: 'new' })
  const plain = await message(null)
  expect(plain.profile?.additionalContext).not.toContain(research.instructions)
  library.prompts = [research]
  await controller.command({ kind: 'select', id: overridden.threadId })
  const reopened = await message()
  expect(reopened.threadId).toBe(overridden.threadId)
  expect(reopened.profile?.additionalContext).toContain(forms.instructions)
  expect(reopened.content).toBe(send.content)
})

test('a reply can switch to a gallery prompt, keep it, or clear it', async () => {
  const preset = {
    id: 'builtin:tutor',
    name: 'Tutor',
    systemPrompt: 'Explain the steps.',
    description: '',
    icon: 'student',
    builtIn: true,
  }
  const { controller, until, library } = setup({
    ...session,
    presets: [preset],
  })
  const saved = {
    id: crypto.randomUUID(),
    name: 'Summarize',
    instructions: 'Give a one-sentence summary.',
  }
  library.prompts = [saved]
  const turns = failingRuns()
  await controller.initialize()
  for (const promptId of [saved.id, preset.id, undefined, null]) {
    const count = turns.length + 1
    await controller.command(commandSchema.parse({ ...send, promptId }))
    await until(
      (view) => turns.length === count && view.task?.phase === 'completed',
    )
  }
  const contexts = turns.map((turn) => turn.profile?.additionalContext)
  expect(contexts[0]).toContain(saved.instructions)
  expect(contexts[1]).toContain(preset.systemPrompt)
  expect(contexts[1]).not.toContain(saved.instructions)
  expect(contexts[2]).toBe(contexts[1])
  expect(contexts[3]).not.toContain(preset.systemPrompt)
  expect(contexts[3]).not.toContain(saved.instructions)
})

test('each turn asks for replies in the language chosen when it is sent', async () => {
  const { controller, until, setReplyLanguage } = setup()
  const sent: Turn[] = []
  client.events.mockImplementation(async function* (_path: string, turn: Turn) {
    sent.push(turn)
    yield started(turn)
    yield ended(turn)
  })
  const settled = (count: number) =>
    until((view) => sent.length === count && view.task?.phase === 'completed')
  await controller.initialize()
  await controller.command(send)
  await settled(1)
  setReplyLanguage('French')
  await controller.command(send)
  await settled(2)
  expect(sent.map(({ profile }) => profile?.language)).toEqual([
    SYSTEM_RESPONSE_LANGUAGE,
    'French',
  ])
})

test('every turn sends the prompt cache secret the account keeps, and is sent without one that cannot be read', async () => {
  const { controller, until, setCacheSecret } = setup()
  const sent: Turn[] = []
  client.events.mockImplementation(async function* (_path: string, turn: Turn) {
    sent.push(turn)
    yield started(turn)
    yield ended(turn)
  })
  const settled = (count: number) =>
    until((view) => sent.length === count && view.task?.phase === 'completed')
  await controller.initialize()
  await controller.command(send)
  await settled(1)
  await controller.command(send)
  await settled(2)
  // Another chat of the account's reads from the same cache.
  await controller.command({ kind: 'new' })
  await controller.command(send)
  await settled(3)
  expect(sent[2].threadId).not.toBe(sent[0].threadId)
  expect(sent.map(({ options }) => options?.cacheSecret)).toEqual([
    CACHE_SECRET,
    CACHE_SECRET,
    CACHE_SECRET,
  ])

  setCacheSecret(async () => {
    throw new Error('Storage is unavailable')
  })
  await controller.command(send)
  await settled(4)
  expect(sent[3].options).not.toHaveProperty('cacheSecret')
})

test('stopping during review prevents execution and collects the canceled thread', async () => {
  const { controller, until, actions, store, setReviewActions } = setup()
  setReviewActions(true)
  const run = stoppedByRequest('Review should have stopped this stream')
  await controller.initialize()
  await controller.command(send)
  const review = await until((view) => !!view.pending)
  expect(review.pending?.preview).toBe('Click Save on the selected tab')
  await controller.command({ kind: 'stop' })
  expect(actions()).toBe(0)
  const summary = (await store.list('alice'))[0]
  const saved = (await store.get('alice', summary.id))!
  expect(saved.phase).toBe('interrupted')
  expect(saved.receipt).toBeUndefined()
  expect(saved.thread?.messages[0].content).toBe('Save the form')
})

test('a task whose actions expire before they are dispatched takes itself up again twice, then waits for the user', async () => {
  const { controller, until, actions } = setup()
  const run = stoppedByRequest(
    'An expired operation must end the stream',
    (request) => {
      request.expiresAt = '2020-01-01T00:00:00Z'
    },
  )
  await controller.initialize()
  await controller.command(send)
  const final = await until(
    (view) => view.task?.phase === 'interrupted' && !view.pending,
  )
  expect(actions()).toBe(0)
  expect(final.task?.error).toContain('expired')
  // Each go is canceled before the next begins.
  expect(run.turns).toHaveLength(3)
  expect(
    client.post.mock.calls
      .filter(([path]) => path === '/v1/threads/cancel')
      .map(([, input]) => input),
  ).toEqual(run.turns.map(({ threadId }) => ({ threadId, runId: 'run' })))
  expect(
    client.post.mock.calls.some(
      ([path]) => path === '/v1/threads/browser/result',
    ),
  ).toBe(false)
  // The task is taken up again as the user would resume it, by messages the
  // chat does not show.
  expect(run.turns[1].content).toContain('Original request: Save the form')
  expect(run.turns[2].content).toBe(run.turns[1].content)
  expect(final.task?.resumes).toEqual(
    run.turns.slice(1).map((turn) => turn.clientRequestId),
  )
})

test('resuming repeatedly preserves the original task instead of nesting instructions', async () => {
  const { controller, until, store } = setup()
  const sent: Turn[] = []
  client.events.mockImplementation(async function* (_path: string, turn: Turn) {
    sent.push(turn)
    yield started(turn)
    yield ended(turn, true)
  })
  await controller.initialize()
  await controller.command(send)
  await until((view) => sent.length === 1 && view.task?.phase === 'interrupted')
  for (const count of [2, 3]) {
    await controller.command({ kind: 'resume' })
    await until(
      (view) => sent.length === count && view.task?.phase === 'interrupted',
    )
  }
  expect(sent[1].content).toBe(sent[2].content)
  const [summary] = await store.list('alice')
  expect((await store.get('alice', summary.id))?.lastPrompt).toBe(
    'Save the form',
  )
})

test('the message that resumes a task is sent but kept from the chat', async () => {
  const { controller, until, views, store } = setup()
  const sent: Turn[] = []
  client.events.mockImplementation(async function* (_path: string, turn: Turn) {
    sent.push(turn)
    yield started(turn)
    yield ended(turn, true)
  })
  await controller.initialize()
  await controller.command(send)
  await until((view) => sent.length === 1 && view.task?.phase === 'interrupted')
  await controller.command({ kind: 'resume' })
  await until((view) => sent.length === 2 && view.task?.phase === 'interrupted')
  const resume = sent[1]
  expect(resume.content).toContain('Original request: Save the form')
  // The message is kept from the chat from the moment it shows in it.
  const resuming = views.find((view) =>
    view.task?.state.messages.some(({ id }) => id === resume.clientRequestId),
  )
  expect(resuming?.task?.resumes).toEqual([resume.clientRequestId])
  const [summary] = await store.list('alice')
  expect((await store.get('alice', summary.id))?.resumes).toEqual([
    resume.clientRequestId,
  ])
  // A message the user sends after it shows.
  await controller.command(send)
  const after = await until(
    (view) => sent.length === 3 && view.task?.phase === 'interrupted',
  )
  expect(after.task?.resumes).toEqual([resume.clientRequestId])
})

test('stop cancels a send queued behind initialization', async () => {
  const { controller } = setup()
  let ready!: () => void
  const prior = new Promise<void>((resolve) => {
    ready = resolve
  })
  const initialize = controller.initialize(prior)
  const sendResult = controller.command(send).catch((error: unknown) => error)
  await controller.stop()
  ready()
  await initialize
  expect(await sendResult).toMatchObject({ name: 'AbortError' })
  expect(client.events).not.toHaveBeenCalled()
})

test('a failure before an action is delivered is answered to the model, and the run goes on', async () => {
  const { controller, until, browser } = setup()
  let attempts = 0
  browser.execute = async () => {
    if (++attempts === 1)
      throw new BrowserError('PAGE_CHANGED', 'The page navigated. Read it.')
    return { text: 'Saved on the second try' }
  }
  client.events.mockImplementation(async function* (_path: string, turn: Turn) {
    yield started(turn)
    yield browserRequest(turn, 'first')
    yield browserRequest(turn, 'second')
    yield ended(turn)
  })
  answerPosts({
    '/v1/threads/browser/result': () => ({ accepted: true }),
  })
  await controller.initialize()
  await controller.command(send)
  const final = await until((view) => view.task?.phase === 'completed')
  expect(final.task?.error).toBeUndefined()
  expect(
    client.post.mock.calls
      .filter(([path]) => path === '/v1/threads/browser/result')
      .map(([, input]) => (input as { result: { text: string } }).result),
  ).toEqual([
    {
      text: JSON.stringify({
        error: 'PAGE_CHANGED',
        message: 'The page navigated. Read it.',
      }),
    },
    { text: 'Saved on the second try' },
  ])
})

test('an action that may have reached the page before it failed is not tried again, and the model is told', async () => {
  const { controller, until, browser, actions } = setup()
  const execute = browser.execute
  let attempts = 0
  browser.execute = async () => {
    const result = await execute()
    if (++attempts === 1) throw new Error('Connection lost after click')
    return result
  }
  client.events.mockImplementation(async function* (_path: string, turn: Turn) {
    yield started(turn)
    yield browserRequest(turn, 'first')
    yield browserRequest(turn, 'second')
    yield ended(turn)
  })
  answerPosts({
    '/v1/threads/browser/result': () => ({ accepted: true }),
  })
  await controller.initialize()
  await controller.command(send)
  const final = await until((view) => view.task?.phase === 'completed')
  expect(final.task?.error).toBeUndefined()
  // The click the model asked for first ran once, and the one after it once.
  expect(actions()).toBe(2)
  expect(
    client.post.mock.calls
      .filter(([path]) => path === '/v1/threads/browser/result')
      .map(([, input]) => (input as { result: { text: string } }).result),
  ).toEqual([
    { text: JSON.stringify(browserFailure(outcomeUnknown())) },
    { text: 'Saved 2' },
  ])
})

test('an action that cannot be shown for review does not run, and the model is told why', async () => {
  const { controller, until, browser, actions, views, setReviewActions } =
    setup()
  setReviewActions(true)
  const gone = new BrowserError(
    'TAB_UNAVAILABLE',
    'This tab is no longer available. List the tabs again.',
  )
  browser.describe = async () => {
    throw gone
  }
  client.events.mockImplementation(async function* (_path: string, turn: Turn) {
    yield started(turn)
    yield browserRequest(turn)
    yield ended(turn)
  })
  answerPosts({
    '/v1/threads/browser/result': () => ({ accepted: true }),
  })
  await controller.initialize()
  await controller.command(send)
  const final = await until((view) => view.task?.phase === 'completed')
  expect(final.task?.error).toBeUndefined()
  expect(actions()).toBe(0)
  expect(views.filter((view) => view.pending)).toEqual([])
  expect(
    client.post.mock.calls
      .filter(([path]) => path === '/v1/threads/browser/result')
      .map(([, input]) => (input as { result: { text: string } }).result),
  ).toEqual([{ text: JSON.stringify(browserFailure(gone)) }])
})

test('a run the chat service fails takes itself up again after a pause, without showing the failure', async () => {
  holdWaits()
  const { controller, until, views } = setup()
  const turns = failingRuns(MODEL_UNAVAILABLE)
  await controller.initialize()
  await controller.command(send)
  const waiting = await until((view) => !!view.task?.notice)
  expect(waiting.task).toMatchObject({ phase: 'running', error: undefined })
  // The task is still waiting a moment before the pause is over.
  await vi.advanceTimersByTimeAsync(RESUME_DELAY_MS - 1)
  expect(vi.getTimerCount()).toBe(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(vi.getTimerCount()).toBe(0)
  const final = await until((view) => view.task?.phase === 'completed')
  expect(turns).toHaveLength(2)
  expect(turns[1].content).toContain('Original request: Save the form')
  expect(final.task).toMatchObject({
    error: undefined,
    notice: undefined,
    resumes: [turns[1].clientRequestId],
  })
  // The user is never shown a task to resume.
  expect(views.filter((view) => view.task?.phase === 'interrupted')).toEqual([])
})

test('a message starts its task in the tab the user was looking at as they sent it', async () => {
  const { controller, until, startedIn, lookAt } = setup()
  failingRuns()
  // The chat is still opening as the message is sent, and the user has
  // turned to another tab by the time its turn is made.
  const opened = Promise.withResolvers<void>()
  const opening = controller.initialize(opened.promise)
  lookAt(7)
  const sent = controller.command(send)
  lookAt(9)
  opened.resolve()
  await Promise.all([opening, sent])
  await until((view) => view.task?.phase === 'completed')
  expect(startedIn).toEqual([7])
})

test('a queued selection overrides the active tab and cannot target a reused tab number', async () => {
  fakeBrowser.reset()
  vi.stubGlobal('chrome', {
    storage: withTabStorage(),
    tabs: { get: async (id: number) => ({ id, url: 'https://example.org/' }) },
  })
  const { controller, startedIn, lookAt, until } = setup()
  const runs = heldRuns()
  const tab = { id: 33, session: await tabSession() }
  await controller.initialize()
  lookAt(4)
  await controller.command(send)
  await vi.waitFor(() => expect(runs.turns).toHaveLength(1))
  await controller.command({ ...send, content: 'Read the page', tab })
  lookAt(5)
  runs.finish(0)
  await vi.waitFor(() => expect(runs.turns).toHaveLength(2))
  expect(startedIn).toEqual([4, tab])
  expect(runs.turns[1].content).toBe('Read the page')
  expect(JSON.stringify(runs.turns[1])).not.toContain(tab.session)
  runs.finish(1)
  await until((view) => view.task?.phase === 'completed')
  await fakeBrowser.storage.session.clear()
  await expect(controller.command({ ...send, tab })).rejects.toThrow(
    'no longer available',
  )
  expect(startedIn).toEqual([4, tab])
})

test('a retry in the selected tab keeps its browser session after an action', async () => {
  fakeBrowser.reset()
  vi.stubGlobal('chrome', {
    storage: withTabStorage(),
    tabs: { get: async (id: number) => ({ id, url: 'https://example.org/' }) },
  })
  const { controller, until, startedIn, workIn } = setup()
  const tab = { id: 33, session: await tabSession() }
  failingRuns({ ...BROWSER_TIMEOUT, acts: true })
  await controller.initialize()
  workIn(tab.id)
  await controller.command({ ...send, tab })
  await until((view) => view.task?.phase === 'completed')
  expect(startedIn).toEqual([tab, tab])
})

test('a task that takes itself up again goes on in the tab it last worked in, which its chat keeps', async () => {
  holdWaits()
  const { controller, until, store, startedIn, lookAt, workIn } = setup()
  failingRuns({ ...MODEL_UNAVAILABLE, acts: true })
  await controller.initialize()
  lookAt(7)
  // The task moves on to another tab as it acts, and the user to a third.
  workIn(12)
  await controller.command(send)
  await until((view) => !!view.task?.notice)
  lookAt(9)
  await vi.advanceTimersByTimeAsync(RESUME_DELAY_MS)
  const final = await until((view) => view.task?.phase === 'completed')
  expect(startedIn).toEqual([7, 12])
  expect((await store.get('alice', final.task!.id))?.tab).toBe(12)
})

test('a chat opened in place of another starts its task where the user is looking, not in the tab of the other or in one it worked in before', async () => {
  const { controller, until, store, startedIn, lookAt } = setup()
  failingRuns()
  // The browser may have started again since the chat last worked in a tab.
  await store.put({
    id: 'other',
    owner: 'alice',
    title: 'Other',
    updatedAt: 1,
    state: initialChat(),
    phase: 'interrupted',
    lastPrompt: 'Save the form',
    model: MODEL,
    effort: 'low',
    tab: 3,
  })
  await controller.initialize()
  lookAt(7)
  await controller.command(send)
  await until((view) => view.task?.phase === 'completed')
  await controller.command({ kind: 'select', id: 'other' })
  lookAt(9)
  await controller.command({ kind: 'resume' })
  await until(
    (view) => view.task?.id === 'other' && view.task.phase === 'completed',
  )
  expect(startedIn).toEqual([7, 9])
})

test('a task waits as long as the chat service asks before it takes itself up again', async () => {
  holdWaits()
  const { controller, until } = setup()
  const asked = 30
  const turns = failingRuns({ ...MODEL_UNAVAILABLE, retryAfter: asked })
  await controller.initialize()
  await controller.command(send)
  await until((view) => !!view.task?.notice)
  await vi.advanceTimersByTimeAsync(asked * 1000 - 1)
  expect(vi.getTimerCount()).toBe(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(vi.getTimerCount()).toBe(0)
  await until((view) => view.task?.phase === 'completed')
  expect(turns).toHaveLength(2)
})

test.each([
  [
    'the chat service says not to try again',
    { code: 'CHAT_FLAGGED', action: 'stop' },
  ],
  [
    'the chat service asks for a long wait',
    { code: 'RATE_LIMITED', action: 'retry', retryAfter: 3600 },
  ],
])('a failed run is left to the user where %s', async (_reason, failure) => {
  holdWaits()
  const { controller, until } = setup()
  const turns = failingRuns(failure)
  await controller.initialize()
  await controller.command(send)
  const final = await until((view) => view.task?.phase === 'interrupted')
  expect(final.task).toMatchObject({
    error: `The chat service says ${failure.code}`,
    notice: undefined,
  })
  // Nothing waits to take the task up again.
  expect(vi.getTimerCount()).toBe(0)
  expect(turns).toHaveLength(1)
})

test('a task the hourly limit stops is offered API credits, and goes on once the user accepts them', async () => {
  const { controller, until } = setup()
  const resetsAt = Date.now() + 30 * 60_000
  const turns = failingRuns(HOURLY_QUOTA)
  await controller.initialize()
  await controller.command(send)
  await until((view) => view.task?.phase === 'interrupted')
  // The chat access minted once the run stopped comes with an offer.
  client.onCredits?.({ mode: 'offered', until: resetsAt })
  const offered = await until((view) => view.credits?.mode === 'offered')
  expect(offered.task).toMatchObject({
    phase: 'interrupted',
    error: 'The chat service says QUOTA_EXHAUSTED',
    quota: 'hourly',
    resetsAt: HOURLY_QUOTA.resetsAt,
  })

  client.acceptCredits.mockImplementation(async () => {
    client.onCredits?.({ mode: 'credits', until: resetsAt })
    return true
  })
  await controller.command({ kind: 'acceptCredits', until: resetsAt })
  const resumed = await until((view) => view.task?.phase === 'completed')
  expect(client.acceptCredits).toHaveBeenCalledOnce()
  expect(turns).toHaveLength(2)
  expect(turns[1].content).toContain('Original request: Save the form')
  expect(resumed.credits).toEqual({ mode: 'credits', until: resetsAt })
  expect(resumed.task?.quota).toBeUndefined()
  expect(resumed.task?.resetsAt).toBeUndefined()
  // Each turn is paid as the account allows: the first not with credits,
  // the one that goes on with them, though the account's metadata may not
  // say so yet.
  expect(client.allowCredits.mock.calls).toEqual([[false], [true]])
})

test('a task the hourly limit stopped is still known as such once another stops, and once the worker starts again', async () => {
  const { controller, until, store } = setup()
  failingRuns(HOURLY_QUOTA, HOURLY_QUOTA)
  await controller.initialize()
  await controller.command(send)
  const first = await until((view) => view.task?.phase === 'interrupted')
  const firstId = first.task!.id
  await controller.command({ kind: 'new' })
  await controller.command(send)
  await until(
    (view) => view.task?.phase === 'interrupted' && view.task.id !== firstId,
  )
  await controller.command({ kind: 'select', id: firstId })
  const selected = await until((view) => view.task?.id === firstId)
  expect(selected.task?.quota).toBe('hourly')

  // The worker starts again on the chat the panel showed.
  const again = setup()
  await again.store.put((await store.get('alice', firstId))!)
  await again.controller.initialize(undefined, firstId)
  const reopened = await again.until(
    (view) => !!view.session && view.task?.id === firstId,
  )
  expect(reopened.task).toMatchObject({
    phase: 'interrupted',
    quota: 'hourly',
    resetsAt: HOURLY_QUOTA.resetsAt,
  })
})

test('a task stopped once the API credits run out says so only while it shows that error', async () => {
  const { controller, until } = setup()
  const turns = failingRuns(
    { code: 'QUOTA_EXHAUSTED', action: 'stop', kind: 'credits' },
    { code: 'CHAT_FLAGGED', action: 'stop' },
  )
  await controller.initialize()
  await controller.command(send)
  const stopped = await until((view) => view.task?.phase === 'interrupted')
  expect(stopped.task?.quota).toBe('credits')

  await controller.command({ kind: 'resume' })
  const flagged = await until(
    (view) =>
      view.task?.phase === 'interrupted' &&
      view.task.error === 'The chat service says CHAT_FLAGGED',
  )
  expect(turns).toHaveLength(2)
  expect(flagged.task?.quota).toBeUndefined()
})

test('a task a limit of the free plan stops says which limit it was', async () => {
  const { controller, until } = setup()
  failingRuns({
    code: 'CONTEXT_TOO_LARGE',
    action: 'revise',
    kind: 'free_chat',
  })
  await controller.initialize()
  await controller.command(send)
  const stopped = await until((view) => view.task?.phase === 'interrupted')
  expect(stopped.task).toMatchObject({
    error: 'The chat service says CONTEXT_TOO_LARGE',
    quota: 'free_chat',
    code: 'CONTEXT_TOO_LARGE',
  })
})

test('a run that ended waiting for the browser is taken up again at once', async () => {
  const { controller, until, views } = setup()
  const turns = failingRuns(BROWSER_TIMEOUT)
  await controller.initialize()
  await controller.command(send)
  await until((view) => view.task?.phase === 'completed')
  expect(turns).toHaveLength(2)
  expect(views.filter((view) => view.task?.phase === 'interrupted')).toEqual([])
})

test('a task that gets somewhere each time is taken up again for as long as it does', async () => {
  const { controller, until, actions } = setup()
  const acted = { ...BROWSER_TIMEOUT, acts: true }
  // More setbacks than a task is taken up again from with nothing done.
  const turns = failingRuns(acted, acted, acted, acted)
  await controller.initialize()
  await controller.command(send)
  const final = await until((view) => view.task?.phase === 'completed')
  expect(turns).toHaveLength(5)
  expect(actions()).toBe(4)
  expect(final.task?.error).toBeUndefined()
})

test('a task the browser does nothing for is left to the user, though the model keeps asking it to act', async () => {
  const { controller, until, browser } = setup()
  browser.execute = async () => {
    throw new BrowserError(
      'TAB_UNAVAILABLE',
      'This tab is no longer available.',
    )
  }
  const asked = { ...BROWSER_TIMEOUT, acts: true }
  const turns = failingRuns(asked, asked, asked, asked)
  await controller.initialize()
  await controller.command(send)
  const final = await until((view) => view.task?.phase === 'interrupted')
  expect(turns).toHaveLength(3)
  expect(final.task?.error).toBe('The chat service says BROWSER_TIMEOUT')
})

test('stopping a task that waits to take itself up again leaves it stopped', async () => {
  holdWaits()
  const { controller, until } = setup()
  const turns = failingRuns(MODEL_UNAVAILABLE)
  await controller.initialize()
  await controller.command(send)
  await until((view) => !!view.task?.notice)
  // The task is into its wait.
  await vi.advanceTimersByTimeAsync(1)
  expect(vi.getTimerCount()).toBe(1)
  await controller.command({ kind: 'stop' })
  const stopped = await until((view) => view.task?.phase === 'interrupted')
  expect(stopped.task).toMatchObject({
    error: 'Task stopped. Check the page before continuing.',
    notice: undefined,
  })
  // The wait is over with the task, which nothing then takes up again.
  expect(vi.getTimerCount()).toBe(0)
  expect(turns).toHaveLength(1)
})

test('an action the user leaves unanswered until it expires is theirs to resume', async () => {
  const { controller, until, actions, setReviewActions } = setup()
  setReviewActions(true)
  const run = stoppedByRequest(
    'An unanswered action must end the stream',
    (request) => {
      request.expiresAt = new Date(Date.now() + 150).toISOString()
    },
  )
  await controller.initialize()
  await controller.command(send)
  await until((view) => !!view.pending)
  const final = await until(
    (view) => view.task?.phase === 'interrupted' && !view.pending,
  )
  expect(final.task?.error).toContain('waited too long for your answer')
  expect(actions()).toBe(0)
  expect(run.turns).toHaveLength(1)
})

test.each([
  ['waits for the user where they have something to see to', 'DIALOG_OPEN', 1],
  ['goes on where they have not', 'FRAME_UNAVAILABLE', 2],
])('a task the browser interrupts %s', async (_outcome, code, runs) => {
  const { controller, until, taken } = setup()
  const turns: Turn[] = []
  const reached = Promise.withResolvers<void>()
  client.events.mockImplementation(async function* (
    path: string,
    turn: Turn,
    signal: AbortSignal,
  ) {
    if (path === '/v1/threads/follow') {
      yield ended(turns.at(-1)!, true)
      return
    }
    turns.push(turn)
    yield started(turn)
    if (turns.length > 1) {
      yield ended(turn)
      return
    }
    // The first run goes on until it is stopped.
    const stopped = Promise.withResolvers<never>()
    signal.addEventListener('abort', () => stopped.reject(signal.reason), {
      once: true,
    })
    reached.resolve()
    await stopped.promise
  })
  answerPosts({
    '/v1/threads/cancel': () => ({ cancelled: true }),
  })
  await controller.initialize()
  await controller.command(send)
  await reached.promise
  taken().interrupted(new BrowserError(code, 'The browser was interrupted.'))
  const final = await until(
    (view) => view.task?.phase === (runs === 1 ? 'interrupted' : 'completed'),
  )
  expect(turns).toHaveLength(runs)
  expect(final.task?.error).toBe(
    runs === 1 ? 'The browser was interrupted.' : undefined,
  )
})

test('a task the panel still shows goes on by itself in the run its worker was stopped in, and in the tab it worked in', async () => {
  const { controller, until, store, actions, views, startedIn, lookAt } =
    setup()
  const turn = {
    threadId: 'task',
    content: 'Save the form',
    browser: { executorId: crypto.randomUUID(), token: 'token' },
  } as Turn
  await store.put({
    id: 'task',
    owner: 'alice',
    title: 'Under way',
    updatedAt: 1,
    state: initialChat(),
    phase: 'running',
    lastPrompt: 'Save the form',
    model: MODEL,
    effort: 'low',
    tab: 12,
    receipt: {
      runId: 'run',
      instance: 'instance',
      cursor: 0,
      browser: turn.browser,
    },
  })
  // The user is looking at another tab than the one the task worked in.
  lookAt(9)
  // The worker stopped with an action begun.
  await store
    .executeOnce('alice', 'task', 'run', 'execution', async () => {
      throw new Error('The worker stopped')
    })
    .catch(() => undefined)
  client.events.mockImplementation(async function* () {
    yield browserRequest(turn)
    yield ended(turn)
  })
  answerPosts({
    '/v1/threads/browser/result': () => ({ accepted: true }),
  })
  await controller.initialize(undefined, 'task')
  await until((view) => view.task?.phase === 'completed')
  expect(
    client.events.mock.calls.map(([path, input]) => [path, input]),
  ).toEqual([
    ['/v1/threads/follow', { threadId: 'task', runId: 'run', lastEventId: 0 }],
  ])
  // The action is not carried out a second time, and the model is told it
  // may have been carried out.
  expect(actions()).toBe(0)
  expect(
    client.post.mock.calls
      .filter(([path]) => path === '/v1/threads/browser/result')
      .map(([, input]) => (input as { result: { text: string } }).result),
  ).toEqual([{ text: JSON.stringify(browserFailure(outcomeUnknown())) }])
  expect(views.filter((view) => view.task?.phase === 'interrupted')).toEqual([])
  expect(startedIn).toEqual([12])
})

test('a task stopped while its chat opens is not taken up again in the run its worker was stopped in', async () => {
  const { controller, until, store, actions } = setup()
  const turn = {
    threadId: 'task',
    content: 'Save the form',
    browser: { executorId: crypto.randomUUID(), token: 'token' },
  } as Turn
  await store.put({
    id: 'task',
    owner: 'alice',
    title: 'Under way',
    updatedAt: 1,
    state: initialChat(),
    phase: 'running',
    lastPrompt: 'Save the form',
    model: MODEL,
    effort: 'low',
    receipt: {
      runId: 'run',
      instance: 'instance',
      cursor: 0,
      browser: turn.browser,
    },
  })
  // The run would go on to act in the browser.
  client.events.mockImplementation(async function* () {
    yield browserRequest(turn)
    yield ended(turn)
  })
  // The chat service answers for the session once the test lets it.
  const answered = Promise.withResolvers<Session>()
  answerPosts({
    '/v1/session': () => answered.promise,
    '/v1/threads/browser/result': () => ({ accepted: true }),
  })
  const opening = controller.initialize(undefined, 'task')
  // The chat shows its task under way before the task goes on.
  await until((view) => view.task?.phase === 'running')
  await controller.command({ kind: 'stop' })
  answered.resolve(session)
  await opening
  const settled = await until((view) => view.task?.phase !== 'running')
  expect(settled.task?.phase).toBe('interrupted')
  expect(settled.task?.error).toContain('This task was interrupted')
  expect(client.events).not.toHaveBeenCalled()
  expect(actions()).toBe(0)
})

test('a message sent while the reply runs waits for it, and goes on from the chat the reply returns', async () => {
  const { controller, until, store } = setup()
  const runs = heldRuns()
  await controller.initialize()
  await controller.command(send)
  await until((view) => view.task?.phase === 'running')
  await vi.waitFor(() => expect(runs.turns).toHaveLength(1))

  await controller.command({ ...send, content: 'Now explain it' })
  await expect(
    controller.command({ ...send, content: 'Unsendable', model: 'missing' }),
  ).rejects.toThrow('Select an available model.')
  const waiting = await until((view) => !!view.task?.queue.length)
  expect(waiting.task?.phase).toBe('running')
  expect(waiting.task?.queue).toEqual([
    {
      id: expect.any(String),
      content: 'Now explain it',
      model: MODEL,
      effort: 'low',
    },
  ])
  expect((await store.get('alice', waiting.task!.id))?.queue).toEqual(
    waiting.task?.queue,
  )
  expect(runs.turns).toHaveLength(1)
  expect(runs.cancels()).toEqual([])

  runs.finish(0)
  await vi.waitFor(() => expect(runs.turns).toHaveLength(2))
  const [first, second] = runs.turns
  expect(second).toMatchObject({
    threadId: first.threadId,
    content: 'Now explain it',
    thread: {
      messages: [expect.objectContaining({ content: 'Save the form' })],
    },
  })
  const sending = await until((view) => view.task?.phase === 'running')
  expect(sending.task?.queue).toEqual([])
  runs.finish(1)
  await until((view) => view.task?.phase === 'completed')
  expect(runs.turns).toHaveLength(2)
})

test('a waiting message sent now stops the reply, and the others wait for the reply it starts', async () => {
  const { controller, until } = setup()
  const runs = heldRuns()
  await controller.initialize()
  await controller.command(send)
  await vi.waitFor(() => expect(runs.turns).toHaveLength(1))
  await controller.command({ ...send, content: 'First after' })
  await controller.command({ ...send, content: 'Second after' })
  const waiting = await until((view) => view.task?.queue.length === 2)
  const [later, now] = waiting.task!.queue

  await controller.command({ kind: 'sendQueued', id: now.id })
  expect(runs.cancels().map(([, input]) => input)).toEqual([
    { threadId: runs.turns[0].threadId, runId: 'run' },
  ])
  await vi.waitFor(() => expect(runs.turns).toHaveLength(2))
  expect(runs.turns[1].content).toBe('Second after')
  const sent = await until((view) => view.task?.phase === 'running')
  expect(sent.task?.queue).toEqual([later])

  runs.finish(1)
  await vi.waitFor(() => expect(runs.turns).toHaveLength(3))
  expect(runs.turns[2].content).toBe('First after')
  await until((view) => view.task?.queue.length === 0)
})

test('a reply that is stopped leaves the messages waiting for it, for the user to send or remove', async () => {
  const { controller, until, store } = setup()
  const runs = heldRuns()
  await controller.initialize()
  await controller.command(send)
  await vi.waitFor(() => expect(runs.turns).toHaveLength(1))
  await controller.command({ ...send, content: 'Then this' })
  await controller.command({ ...send, content: 'And this' })
  await until((view) => view.task?.queue.length === 2)

  await controller.command({ kind: 'stop' })
  const stopped = await until((view) => view.task?.phase === 'interrupted')
  expect(stopped.task?.queue.map(({ content }) => content)).toEqual([
    'Then this',
    'And this',
  ])
  expect(runs.turns).toHaveLength(1)

  const [removed, kept] = stopped.task!.queue
  await controller.command({ kind: 'removeQueued', id: removed.id })
  const after = await until((view) => view.task?.queue.length === 1)
  expect(after.task?.queue).toEqual([kept])
  expect((await store.get('alice', after.task!.id))?.queue).toEqual([kept])
  await expect(
    controller.command({ kind: 'sendQueued', id: removed.id }),
  ).rejects.toThrow('no longer waiting')
  expect(runs.turns).toHaveLength(1)

  await controller.command({ kind: 'sendQueued', id: kept.id })
  await vi.waitFor(() => expect(runs.turns).toHaveLength(2))
  expect(runs.turns[1].content).toBe('And this')
})

test("a message's images and scanned pages reach the model with it and with the next turn", async () => {
  const { controller, until, store } = setup()
  const sent: Turn[] = []
  let chat: ThreadMessage[] = []
  client.events.mockImplementation(async function* (_path: string, turn: Turn) {
    sent.push(turn)
    yield started(turn)
    const end = endedWithImages(turn, chat)
    if (end.event.type === 'RUN_FINISHED')
      chat = end.event.metadata?.thread?.messages ?? []
    yield end
  })
  await controller.initialize()
  await controller.command({
    ...send,
    content: '',
    attachments: [image('form'), pdf],
  })
  const first = await until((view) => view.task?.phase === 'completed')
  const id = first.task!.id
  expect(first.task?.title).toBe('form.png')
  expect(sent[0]).toMatchObject({
    content: '',
    attachments: [image('form'), pdf],
  })

  await controller.command({ ...send, content: 'And what does it say?' })
  await until((view) => sent.length === 2 && view.task?.phase === 'completed')
  expect(sent[1].attachments).toBeUndefined()
  expect(sent[1].thread?.messages?.[0]?.attachments).toEqual([
    image('form'),
    pdf,
  ])
  // The bytes are kept apart from the chat, which is written as it streams.
  const kept = await store.get('alice', id)
  expect(kept?.thread?.messages[0].attachments).toEqual([
    {
      id: 'form',
      kind: 'image',
      fileName: 'form.png',
      mimeType: 'image/png',
      thumbnail: 'thumbnail of form',
    },
    { ...pdf, pages: [pdf.pages[0], { ...pdf.pages[1], image: '' }] },
  ])
  expect(JSON.stringify(kept)).not.toContain('bytes of form')

  await controller.command({ kind: 'delete', id })
  expect(await store.images('alice', id)).toEqual(new Map())
})

test('a waiting message keeps its images and scanned pages until it is sent or removed', async () => {
  const { controller, until, store } = setup()
  const runs = heldRuns()
  await controller.initialize()
  await controller.command(send)
  await vi.waitFor(() => expect(runs.turns).toHaveLength(1))
  const id = runs.turns[0].threadId
  await controller.command({
    ...send,
    content: 'Compare these',
    attachments: [image('left'), pdf],
  })
  await controller.command({
    ...send,
    content: 'Never mind',
    attachments: [image('unwanted')],
  })
  const waiting = await until((view) => view.task?.queue.length === 2)
  expect(JSON.stringify(waiting)).not.toContain('bytes of')
  expect(waiting.task?.queue[0].attachments).toEqual([
    expect.objectContaining({ id: 'left', thumbnail: 'thumbnail of left' }),
    expect.objectContaining({ id: pdf.id, fileName: pdf.fileName }),
  ])

  await controller.command({
    kind: 'removeQueued',
    id: waiting.task!.queue[1].id,
  })
  expect([...(await store.images('alice', id)).keys()].sort()).toEqual([
    'left',
    pdf.id,
  ])

  runs.finish(0)
  await vi.waitFor(() => expect(runs.turns).toHaveLength(2))
  expect(runs.turns[1]).toMatchObject({
    content: 'Compare these',
    attachments: [image('left'), pdf],
  })
  const shown = await until((view) => view.task?.phase === 'running')
  expect(shown.task?.state.messages.at(-1)?.attachments).toEqual([
    expect.not.objectContaining({ base64: expect.anything() }),
    expect.not.objectContaining({ base64: expect.anything() }),
  ])
})

// The questions a reply asks the user in a card: which delivery, of which
// one option is the answer, and which extras, of which any number are.
const CARD = JSON.stringify({
  title: 'Shipping',
  questions: [
    {
      id: 'speed',
      prompt: 'Which delivery?',
      selection: 'single',
      freeText: true,
      options: [
        { id: 'standard', label: 'Standard' },
        { id: 'express', label: 'Express' },
      ],
    },
    {
      id: 'extras',
      prompt: 'Any extras?',
      selection: 'multiple',
      freeText: true,
      options: [
        { id: 'wrap', label: 'Gift wrap' },
        { id: 'note', label: 'Gift note' },
      ],
    },
  ],
})
// A chat service that offers the card, and takes what the user writes in
// answer to a question.
const asking: Session = {
  ...session,
  widgets: ['render_questions'],
  features: { ...session.features, writtenAnswers: true },
}
// The record of a chat whose reply asked the card, with the answers the
// card holds and the messages sent since.
function askedRecord(
  threadId: string,
  given: { answers?: SavedAnswers; written?: WrittenAnswers } = {},
  later: ThreadMessage[] = [],
): StoredThread {
  return {
    ...storedThread(threadId, {
      title: 'Browser task',
      model: MODEL,
      messages: [
        {
          id: 'question',
          role: 'user',
          content: send.content,
          createdAt: '2026-11-12T00:00:00Z',
        },
        {
          id: 'reply',
          role: 'assistant',
          content: '',
          createdAt: '2026-11-12T00:00:01Z',
          timeline: [
            {
              id: 'ask',
              toolCallId: 'ask',
              type: 'tool_call',
              name: 'render_questions',
              arguments: CARD,
              complete: true,
              ...given,
            },
          ],
        },
        ...later,
      ],
    }),
    recordVersion: 2,
  }
}
function finished(turn: Turn, thread: StoredThread): Frame {
  return {
    id: 9,
    event: {
      type: 'RUN_FINISHED',
      threadId: turn.threadId,
      runId: 'run',
      metadata: { thread: { ...thread, recordVersion: 2 } },
    },
  }
}
// Scripts a first run whose reply asks the card, as the chat service streams
// its call, and later runs that end with the record the test gives each, or
// the one their turn sent. Holds the turns the runs began with.
function askingRuns(later: (turn: Turn) => StoredThread | undefined) {
  const turns: Turn[] = []
  client.events.mockImplementation(async function* (_path: string, turn: Turn) {
    turns.push(turn)
    yield started(turn)
    if (turns.length > 1) {
      yield finished(turn, later(turn) ?? (turn.thread as StoredThread))
      return
    }
    yield {
      id: 1,
      event: {
        type: 'TOOL_CALL_START',
        toolCallId: 'ask',
        toolCallName: 'render_questions',
        parentMessageId: 'reply',
      },
    } satisfies Frame
    yield {
      id: 2,
      event: { type: 'TOOL_CALL_ARGS', toolCallId: 'ask', delta: CARD },
    } satisfies Frame
    yield {
      id: 3,
      event: { type: 'TOOL_CALL_END', toolCallId: 'ask' },
    } satisfies Frame
    yield finished(turn, askedRecord(turn.threadId))
  })
  return turns
}
// A chat at rest whose reply asked the card. The chat service answers each
// save of answers when the test settles it, with the record the test gives.
async function asked(
  offered: Session = asking,
  later: (turn: Turn) => StoredThread | undefined = () => undefined,
) {
  const chat = setup(offered)
  const turns = askingRuns(later)
  const saves: {
    input: unknown
    resolve: (thread: StoredThread) => void
    reject: (cause: unknown) => void
  }[] = []
  answerPosts({
    '/v1/threads/messages/answer': (input) =>
      new Promise((resolve, reject) =>
        saves.push({
          // The request as it was made: the chat goes on changing its
          // record.
          input: structuredClone(input),
          resolve: (thread) => resolve({ thread }),
          reject,
        }),
      ),
  })
  await chat.controller.initialize()
  await chat.controller.command(send)
  const view = await chat.until((view) => view.task?.phase === 'completed')
  const id = view.task!.id
  const answer = (changes: {
    answers?: Record<string, string[] | null>
    written?: Record<string, string | null>
  }) =>
    chat.controller.command({
      kind: 'answer',
      messageId: 'reply',
      toolCallId: 'ask',
      ...changes,
    })
  // The save the chat service is asked for, by the order it was asked in.
  const save = (index: number) =>
    vi.waitFor(() => {
      if (!saves[index]) throw new Error(`No save ${index} yet`)
      return saves[index]
    })
  const body = (
    changes: object,
    thread: StoredThread = askedRecord(id),
  ): object => ({
    threadId: id,
    messageId: 'reply',
    toolCallId: 'ask',
    ...changes,
    local: true,
    thread,
  })
  return { ...chat, turns, saves, id, answer, save, body }
}
// What a view shows the card holds, and of its save.
const shownCard = (view: View) => {
  const block = view.task?.state.messages
    .find(({ id }) => id === 'reply')
    ?.timeline?.find(({ id }) => id === 'ask')
  return {
    answers: block?.answers,
    written: block?.written,
    save: view.task?.answerSaves.ask,
  }
}
const REFUSED = new HarnessError(
  {
    code: 'REVISION_CONFLICT',
    action: 'reload',
    message: 'The question no longer offers that option',
  },
  409,
)

test('a turn offers the model the card to ask the user in, and tells it to, only where the chat service offers the card and takes written answers', async () => {
  const offered = setup(asking)
  const withCard = failingRuns()
  await offered.controller.initialize()
  for (const count of [1, 2]) {
    await offered.controller.command(send)
    await offered.until(
      (view) => withCard.length === count && view.task?.phase === 'completed',
    )
  }
  expect(withCard[0].widgets).toEqual(['render_questions'])
  expect(withCard[0].options?.genUI).toBe(true)
  const told = withCard[0].profile?.additionalContext
  expect(told).toContain('call render_questions once')
  expect(told).toContain('end your reply')
  expect(told).not.toContain('ask for it in your reply')
  // A chat's turns tell the model the same, to the letter, so that the
  // prompt they share stays cached.
  expect(withCard[1].threadId).toBe(withCard[0].threadId)
  expect(withCard[1].profile?.additionalContext).toBe(told)
  expect(withCard[1].widgets).toEqual(['render_questions'])

  // A card that takes no written answer cannot hold what a task needs.
  for (const without of [session, { ...asking, features: session.features }]) {
    const plain = setup(without)
    const withoutCard = failingRuns()
    await plain.controller.initialize()
    await plain.controller.command(send)
    await plain.until((view) => view.task?.phase === 'completed')
    expect(withoutCard[0].widgets).toEqual([])
    expect(withoutCard[0].options?.genUI).toBe(false)
    const asksInText = withoutCard[0].profile?.additionalContext
    expect(asksInText).toContain('ask for it in your reply')
    expect(asksInText).not.toContain('render_questions')
  }
})

test('an option picked and an answer written are saved to the record the chat keeps, which the next turn sends', async () => {
  const { until, store, id, answer, save, body, turns, controller } =
    await asked()
  const ready = await until((view) => view.task?.answerable.length === 1)
  expect(ready.task?.answerable).toEqual(['ask'])

  await answer({ answers: { extras: ['note', 'wrap'] } })
  const first = await save(0)
  expect(first.input).toEqual(body({ answers: { extras: ['note', 'wrap'] } }))
  // The answers show while they are saved.
  expect(shownCard(await until((view) => !!shownCard(view).save))).toEqual({
    answers: { extras: ['note', 'wrap'] },
    written: undefined,
    save: 'saving',
  })
  // The chat service keeps the options in the order the question offers
  // them, and the chat shows its record.
  const picked = askedRecord(id, { answers: { extras: ['wrap', 'note'] } })
  first.resolve(picked)
  const saved = await until(
    (view) => !shownCard(view).save && !!shownCard(view).answers,
  )
  expect(shownCard(saved).answers).toEqual({ extras: ['wrap', 'note'] })
  expect((await store.get('alice', id))?.thread).toEqual(picked)

  await answer({ written: { speed: 'Overnight' } })
  const second = await save(1)
  expect(second.input).toEqual(
    body({ written: { speed: 'Overnight' } }, picked),
  )
  const written = askedRecord(id, {
    answers: { extras: ['wrap', 'note'] },
    written: { speed: 'Overnight' },
  })
  second.resolve(written)
  await until((view) => !!shownCard(view).written && !shownCard(view).save)

  // The worker starts again on the chat, which holds the answers still.
  const again = setup(asking)
  await again.store.put((await store.get('alice', id))!)
  await again.controller.initialize(undefined, id)
  const reopened = await again.until(
    (view) => !!view.session && view.task?.id === id,
  )
  expect(shownCard(reopened)).toEqual({
    answers: { extras: ['wrap', 'note'] },
    written: { speed: 'Overnight' },
    save: undefined,
  })
  expect(reopened.task?.answerable).toEqual(['ask'])

  await controller.command({ ...send, content: 'Go on' })
  await until((view) => turns.length === 2 && view.task?.phase === 'completed')
  expect(turns[1]).toMatchObject({ content: 'Go on', local: true })
  expect(turns[1].thread).toEqual(written)
})

test('answers given while a save is under way are saved together after it, a question of one choice never with both an option and a written answer', async () => {
  const { until, id, answer, save, saves, body } = await asked()
  await answer({ answers: { speed: ['express'] } })
  const first = await save(0)
  // What the card sends as the user ticks an extra, picks another delivery,
  // and then writes one in its place.
  await answer({ answers: { extras: ['wrap'] } })
  await answer({ answers: { speed: ['standard'] } })
  await answer({ answers: { speed: null }, written: { speed: 'Overnight' } })
  const waiting = await until(
    (view) => shownCard(view).written?.speed === 'Overnight',
  )
  expect(shownCard(waiting)).toEqual({
    answers: { extras: ['wrap'] },
    written: { speed: 'Overnight' },
    save: 'saving',
  })
  expect(saves).toHaveLength(1)

  // The first save's answer knows only its own pick.
  const picked = askedRecord(id, { answers: { speed: ['express'] } })
  first.resolve(picked)
  const second = await save(1)
  expect(second.input).toEqual(
    body(
      {
        answers: { speed: null, extras: ['wrap'] },
        written: { speed: 'Overnight' },
      },
      picked,
    ),
  )
  const merged = {
    answers: { extras: ['wrap'] },
    written: { speed: 'Overnight' },
  }
  expect(shownCard(await until((view) => !!view.task))).toEqual({
    ...merged,
    save: 'saving',
  })
  second.resolve(askedRecord(id, merged))
  const saved = await until((view) => !shownCard(view).save)
  expect(shownCard(saved)).toEqual({ ...merged, save: undefined })
  expect(saves).toHaveLength(2)
})

test('answers a save failed to keep stay shown to save again, and those the chat service refuses are dropped', async () => {
  const { until, store, id, answer, save, saves, body, controller, turns } =
    await asked()
  await answer({ answers: { speed: ['express'] } })
  ;(await save(0)).reject(new TypeError('Failed to fetch'))
  const failed = await until((view) => shownCard(view).save === 'failed')
  expect(shownCard(failed).answers).toEqual({ speed: ['express'] })
  expect((await store.get('alice', id))?.thread).toEqual(askedRecord(id))
  expect(saves).toHaveLength(1)

  // A message goes with the answers or not at all: it has them saved
  // again first, and is not sent while they cannot be.
  const going = controller.command({ ...send, content: 'Go on' })
  ;(await save(1)).reject(new TypeError('Failed to fetch'))
  await expect(going).rejects.toThrow('Failed to fetch')
  expect(turns).toHaveLength(1)
  expect(shownCard(await until((view) => !!view.task))).toEqual({
    answers: { speed: ['express'] },
    written: undefined,
    save: 'failed',
  })

  await controller.command({ kind: 'retryAnswers' })
  const retried = await save(2)
  expect(retried.input).toEqual(body({ answers: { speed: ['express'] } }))
  const picked = askedRecord(id, { answers: { speed: ['express'] } })
  retried.resolve(picked)
  await until((view) => !shownCard(view).save)

  // The card no longer offers the option another answer picks.
  await answer({ answers: { extras: ['note'] } })
  const refused = await save(3)
  await until((view) => !!shownCard(view).answers?.extras)
  refused.reject(REFUSED)
  const dropped = await until(
    (view) => !shownCard(view).save && !shownCard(view).answers?.extras,
  )
  expect(shownCard(dropped)).toEqual({
    answers: { speed: ['express'] },
    written: undefined,
    save: undefined,
  })
  expect((await store.get('alice', id))?.thread).toEqual(picked)
  // Nothing is left to save again.
  await controller.command({ kind: 'retryAnswers' })
  await controller.command({ ...send, content: 'Go on' })
  await until((view) => turns.length === 2 && view.task?.phase === 'completed')
  expect(turns[1].thread).toEqual(picked)
  expect(saves).toHaveLength(4)
})

test('a message of neither text nor files sends the answers alone once they are saved, and is refused of a chat with none to send', async () => {
  // What the chat service records of the message that sent the answers.
  const sentAnswers = [
    {
      toolCallId: 'ask',
      title: 'Shipping',
      questions: [
        {
          id: 'speed',
          prompt: 'Which delivery?',
          answered: true,
          selected: [{ id: 'express', label: 'Express' }],
        },
        {
          id: 'extras',
          prompt: 'Any extras?',
          answered: true,
          selected: [],
          written: 'A ribbon',
        },
      ],
    },
  ]
  const given = {
    answers: { speed: ['express'] },
    written: { extras: 'A ribbon' },
  }
  const { until, store, id, answer, save, saves, turns, controller, views } =
    await asked(asking, (turn) =>
      askedRecord(turn.threadId, given, [
        {
          id: turn.clientRequestId,
          role: 'user',
          content: '',
          createdAt: '2026-11-12T00:01:00Z',
          answers: sentAnswers,
        },
      ]),
    )
  const nothing = { ...send, content: '' }
  // The card is not answered yet.
  await expect(controller.command(nothing)).rejects.toThrow(
    'answer a question to send',
  )
  expect(turns).toHaveLength(1)

  // The turn waits for the record to hold the answers: it has a save that
  // failed made again, and is not sent while the answers cannot be saved.
  await answer(given)
  const unsaved = controller.command(nothing)
  ;(await save(0)).reject(new TypeError('Failed to fetch'))
  ;(await save(1)).reject(new TypeError('Failed to fetch'))
  await expect(unsaved).rejects.toThrow('Failed to fetch')
  expect(shownCard(await until((view) => !!view.task))).toEqual({
    ...given,
    save: 'failed',
  })
  expect(turns).toHaveLength(1)

  const sending = controller.command(nothing)
  const answered = askedRecord(id, given)
  ;(await save(2)).resolve(answered)
  await sending
  await vi.waitFor(() => expect(turns).toHaveLength(2))
  expect(turns[1]).toMatchObject({ kind: 'send', content: '', local: true })
  expect(turns[1].thread).toEqual(answered)
  expect(turns[1]).not.toHaveProperty('attachments')
  expect(saves).toHaveLength(3)
  // The message shows the answers it sends at once.
  const shown = views.find((view) =>
    view.task?.state.messages.some(
      (message) => message.id === turns[1].clientRequestId,
    ),
  )
  expect(shown?.task?.state.messages.at(-1)).toEqual({
    id: turns[1].clientRequestId,
    role: 'user',
    content: '',
    createdAt: expect.any(String),
    answers: sentAnswers,
  })
  await until((view) => turns.length === 2 && view.task?.phase === 'completed')
  // A task taken up again is still told the request the answers were for.
  expect((await store.get('alice', id))?.lastPrompt).toBe(send.content)

  // The answers were sent as they are, so nothing is left to send.
  await expect(controller.command(nothing)).rejects.toThrow(
    'answer a question to send',
  )
  expect(turns).toHaveLength(2)
})

test("the answers to a task's questions go on in the tab it works in, and a message written to it starts where the user is looking", async () => {
  const { until, id, answer, save, turns, controller, startedIn, lookAt } =
    await asked()
  // The user has turned to another tab by the time they answer.
  lookAt(5)
  const given = { answers: { speed: ['express'] } }
  await answer(given)
  ;(await save(0)).resolve(askedRecord(id, given))
  await controller.command({ ...send, content: '' })
  await until((view) => turns.length === 2 && view.task?.phase === 'completed')
  await controller.command(send)
  await until((view) => turns.length === 3 && view.task?.phase === 'completed')
  expect(startedIn).toEqual([1, 1, 5])
})

test('a new chat, and a chat whose reply is under way, take no message of neither text nor files', async () => {
  const { controller, until } = setup(asking)
  const runs = heldRuns()
  await controller.initialize()
  const nothing = { ...send, content: '' }
  await expect(controller.command(nothing)).rejects.toThrow(
    'answer a question to send',
  )
  expect(runs.turns).toEqual([])

  await controller.command(send)
  await vi.waitFor(() => expect(runs.turns).toHaveLength(1))
  await expect(controller.command(nothing)).rejects.toThrow(
    'answer a question to send',
  )
  const running = await until((view) => view.task?.phase === 'running')
  expect(running.task?.queue).toEqual([])
  runs.finish(0)
  await until((view) => view.task?.phase === 'completed')
  expect(runs.turns).toHaveLength(1)
})

test('a chat takes answers only at rest, to the cards its record holds', async () => {
  const { until, answer, saves, controller, views } = await asked()
  // The reply that asked was under way until it ended.
  expect(
    views
      .filter((view) => view.task?.phase === 'running')
      .flatMap((view) => view.task!.answerable),
  ).toEqual([])
  await until((view) => view.task?.answerable.length === 1)
  await expect(
    controller.command({
      kind: 'answer',
      messageId: 'reply',
      toolCallId: 'another',
      answers: { speed: ['express'] },
    }),
  ).rejects.toThrow('cannot be answered')
  await expect(
    controller.command({
      kind: 'answer',
      messageId: 'question',
      toolCallId: 'ask',
      answers: { speed: ['express'] },
    }),
  ).rejects.toThrow('cannot be answered')

  const held = Promise.withResolvers<void>()
  client.events.mockImplementation(async function* (
    _path: string,
    turn: Turn,
    signal: AbortSignal,
  ) {
    yield started(turn)
    signal.throwIfAborted()
    signal.addEventListener('abort', () => held.reject(signal.reason), {
      once: true,
    })
    await held.promise
    yield finished(turn, turn.thread as StoredThread)
  })
  await controller.command({ ...send, content: 'Go on' })
  const running = await until((view) => view.task?.phase === 'running')
  expect(running.task?.answerable).toEqual([])
  await expect(answer({ answers: { speed: ['express'] } })).rejects.toThrow(
    'cannot be answered',
  )
  held.resolve()
  const rested = await until((view) => view.task?.phase === 'completed')
  expect(rested.task?.answerable).toEqual(['ask'])
  expect(saves).toEqual([])
})

test('a chat takes no answers while a run of it is left to join again, or before the chat service is verified', async () => {
  const stored = (
    id: string,
    receipt?: { runId: string; instance: string },
  ) => ({
    id,
    owner: 'alice',
    title: 'Asked',
    updatedAt: 1,
    state: initialChat(),
    phase: 'interrupted' as const,
    lastPrompt: send.content,
    model: MODEL,
    effort: 'low' as const,
    thread: askedRecord(id),
    ...(receipt ? { receipt } : {}),
  })
  const answer = {
    kind: 'answer' as const,
    messageId: 'reply',
    toolCallId: 'ask',
    answers: { speed: ['express'] },
  }
  const { controller, until, store } = setup(asking)
  await store.put(stored('rested'))
  await store.put(stored('cut-off', { runId: 'run', instance: 'instance' }))
  await controller.initialize()
  await controller.command({ kind: 'select', id: 'rested' })
  const rested = await until((view) => view.task?.id === 'rested')
  expect(rested.task?.answerable).toEqual(['ask'])
  // The run a stopped worker left may still end, and its chat with it.
  await controller.command({ kind: 'select', id: 'cut-off' })
  const cutOff = await until((view) => view.task?.id === 'cut-off')
  expect(cutOff.task?.answerable).toEqual([])
  await expect(controller.command(answer)).rejects.toThrow('cannot be answered')

  const unverified = setup(asking)
  client.verify.mockRejectedValue(new TypeError('Failed to fetch'))
  await unverified.store.put(stored('rested'))
  await unverified.controller.initialize()
  await unverified.controller.command({ kind: 'select', id: 'rested' })
  const unknown = await unverified.until((view) => view.task?.id === 'rested')
  expect(unknown.verified).toBe(false)
  expect(unknown.task?.answerable).toEqual([])
  await expect(unverified.controller.command(answer)).rejects.toThrow(
    'cannot be answered',
  )
  expect(client.post.mock.calls.map(([path]) => path)).toEqual(['/v1/session'])
})

test('what the user writes is not sent to a chat service that does not take it', async () => {
  const { until, id, answer, save, saves, body } = await asked({
    ...asking,
    features: session.features,
  })
  await until((view) => view.task?.answerable.length === 1)
  await expect(answer({ written: { speed: 'Overnight' } })).rejects.toThrow(
    'takes no written answer',
  )
  await expect(
    answer({ answers: { extras: ['wrap'] }, written: { extras: 'A ribbon' } }),
  ).rejects.toThrow('takes no written answer')
  expect(saves).toEqual([])

  // The options it offers are still picked.
  await answer({ answers: { extras: ['wrap'] } })
  const picked = await save(0)
  expect(picked.input).toEqual(body({ answers: { extras: ['wrap'] } }))
  picked.resolve(askedRecord(id, { answers: { extras: ['wrap'] } }))
  await until((view) => !shownCard(view).save && !!shownCard(view).answers)
  expect(saves).toHaveLength(1)
})

test('a chat left for another first saves the answers given in it, and a chat deleted keeps none', async () => {
  const { until, store, id, answer, save, saves, controller, views } =
    await asked()
  await answer({ answers: { speed: ['express'] } })
  const leaving = controller.command({ kind: 'new' })
  const picked = askedRecord(id, { answers: { speed: ['express'] } })
  ;(await save(0)).resolve(picked)
  await leaving
  expect((await until((view) => !view.task)).task).toBeUndefined()
  expect((await store.get('alice', id))?.thread).toEqual(picked)

  await controller.command({ kind: 'select', id })
  await until((view) => view.task?.answerable.length === 1)
  await answer({ answers: { extras: ['note'] } })
  const late = await save(1)
  // An answer that waits for the save under way.
  await answer({ answers: { extras: ['note', 'wrap'] } })
  await controller.command({ kind: 'delete', id })
  const seen = views.length
  late.resolve(
    askedRecord(id, { answers: { speed: ['express'], extras: ['note'] } }),
  )
  // The saves have ended once the chat no longer shows one under way.
  await vi.waitFor(() => expect(views.length).toBeGreaterThan(seen))
  expect(await store.get('alice', id)).toBeUndefined()
  expect(saves).toHaveLength(2)
})
