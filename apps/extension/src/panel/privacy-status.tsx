import { cn } from '@tinfoil/chat-ui/utils'
import {
  TfLockLockedAnimated,
  TfLockOpenedAnimated,
} from '@tinfoilsh/tinfoil-icons/animated'
import type { View } from '../messages'

type PrivacyStatus = 'verified' | 'verifying' | 'failed'

const STATUSES = {
  verified: {
    label: 'Privacy verified',
    icon: TfLockLockedAnimated,
    className: 'text-highlight',
  },
  verifying: {
    label: 'Verifying privacy…',
    icon: TfLockOpenedAnimated,
    className: 'animate-pulse text-content-muted motion-reduce:animate-none',
  },
  failed: {
    label: 'Privacy not verified',
    icon: TfLockOpenedAnimated,
    className: 'text-red-500',
  },
} as const

// How verifying the chat service went: it passed, it has not ended, or it
// was rejected or could not be done.
function statusOf({ verified, verification, error }: View): PrivacyStatus {
  if (verified) return 'verified'
  return verification || error ? 'failed' : 'verifying'
}

// Whether the chat service the panel talks to proved it runs in a secure
// enclave, which opens the verification center to show how.
export function PrivacyStatus({
  view,
  onOpen,
}: {
  view: View
  onOpen: () => void
}) {
  const { label, icon: Icon, className } = STATUSES[statusOf(view)]
  return (
    <button
      type="button"
      title="Open the verification center"
      aria-haspopup="dialog"
      onClick={onOpen}
      className={cn(
        'flex items-center gap-1 rounded text-xs font-medium underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      <Icon className="h-3.5 w-3.5 flex-none" aria-hidden="true" />
      {label}
    </button>
  )
}
