import { AUTH_ACTIVE_USER_CHANGED_EVENT } from '@/constants/auth-events'
import {
  AUTH_ACTIVE_USER_ID,
  SETTINGS_CLOUD_SYNC_EXPLICITLY_DISABLED,
} from '@/constants/storage-keys'
import { toast } from '@/hooks/use-toast'
import {
  chatStorageScope,
  indexedDBStorage,
} from '@/services/storage/indexed-db'
import { currentWorkspace } from '@/services/workspaces'
import { logError } from '@/utils/error-handling'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { localThreadStore } from './local-threads'
import type { HarnessAPI } from './runtime'
import { moveThreadOnDevice } from './transfer'

const TRANSFER_LOCK = 'tinfoil-guest-chat-transfer'
const claims = new WeakMap<HarnessAPI, Promise<string[]>>()

function ownsGuestTransfer(
  api: HarnessAPI,
): api is HarnessAPI & { userId: string } {
  return (
    !!api.userId &&
    !api.client.workspace &&
    !currentWorkspace() &&
    !api.lifetime.signal.aborted &&
    localStorage.getItem(AUTH_ACTIVE_USER_ID) === api.userId
  )
}

async function withTransferLock<T>(
  api: HarnessAPI,
  run: () => Promise<T>,
): Promise<T> {
  if (!navigator.locks) return run()
  return await navigator.locks.request(
    TRANSFER_LOCK,
    { signal: api.lifetime.signal },
    run,
  )
}

// A guest can sign in with several tabs open. Claim each chat once, into
// personal storage first, so unlocking cloud sync can wait without leaving
// the conversation in guest history.
export function claimGuestChats(api: HarnessAPI): Promise<string[]> {
  if (!ownsGuestTransfer(api) || chatStorageScope(null) !== 'guest')
    return Promise.resolve([])
  const existing = claims.get(api)
  if (existing) return existing
  const userId = api.userId
  const claim = async () => {
    const guest = localThreadStore('guest')
    const personal = localThreadStore('device')
    const moved = new Set<string>()
    const checkOwner = () => {
      if (!ownsGuestTransfer(api))
        throw new DOMException('Account changed', 'AbortError')
    }
    checkOwner()
    // A reload while waiting for the key leaves the upload pending. The
    // marker belongs to the device row, never the thread sent to the model.
    const syncWhenReady =
      api.cloud ||
      localStorage.getItem(SETTINGS_CLOUD_SYNC_EXPLICITLY_DISABLED) !== 'true'
    if (syncWhenReady) {
      for (const row of await indexedDBStorage.getChatSummaries())
        if (row.pendingGuestSync === userId) moved.add(row.id)
    }
    for (const { id } of await guest.list()) {
      checkOwner()
      try {
        await moveThreadOnDevice(guest, personal, id, {
          checkOwner,
          pendingGuestSync: syncWhenReady ? userId : undefined,
        })
        if (syncWhenReady) moved.add(id)
      } catch (cause) {
        checkOwner()
        logError('Failed to move a guest chat to this account', cause, {
          component: 'guestHistory',
          action: 'claim',
        })
      }
    }
    checkOwner()
    return [...moved]
  }
  const pending = withTransferLock(api, claim).finally(() => claims.delete(api))
  claims.set(api, pending)
  return pending
}

export function useGuestHistory(
  api: HarnessAPI,
  canSync: boolean,
  moveToCloud: (id: string) => Promise<unknown>,
) {
  const [pending, setPending] = useState<string[]>([])
  useEffect(() => {
    if (!api.userId || api.client.workspace) return
    let current = true
    const claim = () => {
      void claimGuestChats(api)
        .then((ids) => {
          if (current && ids.length && ownsGuestTransfer(api)) setPending(ids)
        })
        .catch((cause) => {
          if (!current || api.lifetime.signal.aborted) return
          logError('Failed to read guest chats on sign-in', cause, {
            component: 'guestHistory',
            action: 'claimGuestChats',
          })
        })
    }
    window.addEventListener(AUTH_ACTIVE_USER_CHANGED_EVENT, claim)
    claim()
    return () => {
      current = false
      window.removeEventListener(AUTH_ACTIVE_USER_CHANGED_EVENT, claim)
    }
  }, [api])

  // One chat at a time: a device copy can include the full contents of
  // every attachment. Another tab may have already finished the move.
  const next = pending[0]
  const syncing = useRef(false)
  const sync = useEffectEvent(moveToCloud)
  useEffect(() => {
    if (!next || !canSync || syncing.current || !ownsGuestTransfer(api)) return
    syncing.current = true
    void withTransferLock(api, async () => {
      if (!ownsGuestTransfer(api) || !api.cloud) return
      if (!(await indexedDBStorage.isGuestSyncPending(next, api.userId))) return
      if (ownsGuestTransfer(api) && api.cloud) await sync(next)
    })
      .catch((cause) => {
        if (!ownsGuestTransfer(api)) return
        logError('Failed to sync a guest chat', cause, {
          component: 'guestHistory',
          action: 'syncGuestChat',
        })
        toast({
          title: 'Chat saved on this device',
          description:
            'The chat could not be moved to the cloud. Try again from Local chats.',
        })
      })
      .finally(() => {
        syncing.current = false
        setPending((ids) => ids.filter((id) => id !== next))
      })
  }, [api, canSync, next])
}
