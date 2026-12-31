import type { HarnessClient } from '@tinfoil/chat-client/client'
import { initialChat } from '@tinfoil/chat-client/reducer'
import { SYSTEM_RESPONSE_LANGUAGE } from '@tinfoil/chat-client/response-language'
import type { Frame, Session, Turn } from '@tinfoil/chat-client/types'
import 'fake-indexeddb/auto'
import { afterEach, expect, test, vi } from 'vitest'
import {
  client,
  signIn,
  testSession,
  type FakeClient,
} from '../../../tests/harness-fixture'
import { storedThread } from '../../../tests/services/harness/thread-fixture'
import { AccountChats } from '../src/account-chats'
import { TaskController } from '../src/controller'
import type { ToPanel, View } from '../src/messages'
import { PanelHost } from '../src/panel-host'
import { TaskStore, type Task } from '../src/storage'
import {
  chromeTimerScheduler,
  timerAlarmName,
  type TimerScheduler,
} from '../src/timers'

const MODEL = 'gpt-oss-120b'
// Two windows of the browser.
const WINDOW = 1
const OTHER_WINDOW = 2
// The tab a window shows.
const shownIn = (windowId: number) => windowId * 10
const send = {
  kind: 'send' as const,
  content: 'Save the form',
  model: MODEL,
  effort: 'low' as const,
}
const close: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const finish of close.splice(0)) await finish()
})

// A worker's host, with the chats it opened: whose they are, the chat service
// they talk to, how they ask for a sign-in, and the browsers their tasks
// took, each with the window and the tab it starts in and the chat its panels
// open on.
// The store is that of the worker before it, where one is given.
function setup(
  store = new TaskStore(crypto.randomUUID()),
  timers?: TimerScheduler,
) {
  const opened: {
    owner: string
    service: FakeClient & { dispose: ReturnType<typeof vi.fn> }
    getToken: (options?: { skipCache?: boolean }) => Promise<string | null>
    browsers: { windowId: number; tab: Task['tab']; chat: string }[]
  }[] = []
  const shared: Pick<View, 'session' | 'verified'>[] = []
  const controllers: TaskController[] = []
  const host = new PanelHost(
    (owner) => {
      const chats = new AccountChats(store, owner)
      return (getToken, publish, window) => {
        const session: Session = {
          ...testSession,
          user: { id: owner, anonymous: false },
          features: { ...testSession.features, browserTools: true },
          models: [{ ...testSession.models[1], id: MODEL }],
        }
        signIn({ userId: owner, session })
        // A copy, as signing the next chat in disposes of the client the
        // fixture holds for this one.
        const service = { ...client, dispose: vi.fn() }
        const browsers: { windowId: number; tab: Task['tab']; chat: string }[] =
          []
        const controller = new TaskController(
          service as unknown as HarnessClient,
          owner,
          store,
          chats,
          publish,
          {
            browserAllowed: async () => true,
            allowBrowser: async () => {},
            reviewActions: async () => false,
            replyLanguage: async () => SYSTEM_RESPONSE_LANGUAGE,
            searchEngine: async () => 'DuckDuckGo',
            promptLibrary: async () => ({ prompts: [], defaultId: null }),
            creditsAllowed: async () => false,
            allowCredits: async () => {},
            cacheSecret: async () => 'c'.repeat(64),
          },
          (_signal, _interrupted, _engine, chat, tab) => {
            browsers.push({ windowId: window(), tab, chat })
            return {
              execute: async () => ({ text: 'Saved' }),
              describe: async () => 'Click Save',
              dispose: async () => {},
              tab: undefined,
            }
          },
          async () => shownIn(window()),
          timers,
        )
        opened.push({ owner, service, getToken, browsers })
        controllers.push(controller)
        return controller
      }
    },
    (view) => shared.push(view),
  )
  close.push(async () => {
    for (const controller of controllers) await controller.dispose()
    await store.close()
  })
  return { host, opened, shared, store }
}

// A panel's connection, as the worker holds it.
function connect(host: PanelHost) {
  const received: ToPanel[] = []
  let say!: (message: unknown) => void
  let leave!: () => void
  const disconnect = vi.fn()
  host.connect({
    postMessage: (message: ToPanel) => received.push(structuredClone(message)),
    disconnect,
    onMessage: {
      addListener: (listener: (message: unknown) => void) => {
        say = listener
      },
    },
    onDisconnect: {
      addListener: (listener: () => void) => {
        leave = listener
      },
    },
  } as unknown as chrome.runtime.Port)
  const view = () =>
    received.findLast(
      (message): message is Extract<ToPanel, { type: 'state' }> =>
        message.type === 'state',
    )?.view
  return {
    received,
    say,
    leave,
    disconnect,
    view,
    // What the panel shows, once it shows what the test waits for.
    until: (shows: (view: View) => boolean) =>
      vi.waitFor(() => {
        const shown = view()
        if (!shown || !shows(shown)) throw new Error('Not shown yet')
        return shown
      }),
    // The sign-ins the panel was asked for, by the id each answer carries.
    asked: () =>
      received.flatMap((message) =>
        message.type === 'token' ? [message.id] : [],
      ),
  }
}

