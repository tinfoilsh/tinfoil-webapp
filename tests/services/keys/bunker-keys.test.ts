import { ROUTES } from '@/services/harness/protocol'
import { HarnessError } from '@/services/harness/sse'
import type { BunkerKeys, Session } from '@/services/harness/types'
import {
  BUNKER_FIRST_WAIT_MS,
  BUNKER_RETRY_MS,
  BUNKER_TURN_WAIT_MS,
} from '@/services/keys/bunker-keys'
import { logError } from '@/utils/error-handling'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { client, KEY, signIn, testSession } from '../../harness-fixture'

vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}))

const BUNKER_SESSION: Session = {
  ...testSession,
  features: { ...testSession.features, bunker: true },
}
const base64 = (byte: number) =>
  btoa(String.fromCharCode(...Array(32).fill(byte)))
// Keys another device registered first.
const STORED: BunkerKeys = { owner: base64(1), workspace: base64(2) }
const OTHER: BunkerKeys = { owner: base64(3), workspace: base64(4) }

const BUNKER_ROUTES: string[] = [ROUTES.bunkerKeysCurrent, ROUTES.bunkerEnsure]

// What the harness was sent on its Bunker routes, in order.
const bunkerCalls = () =>
  client.post.mock.calls
    .filter(([path]) => BUNKER_ROUTES.includes(path))
    .map(([path, body]) => [path, body])

const decodedLength = (value: string) => atob(value).length

const mismatch = () =>
  new HarnessError(
    {
      code: 'BUNKER_KEY_MISMATCH',
      action: 'unlock',
      message: 'Not the stored keys.',
    },
    409,
  )

// Answers the session, the profile and the Bunker routes like a harness
// whose Bunker stores the keys it is first ensured with: `current` reads the
// stored keys, and `ensure` stores the keys it is sent when there are none
// and refuses keys that are not the stored ones. `ensure` may be replaced.
function harness({
  stored = null as BunkerKeys | null,
  ensure,
  session = BUNKER_SESSION,
}: {
  stored?: BunkerKeys | null
  ensure?: (body: { bunkerKeys: BunkerKeys }) => unknown
  session?: Session
} = {}) {
  const state = { stored }
  client.post.mockImplementation(async (path: string, body: any) => {
    switch (path) {
      case ROUTES.session:
        return structuredClone(session)
      case ROUTES.profileGet:
        return {}
      case ROUTES.bunkerKeysCurrent:
        return { bunkerKeys: state.stored }
      case ROUTES.bunkerEnsure:
        if (ensure) return ensure(body)
        state.stored ??= body.bunkerKeys
        if (
          state.stored!.owner !== body.bunkerKeys.owner ||
          state.stored!.workspace !== body.bunkerKeys.workspace
        )
          throw mismatch()
        return { status: 'starting' }
      default:
        throw new Error(`Unexpected ${path}`)
    }
  })
  return state
}

const ensured = () =>
  vi.waitFor(() =>
    expect(bunkerCalls().map(([path]) => path)).toContain(ROUTES.bunkerEnsure),
  )

const sentKeys = (index: number) =>
  (bunkerCalls()[index][1] as { bunkerKeys: BunkerKeys }).bunkerKeys

afterEach(() => {
  vi.mocked(logError).mockClear()
})

