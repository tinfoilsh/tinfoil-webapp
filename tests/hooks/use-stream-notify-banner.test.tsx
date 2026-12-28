import { CONSTANTS } from '@/components/chat/constants'
import { useStreamNotifyBanner } from '@/components/chat/hooks/use-stream-notify-banner'
import { API_BASE_URL } from '@/config'
import { authTokenManager } from '@/services/auth'
import { localSummary } from '@/services/harness/local-threads'
import { getView, publish } from '@/services/harness/runtime'
import { HarnessError } from '@/services/harness/sse'
import type { Frame, Turn } from '@/services/harness/types'
import { useThread } from '@/services/harness/use-thread'
import { revokePushRegistration } from '@/services/notifications/push-notifications'
import { clearReplyTags } from '@/services/notifications/reply-tags'
import { getChatPath } from '@/utils/navigation'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  client,
  fakeTimeouts,
  KEY,
  signIn,
  testSession,
} from '../harness-fixture'
import {
  resetChatStoresAroundEachTest,
  storedThread,
} from '../services/harness/thread-fixture'
import {
  FCM_TOKEN,
  FIREBASE_CONFIG,
  FIREBASE_VAPID_KEY,
  held,
  installPushBrowser,
} from '../services/notifications/push-fixture'
import { storedReplyTags } from '../services/notifications/reply-tags-fixture'

// The deployment's Firebase configuration, which a test may leave a value
// out of.
const deployment = vi.hoisted(() => ({
  firebase: {} as Record<string, string>,
  vapidKey: '',
}))
vi.mock('@/config', async (original) => ({
  ...(await original<typeof import('@/config')>()),
  get FIREBASE_CONFIG() {
    return deployment.firebase
  },
  get FIREBASE_VAPID_KEY() {
    return deployment.vapidKey
  },
}))
vi.mock('firebase/app', () => ({ initializeApp: () => ({ name: 'app' }) }))
vi.mock(
  'firebase/messaging',
  async () => (await import('../services/notifications/push-fixture')).fcm,
)
vi.mock(
  'firebase/installations',
  async () =>
    (await import('../services/notifications/push-fixture'))
      .firebaseInstallations,
)
vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}))

resetChatStoresAroundEachTest()

const DEVICES_URL = `${API_BASE_URL}/api/notifications/devices`
const TAG_PATTERN = /^[A-Za-z0-9_-]{16,64}$/
const DELAY = CONSTANTS.NOTIFY_BANNER_DELAY_MS

interface ChatOptions {
  local?: boolean
  projectId?: string
}

function useChatWithBanner({ local = false, projectId }: ChatOptions) {
  const thread = useThread(null, projectId ?? null, { newChatLocal: local })
  const banner = useStreamNotifyBanner({
    chat: thread.chat,
    run: thread.replyRun,
    notify: thread.notifyWhenDone,
  })
  return { thread, banner }
}

// Each turn starts a run of its own, run-1 then run-2, which ends when the
// test finishes it.
function scriptRuns() {
  const runs: { runId: string; finish: () => void }[] = []
  client.events.mockImplementation(async function* (
    _path: string,
    input: Turn,
  ): AsyncGenerator<Frame> {
    const threadId = input.threadId!
    const runId = `run-${runs.length + 1}`
    const finished = held()
    runs.push({ runId, finish: finished.resolve })
    yield {
      id: 0,
      event: { type: 'RUN_STARTED', threadId, runId, instance: 'instance-1' },
    }
    await finished.promise
    const thread = storedThread(threadId)
    yield {
      id: 1,
      event: {
        type: 'STATE_SNAPSHOT',
        snapshot: {
          thread: localSummary(thread),
          queue: [],
          rateLimit: { kind: null },
        },
      },
    }
    yield {
      id: 2,
      event: {
        type: 'RUN_FINISHED',
        threadId,
        runId,
        metadata: {},
      },
    }
  })
  return runs
}

// The chat service's answer to a request to notify, which a test replaces.
let answerNotify: () => Promise<unknown>
const notifyRequests = () =>
  client.post.mock.calls
    .filter(([path]) => path === '/v1/threads/notify')
    .map(([, input]) => input as { tag: string })

// The control plane's device registrations, as it received them.
function controlplane(status = 204) {
  const requests = vi.fn(async (_url: string, init: RequestInit) => {
    init.signal?.throwIfAborted()
    return new Response(null, { status })
  })
  vi.stubGlobal('fetch', requests)
  return requests
}

