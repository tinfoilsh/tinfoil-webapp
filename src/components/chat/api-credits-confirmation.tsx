'use client'

import { useCurrentWorkspace } from '@/services/workspaces'
import type { CreditsOffer } from '@tinfoil/chat-client/chat-credential'
import {
  API_CREDITS_TITLE,
  apiCreditsTerms,
  DECLINE_API_CREDITS,
  USE_API_CREDITS,
} from '@tinfoil/chat-ui/api-credits'
import { ConfirmDialog } from './components/confirm-dialog'

// Asks the user to keep chatting with the API credits offered at the hourly
// limit, which the workspace's owner pays.
export function ApiCreditsConfirmation({
  offer,
  onConfirm,
  onCancel,
}: {
  offer: CreditsOffer | null
  onConfirm: () => void
  onCancel: () => void
}) {
  const workspace = useCurrentWorkspace()
  return (
    <ConfirmDialog
      isOpen={!!offer}
      title={API_CREDITS_TITLE}
      description={offer ? apiCreditsTerms(offer, workspace) : undefined}
      confirmLabel={USE_API_CREDITS}
      cancelLabel={DECLINE_API_CREDITS}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  )
}