// Scripts a run that holds its reply until the test finishes it, or until
// the chats stop it, which is followed to its cancelled end.
function heldRun(service: FakeClient) {
  const run: { turn?: Turn; finish: () => void } = { finish: () => {} }
  const ended = (cancelled: boolean): Frame => ({
    id: 3,
    event: {
      type: 'RUN_FINISHED',
      threadId: run.turn!.threadId,
      runId: 'run',
      metadata: {
        thread: {
          ...storedThread(run.turn!.threadId, {
            recordVersion: 2,
            model: MODEL,
          }),
          recordVersion: 2,
        },
        cancelled,
      },
    },
  })
  service.events.mockImplementation(async function* (
    path: string,
    input: Turn,
    signal: AbortSignal,
  ) {
    if (path === '/v1/threads/follow') {
      yield ended(true)
      return
    }
    run.turn = input
    yield {
      id: 0,
      event: {
        type: 'RUN_STARTED',
        threadId: input.threadId,
        runId: 'run',
        instance: 'instance',
      },
    } satisfies Frame
    const finished = Promise.withResolvers<void>()
    run.finish = finished.resolve
    signal.throwIfAborted()
    signal.addEventListener('abort', () => finished.reject(signal.reason), {
      once: true,
    })
    await finished.promise
    yield ended(false)
  })
  const answer = service.post.getMockImplementation()!
  service.post.mockImplementation(async (path: string, ...rest: unknown[]) =>
    path === '/v1/threads/cancel' ? {} : answer(path, ...rest),
  )
  return run
}

// A panel the user opened, whose chat is replying.
async function replying() {
  const { host, opened, shared } = setup()
  const first = connect(host)
  first.say({ type: 'hello', owner: 'alice', windowId: WINDOW })
  await first.until((view) => !!view.session)
  const run = heldRun(opened[0].service)
  first.say({ type: 'command', id: 'send', command: send })
  await first.until((view) => view.task?.phase === 'running' && !!run.turn)
  return { host, opened, shared, first, run, chat: run.turn!.threadId }
}

// A panel that opens on a chat, as one does that a task opens beside a tab
// it brings forward.
function openedOn(host: PanelHost, chat: string, windowId = WINDOW) {
  const panel = connect(host)
  panel.say({ type: 'hello', owner: 'alice', windowId, shown: chat })
  return panel
}

// Another panel the user opened, with the chat service of its own chat.
async function another(
  host: PanelHost,
  opened: ReturnType<typeof setup>['opened'],
  windowId = WINDOW,
) {
  const panel = connect(host)
  panel.say({ type: 'hello', owner: 'alice', windowId })
  await panel.until((view) => !!view.session)
  return { panel, service: opened.at(-1)!.service }
}

// Another panel the user opened, whose own chat is replying too.
async function alsoReplying(
  host: PanelHost,
  opened: ReturnType<typeof setup>['opened'],
  windowId = WINDOW,
) {
  const { panel, service } = await another(host, opened, windowId)
  const run = heldRun(service)
  panel.say({ type: 'command', id: 'send', command: send })
  await panel.until((view) => view.task?.phase === 'running' && !!run.turn)
  return { panel, run, chat: run.turn!.threadId }
}

// What the worker answered a request of a panel's.
const answered = (panel: ReturnType<typeof connect>, id: string) =>
  vi.waitFor(() => {
    const result = panel.received.find(
      (message) => message.type === 'result' && message.id === id,
    )
    if (!result) throw new Error('Not answered yet')
    return result
  })

test('a panel the user opens has a chat of its own, and replies go on side by side', async () => {
  const { host, opened, first, run, chat } = await replying()
  const { panel: second, service } = await another(host, opened)
  // It opens on a new chat, and lists the chat of the first.
  expect(second.view()?.task).toBeUndefined()
  expect(second.view()?.tasks.map(({ id }) => id)).toEqual([chat])
  expect(opened.map(({ owner }) => owner)).toEqual(['alice', 'alice'])

  const beside = heldRun(service)
  second.say({
    type: 'command',
    id: 'send',
    command: { ...send, content: 'Book the room' },
  })
  await second.until((view) => view.task?.phase === 'running' && !!beside.turn)
  expect(beside.turn!.threadId).not.toBe(chat)
  expect(first.view()?.task).toMatchObject({ id: chat, phase: 'running' })
  // The first panel lists the chat the second began.
  const listed = await first.until((view) => view.tasks.length === 2)
  expect(listed.tasks.map(({ id }) => id).sort()).toEqual(
    [chat, beside.turn!.threadId].sort(),
  )

  run.finish()
  await first.until((view) => view.task?.phase === 'completed')
  expect(second.view()?.task).toMatchObject({
    id: beside.turn!.threadId,
    phase: 'running',
  })
  beside.finish()
  const done = await second.until((view) => view.task?.phase === 'completed')
  expect(done.task?.error).toBeUndefined()
  expect(first.view()?.task?.id).toBe(chat)
})