type Rendered = { current: ReturnType<typeof useChatWithBanner> }

// Lets the page's pending work run until a condition holds, without moving
// the faked timeouts on.
async function settled(condition: () => boolean) {
  for (let turn = 0; turn < 500 && !condition(); turn++)
    await act(() => new Promise<void>((resolve) => setImmediate(resolve)))
  expect(condition()).toBe(true)
}

// Opens a new chat for an account and lets a test stream replies in it.
// Timeouts are faked from here on, so the banner's waits pass when told.
async function openChat({
  userId = 'alice' as string | null,
  profile = {},
  session = testSession,
  ...chat
}: ChatOptions & {
  userId?: string | null
  profile?: Record<string, unknown>
  session?: typeof testSession
} = {}) {
  signIn({ userId, cloud: !!userId, profile, session })
  if (userId) authTokenManager.initialize(async () => `${userId}-token`)
  answerNotify = async () => ({})
  client.post.mockImplementation(async (path: string, input) => {
    if (path === '/v1/threads/notify') return answerNotify()
    if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
    if (path === '/v1/profile/update')
      return { ...(input as { patch: object }).patch }
    throw new Error(`Unexpected ${path}`)
  })
  const runs = scriptRuns()
  const { result } = renderHook(() => useChatWithBanner(chat))
  await waitFor(() => expect(result.current.thread.loadingChats).toBe(false))
  fakeTimeouts()
  const ask = async () => {
    const before = runs.length
    act(() => {
      void result.current.thread.send({ content: 'Why?' })
    })
    await settled(
      () => runs.length > before && !!result.current.thread.replyRun,
    )
    return runs[before]
  }
  const finish = async (run: { finish: () => void }) => {
    run.finish()
    await settled(() => !result.current.thread.running)
  }
  return { result, ask, finish }
}

const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms))
const stateOf = (result: Rendered) => result.current.banner.bannerState

// Clicks Notify and waits for the banner to say how it went.
async function clickNotify(result: Rendered) {
  act(() => result.current.banner.requestNotification())
  await settled(() => stateOf(result) !== 'enabling')
}

beforeEach(() => {
  deployment.firebase = { ...FIREBASE_CONFIG }
  deployment.vapidKey = FIREBASE_VAPID_KEY
})

afterEach(async () => {
  vi.useRealTimers()
  await revokePushRegistration()
  await clearReplyTags()
  authTokenManager.reset()
})

describe('the offer to be notified of a reply', () => {
  it('shows once the reply has streamed for the delay', async () => {
    installPushBrowser()
    const { result, ask } = await openChat()
    expect(stateOf(result)).toBe('hidden')

    await ask()
    pass(DELAY - 1)
    expect(stateOf(result)).toBe('hidden')

    pass(1)
    expect(stateOf(result)).toBe('offer')
  })

  it('is never made to a visitor without an account', async () => {
    installPushBrowser()
    const { result, ask } = await openChat({ userId: null })

    await ask()
    pass(DELAY * 2)

    expect(stateOf(result)).toBe('hidden')
  })

  it.each(Object.keys(FIREBASE_CONFIG))(
    'is never made by a deployment configured without %s',
    async (missing) => {
      installPushBrowser()
      deployment.firebase[missing] = ''
      const { result, ask } = await openChat()

      await ask()
      pass(DELAY * 2)

      expect(stateOf(result)).toBe('hidden')
    },
  )

  it('is never made by a deployment configured without a Web Push key', async () => {
    installPushBrowser()
    deployment.vapidKey = ''
    const { result, ask } = await openChat()

    await ask()
    pass(DELAY * 2)

    expect(stateOf(result)).toBe('hidden')
  })

  it('is never made where notifications are blocked', async () => {
    installPushBrowser({ permission: 'denied' })
    const { result, ask } = await openChat()

    await ask()
    pass(DELAY * 2)

    expect(stateOf(result)).toBe('hidden')
  })

  it('is never made in a browser without push', async () => {
    const { result, ask } = await openChat()

    await ask()
    pass(DELAY * 2)

    expect(stateOf(result)).toBe('hidden')
  })

  it('is never made in a temporary chat', async () => {
    installPushBrowser()
    const { result, ask } = await openChat()
    act(() => result.current.thread.setTemporary(true))

    await ask()
    pass(DELAY * 2)

    expect(stateOf(result)).toBe('hidden')
  })

  // The chat service keeps a finished reply of a chat on this device for
  // only half an hour, so a notification opened later would find none.
  it('is never made in a chat kept on this device', async () => {
    installPushBrowser()
    const { result, ask } = await openChat({ local: true })
    expect(result.current.thread.chat.isLocalOnly).toBe(true)

    await ask()
    pass(DELAY * 2)

    expect(stateOf(result)).toBe('hidden')
  })

  it('stays dismissed for its run, and is made again for the next', async () => {
    installPushBrowser()
    const { result, ask, finish } = await openChat()
    const first = await ask()
    pass(DELAY)
    expect(stateOf(result)).toBe('offer')

    act(() => result.current.banner.dismissBanner())
    pass(DELAY * 2)
    expect(stateOf(result)).toBe('hidden')

    await finish(first)
    await ask()
    pass(DELAY - 1)
    expect(stateOf(result)).toBe('hidden')
    pass(1)
    expect(stateOf(result)).toBe('offer')
  })

  it('goes when its run ends', async () => {
    installPushBrowser()
    const { result, ask, finish } = await openChat()
    const run = await ask()
    pass(DELAY)
    expect(stateOf(result)).toBe('offer')

    await finish(run)

    expect(stateOf(result)).toBe('hidden')
  })

  it('goes when the view moves to another chat', async () => {
    installPushBrowser()
    const { result, ask } = await openChat()
    await ask()
    pass(DELAY)
    expect(stateOf(result)).toBe('offer')

    act(() => result.current.thread.newChat())

    expect(stateOf(result)).toBe('hidden')
  })
})

