import {
  Dialog,
  DialogPanel,
  Transition,
  TransitionChild,
} from '@headlessui/react'
import type { VerificationDocument } from '@tinfoil/chat-client/verification-document'
import { TfBoxX } from '@tinfoilsh/tinfoil-icons'
import { useEffect, useRef } from 'react'
import { VERIFICATION_CENTER_URL } from '../config'

const CENTER_ORIGIN = new URL(VERIFICATION_CENTER_URL).origin
const CENTER_READY = 'TINFOIL_VERIFICATION_CENTER_READY'
const DOCUMENT_REQUESTED = 'TINFOIL_REQUEST_VERIFICATION_DOCUMENT'
const DOCUMENT = 'TINFOIL_VERIFICATION_DOCUMENT'

// Hands the center the document to show, once there is one.
function show(
  frame: HTMLIFrameElement | null,
  document: VerificationDocument | undefined,
) {
  if (document)
    frame?.contentWindow?.postMessage(
      { type: DOCUMENT, document },
      CENTER_ORIGIN,
    )
}

// The verification center's page, showing what the panel's verification of
// the chat service established, or where it was rejected. The center shows
// that it is verifying until the panel has verified the service.
function CenterFrame({
  verification,
  isDarkMode,
}: {
  verification?: VerificationDocument
  isDarkMode: boolean
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const shown = useRef(verification)
  shown.current = verification
  // The center has said it is ready for a document.
  const ready = useRef(false)

  useEffect(() => {
    const listen = (event: MessageEvent) => {
      if (
        event.origin !== CENTER_ORIGIN ||
        event.source !== frame.current?.contentWindow
      )
        return
      if (event.data?.type === CENTER_READY) {
        ready.current = true
        show(frame.current, shown.current)
      } else if (event.data?.type === DOCUMENT_REQUESTED)
        show(frame.current, shown.current)
    }
    addEventListener('message', listen)
    return () => removeEventListener('message', listen)
  }, [])

  useEffect(() => {
    if (ready.current) show(frame.current, verification)
  }, [verification])

  const source = new URL(VERIFICATION_CENTER_URL)
  source.searchParams.set('darkMode', String(isDarkMode))
  source.searchParams.set('type', 'chat')
  return (
    <iframe
      ref={frame}
      src={source.href}
      title="Tinfoil Verification Center"
      referrerPolicy="no-referrer"
      sandbox="allow-scripts allow-same-origin allow-popups"
      className="block h-full w-full border-0"
    />
  )
}

// The verification center, slid over the panel.
export function VerificationCenter({
  isOpen,
  onClose,
  verification,
  isDarkMode,
}: {
  isOpen: boolean
  onClose: () => void
  verification?: VerificationDocument
  isDarkMode: boolean
}) {
  return (
    <Transition show={isOpen}>
      <Dialog
        onClose={onClose}
        aria-label="Verification center"
        className="relative z-50"
      >
        <TransitionChild
          enter="transition-transform duration-300 ease-out"
          enterFrom="translate-x-full"
          enterTo="translate-x-0"
          leave="transition-transform duration-200 ease-in"
          leaveFrom="translate-x-0"
          leaveTo="translate-x-full"
        >
          <DialogPanel className="fixed inset-0 bg-surface-sidebar motion-reduce:transition-none">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close verification center"
              className="absolute right-4 top-4 z-10 rounded-lg border border-border-subtle bg-surface-chat p-2 text-content-secondary shadow-sm transition-colors hover:text-content-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <TfBoxX className="h-5 w-5" aria-hidden="true" />
            </button>
            <CenterFrame verification={verification} isDarkMode={isDarkMode} />
          </DialogPanel>
        </TransitionChild>
      </Dialog>
    </Transition>
  )
}
