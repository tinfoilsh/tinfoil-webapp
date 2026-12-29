import { AutoLockScreen } from '@/components/auto-lock/auto-lock-screen'
import { LogoLoading, UnlockLoadingContext } from '@/components/ui/logo-loading'
import { AUTH_ACTIVE_USER_CHANGED_EVENT } from '@/constants/auth-events'
import { toast } from '@/hooks/use-toast'
import { authTokenManager, AuthTokenUnavailableError } from '@/services/auth'
import {
  AUTO_LOCK_METADATA_KEY,
  AUTO_LOCK_REQUEST_TIMEOUT_MS,
  type ChatAutoLockConfig,
} from '@/services/auto-lock/config'
import {
  broadcastAutoLockEvent,
  hasAutoLockActivityHold,
  isPinDisabled,
  markPinDisabled,
  readLastActivityAt,
  recordActivity,
  subscribeAutoLockEvents,
  useAutoLockConfig,
} from '@/services/auto-lock/coordinator'
import {
  lockAccountStorage,
  readAutoLockState,
  resumeStorageAfterRemoteUnlock,
  startLazyIndexedDBSweep,
} from '@/services/auto-lock/vault'
import {
  ENCRYPTION_KEY_CHANGED_EVENT,
  encryptionService,
} from '@/services/encryption/encryption-service'
import {
  enterWorkspace,
  keepWorkspaceInTab,
  leaveWorkspace,
  selectedWorkspace,
  takeSeatLossNotice,
  type OrgWorkspace,
} from '@/services/workspaces'
import { requestExplicitSignout } from '@/utils/auth-signout-intent'
import { enableCloudSyncForExistingKey } from '@/utils/cloud-sync-settings'
import { logError } from '@/utils/error-handling'
import { useAuth, useUser } from '@clerk/react'
import { creditsAllowed } from '@tinfoil/chat-client/api-credits-consent'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { HarnessClient } from './client'
import { ERROR_ACTIONS } from './protocol'
import { pause } from './run-controller'
import {
  activateAPI,
  getServerView,
  getView,
  HarnessAPI,
  harnessAPI,
  reportHarnessError,
  subscribe,
} from './runtime'
import { HarnessError } from './sse'

// The waits before each attempt to load a session again, the last repeating
// for as long as the chat service cannot be reached.
export const SESSION_RETRY_DELAYS_MS = [
  1_000, 2_000, 4_000, 8_000, 15_000, 30_000,
]
const MS_PER_SECOND = 1000

// Whether loading the session again may cure what failed it: the chat
// service was not reached or verified, or said to try again. A refusal that
// names another remedy stays, as does an account whose sign-in gave no token.
function worthRetrying(cause: unknown): boolean {
  if (cause instanceof HarnessError)
    return cause.detail.action === ERROR_ACTIONS.retry
  if (cause instanceof AuthTokenUnavailableError) return false
  return !(cause instanceof DOMException && cause.name === 'AbortError')
}

// Loads the session and settings, again for as long as the chat service
// cannot be reached and `current` holds. The page shows the failure
// meanwhile, and opens on its own once the session loads.
async function loadSession(api: HarnessAPI, current: () => boolean) {
  for (let attempt = 0; ; attempt++) {
    try {
      await api.refresh({ credentials: true })
      return
    } catch (cause) {
      if (!current()) return
      if (!worthRetrying(cause)) throw cause
      reportHarnessError(cause)
      const asked =
        cause instanceof HarnessError
          ? (cause.detail.retryAfter ?? 0) * MS_PER_SECOND
          : 0
      const wait =
        SESSION_RETRY_DELAYS_MS[
          Math.min(attempt, SESSION_RETRY_DELAYS_MS.length - 1)
        ]
      await pause(Math.max(asked, wait), api.lifetime.signal)
      if (!current()) return
    }
  }
}

const HarnessContext = createContext<HarnessAPI | null>(null)
const AutoLockControlContext = createContext<{
  lockNow: () => Promise<void>
  isLocking: boolean
} | null>(null)

export function useAutoLockControl() {
  return useContext(AutoLockControlContext)
}

const IDLE_CHECK_INTERVAL_MS = 5_000
const MS_PER_MINUTE = 60_000
const ACTIVITY_EVENTS = [
  'pointerdown',
  'keydown',
  'wheel',
  'touchstart',
  'input',
] as const

