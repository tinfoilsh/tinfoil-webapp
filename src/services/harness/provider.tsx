import { LogoLoading } from '@/components/ui/logo-loading'
import { AUTH_ACTIVE_USER_CHANGED_EVENT } from '@/constants/auth-events'
import { toast } from '@/hooks/use-toast'
import { authTokenManager, AuthTokenUnavailableError } from '@/services/auth'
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
import { enableCloudSyncForExistingKey } from '@/utils/cloud-sync-settings'
import { logError } from '@/utils/error-handling'
import { useAuth, useUser } from '@clerk/react'
import { creditsAllowed } from '@tinfoil/chat-client/api-credits-consent'
import {
  createContext,
  useContext,
  useEffect,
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
// Whose session the harness serves: an account, a signed-out account, or a
// visitor whose account is not asked for. A visitor's session shares nothing
// with a signed-out account's.
const SIGNED_OUT_ACCOUNT = 'anonymous'
const VISITOR_ACCOUNT = 'visitor'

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
  const [account, setAccount] = useState<string>()
  const [sessionAPI, setSessionAPI] = useState<HarnessAPI | null>(null)
  const [error, setError] = useState('')
  const { user } = useUser()
  // The account keeps whether the API credits of the workspace the session
  // serves pay past the hourly limit. A client starts with it, before it
  // asks for chat access, and follows it as it changes.
  const metadata = useRef(user?.unsafeMetadata)
  metadata.current = anonymous ? undefined : user?.unsafeMetadata
  const paysWithCredits =
    !!sessionAPI &&
    creditsAllowed(metadata.current, sessionAPI.client.workspace)
  useEffect(() => {
    sessionAPI?.client.allowCredits(paysWithCredits)
  }, [sessionAPI, paysWithCredits])
  useEffect(() => {
    if (!isLoaded) return
    const url =
      process.env.NEXT_PUBLIC_HARNESS_ENCLAVE_URL ||
      'https://chat-api.tinfoil.sh'
    let release: (() => void) | undefined
    try {
      const getter = async (options?: { skipCache?: boolean }) => {
        if (identity.current !== userId)
          throw new DOMException('Account changed', 'AbortError')
        const jwt = userId ? await token.current(options) : null
        if (identity.current !== userId)
          throw new DOMException('Account changed', 'AbortError')
        if (userId && !jwt) throw new AuthTokenUnavailableError('unavailable')
        return jwt
      }
      // A null getter records a confirmed signed-out session for account
      // APIs, which a visitor's page does not know.
      if (!anonymous) authTokenManager.initialize(userId ? getter : null)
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
        url,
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
  }, [isLoaded, userId, anonymous, owner, workspace])
  if (error)
    return (
      <main
        role="alert"
        className="flex h-screen items-center justify-center bg-surface-chat-background p-8 text-content-primary"
      >
        {error}
      </main>
    )
  if (!isLoaded || account !== owner)
    return (
      <div role="status" aria-label="Loading your session">
        <LogoLoading />
      </div>
    )
  return (
    <HarnessContext.Provider key={account} value={sessionAPI}>
      {children}
    </HarnessContext.Provider>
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
