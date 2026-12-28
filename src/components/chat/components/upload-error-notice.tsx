import { cn } from '@/components/ui/utils'
import { TfWarning, TfXmark } from '@tinfoilsh/tinfoil-icons'
import type { ReactNode } from 'react'

export type UploadError = {
  title: string
  description: ReactNode
}

export function UploadErrorNotice({
  error,
  onDismiss,
  dismissLabel = 'Dismiss upload error',
  className,
}: {
  error: UploadError | null
  onDismiss: () => void
  dismissLabel?: string
  className?: string
}) {
  if (!error) return null
  return (
    <div
      className={cn(
        'flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-xs text-content-secondary',
        className,
      )}
    >
      <TfWarning
        className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-destructive"
        aria-hidden="true"
      />
      <div role="alert" className="min-w-0 flex-1 space-y-0.5">
        <p className="font-medium text-content-primary">{error.title}</p>
        <p className="break-words text-content-secondary">
          {error.description}
        </p>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={dismissLabel}
        className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded text-content-secondary transition-colors hover:bg-surface-chat hover:text-content-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <TfXmark className="h-3 w-3" aria-hidden="true" />
      </button>
    </div>
  )
}
