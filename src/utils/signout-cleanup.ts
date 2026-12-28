import { resetRendererRegistry } from '@/components/chat/renderers'
import {
  AUTH_ACCOUNT_RESET_FAILED,
  AUTH_ACTIVE_USER_ID,
  RETIRED_ENCRYPTION_KEYS,
  SECRET_PASSKEY_BACKED_UP,
  SETTINGS_CHAT_LIST_ORDER,
  SETTINGS_CHAT_TEXT_SIZE,
  SETTINGS_HAS_SEEN_ONBOARDING,
  USER_ENCRYPTION_KEY,
  USER_ENCRYPTION_KEY_HISTORY,
  WORKSPACE_DEVICE_ORGS,
} from '@/constants/storage-keys'
import { authTokenManager } from '@/services/auth'
import {
  clearAutoLockStateSync,
  hasActiveAutoLockSweep,
  stopLazyIndexedDBSweep,
} from '@/services/auto-lock/vault'
import { encryptionService } from '@/services/encryption/encryption-service'
import { resetHarnessAPI } from '@/services/harness/runtime'
import { revokePushRegistration } from '@/services/notifications/push-notifications'
import { clearReplyTags } from '@/services/notifications/reply-tags'
import { dictation } from '@/services/speech/dictation'
import { speechPlayer } from '@/services/speech/player'
import { deletedChatsTracker } from '@/services/storage/deleted-chats-tracker'
import {
  DB_NAME,
  deleteDatabase,
  IndexedDBStorage,
  indexedDBStorage,
  listedWorkspaceDatabases,
} from '@/services/storage/indexed-db'
import {
  forgetWorkspaces,
  workspaceDatabaseName,
  workspacesOnDevice,
  workspacesStoring,
  workspaceStorageKey,
  type OrgWorkspace,
} from '@/services/workspaces'
import { logError, logInfo } from '@/utils/error-handling'
import {
  completeSignoutStep,
  reportSignoutStep,
  SIGNOUT_STEPS,
} from '@/utils/signout-progress'

interface ClearUserDataOptions {
  /** If set, preserve this user ID in localStorage after clearing */
  preserveUserId?: string
  /** If true, keep the encryption key in localStorage (for signout without passkey backup) */
  preserveEncryptionKey?: boolean
  /**
   * If true, don't surface progress in the signout overlay. Used for
   * user-switch cleanup, which is not a signout.
   */
  skipProgressReporting?: boolean
  /** Logging context label */
  context: string
}

// The workspace of every encryption key on this device: null for the
// personal one, and each organization's the device records or stores a key
// for.
const keyOrgs = () => [
  null,
  ...new Set([
    ...workspacesOnDevice().map(({ org }) => org),
    ...workspacesStoring(USER_ENCRYPTION_KEY),
    ...workspacesStoring(RETIRED_ENCRYPTION_KEYS),
  ]),
]

