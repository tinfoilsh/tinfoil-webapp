import { logError } from '@tinfoil/chat-client/logging'
import { cn } from '@tinfoil/chat-ui/utils'
import {
  TfLockLockedAnimated,
  TfLockOpenedAnimated,
} from '@tinfoilsh/tinfoil-icons/animated'
import {
  VERIFICATION_PATH,
  VERIFICATION_WINDOW_HEIGHT_PX,
  VERIFICATION_WINDOW_WIDTH_PX,
} from '../config'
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

// The verification center being opened, which a click meanwhile waits for
// rather than opening a second window.
let opening: Promise<void> | undefined

function openVerificationCenter(): Promise<void> {
  opening ??= openWindow().finally(() => {
    opening = undefined
  })
  return opening
}

// Opens the verification center in a window of its own, or brings forward
// the one already open.
async function openWindow() {
  const url = chrome.runtime.getURL(VERIFICATION_PATH)
  const [open] = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.TAB],
    documentUrls: [url],
  })
  if (open && open.windowId !== chrome.windows.WINDOW_ID_NONE) {
    await chrome.windows.update(open.windowId, { focused: true })
    return
  }
  await chrome.windows.create({
    url,
    type: 'popup',
    width: VERIFICATION_WINDOW_WIDTH_PX,
    height: VERIFICATION_WINDOW_HEIGHT_PX,
  })
}

// Whether the chat service the panel talks to proved it runs in a secure
// enclave, which opens the verification center to show how.
export function PrivacyStatus({ view }: { view: View }) {
  const { label, icon: Icon, className } = STATUSES[statusOf(view)]
  return (
    <button
      type="button"
      title="Open the verification center"
      onClick={() => {
        openVerificationCenter().catch((cause) =>
          logError('Unable to open the verification center', cause),
        )
      }}
      className={cn(
        'flex items-center gap-1 rounded text-xs underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      <Icon className="h-3.5 w-3.5 flex-none" aria-hidden="true" />
      {label}
    </button>
  )
}
