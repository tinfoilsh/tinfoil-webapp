import { cn } from '@/components/ui/utils'
import {
  importTinfoilArchive,
  type ImportTarget,
  type RestoreResult,
} from '@/services/harness/archives'
import {
  describeArchiveError,
  describeImportFailure,
} from '@/services/harness/import-failure-copy'
import { logError } from '@/utils/error-handling'
import { ArrowUpTrayIcon } from '@heroicons/react/24/outline'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isExportManifest } from './import-manifest'

const INITIAL_RESTORE_PHASE = 'uploading'
// The kinds of cloud data a restore's job counts, as the user reads them.
const RESTORED_KIND_LABELS = new Map([
  ['project', 'projects'],
  ['document', 'project documents'],
  ['chat', 'cloud chats'],
])

function restoreMessage(result: RestoreResult, refreshFailed: boolean) {
  if (refreshFailed)
    return result.state === 'partial'
      ? 'Import finished with warnings. Reload to see imported chats.'
      : 'Import complete. Reload to see imported chats.'
  switch (result.state) {
    case 'pending':
      return "The cloud restore is still running. We'll email you when it finishes."
    case 'interrupted':
      return "The cloud restore was interrupted before we could confirm the result. We'll email you whether it finished or failed."
    case 'failed':
      return `The cloud restore failed. ${describeImportFailure(
        result.status?.failureReason ?? result.status?.failure_reason,
        'backup_restore',
      )}`
    case 'partial':
      return 'Import finished with warnings.'
    case 'completed':
      return 'Import complete.'
  }
}