async function clearAllUserData(options: ClearUserDataOptions): Promise<void> {
  speechPlayer.stop()
  dictation.reset()
  try {
    clearAutoLockStateSync({
      releaseWriteFence: !hasActiveAutoLockSweep(),
    })
  } catch {
    // best-effort — don't let storage failures skip remaining cleanup
  }
  // Read before anything is cleared, and before the page can open another
  // workspace, whose names these must not follow.
  const orgs = keyOrgs()
  const organizationDatabases = workspacesOnDevice().map((workspace) =>
    workspaceDatabaseName(DB_NAME, workspace),
  )
  const {
    context,
    preserveUserId,
    preserveEncryptionKey,
    skipProgressReporting = false,
  } = options

  const reportStep = (step: number) => {
    if (!skipProgressReporting) reportSignoutStep(step)
  }
  const completeStep = (step: number) => {
    if (!skipProgressReporting) completeSignoutStep(step)
  }

  resetHarnessAPI()
  // Clerk's confirmed sign-out remains authoritative while local data is cleared.
  if (!authTokenManager.isSignedOut()) {
    authTokenManager.reset()
  }

  // Clear encryption key immediately (in-memory + localStorage) before any
  // async work, so concurrent code cannot re-persist a stale key.
  reportStep(SIGNOUT_STEPS.CLEAR_KEY)
  if (!preserveEncryptionKey) {
    encryptionService.clearKey({ persist: true })
  }
  completeStep(SIGNOUT_STEPS.CLEAR_KEY)

  // Reset renderer registry to clear any cached renderers
  reportStep(SIGNOUT_STEPS.RESET_CACHES)
  resetRendererRegistry()
  deletedChatsTracker.clear()
  forgetWorkspaces()

  logInfo('Cleared in-memory caches', {
    component: context,
    action: 'clearAllUserData',
  })
  completeStep(SIGNOUT_STEPS.RESET_CACHES)

  // Clear localStorage, preserving only non-user-specific keys
  reportStep(SIGNOUT_STEPS.CLEAR_STORAGE)
  try {
    // The workspaces the device records stay recorded until their databases
    // are gone.
    const preservedKeys = new Set([
      AUTH_ACTIVE_USER_ID,
      SETTINGS_HAS_SEEN_ONBOARDING,
      SETTINGS_CHAT_LIST_ORDER,
      SETTINGS_CHAT_TEXT_SIZE,
      WORKSPACE_DEVICE_ORGS,
      ...(preserveEncryptionKey
        ? [
            ...orgs.flatMap((org) => [
              workspaceStorageKey(USER_ENCRYPTION_KEY, org),
              workspaceStorageKey(USER_ENCRYPTION_KEY_HISTORY, org),
              workspaceStorageKey(RETIRED_ENCRYPTION_KEYS, org),
            ]),
          ]
        : []),
    ])
    const keys = Array.from({ length: localStorage.length }, (_, index) =>
      localStorage.key(index),
    )
    for (const key of keys) {
      if (key && !preservedKeys.has(key)) {
        localStorage.removeItem(key)
      }
    }
  } catch {
    // best-effort — don't let localStorage failures skip remaining cleanup
  }

  // Clear sessionStorage
  try {
    sessionStorage.clear()
  } catch {
    // best-effort
  }
  completeStep(SIGNOUT_STEPS.CLEAR_STORAGE)

  // The browser stops receiving reply notifications before another account
  // can use it, whichever account registered it for them: this account's
  // credentials are gone by now, or another's are in their place. It starts
  // here, so the storage below still resets without a wait, and the cleanup
  // ends once it has.
  const pushRevoked = revokePushRegistration()

  // Clear IndexedDB, which holds the chats kept on this device. Other tabs
  // reset too, and this tab's store refuses writes until it reloads.
  reportStep(SIGNOUT_STEPS.CLEAR_BROWSING_DATA)
  try {
    if (hasActiveAutoLockSweep()) {
      await stopLazyIndexedDBSweep()
      indexedDBStorage.setWritesLocked(false)
    }
    await indexedDBStorage.resetForAccountChange()
    await new IndexedDBStorage(DB_NAME).resetForAccountChange(false)
    const listed = await listedWorkspaceDatabases()
    await Promise.all(
      [...new Set([...organizationDatabases, ...listed])].map(deleteDatabase),
    )
    await clearReplyTags()
    // A user still to save their keys keeps the record that names them.
    if (!preserveEncryptionKey) localStorage.removeItem(WORKSPACE_DEVICE_ORGS)
  } catch (error) {
    logError('Failed to clear IndexedDB', error, {
      component: context,
      action: 'clearAllUserData',
    })
    throw error
  } finally {
    await pushRevoked
  }

  // Clear service worker caches
  if ('caches' in window) {
    try {
      const cacheNames = await caches.keys()
      await Promise.all(cacheNames.map((name) => caches.delete(name)))
    } catch {
      // best-effort
    }
  }
  completeStep(SIGNOUT_STEPS.CLEAR_BROWSING_DATA)

  // A key kept for its account to save stays tied to that account, so
  // another account signing in here clears it as an account switch.
  if (preserveUserId) {
    localStorage.setItem(AUTH_ACTIVE_USER_ID, preserveUserId)
  } else if (!preserveEncryptionKey) {
    localStorage.removeItem(AUTH_ACTIVE_USER_ID)
  }
}

