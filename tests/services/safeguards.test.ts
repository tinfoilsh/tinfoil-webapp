import {
  getSafeguardsSnapshot,
  refreshSafeguards,
  resetSafeguards,
  subscribeSafeguards,
} from '@/services/safeguards'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/services/auth', () => ({
  authTokenManager: {
    getAuthHeaders: vi.fn().mockResolvedValue({ Authorization: 'Bearer t' }),
  },
  AuthTokenUnavailableError: class extends Error {},
}))

vi.mock('@/config', () => ({ API_BASE_URL: 'https://api.test' }))

const SAFEGUARDS_URL = 'https://api.test/api/users/me/safeguard-flags'
const RESPONSE = {
  flags: [
    { id: 'v1', conversation_id: 'chat-a', created_at: '2026-09-16T12:00:00Z' },
    { id: 'v2', conversation_id: 'chat-b', created_at: '2026-09-01T12:00:00Z' },
    { id: 'v3', conversation_id: '', created_at: '2026-08-01T12:00:00Z' },
  ],
  in_window: 1,
  window_hours: 168,
  warn_threshold: 8,
  ban_threshold: 10,
}

function mockSafeguardsResponse(response = RESPONSE) {
  return vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(new Response(JSON.stringify(response)))
}

// A fetch mock whose response the test controls, plus a `called` promise that
// settles only when the code under test actually invokes fetch, so the test
// can order a reset relative to the network call without guessing at awaits.
function deferredFetch() {
  let resolve: (response: Response) => void = () => {}
  let markCalled: () => void = () => {}
  const called = new Promise<void>((r) => {
    markCalled = r
  })
  const response = new Promise<Response>((r) => {
    resolve = r
  })
  const impl = () => {
    markCalled()
    return response
  }
  return { impl, resolve, called }
}

describe('safeguards store', () => {
  beforeEach(() => {
    resetSafeguards()
  })

  it('loads flagged chats and the suspension policy', async () => {
    expect(getSafeguardsSnapshot().policy).toBeNull()
    mockSafeguardsResponse()

    await refreshSafeguards()

    const snapshot = getSafeguardsSnapshot()
    expect(snapshot.status).toBe('ready')
    expect(snapshot.policy).toEqual({
      inWindow: 1,
      windowHours: 168,
      warnThreshold: 8,
      banThreshold: 10,
    })
    expect(snapshot.flaggedChats.map((f) => f.conversationId)).toEqual([
      'chat-a',
      'chat-b',
      '',
    ])
    expect(fetch).toHaveBeenCalledWith(
      SAFEGUARDS_URL,
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer t' }),
      }),
    )
  })

  it('keeps the previous data and marks an error on a failed refresh', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify(RESPONSE)),
    )
    await refreshSafeguards()
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('nope', { status: 500 }),
    )

    await refreshSafeguards()

    const snapshot = getSafeguardsSnapshot()
    expect(snapshot.status).toBe('error')
    expect(snapshot.flaggedChats).toHaveLength(3)
  })

  it('shares one request between concurrent refreshes', async () => {
    const fetchSpy = mockSafeguardsResponse()

    await Promise.all([refreshSafeguards(), refreshSafeguards()])

    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('rejects a response missing policy fields instead of publishing it', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ flags: RESPONSE.flags })),
    )

    await refreshSafeguards()

    const snapshot = getSafeguardsSnapshot()
    expect(snapshot.status).toBe('error')
    expect(snapshot.policy).toBeNull()
    expect(snapshot.flaggedChats).toEqual([])
  })

  it('discards a response that arrives after a reset', async () => {
    const deferred = deferredFetch()
    vi.spyOn(globalThis, 'fetch').mockImplementation(deferred.impl)

    const pending = refreshSafeguards()
    await deferred.called
    resetSafeguards()
    deferred.resolve(new Response(JSON.stringify(RESPONSE)))
    await pending

    expect(getSafeguardsSnapshot().flaggedChats).toEqual([])
    expect(getSafeguardsSnapshot().status).toBe('idle')
  })

  it('lets a refresh started after a reset complete normally', async () => {
    const deferred = deferredFetch()
    vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(deferred.impl)
      .mockResolvedValueOnce(new Response(JSON.stringify(RESPONSE)))

    const first = refreshSafeguards()
    await deferred.called
    resetSafeguards()
    const second = refreshSafeguards()
    deferred.resolve(
      new Response(JSON.stringify({ ...RESPONSE, in_window: 9 })),
    )
    await Promise.all([first, second])

    expect(getSafeguardsSnapshot().status).toBe('ready')
    expect(getSafeguardsSnapshot().policy?.inWindow).toBe(1)
  })

  it('notifies subscribers and clears on reset', async () => {
    mockSafeguardsResponse()
    const listener = vi.fn()
    const unsubscribe = subscribeSafeguards(listener)
    try {
      const refresh = refreshSafeguards()
      expect(listener).toHaveBeenCalledOnce()
      expect(getSafeguardsSnapshot().status).toBe('loading')
      listener.mockClear()
      await refresh
      expect(listener).toHaveBeenCalledOnce()
      expect(getSafeguardsSnapshot().status).toBe('ready')
      listener.mockClear()
      resetSafeguards()
      expect(listener).toHaveBeenCalledOnce()
      expect(getSafeguardsSnapshot().flaggedChats).toEqual([])
      expect(getSafeguardsSnapshot().status).toBe('idle')
      unsubscribe()
      listener.mockClear()
      await refreshSafeguards()
      resetSafeguards()
      expect(listener).not.toHaveBeenCalled()
    } finally {
      unsubscribe()
    }
  })

  it('keeps ready data visible without flashing loading during a background refresh', async () => {
    const deferred = deferredFetch()
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify(RESPONSE)))
      .mockImplementationOnce(deferred.impl)

    await refreshSafeguards()
    expect(getSafeguardsSnapshot().status).toBe('ready')
    expect(getSafeguardsSnapshot().policy?.inWindow).toBe(1)

    const listener = vi.fn()
    const unsubscribe = subscribeSafeguards(listener)
    try {
      const pending = refreshSafeguards({ background: true })
      await deferred.called
      expect(listener).not.toHaveBeenCalled()
      expect(getSafeguardsSnapshot().status).toBe('ready')
      expect(getSafeguardsSnapshot().policy?.inWindow).toBe(1)

      deferred.resolve(
        new Response(JSON.stringify({ ...RESPONSE, in_window: 3 })),
      )
      await pending
      expect(listener).toHaveBeenCalledOnce()
      expect(getSafeguardsSnapshot().status).toBe('ready')
      expect(getSafeguardsSnapshot().policy?.inWindow).toBe(3)
    } finally {
      unsubscribe()
    }
  })
})