export function TinfoilImport({
  destination,
  ownerId,
  isDarkMode = true,
  disabled,
  onBusyChange,
  onChatsUpdated,
  onProjectsUpdated,
}: {
  destination: ImportTarget | 'choice'
  ownerId?: string
  isDarkMode?: boolean
  disabled?: boolean
  onBusyChange?: (busy: boolean) => void
  onChatsUpdated?: () => void | Promise<void>
  // A backup can restore projects as well as chats.
  onProjectsUpdated?: () => void | Promise<void>
}) {
  const input = useRef<HTMLInputElement>(null)
  const controller = useRef<AbortController | null>(null)
  const started = useRef(false)
  const dismissed = useRef(false)
  const guard = useRef({ destination, ownerId })
  const [restoreToCloud, setRestoreToCloud] = useState(false)
  const target =
    destination === 'choice'
      ? restoreToCloud
        ? 'cloud'
        : 'device'
      : destination
  const [busy, setBusy] = useState(false)
  const [stored, setStored] = useState(0)
  const [phase, setPhase] = useState(INITIAL_RESTORE_PHASE)
  const [result, setResult] = useState<RestoreResult | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  // prettier-ignore
  useEffect(() => () => { if (!started.current) controller.current?.abort() }, [])
  useLayoutEffect(() => {
    const changed =
      guard.current.destination !== destination ||
      guard.current.ownerId !== ownerId
    guard.current = { destination, ownerId }
    if (changed) {
      controller.current?.abort()
      controller.current = null
      if (input.current) input.current.value = ''
      started.current = false
      dismissed.current = false
      setRestoreToCloud(false)
      onBusyChange?.(false)
      setBusy(false)
      setPhase(INITIAL_RESTORE_PHASE)
      setResult(null)
      setMessage(null)
    }
  }, [destination, ownerId, onBusyChange])

  const restore = async (file: File) => {
    if (!ownerId || disabled || busy) return
    if (isExportManifest(file)) {
      if (input.current) input.current.value = ''
      setResult(null)
      setMessage('Select a Tinfoil export or open your Claude manifest under Import from Claude.')
      return
    }
    const current = new AbortController()
    controller.current = current
    const isCurrent = () =>
      controller.current === current && !current.signal.aborted
    started.current = false
    dismissed.current = false
    onBusyChange?.(true)
    setBusy(true)
    setStored(0)
    setResult(null)
    setMessage(null)
    let imported = 0
    try {
      const next = await importTinfoilArchive(file, target, current.signal, {
        onStored: (count) => {
          if (!isCurrent()) return
          imported = count
          setStored(count)
        },
        onStarted: (status) => {
          if (!isCurrent()) return
          started.current = true
          setPhase(status.phase ?? 'running')
        },
        // prettier-ignore
        onPhase: (value) => { if (isCurrent() && !dismissed.current && value) setPhase(value) },
      })
      if (!isCurrent()) return
      let refreshFailed = false
      const finished = next.state === 'completed' || next.state === 'partial'
      if (finished || next.stored > 0) {
        try {
          await onChatsUpdated?.()
          if (isCurrent() && finished && target === 'cloud')
            await onProjectsUpdated?.()
        } catch {
          refreshFailed = finished
        }
      }
      if (!isCurrent()) return
      if (!dismissed.current || next.state !== 'pending') {
        setResult(next)
        setMessage(restoreMessage(next, refreshFailed))
      }
    } catch (cause) {
      if (!isCurrent()) return
      const failure =
        describeArchiveError(cause) ??
        (cause instanceof Error ? cause.message : 'Import failed')
      setMessage(
        imported
          ? `${failure} ${imported} ${imported === 1 ? 'chat was' : 'chats were'} imported before the error.`
          : failure,
      )
      if (imported) {
        try {
          await onChatsUpdated?.()
        } catch (error) {
          logError('Failed to refresh partially imported chats', error, {
            component: 'TinfoilImport',
          })
        }
      }
    } finally {
      if (controller.current === current) {
        controller.current = null
        onBusyChange?.(false)
        setBusy(false)
        if (input.current) input.current.value = ''
      }
    }
  }

  if (!ownerId) return null
  const progress = started.current
    ? `Enclave restore: ${phase}...`
    : stored
      ? `${stored} ${stored === 1 ? 'chat' : 'chats'} imported so far`
      : 'Uploading file...'

  return (
    <div className="space-y-3">
      <div className="font-aeonik-fono text-xs text-content-muted">
        Select a Tinfoil export, backup, or recovery file (ZIP or JSON).{' '}
        {target === 'cloud'
          ? 'Import chats, projects, and files into your encrypted account. Backups keep local chats on this device.'
          : 'Chats and files stay on this device. Projects require cloud storage.'}
      </div>
      {destination === 'choice' && (
        <label className="flex w-fit cursor-pointer items-center gap-2 font-aeonik-fono text-xs text-content-secondary">
          <input
            type="checkbox"
            className="h-4 w-4 accent-primary"
            checked={restoreToCloud}
            disabled={busy || disabled}
            onChange={(event) => setRestoreToCloud(event.target.checked)}
          />
          Import to my encrypted account
        </label>
      )}
      <input
        ref={input}
        type="file"
        accept=".json,.zip,application/zip"
        disabled={busy || disabled}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void restore(file)
        }}
      />
      <button
        type="button"
        disabled={busy || disabled}
        onClick={() => input.current?.click()}
        className={cn(
          'flex w-full items-center justify-center gap-2 rounded-lg border border-border-subtle px-4 py-2.5 text-sm font-medium transition-colors',
          busy || disabled
            ? 'cursor-not-allowed opacity-50'
            : 'hover:bg-surface-chat',
          isDarkMode
            ? 'bg-surface-chat text-content-primary'
            : 'bg-surface-sidebar text-content-primary',
        )}
      >
        <ArrowUpTrayIcon className="h-4 w-4" aria-hidden="true" />
        Select File
      </button>
      {busy && !dismissed.current && (
        <div className="mt-3 flex items-center justify-between text-xs text-content-muted">
          {/* prettier-ignore */}
          <span>{progress}</span>
          <button
            type="button"
            className="font-medium text-content-primary hover:underline"
            onClick={() => {
              if (!started.current) return controller.current?.abort()
              dismissed.current = true
              // prettier-ignore
              setMessage("The enclave restore continues. We'll email you when it finishes.")
            }}
          >
            {started.current ? 'Close' : 'Cancel'}
          </button>
        </div>
      )}
      {message && (
        <p className="mt-3 text-xs text-content-primary" role="status">
          {message}
        </p>
      )}
      {result &&
        result.state !== 'pending' &&
        result.state !== 'interrupted' && (
          <ul className="mt-2 space-y-1 text-xs text-content-muted">
            {Object.entries(result.status?.counts ?? {}).map(
              ([kind, value]) => (
                <li key={kind}>
                  {RESTORED_KIND_LABELS.get(kind) ?? kind}: {value.imported}{' '}
                  imported, {value.skipped} skipped, {value.failed} failed,{' '}
                  {value.blocked} blocked
                </li>
              ),
            )}
            {(result.stored > 0 || result.skipped > 0) && (
              <li>
                chats on this device: {result.stored} imported, {result.skipped}{' '}
                skipped
              </li>
            )}
            {[...result.warnings, ...(result.status?.warnings ?? [])].map(
              (warning, index) => (
                <li key={`warning-${index}`}>{warning}</li>
              ),
            )}
            {(result.status?.errors ?? []).map((error, index) => (
              <li key={`error-${index}`}>{error}</li>
            ))}
          </ul>
        )}
    </div>
  )
}