test('a chat that becomes the last changed comes first in the list of every panel', async () => {
  const { host, opened, first, run, chat } = await replying()
  run.finish()
  await first.until((view) => view.task?.phase === 'completed')
  const {
    panel: second,
    run: beside,
    chat: later,
  } = await alsoReplying(host, opened)
  beside.finish()
  await second.until((view) => view.task?.phase === 'completed')
  expect(second.view()?.tasks.map(({ id }) => id)).toEqual([later, chat])

  const next = heldRun(opened[0].service)
  first.say({ type: 'command', id: 'send', command: send })
  await first.until((view) => view.task?.phase === 'running' && !!next.turn)
  const listed = await second.until((view) => view.tasks[0]?.id === chat)
  expect(listed.tasks.map(({ id }) => id)).toEqual([chat, later])
})

test('a panel that opens on a chat another shows joins it, and what either asks shows in both', async () => {
  const { host, opened, first, run, chat } = await replying()
  const second = openedOn(host, chat)
  await second.until((view) => view.task?.phase === 'running')
  await vi.waitFor(() => expect(second.view()).toEqual(first.view()))
  expect(opened).toHaveLength(1)
  expect(first.received).not.toContainEqual({ type: 'replaced' })
  expect(first.disconnect).not.toHaveBeenCalled()

  second.say({ type: 'command', id: 'stop', command: { kind: 'stop' } })
  await first.until((view) => view.task?.phase === 'interrupted')
  expect(await answered(second, 'stop')).toEqual({ type: 'result', id: 'stop' })
  expect(second.view()).toEqual(first.view())
  expect(run.turn!.threadId).toBe(chat)

  // A panel that joins a chat at rest is shown it without waiting for it to
  // change.
  const third = openedOn(host, chat)
  expect(third.view()?.task?.phase).toBe('interrupted')
  expect(third.view()).toEqual(second.view())
})

test('a panel that picks a chat open for another joins it there, and its own chat closes', async () => {
  const { host, opened, first, run, chat } = await replying()
  const { panel: second } = await alsoReplying(host, opened)

  second.say({
    type: 'command',
    id: 'select',
    command: { kind: 'select', id: chat },
  })
  expect(await answered(second, 'select')).toEqual({
    type: 'result',
    id: 'select',
  })
  expect(second.view()).toEqual(first.view())
  expect(second.view()?.task).toMatchObject({ id: chat, phase: 'running' })
  // The chat it left had no other panel, so it closed, and its reply
  // stopped.
  await vi.waitFor(() => expect(opened[1].service.dispose).toHaveBeenCalled())
  expect(opened[0].service.dispose).not.toHaveBeenCalled()
  expect(opened).toHaveLength(2)

  run.finish()
  await second.until((view) => view.task?.phase === 'completed')
  await vi.waitFor(() => expect(first.view()).toEqual(second.view()))
})

test('a panel that leaves a chat others show for another stops the reply it leaves', async () => {
  const { host, opened, first, chat } = await replying()
  const joined = openedOn(host, chat)
  await joined.until((view) => view.task?.phase === 'running')
  const { chat: other } = await alsoReplying(host, opened)

  joined.say({
    type: 'command',
    id: 'select',
    command: { kind: 'select', id: other },
  })
  await joined.until((view) => view.task?.id === other)
  expect(joined.view()?.task?.phase).toBe('running')
  // The chat it left stays open for the panel still showing it.
  const left = await first.until((view) => view.task?.phase === 'interrupted')
  expect(left.task?.id).toBe(chat)
  expect(opened[0].service.dispose).not.toHaveBeenCalled()
})

test('a chat deleted from another panel is deleted where it is open', async () => {
  const { host, opened, first, chat } = await replying()
  const { panel: second, chat: own } = await alsoReplying(host, opened)

  second.say({
    type: 'command',
    id: 'delete',
    command: { kind: 'delete', id: chat },
  })
  expect(await answered(second, 'delete')).toEqual({
    type: 'result',
    id: 'delete',
  })
  // The panel that showed it is on a new chat, and the chat of the panel
  // that deleted it goes on.
  expect(first.view()?.task).toBeUndefined()
  await second.until((view) => view.tasks.length === 1)
  expect(second.view()?.tasks.map(({ id }) => id)).toEqual([own])
  expect(second.view()?.task).toMatchObject({ id: own, phase: 'running' })
})

