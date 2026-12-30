'use client'

import { useCurrentWorkspace } from '@/services/workspaces'
import type { CreditsOffer } from '@tinfoil/chat-client/chat-credential'
import {
  API_CREDITS_TITLE,
  apiCreditsTerms,
  CONTINUE_WITH_CREDITS,
  DECLINE_API_CREDITS,
} from '@tinfoil/chat-ui/api-credits'

// Asks the user to keep chatting with the API credits offered at the hourly
// limit, which the workspace's owner pays.
export function ApiCreditsConfirmation({
  offer,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  offer: CreditsOffer
  busy: boolean
  error: string | null
  onConfirm: () => void
  onCancel: () => void
}) {
  const workspace = useCurrentWorkspace()
  return (
    <section
      aria-label={API_CREDITS_TITLE}
      className="mb-2 rounded-2xl border border-border-subtle bg-surface-raised p-4 text-left font-aeonik"
    >
      <p role="status" className="text-sm font-medium text-content-primary">
        {API_CREDITS_TITLE}
      </p>
      <p className="mt-1 text-sm text-content-secondary">
        {apiCreditsTerms(offer, workspace)}
      </p>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="mt-3 flex items-center justify-end gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className="rounded-lg px-3 py-2 text-sm text-content-secondary hover:bg-surface-muted disabled:opacity-50"
        >
          {DECLINE_API_CREDITS}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onConfirm}
          className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
        >
          {CONTINUE_WITH_CREDITS}
        </button>
      </div>
    </section>
  )
}
