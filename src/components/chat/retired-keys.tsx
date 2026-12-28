import { toast } from '@/hooks/use-toast'
import { encryptionService } from '@/services/encryption/encryption-service'
import { logError } from '@/utils/error-handling'
import { TfCopy, TfKey } from '@tinfoilsh/tinfoil-icons'
import { useState } from 'react'
import { cn } from '../ui/utils'
import { ConfirmedDeleteButton } from './confirmed-delete-button'

/**
 * The keys a start fresh replaced, for the user to copy or delete. They sync
 * nothing, and only open copies of the chats from before the reset.
 */
export function RetiredKeys({ isDarkMode }: { isDarkMode: boolean }) {
  const [, setDeletions] = useState(0)
  const keys = encryptionService.getRetiredKeys()
  if (keys.length === 0) return null

  const copy = async (key: string) => {
    try {
      await navigator.clipboard.writeText(key)
      toast({ title: 'Old key copied' })
    } catch (error) {
      logError('Failed to copy an old encryption key', error, {
        component: 'RetiredKeys',
        action: 'copy',
      })
      toast({ title: 'Could not copy the key', variant: 'destructive' })
    }
  }

  return (
    <section
      aria-label="Old keys"
      className={cn(
        'rounded-lg border border-border-subtle',
        isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
      )}
    >
      <div className="flex items-center gap-2 p-4">
        <TfKey className="h-4 w-4 text-content-muted" aria-hidden="true" />
        <h3 className="font-aeonik text-sm font-medium text-content-secondary">
          Old Keys
        </h3>
      </div>
      <div className="space-y-3 border-t border-border-subtle p-4">
        <p className="text-xs text-content-muted">
          Cloud Sync was started fresh, so these keys no longer sync anything.
          You may need one to recover chats from before the reset.
        </p>
        {keys.map(({ key, retiredAt }, index) => (
          <div
            key={key}
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <span className="text-sm text-content-primary">
              Old key {index + 1}, replaced{' '}
              {new Date(retiredAt).toLocaleDateString()}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void copy(key)}
                className="flex items-center gap-2 rounded-md border border-border-subtle px-3 py-2 text-sm font-medium text-content-primary transition-colors hover:bg-surface-chat"
              >
                <TfCopy className="h-4 w-4" aria-hidden="true" />
                Copy
              </button>
              <ConfirmedDeleteButton
                label="Delete old key"
                pendingLabel="Deleting…"
                title="Delete this old key?"
                message="Without this key, chats from before the reset can never be recovered, not even by Tinfoil. This cannot be undone."
                isPending={false}
                isDarkMode={isDarkMode}
                onConfirm={() => {
                  encryptionService.deleteRetiredKey(key)
                  setDeletions((count) => count + 1)
                }}
              />
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
