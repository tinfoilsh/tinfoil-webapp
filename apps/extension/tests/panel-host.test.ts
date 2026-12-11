import type { HarnessClient } from '@tinfoil/chat-client/client'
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
import { TaskController } from '../src/controller'
import type { ToPanel, View } from '../src/messages'
import { PanelHost } from '../src/panel-host'
import { TaskStore } from '../src/storage'

const MODEL = 'gpt-oss-120b'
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

// A worker's host, with the chats it opened: whose they are, the chat
// service they talk to, and how they ask for a sign-in.
function setup() {
  const store = new TaskStore(crypto.randomUUID())
  const opened: {
    owner: string
    service: FakeClient & { dispose: ReturnType<typeof vi.fn> }
    getToken: (options?: { skipCache?: boolean }) => Promise<string | null>
  }[] = []
  const shared: Pick<View, 'session' | 'verified'>[] = []
  const controllers: TaskController[] = []
  const host = new PanelHost(
    (owner, getToken, publish) => {
      const session: Session = {
        ...testSession,
        user: { id: owner, anonymous: false },
        features: { ...testSession.features, browserTools: true },
        models: [{ ...testSession.models[1], id: MODEL }],
      }
      signIn({ userId: owner, session })
      const service = Object.assign(client, { dispose: vi.fn() })
      const controller = new TaskController(
        service as unknown as HarnessClient,
        owner,
        store,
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
        },
        () => ({
          execute: async () => ({ text: 'Saved' }),
          describe: async () => 'Click Save',
          dispose: async () => {},
        }),
      )
      opened.push({ owner, service, getToken })
      controllers.push(controller)
      return controller
    },
    (view) => shared.push(view),
  )
  close.push(async () => {
    for (const controller of controllers) await controller.dispose()
    await store.close()
  })
  return { host, opened, shared }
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

// A panel of an account's whose chats are open and replying.
async function replying() {
  const { host, opened, shared } = setup()
  const first = connect(host)
  first.say({ type: 'hello', owner: 'alice' })
  await first.until((view) => !!view.session)
  const run = heldRun(opened[0].service)
  first.say({ type: 'command', id: 'send', command: send })
  await first.until((view) => view.task?.phase === 'running' && !!run.turn)
  return { host, opened, shared, first, run }
}

test('a second panel of an account shows the chats its first has open, and the reply under way goes on in both', async () => {
  const { host, opened, first, run } = await replying()
  const second = connect(host)
  second.say({ type: 'hello', owner: 'alice' })
  await second.until((view) => view.task?.phase === 'running')
  await vi.waitFor(() => expect(second.view()).toEqual(first.view()))
  expect(opened.map(({ owner }) => owner)).toEqual(['alice'])
  expect(first.received).not.toContainEqual({ type: 'replaced' })
  expect(first.disconnect).not.toHaveBeenCalled()

  run.finish()
  const done = await second.until((view) => view.task?.phase === 'completed')
  expect(done.task?.error).toBeUndefined()
  await vi.waitFor(() => expect(first.view()).toEqual(second.view()))

  // A panel that joins chats at rest is shown them without waiting for them
  // to change.
  const third = connect(host)
  third.say({ type: 'hello', owner: 'alice' })
  expect(third.view()?.task?.phase).toBe('completed')
  expect(third.view()).toEqual(second.view())
})

test('what one panel asks of the chats shows in the others', async () => {
  const { host, first } = await replying()
  const second = connect(host)
  second.say({ type: 'hello', owner: 'alice' })
  await second.until((view) => view.task?.phase === 'running')
  second.say({ type: 'command', id: 'stop', command: { kind: 'stop' } })
  await first.until((view) => view.task?.phase === 'interrupted')
  await vi.waitFor(() =>
    expect(second.received).toContainEqual({ type: 'result', id: 'stop' }),
  )
  expect(second.view()?.task?.phase).toBe('interrupted')
  expect(second.view()).toEqual(first.view())
})

test('chats stay open, and their reply goes on, until the last of their panels closes', async () => {
  const { host, opened, shared, first, run } = await replying()
  const second = connect(host)
  second.say({ type: 'hello', owner: 'alice' })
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
  third.say({ type: 'hello', owner: 'alice' })
  await third.until((view) => !!view.session)
  expect(opened.map(({ owner }) => owner)).toEqual(['alice', 'alice'])
})

test('a sign-in is asked of the panel last heard from, and of another when that one leaves without answering', async () => {
  const { host, opened } = setup()
  const first = connect(host)
  first.say({ type: 'hello', owner: 'alice' })
  const second = connect(host)
  second.say({ type: 'hello', owner: 'alice' })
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
  const { host, opened, first } = await replying()
  const second = connect(host)
  second.say({ type: 'hello', owner: 'alice' })
  await second.until((view) => view.task?.phase === 'running')

  const other = connect(host)
  other.say({ type: 'hello', owner: 'bob' })
  const shown = await other.until((view) => !!view.session)
  expect(shown.session?.user.id).toBe('bob')
  expect(shown.task).toBeUndefined()
  expect(opened.map(({ owner }) => owner)).toEqual(['alice', 'bob'])
  expect(opened[0].service.dispose).toHaveBeenCalled()
  for (const panel of [first, second]) {
    expect(panel.received.at(-1)).toEqual({ type: 'replaced' })
    expect(panel.disconnect).toHaveBeenCalled()
  }
  expect(other.received).not.toContainEqual({ type: 'replaced' })
})