describe('accepting the offer', () => {
  it.each([
    ['a chat the chat service stores', {}],
    ['a chat in a project', { projectId: 'project-1' }],
  ] as const)(
    'asks about the run of %s and records the chat’s own address under the tag',
    async (_name, chat) => {
      const browser = installPushBrowser()
      const requests = controlplane()
      const { result, ask } = await openChat(chat)
      const run = await ask()
      const threadId = result.current.thread.chat.id
      pass(DELAY)

      act(() => result.current.banner.requestNotification())
      // The prompt opens within the click, before anything else is done.
      expect(browser.requestPermission).toHaveBeenCalledOnce()
      expect(browser.serviceWorker.register).not.toHaveBeenCalled()
      expect(stateOf(result)).toBe('enabling')
      await settled(() => stateOf(result) !== 'enabling')

      expect(stateOf(result)).toBe('confirmed')
      expect(
        requests.mock.calls.map(([url, init]) => [
          url,
          init.method,
          (init.headers as Record<string, string>).Authorization,
          init.body,
        ]),
      ).toEqual([
        [
          DEVICES_URL,
          'POST',
          'Bearer alice-token',
          JSON.stringify({ token: FCM_TOKEN, kind: 'fid' }),
        ],
      ])
      const [{ tag }] = notifyRequests()
      expect(tag).toMatch(TAG_PATTERN)
      expect(notifyRequests()).toStrictEqual([
        { key: KEY, threadId, runId: run.runId, tag, device: FCM_TOKEN },
      ])
      expect(await storedReplyTags()).toEqual([
        {
          tag,
          path: getChatPath(threadId, {
            projectId: 'projectId' in chat ? chat.projectId : undefined,
          }),
          expiresAt: expect.any(Number),
        },
      ])
    },
  )

  it('confirms for a while, then leaves the run without an offer', async () => {
    installPushBrowser()
    controlplane()
    const { result, ask } = await openChat()
    await ask()
    pass(DELAY)
    await clickNotify(result)
    expect(stateOf(result)).toBe('confirmed')

    pass(CONSTANTS.NOTIFY_BANNER_CONFIRMATION_MS - 1)
    expect(stateOf(result)).toBe('confirmed')
    pass(1)
    expect(stateOf(result)).toBe('hidden')

    pass(DELAY * 2)
    expect(stateOf(result)).toBe('hidden')
  })

  it('stays dismissed when the user closes it before the setup ends', async () => {
    installPushBrowser()
    const answer = held<Response>()
    const requests = vi.fn((_url: string, _init: RequestInit) => answer.promise)
    vi.stubGlobal('fetch', requests)
    const { result, ask } = await openChat()
    await ask()
    pass(DELAY)
    act(() => result.current.banner.requestNotification())
    await settled(() => requests.mock.calls.length === 1)
    expect(stateOf(result)).toBe('enabling')

    act(() => result.current.banner.dismissBanner())
    expect(stateOf(result)).toBe('hidden')
    answer.resolve(new Response(null, { status: 204 }))
    // The chat service's answer ends the setup within the same turn.
    await settled(() => notifyRequests().length === 1)
    await act(() => new Promise<void>((resolve) => setImmediate(resolve)))

    expect(stateOf(result)).toBe('hidden')
  })

  it('refreshes the device registration and uses a separate tag for a later run', async () => {
    installPushBrowser()
    const requests = controlplane()
    const { result, ask, finish } = await openChat()
    const first = await ask()
    pass(DELAY)
    await clickNotify(result)
    await finish(first)

    const second = await ask()
    pass(DELAY)
    expect(stateOf(result)).toBe('offer')
    await clickNotify(result)

    expect(stateOf(result)).toBe('confirmed')
    expect(requests).toHaveBeenCalledTimes(2)
    const asked = notifyRequests()
    expect(asked).toEqual([
      expect.objectContaining({ runId: first.runId }),
      expect.objectContaining({ runId: second.runId }),
    ])
    expect(asked[1].tag).not.toBe(asked[0].tag)
  })

  it('says so when the browser could not be registered, and asks the chat service nothing', async () => {
    installPushBrowser()
    controlplane(503)
    const { result, ask } = await openChat()
    await ask()
    pass(DELAY)

    await clickNotify(result)

    expect(stateOf(result)).toBe('failed')
    expect(notifyRequests()).toEqual([])
    expect(await storedReplyTags()).toEqual([])
  })

  it('says so when permission is refused, though notifications are blocked from then on', async () => {
    installPushBrowser({ answer: 'denied' })
    const requests = controlplane()
    const { result, ask } = await openChat()
    await ask()
    pass(DELAY)

    await clickNotify(result)

    expect(stateOf(result)).toBe('failed')
    expect(requests).not.toHaveBeenCalled()
  })

  it('closes without a failure when the run is already ending', async () => {
    installPushBrowser()
    controlplane()
    const { result, ask } = await openChat()
    await ask()
    pass(DELAY)
    answerNotify = async () => {
      throw new HarnessError(
        { code: 'RUN_IN_FLIGHT', action: 'reload', message: 'Ending.' },
        409,
      )
    }

    act(() => result.current.banner.requestNotification())
    await settled(() => stateOf(result) !== 'enabling')

    expect(stateOf(result)).toBe('hidden')
    expect(notifyRequests()).toHaveLength(1)
    expect(await storedReplyTags()).toEqual([])
  })
})