test('a chat stays open, and its reply goes on, until the last of its panels closes', async () => {
  const { host, opened, shared, first, run, chat } = await replying()
  const second = openedOn(host, chat)
  await second.until((view) => view.task?.phase === 'running')

  first.leave()
  run.finish()
  const done = await second.until((view) => view.task?.phase === 'completed')
  expect(done.task?.error).toBeUndefined()
  expect(opened[0].service.dispose).not.toHaveBeenCalled()
  expect(shared.at(-1)).toMatchObject({ verified: true })

  second.leave()
  await vi.waitFor(() => expect(opened[0].service.dispose).toHaveBeenCalled())
  expect(shared.at(-1)).toEqual({ verified: false })
  // The next panel of the account opens its chats again.
  const third = connect(host)
  third.say({ type: 'hello', owner: 'alice', windowId: WINDOW })
  await third.until((view) => !!view.session)
  expect(opened.map(({ owner }) => owner)).toEqual(['alice', 'alice'])
})

test('a chat closes with the last of its panels, and the other chats stay open', async () => {
  const { host, opened, shared, first, chat } = await replying()
  const { panel: second, run: beside } = await alsoReplying(host, opened)

  first.leave()
  await vi.waitFor(() => expect(opened[0].service.dispose).toHaveBeenCalled())
  expect(opened[1].service.dispose).not.toHaveBeenCalled()
  expect(shared.at(-1)).toMatchObject({ verified: true })
  beside.finish()
  const done = await second.until((view) => view.task?.phase === 'completed')
  expect(done.task?.error).toBeUndefined()
  // The chat that closed, its reply stopped, is another panel's to open.
  second.say({
    type: 'command',
    id: 'select',
    command: { kind: 'select', id: chat },
  })
  const taken = await second.until((view) => view.task?.id === chat)
  expect(taken.task?.phase).toBe('interrupted')
  expect(opened).toHaveLength(2)

  second.leave()
  await vi.waitFor(() => expect(opened[1].service.dispose).toHaveBeenCalled())
  expect(shared.at(-1)).toEqual({ verified: false })
})

test('a task starts in the window its chat was last written to from, in the tab it shows, and its panels open on its chat', async () => {
  const { host, opened, first, run, chat } = await replying()
  expect(opened[0].browsers).toEqual([
    { windowId: WINDOW, tab: shownIn(WINDOW), chat },
  ])
  run.finish()
  await first.until((view) => view.task?.phase === 'completed')

  const elsewhere = openedOn(host, chat, OTHER_WINDOW)
  await elsewhere.until((view) => view.task?.phase === 'completed')
  const next = heldRun(opened[0].service)
  elsewhere.say({ type: 'command', id: 'send', command: send })
  await elsewhere.until((view) => view.task?.phase === 'running' && !!next.turn)
  expect(opened[0].browsers).toEqual([
    { windowId: WINDOW, tab: shownIn(WINDOW), chat },
    { windowId: OTHER_WINDOW, tab: shownIn(OTHER_WINDOW), chat },
  ])
})

test('a sign-in is asked of the panel last heard from, and of another when that one leaves without answering', async () => {
  const { host, opened } = setup()
  const first = connect(host)
  first.say({ type: 'hello', owner: 'alice', windowId: WINDOW })
  const second = connect(host)
  second.say({ type: 'hello', owner: 'alice', windowId: WINDOW })
  const { getToken } = opened[0]

  const fromSecond = getToken()
  await vi.waitFor(() => expect(second.asked()).toHaveLength(1))
  expect(first.asked()).toEqual([])
  second.say({ type: 'token', id: second.asked()[0], token: 'of the second' })
  await expect(fromSecond).resolves.toBe('of the second')

  first.say({ type: 'ping' })
  const fromFirst = getToken()
  await vi.waitFor(() => expect(first.asked()).toHaveLength(1))
  expect(second.asked()).toHaveLength(1)
  first.say({ type: 'token', id: first.asked()[0], token: 'of the first' })
  await expect(fromFirst).resolves.toBe('of the first')

  const moved = getToken()
  await vi.waitFor(() => expect(first.asked()).toHaveLength(2))
  first.leave()
  await vi.waitFor(() => expect(second.asked()).toHaveLength(2))
  second.say({ type: 'token', id: second.asked()[1], token: 'moved' })
  await expect(moved).resolves.toBe('moved')
})

test('another account takes the place of the chats open, whose panels are each told so', async () => {
  const { host, opened, first, chat } = await replying()
  const second = openedOn(host, chat)
  await second.until((view) => view.task?.phase === 'running')
  const { panel: third } = await another(host, opened)

  const other = connect(host)
  other.say({ type: 'hello', owner: 'bob', windowId: WINDOW })
  const shown = await other.until((view) => !!view.session)
  expect(shown.session?.user.id).toBe('bob')
  expect(shown.task).toBeUndefined()
  expect(opened.map(({ owner }) => owner)).toEqual(['alice', 'alice', 'bob'])
  expect(opened[0].service.dispose).toHaveBeenCalled()
  expect(opened[1].service.dispose).toHaveBeenCalled()
  for (const panel of [first, second, third]) {
    expect(panel.received.at(-1)).toEqual({ type: 'replaced' })
    expect(panel.disconnect).toHaveBeenCalled()
  }
  expect(other.received).not.toContainEqual({ type: 'replaced' })
})

