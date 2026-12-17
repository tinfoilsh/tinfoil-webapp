import { KeyQrScanner } from '@/components/modals/key-qr-scanner'
import { Modal, ModalDescription, ModalTitle } from '@/components/ui/modal'
import { cn } from '@/components/ui/utils'
import { useHasCamera } from '@/hooks/use-has-camera'
import { extractKeyFromPEM } from '@/services/keys/backup-key-text'
import {
  addOlderKey,
  ResealUnavailableError,
  type OlderKeyOutcome,
} from '@/services/keys/older-key'
import { logError } from '@/utils/error-handling'
import { ArrowUpTrayIcon } from '@heroicons/react/24/outline'
import { TfQrCodeScan } from '@tinfoilsh/tinfoil-icons'
import { useEffect, useRef, useState } from 'react'

interface AddOlderKeyModalProps {
  isOpen: boolean
  // Told once the account's rows may have changed, as a reseal ended.
  onClose: (resealed: boolean) => void
  isDarkMode: boolean
}

function chats(count: number): string {
  return `${count} ${count === 1 ? 'chat' : 'chats'}`
}

function describeOutcome(outcome: OlderKeyOutcome): string {
  switch (outcome.kind) {
    case 'invalid':
      return "That isn't a valid encryption key."
    case 'current':
      return "That's your current key."
    case 'recovered':
      return outcome.left > 0
        ? `${chats(outcome.recovered)} recovered; ${outcome.left} still ${outcome.left === 1 ? 'needs' : 'need'} another key.`
        : `${chats(outcome.recovered)} recovered.`
    case 'opensNone':
      return 'This key opens none of the remaining chats.'
  }
}

/**
 * Takes a key the user used before, typed, uploaded or scanned, and has
 * the chats only it opens resealed under the account's current key.
 */
export function AddOlderKeyModal({
  isOpen,
  onClose,
  isDarkMode,
}: AddOlderKeyModalProps) {
  const [text, setText] = useState('')
  const [scanning, setScanning] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [resealed, setResealed] = useState(false)
  // The text a reseal last ran for, which the primary action adds no more.
  const [added, setAdded] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const hasCamera = useHasCamera()
  const abort = useRef<AbortController | null>(null)

  useEffect(() => () => abort.current?.abort(), [])

  const close = () => {
    abort.current?.abort()
    setText('')
    setScanning(false)
    setBusy(false)
    setMessage(null)
    setResealed(false)
    setAdded(null)
    // A reseal cut off as the dialog closes may still have changed the rows.
    onClose(resealed || busy)
  }

  const canAdd = text.trim() !== '' && text !== added

  const handleFile = async (file: File) => {
    const key = extractKeyFromPEM(await file.text())
    if (key) {
      setText(key)
      setMessage(null)
    } else {
      setMessage('This file holds no encryption key.')
    }
  }

  const handleAdd = async () => {
    const controller = new AbortController()
    abort.current = controller
    setBusy(true)
    setMessage(null)
    try {
      const outcome = await addOlderKey(text, controller.signal)
      if (outcome.kind === 'recovered' || outcome.kind === 'opensNone') {
        setResealed(true)
        setAdded(text)
      }
      setMessage(describeOutcome(outcome))
    } catch (error) {
      if (controller.signal.aborted) return
      logError('Failed to add an older key', error, {
        component: 'AddOlderKeyModal',
        action: 'handleAdd',
      })
      setMessage(
        error instanceof ResealUnavailableError
          ? error.message
          : "Your chats couldn't be checked right now. Try again in a moment.",
      )
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={close}>
      <ModalTitle>Add an older key</ModalTitle>
      <ModalDescription className="mt-1">
        Enter, upload or scan a key you used before. The chats it opens are
        resealed under your current key, which stays the one your chats use.
      </ModalDescription>

      {scanning ? (
        <div className="mt-4 flex justify-center">
          <KeyQrScanner
            onScan={(scanned) => {
              setText(scanned.trim())
              setScanning(false)
            }}
            onClose={() => setScanning(false)}
          />
        </div>
      ) : (
        <form
          className="mt-4 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (!busy && text.trim()) void handleAdd()
          }}
        >
          <input
            type="text"
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="Enter an older key"
            autoComplete="off"
            disabled={busy}
            className={cn(
              'flex-1 rounded-lg border border-border-subtle px-3 py-2 text-sm text-content-primary placeholder:text-content-muted focus:outline-none focus:ring-2 focus:ring-border-strong',
              isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
            )}
          />
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) void handleFile(file)
              event.target.value = ''
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={busy}
            title="Upload PEM file"
            className="shrink-0 rounded-lg border border-border-subtle p-2 text-content-secondary hover:text-content-primary"
          >
            <ArrowUpTrayIcon className="h-5 w-5" aria-hidden="true" />
          </button>
          {hasCamera && (
            <button
              type="button"
              onClick={() => setScanning(true)}
              disabled={busy}
              title="Scan QR code"
              className="shrink-0 rounded-lg border border-border-subtle p-2 text-content-secondary hover:text-content-primary"
            >
              <TfQrCodeScan className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
        </form>
      )}

      {message && (
        <p role="status" className="mt-3 text-sm text-content-secondary">
          {message}
        </p>
      )}

      <button
        type="button"
        onClick={() => (canAdd ? void handleAdd() : close())}
        disabled={busy || scanning || (!canAdd && !resealed)}
        className="mt-4 flex w-full items-center justify-center rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy
          ? 'Recovering chats...'
          : canAdd || !resealed
            ? 'Add key'
            : 'Done'}
      </button>
    </Modal>
  )
}
