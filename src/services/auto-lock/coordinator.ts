import {
  AUTO_LOCK_LAST_ACTIVITY,
  AUTO_LOCK_STATE,
} from '@/constants/storage-keys'
import { createStore } from '@tinfoil/chat-client/store'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  AUTO_LOCK_METADATA_KEY,
  clearChatAutoLock,
  parseChatAutoLockMetadata,
} from './config'
import { readAutoLockState } from './vault'

const CHANNEL_NAME = 'tinfoil-auto-lock'
const ACTIVITY_WRITE_THROTTLE_MS = 5_000

export type AutoLockBroadcastEvent =
  | { type: 'locked'; userId: string }
  | { type: 'unlocked'; userId: string }
  | { type: 'activity'; userId: string; at: number }

interface StoredActivityRecord {
  userId: string
  at: number
}

let activeWorkCount = 0
let lastWrittenActivityUserId: string | null = null
let lastWrittenActivityAt = 0

// A successful deletion takes effect even while Clerk still shows the old
// bundle. Setting up another PIN creates a different public key.
const disabledPin = createStore<{
  userId: string
  publicKeyHex: string
} | null>(null)

export function markPinDisabled(userId: string, publicKeyHex: string) {
  disabledPin.set({ userId, publicKeyHex })
}

export function isPinDisabled(userId: string, publicKeyHex: string) {
  const disabled = disabledPin.get()
  return disabled?.userId === userId && disabled.publicKeyHex === publicKeyHex
}

export async function disableAutoLock(userId: string, publicKeyHex: string) {
  await clearChatAutoLock()
  markPinDisabled(userId, publicKeyHex)
  clearLastActivity()
}

export function useAutoLockConfig(
  user:
    { id: string; publicMetadata: Record<string, unknown> } | null | undefined,
) {
  const raw = user?.publicMetadata?.[AUTO_LOCK_METADATA_KEY]
  const config = useMemo(
    () => parseChatAutoLockMetadata({ [AUTO_LOCK_METADATA_KEY]: raw }),
    [raw],
  )
  const disabled = useSyncExternalStore(
    disabledPin.subscribe,
    () =>
      !!user &&
      !!config &&
      isPinDisabled(user.id, config.pin_bundle.publicKeyHex),
    () => false,
  )
  return disabled ? null : config
}

/**
 * Mark an ongoing activity (e.g., streaming response or voice conversation)
 * that prevents the idle timer from locking mid-interaction. Returns a release
 * callback.
 */
export function registerAutoLockActivityHold(): () => void {
  activeWorkCount++
  let released = false
  return () => {
    if (released) return
    released = true
    activeWorkCount = Math.max(0, activeWorkCount - 1)
  }
}

export function hasAutoLockActivityHold(): boolean {
  return activeWorkCount > 0
}

export function useAutoLockActivityHold(active: boolean): void {
  useEffect(() => {
    if (!active) return
    return registerAutoLockActivityHold()
  }, [active])
}

function activityTime(userId: string, raw: string | null): number | null {
  try {
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredActivityRecord>
    if (parsed.userId !== userId || typeof parsed.at !== 'number') return null
    return parsed.at
  } catch {
    return null
  }
}

export function readLastActivityAt(userId: string): number | null {
  if (typeof localStorage === 'undefined') return null
  try {
    return activityTime(userId, localStorage.getItem(AUTO_LOCK_LAST_ACTIVITY))
  } catch {
    return null
  }
}

function clearLastActivity(): void {
  lastWrittenActivityUserId = null
  lastWrittenActivityAt = 0
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(AUTO_LOCK_LAST_ACTIVITY)
  } catch {
    // best-effort
  }
}

export function recordActivity(
  userId: string,
  options: { force?: boolean; now?: number } = {},
): number {
  const now = options.now ?? Date.now()
  if (
    !options.force &&
    lastWrittenActivityUserId === userId &&
    now - lastWrittenActivityAt < ACTIVITY_WRITE_THROTTLE_MS
  ) {
    return now
  }
  lastWrittenActivityUserId = userId
  lastWrittenActivityAt = now
  if (typeof localStorage !== 'undefined') {
    try {
      const record: StoredActivityRecord = { userId, at: now }
      localStorage.setItem(AUTO_LOCK_LAST_ACTIVITY, JSON.stringify(record))
    } catch {
      // best-effort
    }
  }
  broadcastAutoLockEvent({ type: 'activity', userId, at: now })
  return now
}

export function broadcastAutoLockEvent(event: AutoLockBroadcastEvent): void {
  if (typeof BroadcastChannel === 'undefined') return
  try {
    const channel = new BroadcastChannel(CHANNEL_NAME)
    channel.postMessage(event)
    channel.close()
  } catch {
    // best-effort
  }
}

export function subscribeAutoLockEvents(
  userId: string,
  handlers: {
    onLocked: () => void
    onUnlocked: () => void
    onActivity: (at: number) => void
    onActivityCleared: () => void
  },
): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === AUTO_LOCK_STATE) {
      if (readAutoLockState(userId)) handlers.onLocked()
      else handlers.onUnlocked()
    } else if (event.key === AUTO_LOCK_LAST_ACTIVITY) {
      if (
        event.newValue === null &&
        activityTime(userId, event.oldValue) !== null
      ) {
        handlers.onActivityCleared()
        return
      }
      const at = readLastActivityAt(userId)
      if (at !== null) handlers.onActivity(at)
    }
  }
  window.addEventListener('storage', onStorage)

  let channel: BroadcastChannel | null = null
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME)
      channel.onmessage = (message: MessageEvent<AutoLockBroadcastEvent>) => {
        const data = message.data
        if (!data || data.userId !== userId) return
        if (data.type === 'locked') handlers.onLocked()
        else if (data.type === 'unlocked') handlers.onUnlocked()
        else if (data.type === 'activity') handlers.onActivity(data.at)
      }
    } catch {
      channel = null
    }
  }

  return () => {
    window.removeEventListener('storage', onStorage)
    channel?.close()
  }
}

export function resetAutoLockCoordinatorForTests(): void {
  disabledPin.set(null)
  activeWorkCount = 0
  lastWrittenActivityUserId = null
  lastWrittenActivityAt = 0
}
