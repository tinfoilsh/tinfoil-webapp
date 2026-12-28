import {
  AUTO_LOCK_LAST_ACTIVITY,
  AUTO_LOCK_STATE,
} from '@/constants/storage-keys'
import { useEffect } from 'react'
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

export function readLastActivityAt(userId: string): number | null {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(AUTO_LOCK_LAST_ACTIVITY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredActivityRecord>
    if (parsed.userId !== userId || typeof parsed.at !== 'number') return null
    return parsed.at
  } catch {
    return null
  }
}

export function clearLastActivity(): void {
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
  },
): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === AUTO_LOCK_STATE) {
      if (readAutoLockState(userId)) handlers.onLocked()
      else handlers.onUnlocked()
    } else if (event.key === AUTO_LOCK_LAST_ACTIVITY) {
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
  activeWorkCount = 0
  lastWrittenActivityUserId = null
  lastWrittenActivityAt = 0
}