test('stopping the tasks of a window leaves those of other windows at work', async () => {
  const { host, opened, first, run, chat } = await replying()
  const { panel: second } = await alsoReplying(host, opened, OTHER_WINDOW)

  host.stop(OTHER_WINDOW)
  await second.until((view) => view.task?.phase === 'interrupted')
  expect(first.view()?.task).toMatchObject({ id: chat, phase: 'running' })

  // A chat shown in a window is stopped from it too, wherever it was last
  // written to from.
  const shown = openedOn(host, chat, OTHER_WINDOW)
  await shown.until((view) => view.task?.phase === 'running')
  host.stop(OTHER_WINDOW)
  await first.until((view) => view.task?.phase === 'interrupted')
  expect(run.turn!.threadId).toBe(chat)
})

test('a panel that starts a new chat leaves the chat it shared to the panels still showing it', async () => {
  const { host, opened, first, chat } = await replying()
  const joined = openedOn(host, chat)
  await joined.until((view) => view.task?.phase === 'running')

  joined.say({ type: 'command', id: 'new', command: { kind: 'new' } })
  expect(await answered(joined, 'new')).toEqual({ type: 'result', id: 'new' })
  // It shows no chat at once, and the chat it left lists among the others.
  expect(joined.view()?.task).toBeUndefined()
  expect(joined.view()?.tasks.map(({ id }) => id)).toEqual([chat])
  await joined.until((view) => !!view.session)
  expect(opened).toHaveLength(2)
  // The reply it left is stopped, as one is that its only panel leaves.
  const left = await first.until((view) => view.task?.phase === 'interrupted')
  expect(left.task?.id).toBe(chat)
  expect(opened[0].service.dispose).not.toHaveBeenCalled()

  const own = heldRun(opened[1].service)
  joined.say({ type: 'command', id: 'send', command: send })
  await joined.until((view) => view.task?.phase === 'running' && !!own.turn)
  expect(own.turn!.threadId).not.toBe(chat)
  expect(first.view()?.task?.id).toBe(chat)
})

test('a panel alone on its chat opens another in its place', async () => {
  const { opened, first, run, chat } = await replying()
  run.finish()
  await first.until((view) => view.task?.phase === 'completed')

  first.say({ type: 'command', id: 'new', command: { kind: 'new' } })
  await first.until((view) => !view.task)
  const next = heldRun(opened[0].service)
  first.say({ type: 'command', id: 'send', command: send })
  await first.until((view) => view.task?.phase === 'running' && !!next.turn)
  expect(next.turn!.threadId).not.toBe(chat)
  next.finish()
  await first.until((view) => view.task?.phase === 'completed')

  first.say({
    type: 'command',
    id: 'select',
    command: { kind: 'select', id: chat },
  })
  await first.until((view) => view.task?.id === chat)
  expect(opened).toHaveLength(1)
  expect(opened[0].service.dispose).not.toHaveBeenCalled()
})

test('a panel that picks a chat no panel shows opens it for itself, leaving the chat it shared', async () => {
  const { host, opened, first, run, chat: earlier } = await replying()
  run.finish()
  await first.until((view) => view.task?.phase === 'completed')
  first.say({ type: 'command', id: 'new', command: { kind: 'new' } })
  await first.until((view) => !view.task)
  const later = heldRun(opened[0].service)
  first.say({ type: 'command', id: 'send', command: send })
  await first.until((view) => view.task?.phase === 'running' && !!later.turn)
  const joined = openedOn(host, later.turn!.threadId)
  await joined.until((view) => view.task?.phase === 'running')

  joined.say({
    type: 'command',
    id: 'select',
    command: { kind: 'select', id: earlier },
  })
  const picked = await joined.until((view) => view.task?.id === earlier)
  expect(picked.task?.phase).toBe('completed')
  expect(opened).toHaveLength(2)
  const left = await first.until((view) => view.task?.phase === 'interrupted')
  expect(left.task?.id).toBe(later.turn!.threadId)
})

async function savedCheck() {
  const store = new TaskStore(crypto.randomUUID())
  const owner = 'alice'
  const id = 'watch'
  const tab = 42
  await store.put({
    id,
    owner,
    tab,
    timer: {
      id: 'timer',
      reason: 'Check build',
      repeat: true,
      delaySeconds: 60,
      fireAt: new Date(Date.now() - 180_000).toISOString(),
    },
    title: 'Build',
    updatedAt: 1,
    state: initialChat(),
    phase: 'completed',
    lastPrompt: 'Watch this build',
    model: MODEL,
    effort: 'low',
  })
  return { store, owner, id, tab }
}