// A session from a harness that keeps always being notified with the profile.
const alwaysNotifySession = {
  ...testSession,
  features: { ...testSession.features, alwaysNotify: true },
}

describe('the offer to always be notified once a reply will be', () => {
  const profileUpdates = () =>
    client.post.mock.calls
      .filter(([path]) => path === '/v1/profile/update')
      .map(([, input]) => input)

  it('stays until answered, then turns the setting on and confirms for a while', async () => {
    const browser = installPushBrowser()
    controlplane()
    const { result, ask, finish } = await openChat({
      session: alwaysNotifySession,
    })
    const first = await ask()
    pass(DELAY)
    await clickNotify(result)
    expect(stateOf(result)).toBe('offerAlways')
    pass(CONSTANTS.NOTIFY_BANNER_CONFIRMATION_MS * 2)
    expect(stateOf(result)).toBe('offerAlways')

    act(() => result.current.banner.enableAlwaysNotify())

    expect(stateOf(result)).toBe('confirmed')
    await settled(() => profileUpdates().length === 1)
    expect(profileUpdates()).toStrictEqual([
      { key: KEY, patch: { alwaysNotifyEnabled: true } },
    ])
    expect(getView().profile.alwaysNotifyEnabled).toBe(true)
    // Notify already had this browser allowed to show notifications.
    expect(browser.requestPermission).toHaveBeenCalledOnce()
    pass(CONSTANTS.NOTIFY_BANNER_CONFIRMATION_MS - 1)
    expect(stateOf(result)).toBe('confirmed')
    pass(1)
    expect(stateOf(result)).toBe('hidden')

    // The next run is set up without an offer.
    await finish(first)
    const second = await ask()
    pass(DELAY)
    await settled(() => notifyRequests().length === 2)
    expect(notifyRequests()[1]).toEqual(
      expect.objectContaining({ runId: second.runId, device: FCM_TOKEN }),
    )
    expect(stateOf(result)).toBe('hidden')
  })

  it.each([
    ['a harness that cannot keep the setting', {}],
    [
      'an account that always asks already',
      {
        session: alwaysNotifySession,
        profile: { alwaysNotifyEnabled: true },
      },
    ],
  ])('is not made by %s', async (_name, account) => {
    // A browser that has not yet allowed notifications is offered Notify
    // even where the account always asks.
    installPushBrowser()
    controlplane()
    const { result, ask } = await openChat(account)
    await ask()
    pass(DELAY)
    expect(stateOf(result)).toBe('offer')

    await clickNotify(result)

    expect(stateOf(result)).toBe('confirmed')
    pass(CONSTANTS.NOTIFY_BANNER_CONFIRMATION_MS)
    expect(stateOf(result)).toBe('hidden')
    expect(profileUpdates()).toEqual([])
  })
})

