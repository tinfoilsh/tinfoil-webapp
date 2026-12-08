'use client'

import { getView, subscribe } from '@/services/harness/runtime'
import type { RateLimit } from '@/services/harness/types'
import type { ChatCredits } from '@tinfoil/chat-client/chat-credential'
import { useSyncExternalStore } from 'react'

const getSnapshot = () => getView().rateLimit ?? null
const getCreditsSnapshot = () => getView().credits ?? null
const getServerSnapshot = () => null

/** Live view of the account's quota (free-tier daily or subscriber hourly). */
export function useRateLimit(): Readonly<RateLimit> | null {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}

/** Live view of paying for chat with API credits past the hourly limit. */
export function useChatCredits(): Readonly<ChatCredits> | null {
  return useSyncExternalStore(subscribe, getCreditsSnapshot, getServerSnapshot)
}