test('opening a stored chat in a new panel discards its old timer and tab', async () => {
  const { store, owner, id } = await savedCheck()
  const { host, opened } = setup(store)
  const panel = openedOn(host, id)
  await panel.until((view) => !!view.session)
  await host.fireTimer(owner, id)
  expect((await store.get(owner, id))?.timer).toBeUndefined()
  expect(opened[0].browsers).toEqual([])
  const run = heldRun(opened[0].service)
  panel.say({ type: 'command', id: 'resume', command: { kind: 'resume' } })
  await panel.until((view) => view.task?.phase === 'running' && !!run.turn)
  expect(opened[0].browsers).toEqual([
    { windowId: WINDOW, tab: shownIn(WINDOW), chat: id },
  ])
  run.finish()
  await panel.until((view) => view.task?.phase === 'completed')
})

test('an alarm that wakes the worker before its panel returns runs once in the original tab', async () => {
  const { store, owner, id, tab } = await savedCheck()
  const alarms = new Map<string, number>()
  vi.stubGlobal('chrome', {
    alarms: {
      clear: async (name: string) => alarms.delete(name),
      create: async (name: string, { when }: { when: number }) =>
        alarms.set(name, when),
    },
  })
  const scheduler = chromeTimerScheduler(
    owner,
    (taskId) => void host.fireTimer(owner, taskId),
  )
  const { host, opened } = setup(store, scheduler)
  await host.fireTimer(owner, id)
  const panel = connect(host)
  panel.say({
    type: 'hello',
    owner,
    windowId: WINDOW,
    shown: id,
    reconnecting: true,
  })
  const run = heldRun(opened[0].service)
  await panel.until((view) => view.task?.phase === 'running' && !!run.turn)
  expect(run.turn?.content).toBe('[Scheduled timer] Check build')
  expect(opened[0].browsers).toEqual([{ windowId: WINDOW, tab, chat: id }])
  run.finish()
  const done = await panel.until((view) => view.task?.phase === 'completed')
  const next = done.task!.timer!
  expect(Date.parse(next.fireAt)).toBeGreaterThan(Date.now())
  expect(alarms).toEqual(
    new Map([[timerAlarmName(owner, id), Date.parse(next.fireAt)]]),
  )
  await host.fireTimer(owner, id)
  expect(opened[0].browsers).toHaveLength(1)
  expect((await store.get(owner, id))?.timer).toEqual(next)
  panel.say({ type: 'command', id: 'leave', command: { kind: 'new' } })
  await answered(panel, 'leave')
  expect(alarms.size).toBe(0)
  expect((await store.get(owner, id))?.timer).toBeUndefined()
})

test('each chat a stopped worker cut off is taken up again for the panels that show it', async () => {
  const store = new TaskStore(crypto.randomUUID())
  // What a worker that stops with two tasks under way leaves of them.
  const cutOff = (id: string): Task => ({
    id,
    owner: 'alice',
    title: id,
    updatedAt: 1,
    state: initialChat(),
    phase: 'running',
    lastPrompt: 'Save the form',
    model: MODEL,
    effort: 'low',
  })
  await store.put(cutOff('first'))
  await store.put(cutOff('second'))
  const { host, opened } = setup(store)
  const first = openedOn(host, 'first')
  const firstRun = heldRun(opened[0].service)
  const second = openedOn(host, 'second')
  const secondRun = heldRun(opened[1].service)
  // A panel that showed the same chat as another joins it as it opens.
  const beside = openedOn(host, 'first')
  expect(opened).toHaveLength(2)

  await first.until((view) => view.task?.phase === 'running' && !!firstRun.turn)
  await second.until(
    (view) => view.task?.phase === 'running' && !!secondRun.turn,
  )
  expect(firstRun.turn!.threadId).toBe('first')
  expect(secondRun.turn!.threadId).toBe('second')
  await beside.until((view) => view.task?.id === 'first')
  firstRun.finish()
  secondRun.finish()
  expect(
    (await first.until((view) => view.task?.phase === 'completed')).task?.id,
  ).toBe('first')
  expect(
    (await second.until((view) => view.task?.phase === 'completed')).task?.id,
  ).toBe('second')
  expect(
    (await beside.until((view) => view.task?.phase === 'completed')).task?.id,
  ).toBe('first')
})

