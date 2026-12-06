'use client'

import { TfBoxX } from '@tinfoilsh/tinfoil-icons'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { PiSpinner } from 'react-icons/pi'
import { CONSTANTS } from './constants'
import type { NotifyBannerState } from './hooks/use-stream-notify-banner'

interface StreamNotifyBannerProps {
  bannerState: NotifyBannerState
  onNotify: () => void
  onNotifyAlways: () => void
  onDismiss: () => void
}

function bannerMessage(state: NotifyBannerState): string {
  switch (state) {
    case 'confirmed':
      return "You'll be notified when the reply is ready."
    case 'offerAlways':
      return "You'll be notified when the reply is ready. Would you like to always be notified?"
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
  onNotifyAlways,
  onDismiss,
}: StreamNotifyBannerProps) {
  const prefersReducedMotion = useReducedMotion()
  const showActions = bannerState === 'offer' || bannerState === 'enabling'
  const enabling = bannerState === 'enabling'
  // Collapsed, the banner keeps only the strip tucked under the input, so
  // the input does not move when the banner finishes leaving.
  const collapsed = prefersReducedMotion
    ? { opacity: 0 }
    : { opacity: 0, height: CONSTANTS.NOTIFY_BANNER_OVERLAP_PX }

  return (
    <AnimatePresence initial={false}>
      {bannerState !== 'hidden' && (
        <motion.div
          key="stream-notify-banner"
          className="overflow-hidden"
          style={{ marginBottom: -CONSTANTS.NOTIFY_BANNER_OVERLAP_PX }}
          initial={collapsed}
          animate={{ opacity: 1, height: 'auto' }}
          exit={collapsed}
          transition={{
            duration: CONSTANTS.NOTIFY_BANNER_ANIMATION_S,
            ease: 'easeOut',
          }}
        >
          <div
            role="status"
            className="rounded-t-3xl border border-b-0 border-border-subtle bg-surface-chat-background md:rounded-t-4xl"
          >
            <div className="flex items-center gap-2 py-2 pl-4 pr-2 md:pl-6">
              <p className="min-w-0 flex-1 text-sm text-content-secondary">
                {bannerMessage(bannerState)}
              </p>
              <div className="flex flex-shrink-0 items-center gap-1.5">
                {showActions && (
                  <button
                    type="button"
                    onClick={onNotify}
                    disabled={enabling}
                    aria-busy={enabling}
                    aria-label={enabling ? 'Enabling notifications' : 'Notify'}
                    className="relative rounded-lg bg-primary px-3 py-1 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed"
                  >
                    <span className={enabling ? 'invisible' : undefined}>
                      Notify
                    </span>
                    {enabling && (
                      <span className="absolute inset-0 flex items-center justify-center">
                        <PiSpinner
                          className="h-4 w-4 animate-spin"
                          aria-hidden="true"
                        />
                      </span>
                    )}
                  </button>
                )}
                {bannerState === 'offerAlways' && (
                  <button
                    type="button"
                    onClick={onNotifyAlways}
                    className="rounded-lg bg-primary px-3 py-1 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
                  >
                    Notify always
                  </button>
                )}
                <button
                  type="button"
                  onClick={onDismiss}
                  aria-label="Dismiss"
                  className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-content-secondary transition-colors hover:bg-surface-chat hover:text-content-primary"
                >
                  <TfBoxX className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
            <div
              aria-hidden="true"
              style={{ height: CONSTANTS.NOTIFY_BANNER_OVERLAP_PX }}
            />
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
