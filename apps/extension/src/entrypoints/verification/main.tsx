import type { VerificationDocument } from '@tinfoil/chat-client/verification-document'
import { StrictMode, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { VERIFICATION_CENTER_URL } from '../../config'
import { useSetting, verification } from '../../settings'
import '../../ui/styles'
import { useDarkMode } from '../../ui/theme'

const CENTER_ORIGIN = new URL(VERIFICATION_CENTER_URL).origin
const CENTER_READY = 'TINFOIL_VERIFICATION_CENTER_READY'
const DOCUMENT_REQUESTED = 'TINFOIL_REQUEST_VERIFICATION_DOCUMENT'
const DOCUMENT = 'TINFOIL_VERIFICATION_DOCUMENT'

// Hands the center the document to show, once there is one.
function show(
  frame: HTMLIFrameElement | null,
  document: VerificationDocument | null | undefined,
) {
  if (document)
    frame?.contentWindow?.postMessage(
      { type: DOCUMENT, document },
      CENTER_ORIGIN,
    )
}

// The verification center, showing what the side panel's verification of
// the chat service established, or where it was rejected. The center shows
// that it is verifying until a panel first verifies the service, and then
// the latest verification until another replaces it.
function VerificationWindow() {
  const isDarkMode = useDarkMode()
  const [established] = useSetting(verification)
  const frame = useRef<HTMLIFrameElement>(null)
  const shown = useRef(established)
  shown.current = established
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
    if (ready.current) show(frame.current, established)
  }, [established])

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
      className="block h-dvh w-full border-0 bg-surface-sidebar"
    />
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <VerificationWindow />
  </StrictMode>,
)
