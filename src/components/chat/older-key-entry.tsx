import { AddOlderKeyModal } from '@/components/modals/add-older-key-modal'
import { cn } from '@/components/ui/utils'
import { olderKeyNeeded } from '@/services/keys/older-key'
import { logError } from '@/utils/error-handling'
import { useEffect, useState } from 'react'

interface OlderKeyEntryProps {
  isDarkMode: boolean
}

/**
 * Offers to add an older key while some of the account's chats are sealed
 * with a key it no longer has, and nothing otherwise.
 */
export function OlderKeyEntry({ isDarkMode }: OlderKeyEntryProps) {
  const [needed, setNeeded] = useState(false)
  const [checks, setChecks] = useState(0)
  const [adding, setAdding] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    olderKeyNeeded(controller.signal)
      .then(setNeeded)
      .catch((error) => {
        if (controller.signal.aborted) return
        logError('Failed to check for chats sealed with an older key', error, {
          component: 'OlderKeyEntry',
          action: 'check',
        })
      })
    return () => controller.abort()
  }, [checks])

  if (!needed) return null

  return (
    <div
      className={cn(
        'space-y-3 rounded-lg border border-border-subtle p-4',
        isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
      )}
    >
      <div>
        <p className="text-sm font-medium text-content-primary">
          Some chats are sealed with an older key
        </p>
        <p className="mt-1 text-xs text-content-muted">
          Add the key you used before to recover them under your current key.
        </p>
      </div>
      <button
        type="button"
        onClick={() => setAdding(true)}
        className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
      >
        Add an older key
      </button>
      <AddOlderKeyModal
        isOpen={adding}
        isDarkMode={isDarkMode}
        onClose={(resealed) => {
          setAdding(false)
          if (resealed) setChecks((count) => count + 1)
        }}
      />
    </div>
  )
}