// Whose session the harness serves: an account, a signed-out account, or a
// visitor whose account is not asked for. A visitor's session shares nothing
// with a signed-out account's.
const SIGNED_OUT_ACCOUNT = 'anonymous'
const VISITOR_ACCOUNT = 'visitor'
const harnessURL = () =>
  process.env.NEXT_PUBLIC_HARNESS_ENCLAVE_URL || 'https://chat-api.tinfoil.sh'

export function HarnessProvider({
  children,
  anonymous = false,
}: {
  children: ReactNode
  // The page opens as a visitor without waiting for the account to load, as
  // a shared chat does: every request it makes is anonymous.
  anonymous?: boolean
}) {
  const auth = useAuth()
  const isLoaded = anonymous || auth.isLoaded
  const userId = anonymous ? null : auth.userId
  const getToken = auth.getToken
  // The workspace this tab works in, which a page keeps while it is open.
  const workspace = useMemo(
    () => (userId ? selectedWorkspace(userId) : null),
    [userId],
  )
  const owner = anonymous
    ? VISITOR_ACCOUNT
    : userId
      ? workspace
        ? `${userId}:${workspace.org}`
        : userId
      : SIGNED_OUT_ACCOUNT
  const identity = useRef(userId)
  identity.current = userId
  const token = useRef(getToken)
  token.current = getToken
  const getter = useCallback(
    async (options?: { skipCache?: boolean }) => {
      if (identity.current !== userId)
        throw new DOMException('Account changed', 'AbortError')
      const jwt = userId ? await token.current(options) : null
      if (identity.current !== userId)
        throw new DOMException('Account changed', 'AbortError')
      if (userId && !jwt) throw new AuthTokenUnavailableError('unavailable')
      return jwt
    },
    [userId],
  )
  const loadRecoveryPasskeys = useCallback(
    async (signal: AbortSignal) => {
      const { loadPasskeyCredentials } =
        await import('@/services/passkey/passkey-key-storage')
      signal.throwIfAborted()
      if (!userId || identity.current !== userId)
        throw new AuthTokenUnavailableError('unavailable')
      // Only the registry lookup needs an enclave connection while the chat is locked.
      const client = new HarnessClient(
        harnessURL(),
        getter,
        undefined,
        workspace?.org ?? null,
      )
      try {
        return await loadPasskeyCredentials({ client, signal })
      } finally {
        client.dispose()
      }
    },
    [getter, userId, workspace],
  )
  const [account, setAccount] = useState<string>()
  const [sessionAPI, setSessionAPI] = useState<HarnessAPI | null>(null)
  const [error, setError] = useState('')
  const { user } = useUser()
  const autoLockConfig = useAutoLockConfig(
    userId && user?.id === userId ? user : null,
  )
  const persistedLockState =
    !anonymous && userId ? readAutoLockState(userId) : null
  const [lockedUserId, setLockedUserId] = useState<string | null>(() =>
    persistedLockState ? persistedLockState.userId : null,
  )
  const [isLocking, setIsLocking] = useState(false)
  const isAutoLocked = Boolean(
    !anonymous && userId && (lockedUserId === userId || persistedLockState),
  )
  const [unlock, setUnlock] = useState<{
    owner: string
    config: ChatAutoLockConfig
  } | null>(null)
  const [loadingScreens, setLoadingScreens] = useState(0)
  const holdUnlock = useCallback(() => {
    setLoadingScreens((count) => count + 1)
    return () => setLoadingScreens((count) => count - 1)
  }, [])
  if (unlock && (unlock.owner !== owner || isAutoLocked)) setUnlock(null)
  const lockingRef = useRef(false)
  const lastActivityRef = useRef(Date.now())
  const currentPin = useRef(autoLockConfig?.pin_bundle.publicKeyHex)
  currentPin.current = autoLockConfig?.pin_bundle.publicKeyHex
  const checkingPin = useRef<{ key: string; deadline: AbortSignal } | null>(
    null,
  )

  const lockNow = useCallback(async () => {
    if (anonymous || !userId || !autoLockConfig || lockingRef.current) return
    const key = autoLockConfig.pin_bundle.publicKeyHex
    // Recheck immediately before writing the vault: another tab can
    // disable the PIN while this tab is sealing its keys.
    const canLock = () =>
      identity.current === userId &&
      currentPin.current === key &&
      !isPinDisabled(userId, key) &&
      (checkingPin.current?.key !== key || checkingPin.current.deadline.aborted)
    if (!canLock()) return
    lockingRef.current = true
    setIsLocking(true)
    try {
      const state = await lockAccountStorage(
        userId,
        autoLockConfig.pin_bundle,
        canLock,
      )
      if (!state) return
      broadcastAutoLockEvent({ type: 'locked', userId })
      setLockedUserId(userId)
      void startLazyIndexedDBSweep(userId, state.publicKeyHex)
    } catch (cause) {
      logError('Failed to auto-lock chat session', cause, {
        component: 'HarnessProvider',
        action: 'autoLock',
      })
    } finally {
      lockingRef.current = false
      setIsLocking(false)
    }
  }, [anonymous, userId, autoLockConfig])

  // Resume lazy post-lock IndexedDB encryption if the page booted locked.
  useEffect(() => {
    if (anonymous || !userId || !isAutoLocked) return
    const state = readAutoLockState(userId)
    if (state) {
      void startLazyIndexedDBSweep(userId, state.publicKeyHex)
    }
  }, [anonymous, userId, isAutoLocked])

  // A tab that turns off its PIN clears shared activity. Confirm the
  // account change before stopping this tab's timer, even in the background.
  const refreshAutoLock = useEffectEvent(async (recheckIdle: () => void) => {
    if (!user || user.id !== userId || !autoLockConfig) return
    const key = autoLockConfig.pin_bundle.publicKeyHex
    // A stalled account refresh must not suspend auto-lock indefinitely.
    const check = {
      key,
      deadline: AbortSignal.timeout(AUTO_LOCK_REQUEST_TIMEOUT_MS),
    }
    checkingPin.current = check
    try {
      const refreshed = await user.reload()
      if (
        identity.current === userId &&
        refreshed.id === userId &&
        refreshed.publicMetadata[AUTO_LOCK_METADATA_KEY] == null
      ) {
        markPinDisabled(userId, key)
      }
    } catch (cause) {
      logError('Failed to refresh auto-lock settings', cause, {
        component: 'HarnessProvider',
      })
    } finally {
      if (checkingPin.current === check) {
        checkingPin.current = null
        if (!isPinDisabled(userId, key)) recheckIdle()
      }
    }
  })

  // Coordinate idle auto-lock and cross-tab lock/unlock state.
  useEffect(() => {
    if (anonymous || !userId) return

    let active = true
    let resuming = false
    const unsubscribe = subscribeAutoLockEvents(userId, {
      onLocked: () => {
        if (!readAutoLockState(userId)) return
        encryptionService.clearKey({ persist: false })
        setLockedUserId(userId)
      },
      onUnlocked: () => {
        if (!isAutoLocked || resuming || readAutoLockState(userId)) return
        resuming = true
        void resumeStorageAfterRemoteUnlock(
          () => identity.current === userId,
        ).then((resumed) => {
          resuming = false
          if (
            identity.current !== userId ||
            !resumed ||
            readAutoLockState(userId)
          )
            return
          void refreshAutoLock(() => {})
          setLockedUserId(null)
        })
      },
      onActivity: (at) => {
        if (at > lastActivityRef.current) lastActivityRef.current = at
      },
      onActivityCleared: () => {
        if (isAutoLocked || !autoLockConfig) return
        void refreshAutoLock(() => {
          if (active) checkIdle()
        })
      },
    })

    if (isAutoLocked || !autoLockConfig) {
      return unsubscribe
    }

    const timeoutMs = autoLockConfig.timeout_minutes * MS_PER_MINUTE
    const existingActivity = readLastActivityAt(userId)
    if (existingActivity !== null) {
      lastActivityRef.current = existingActivity
      if (
        !hasAutoLockActivityHold() &&
        Date.now() - existingActivity >= timeoutMs
      ) {
        void lockNow()
      }
    } else {
      lastActivityRef.current = recordActivity(userId, { force: true })
    }

    const onUserActivity = () => {
      lastActivityRef.current = recordActivity(userId)
    }

    const checkIdle = () => {
      if (hasAutoLockActivityHold()) {
        lastActivityRef.current = recordActivity(userId)
        return
      }
      const shared = readLastActivityAt(userId)
      if (shared !== null && shared > lastActivityRef.current) {
        lastActivityRef.current = shared
      }
      if (Date.now() - lastActivityRef.current >= timeoutMs) {
        void lockNow()
      }
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkIdle()
      }
    }

    for (const eventName of ACTIVITY_EVENTS) {
      window.addEventListener(eventName, onUserActivity, { passive: true })
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    const interval = window.setInterval(checkIdle, IDLE_CHECK_INTERVAL_MS)

    return () => {
      active = false
      unsubscribe()
      for (const eventName of ACTIVITY_EVENTS) {
        window.removeEventListener(eventName, onUserActivity)
      }
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.clearInterval(interval)
    }
  }, [anonymous, userId, isAutoLocked, autoLockConfig, lockNow])

  // The account keeps whether the API credits of the workspace the session
  // serves pay past the hourly limit. A client starts with it, before it
  // asks for chat access, and follows it as it changes.
  const metadata = useRef(user?.unsafeMetadata)
  metadata.current =
    userId && user?.id === userId ? user.unsafeMetadata : undefined
  const paysWithCredits =
    !!sessionAPI &&
    sessionAPI.userId === userId &&
    creditsAllowed(metadata.current, sessionAPI.client.workspace)
  useEffect(() => {
    if (!userId || user?.id !== userId) return
    let refreshing = false
    const refresh = () => {
      if (document.hidden || refreshing) return
      refreshing = true
      void user
        .reload()
        .catch((cause) =>
          logError('Failed to refresh account settings', cause, {
            component: 'HarnessProvider',
          }),
        )
        .finally(() => {
          refreshing = false
        })
    }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [user, userId])
  useEffect(() => {
    sessionAPI?.client.allowCredits(paysWithCredits)
  }, [sessionAPI, paysWithCredits])
  useEffect(() => {
    if (!isLoaded) return
    let release: (() => void) | undefined
    try {
      // A null getter records a confirmed signed-out session for account
      // APIs, which a visitor's page does not know.
      if (!anonymous) authTokenManager.initialize(userId ? getter : null)

      // Keep the chat session and encryption keys uninitialized while locked;
      // authTokenManager stays ready for passkey/DEK PIN reset flows.
      if (isAutoLocked) {
        setSessionAPI(null)
        return () => {
          authTokenManager.reset()
        }
      }
      // An organization's workspace the device cannot record stays closed:
      // signing out would not find its data.
      let opened: OrgWorkspace | null = null
      if (userId && workspace) {
        try {
          enterWorkspace({ ...workspace, userId })
          opened = workspace
        } catch (cause) {
          logError('Failed to record a workspace on this device', cause, {
            component: 'HarnessProvider',
            action: 'enterWorkspace',
          })
          toast({
            title: `${workspace.name} could not be opened`,
            description:
              'This browser could not keep its data apart, so your personal workspace is open.',
            variant: 'destructive',
          })
        }
      }
      if (!opened) enterWorkspace(null)
      if (userId) keepWorkspaceInTab(userId, opened)
      const client = new HarnessClient(
        harnessURL(),
        getter,
        undefined,
        opened?.org ?? null,
      )
      client.allowCredits(creditsAllowed(metadata.current, client.workspace))
      if (userId && opened) {
        const seat = opened
        let left = false
        client.onSeatLost = () => {
          if (left) return
          left = true
          leaveWorkspace(userId, seat)
        }
      }
      const lostSeat = userId && !opened ? takeSeatLossNotice() : null
      if (lostSeat)
        toast({
          title: 'Seat no longer active',
          description: `Your Tinfoil Chat seat in ${lostSeat} is no longer active, so your personal workspace is open. Chats in ${lostSeat} return when an admin gives you a seat again.`,
        })
      const api = new HarnessAPI(client, userId ?? null)
      release = activateAPI(api)
      setSessionAPI(api)
      // A load that starts while another still tries takes its place.
      let loads = 0
      const refresh = () => {
        const initialization = userId
          ? encryptionService.initialize().then(enableCloudSyncForExistingKey)
          : Promise.resolve()
        void initialization
          .then(() => {
            const load = ++loads
            return loadSession(
              api,
              () => load === loads && !api.lifetime.signal.aborted,
            )
          })
          .catch(reportHarnessError)
      }
      const unlock = () => {
        api.invalidateKey()
        refresh()
      }
      const keyChanged = () => {
        api.invalidateKey()
        void api.refreshProfile().catch(reportHarnessError)
      }
      const stopChanges = api.watchChanges()
      window.addEventListener(AUTH_ACTIVE_USER_CHANGED_EVENT, unlock)
      refresh()
      window.addEventListener(ENCRYPTION_KEY_CHANGED_EVENT, keyChanged)
      setAccount(owner)
      return () => {
        stopChanges()
        window.removeEventListener(ENCRYPTION_KEY_CHANGED_EVENT, keyChanged)
        window.removeEventListener(AUTH_ACTIVE_USER_CHANGED_EVENT, unlock)
        release?.()
        authTokenManager.reset()
      }
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Unable to connect to chat.',
      )
      release?.()
    }
  }, [isLoaded, userId, anonymous, owner, workspace, isAutoLocked, getter])

  const autoLockControlValue = useMemo(
    () => ({ lockNow, isLocking }),
    [lockNow, isLocking],
  )

  if (error)
    return (
      <main
        role="alert"
        className="flex h-screen items-center justify-center bg-surface-chat-background p-8 text-content-primary"
      >
        {error}
      </main>
    )
  if (!isLoaded)
    return (
      <div role="status" aria-label="Loading your session">
        <LogoLoading />
      </div>
    )
  const active = !isAutoLocked && account === owner && sessionAPI
  let lockScreen: ReactNode = null
  if ((isAutoLocked || unlock) && userId) {
    const activeLockBundle =
      persistedLockState?.bundle ??
      unlock?.config.pin_bundle ??
      autoLockConfig?.pin_bundle
    if (!activeLockBundle) {
      return (
        <div role="status" aria-label="Loading your session">
          <LogoLoading />
        </div>
      )
    }
    const effectiveConfig = unlock?.config ?? {
      timeout_minutes: autoLockConfig?.timeout_minutes ?? 5,
      pin_bundle: activeLockBundle,
    }
    lockScreen = (
      <AutoLockScreen
        key={owner}
        userId={userId}
        loadPasskeys={loadRecoveryPasskeys}
        config={effectiveConfig}
        onUnlocked={() => {
          if (identity.current !== userId) return
          setUnlock({ owner, config: effectiveConfig })
          setLockedUserId(null)
        }}
        transition={
          unlock
            ? {
                ready: !!active && loadingScreens === 0,
                onFinished: () => setUnlock(null),
              }
            : undefined
        }
        onSignOut={
          auth.signOut
            ? () => {
                requestExplicitSignout()
                void import('@/utils/signout-cleanup')
                  .then(({ performSignoutCleanup }) =>
                    performSignoutCleanup({
                      preserveEncryptionKey: false,
                    }),
                  )
                  .finally(() => {
                    void auth.signOut?.()
                  })
              }
            : undefined
        }
      />
    )
  }
  if (!active && !lockScreen)
    return (
      <div role="status" aria-label="Loading your session">
        <LogoLoading />
      </div>
    )
  return (
    <>
      {lockScreen}
      {active && (
        <AutoLockControlContext.Provider value={autoLockControlValue}>
          <HarnessContext.Provider key={account} value={active}>
            <UnlockLoadingContext.Provider value={unlock ? holdUnlock : null}>
              {children}
            </UnlockLoadingContext.Provider>
          </HarnessContext.Provider>
        </AutoLockControlContext.Provider>
      )}
    </>
  )
}
// The harness's view, with the profile's unset fields shown at the
// defaults the session names.
export function useHarness() {
  const view = useSyncExternalStore(subscribe, getView, getServerView)
  const api = useContext(HarnessContext)
  const defaults = view.session?.profileDefaults
  const profile = useMemo(
    () => (defaults ? { ...defaults, ...view.profile } : view.profile),
    [defaults, view.profile],
  )
  return { ...view, profile, api: api ?? harnessAPI() }
}
// Whether the harness's session offers a feature. Features are off while
// the harness cannot reach the service behind them, and until the session
// loads unless `whileLoading` says otherwise.
export function useSessionFeature(
  feature: string,
  whileLoading = false,
): boolean {
  return useSyncExternalStore(
    subscribe,
    () => {
      const { session, error } = getView()
      // A session that failed to load offers nothing.
      return session
        ? session.features[feature] === true
        : whileLoading && !error
    },
    () => whileLoading,
  )
}
// A setting the harness did not save returns to its saved value, and the
// user is told.
export function reportProfileError(cause: unknown) {
  if (cause instanceof DOMException && cause.name === 'AbortError') return
  logError('Failed to save settings', cause, {
    component: 'HarnessProvider',
    action: 'updateProfile',
  })
  toast({
    title: 'Failed to save settings',
    description: 'Please try again.',
    variant: 'destructive',
  })
}
export function useProfileSetting<T>(
  field: string,
  fallback: T,
): [T, (value: T) => void] {
  const { profile, api } = useHarness()
  return [
    profile[field] ?? fallback,
    (value) => {
      void api.updateProfile({ [field]: value }).catch(reportProfileError)
    },
  ]
}
