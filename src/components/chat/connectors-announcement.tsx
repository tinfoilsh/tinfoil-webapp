import { API_BASE_URL } from '@/config'
import { authTokenManager } from '@/services/auth'
import type { HarnessAPI } from '@/services/harness/runtime'
import { logError } from '@/utils/error-handling'
import { TfBoxX, TfChevronRight } from '@tinfoilsh/tinfoil-icons'
import { TfPluginsAnimated } from '@tinfoilsh/tinfoil-icons/animated'
import { useEffect, useState } from 'react'
import { CONSTANTS } from './constants'

// Clerk can still have the pre-write metadata when another chat opens.
const shown = new WeakMap<HarnessAPI, 'saving' | 'saved' | 'retry'>()

async function markSeen(api: HarnessAPI) {
  const { signal } = api.lifetime
  shown.set(api, 'saving')
  try {
    const response = await fetch(
      `${API_BASE_URL}${CONSTANTS.CONNECTORS_ANNOUNCEMENT_PATH}`,
      {
        method: 'POST',
        headers: await authTokenManager.getAuthHeaders(signal),
        redirect: 'error',
        signal,
      },
    )
    if (!response.ok) throw new Error(`Unexpected status: ${response.status}`)
    shown.set(api, 'saved')
  } catch (error) {
    shown.set(api, 'retry')
    if (!signal.aborted)
      logError('Could not save connectors announcement', error, {
        component: 'ConnectorsAnnouncement',
      })
  }
}

export function ConnectorsAnnouncement({
  api,
  seen,
  onExplore,
}: {
  api: HarnessAPI
  seen: boolean
  onExplore: () => void
}) {
  const [visible, setVisible] = useState(() => !seen && !shown.has(api))
  useEffect(() => {
    if (seen) return
    const recordDisplay = () => {
      if (document.hidden) return
      const state = shown.get(api)
      if (!state || state === 'retry') void markSeen(api)
    }
    if (!document.hidden) return recordDisplay()
    document.addEventListener('visibilitychange', recordDisplay)
    return () => document.removeEventListener('visibilitychange', recordDisplay)
  }, [api, seen])

  if (!visible) return null
  return (
    <div className="mx-auto flex w-fit max-w-full items-center rounded-lg border border-border-subtle bg-surface-chat-background text-sm text-content-secondary md:mt-3">
      <button
        type="button"
        aria-label="Connectors are here. Explore plugins"
        className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-left transition-colors hover:bg-surface-chat hover:text-content-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-9"
        onClick={() => {
          setVisible(false)
          onExplore()
        }}
      >
        <TfPluginsAnimated
          className="size-5 shrink-0 text-highlight"
          aria-hidden
        />
        <span className="font-medium">Connectors are here</span>
        <TfChevronRight className="size-3 shrink-0" aria-hidden />
      </button>
      <span className="h-4 border-l border-border-subtle" aria-hidden />
      <button
        type="button"
        aria-label="Dismiss connectors announcement"
        className="flex size-11 shrink-0 items-center justify-center rounded-lg text-content-muted transition-colors hover:bg-surface-chat hover:text-content-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:size-9"
        onClick={() => setVisible(false)}
      >
        <TfBoxX className="size-4" aria-hidden />
      </button>
    </div>
  )
}
