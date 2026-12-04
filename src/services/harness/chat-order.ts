import { SETTINGS_CHAT_LIST_ORDER } from '@/constants/storage-keys'
import { useSyncExternalStore } from 'react'
import { useSessionFeature } from './provider'
import { subscribeTo } from './storage-mode'
import type { ThreadSort } from './types'

const CHAT_ORDER_CHANGED_EVENT = 'chatOrderChanged'
// The session feature of a harness that lists the stored chats in the order
// a listing names.
const THREAD_SORT_FEATURE = 'threadSort'
// The order the harness lists in when a listing names none.
export const DEFAULT_CHAT_ORDER: ThreadSort = 'activity'
const ORDERS: ReadonlySet<string> = new Set<ThreadSort>(['activity', 'created'])

const isOrder = (value: string | null): value is ThreadSort =>
  value !== null && ORDERS.has(value)

// The order the user chose on this device. One this client does not know is
// the default.
function chosenOrder(): ThreadSort {
  if (typeof window === 'undefined') return DEFAULT_CHAT_ORDER
  try {
    const stored = localStorage.getItem(SETTINGS_CHAT_LIST_ORDER)
    return isOrder(stored) ? stored : DEFAULT_CHAT_ORDER
  } catch {
    return DEFAULT_CHAT_ORDER
  }
}

export function setChatOrder(order: ThreadSort): void {
  try {
    localStorage.setItem(SETTINGS_CHAT_LIST_ORDER, order)
    window.dispatchEvent(new Event(CHAT_ORDER_CHANGED_EVENT))
  } catch {
    // Storage unavailable (e.g., Safari private mode) - silently fail
  }
}

const subscribeChatOrder = subscribeTo(
  SETTINGS_CHAT_LIST_ORDER,
  CHAT_ORDER_CHANGED_EVENT,
)
const defaultOrder = () => DEFAULT_CHAT_ORDER

// The order every chat list on this device shows, and whether the harness
// offers a choice of it. Under a harness that offers none, every list, the
// chats on this device included, keeps the default. Until the session loads,
// the lists keep the order chosen: no stored chat is listed before then.
export function useChatOrder(): { order: ThreadSort; offered: boolean } {
  const offered = useSessionFeature(THREAD_SORT_FEATURE)
  const offeredOrLoading = useSessionFeature(THREAD_SORT_FEATURE, true)
  const chosen = useSyncExternalStore(
    subscribeChatOrder,
    chosenOrder,
    defaultOrder,
  )
  return { order: offeredOrLoading ? chosen : DEFAULT_CHAT_ORDER, offered }
}
