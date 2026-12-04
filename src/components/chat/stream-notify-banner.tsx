'use client'

import { TfBoxX } from '@tinfoilsh/tinfoil-icons'
import type { NotifyBannerState } from './hooks/use-stream-notify-banner'

interface StreamNotifyBannerProps {
  bannerState: NotifyBannerState
  onNotify: () => void
  onDismiss: () => void
}

function bannerMessage(state: NotifyBannerState): string {
  switch (state) {
    case 'confirmed':
      return "You'll be notified when the reply is ready."
    case 'failed':
      return "Notifications couldn't be enabled in this browser."
    default:
      return 'Want to be notified when the reply is ready?'
  }
}

/**
 * Inline offer rendered directly above the chat input while a reply has
 * been streaming for a while. Clicking Notify asks for notification
 * permission and registers a push for when the reply's run ends, so the user
 * can leave the tab.
 */
export function StreamNotifyBanner({
  bannerState,
  onNotify,
  onDismiss,
}: StreamNotifyBannerProps) {
  if (bannerState === 'hidden') return null

  const showActions = bannerState === 'offer' || bannerState === 'enabling'

  return (
    <div
      role="status"
      className="mb-2 flex items-center gap-2 rounded-2xl border border-border-subtle bg-surface-chat px-3 py-2 text-content-primary shadow-sm"
    >
      <p className="min-w-0 flex-1 text-sm">{bannerMessage(bannerState)}</p>
      <div className="flex flex-shrink-0 items-center gap-1.5">
        {showActions && (
          <button
            type="button"
            onClick={onNotify}
            disabled={bannerState === 'enabling'}
            className="rounded-lg bg-tinfoil-oak px-3 py-1 text-sm font-medium text-brand-dark transition-colors hover:bg-tinfoil-oak-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {bannerState === 'enabling' ? 'Enabling…' : 'Notify'}
          </button>
        )}
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-content-secondary transition-colors hover:bg-surface-chat-background hover:text-content-primary"
        >
          <TfBoxX className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}