export async function performSignoutCleanup(opts?: {
  preserveEncryptionKey?: boolean
}): Promise<void> {
  const preserveKey = opts?.preserveEncryptionKey ?? false
  const action = preserveKey
    ? 'performSignoutCleanup(preserveKey)'
    : 'performSignoutCleanup'

  try {
    logInfo(
      `Starting signout cleanup${preserveKey ? ' (preserving encryption key)' : ''}`,
      {
        component: 'signoutCleanup',
        action,
      },
    )

    await clearAllUserData({
      context: 'signoutCleanup',
      preserveEncryptionKey: preserveKey,
    })

    logInfo(
      `Signout cleanup completed${preserveKey ? ' (encryption key preserved)' : ''}`,
      {
        component: 'signoutCleanup',
        action,
      },
    )
  } catch (error) {
    logError('Error during signout cleanup', error, {
      component: 'signoutCleanup',
      action,
    })
    throw error
  }
}

/**
 * Delete just the encryption key from localStorage and clear the in-memory copy,
 * with the account it was kept for.
 * Called after the user downloads their key from the signout modal.
 */
export function deleteEncryptionKey(): void {
  encryptionService.clearKey({ persist: true })
  for (const org of keyOrgs()) {
    localStorage.removeItem(workspaceStorageKey(USER_ENCRYPTION_KEY, org))
    localStorage.removeItem(
      workspaceStorageKey(USER_ENCRYPTION_KEY_HISTORY, org),
    )
    localStorage.removeItem(workspaceStorageKey(RETIRED_ENCRYPTION_KEYS, org))
  }
  localStorage.removeItem(WORKSPACE_DEVICE_ORGS)
  localStorage.removeItem(AUTH_ACTIVE_USER_ID)
}

export async function performUserSwitchCleanup(
  newUserId: string,
): Promise<void> {
  logInfo('User switch detected, clearing all data', {
    component: 'AuthCleanupHandler',
    action: 'performUserSwitchCleanup',
    metadata: { newUserId },
  })

  try {
    await clearAllUserData({
      context: 'AuthCleanupHandler',
      preserveUserId: newUserId,
      skipProgressReporting: true,
    })
  } catch (error) {
    logError('Failed to clear user data during switch', error, {
      component: 'AuthCleanupHandler',
      action: 'performUserSwitchCleanup',
    })
    throw error
  }
}

// A workspace's encryption key on this device: the personal workspace's, or
// an organization's.
export interface WorkspaceKey {
  workspace: OrgWorkspace | null
  key: string
  // When a start fresh replaced the key, which nothing else backs up.
  retiredAt?: string
}

// The encryption key of every workspace on this device, the personal one
// first.
export function getEncryptionKeys(): WorkspaceKey[] {
  if (typeof window === 'undefined') return []
  const recorded = workspacesOnDevice()
  return keyOrgs().flatMap((org) => {
    const key = localStorage.getItem(
      workspaceStorageKey(USER_ENCRYPTION_KEY, org),
    )
    const name = recorded.find((workspace) => workspace.org === org)?.name
    const workspace = org ? { org, name: name ?? org } : null
    return [
      ...(key ? [{ workspace, key }] : []),
      ...encryptionService
        .getRetiredKeys(org)
        .map((retired) => ({ workspace, ...retired })),
    ]
  })
}

// Whether a passkey backs up the encryption key of every workspace on this
// device.
export function encryptionKeysBackedUp(): boolean {
  return getEncryptionKeys().every(
    ({ workspace, retiredAt }) =>
      !retiredAt &&
      localStorage.getItem(
        workspaceStorageKey(SECRET_PASSKEY_BACKED_UP, workspace?.org ?? null),
      ) === 'true',
  )
}

export function hasPasskeyBackup(): boolean {
  if (typeof window === 'undefined') return false
  return (
    localStorage.getItem(workspaceStorageKey(SECRET_PASSKEY_BACKED_UP)) ===
    'true'
  )
}

export async function retryFailedStorageCleanup(): Promise<void> {
  await indexedDBStorage.resetForAccountChange(/* notifyOtherTabs */ false)
  deletedChatsTracker.clear()
  sessionStorage.removeItem(AUTH_ACCOUNT_RESET_FAILED)
}