describe('an account that always asks to be notified', () => {
  const alwaysNotify = {
    profile: { alwaysNotifyEnabled: true },
    session: alwaysNotifySession,
  }

  it('has this browser notified of each run once it has waited, without an offer or a prompt', async () => {
    const browser = installPushBrowser({ permission: 'granted' })
    const requests = controlplane()
    const { result, ask, finish } = await openChat(alwaysNotify)
    const first = await ask()
    const threadId = result.current.thread.chat.id
    pass(DELAY - 1)
    expect(notifyRequests()).toEqual([])

    pass(1)
    await settled(() => notifyRequests().length === 1)
    expect(stateOf(result)).toBe('hidden')
    expect(browser.requestPermission).not.toHaveBeenCalled()
    expect(requests).toHaveBeenCalledOnce()
    const [{ tag }] = notifyRequests()
    expect(notifyRequests()).toStrictEqual([
      { key: KEY, threadId, runId: first.runId, tag, device: FCM_TOKEN },
    ])
    expect(await storedReplyTags()).toEqual([
      { tag, path: getChatPath(threadId), expiresAt: expect.any(Number) },
    ])

    pass(DELAY * 2)
    expect(notifyRequests()).toHaveLength(1)
    await finish(first)
    const second = await ask()
    pass(DELAY)
    await settled(() => notifyRequests().length === 2)
    expect(requests).toHaveBeenCalledTimes(2)
    expect(notifyRequests()[1]).toEqual(
      expect.objectContaining({ runId: second.runId, device: FCM_TOKEN }),
    )
    expect(stateOf(result)).toBe('hidden')
  })

  it('says so when this browser could not be set up, then leaves the run', async () => {
    installPushBrowser({ permission: 'granted' })
    controlplane(503)
    const { result, ask } = await openChat(alwaysNotify)
    await ask()

    pass(DELAY)
    await settled(() => stateOf(result) !== 'hidden')

    expect(stateOf(result)).toBe('failed')
    expect(notifyRequests()).toEqual([])
    pass(CONSTANTS.NOTIFY_BANNER_CONFIRMATION_MS)
    expect(stateOf(result)).toBe('hidden')
  })

  // A run offered before the switch was turned on keeps its offer, which is
  // all that can still set it up.
  it('leaves the offer of a run made before the switch was turned on', async () => {
    installPushBrowser({ permission: 'granted' })
    controlplane()
    const { result, ask } = await openChat({ session: alwaysNotify.session })
    await ask()
    pass(DELAY)
    expect(stateOf(result)).toBe('offer')

    act(() => publish({ profile: { alwaysNotifyEnabled: true } }))
    pass(DELAY * 2)

    expect(stateOf(result)).toBe('offer')
    expect(notifyRequests()).toEqual([])
  })

  // A harness that cannot keep the setting does not offer the switch that
  // would turn it off, so a setting left on is not followed there.
  it('is offered as any other by a harness that cannot keep the setting', async () => {
    installPushBrowser({ permission: 'granted' })
    controlplane()
    const { result, ask } = await openChat({ profile: alwaysNotify.profile })
    await ask()

    pass(DELAY)

    expect(stateOf(result)).toBe('offer')
    expect(notifyRequests()).toEqual([])
  })

  // Only a click can ask for permission, so a browser that has not given it
  // is offered as any other.
  it('is offered in a browser that has not yet allowed notifications', async () => {
    installPushBrowser()
    controlplane()
    const { result, ask } = await openChat(alwaysNotify)
    await ask()

    pass(DELAY)

    expect(stateOf(result)).toBe('offer')
    expect(notifyRequests()).toEqual([])
  })
})
