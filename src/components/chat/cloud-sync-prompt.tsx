import { TfBoxX, TfChevronRight } from '@tinfoilsh/tinfoil-icons'
import { TfRefreshTwoArrowsAnimated } from '@tinfoilsh/tinfoil-icons/animated'

export function CloudSyncPrompt({
  mode,
  onOpen,
  onDismiss,
}: {
  mode: 'passkey' | 'key' | 'setup' | 'retry'
  onOpen: () => void
  onDismiss: () => void
}) {
  return (
    <div className="relative mb-3 w-full rounded-xl border border-border-subtle bg-surface-chat-background text-sm text-content-secondary transition-colors hover:bg-surface-chat">
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={onOpen}
        className="group flex w-full items-start gap-3 rounded-xl py-2.5 pl-3 pr-11 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <TfRefreshTwoArrowsAnimated
          className="size-5 shrink-0 text-highlight"
          aria-hidden
        />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="inline-flex items-center gap-1 font-medium text-content-primary">
            {mode === 'retry'
              ? 'Retry Cloud Sync'
              : mode === 'setup'
                ? 'Enable Cloud Sync'
                : 'Unlock Cloud Sync'}
            <TfChevronRight
              className="size-3 transition-transform group-hover:translate-x-0.5"
              aria-hidden
            />
          </span>
          <span className="text-pretty text-xs leading-[1.125rem] sm:text-sm">
            {mode === 'retry'
              ? 'We couldn’t check for a backup. Check your connection and try again.'
              : mode === 'setup'
                ? 'Back up your encrypted chats, sync across devices, and use Bunkers.'
                : `Use your ${mode === 'passkey' ? 'passkey' : 'encryption key'} to open your saved chats on this device.`}
          </span>
        </span>
      </button>
      <button
        type="button"
        aria-label="Dismiss Cloud Sync suggestion"
        onClick={onDismiss}
        className="absolute right-0 top-0 flex size-11 items-center justify-center rounded-lg text-content-muted transition-colors hover:text-content-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <TfBoxX className="size-4" aria-hidden />
      </button>
    </div>
  )
}
