import {
  SETTINGS_CLOUD_SYNC_ENABLED,
  SETTINGS_CLOUD_SYNC_EXPLICITLY_DISABLED,
  SETTINGS_LOCAL_ONLY_MODE_ENABLED,
  USER_ENCRYPTION_KEY,
} from '@/constants/storage-keys'
import { workspaceStorageKey } from '@/services/workspaces'

export const CLOUD_SYNC_SETTING_CHANGED_EVENT = 'cloudSyncSettingChanged'
export const LOCAL_ONLY_MODE_CHANGED_EVENT = 'localOnlyModeChanged'

/**
 * Record a user's explicit choice to turn cloud sync on or off. The
 * explicit-disable marker stops the sign-in path from auto-enabling
 * sync for an account that has an encryption key but opted out.
 */
export function recordCloudSyncPreference(enabled: boolean): void {
  if (typeof window === 'undefined') return
  try {
    if (enabled) {
      localStorage.removeItem(
        workspaceStorageKey(SETTINGS_CLOUD_SYNC_EXPLICITLY_DISABLED),
      )
    } else {
      localStorage.setItem(
        workspaceStorageKey(SETTINGS_CLOUD_SYNC_EXPLICITLY_DISABLED),
        'true',
      )
    }
  } catch {
    // Storage unavailable (e.g., Safari private mode) - silently fail
  }
  setCloudSyncEnabled(enabled)
}

/**
 * Accounts whose encryption key is on this device sync by default, unless
 * the user turned cloud sync off here.
 */
export function enableCloudSyncForExistingKey(): void {
  if (typeof window === 'undefined') return
  try {
    if (
      localStorage.getItem(workspaceStorageKey(USER_ENCRYPTION_KEY)) &&
      !isCloudSyncEnabled() &&
      localStorage.getItem(
        workspaceStorageKey(SETTINGS_CLOUD_SYNC_EXPLICITLY_DISABLED),
      ) !== 'true'
    ) {
      setCloudSyncEnabled(true)
    }
  } catch {
    // Storage unavailable (e.g., Safari private mode) - silently fail
  }
}

export function isCloudSyncEnabled(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return (
      localStorage.getItem(workspaceStorageKey(SETTINGS_CLOUD_SYNC_ENABLED)) ===
      'true'
    )
  } catch {
    return false
  }
}

export function setCloudSyncEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(
      workspaceStorageKey(SETTINGS_CLOUD_SYNC_ENABLED),
      enabled.toString(),
    )
    // Dispatch event to notify listeners of the change
    window.dispatchEvent(new Event(CLOUD_SYNC_SETTING_CHANGED_EVENT))
  } catch {
    // Storage unavailable (e.g., Safari private mode) - silently fail
  }
}

export function isLocalOnlyModeEnabled(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return (
      localStorage.getItem(
        workspaceStorageKey(SETTINGS_LOCAL_ONLY_MODE_ENABLED),
      ) === 'true'
    )
  } catch {
    return false
  }
}

export function setLocalOnlyModeEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(
      workspaceStorageKey(SETTINGS_LOCAL_ONLY_MODE_ENABLED),
      enabled.toString(),
    )
    window.dispatchEvent(new Event(LOCAL_ONLY_MODE_CHANGED_EVENT))
  } catch {
    // Storage unavailable (e.g., Safari private mode) - silently fail
  }
}

/**
 * Returns true if the user has explicitly set the local-only mode
 * preference (i.e. the key exists in localStorage).
 */
export function hasUserSetLocalOnlyPreference(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return (
      localStorage.getItem(
        workspaceStorageKey(SETTINGS_LOCAL_ONLY_MODE_ENABLED),
      ) !== null
    )
  } catch {
    return false
  }
}
