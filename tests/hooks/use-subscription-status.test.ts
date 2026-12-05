import { AUTH_ACTIVE_USER_CHANGED_EVENT } from '@/constants/auth-events'
import {
  AUTH_ACTIVE_USER_ID,
  SETTINGS_CACHED_SUBSCRIPTION_STATUS,
} from '@/constants/storage-keys'
import {
  hasActiveSubscription,
  readCachedSubscriptionStatus,
  useSubscriptionStatus,
} from '@/hooks/use-subscription-status'
import { enterWorkspace } from '@/services/workspaces'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const clerkState = vi.hoisted(() => ({
  isLoaded: false,
  user: null as null | { id: string; publicMetadata: Record<string, unknown> },
}))

vi.mock('@clerk/react', () => ({
  useUser: () => clerkState,
}))

function seedCache(
  cachedAt: number,
  { userId = 'user_123', active = true } = {},
) {
  localStorage.setItem(
    SETTINGS_CACHED_SUBSCRIPTION_STATUS,
    JSON.stringify({ userId, chat_subscription_active: active, cachedAt }),
  )
}

describe('hasActiveSubscription', () => {
  const now = new Date('2026-07-23T12:00:00Z')
  const future = new Date('2026-08-23T12:00:00Z')
  const past = new Date('2026-07-22T12:00:00Z')

  it('allows active subscriptions without a cutoff', () => {
    expect(hasActiveSubscription('active', null, now)).toBe(true)
  })

  it('allows active subscriptions before their cutoff', () => {
    expect(hasActiveSubscription('active', future, now)).toBe(true)
  })

  it('rejects active subscriptions after their cutoff', () => {
    expect(hasActiveSubscription('active', past, now)).toBe(false)
  })

  it('allows trialing subscriptions with or without a future cutoff', () => {
    expect(hasActiveSubscription('trialing', null, now)).toBe(true)
    expect(hasActiveSubscription('trialing', future, now)).toBe(true)
  })

  it('allows canceled subscriptions before their cutoff', () => {
    expect(hasActiveSubscription('canceled', future, now)).toBe(true)
  })

  it('rejects canceled subscriptions without a future cutoff', () => {
    expect(hasActiveSubscription('canceled', null, now)).toBe(false)
    expect(hasActiveSubscription('canceled', past, now)).toBe(false)
  })
})

describe('readCachedSubscriptionStatus', () => {
  const now = new Date('2026-07-23T12:00:00Z').getTime()

  it.each([now, new Date('2026-07-22T12:00:00Z').getTime()])(
    'restores a recent cache for the same user at %s',
    (cachedAt) => {
      seedCache(cachedAt)

      expect(readCachedSubscriptionStatus('user_123', now)).toBe(true)
    },
  )

  it.each([
    ['foreign account', 'user_456', now],
    ['expired cache', 'user_123', new Date('2026-07-22T11:00:00Z').getTime()],
    [
      'future timestamp',
      'user_123',
      new Date('2026-07-23T12:00:01Z').getTime(),
    ],
  ] as const)(
    'rejects another user or an expired cache (%s)',
    (_scenario, userId, cachedAt) => {
      seedCache(cachedAt)

      expect(readCachedSubscriptionStatus(userId, now)).toBeNull()
    },
  )
})

describe('useSubscriptionStatus cache synchronization', () => {
  beforeEach(() => {
    clerkState.isLoaded = false
    clerkState.user = null
  })

  it('re-reads cached status when the active user changes', () => {
    localStorage.setItem(AUTH_ACTIVE_USER_ID, 'user_123')
    seedCache(Date.now())
    const { result } = renderHook(() => useSubscriptionStatus())

    expect(result.current.chat_subscription_active).toBe(true)

    act(() => {
      localStorage.setItem(AUTH_ACTIVE_USER_ID, 'user_456')
      window.dispatchEvent(new Event(AUTH_ACTIVE_USER_CHANGED_EVENT))
    })

    expect(result.current.chat_subscription_active).toBe(false)
  })

  it('re-reads cached status after cross-tab storage changes', () => {
    localStorage.setItem(AUTH_ACTIVE_USER_ID, 'user_123')
    seedCache(Date.now())
    const { result } = renderHook(() => useSubscriptionStatus())

    act(() => {
      seedCache(Date.now(), { active: false })
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: SETTINGS_CACHED_SUBSCRIPTION_STATUS,
        }),
      )
    })
    expect(result.current.chat_subscription_active).toBe(false)

    act(() => {
      localStorage.setItem(AUTH_ACTIVE_USER_ID, 'user_456')
      seedCache(Date.now(), { userId: 'user_456' })
      window.dispatchEvent(
        new StorageEvent('storage', { key: AUTH_ACTIVE_USER_ID }),
      )
    })
    expect(result.current.chat_subscription_active).toBe(true)
  })

  it('falls back safely when browser storage is unavailable', () => {
    vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError')
    })

    const { result } = renderHook(() => useSubscriptionStatus())

    expect(result.current.chat_subscription_active).toBe(false)
  })
})

describe('useSubscriptionStatus in an organization workspace', () => {
  beforeEach(() => {
    clerkState.isLoaded = true
    clerkState.user = { id: 'user_123', publicMetadata: {} }
  })

  it('is Premium through the seat while the personal plan stays free', () => {
    enterWorkspace({ org: 'org_acme', name: 'Acme', userId: 'user_123' })
    const { result } = renderHook(() => useSubscriptionStatus())

    expect(result.current).toMatchObject({
      isLoading: false,
      chat_subscription_active: true,
    })
    expect(
      JSON.parse(localStorage.getItem(SETTINGS_CACHED_SUBSCRIPTION_STATUS)!),
    ).toMatchObject({ userId: 'user_123', chat_subscription_active: false })
  })
})
