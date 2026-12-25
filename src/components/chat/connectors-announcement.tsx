import type { HarnessAPI } from '@/services/harness/runtime'
import { logError } from '@/utils/error-handling'
import type { useUser } from '@clerk/react'
import { TfBoxX, TfChevronRight } from '@tinfoilsh/tinfoil-icons'
import { TfPluginsAnimated } from '@tinfoilsh/tinfoil-icons/animated'
import { useEffect, useEffectEvent, useState } from 'react'
import { CONSTANTS } from './constants'

// Clerk can still have the pre-write metadata when another chat opens.
const shown = new WeakMap<HarnessAPI, 'saving' | 'saved' | 'retry'>()

export function ConnectorsAnnouncement({
  api,
  user,
  onExplore,
}: {
  api: HarnessAPI
  user: NonNullable<ReturnType<typeof useUser>['user']>
  onExplore: () => void
}) {
  const seen =
    user.unsafeMetadata[CONSTANTS.CONNECTORS_ANNOUNCEMENT_KEY] === true
  const [visible, setVisible] = useState(() => !seen && !shown.has(api))
  const markSeen = useEffectEvent(async () => {
    if (api.lifetime.signal.aborted || seen) return
    shown.set(api, 'saving')
    try {
      await user.updateMetadata({
        unsafeMetadata: { [CONSTANTS.CONNECTORS_ANNOUNCEMENT_KEY]: true },
      })
      shown.set(api, 'saved')
    } catch (error) {
      shown.set(api, 'retry')
      if (!api.lifetime.signal.aborted)
        logError('Could not save plugins announcement', error, {
          component: 'ConnectorsAnnouncement',
        })
    }
  })
  useEffect(() => {
    if (seen) return
    const recordDisplay = () => {
      if (document.hidden) return
      const state = shown.get(api)
      if (!state || state === 'retry') void markSeen()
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
        <span className="font-medium">
          Plugins are here<span className="sr-only">. Explore plugins</span>
        </span>
        <TfChevronRight className="size-3 shrink-0" aria-hidden />
      </button>
      <span className="h-4 border-l border-border-subtle" aria-hidden />
      <button
        type="button"
        aria-label="Dismiss plugins announcement"
        className="flex size-11 shrink-0 items-center justify-center rounded-lg text-content-muted transition-colors hover:bg-surface-chat hover:text-content-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:size-9"
        onClick={() => setVisible(false)}
      >
        <TfBoxX className="size-4" aria-hidden />
      </button>
    </div>
  )
}