describe('Bunker keys', () => {
  it('are generated, and the Bunker ensured with them', async () => {
    const api = signIn({ cloud: true, session: BUNKER_SESSION })
    harness()

    await api.refreshProfile()
    await ensured()

    const generated = sentKeys(1)
    expect(bunkerCalls()).toEqual([
      [ROUTES.bunkerKeysCurrent, { key: KEY }],
      [ROUTES.bunkerEnsure, { key: KEY, bunkerKeys: generated }],
    ])
    expect(decodedLength(generated.owner)).toBe(32)
    expect(decodedLength(generated.workspace)).toBe(32)
    expect(generated.owner).not.toBe(generated.workspace)
    expect(await api.bunkerKeys()).toEqual(generated)
    // Nothing of them is kept on the device.
    expect(JSON.stringify(localStorage)).not.toContain(generated.owner)
  })

  it('are fetched on another device, which generates none', async () => {
    const api = signIn({ cloud: true, session: BUNKER_SESSION })
    harness({ stored: STORED })

    await api.refreshProfile()

    expect(await api.bunkerKeys()).toEqual(STORED)
    expect(bunkerCalls()).toEqual([
      [ROUTES.bunkerKeysCurrent, { key: KEY }],
      [ROUTES.bunkerEnsure, { key: KEY, bunkerKeys: STORED }],
    ])
  })

  it('that another device beat to the Bunker are dropped for the stored keys', async () => {
    const api = signIn({ cloud: true, session: BUNKER_SESSION })
    // The harness stores no keys when first asked; another device's ensure
    // stores its keys before this one's arrives.
    const state = harness()
    const scripted = client.post.getMockImplementation()!
    let raced = false
    client.post.mockImplementation(async (path: string, body: unknown) => {
      if (path === ROUTES.bunkerEnsure && !raced) {
        raced = true
        state.stored = STORED
      }
      return scripted(path, body)
    })

    await api.refreshProfile()
    expect(await api.bunkerKeys()).toEqual(STORED)

    const first = sentKeys(1)
    expect(first).not.toEqual(STORED)
    expect(bunkerCalls()).toEqual([
      [ROUTES.bunkerKeysCurrent, { key: KEY }],
      [ROUTES.bunkerEnsure, { key: KEY, bunkerKeys: first }],
      [ROUTES.bunkerKeysCurrent, { key: KEY }],
      [ROUTES.bunkerEnsure, { key: KEY, bunkerKeys: STORED }],
    ])
  })

  it('are refused at most twice, and then not used', async () => {
    const api = signIn({ cloud: true, session: BUNKER_SESSION })
    harness({
      stored: STORED,
      ensure: () => {
        throw mismatch()
      },
    })

    expect(await api.bunkerKeys()).toBeUndefined()

    expect(bunkerCalls()).toEqual([
      [ROUTES.bunkerKeysCurrent, { key: KEY }],
      [ROUTES.bunkerEnsure, { key: KEY, bunkerKeys: STORED }],
      [ROUTES.bunkerKeysCurrent, { key: KEY }],
      [ROUTES.bunkerEnsure, { key: KEY, bunkerKeys: STORED }],
    ])
    expect(logError).toHaveBeenCalled()
  })

  it('are not used within a minute of a failed check, and the turn after it waits for the retry', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const api = signIn({ cloud: true, session: BUNKER_SESSION })
      let unavailable = true
      harness({
        stored: STORED,
        ensure: () => {
          if (unavailable)
            throw new HarnessError(
              {
                code: 'BUNKER_UNAVAILABLE',
                action: 'retry',
                message: 'The Bunker could not be reached.',
              },
              503,
            )
          return { status: 'running' }
        },
      })

      await api.refreshProfile()
      await vi.waitFor(() => expect(logError).toHaveBeenCalled())
      expect(bunkerCalls()).toHaveLength(2)

      // Within the minute, turns go without the keys and nothing is asked.
      unavailable = false
      vi.advanceTimersByTime(BUNKER_RETRY_MS / 2)
      expect(await api.bunkerKeys()).toBeUndefined()
      await api.refreshProfile()
      expect(bunkerCalls()).toHaveLength(2)

      // After it, the next turn retries the check and carries its keys.
      vi.advanceTimersByTime(BUNKER_RETRY_MS / 2)
      expect(await api.bunkerKeys()).toEqual(STORED)
      expect(bunkerCalls()).toHaveLength(4)
    } finally {
      vi.useRealTimers()
    }
  })

  it('are never used before the harness accepts them', async () => {
    const api = signIn({ cloud: true, session: BUNKER_SESSION })
    let answer!: () => void
    const accepted = new Promise<void>((resolve) => {
      answer = resolve
    })
    harness({
      ensure: async () => {
        await accepted
        return { status: 'starting' }
      },
    })

    let used: unknown = 'unsettled'
    const using = api.bunkerKeys().then((keys) => (used = keys))
    await vi.waitFor(() => expect(bunkerCalls()).toHaveLength(2))
    expect(used).toBe('unsettled')
    answer()

    expect(await using).toEqual(sentKeys(1))
  })

  // Holds the Bunker's ensure until `answer` is called.
  function heldEnsure() {
    const held = { answer: () => {}, fail: () => {} }
    return {
      held,
      ensure: () =>
        new Promise((resolve, reject) => {
          held.answer = () => resolve({ status: 'starting' })
          held.fail = () => reject(new Error('Unreachable'))
        }),
    }
  }

  // Asks for a turn's keys, and says whether the turn is still held.
  function turn(api: ReturnType<typeof signIn>) {
    let settled = false
    const keys = api.bunkerKeys().finally(() => {
      settled = true
    })
    return { keys, held: () => !settled }
  }

  it('hold the first turn after unlock for the first check at most eight seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const api = signIn({ cloud: true, session: BUNKER_SESSION })
      const { held, ensure } = heldEnsure()
      harness({ ensure })

      const first = turn(api)
      await vi.advanceTimersByTimeAsync(BUNKER_FIRST_WAIT_MS - 1)
      expect(first.held()).toBe(true)
      await vi.advanceTimersByTimeAsync(1)
      expect(await first.keys).toBeUndefined()

      // The check goes on, and later turns carry the keys it accepts.
      held.answer()
      await vi.advanceTimersByTimeAsync(0)
      expect(await api.bunkerKeys()).toEqual(sentKeys(1))
    } finally {
      vi.useRealTimers()
    }
  })

  it('hold the turn that retries a failed check at most three seconds', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    try {
      const api = signIn({ cloud: true, session: BUNKER_SESSION })
      let { held, ensure } = heldEnsure()
      harness({ stored: STORED, ensure: () => ensure() })

      const first = turn(api)
      await vi.advanceTimersByTimeAsync(0)
      held.fail()
      expect(await first.keys).toBeUndefined()
      expect(logError).toHaveBeenCalledOnce()

      ;({ held, ensure } = heldEnsure())
      await vi.advanceTimersByTimeAsync(BUNKER_RETRY_MS)
      const retry = turn(api)
      await vi.advanceTimersByTimeAsync(BUNKER_TURN_WAIT_MS - 1)
      expect(retry.held()).toBe(true)
      expect(bunkerCalls()).toHaveLength(4)
      await vi.advanceTimersByTimeAsync(1)
      expect(await retry.keys).toBeUndefined()

      held.answer()
      await vi.advanceTimersByTimeAsync(0)
      expect(await api.bunkerKeys()).toEqual(STORED)
    } finally {
      vi.useRealTimers()
    }
  })

  it('ensure the Bunker once for each unlocked content key', async () => {
    const api = signIn({ cloud: true, session: BUNKER_SESSION })
    harness({ stored: STORED })

    await api.refreshProfile()
    await ensured()
    await api.refreshProfile({ background: true })
    await api.refreshProfile()
    await api.bunkerKeys()

    expect(
      bunkerCalls().filter(([path]) => path === ROUTES.bunkerEnsure),
    ).toHaveLength(1)
  })

  it('are forgotten when the content key changes, as when the account starts fresh, and new ones made', async () => {
    const api = signIn({ cloud: true, session: BUNKER_SESSION })
    harness({ stored: STORED })
    await api.refreshProfile()
    expect(await api.bunkerKeys()).toEqual(STORED)

    // Starting fresh removes the Bunker and its stored keys, and changes
    // the content key.
    client.post.mockClear()
    harness()
    api.invalidateKey()
    await api.refreshProfile()

    const fresh = await api.bunkerKeys()
    expect(fresh).toEqual(sentKeys(1))
    expect(fresh).not.toEqual(STORED)
    expect(bunkerCalls()).toEqual([
      [ROUTES.bunkerKeysCurrent, { key: KEY }],
      [ROUTES.bunkerEnsure, { key: KEY, bunkerKeys: fresh }],
    ])
  })

  it('accepted under a content key that changed meanwhile are not used', async () => {
    const api = signIn({ cloud: true, session: BUNKER_SESSION })
    const { held, ensure } = heldEnsure()
    harness({ stored: STORED, ensure })
    await api.refreshProfile()
    await ensured()

    api.invalidateKey()
    harness()
    held.answer()
    await api.refreshProfile()

    const fresh = await api.bunkerKeys()
    expect(fresh).not.toEqual(STORED)
    expect(fresh).toEqual(sentKeys(3))
  })

  it('read under a content key that changed meanwhile are not ensured', async () => {
    const api = signIn({ cloud: true, session: BUNKER_SESSION })
    harness({ stored: STORED })
    const answer = client.post.getMockImplementation()!
    let read = () => {}
    client.post.mockImplementationOnce(async (path: string, body: any) => {
      if (path !== ROUTES.bunkerKeysCurrent) return answer(path, body)
      await new Promise<void>((resolve) => (read = resolve))
      return { bunkerKeys: STORED }
    })
    void api.bunkerKeys()
    await vi.waitFor(() => expect(bunkerCalls()).toHaveLength(1))

    // The read answers once the new content key is unlocked.
    api.invalidateKey()
    harness()
    await api.refreshProfile()
    const fresh = await api.bunkerKeys()
    read()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(fresh).not.toEqual(STORED)
    const ensuredWith = bunkerCalls()
      .filter(([path]) => path === ROUTES.bunkerEnsure)
      .map(([, body]) => (body as { bunkerKeys: BunkerKeys }).bunkerKeys)
    expect(ensuredWith).toEqual([fresh])
  })

  it.each([
    ['the session does not offer Bunkers', true, testSession],
    ['the account has no cloud sync', false, BUNKER_SESSION],
  ])('are neither made nor sent while %s', async (_name, cloud, session) => {
    const api = signIn({ cloud, session })
    harness({ session })

    await api.refreshProfile()

    expect(await api.bunkerKeys()).toBeUndefined()
    expect(bunkerCalls()).toEqual([])
  })
})