// The questions a reply asks the user in a card.
const CARD = JSON.stringify({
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
  ],
})
// A panel the user opened, whose chat is at rest after a reply that asked
// the card. The chat service answers a save of answers once the test says
// what the chat's record then holds answered.
async function asked() {
  const { host, opened } = setup()
  const first = connect(host)
  first.say({ type: 'hello', owner: 'alice', windowId: WINDOW })
  await first.until((view) => !!view.session)
  const { service } = opened[0]
  const record = (chat: string, answers?: Record<string, string[]>) => ({
    ...storedThread(chat, {
      model: MODEL,
      messages: [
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
              ...(answers ? { answers } : {}),
            },
          ],
        },
      ],
    }),
    recordVersion: 2,
  })
  service.events.mockImplementation(async function* (
    _path: string,
    turn: Turn,
  ): AsyncGenerator<Frame> {
    const events: Frame['event'][] = [
      {
        type: 'RUN_STARTED',
        threadId: turn.threadId,
        runId: 'run',
        instance: 'instance',
      },
      {
        type: 'TOOL_CALL_START',
        toolCallId: 'ask',
        toolCallName: 'render_questions',
        parentMessageId: 'reply',
      },
      { type: 'TOOL_CALL_ARGS', toolCallId: 'ask', delta: CARD },
      { type: 'TOOL_CALL_END', toolCallId: 'ask' },
      {
        type: 'RUN_FINISHED',
        threadId: turn.threadId,
        runId: 'run',
        metadata: { thread: record(turn.threadId) },
      },
    ]
    for (const [id, event] of events.entries()) yield { id, event }
  })
  const saves: unknown[] = []
  const saved = Promise.withResolvers<Record<string, string[]>>()
  const answer = service.post.getMockImplementation()!
  service.post.mockImplementation(
    async (path: string, input: { threadId: string }, ...rest: unknown[]) => {
      if (path !== '/v1/threads/messages/answer')
        return answer(path, input, ...rest)
      saves.push(input)
      return { thread: record(input.threadId, await saved.promise) }
    },
  )
  first.say({ type: 'command', id: 'send', command: send })
  const view = await first.until((view) => view.task?.answerable.length === 1)
  return { host, first, chat: view.task!.id, saves, saved }
}
// What a panel shows the card holds, and of its save.
const shownCard = (panel: ReturnType<typeof connect>) => {
  const task = panel.view()?.task
  const block = task?.state.messages
    .find(({ id }) => id === 'reply')
    ?.timeline?.find(({ id }) => id === 'ask')
  return { answers: block?.answers, save: task?.answerSaves.ask }
}

test('an answer given in one panel of a chat shows in every panel of it, as it is saved and once it is', async () => {
  const { host, first, chat, saves, saved } = await asked()
  const second = openedOn(host, chat)
  await second.until((view) => view.task?.answerable.length === 1)

  second.say({
    type: 'command',
    id: 'answer',
    command: {
      kind: 'answer',
      messageId: 'reply',
      toolCallId: 'ask',
      answers: { speed: ['express'] },
    },
  })
  expect(await answered(second, 'answer')).toEqual({
    type: 'result',
    id: 'answer',
  })
  await first.until((view) => view.task?.answerSaves.ask === 'saving')
  expect(shownCard(first)).toEqual({
    answers: { speed: ['express'] },
    save: 'saving',
  })
  expect(second.view()).toEqual(first.view())

  saved.resolve({ speed: ['express'] })
  await first.until((view) => !view.task?.answerSaves.ask)
  expect(shownCard(first)).toEqual({
    answers: { speed: ['express'] },
    save: undefined,
  })
  await vi.waitFor(() => expect(second.view()).toEqual(first.view()))
  expect(saves).toHaveLength(1)
})

test.each([
  ['a written answer that says nothing', { written: { speed: '  ' } }],
  [
    'a written answer longer than the chat service takes',
    { written: { speed: 'a'.repeat(2001) } },
  ],
  [
    'more options than a question offers',
    { answers: { speed: Array.from({ length: 21 }, (_, at) => `o${at}`) } },
  ],
  ['a change that names no question', { answers: {} }],
])('a panel is refused %s', async (_what, changes) => {
  const { first, saves } = await asked()
  first.say({
    type: 'command',
    id: 'answer',
    command: {
      kind: 'answer',
      messageId: 'reply',
      toolCallId: 'ask',
      ...changes,
    },
  })
  expect(await answered(first, 'answer')).toEqual({
    type: 'result',
    id: 'answer',
    error: 'That request could not be understood.',
  })
  // As many options as a question may offer are saved.
  const most = Array.from({ length: 20 }, (_, at) => `o${at}`)
  first.say({
    type: 'command',
    id: 'allowed',
    command: {
      kind: 'answer',
      messageId: 'reply',
      toolCallId: 'ask',
      answers: { speed: most },
    },
  })
  expect(await answered(first, 'allowed')).toEqual({
    type: 'result',
    id: 'allowed',
  })
  await vi.waitFor(() => expect(saves).toHaveLength(1))
  expect(saves[0]).toMatchObject({ answers: { speed: most } })
})

