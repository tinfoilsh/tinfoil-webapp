import { AUTH_ACTIVE_USER_CHANGED_EVENT } from '@/constants/auth-events'
import {
  AUTH_ACTIVE_USER_ID,
  SETTINGS_CACHED_SUBSCRIPTION_STATUS,
} from '@/constants/storage-keys'
import { useCurrentWorkspace } from '@/services/workspaces'
import { useUser } from '@clerk/react'
import { useEffect, useState } from 'react'

type StripeSubscriptionStatus =
  | 'active'
  | 'canceled'
  | 'incomplete'
  | 'incomplete_expired'
  | 'past_due'
  | 'paused'
  | 'trialing'
  | 'unpaid'

const SUPPORTED_STATUSES = new Set<StripeSubscriptionStatus>([
  'active',
  'canceled',
  'incomplete',
  'incomplete_expired',
  'past_due',
  'paused',
  'trialing',
  'unpaid',
])

// Where the subscription was bought: on the web through Stripe, in a mobile
// app through RevenueCat (App Store or Google Play), or granted by Tinfoil staff.
type ChatSubscriptionSource = 'stripe' | 'ios_revenuecat' | 'backoffice'

const SUPPORTED_SOURCES = new Set<ChatSubscriptionSource>([
  'stripe',
  'ios_revenuecat',
  'backoffice',
])

// Store that billed a RevenueCat subscription; missing values default to the App Store.
export type ChatSubscriptionStore = 'app_store' | 'play_store'

const SUPPORTED_STORES = new Set<ChatSubscriptionStore>([
  'app_store',
  'play_store',
])
export const DEFAULT_REVENUECAT_STORE: ChatSubscriptionStore = 'app_store'
const MAX_TIMEOUT_MS = 2_147_483_647
const SUBSCRIPTION_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000

type CachedSubscriptionStatus = {
  userId: string
  chat_subscription_active: boolean
  cachedAt: number
}

export function readCachedSubscriptionStatus(
  activeUserId: string | null,
  now = Date.now(),
): boolean | null {
  if (!activeUserId) return null

  try {
    const raw = localStorage.getItem(SETTINGS_CACHED_SUBSCRIPTION_STATUS)
    if (!raw) return null
    const cached = JSON.parse(raw) as Partial<CachedSubscriptionStatus>
    if (
      cached.userId !== activeUserId ||
      typeof cached.chat_subscription_active !== 'boolean' ||
      typeof cached.cachedAt !== 'number' ||
      now - cached.cachedAt < 0 ||
      now - cached.cachedAt > SUBSCRIPTION_CACHE_MAX_AGE_MS
    ) {
      return null
    }
    return cached.chat_subscription_active
  } catch {
    return null
  }
}

const isValidStatus = (status: unknown): status is StripeSubscriptionStatus =>
  typeof status === 'string' &&
  SUPPORTED_STATUSES.has(status as StripeSubscriptionStatus)

const isValidSource = (source: unknown): source is ChatSubscriptionSource =>
  typeof source === 'string' &&
  SUPPORTED_SOURCES.has(source as ChatSubscriptionSource)

const isValidStore = (store: unknown): store is ChatSubscriptionStore =>
  typeof store === 'string' &&
  SUPPORTED_STORES.has(store as ChatSubscriptionStore)

const parseExpiration = (expiration: unknown): Date | null => {
  if (typeof expiration !== 'string' || expiration.trim().length === 0) {
    return null
  }

  const parsed = new Date(expiration)
  if (Number.isNaN(parsed.getTime())) {
    return null
  }

  return parsed
}

const readChatSubscriptionMetadata = (metadata: unknown) => {
  const publicMetadata = (metadata ?? {}) as Record<string, unknown>
  const rawStatus = publicMetadata['chat_subscription_status']
  const rawSource = publicMetadata['chat_subscription_source']
  const rawStore = publicMetadata['chat_subscription_store']
  const source = isValidSource(rawSource) ? rawSource : null
  const store =
    source === 'ios_revenuecat'
      ? isValidStore(rawStore)
        ? rawStore
        : DEFAULT_REVENUECAT_STORE
      : null
  return {
    status: isValidStatus(rawStatus) ? rawStatus : null,
    source,
    store,
    expiration: parseExpiration(publicMetadata['chat_subscription_expires_at']),
  }
}

