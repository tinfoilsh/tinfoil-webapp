import { cn } from '@/components/ui/utils'
import { Dialog } from '@headlessui/react'
import { TfTrash } from '@tinfoilsh/tinfoil-icons'
import { useState } from 'react'
import { PiSpinner } from 'react-icons/pi'

interface ConfirmedDeleteButtonProps {
  label: string
  pendingLabel: string
  title: string
  message: string
  isPending: boolean
  isDarkMode: boolean
  onConfirm: () => void
}

// A destructive action that asks in a dialog before it runs.
export function ConfirmedDeleteButton({
  label,
  pendingLabel,
  title,
  message,
  isPending,
  isDarkMode,
  onConfirm,
}: ConfirmedDeleteButtonProps) {
  const [isConfirming, setIsConfirming] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => setIsConfirming(true)}
        disabled={isPending}
        className={cn(
          'flex w-full shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md border px-3 py-2 text-sm font-medium transition-colors disabled:opacity-60 sm:w-52',
          isDarkMode
            ? 'border-red-500/40 bg-red-950/30 text-red-400 hover:bg-red-950/50'
            : 'border-red-300 bg-white text-red-600 hover:bg-red-100',
        )}
      >
        {isPending ? (
          <PiSpinner
            className="h-4 w-4 shrink-0 animate-spin"
            aria-hidden="true"
          />
        ) : (
          <TfTrash className="h-4 w-4 shrink-0" aria-hidden="true" />
        )}
        {isPending ? pendingLabel : label}
      </button>
      {isConfirming && (
        <Dialog
          open={isConfirming}
          onClose={() => setIsConfirming(false)}
          autoFocus
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50"
        >
          <Dialog.Panel className="mx-4 w-full max-w-sm rounded-site-lg border border-border-subtle bg-surface-card p-6 shadow-xl">
            <Dialog.Title
              as="h3"
              className="font-aeonik text-lg font-medium text-content-primary"
            >
              {title}
            </Dialog.Title>
            <Dialog.Description
              as="p"
              className="mt-3 text-sm text-content-secondary"
            >
              {message}
            </Dialog.Description>
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={() => setIsConfirming(false)}
                className={cn(
                  'flex-1 rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors',
                  isDarkMode
                    ? 'border-border-strong bg-surface-chat text-content-primary hover:bg-surface-chat/80'
                    : 'border-border-subtle bg-white text-content-primary hover:bg-gray-50',
                )}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsConfirming(false)
                  onConfirm()
                }}
                className={cn(
                  'flex-1 rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors',
                  isDarkMode
                    ? 'border-red-500/30 bg-red-950/30 text-red-400 hover:bg-red-950/50'
                    : 'border-red-300 bg-red-50 text-red-600 hover:bg-red-100',
                )}
              >
                Delete
              </button>
            </div>
          </Dialog.Panel>
        </Dialog>
      )}
    </>
  )
}