test('a draft typed while a task works carries onto another tab panel and stays per chat', async () => {
  const { host, first, run, chat } = await replying()
  first.say({ type: 'draft', text: 'also check the dosage' })

  // The task brings another tab forward, whose panel joins the same chat.
  const second = openedOn(host, chat)
  expect(second.received).toContainEqual({
    type: 'draft',
    text: 'also check the dosage',
  })

  // Continuing to type in the second panel updates the first without echoing
  // back to the second.
  const secondCount = second.received.length
  second.say({ type: 'draft', text: 'also check the dosage and interactions' })
  expect(first.received.at(-1)).toEqual({
    type: 'draft',
    text: 'also check the dosage and interactions',
  })
  expect(second.received).toHaveLength(secondCount)

  // Moving to a new chat clears that panel's composer, and returning restores
  // the chat's draft.
  run.finish()
  await first.until((view) => view.task?.phase === 'completed')
  second.leave()
  const drafts = (panel: typeof first) =>
    panel.received.filter(
      (message): message is Extract<ToPanel, { type: 'draft' }> =>
        message.type === 'draft',
    )
  first.say({ type: 'command', id: 'new', command: { kind: 'new' } })
  expect(await answered(first, 'new')).toEqual({ type: 'result', id: 'new' })
  expect(drafts(first).at(-1)).toEqual({ type: 'draft', text: '' })

  first.say({
    type: 'command',
    id: 'back',
    command: { kind: 'select', id: chat },
  })
  expect(await answered(first, 'back')).toEqual({ type: 'result', id: 'back' })
  expect(drafts(first).at(-1)).toEqual({
    type: 'draft',
    text: 'also check the dosage and interactions',
  })
})

test('a sibling panel whose port throws before onDisconnect fires is dropped without failing the live panel', async () => {
  const { host, opened, first, run, chat } = await replying()
  let dead = false
  const receivedBySecond: ToPanel[] = []
  let saySecond!: (message: unknown) => void
  host.connect({
    postMessage: (message: ToPanel) => {
      if (dead) throw new Error('Attempting to use a disconnected port object')
      receivedBySecond.push(structuredClone(message))
    },
    disconnect: vi.fn(),
    onMessage: {
      addListener: (listener: (message: unknown) => void) => {
        saySecond = listener
      },
    },
    onDisconnect: {
      addListener: () => {},
    },
  } as unknown as chrome.runtime.Port)
  saySecond({ type: 'hello', owner: 'alice', windowId: WINDOW, shown: chat })
  expect(receivedBySecond.some((entry) => entry.type === 'state')).toBe(true)

  // The second panel's port dies in Chromium before onDisconnect runs.
  dead = true
  first.say({ type: 'draft', text: 'still typing in first panel' })
  run.finish()
  const finished = await first.until((view) => view.task?.phase === 'completed')
  expect(finished.error).toBeUndefined()
  expect(finished.task?.error).toBeUndefined()

  // Token requests fall back cleanly to the remaining live panel instead of hanging on the dead one.
  const tokenPromise = opened[0].getToken()
  const tokenId = await vi.waitFor(() => {
    const id = first.asked().at(-1)
    if (!id) throw new Error('Not asked yet')
    return id
  })
  first.say({ type: 'token', id: tokenId, token: 'fresh-token' })
  await expect(tokenPromise).resolves.toBe('fresh-token')
})

test('a stream that drops on close after delivering RUN_FINISHED completes once without resending the turn', async () => {
  const { host, opened } = setup()
  const first = connect(host)
  first.say({ type: 'hello', owner: 'alice', windowId: WINDOW })
  await first.until((view) => !!view.session)
  const { service } = opened[0]
  let turns = 0
  service.events.mockImplementation(async function* (
    path: string,
    turn: Turn,
  ): AsyncGenerator<Frame> {
    if (path === '/v1/threads/turn') turns++
    try {
      yield {
        id: 0,
        event: {
          type: 'RUN_STARTED',
          threadId: turn.threadId,
          runId: 'run-once',
          instance: 'instance',
        },
      }
      yield {
        id: 1,
        event: {
          type: 'TEXT_MESSAGE_CHUNK',
          messageId: 'reply',
          role: 'assistant',
          delta: 'Only once.',
        },
      }
      yield {
        id: 2,
        event: {
          type: 'RUN_FINISHED',
          threadId: turn.threadId,
          runId: 'run-once',
          metadata: {},
        },
      }
    } finally {
      throw new TypeError('network error closing stream after terminal frame')
    }
  })

  first.say({
    type: 'command',
    id: 'send',
    command: send,
  })
  expect(await answered(first, 'send')).toEqual({
    type: 'result',
    id: 'send',
  })
  const finished = await first.until((view) => view.task?.phase === 'completed')
  expect(turns).toBe(1)
  expect(service.events).toHaveBeenCalledOnce()
  expect(finished.task?.error).toBeUndefined()
})