export const hasActiveSubscription = (
  status: StripeSubscriptionStatus | null,
  expiration: Date | null,
  now: Date,
) => {
  if (!status) {
    return false
  }

  if (status === 'active' || status === 'trialing') {
    return !expiration || expiration.getTime() > now.getTime()
  }

  if (status === 'canceled' && expiration) {
    return expiration.getTime() > now.getTime()
  }

  return false
}

/**
 * Hook to get subscription status from Clerk user's public metadata.
 * This is a fully client-side implementation that reads from useUser().
 */
export function useSubscriptionStatus() {
  const { user, isLoaded } = useUser()
  const workspace = useCurrentWorkspace()
  const [, setExpirationTick] = useState(0)
  const [cachedSubscriptionActive, setCachedSubscriptionActive] =
    useState(false)

  useEffect(() => {
    const syncCachedSubscription = () => {
      try {
        const activeUserId = localStorage.getItem(AUTH_ACTIVE_USER_ID)
        setCachedSubscriptionActive(
          readCachedSubscriptionStatus(activeUserId) ?? false,
        )
      } catch {
        setCachedSubscriptionActive(false)
      }
    }
    const handleStorage = (event: StorageEvent) => {
      if (
        event.key === AUTH_ACTIVE_USER_ID ||
        event.key === SETTINGS_CACHED_SUBSCRIPTION_STATUS
      ) {
        syncCachedSubscription()
      }
    }

    syncCachedSubscription()
    window.addEventListener(
      AUTH_ACTIVE_USER_CHANGED_EVENT,
      syncCachedSubscription,
    )
    window.addEventListener('storage', handleStorage)
    return () => {
      window.removeEventListener(
        AUTH_ACTIVE_USER_CHANGED_EVENT,
        syncCachedSubscription,
      )
      window.removeEventListener('storage', handleStorage)
    }
  }, [])

  const { status: chatStatus, expiration: chatExpiration } =
    readChatSubscriptionMetadata(user?.publicMetadata)
  const expirationTime = chatExpiration?.getTime() ?? null

  useEffect(() => {
    if (expirationTime === null) return
    let timeout: number | undefined
    const scheduleExpiration = () => {
      const delay = expirationTime - Date.now()
      if (delay <= 0) {
        setExpirationTick((tick) => tick + 1)
        return
      }
      timeout = window.setTimeout(
        scheduleExpiration,
        Math.min(delay + 1, MAX_TIMEOUT_MS),
      )
    }
    scheduleExpiration()
    return () => {
      if (timeout !== undefined) window.clearTimeout(timeout)
    }
  }, [expirationTime])

  const resolvedSubscriptionActive =
    !!user && hasActiveSubscription(chatStatus, chatExpiration, new Date())
  const chatSubscriptionActive = isLoaded
    ? resolvedSubscriptionActive
    : cachedSubscriptionActive

  // Persist subscription status so next page load can use it immediately
  useEffect(() => {
    if (!isLoaded) return
    try {
      if (!user) {
        localStorage.removeItem(SETTINGS_CACHED_SUBSCRIPTION_STATUS)
        return
      }
      localStorage.setItem(
        SETTINGS_CACHED_SUBSCRIPTION_STATUS,
        JSON.stringify({
          userId: user.id,
          chat_subscription_active: chatSubscriptionActive,
          cachedAt: Date.now(),
        }),
      )
    } catch {
      // best-effort
    }
  }, [isLoaded, user, chatSubscriptionActive])

  // An organization's workspace stays open only while the seat the
  // organization gave is active, which is Premium.
  if (workspace)
    return { isLoading: false, error: null, chat_subscription_active: true }

  return {
    isLoading: !isLoaded,
    error: null,
    chat_subscription_active: chatSubscriptionActive,
  }
}

/**
 * Where the account's own chat subscription was bought, and when it ends if
 * it won't renew, from the Clerk user's public metadata.
 */
export function useSubscriptionDetails(): {
  source: ChatSubscriptionSource | null
  store: ChatSubscriptionStore | null
  endsAt: Date | null
} {
  const { user } = useUser()
  const { status, source, store, expiration } = readChatSubscriptionMetadata(
    user?.publicMetadata,
  )
  // An active subscription carries an expiration only when it won't renew:
  // it was canceled, or granted until that date.
  const active = hasActiveSubscription(status, expiration, new Date())
  return { source, store, endsAt: active ? expiration : null }
}
