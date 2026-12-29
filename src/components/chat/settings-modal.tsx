import { AutoLockSettings } from '@/components/auto-lock/auto-lock-settings'
import { TextureGrid } from '@/components/texture-grid'
import { cn } from '@/components/ui/utils'
import { UserAvatar } from '@/components/user-avatar'
import { API_BASE_URL } from '@/config'
import {
  DEFAULT_WEB_FETCH_MAX_CHARS,
  formatWebFetchMaxChars,
  PROMPT_INJECTION_CHECK_FEATURE,
  WEB_FETCH_MAX_CHAR_OPTIONS,
  WEB_FETCH_MAX_CHARS_FEATURE,
} from '@/constants/chat'
import {
  APP_STORE_SUBSCRIPTIONS_URL,
  DASHBOARD_URL,
  PERSONAL_SUBSCRIPTIONS_URL,
  PLAY_STORE_SUBSCRIPTIONS_URL,
  PRIVACY_POLICY_URL,
  TERMS_URL,
} from '@/constants/external-links'
import { PLUGINS_TAB, type SettingsTab } from '@/constants/settings-tabs'
import { useProjects } from '@/hooks/use-projects'
import { useRateLimit } from '@/hooks/use-rate-limit'
import {
  DEFAULT_REVENUECAT_STORE,
  useSubscriptionDetails,
  type ChatSubscriptionStore,
} from '@/hooks/use-subscription-status'
import { useToast } from '@/hooks/use-toast'
import { authTokenManager, AuthTokenUnavailableError } from '@/services/auth'
import {
  exportArchive,
  exportClaudeProjects,
  ImportSequenceError,
  importStatus,
  runImports,
  type ImportSequenceOptions,
  type ImportSequenceResult,
  type ImportStatusResponse,
  type ImportTarget,
} from '@/services/harness/archives'
import {
  describeArchiveError,
  describeImportFailure,
} from '@/services/harness/import-failure-copy'
import { deleteAllProjects } from '@/services/harness/projects'
import {
  ALWAYS_NOTIFY_FEATURE,
  CONNECTORS_FEATURE,
  ERROR_CODES,
  KEEP_PINNED_FEATURE,
} from '@/services/harness/protocol'
import {
  reportProfileError,
  useHarness,
  useProfileSetting,
  useSessionFeature,
} from '@/services/harness/provider'
import { reportHarnessError } from '@/services/harness/runtime'
import { HarnessError } from '@/services/harness/sse'
import { useLocalChatsSetting } from '@/services/harness/storage-mode'
import { validateCurrentPrimaryKey } from '@/services/keys/cloud-key-preflight'
import {
  pushNotificationsAvailable,
  pushPermissionDenied,
  unregisterPushDevice,
} from '@/services/notifications/push-notifications'
import {
  deletePasskeyCredential,
  describePasskeySetupFailure,
  getLocalPasskeyCredentialId,
  getRoamingPasskeyCredentialIds,
  loadPasskeyCredentials,
  type PasskeyCredentialEntry,
} from '@/services/passkey'
import { useReloadHold } from '@/services/reload-when-updated'
import { READ_ALOUD_SPEEDS, useReadAloudSpeed } from '@/services/speech/speed'
import { useCurrentWorkspace } from '@/services/workspaces'
import { TINFOIL_COLORS } from '@/theme/colors'
import {
  clearExplicitSignoutIntent,
  requestExplicitSignout,
} from '@/utils/auth-signout-intent'
import {
  recordCloudSyncPreference,
  setLocalOnlyModeEnabled,
} from '@/utils/cloud-sync-settings'
import { logError } from '@/utils/error-handling'
import { formatFileSize } from '@/utils/format-file-size'
import {
  clearPersonalizationDetails,
  type PersonalizationSettings,
} from '@/utils/personalization-settings'
import {
  hideSignoutProgress,
  showSignoutProgress,
} from '@/utils/signout-progress'
import { useAuth, useUser } from '@clerk/react'
import { Dialog } from '@headlessui/react'
import { ArrowUpTrayIcon } from '@heroicons/react/24/outline'
import {
  creditsChoice,
  creditsMetadataPatch,
  DEFAULT_API_CREDITS_ENABLED,
} from '@tinfoil/chat-client/api-credits-consent'
import {
  RESPONSE_LANGUAGES,
  SYSTEM_RESPONSE_LANGUAGE,
} from '@tinfoil/chat-client/response-language'
import {
  CHAT_PLAN,
  CHAT_PLANS,
  PRO_PLAN,
  usageWindows,
} from '@tinfoil/chat-client/usage-limit'
import { DEFAULT_ACCENT, normalizeAccent } from '@tinfoil/chat-ui/accent'
import { AccentPicker } from '@tinfoil/chat-ui/accent-picker'
import {
  API_CREDITS_SETTING_LABEL,
  apiCreditsSettingDetail,
} from '@tinfoil/chat-ui/api-credits'
import { ToggleSwitch } from '@tinfoil/chat-ui/toggle-switch'
import {
  TfBoxCheckmark,
  TfBoxX,
  TfCard,
  TfCloudSync,
  TfComputer,
  TfDownload,
  TfEye,
  TfEyeSlash,
  TfGlobe,
  TfKey,
  TfMoon,
  TfNumber1,
  TfNumber2,
  TfNumber3,
  TfNumber4,
  TfPersonKey,
  TfSignIn,
  TfSunLightMode,
} from '@tinfoilsh/tinfoil-icons'
import {
  TfAdjustmentToggleAnimated,
  TfChat2Animated,
  TfChevronDownAnimated,
  TfChevronRightAnimated,
  TfExternalLinkAnimated,
  TfLightbulbAnimated,
  TfPersonAnimated,
  TfPluginsAnimated,
  TfPlusAnimated,
  TfShieldCheckAnimated,
  TfShieldWithExclamationAnimated,
  TfStackAnimated,
  TfToolsAnimated,
} from '@tinfoilsh/tinfoil-icons/animated'
import { AnimatePresence, motion } from 'framer-motion'
import Link from 'next/link'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { BsQrCode } from 'react-icons/bs'
import { PiSpinner } from 'react-icons/pi'
import QRCode from 'react-qr-code'
import {
  ChatExportStatus,
  describeExportWarnings,
  type ChatExportState,
} from './chat-export-status'
import {
  CloudSyncHealthCard,
  CloudSyncStatusLine,
} from './cloud-sync-health-card'
import { ConfirmedDeleteButton } from './confirmed-delete-button'
import { ConnectorsSettings } from './connectors-settings'
import { CONSTANTS } from './constants'
import { useAlwaysNotify } from './hooks/use-always-notify'
import { normalizeChatFont, type ChatFont } from './hooks/use-chat-font'
import {
  CHAT_TEXT_SIZES,
  setChatTextSize,
  useChatTextSize,
} from './hooks/use-chat-text-size'
import { usePromptLibrary } from './hooks/use-prompt-library'
import { ImportFileList } from './import-file-list'
import { MfaSettingsCard } from './mfa-settings-card'
import { NativeBackupExport } from './native-backup-export'
import { NativeBackupRestore } from './native-backup-restore'
import type { PromptPreset } from './prompts/types'
import { RateLimitUsage } from './rate-limit-usage'
import { RetiredKeys } from './retired-keys'
import { SafeguardsSettings } from './safeguards-settings'
import { SettingsPicker } from './settings-picker'
import {
  canDeleteAllProjects,
  canTransferProjectData,
} from './settings-project-policy'
import type { Chat } from './types'
import { VoiceSettings, type VoicePreferences } from './voice-setup'

function promptOption({ id, name, Icon }: PromptPreset) {
  return { value: id, label: name, Icon }
}

function includingCurrent<T>(choices: readonly T[], current: T) {
  return choices.includes(current) ? choices : [current, ...choices]
}

type PersonalizationDetails = Omit<
  PersonalizationSettings,
  'language' | 'isEnabled'
>

const CHARS = '0123456789ABCDEF!@#$%^&*()_+<>?/'

const DELETE_ALL_PROJECTS_DESCRIPTION =
  'Permanently delete every project and its documents. Chats inside projects will be detached but kept. This cannot be undone.'
const MAX_LISTED_IMPORT_WARNINGS = 3
// The part of a file's share of the progress bar that its cloud job fills
// while it is processed before the next file is uploaded.
const IMPORT_PROCESSING_SHARE = 0.5
// The plan the control plane reports for every tier of Chat, including Max,
// whose product has another name.
const CHAT_SUBSCRIPTION_PLANS = new Set<string>(CHAT_PLANS)
// Subscriptions from before plans were reported that way are told by what
// their product's name contains.
const CHAT_PRODUCT_NAME_PART = 'chat'
const MOBILE_STORE_BILLING: Record<
  ChatSubscriptionStore,
  {
    url: string
    heading: string
    description: string
    storeName: string
  }
> = {
  app_store: {
    url: APP_STORE_SUBSCRIPTIONS_URL,
    heading: 'App Store Billing',
    description:
      'Billed through the App Store. Manage or cancel it from your Apple account.',
    storeName: 'App Store',
  },
  play_store: {
    url: PLAY_STORE_SUBSCRIPTIONS_URL,
    heading: 'Google Play Billing',
    description:
      'Billed through Google Play. Manage or cancel it from your Google account.',
    storeName: 'Google Play',
  },
}
// The tabs of settings the profile holds, which the chat service cannot
// save while the account's key is refused.
const PROFILE_SETTINGS_TABS: readonly SettingsTab[] = [
  'general',
  'privacy',
  'chat',
  'personalization',
  'prompts',
]

interface ImportResult {
  jobId?: string
  success: boolean
  chatsImported: number
  projectsImported: number
  // Chats this device held already, which were kept as they were.
  skipped?: number
  errors: string[]
  // What the chat service could not import as it was.
  warnings?: string[]
  pending?: boolean
  /** The enclave job ended without completing (distinct from per-chat errors). */
  failed?: boolean
  message?: string
}

/**
 * Turns the enclave's kickoff snapshot into the panel state and toast
 * copy. The job normally reports staging/running here and finishes off
 * device, but a job that has already failed must not be announced as
 * started.
 */
export function describeImportKickoff(
  status: ImportStatusResponse,
  sourceLabel: string,
): ImportResult {
  const pending = status.status === 'staging' || status.status === 'running'
  const failed = status.status === 'failed'
  return {
    jobId: status.jobId,
    success: !failed,
    // The job counts each kind it stores; without the counts every item
    // is a chat.
    chatsImported: status.counts
      ? (status.counts.chat?.imported ?? 0)
      : status.imported,
    projectsImported: status.counts?.project?.imported ?? 0,
    errors: status.errors ?? [],
    warnings: status.warnings,
    pending,
    failed,
    message: failed
      ? describeImportFailure(
          status.failureReason ?? status.failure_reason,
          'chat_import',
          status.failureDetail ?? status.failure_detail,
        )
      : pending
        ? `Your ${sourceLabel} export is being imported securely. We'll email you when it's done.`
        : undefined,
  }
}

/**
 * Turns the outcome of an import, possibly split across several files,
 * into the panel state. Chats from files that already completed are
 * counted, and a failure names its file and how many files were never
 * started.
 */
export function describeImportOutcome(
  outcome: ImportSequenceResult,
  fileNames: readonly string[],
  sourceLabel: string,
): ImportResult {
  const { warnings, skipped } = outcome
  if (!outcome.status)
    return {
      success: true,
      chatsImported: outcome.imported,
      projectsImported: 0,
      skipped,
      errors: [],
      warnings,
    }
  const kickoff = describeImportKickoff(outcome.status, sourceLabel)
  const chatsImported = outcome.imported + kickoff.chatsImported
  if (!outcome.interrupted && !kickoff.failed) {
    return { ...kickoff, chatsImported, skipped, warnings }
  }
  const explanation = outcome.interrupted
    ? 'The import stopped before it finished. Chats already imported were kept; select this file again to continue.'
    : kickoff.message
  return {
    success: false,
    failed: true,
    pending: false,
    chatsImported,
    projectsImported: kickoff.projectsImported,
    skipped,
    errors: fileFailureErrors(fileNames, outcome.fileIndex, explanation),
    warnings,
  }
}

/**
 * Panel state for an import that threw. The chats imported and the
 * warnings reported before it threw are still shown, and when a later file
 * of a split export fails the failing file is named.
 */
export function describeImportError(
  err: unknown,
  fileNames: readonly string[],
): ImportResult {
  const message =
    describeArchiveError(
      err instanceof ImportSequenceError ? err.cause : err,
    ) ?? (err instanceof Error ? err.message : 'Failed to start import')
  if (!(err instanceof ImportSequenceError)) {
    return {
      success: false,
      chatsImported: 0,
      projectsImported: 0,
      errors: [message],
    }
  }
  return {
    success: false,
    chatsImported: err.imported,
    projectsImported: 0,
    errors:
      fileNames.length < 2
        ? [message]
        : fileFailureErrors(fileNames, err.fileIndex, message),
    warnings: err.warnings,
  }
}

const UNAUTHORIZED_STATUS = 401

// Why a chats export failed, in the chat service's words where it has some.
function describeChatExportError(error: unknown): string {
  const refusal = describeArchiveError(error)
  if (refusal) return refusal
  if (error instanceof HarnessError && error.code === ERROR_CODES.keyRequired)
    return 'Unlock your cloud encryption key on this device, then try again.'
  if (
    error instanceof AuthTokenUnavailableError ||
    (error instanceof HarnessError && error.status === UNAUTHORIZED_STATUS)
  )
    return 'Your account session is unavailable. Sign in again, then try the export again.'
  if (error instanceof HarnessError) return error.message
  return 'The export stopped before it finished. Check your connection and try again.'
}

function fileFailureErrors(
  fileNames: readonly string[],
  fileIndex: number,
  explanation: string | undefined,
): string[] {
  const errors = [`${fileNames[fileIndex]}: ${explanation}`]
  const notStarted = fileNames.length - fileIndex - 1
  if (notStarted > 0) {
    errors.push(
      `${notStarted} remaining file${notStarted === 1 ? ' was' : 's were'} not imported.`,
    )
  }
  return errors
}

// The chat service receives each file of an export in one request, so an
// upload advances a file at a time. `percent` is of the whole import.
export type ImportProgress = { percent: number } & (
  | {
      type: 'upload'
      file: number
      files: number
      uploadedBytes: number
      totalBytes: number
    }
  | {
      type: 'processing'
      file: number
      files: number
      imported: number
      total: number
    }
  // Chats for this device arrive once the chat service has a file.
  | {
      type: 'storing'
      file: number
      files: number
      stored: number
    }
)

export function describeImportProgress(progress: ImportProgress): {
  title: string
  detail: string
  percent: number
} {
  if (progress.type === 'storing') {
    const { file, files, stored, percent } = progress
    return {
      title:
        files > 1
          ? `Importing file ${file} of ${files}...`
          : 'Importing chats...',
      detail: `${stored} chat${stored !== 1 ? 's' : ''} imported so far`,
      percent,
    }
  }
  if (progress.type === 'processing') {
    const { file, files, imported, total, percent } = progress
    return {
      title: `Importing file ${file} of ${files}...`,
      detail: `${total > 0 ? `${imported} of ${total} chats` : 'Reading export'}. Keep this page open until every file has started.`,
      percent,
    }
  }
  const { file, files, uploadedBytes, totalBytes, percent } = progress
  return {
    title:
      files > 1
        ? `Uploading file ${file} of ${files}...`
        : 'Uploading export...',
    detail:
      files > 1
        ? `${formatFileSize(uploadedBytes)} of ${formatFileSize(totalBytes)} uploaded`
        : formatFileSize(totalBytes),
    percent,
  }
}

/**
 * Reports the progress of an import split across files as one bar that
 * never moves back. Each file fills a share of the bar by its size: its
 * upload fills that share, except the part its cloud job fills when the job
 * is processed before the next file is uploaded.
 */
export function importProgressReporter(
  files: readonly File[],
  target: ImportTarget,
  report: (progress: ImportProgress) => void,
): Pick<ImportSequenceOptions, 'onUpload' | 'onStored' | 'onProcessing'> {
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0)
  const bytesBefore = files.map((_, index) =>
    files.slice(0, index).reduce((sum, file) => sum + file.size, 0),
  )
  const percent = (fileIndex: number, fileDone: number) =>
    totalBytes > 0
      ? ((bytesBefore[fileIndex] + files[fileIndex].size * fileDone) /
          totalBytes) *
        100
      : 0
  const uploadShare = (fileIndex: number) =>
    target === 'cloud' && fileIndex < files.length - 1
      ? 1 - IMPORT_PROCESSING_SHARE
      : 1
  return {
    onUpload: (fileIndex) =>
      report({
        type: 'upload',
        file: fileIndex + 1,
        files: files.length,
        uploadedBytes: bytesBefore[fileIndex],
        totalBytes,
        percent: percent(fileIndex, 0),
      }),
    onStored: (fileIndex, stored) =>
      report({
        type: 'storing',
        file: fileIndex + 1,
        files: files.length,
        stored,
        percent: percent(fileIndex, uploadShare(fileIndex)),
      }),
    onProcessing: (fileIndex, status) => {
      const processed = status.total > 0 ? status.imported / status.total : 0
      report({
        type: 'processing',
        file: fileIndex + 1,
        files: files.length,
        imported: status.imported,
        total: status.total,
        percent: percent(
          fileIndex,
          1 - IMPORT_PROCESSING_SHARE * (1 - processed),
        ),
      })
    },
  }
}

// The chats and projects an import stored, as its toast names them.
function describeImportedItems({
  chatsImported,
  projectsImported,
}: ImportResult): string {
  const chats = `${chatsImported} chat${chatsImported !== 1 ? 's' : ''}`
  const projects = `${projectsImported} project${projectsImported !== 1 ? 's' : ''}`
  if (projectsImported === 0) return chats
  return chatsImported === 0 ? projects : `${chats} and ${projects}`
}

// The chats an import left as this device held them.
function describeSkippedChats(skipped: number): string {
  return `${skipped} chat${skipped !== 1 ? 's' : ''} already on this device ${skipped !== 1 ? 'were' : 'was'} skipped.`
}

export function importResultTitle(result: ImportResult): string {
  if (result.pending) return 'Import in progress'
  if (result.success) return 'Import complete'
  if (result.failed) return 'Import failed'
  return 'Import completed with errors'
}

export function getDeleteAllChatsSuccessTitle(
  isSignedIn: boolean,
  cloudDeletionCompleted: boolean,
  keptFavorites = false,
): string {
  if (isSignedIn && !cloudDeletionCompleted)
    return 'Chats deleted from this device'
  return keptFavorites ? 'Chats deleted' : 'All chats deleted'
}

export function getDeleteAllChatsSuccessDescription(
  isSignedIn: boolean,
  cloudDeletionCompleted: boolean,
  keptFavorites = false,
): string {
  const chats = keptFavorites ? 'every chat but your favorites' : 'all chats'
  if (cloudDeletionCompleted) {
    return `Removed ${chats} from this device and encrypted cloud storage.`
  }
  return isSignedIn
    ? `Removed ${chats} from this device. Encrypted cloud storage was not cleared.`
    : `Removed ${chats} from this browser.`
}

const ScrambleText = ({
  text,
  className,
  isKeyVisible,
}: {
  text: string | null
  className?: string
  isKeyVisible: boolean
}) => {
  const getTargetText = useCallback(
    (isVisible: boolean) => {
      if (!text) return ''
      return isVisible
        ? text
        : `${text.substring(0, 6)}${'•'.repeat(Math.max(0, text.length - 6))}`
    },
    [text],
  )

  const [displayText, setDisplayText] = useState(() =>
    getTargetText(isKeyVisible),
  )
  const previousText = useRef(getTargetText(isKeyVisible))

  useEffect(() => {
    if (!text) {
      setDisplayText('')
      return
    }

    const targetText = getTargetText(isKeyVisible)

    // If the target hasn't changed, don't re-scramble
    if (previousText.current === targetText) return
    previousText.current = targetText

    let iteration = 0
    const maxIterations = 15 // Fixed number of steps for consistency

    const interval = setInterval(() => {
      setDisplayText(() => {
        const result = targetText
          .split('')
          .map((char, index) => {
            if (index < (iteration / maxIterations) * targetText.length) {
              return targetText[index]
            }
            if (char === '•') return '•'
            return CHARS[Math.floor(Math.random() * CHARS.length)]
          })
          .join('')
        return result
      })

      iteration++

      if (iteration > maxIterations) {
        clearInterval(interval)
        setDisplayText(targetText)
      }
    }, 30)

    return () => clearInterval(interval)
  }, [text, isKeyVisible, getTargetText])

  return (
    <span className={cn('inline-flex items-center', className)}>
      <span className="truncate">{displayText}</span>
    </span>
  )
}

const STEP_ICONS = {
  1: TfNumber1,
  2: TfNumber2,
  3: TfNumber3,
  4: TfNumber4,
} as const

function StepNumber({ step }: { step: keyof typeof STEP_ICONS }) {
  const Icon = STEP_ICONS[step]

  return (
    <>
      <Icon
        className="mt-1 h-3 w-3 shrink-0 text-content-secondary"
        aria-hidden="true"
      />
      <span className="sr-only">Step {step}:</span>
    </>
  )
}

type ImportSection = 'chatgpt' | 'claude' | 'tinfoil' | 'tinfoil-archive'
type StagedImportKind = 'chatgpt' | 'claude-conversations' | 'claude-projects'
type ImportSourceKey = 'chatgpt' | 'claude'

function ImportAccordionHeader({
  title,
  panelId,
  expanded,
  onToggle,
}: {
  title: string
  panelId: string
  expanded: boolean
  onToggle: () => void
}) {
  return (
    <h3>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={onToggle}
        className="flex w-full items-center justify-between p-4 text-left"
      >
        <span className="font-aeonik text-sm font-medium text-content-primary">
          {title}
        </span>
        <TfChevronDownAnimated
          aria-hidden="true"
          className={cn(
            'h-4 w-4 text-content-muted transition-transform',
            expanded && 'rotate-180',
          )}
        />
      </button>
    </h3>
  )
}

function ImportStep({
  step,
  children,
}: {
  step: keyof typeof STEP_ICONS
  children: React.ReactNode
}) {
  return (
    <div className="flex items-start gap-3">
      <StepNumber step={step} />
      <div className="font-aeonik-fono text-sm text-content-muted">
        {children}
      </div>
    </div>
  )
}

export type { SettingsTab } from '@/constants/settings-tabs'

import type { ThemeMode } from './hooks/use-ui-state'

function PasskeyBundleInventory({
  entries,
  isDarkMode,
  removingId,
  keyStatus,
  onRemove,
}: {
  entries: PasskeyCredentialEntry[]
  isDarkMode: boolean
  removingId: string | null
  keyStatus: 'match' | 'mismatch' | 'unverified'
  onRemove: (credentialId: string) => Promise<void>
}) {
  const canManage = keyStatus === 'match'
  const localCredentialId = getLocalPasskeyCredentialId()
  const roamingCredentialIds = getRoamingPasskeyCredentialIds()
  const sorted = [...entries].sort((a, b) => {
    if (a.id === localCredentialId) return -1
    if (b.id === localCredentialId) return 1
    return (b.created_at ?? '').localeCompare(a.created_at ?? '')
  })

  const formatAddedAt = (iso: string | undefined) => {
    if (!iso) return 'Date unknown'
    const epoch = new Date(0).toISOString()
    if (iso === epoch) return 'Date unknown'
    try {
      return new Date(iso).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    } catch {
      return 'Date unknown'
    }
  }

  const formatCredentialId = (id: string) =>
    id.length <= 12 ? id : `${id.slice(0, 6)}…${id.slice(-4)}`

  return (
    <div
      className={cn(
        'rounded-lg border border-border-subtle',
        isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
      )}
    >
      <div className="border-b border-border-subtle px-4 py-2.5">
        <span className="text-xs font-medium uppercase tracking-wide text-content-muted">
          Registered platforms ({sorted.length})
        </span>
      </div>
      {!canManage && (
        <div className="border-b border-border-subtle bg-surface-chat/50 px-4 py-2.5">
          <p className="text-xs text-content-muted">
            {keyStatus === 'mismatch'
              ? "This device's encryption key doesn't match your current cloud key, so passkeys can't be changed here. Recover or re-enter your current key first."
              : "We couldn't verify your encryption key on this device. Make sure your key is loaded, then reopen this panel."}
          </p>
        </div>
      )}
      <ul className="divide-y divide-border-subtle">
        {sorted.map((entry) => {
          const isCurrentPlatform = entry.id === localCredentialId
          const isRoaming = roamingCredentialIds.includes(entry.id)
          const isRemoving = removingId === entry.id
          return (
            <li
              key={entry.id}
              className="flex items-center justify-between gap-3 px-4 py-3"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <TfPersonKey
                    className="h-4 w-4 shrink-0 text-content-secondary"
                    aria-hidden="true"
                  />
                  <span className="truncate text-sm font-medium text-content-primary">
                    {isCurrentPlatform
                      ? 'This platform'
                      : isRoaming
                        ? 'Security key or phone'
                        : 'Other platform'}
                  </span>
                </div>
                <p className="mt-0.5 truncate font-mono text-xs text-content-muted">
                  {formatCredentialId(entry.id)} ·{' '}
                  {formatAddedAt(entry.created_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  void onRemove(entry.id)
                }}
                disabled={removingId !== null || !canManage}
                title={
                  !canManage
                    ? "This device's key must match your current cloud key to remove passkeys"
                    : undefined
                }
                className={cn(
                  'shrink-0 rounded-md border border-border-subtle px-2.5 py-1 text-xs font-medium transition-colors',
                  removingId !== null || !canManage
                    ? 'cursor-not-allowed opacity-50'
                    : 'hover:bg-surface-chat/80',
                )}
              >
                {isRemoving ? 'Removing…' : 'Remove'}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

type SettingsModalProps = {
  isOpen: boolean
  setIsOpen: (isOpen: boolean) => void
  isDarkMode: boolean
  themeMode: ThemeMode
  setThemeMode: (mode: ThemeMode) => void
  isClient: boolean
  onOpenPromptLibrary: () => void
  onCloudSyncSetupClick?: () => void
  onChatsUpdated?: () => void | Promise<void>
  // Deletes the chats on this device, and with cloud sync the harness's.
  onDeleteAllChats: (options: {
    keepFavorites: boolean
  }) => Promise<{ cloudDeletionCompleted: boolean }>
  onAllChatsDeleted?: () => void
  onAllProjectsDeleted?: () => void
  isSignedIn?: boolean
  isPremium?: boolean
  voicePreferences?: VoicePreferences
  encryptionKey: string | null
  passkeyActive?: boolean
  passkeySetupAvailable?: boolean
  passkeyAddDeviceAvailable?: boolean
  onSetupPasskey?: () => Promise<boolean>
  onAddPasskeyToThisDevice?: () => Promise<boolean>
  onRefreshBundleState?: () => Promise<void>
  initialTab?: SettingsTab
  // The listed chats, so a flagged chat links to its local or project route.
  chats?: readonly Pick<Chat, 'id' | 'isLocalOnly' | 'projectId'>[]
}

function getAddPasskeyErrorTitle(error: unknown): string {
  return describePasskeySetupFailure(error)?.title ?? 'Passkey setup failed'
}

function getAddPasskeyErrorDescription(error: unknown): string {
  return (
    describePasskeySetupFailure(error)?.description ??
    'Could not add passkey for this device. You can try again later.'
  )
}

function PlanUpgradeLink({ isPremium }: { isPremium: boolean }) {
  const { api, rateLimit } = useHarness()
  const { user } = useUser()
  // Each credential refresh publishes a new snapshot. The one cached when
  // Settings opened may predate a plan change in the dashboard.
  const [initialLimit] = useState(rateLimit)
  const plan = usageWindows(rateLimit)?.plan
  const capped =
    rateLimit?.kind === 'hourly' &&
    rateLimit.remaining !== undefined &&
    rateLimit.remaining <= 0
  const [billingVisit, setBillingVisit] = useState<typeof api | null>(null)
  const refreshPlan = useCallback(async () => {
    setBillingVisit(null)
    try {
      if (!isPremium) {
        // A new subscription changes Clerk metadata, which triggers renewal.
        await user?.reload()
      } else if (capped) {
        // A normal usage refresh keeps a quota refusal until its reset.
        await api.client.renewCredential(api.lifetime.signal)
      } else {
        await api.client.refreshUsage()
      }
    } catch (cause) {
      if (api.lifetime.signal.aborted || cause instanceof HarnessError) return
      logError('Failed to refresh the plan after visiting billing', cause, {
        component: 'PlanUpgradeLink',
        action: 'refreshPlan',
      })
    }
  }, [api, capped, isPremium, user])

  useEffect(() => {
    if (billingVisit !== api) return
    window.addEventListener('focus', refreshPlan, {
      once: true,
      signal: api.lifetime.signal,
    })
    return () => window.removeEventListener('focus', refreshPlan)
  }, [api, billingVisit, refreshPlan])

  if (isPremium && plan !== CHAT_PLAN && plan !== PRO_PLAN) return null
  if (isPremium && rateLimit === initialLimit && !capped) return null

  return (
    <a
      className="mt-3 inline-block text-xs text-link underline"
      href={PERSONAL_SUBSCRIPTIONS_URL}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => setBillingVisit(api)}
    >
      {isPremium && capped
        ? 'View plans'
        : isPremium && plan === PRO_PLAN
          ? 'Upgrade to Ultra'
          : 'Compare Pro and Ultra for Chat and coding agents'}
    </a>
  )
}

export function SettingsModal({
  isOpen,
  setIsOpen,
  isDarkMode,
  themeMode,
  setThemeMode,
  isClient,
  onOpenPromptLibrary,
  onCloudSyncSetupClick,
  onChatsUpdated,
  onDeleteAllChats,
  onAllChatsDeleted,
  onAllProjectsDeleted,
  isSignedIn,
  isPremium,
  voicePreferences,
  encryptionKey,
  passkeyActive,
  passkeySetupAvailable,
  passkeyAddDeviceAvailable,
  onSetupPasskey,
  onAddPasskeyToThisDevice,
  onRefreshBundleState,
  initialTab,
  chats,
}: SettingsModalProps) {
  const { getToken, signOut } = useAuth()
  const { user } = useUser()
  const workspace = useCurrentWorkspace()
  const subscription = useSubscriptionDetails()
  const rateLimit = useRateLimit()
  const usage = isPremium
    ? usageWindows(rateLimit, { allowAgentPlans: !workspace })
    : undefined
  const agentPlan = usage && usage.plan !== CHAT_PLAN ? usage : undefined
  const hasUsageWindows = isPremium && !!usage
  // The prompt new chats start with replaces the custom default prompt, as
  // on main.
  const { builtInPresets, userPresets, defaultPreset, setDefaultPreset } =
    usePromptLibrary()
  const { toast } = useToast()
  // Without cloud sync every chat and setting stays on this device.
  const {
    api,
    profile,
    keyLocked,
    cloud: cloudSyncEnabled,
    profileReady,
    error: sessionError,
    session,
  } = useHarness()

  const { refresh: refreshProjects } = useProjects({ autoLoad: false })
  // Whether the account lets this workspace's API credits pay past the
  // hourly limit, which the harness provider applies as it changes.
  const savedCreditsChoice = creditsChoice(
    user?.unsafeMetadata,
    api.client.workspace,
  )
  const [savingCreditsChoice, setSavingCreditsChoice] = useState(false)
  const handleCreditsToggle = async (allowed: boolean) => {
    if (!user) return
    setSavingCreditsChoice(true)
    try {
      await user.updateMetadata(
        creditsMetadataPatch(
          user.unsafeMetadata,
          api.client.workspace,
          allowed,
        ),
      )
    } catch (cause) {
      logError('Failed to save the choice to use API credits', cause, {
        component: 'SettingsModal',
        action: 'handleCreditsToggle',
      })
      toast({
        title: 'Failed to save your API credits setting',
        description: 'Please try again.',
        variant: 'destructive',
      })
    } finally {
      setSavingCreditsChoice(false)
    }
  }
  // Encryption key management state
  const [isCopied, setIsCopied] = useState(false)
  const [isQRCodeExpanded, setIsQRCodeExpanded] = useState(false)
  const [isKeyVisible, setIsKeyVisible] = useState(false)
  const [isSettingUpPasskey, setIsSettingUpPasskey] = useState(false)
  const [passkeyBundles, setPasskeyBundles] = useState<
    PasskeyCredentialEntry[]
  >([])
  const [removingPasskeyId, setRemovingPasskeyId] = useState<string | null>(
    null,
  )
  const [passkeyKeyStatus, setPasskeyKeyStatus] = useState<
    'match' | 'mismatch' | 'unverified'
  >('unverified')
  const passkeyRefreshSeqRef = useRef(0)
  const [isSigningOut, setIsSigningOut] = useState(false)
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false)
  const copyTimeoutRef = useRef<NodeJS.Timeout | null>(null)

  // Structured personalization fields, as the profile holds them. Edits
  // stay local until the user hits Save.
  const savedPersonalization: PersonalizationDetails = {
    nickname: profile.nickname ?? '',
    profession: profile.profession ?? '',
    traits: profile.traits ?? [],
    additionalContext: profile.additionalContext ?? '',
  }
  const [personalizationEdits, setPersonalizationEdits] = useState<
    Partial<PersonalizationDetails>
  >({})
  const {
    nickname,
    profession,
    traits: selectedTraits,
    additionalContext,
  } = { ...savedPersonalization, ...personalizationEdits }
  const editPersonalization = (edit: Partial<PersonalizationDetails>) =>
    setPersonalizationEdits((edits) => ({ ...edits, ...edit }))
  const isUsingPersonalization: boolean = profile.isUsingPersonalization ?? true
  const [showClearPersonalizationConfirm, setShowClearPersonalizationConfirm] =
    useState(false)

  // Language setting (separate from personalization)
  const [language, setLanguage] = useProfileSetting<string>(
    'language',
    SYSTEM_RESPONSE_LANGUAGE,
  )

  const localChatsEnabled = useLocalChatsSetting()
  const connectorsOffered = useSessionFeature(CONNECTORS_FEATURE)

  // Web Search PII check setting (defaults to on)
  const [piiCheckEnabled, setPiiCheckEnabled] = useProfileSetting(
    'piiCheckEnabled',
    true,
  )

  const promptInjectionCheckOffered = useSessionFeature(
    PROMPT_INJECTION_CHECK_FEATURE,
  )
  const [promptInjectionCheckEnabled, setPromptInjectionCheckEnabled] =
    useProfileSetting('promptInjectionCheckEnabled', true)

  const webFetchMaxCharsOffered = useSessionFeature(WEB_FETCH_MAX_CHARS_FEATURE)
  const [webFetchMaxChars, setWebFetchMaxChars] = useProfileSetting<number>(
    'webFetchMaxChars',
    DEFAULT_WEB_FETCH_MAX_CHARS,
  )
  const webFetchMaxCharsId = useId()

  // Enter inserts newline instead of sending (defaults to off)
  const [enterToNewlineEnabled, setEnterToNewlineEnabled] = useProfileSetting(
    'enterToNewlineEnabled',
    false,
  )

  const alwaysNotifyOffered = useSessionFeature(ALWAYS_NOTIFY_FEATURE)
  const [alwaysNotify, handleAlwaysNotifyChange] = useAlwaysNotify()

  const [pixelateSidebarChatTitles, setPixelateSidebarChatTitles] =
    useProfileSetting('pixelateSidebarChatTitlesEnabled', false)
  const [browserTabChatTitle, setBrowserTabChatTitle] = useProfileSetting(
    'browserTabChatTitleEnabled',
    true,
  )

  const [webSearchAvailable, setWebSearchAvailable] = useProfileSetting(
    'webSearchAvailable',
    true,
  )

  // Generative UI setting (defaults to on)
  const [genUIEnabled, setGenUIEnabled] = useProfileSetting(
    'genUIEnabled',
    true,
  )

  // Chat font setting
  const [chatFontSetting, setChatFont] = useProfileSetting<ChatFont>(
    'chatFont',
    'system',
  )
  const chatFont = normalizeChatFont(chatFontSetting)

  const [accentSetting, setAccent] = useProfileSetting<string>(
    'accent',
    DEFAULT_ACCENT,
  )
  const accent = normalizeAccent(accentSetting)
  const accentLabelId = useId()

  // The conversation's text size is kept on this device, not in the profile.
  const chatTextSize = useChatTextSize()
  const chatTextSizeLabelId = useId()

  const [readAloudSpeed, setReadAloudSpeed] = useReadAloudSpeed()
  const readAloudSpeedLabelId = useId()

  const [isHowItWorksOpen, setIsHowItWorksOpen] = useState(false)
  const importSectionId = useId()
  const [openImportSection, setOpenImportSection] =
    useState<ImportSection | null>(null)
  const toggleImportSection = (section: ImportSection) =>
    setOpenImportSection((current) => (current === section ? null : section))

  // Active tab state
  const [activeTab, setActiveTab] = useState<SettingsTab>(
    initialTab ?? 'account',
  )
  const profileLocked = keyLocked && PROFILE_SETTINGS_TABS.includes(activeTab)

  // Update active tab when initialTab prop changes (e.g., opening to a specific tab)
  useEffect(() => {
    if (initialTab && isOpen) {
      setActiveTab(initialTab)
    }
  }, [initialTab, isOpen])

  // Signed-in-only tabs disappear from the nav on sign-out; fall back to a
  // tab that still exists so the modal is not left with blank content. This
  // runs after the initial-tab effect so a requested hidden tab cannot win.
  const signedInOnlyTab =
    activeTab === 'cloud-sync' ||
    activeTab === 'safeguards' ||
    activeTab === PLUGINS_TAB
  // The Connectors tab shows only while the session offers connectors, which
  // is known once the session loads, as when a sign-in returns to the tab,
  // or once it fails to.
  const unofferedTab =
    activeTab === PLUGINS_TAB &&
    (!!session || !!sessionError) &&
    !connectorsOffered
  useEffect(() => {
    if ((!isSignedIn && signedInOnlyTab) || unofferedTab) {
      setActiveTab('account')
    }
  }, [isSignedIn, signedInOnlyTab, unofferedTab])

  // The plan can change outside this tab, as by an upgrade in the dashboard,
  // so showing it asks the control plane for the account's access again.
  const showsPlan =
    isOpen && activeTab === 'account' && Boolean(isSignedIn && isPremium)
  useEffect(() => {
    if (showsPlan) void api.client.refreshUsage()
  }, [showsPlan, api])

  // Sync URL fragment with active tab
  useEffect(() => {
    if (isOpen) {
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${window.location.search}#settings/${activeTab}`,
      )
    } else {
      if (window.location.hash.startsWith('#settings/')) {
        window.history.replaceState(
          null,
          '',
          window.location.pathname + window.location.search,
        )
      }
    }
  }, [isOpen, activeTab])

  // Upgrade state
  const [upgradeLoading, setUpgradeLoading] = useState(false)
  const [upgradeError, setUpgradeError] = useState<string | null>(null)

  // Import state
  const [importSource, setImportSource] = useState<ImportSection | null>(null)
  const [isImporting, setIsImporting] = useState(false)
  const [importResult, setImportResult] = useState<ImportResult | null>(null)
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(
    null,
  )
  // Files picked for an import, shown for review before it starts.
  const [stagedImports, setStagedImports] = useState<
    Partial<Record<ImportSourceKey, { kind: StagedImportKind; files: File[] }>>
  >({})
  const chatGptFileInputRef = useRef<HTMLInputElement>(null)
  const claudeConversationsFileInputRef = useRef<HTMLInputElement>(null)
  const claudeProjectsFileInputRef = useRef<HTMLInputElement>(null)
  const tinfoilFileInputRef = useRef<HTMLInputElement>(null)
  const importAbortControllerRef = useRef<AbortController | null>(null)

  // Export state
  const [isExporting, setIsExporting] = useState(false)
  // The chats export running, or how the last one ended. It goes on while
  // the user leaves the Data tab, which shows it again on return.
  const [chatExport, setChatExport] = useState<ChatExportState | null>(null)
  const chatExportAbortControllerRef = useRef<AbortController | null>(null)
  // Imports and exports go on after the dialog closes, until a reload ends
  // them.
  useReloadHold(isImporting || isExporting || chatExport?.status === 'running')
  // What the last projects export did, shown under its button.
  const [projectExportResult, setProjectExportResult] = useState<{
    message: string
  } | null>(null)

  // Danger zone state
  const [isDeletingAllChats, setIsDeletingAllChats] = useState(false)
  const [keepFavoritesOnDelete, setKeepFavoritesOnDelete] = useState(true)
  const [isDeletingAllProjects, setIsDeletingAllProjects] = useState(false)
  // Favorites are a signed-in account's, and deleting every chat keeps
  // them only where the harness offers it.
  const keepPinnedOffered = useSessionFeature(KEEP_PINNED_FEATURE)
  const canKeepFavorites = Boolean(isSignedIn) && keepPinnedOffered
  const keepFavorites = canKeepFavorites && keepFavoritesOnDelete
  const deleteAllChatsDescription = !isSignedIn
    ? 'Permanently delete every chat from this browser. This cannot be undone.'
    : cloudSyncEnabled
      ? keepFavorites
        ? 'Permanently delete every chat except your favorites from this device and your encrypted cloud backup. This cannot be undone.'
        : 'Permanently delete every chat from this device and your encrypted cloud backup. This cannot be undone.'
      : keepFavorites
        ? 'Permanently delete every chat except your favorites from this device. This cannot be undone.'
        : 'Permanently delete every chat from this device. This cannot be undone.'

  // Available personality traits
  const availableTraits = [
    'witty',
    'encouraging',
    'formal',
    'casual',
    'analytical',
    'creative',
    'direct',
    'patient',
    'enthusiastic',
    'thoughtful',
    'forward thinking',
    'traditional',
    'skeptical',
    'optimistic',
  ]

  const refreshPasskeyBundles = useCallback(async () => {
    // Latest-wins sequencing: overlapping refreshes (panel-open effect
    // racing a post-removal refresh) must not let a stale response
    // overwrite newer inventory or key status.
    const seq = ++passkeyRefreshSeqRef.current
    if (!cloudSyncEnabled) {
      setPasskeyBundles([])
      setPasskeyKeyStatus('unverified')
      return
    }
    try {
      const entries = await loadPasskeyCredentials()
      if (seq !== passkeyRefreshSeqRef.current) return
      setPasskeyBundles(entries)
    } catch (error) {
      logError('Failed to load passkey bundle inventory', error, {
        component: 'SettingsModal',
        action: 'refreshPasskeyBundles',
      })
      if (seq !== passkeyRefreshSeqRef.current) return
      setPasskeyBundles([])
    }
    try {
      const validation = await validateCurrentPrimaryKey()
      if (seq !== passkeyRefreshSeqRef.current) return
      setPasskeyKeyStatus(
        validation.canWrite
          ? 'match'
          : validation.remoteState === 'exists'
            ? 'mismatch'
            : 'unverified',
      )
    } catch {
      if (seq !== passkeyRefreshSeqRef.current) return
      setPasskeyKeyStatus('unverified')
    }
  }, [cloudSyncEnabled])

  // Reload the bundle inventory whenever the Cloud Sync panel
  // becomes visible or the user's passkey state may have changed
  // (active / add-device / setup transitions).
  useEffect(() => {
    if (!isOpen) return
    if (activeTab !== 'cloud-sync') return
    void refreshPasskeyBundles()
  }, [
    isOpen,
    activeTab,
    refreshPasskeyBundles,
    passkeyActive,
    passkeyAddDeviceAvailable,
  ])

  // Saves personalization details with whether personalization is on. The
  // edits stay shown until the profile holds them, and an edit made while
  // the save is in flight stays unsaved.
  const savePersonalizationSettings = (
    details: PersonalizationDetails,
    isEnabled: boolean,
  ) => {
    void api
      .updateProfile({ ...details, isUsingPersonalization: isEnabled })
      .then(() =>
        setPersonalizationEdits((edits) =>
          Object.fromEntries(
            Object.entries(edits).filter(
              ([field, value]) =>
                JSON.stringify(value) !==
                JSON.stringify(details[field as keyof PersonalizationDetails]),
            ),
          ),
        ),
      )
      .catch(reportProfileError)
  }

  // Handle individual field changes. Edits are buffered locally and only
  // persisted when the user hits Save.
  const handleNicknameChange = (value: string) => {
    editPersonalization({ nickname: value })
  }

  const handleProfessionChange = (value: string) => {
    editPersonalization({ profession: value })
  }

  const handleTraitToggle = (trait: string) => {
    editPersonalization({
      traits: selectedTraits.includes(trait)
        ? selectedTraits.filter((t) => t !== trait)
        : [...selectedTraits, trait],
    })
  }

  const handleContextChange = (value: string) => {
    editPersonalization({ additionalContext: value })
  }

  const hasUnsavedPersonalization =
    nickname !== savedPersonalization.nickname ||
    profession !== savedPersonalization.profession ||
    additionalContext !== savedPersonalization.additionalContext ||
    selectedTraits.length !== savedPersonalization.traits.length ||
    selectedTraits.some((t, i) => t !== savedPersonalization.traits[i])

  const handleSavePersonalization = () => {
    if (!isClient) return
    savePersonalizationSettings(
      { nickname, profession, traits: selectedTraits, additionalContext },
      isUsingPersonalization,
    )
  }

  const handleLanguageChange = (value: string) => {
    if (isClient) setLanguage(value)
  }

  // Turning personalization on or off keeps unsaved edits.
  const handleTogglePersonalization = (enabled: boolean) => {
    if (!isClient) return
    void api
      .updateProfile({ isUsingPersonalization: enabled })
      .catch(reportProfileError)
  }

  const handleClearPersonalization = () => {
    const cleared = clearPersonalizationDetails({
      nickname,
      profession,
      traits: selectedTraits,
      additionalContext,
      language,
      isEnabled: isUsingPersonalization,
    })
    editPersonalization({
      nickname: cleared.nickname,
      profession: cleared.profession,
      traits: cleared.traits,
      additionalContext: cleared.additionalContext,
    })
    setShowClearPersonalizationConfirm(false)

    if (isClient) {
      savePersonalizationSettings(
        {
          nickname: cleared.nickname,
          profession: cleared.profession,
          traits: cleared.traits,
          additionalContext: cleared.additionalContext,
        },
        cleared.isEnabled,
      )
    }
  }

  const handleChatFontChange = (font: ChatFont) => {
    setChatFont(font)
  }

  // Turning cloud sync on needs the encryption key, which a passkey can
  // create; turning it off keeps the harness's chats for when it returns.
  const handleCloudSyncToggle = async (enabled: boolean) => {
    if (!enabled || encryptionKey) {
      recordCloudSyncPreference(enabled)
      return
    }
    setIsOpen(false)
    if (passkeySetupAvailable && onSetupPasskey) {
      try {
        if (await onSetupPasskey()) return
      } catch (error) {
        const described = describePasskeySetupFailure(error)
        toast({
          title: described?.title ?? 'Passkey setup failed',
          description:
            described?.description ??
            'Could not create passkey backup. You can try again later.',
          variant: 'destructive',
        })
      }
    }
    onCloudSyncSetupClick?.()
  }

  const handleUpgradeToPro = useCallback(async () => {
    setUpgradeError(null)
    setUpgradeLoading(true)
    try {
      const token = await authTokenManager.getValidToken()

      const returnUrl = encodeURIComponent(window.location.origin)
      const response = await fetch(
        `${API_BASE_URL}/api/billing/chat-checkout-link?returnUrl=${returnUrl}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      )

      if (!response.ok) {
        throw new Error('Failed to generate checkout link')
      }

      const data = await response.json()
      if (!data?.url) {
        throw new Error('Checkout link unavailable')
      }

      window.location.href = data.url as string
    } catch {
      setUpgradeError('Failed to start checkout. Please try again later.')
    } finally {
      setUpgradeLoading(false)
    }
  }, [])

  // Billing state
  const [billingLoading, setBillingLoading] = useState(false)
  // Who bills the plan the account holds itself, outside an organization's
  // workspace. An unrecognized source keeps the Stripe billing lookup.
  const ownPlanSource =
    isPremium && !workspace ? (subscription.source ?? 'stripe') : null
  const ownPlanEndDate =
    ownPlanSource && subscription.endsAt
      ? subscription.endsAt.toLocaleDateString(undefined, {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
        })
      : null
  // An App Store plan that won't renew can be followed by a web subscription,
  // which starts billing now; while Apple still renews, it would bill twice
  // indefinitely.
  const ownPlanStore =
    ownPlanSource === 'ios_revenuecat'
      ? MOBILE_STORE_BILLING[subscription.store ?? DEFAULT_REVENUECAT_STORE]
      : null
  const offersWebSubscription = ownPlanStore !== null && ownPlanEndDate !== null
  const canComparePlans =
    !workspace && (!isPremium || subscription.source === 'stripe')

  const handleManageBilling = useCallback(async () => {
    if (!getToken) return

    setBillingLoading(true)
    try {
      const token = await getToken()
      if (!token) throw new Error('No authentication token available')

      const response = await fetch(
        `${API_BASE_URL}/api/billing/subscriptions`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      )

      if (!response.ok) throw new Error('Failed to fetch subscriptions')

      const data = await response.json()
      const chatSubscription = data.subscriptions?.find(
        (sub: { plan?: string; product_name?: string; manage_url: string }) =>
          (sub.plan && CHAT_SUBSCRIPTION_PLANS.has(sub.plan)) ||
          sub.product_name?.toLowerCase().includes(CHAT_PRODUCT_NAME_PART),
      )

      if (chatSubscription?.manage_url) {
        window.location.href = chatSubscription.manage_url
      } else {
        setUpgradeError('No active subscription found')
      }
    } catch {
      setUpgradeError('Failed to load billing. Please try again.')
    } finally {
      setBillingLoading(false)
    }
  }, [getToken])

  const handleSignOut = useCallback(async () => {
    setIsSigningOut(true)
    showSignoutProgress()
    requestExplicitSignout()
    // Signing out ends the credentials that remove this browser from the
    // account's devices.
    await unregisterPushDevice(api.lifetime.signal)
    try {
      await signOut()
    } catch (error) {
      clearExplicitSignoutIntent()
      logError('Sign out failed', error, {
        component: 'SettingsModal',
        action: 'handleSignOut',
      })
      hideSignoutProgress()
    } finally {
      setIsSigningOut(false)
    }
  }, [api, signOut])

  // Only a subscriber imports chats. Chats imported without cloud sync are
  // kept on this device; Claude's project files always go to the cloud, which
  // keeps projects.
  const importsOffered = Boolean(isSignedIn && isPremium)
  const canRestoreBackup = Boolean(
    isSignedIn &&
    canTransferProjectData(Boolean(isPremium)) &&
    user?.id &&
    encryptionKey,
  )
  const importsOnDevice = !cloudSyncEnabled
  const importTarget: ImportTarget = importsOnDevice ? 'device' : 'cloud'

  // An action that finished stays reported as done when the chat list
  // cannot reload after it; the list shows its own failure.
  const refreshChatsAfter = async (action: string) => {
    try {
      await onChatsUpdated?.()
    } catch (cause) {
      logError('Failed to refresh chats', cause, {
        component: 'SettingsModal',
        action,
      })
    }
  }

  // Imports upload the original export to the chat service, which converts
  // it. Chats for this device come back and are stored here; cloud data is
  // stored off device, and the user is emailed when a long job finishes. An
  // export split across files is uploaded a file at a time, each cloud job
  // finishing before the next file is uploaded.
  const importFiles = async (
    source: ImportSection,
    files: readonly File[],
    sourceLabel: string,
    target: ImportTarget = importTarget,
  ) => {
    if (files.length === 0) return
    const fileNames = files.map((file) => file.name)
    setIsImporting(true)
    setImportSource(source)
    setImportResult(null)
    importAbortControllerRef.current?.abort()
    const controller = new AbortController()
    importAbortControllerRef.current = controller
    try {
      const outcome = await runImports(target, files, {
        signal: controller.signal,
        ...importProgressReporter(files, target, setImportProgress),
      })
      const result = describeImportOutcome(outcome, fileNames, sourceLabel)
      setImportResult(result)
      if (result.failed) {
        toast({
          title: 'Import failed',
          description: result.errors[0] ?? result.message,
          variant: 'destructive',
        })
      } else if (result.pending) {
        toast({ title: 'Import started', description: result.message })
      } else {
        toast({
          title: 'Import complete',
          description: `Imported ${describeImportedItems(result)} from ${sourceLabel}${result.skipped ? `. ${describeSkippedChats(result.skipped)}` : ''}`,
        })
      }
      if (
        !result.pending ||
        result.chatsImported > 0 ||
        result.projectsImported > 0
      ) {
        await refreshChatsAfter('importFiles')
        if (target === 'cloud') await refreshProjects()
      }
    } catch (cause) {
      // An account change ends the import.
      if (controller.signal.aborted || api.lifetime.signal.aborted) return
      const result = describeImportError(cause, fileNames)
      setImportResult(result)
      toast({
        title: 'Import failed',
        description: `Could not start the ${sourceLabel} import`,
        variant: 'destructive',
      })
      if (result.chatsImported > 0) await refreshChatsAfter('importFiles')
    } finally {
      if (importAbortControllerRef.current === controller) {
        importAbortControllerRef.current = null
        setIsImporting(false)
        setImportProgress(null)
      }
    }
  }

  const checkImportProgress = async (jobId: string) => {
    try {
      const status = await importStatus(jobId)
      setImportResult(describeImportKickoff(status, 'archive'))
      if (status.status === 'completed' || status.status === 'partial') {
        await onChatsUpdated?.()
        await refreshProjects()
      }
    } catch (cause) {
      reportHarnessError(cause)
    }
  }

  const handleImportTinfoil = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    await importFiles('tinfoil', [file], 'Tinfoil')
  }

  // File pickers only stage the selection; the import runs once the user
  // confirms the set from the staged file list.
  const stageImportFiles = (
    kind: StagedImportKind,
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const selected = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (selected.length === 0) return
    setImportResult(null)
    const source = stagedImportSource(kind)
    setStagedImports((previous) => {
      const current = previous[source]
      const existing = current?.kind === kind ? current.files : []
      const isDuplicate = (file: File) =>
        existing.some(
          (other) =>
            other.name === file.name &&
            other.size === file.size &&
            other.lastModified === file.lastModified,
        )
      return {
        ...previous,
        [source]: {
          kind,
          files: [
            ...existing,
            ...selected.filter((file) => !isDuplicate(file)),
          ],
        },
      }
    })
  }

  const clearStagedImport = (source: ImportSourceKey) => {
    setStagedImports((previous) => {
      const { [source]: _removed, ...rest } = previous
      return rest
    })
  }

  const removeStagedFile = (source: ImportSourceKey, index: number) => {
    setStagedImports((previous) => {
      const current = previous[source]
      if (!current) return previous
      const files = current.files.filter((_, i) => i !== index)
      if (files.length === 0) {
        const { [source]: _removed, ...rest } = previous
        return rest
      }
      return { ...previous, [source]: { ...current, files } }
    })
  }

  const runStagedImport = async (source: ImportSourceKey) => {
    const staged = stagedImports[source]
    if (!staged) return
    const { kind, files } = staged
    clearStagedImport(source)
    switch (kind) {
      case 'chatgpt':
        await importFiles('chatgpt', files, 'ChatGPT')
        break
      case 'claude-projects':
        await importFiles('claude', files, 'Claude', 'cloud')
        break
      case 'claude-conversations':
        await importFiles('claude', files, 'Claude')
        break
    }
  }

  const stagedImportSource = (kind: StagedImportKind): ImportSourceKey =>
    kind === 'chatgpt' ? 'chatgpt' : 'claude'

  const stagedImportInputRef = (kind: StagedImportKind) => {
    switch (kind) {
      case 'chatgpt':
        return chatGptFileInputRef
      case 'claude-projects':
        return claudeProjectsFileInputRef
      case 'claude-conversations':
        return claudeConversationsFileInputRef
    }
  }

  const stagedImportLabel = (kind: StagedImportKind) =>
    kind === 'claude-projects' ? 'Import projects' : 'Import conversations'

  const renderStagedImport = (source: ImportSourceKey) => {
    const staged = stagedImports[source]
    if (!staged) return null
    return (
      <ImportFileList
        files={staged.files}
        isDarkMode={isDarkMode}
        onRemove={(index) => removeStagedFile(source, index)}
        onAddMore={() => stagedImportInputRef(staged.kind).current?.click()}
        onImport={() => void runStagedImport(source)}
        onCancel={() => clearStagedImport(source)}
        importLabel={stagedImportLabel(staged.kind)}
        importDisabled={isImporting}
      />
    )
  }

  // Rendered in place of a source's upload button so progress and the
  // outcome appear inside the box the user is importing from.
  const renderImportStatus = (source: ImportSection) => {
    if (importSource !== source) return null
    if (isImporting) {
      // A file's upload reports no progress until the chat service answers,
      // so the bar moves without a value meanwhile.
      const isUploading = !importProgress || importProgress.type === 'upload'
      const { title, detail, percent } = describeImportProgress(
        importProgress ?? {
          type: 'upload',
          file: 1,
          files: 1,
          uploadedBytes: 0,
          totalBytes: 0,
          percent: 0,
        },
      )
      return (
        <div
          role="status"
          className={cn(
            'rounded-lg border border-border-subtle p-4',
            isDarkMode ? 'bg-surface-chat' : 'bg-surface-sidebar',
          )}
        >
          <div className="flex items-center gap-3">
            <PiSpinner
              className="h-5 w-5 animate-spin text-brand-accent-dark dark:text-brand-accent-light"
              aria-hidden="true"
            />
            <div className="flex-1">
              <div className="font-aeonik text-sm font-medium text-content-primary">
                {title}
              </div>
              {detail && (
                <div className="font-aeonik-fono text-xs text-content-muted">
                  {detail}
                </div>
              )}
            </div>
          </div>
          <div
            role="progressbar"
            aria-label="Import progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={isUploading ? undefined : Math.round(percent)}
            className="mt-3 flex h-2 overflow-hidden rounded-full bg-border-subtle"
          >
            <div
              className="h-full bg-brand-accent-dark transition-all dark:bg-brand-accent-light"
              style={{ width: `${percent}%` }}
            />
            {isUploading && (
              <div className="h-full flex-1 animate-pulse bg-brand-accent-dark/40 dark:bg-brand-accent-light/40" />
            )}
          </div>
        </div>
      )
    }
    if (importResult && !isImporting) {
      return (
        <div
          role="status"
          className={cn(
            'rounded-lg border p-4',
            importResult.success
              ? 'border-brand-accent-dark/30 bg-brand-accent-dark/10 dark:border-brand-accent-light/30 dark:bg-brand-accent-light/10'
              : 'border-red-500/30 bg-red-500/10',
          )}
        >
          <div className="flex items-start gap-3">
            {importResult.success ? (
              <TfBoxCheckmark
                className="h-5 w-5 shrink-0 text-brand-accent-dark dark:text-brand-accent-light"
                aria-hidden="true"
              />
            ) : (
              <TfBoxX
                className="h-5 w-5 shrink-0 text-red-500"
                aria-hidden="true"
              />
            )}
            <div className="flex-1">
              <div
                className={cn(
                  'font-aeonik text-sm font-medium',
                  importResult.success
                    ? 'text-brand-accent-dark dark:text-brand-accent-light'
                    : 'text-red-500',
                )}
              >
                {importResultTitle(importResult)}
              </div>
              {importResult.message && (
                <div className="font-aeonik-fono text-xs text-content-muted">
                  {importResult.message}
                </div>
              )}
              <div className="font-aeonik-fono text-xs text-content-muted">
                {importResult.chatsImported > 0 &&
                  `${importResult.chatsImported} chat${importResult.chatsImported !== 1 ? 's' : ''} imported`}
                {importResult.chatsImported > 0 &&
                  importResult.projectsImported > 0 &&
                  ', '}
                {importResult.projectsImported > 0 &&
                  `${importResult.projectsImported} project${importResult.projectsImported !== 1 ? 's' : ''} imported`}
              </div>
              {!!importResult.skipped && (
                <div className="font-aeonik-fono text-xs text-content-muted">
                  {describeSkippedChats(importResult.skipped)}
                </div>
              )}
              {importResult.pending && importResult.jobId && (
                <button
                  type="button"
                  className="mt-2 font-aeonik-fono text-xs text-content-primary hover:underline"
                  onClick={() => void checkImportProgress(importResult.jobId!)}
                >
                  Check import progress
                </button>
              )}
              {importResult.errors.length > 0 && (
                <div className="mt-2 text-xs text-red-400">
                  {importResult.errors.slice(0, 3).map((err, i) => (
                    <div key={i}>{err}</div>
                  ))}
                  {importResult.errors.length > 3 && (
                    <div>+{importResult.errors.length - 3} more errors</div>
                  )}
                </div>
              )}
              {importResult.warnings && importResult.warnings.length > 0 && (
                <div className="mt-2 font-aeonik-fono text-xs text-content-muted">
                  {importResult.warnings
                    .slice(0, MAX_LISTED_IMPORT_WARNINGS)
                    .map((warning, i) => (
                      <div key={i}>{warning}</div>
                    ))}
                  {importResult.warnings.length >
                    MAX_LISTED_IMPORT_WARNINGS && (
                    <div>
                      +
                      {importResult.warnings.length -
                        MAX_LISTED_IMPORT_WARNINGS}{' '}
                      more warnings
                    </div>
                  )}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setImportResult(null)
                setImportSource(null)
              }}
              aria-label="Dismiss"
              className="shrink-0 rounded p-0.5 text-content-muted transition-colors hover:text-content-primary"
            >
              <TfBoxX className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )
    }
    return null
  }

  // The chat service exports the chats kept on this device (in this tab when
  // signed out) and, with cloud sync, the stored chats. An account change
  // ends the export without a download.
  const handleExportAllChats = async () => {
    chatExportAbortControllerRef.current?.abort()
    const controller = new AbortController()
    chatExportAbortControllerRef.current = controller
    const isCurrent = () => chatExportAbortControllerRef.current === controller
    setChatExport({ status: 'running', startedAt: Date.now(), received: 0 })
    try {
      const exported = await exportArchive('conversations', {
        cloud: cloudSyncEnabled,
        signal: AbortSignal.any([controller.signal, api.lifetime.signal]),
        onProgress: (received) => {
          if (isCurrent())
            setChatExport((state) =>
              state?.status === 'running' ? { ...state, received } : state,
            )
        },
      })
      if (!isCurrent()) return
      if (!exported) {
        setChatExport({
          status: 'done',
          message: 'You have no chats to export yet.',
          warnings: [],
        })
        toast({
          title: 'No chats to export',
          description: 'You have no chats to export yet.',
          variant: 'destructive',
        })
        return
      }
      const { chats: exportedChats, warnings } = exported
      const message =
        exportedChats === undefined
          ? 'Your chats were exported.'
          : `Exported ${exportedChats} conversation${exportedChats !== 1 ? 's' : ''} successfully.`
      setChatExport({ status: 'done', message, warnings })
      toast({
        title: 'Export complete',
        description: warnings.length
          ? `${message} ${describeExportWarnings(warnings.length)}`
          : message,
      })
    } catch (error) {
      if (!isCurrent()) return
      if (api.lifetime.signal.aborted) {
        setChatExport(null)
        return
      }
      if (controller.signal.aborted) {
        setChatExport({
          status: 'failed',
          message: 'Export canceled. No file was saved.',
          canceled: true,
        })
        return
      }
      logError('Failed to export chats', error, {
        component: 'SettingsModal',
        action: 'handleExportAllChats',
      })
      const message = describeChatExportError(error)
      setChatExport({ status: 'failed', message, canceled: false })
      toast({
        title: 'Export failed',
        description: message,
        variant: 'destructive',
      })
    } finally {
      if (isCurrent()) chatExportAbortControllerRef.current = null
    }
  }

  const handleDeleteAllChats = async () => {
    setIsDeletingAllChats(true)
    try {
      const { cloudDeletionCompleted } = await onDeleteAllChats({
        keepFavorites,
      })
      onAllChatsDeleted?.()
      await refreshChatsAfter('handleDeleteAllChats')
      toast(
        cloudSyncEnabled || !isSignedIn
          ? {
              title: getDeleteAllChatsSuccessTitle(
                Boolean(isSignedIn),
                cloudDeletionCompleted,
                keepFavorites,
              ),
              description: getDeleteAllChatsSuccessDescription(
                Boolean(isSignedIn),
                cloudDeletionCompleted,
                keepFavorites,
              ),
            }
          : keepFavorites
            ? {
                title: 'Chats deleted',
                description:
                  'Removed every chat but your favorites from this device.',
              }
            : {
                title: 'All chats deleted',
                description: 'Removed all chats from this device.',
              },
      )
    } catch (cause) {
      toast({
        title: 'Delete failed',
        description:
          cause instanceof Error ? cause.message : 'Unable to delete chats.',
        variant: 'destructive',
      })
    } finally {
      setIsDeletingAllChats(false)
    }
  }

  const handleDeleteAllProjects = async () => {
    setIsDeletingAllProjects(true)
    try {
      const { deleted } = await deleteAllProjects(api)
      onAllProjectsDeleted?.()
      await refreshProjects()
      await refreshChatsAfter('handleDeleteAllProjects')
      toast({
        title: 'All projects deleted',
        description: `Deleted ${deleted} ${deleted === 1 ? 'project' : 'projects'}.`,
      })
    } catch (cause) {
      toast({
        title: 'Delete failed',
        description:
          cause instanceof Error ? cause.message : 'Unable to delete projects.',
        variant: 'destructive',
      })
    } finally {
      setIsDeletingAllProjects(false)
    }
  }

  const downloadProjectsForClaude = async () => {
    setIsExporting(true)
    setProjectExportResult(null)
    try {
      const { projects, documents } = await exportClaudeProjects()
      setProjectExportResult({
        message: `Exported ${projects} project${projects !== 1 ? 's' : ''} and ${documents} document${documents !== 1 ? 's' : ''}.`,
      })
      toast(
        projects === 0
          ? {
              title: 'No projects exported',
              description: 'You have no projects to export yet.',
              variant: 'destructive',
            }
          : {
              title: 'Export complete',
              description: `Exported ${projects} project${projects !== 1 ? 's' : ''} for Claude.`,
            },
      )
    } catch (cause) {
      const message =
        describeArchiveError(cause) ??
        (cause instanceof Error ? cause.message : 'Unable to export projects.')
      setProjectExportResult({ message })
      toast({
        title: 'Export failed',
        description: message,
        variant: 'destructive',
      })
    } finally {
      setIsExporting(false)
    }
  }

  // Cleanup copy timeout on unmount
  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current) {
        clearTimeout(copyTimeoutRef.current)
      }
    }
  }, [])

  useEffect(() => {
    return () => {
      const abortController = importAbortControllerRef.current
      importAbortControllerRef.current = null
      abortController?.abort()
      const exportController = chatExportAbortControllerRef.current
      chatExportAbortControllerRef.current = null
      exportController?.abort()
    }
  }, [])

  // Reset transient state when modal closes
  useEffect(() => {
    if (!isOpen) {
      setIsQRCodeExpanded(false)
      setShowSignOutConfirm(false)
      setKeepFavoritesOnDelete(true)
      setProjectExportResult(null)
    }
  }, [isOpen])

  const handleCopyKey = async () => {
    if (!encryptionKey) return

    try {
      await navigator.clipboard.writeText(encryptionKey)
      setIsCopied(true)

      if (copyTimeoutRef.current) {
        clearTimeout(copyTimeoutRef.current)
      }

      copyTimeoutRef.current = setTimeout(() => {
        setIsCopied(false)
        copyTimeoutRef.current = null
      }, 2000)
    } catch {
      toast({
        title: 'Failed to copy',
        description: 'Could not copy encryption key to clipboard',
        variant: 'destructive',
      })
    }
  }

  const downloadKeyAsPEM = () => {
    if (!encryptionKey) return

    const pemContent = `-----BEGIN TINFOIL CHAT ENCRYPTION KEY-----
${encryptionKey.replace('key_', '')}
-----END TINFOIL CHAT ENCRYPTION KEY-----`

    const blob = new Blob([pemContent], { type: 'application/x-pem-file' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `tinfoil-chat-key-${new Date().toISOString().split('T')[0]}.pem`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  if (!isOpen) return null

  const navItems = [
    { id: 'account' as const, label: 'Account', icon: TfPersonAnimated },
    {
      id: 'general' as const,
      label: 'General',
      icon: TfAdjustmentToggleAnimated,
    },
    {
      id: 'privacy' as const,
      label: 'Privacy',
      icon: TfShieldCheckAnimated,
    },
    {
      id: 'chat' as const,
      label: 'Chat Settings',
      icon: TfChat2Animated,
    },
    {
      id: 'personalization' as const,
      label: 'Personalization',
      icon: TfPersonAnimated,
    },
    {
      id: 'prompts' as const,
      label: CONSTANTS.PROMPT_LIBRARY_LABEL,
      icon: TfToolsAnimated,
    },
    ...(isSignedIn
      ? [
          {
            id: 'cloud-sync' as const,
            label: 'Cloud Sync',
            icon: TfCloudSync,
          },
          ...(connectorsOffered
            ? [
                {
                  id: PLUGINS_TAB,
                  label: CONSTANTS.PLUGINS_LABEL,
                  icon: TfPluginsAnimated,
                },
              ]
            : []),
          {
            id: 'safeguards' as const,
            label: 'Safeguards',
            icon: TfShieldWithExclamationAnimated,
          },
        ]
      : []),
    { id: 'data' as const, label: 'Data', icon: TfStackAnimated },
  ]

  return (
    <Dialog
      open={isOpen}
      onClose={setIsOpen}
      autoFocus
      className="fixed inset-0 z-50 flex items-center justify-center"
    >
      {/* Modal overlay */}
      <div className="fixed inset-0 bg-black/50" aria-hidden="true" />

      {/* Settings modal */}
      <Dialog.Panel
        className={cn(
          'relative z-10 flex h-[80vh] w-[90vw] max-w-4xl flex-col overflow-hidden rounded-site-lg border font-aeonik shadow-xl md:flex-row',
          'border-border-subtle bg-surface-sidebar text-content-primary',
        )}
      >
        <Dialog.Title className="sr-only">Settings</Dialog.Title>
        {/* Mobile header with close button and horizontal tabs */}
        <div className="flex flex-col border-b border-border-subtle md:hidden">
          {/* Close button row */}
          <div className="flex h-12 items-center justify-between px-4">
            <h2 className="font-aeonik text-base font-semibold text-content-primary">
              {navItems.find((item) => item.id === activeTab)?.label}
            </h2>
            <div className="flex items-center gap-2">
              {activeTab === 'personalization' &&
                isUsingPersonalization &&
                hasUnsavedPersonalization && (
                  <button
                    type="button"
                    onClick={handleSavePersonalization}
                    disabled={profileLocked}
                    className="rounded-lg bg-primary px-3 py-1 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Save
                  </button>
                )}
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close settings"
                className="rounded-lg p-1.5 text-content-secondary transition-colors hover:bg-surface-chat"
              >
                <TfBoxX className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Horizontal tabs */}
          <nav className="flex gap-1 overflow-x-auto px-3 pb-2">
            {navItems.map((item) => (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                aria-label={
                  item.id === 'cloud-sync' && keyLocked
                    ? `${item.label} (needs attention)`
                    : undefined
                }
                className={cn(
                  'flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors',
                  activeTab === item.id
                    ? 'bg-primary text-primary-foreground ring-1 ring-inset ring-highlight hover:bg-primary-hover'
                    : 'text-content-secondary hover:bg-surface-chat/50',
                )}
              >
                {item.id === 'account' && isSignedIn ? (
                  <UserAvatar size={16} />
                ) : (
                  <item.icon className="h-4 w-4" aria-hidden="true" />
                )}
                {item.label}
                {item.id === 'cloud-sync' && keyLocked && (
                  <span
                    className="h-2 w-2 shrink-0 rounded-full bg-highlight"
                    title="Cloud sync needs attention"
                    aria-hidden="true"
                  />
                )}
              </button>
            ))}
          </nav>
        </div>

        {/* Left sidebar navigation (desktop only) */}
        <div className="hidden w-56 flex-none flex-col border-r border-border-subtle md:flex">
          {/* Spacer matching the content header so tabs start below it */}
          <div className="h-14 flex-none" />

          {/* Navigation items */}
          <nav className="flex-1 px-3 py-2">
            {navItems.map((item) => (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                aria-label={
                  item.id === 'cloud-sync' && keyLocked
                    ? `${item.label} (needs attention)`
                    : undefined
                }
                className={cn(
                  'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
                  activeTab === item.id
                    ? 'bg-primary text-primary-foreground ring-1 ring-inset ring-highlight hover:bg-primary-hover'
                    : 'text-content-secondary hover:bg-surface-chat/50',
                )}
              >
                {item.id === 'account' && isSignedIn ? (
                  <UserAvatar size={20} />
                ) : (
                  <item.icon className="h-5 w-5" aria-hidden="true" />
                )}
                {item.label}
                {item.id === 'cloud-sync' && keyLocked && (
                  <span
                    className="h-2 w-2 shrink-0 rounded-full bg-highlight"
                    title="Cloud sync needs attention"
                    aria-hidden="true"
                  />
                )}
              </button>
            ))}
          </nav>
        </div>

        {/* Right content area */}
        <div className="flex flex-1 flex-col overflow-hidden">
          {/* Header (desktop only) */}
          <div className="hidden h-14 items-center justify-between border-b border-border-subtle px-6 md:flex">
            <h2 className="font-aeonik text-lg font-semibold text-content-primary">
              {navItems.find((item) => item.id === activeTab)?.label}
            </h2>
            <div className="flex items-center gap-2">
              {activeTab === 'personalization' &&
                isUsingPersonalization &&
                hasUnsavedPersonalization && (
                  <button
                    onClick={handleSavePersonalization}
                    disabled={profileLocked}
                    className="rounded-lg bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Save
                  </button>
                )}
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close settings"
                className="rounded-lg p-1.5 text-content-secondary transition-colors hover:bg-surface-chat"
              >
                <TfBoxX className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Content */}
          <div className="relative flex-1 overflow-y-auto p-6">
            <TextureGrid />
            {profileLocked && (
              <p className="relative z-10 mb-6 rounded-lg border border-highlight/30 bg-primary/10 p-4 font-aeonik-fono text-xs text-content-secondary">
                Unlock your encryption key in Cloud Sync to change these
                settings.
              </p>
            )}
            <fieldset
              disabled={
                profileLocked && activeTab !== 'chat' && activeTab !== 'privacy'
              }
              className="relative z-10 min-w-0 space-y-6 disabled:opacity-60"
            >
              {/* General Tab */}
              {activeTab === 'general' && (
                <>
                  {/* Appearance */}
                  <div className="space-y-3">
                    <h3 className="font-aeonik text-sm font-medium text-content-secondary">
                      Appearance
                    </h3>
                    <div
                      className={cn(
                        'rounded-lg border border-border-subtle p-4',
                        isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                      )}
                    >
                      <div className="mb-3">
                        <div className="font-aeonik text-sm font-medium text-content-primary">
                          Theme
                        </div>
                        <div className="font-aeonik-fono text-xs text-content-muted">
                          Choose your preferred color scheme
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {[
                          {
                            id: 'light' as const,
                            label: 'Light',
                            icon: TfSunLightMode,
                          },
                          {
                            id: 'dark' as const,
                            label: 'Dark',
                            icon: TfMoon,
                          },
                          {
                            id: 'system' as const,
                            label: 'System',
                            icon: TfComputer,
                          },
                        ].map((theme) => (
                          <button
                            key={theme.id}
                            onClick={() => setThemeMode(theme.id)}
                            className={cn(
                              'flex flex-col items-center gap-1 rounded-lg border p-3 transition-all',
                              themeMode === theme.id
                                ? 'border-highlight bg-primary/20'
                                : 'border-border-subtle hover:border-border-strong',
                            )}
                          >
                            <theme.icon
                              className="h-5 w-5 text-content-primary"
                              aria-hidden="true"
                            />
                            <span className="text-xs text-content-secondary">
                              {theme.label}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                    <div
                      className={cn(
                        'rounded-lg border border-border-subtle p-4',
                        isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                      )}
                    >
                      <div className="mb-3">
                        <div
                          id={accentLabelId}
                          className="font-aeonik text-sm font-medium text-content-primary"
                        >
                          Accent color
                        </div>
                        <div className="font-aeonik-fono text-xs text-content-muted">
                          Choose the color of buttons, selections and highlights
                        </div>
                      </div>
                      <AccentPicker
                        name={accentLabelId}
                        aria-labelledby={accentLabelId}
                        value={accent}
                        onChange={setAccent}
                      />
                    </div>
                  </div>

                  {/* Advanced Settings */}
                  <fieldset
                    disabled={profileLocked}
                    className="min-w-0 space-y-3 disabled:opacity-60"
                  >
                    <h3 className="font-aeonik text-sm font-medium text-content-secondary">
                      Advanced Settings
                    </h3>
                    <div className="space-y-4">
                      <div
                        className={cn(
                          'rounded-lg border border-border-subtle p-4',
                          isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                        )}
                      >
                        <div className="flex items-start justify-between">
                          <div className="mr-3 flex-1">
                            <div className="font-aeonik text-sm font-medium text-content-primary">
                              Web Search
                            </div>
                            <div className="font-aeonik-fono text-xs text-content-muted">
                              Show web search controls and allow chats to search
                              the web.
                            </div>
                          </div>
                          <ToggleSwitch
                            aria-label="Web Search"
                            checked={webSearchAvailable}
                            onChange={setWebSearchAvailable}
                          />
                        </div>

                        {/* Web Search sub-settings - indented to show they belong to Web Search */}
                        {webSearchAvailable && (
                          <div className="ml-3 mt-4 space-y-4 border-l-2 border-border-subtle pl-4">
                            {webFetchMaxCharsOffered && (
                              <div className="space-y-2">
                                <div>
                                  <label
                                    htmlFor={webFetchMaxCharsId}
                                    className="block font-aeonik text-sm font-medium text-content-primary"
                                  >
                                    Page truncation limit
                                  </label>
                                  <div className="font-aeonik-fono text-xs text-content-muted">
                                    Maximum text read from each fetched web
                                    page.
                                  </div>
                                </div>
                                <SettingsPicker
                                  id={webFetchMaxCharsId}
                                  label="Page truncation limit"
                                  value={webFetchMaxChars}
                                  onChange={setWebFetchMaxChars}
                                  options={includingCurrent(
                                    WEB_FETCH_MAX_CHAR_OPTIONS,
                                    webFetchMaxChars,
                                  ).map((limit) => ({
                                    value: limit,
                                    label: formatWebFetchMaxChars(limit),
                                  }))}
                                />
                              </div>
                            )}

                            <div
                              className={cn(
                                'flex items-start justify-between',
                                webFetchMaxCharsOffered &&
                                  'border-t border-border-subtle pt-4',
                              )}
                            >
                              <div className="mr-3 flex-1">
                                <div className="font-aeonik text-sm font-medium text-content-primary">
                                  Automatic PII Blocking
                                </div>
                                <div className="font-aeonik-fono text-xs text-content-muted">
                                  Remove personal information from web search
                                  queries. Web search fails if the check
                                  can&apos;t run.
                                </div>
                              </div>
                              <ToggleSwitch
                                aria-label="Automatic PII Blocking"
                                checked={piiCheckEnabled}
                                onChange={setPiiCheckEnabled}
                              />
                            </div>

                            {promptInjectionCheckOffered && (
                              <div className="flex items-start justify-between border-t border-border-subtle pt-4">
                                <div className="mr-3 flex-1">
                                  <div className="font-aeonik text-sm font-medium text-content-primary">
                                    Prompt Injection Protection
                                  </div>
                                  <div className="font-aeonik-fono text-xs text-content-muted">
                                    Screen web results for instructions aimed at
                                    the assistant. Web search fails if screening
                                    can&apos;t run.
                                  </div>
                                </div>
                                <ToggleSwitch
                                  aria-label="Prompt Injection Protection"
                                  checked={promptInjectionCheckEnabled}
                                  onChange={setPromptInjectionCheckEnabled}
                                />
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Generative UI */}
                      <div
                        className={cn(
                          'rounded-lg border border-border-subtle p-4',
                          isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                        )}
                      >
                        <div className="flex items-start justify-between">
                          <div className="mr-3 flex-1">
                            <div className="font-aeonik text-sm font-medium text-content-primary">
                              Generative UI
                            </div>
                            <div className="font-aeonik-fono text-xs text-content-muted">
                              Let Al render interactive widgets like charts and
                              timelines. When off, no tool capabilities are sent
                              to the model.
                            </div>
                          </div>
                          <ToggleSwitch
                            aria-label="Generative UI"
                            checked={genUIEnabled}
                            onChange={setGenUIEnabled}
                          />
                        </div>
                      </div>
                    </div>
                  </fieldset>
                </>
              )}

              {/* Privacy Tab */}
              {activeTab === 'privacy' && (
                <>
                  <div className="space-y-3">
                    <h3 className="font-aeonik text-sm font-medium text-content-secondary">
                      Privacy
                    </h3>
                    <fieldset
                      disabled={profileLocked}
                      className="min-w-0 space-y-3 disabled:opacity-60"
                    >
                      <div
                        className={cn(
                          'rounded-lg border border-border-subtle p-4',
                          isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                        )}
                      >
                        <div className="flex items-start justify-between">
                          <div className="mr-3 flex-1">
                            <div className="font-aeonik text-sm font-medium text-content-primary">
                              Redact sidebar chat titles
                            </div>
                            <div className="font-aeonik-fono text-xs text-content-muted">
                              Cover inactive chat titles until you hover over
                              them.
                            </div>
                          </div>
                          <ToggleSwitch
                            aria-label="Redact sidebar chat titles"
                            checked={pixelateSidebarChatTitles}
                            onChange={setPixelateSidebarChatTitles}
                          />
                        </div>
                      </div>
                      <div
                        className={cn(
                          'rounded-lg border border-border-subtle p-4',
                          isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                        )}
                      >
                        <div className="flex items-start justify-between">
                          <div className="mr-3 flex-1">
                            <div className="font-aeonik text-sm font-medium text-content-primary">
                              Show chat title in browser tab
                            </div>
                            <div className="font-aeonik-fono text-xs text-content-muted">
                              When off, the tab shows only &ldquo;
                              {CONSTANTS.BASE_DOCUMENT_TITLE}&rdquo;.
                            </div>
                          </div>
                          <ToggleSwitch
                            aria-label="Show chat title in browser tab"
                            checked={browserTabChatTitle}
                            onChange={setBrowserTabChatTitle}
                          />
                        </div>
                      </div>
                    </fieldset>
                    <AutoLockSettings
                      isDarkMode={isDarkMode}
                      isSignedIn={Boolean(isSignedIn)}
                    />
                  </div>
                </>
              )}

              {/* Chat Tab */}
              {activeTab === 'chat' && (
                <>
                  {/* Conversation Settings */}
                  <fieldset
                    disabled={profileLocked}
                    className="min-w-0 space-y-3 disabled:opacity-60"
                  >
                    <h3 className="font-aeonik text-sm font-medium text-content-secondary">
                      Conversation Settings
                    </h3>
                    {/* Chat Font */}
                    <div
                      className={cn(
                        'rounded-lg border border-border-subtle p-4',
                        isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                      )}
                    >
                      <div className="mb-3">
                        <div className="font-aeonik text-sm font-medium text-content-primary">
                          Chat font
                        </div>
                        <div className="font-aeonik-fono text-xs text-content-muted">
                          Choose the font for chat messages
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {(
                          [
                            {
                              id: 'system',
                              label: 'System',
                              fontClass: 'font-system',
                            },
                            {
                              id: 'serif',
                              label: 'Serif',
                              fontClass: 'font-lora',
                            },
                            {
                              id: 'book',
                              label: 'Book',
                              fontClass: 'font-literata',
                            },
                            {
                              id: 'mono',
                              label: 'Mono',
                              fontClass: 'font-aeonik-fono',
                            },
                            {
                              id: 'code',
                              label: 'Code',
                              fontClass: 'font-openmono',
                            },
                            {
                              id: 'hyperlegible',
                              label: 'High legibility',
                              fontClass: 'font-atkinson-hyperlegible-next',
                            },
                            {
                              id: 'dyslexic',
                              label: 'Dyslexic friendly',
                              fontClass: 'font-opendyslexic',
                            },
                          ] as const
                        ).map((font) => (
                          <button
                            key={font.id}
                            onClick={() => handleChatFontChange(font.id)}
                            className={cn(
                              'flex flex-col items-center gap-1 rounded-lg border p-2 transition-all',
                              chatFont === font.id
                                ? 'border-highlight bg-primary/20'
                                : 'border-border-subtle hover:border-border-strong',
                            )}
                          >
                            <div
                              className={cn(
                                'flex h-8 w-full items-center justify-center text-lg text-content-primary',
                                font.fontClass,
                              )}
                            >
                              Aa
                            </div>
                            <span className="text-[10px] text-content-secondary">
                              {font.label}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                    {/* Text size */}
                    <div
                      className={cn(
                        'rounded-lg border border-border-subtle p-4',
                        isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                      )}
                    >
                      <div className="mb-3">
                        <div
                          id={chatTextSizeLabelId}
                          className="font-aeonik text-sm font-medium text-content-primary"
                        >
                          Text size
                        </div>
                        <div className="font-aeonik-fono text-xs text-content-muted">
                          Choose the text size for chat messages on this device
                        </div>
                      </div>
                      <div
                        role="radiogroup"
                        aria-labelledby={chatTextSizeLabelId}
                        className="grid grid-cols-5 gap-2"
                      >
                        {CHAT_TEXT_SIZES.map((size) => (
                          <label
                            key={size.id}
                            className={cn(
                              'flex h-12 cursor-pointer items-center justify-center rounded-lg border text-content-primary transition-all has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                              size.sampleClass,
                              chatTextSize === size.id
                                ? 'border-highlight bg-primary/20'
                                : 'border-border-subtle hover:border-border-strong',
                            )}
                          >
                            <input
                              type="radio"
                              name={chatTextSizeLabelId}
                              value={size.id}
                              aria-label={size.label}
                              checked={chatTextSize === size.id}
                              onChange={() => setChatTextSize(size.id)}
                              className="sr-only"
                            />
                            <span aria-hidden="true">A</span>
                          </label>
                        ))}
                      </div>
                    </div>
                    {/* Read aloud speed */}
                    <div
                      className={cn(
                        'rounded-lg border border-border-subtle p-4',
                        isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                      )}
                    >
                      <div className="mb-3">
                        <div
                          id={readAloudSpeedLabelId}
                          className="font-aeonik text-sm font-medium text-content-primary"
                        >
                          Read aloud speed
                        </div>
                        <div className="font-aeonik-fono text-xs text-content-muted">
                          How fast replies are read aloud
                        </div>
                      </div>
                      <div
                        role="radiogroup"
                        aria-labelledby={readAloudSpeedLabelId}
                        className="grid grid-cols-5 gap-2"
                      >
                        {READ_ALOUD_SPEEDS.map((speed) => (
                          <label
                            key={speed}
                            className={cn(
                              'cursor-pointer rounded-lg border px-2 py-1.5 text-center text-xs text-content-primary transition-all has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                              readAloudSpeed === speed
                                ? 'border-highlight bg-primary/20'
                                : 'border-border-subtle hover:border-border-strong',
                            )}
                          >
                            <input
                              type="radio"
                              name={readAloudSpeedLabelId}
                              value={speed}
                              checked={readAloudSpeed === speed}
                              onChange={() => setReadAloudSpeed(speed)}
                              className="sr-only"
                            />
                            {speed}×
                          </label>
                        ))}
                      </div>
                    </div>
                    {/* Response Language */}
                    <div
                      className={cn(
                        'rounded-lg border border-border-subtle p-4',
                        isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                      )}
                    >
                      <div className="space-y-3">
                        <div>
                          <div className="font-aeonik text-sm font-medium text-content-primary">
                            Response Language
                          </div>
                          <div className="font-aeonik-fono text-xs text-content-muted">
                            Language for AI responses
                          </div>
                        </div>
                        <SettingsPicker
                          label="Response language"
                          value={language}
                          onChange={handleLanguageChange}
                          options={includingCurrent(
                            RESPONSE_LANGUAGES,
                            language,
                          ).map((lang) => ({ value: lang, label: lang }))}
                        />
                      </div>
                    </div>
                    {/* Enter inserts newline */}
                    <div
                      className={cn(
                        'rounded-lg border border-border-subtle p-4',
                        isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                      )}
                    >
                      <div className="flex items-start justify-between">
                        <div className="mr-3 flex-1">
                          <div className="font-aeonik text-sm font-medium text-content-primary">
                            Press Enter for new line
                          </div>
                          <div className="font-aeonik-fono text-xs text-content-muted">
                            Enter inserts a new line instead of sending your
                            message. Send with Cmd/Ctrl+Enter or the send
                            button. On phones, Enter always inserts a new line.
                          </div>
                        </div>
                        <ToggleSwitch
                          aria-label="Press Enter for new line"
                          checked={enterToNewlineEnabled}
                          onChange={setEnterToNewlineEnabled}
                        />
                      </div>
                    </div>
                    {/* Always notify */}
                    {isSignedIn &&
                      alwaysNotifyOffered &&
                      pushNotificationsAvailable() && (
                        <div
                          className={cn(
                            'rounded-lg border border-border-subtle p-4',
                            isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                          )}
                        >
                          <div className="flex items-start justify-between">
                            <div className="mr-3 flex-1">
                              <div className="font-aeonik text-sm font-medium text-content-primary">
                                Always notify me
                              </div>
                              <div className="font-aeonik-fono text-xs text-content-muted">
                                Get a notification when a reply takes a while,
                                without being asked each time, on each of your
                                devices that allows notifications.
                              </div>
                              {alwaysNotify && pushPermissionDenied() && (
                                <div className="mt-1 font-aeonik-fono text-xs text-highlight">
                                  This browser blocks notifications from
                                  Tinfoil.
                                </div>
                              )}
                            </div>
                            <ToggleSwitch
                              aria-label="Always notify me"
                              checked={alwaysNotify}
                              onChange={handleAlwaysNotifyChange}
                            />
                          </div>
                        </div>
                      )}
                  </fieldset>

                  {voicePreferences && <VoiceSettings {...voicePreferences} />}
                </>
              )}

              {/* Personalization Tab */}
              {activeTab === 'personalization' && (
                <>
                  {/* Enable Personalization */}
                  <div
                    className={cn(
                      'rounded-lg border border-border-subtle p-4',
                      isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                    )}
                  >
                    <div className="flex items-start justify-between">
                      <div className="mr-3 flex-1">
                        <div className="font-aeonik text-sm font-medium text-content-primary">
                          Personalize responses
                        </div>
                        <div className="font-aeonik-fono text-xs text-content-muted">
                          Tailor Al&apos;s replies using the details below. When
                          off, none of these are sent to the model.
                        </div>
                      </div>
                      <ToggleSwitch
                        aria-label="Personalize responses"
                        checked={isUsingPersonalization}
                        onChange={handleTogglePersonalization}
                      />
                    </div>
                  </div>

                  {isUsingPersonalization && (
                    <>
                      {/* Nickname */}
                      <div
                        className={cn(
                          'rounded-lg border border-border-subtle p-4',
                          isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                        )}
                      >
                        <div className="space-y-3">
                          <div>
                            <div className="font-aeonik text-sm font-medium text-content-primary">
                              Name
                            </div>
                            <div className="font-aeonik-fono text-xs text-content-muted">
                              How should Al call you?
                            </div>
                          </div>
                          <input
                            type="text"
                            value={nickname}
                            onChange={(e) =>
                              handleNicknameChange(e.target.value)
                            }
                            placeholder="Nickname"
                            className={cn(
                              'w-full rounded-md border px-3 py-2 text-sm focus:outline-none focus-visible:ring-1 focus-visible:ring-border-strong',
                              isDarkMode
                                ? 'border-border-strong bg-surface-chat text-content-secondary placeholder:text-content-muted'
                                : 'border-border-subtle bg-surface-sidebar text-content-primary placeholder:text-content-muted',
                            )}
                          />
                        </div>
                      </div>

                      {/* Profession */}
                      <div
                        className={cn(
                          'rounded-lg border border-border-subtle p-4',
                          isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                        )}
                      >
                        <div className="space-y-3">
                          <div>
                            <div className="font-aeonik text-sm font-medium text-content-primary">
                              Occupation
                            </div>
                            <div className="font-aeonik-fono text-xs text-content-muted">
                              What do you do?
                            </div>
                          </div>
                          <input
                            type="text"
                            value={profession}
                            onChange={(e) =>
                              handleProfessionChange(e.target.value)
                            }
                            placeholder="Your occupation"
                            className={cn(
                              'w-full rounded-md border px-3 py-2 text-sm focus:outline-none focus-visible:ring-1 focus-visible:ring-border-strong',
                              isDarkMode
                                ? 'border-border-strong bg-surface-chat text-content-secondary placeholder:text-content-muted'
                                : 'border-border-subtle bg-surface-sidebar text-content-primary placeholder:text-content-muted',
                            )}
                          />
                        </div>
                      </div>

                      {/* Traits */}
                      <div
                        className={cn(
                          'rounded-site-lg border border-border-subtle p-4',
                          isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                        )}
                      >
                        <div className="space-y-3">
                          <div>
                            <div className="font-aeonik text-sm font-medium text-content-primary">
                              Conversational Traits
                            </div>
                            <div className="font-aeonik-fono text-xs text-content-muted">
                              What traits should Al have?
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {availableTraits.map((trait) => (
                              <button
                                key={trait}
                                onClick={() => handleTraitToggle(trait)}
                                aria-pressed={selectedTraits.includes(trait)}
                                className={cn(
                                  'rounded-site-control px-3 py-1.5 text-sm transition-colors',
                                  selectedTraits.includes(trait)
                                    ? 'bg-primary text-primary-foreground'
                                    : isDarkMode
                                      ? 'bg-surface-chat text-content-secondary hover:bg-surface-chat'
                                      : 'border border-border-subtle bg-surface-sidebar text-content-secondary hover:bg-surface-chat',
                                )}
                              >
                                {selectedTraits.includes(trait) ? (
                                  <TfBoxCheckmark
                                    className="inline-block h-3 w-3"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <TfPlusAnimated
                                    className="inline-block h-3 w-3"
                                    aria-hidden="true"
                                  />
                                )}{' '}
                                {trait}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Additional Context */}
                      <div
                        className={cn(
                          'rounded-lg border border-border-subtle p-4',
                          isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                        )}
                      >
                        <div className="space-y-3">
                          <div>
                            <div className="font-aeonik text-sm font-medium text-content-primary">
                              Additional Context
                            </div>
                            <div className="font-aeonik-fono text-xs text-content-muted">
                              Anything else Al should know about you?
                            </div>
                          </div>
                          <textarea
                            value={additionalContext}
                            onChange={(e) =>
                              handleContextChange(e.target.value)
                            }
                            placeholder="Interests and other preferences you'd like Al to know about you."
                            rows={3}
                            className={cn(
                              'w-full resize-none rounded-md border px-3 py-2 text-sm focus:outline-none focus-visible:ring-1 focus-visible:ring-border-strong',
                              isDarkMode
                                ? 'border-border-strong bg-surface-chat text-content-secondary placeholder:text-content-muted'
                                : 'border-border-subtle bg-surface-sidebar text-content-primary placeholder:text-content-muted',
                            )}
                          />
                        </div>
                      </div>

                      {!showClearPersonalizationConfirm ? (
                        <button
                          onClick={() =>
                            setShowClearPersonalizationConfirm(true)
                          }
                          className={cn(
                            'w-full rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors',
                            isDarkMode
                              ? 'border-red-500/30 bg-red-950/20 text-red-400 hover:bg-red-950/40'
                              : 'border-red-300 bg-red-50 text-red-600 hover:bg-red-100',
                          )}
                        >
                          Clear details
                        </button>
                      ) : (
                        <div className="space-y-2 rounded-lg border border-border-subtle p-3">
                          <p className="font-aeonik-fono text-xs text-content-muted">
                            Clear your name, occupation, traits, and additional
                            context? Your personalization setting and response
                            language will not change.
                          </p>
                          <div className="flex gap-2">
                            <button
                              onClick={handleClearPersonalization}
                              className={cn(
                                'flex-1 rounded-md px-3 py-1.5 text-sm font-medium text-white',
                                isDarkMode
                                  ? 'bg-red-600 hover:bg-red-500'
                                  : 'bg-red-600 hover:bg-red-700',
                              )}
                            >
                              Clear details
                            </button>
                            <button
                              onClick={() =>
                                setShowClearPersonalizationConfirm(false)
                              }
                              className="flex-1 rounded-md border border-border-subtle px-3 py-1.5 text-sm font-medium text-content-secondary"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </>
              )}

              {/* Prompts Tab */}
              {activeTab === 'prompts' && (
                <>
                  <div className="space-y-3">
                    <h3 className="font-aeonik text-sm font-medium text-content-secondary">
                      Default Prompt
                    </h3>
                    <div
                      className={cn(
                        'rounded-lg border border-border-subtle p-4',
                        isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                      )}
                    >
                      <div className="space-y-3">
                        <div>
                          <div className="font-aeonik text-sm font-medium text-content-primary">
                            Default prompt for new chats
                          </div>
                          <div className="font-aeonik-fono text-xs text-content-muted">
                            New chats start with this prompt from your library.
                            You can still switch prompts in any chat.
                          </div>
                        </div>
                        <SettingsPicker
                          label="Default prompt for new chats"
                          value={defaultPreset?.id ?? ''}
                          onChange={(id) => setDefaultPreset(id || null)}
                          options={[{ value: '', label: 'Tinfoil default' }]}
                          groups={[
                            {
                              name: 'Your prompts',
                              options: userPresets.map(promptOption),
                            },
                            {
                              name: 'Built-in',
                              options: builtInPresets.map(promptOption),
                            },
                          ]}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <h3 className="font-aeonik text-sm font-medium text-content-secondary">
                      {CONSTANTS.PROMPT_LIBRARY_LABEL}
                    </h3>
                    <button
                      type="button"
                      onClick={() => {
                        setIsOpen(false)
                        onOpenPromptLibrary()
                      }}
                      className={cn(
                        'flex w-full items-center gap-3 rounded-lg border border-border-subtle p-4 text-left transition-colors hover:bg-surface-chat',
                        isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                      )}
                    >
                      <span className="flex h-9 w-9 flex-none items-center justify-center rounded-lg bg-surface-chat text-content-secondary">
                        <TfToolsAnimated
                          className="h-5 w-5"
                          aria-hidden="true"
                        />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-aeonik text-sm font-medium text-content-primary">
                          Open prompt library
                        </span>
                        <span className="mt-0.5 block font-aeonik-fono text-xs text-content-muted">
                          Browse built-in prompts and create or manage your own.
                        </span>
                      </span>
                      <TfChevronRightAnimated
                        className="h-4 w-4 flex-none text-content-muted"
                        aria-hidden="true"
                      />
                    </button>
                  </div>
                </>
              )}

              {/* Cloud Sync Tab */}
              {activeTab === 'cloud-sync' && (
                <>
                  {/* How It Works - Collapsible */}
                  <div
                    className={cn(
                      'rounded-lg border border-border-subtle',
                      isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => setIsHowItWorksOpen((prev) => !prev)}
                      className="flex w-full items-center justify-between p-4"
                    >
                      <div className="flex items-center gap-2">
                        <TfLightbulbAnimated
                          className="h-4 w-4 text-content-muted"
                          aria-hidden="true"
                        />
                        <h3 className="font-aeonik text-sm font-medium text-content-secondary">
                          How It Works
                        </h3>
                      </div>
                      <TfChevronDownAnimated
                        className={cn(
                          'h-4 w-4 text-content-muted transition-transform',
                          isHowItWorksOpen && 'rotate-180',
                        )}
                        aria-hidden="true"
                      />
                    </button>
                    {isHowItWorksOpen && (
                      <div className="space-y-3 border-t border-border-subtle p-4">
                        <div className="flex items-start gap-3">
                          <StepNumber step={1} />
                          <div className="font-aeonik-fono text-sm text-content-muted">
                            Your chats are encrypted with a key that only you
                            possess and stored encrypted in the cloud. Nobody
                            but you can access your backed up chats.
                          </div>
                        </div>
                        <div className="flex items-start gap-3">
                          <StepNumber step={2} />
                          <div className="font-aeonik-fono text-sm text-content-muted">
                            Only you have the encryption key. Tinfoil cannot
                            read your messages.
                          </div>
                        </div>
                        <div className="flex items-start gap-3">
                          <StepNumber step={3} />
                          <div className="font-aeonik-fono text-sm text-content-muted">
                            Use a passkey to seamlessly sync your chats across
                            devices, or manually enter your encryption key.
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Cloud Sync */}
                  <div className="space-y-3">
                    <h3 className="font-aeonik text-sm font-medium text-content-secondary">
                      Cloud Sync
                    </h3>
                    <div
                      className={cn(
                        'rounded-lg border border-border-subtle p-4',
                        isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="font-aeonik text-sm font-medium text-content-primary">
                            Encrypted Cloud Sync
                          </div>
                          <div className="font-aeonik-fono text-xs text-content-muted">
                            {!cloudSyncEnabled
                              ? 'Turn on Cloud Sync to back up and access your data across devices.'
                              : keyLocked
                                ? 'Unlock your encryption key to access your saved chats.'
                                : 'End-to-end encrypted. Only you can access your chats and data.'}
                          </div>
                          {cloudSyncEnabled && !keyLocked && (
                            <CloudSyncStatusLine
                              status={api.syncStatus}
                              loadFailed={!profileReady && !!sessionError}
                            />
                          )}
                        </div>
                        <ToggleSwitch
                          aria-label="Encrypted Cloud Sync"
                          checked={cloudSyncEnabled}
                          onChange={(checked) =>
                            void handleCloudSyncToggle(checked)
                          }
                        />
                      </div>
                    </div>
                    {keyLocked && (
                      <CloudSyncHealthCard
                        isDarkMode={isDarkMode}
                        reason={encryptionKey ? 'key-mismatch' : 'key-recovery'}
                        onRecoverClick={
                          onCloudSyncSetupClick
                            ? () => {
                                setIsOpen(false)
                                onCloudSyncSetupClick()
                              }
                            : undefined
                        }
                      />
                    )}
                  </div>

                  {/* Your Personal Encryption Key - Collapsible */}
                  {cloudSyncEnabled && (
                    <div
                      className={cn(
                        'rounded-lg border border-border-subtle',
                        isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                      )}
                    >
                      <div className="flex w-full items-center justify-between p-4">
                        <div className="flex items-center gap-2">
                          <TfKey
                            className="h-4 w-4 text-content-muted"
                            aria-hidden="true"
                          />
                          <h3 className="font-aeonik text-sm font-medium text-content-secondary">
                            Your Personal Encryption Key
                          </h3>
                        </div>
                      </div>
                      <div className="space-y-3 border-t border-border-subtle p-4">
                        {encryptionKey ? (
                          <div className="flex w-full items-end gap-2">
                            <motion.div
                              layout="size"
                              transition={{
                                type: 'spring',
                                damping: 25,
                                stiffness: 400,
                                mass: 0.5,
                              }}
                              className={cn(
                                'relative min-w-0 flex-1 rounded-lg border border-border-subtle bg-surface-chat transition-colors duration-300 hover:border-blue-500/50',
                                isQRCodeExpanded ? 'p-3' : 'pr-2',
                              )}
                            >
                              {/* Key row (always visible) */}
                              <div className="flex items-center">
                                <div
                                  onClick={handleCopyKey}
                                  className="min-w-0 flex-1 cursor-pointer overflow-hidden px-3 py-2 text-left"
                                >
                                  <code className="block h-5 overflow-hidden whitespace-nowrap font-mono text-sm leading-5 text-blue-500">
                                    <ScrambleText
                                      text={encryptionKey}
                                      isKeyVisible={isKeyVisible}
                                    />
                                  </code>
                                </div>
                                <div className="group relative z-10 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setIsKeyVisible(!isKeyVisible)
                                    }
                                    aria-label={
                                      isKeyVisible ? 'Hide key' : 'Show key'
                                    }
                                    className="flex items-center justify-center rounded-lg p-2 text-content-muted transition-all hover:text-content-primary"
                                  >
                                    {isKeyVisible ? (
                                      <TfEyeSlash
                                        className="h-4 w-4"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <TfEye
                                        className="h-4 w-4"
                                        aria-hidden="true"
                                      />
                                    )}
                                  </button>
                                  <span className="pointer-events-none absolute left-1/2 top-full z-50 mt-1 -translate-x-1/2 whitespace-nowrap rounded border border-border-subtle bg-surface-chat-background px-2 py-1 text-xs text-content-primary opacity-0 shadow-sm transition-opacity group-hover:opacity-100">
                                    {isKeyVisible ? 'Hide key' : 'Show key'}
                                  </span>
                                </div>
                              </div>

                              {/* QR code (below key, pushes container open) */}
                              <motion.div
                                initial={false}
                                animate={isQRCodeExpanded ? 'open' : 'closed'}
                                variants={{
                                  open: {
                                    height: 140,
                                    marginTop: 12,
                                    opacity: 1,
                                  },
                                  closed: {
                                    height: 0,
                                    marginTop: 0,
                                    opacity: 0,
                                  },
                                }}
                                transition={{
                                  type: 'spring',
                                  damping: 25,
                                  stiffness: 400,
                                  mass: 0.5,
                                }}
                                className="overflow-hidden"
                              >
                                <motion.div
                                  initial={false}
                                  animate={
                                    isQRCodeExpanded
                                      ? { scale: 1 }
                                      : { scale: 0.85 }
                                  }
                                  transition={{
                                    type: 'spring',
                                    damping: 25,
                                    stiffness: 400,
                                    mass: 0.5,
                                  }}
                                  style={{ transformOrigin: 'top' }}
                                  className="flex justify-center"
                                >
                                  <QRCode
                                    value={encryptionKey}
                                    size={140}
                                    level="H"
                                    bgColor={
                                      isDarkMode
                                        ? TINFOIL_COLORS.surface.cardDark
                                        : TINFOIL_COLORS.surface.cardLight
                                    }
                                    fgColor="#3b82f6"
                                  />
                                </motion.div>
                              </motion.div>

                              {/* Copied overlay */}
                              <AnimatePresence>
                                {isCopied && (
                                  <motion.span
                                    initial={{
                                      opacity: 0,
                                      filter: 'blur(4px)',
                                      scale: 0.9,
                                    }}
                                    animate={{
                                      opacity: 1,
                                      filter: 'blur(0px)',
                                      scale: 1,
                                    }}
                                    exit={{
                                      opacity: 0,
                                      filter: 'blur(4px)',
                                      scale: 1.1,
                                    }}
                                    className="absolute inset-0 z-20 flex items-center justify-center rounded-lg bg-blue-500/90 text-sm font-medium text-white backdrop-blur-sm"
                                  >
                                    Copied!
                                  </motion.span>
                                )}
                              </AnimatePresence>
                            </motion.div>
                            <div className="flex shrink-0 items-center gap-1">
                              <div className="group relative">
                                <button
                                  onClick={() =>
                                    setIsQRCodeExpanded(!isQRCodeExpanded)
                                  }
                                  aria-label="Show QR code"
                                  className={cn(
                                    'flex items-center justify-center rounded-lg p-2 transition-all hover:text-content-primary',
                                    isQRCodeExpanded
                                      ? 'text-blue-500'
                                      : 'text-content-muted',
                                  )}
                                >
                                  <BsQrCode
                                    className="h-4 w-4"
                                    aria-hidden="true"
                                  />
                                </button>
                                <span className="pointer-events-none absolute left-1/2 top-full z-50 mt-1 -translate-x-1/2 whitespace-nowrap rounded border border-border-subtle bg-surface-chat-background px-2 py-1 text-xs text-content-primary opacity-0 shadow-sm transition-opacity group-hover:opacity-100">
                                  QR code
                                </span>
                              </div>
                              <div className="group relative">
                                <button
                                  onClick={downloadKeyAsPEM}
                                  aria-label="Download encryption key as PEM file"
                                  className="flex items-center justify-center rounded-lg p-2 text-content-muted transition-all hover:text-content-primary"
                                >
                                  <TfDownload
                                    className="h-4 w-4"
                                    aria-hidden="true"
                                  />
                                </button>
                                <span className="pointer-events-none absolute left-1/2 top-full z-50 mt-1 -translate-x-1/2 whitespace-nowrap rounded border border-border-subtle bg-surface-chat-background px-2 py-1 text-xs text-content-primary opacity-0 shadow-sm transition-opacity group-hover:opacity-100">
                                  Download
                                </span>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <p className="text-sm text-content-muted">
                            No encryption key set
                          </p>
                        )}
                        <p className="text-xs text-content-muted">
                          Do not share this key with anyone. Only save it in a
                          secure location.
                        </p>
                      </div>
                    </div>
                  )}

                  <RetiredKeys isDarkMode={isDarkMode} />

                  {/* Passkey Section */}
                  {cloudSyncEnabled &&
                    (passkeyActive ||
                      (passkeySetupAvailable && onSetupPasskey) ||
                      (passkeyAddDeviceAvailable &&
                        onAddPasskeyToThisDevice)) && (
                      <div className="space-y-3">
                        <h3 className="font-aeonik text-sm font-medium text-content-secondary">
                          Passkey
                        </h3>

                        {/* Passkey Active Status */}
                        {passkeyActive && (
                          <div
                            className={cn(
                              'rounded-lg border border-border-subtle p-4',
                              isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                            )}
                          >
                            <div className="flex items-start gap-2">
                              <TfPersonKey
                                className="mt-0.5 h-4 w-4 shrink-0 text-brand-accent-dark dark:text-brand-accent-light"
                                aria-hidden="true"
                              />
                              <div>
                                <span className="text-sm font-medium text-content-primary">
                                  Sync and backup using Passkeys
                                </span>
                                <p className="text-xs text-content-muted">
                                  Use a passkey or security key to sync chats
                                  across devices
                                </p>
                              </div>
                            </div>
                            <div className="ml-6 mt-2 flex items-center gap-1.5">
                              <TfShieldCheckAnimated
                                className="h-3.5 w-3.5 text-brand-accent-dark dark:text-brand-accent-light"
                                aria-hidden="true"
                              />
                              <span className="text-xs font-medium text-brand-accent-dark dark:text-brand-accent-light">
                                Passkey active
                              </span>
                            </div>
                          </div>
                        )}

                        {/* Per-device passkey inventory */}
                        {passkeyBundles.length > 0 && (
                          <PasskeyBundleInventory
                            entries={passkeyBundles}
                            isDarkMode={isDarkMode}
                            removingId={removingPasskeyId}
                            keyStatus={passkeyKeyStatus}
                            onRemove={async (credentialId) => {
                              // Guard non-pointer activation paths;
                              // one removal at a time.
                              if (removingPasskeyId !== null) return
                              setRemovingPasskeyId(credentialId)
                              try {
                                const removal =
                                  await deletePasskeyCredential(credentialId)
                                if (removal === 'removed') {
                                  toast({
                                    title: 'Passkey recovery removed',
                                    description:
                                      'That platform can no longer recover your cloud encryption key with this bundle.',
                                  })
                                  await refreshPasskeyBundles()
                                  if (onRefreshBundleState) {
                                    await onRefreshBundleState()
                                  }
                                } else if (removal === 'unproven') {
                                  toast({
                                    title: 'Use That Passkey to Remove It',
                                    description:
                                      "Removing a passkey takes the passkey itself. Use it on the device or security key it's saved on.",
                                    variant: 'destructive',
                                  })
                                } else if (removal === 'failed') {
                                  toast({
                                    title: 'Could not remove passkey',
                                    description:
                                      'Please try again in a moment.',
                                    variant: 'destructive',
                                  })
                                }
                              } catch (error) {
                                logError(
                                  'Failed to remove passkey credential',
                                  error,
                                  {
                                    component: 'SettingsModal',
                                    action: 'onRemovePasskey',
                                  },
                                )
                                toast({
                                  title: 'Could not remove passkey',
                                  description: 'Please try again in a moment.',
                                  variant: 'destructive',
                                })
                              } finally {
                                setRemovingPasskeyId(null)
                              }
                            }}
                          />
                        )}

                        {/* Passkey Setup Prompt */}
                        {!passkeyActive &&
                          passkeySetupAvailable &&
                          onSetupPasskey && (
                            <button
                              onClick={async () => {
                                setIsSettingUpPasskey(true)
                                try {
                                  const success = await onSetupPasskey()
                                  if (success) {
                                    toast({
                                      title: 'Passkey created',
                                      description:
                                        'Your encryption key is now backed up with your passkey',
                                    })
                                  }
                                } catch (error) {
                                  const described =
                                    describePasskeySetupFailure(error)
                                  toast({
                                    title:
                                      described?.title ??
                                      'Passkey setup failed',
                                    description:
                                      described?.description ??
                                      'Could not create passkey backup. You can try again later.',
                                    variant: 'destructive',
                                  })
                                } finally {
                                  setIsSettingUpPasskey(false)
                                }
                              }}
                              disabled={isSettingUpPasskey}
                              className={cn(
                                'w-full rounded-lg border border-border-subtle p-4 text-left transition-colors',
                                isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                                isSettingUpPasskey
                                  ? 'cursor-not-allowed opacity-50'
                                  : 'hover:bg-surface-chat/80',
                              )}
                            >
                              <div className="flex gap-2">
                                <TfPersonKey
                                  className="mt-[3px] h-4 w-4 shrink-0 text-content-secondary"
                                  aria-hidden="true"
                                />
                                <div>
                                  <span className="text-sm font-medium leading-tight text-content-primary">
                                    {isSettingUpPasskey
                                      ? 'Setting up...'
                                      : 'Add Passkey for seamless sync'}
                                  </span>
                                  <p className="text-xs text-content-muted">
                                    Use a passkey or security key to sync chats
                                    across devices
                                  </p>
                                </div>
                              </div>
                            </button>
                          )}

                        {/* Add Passkey on This Device Prompt */}
                        {!passkeyActive &&
                          passkeyAddDeviceAvailable &&
                          onAddPasskeyToThisDevice && (
                            <button
                              onClick={async () => {
                                setIsSettingUpPasskey(true)
                                try {
                                  const success =
                                    await onAddPasskeyToThisDevice()
                                  if (success) {
                                    toast({
                                      title: 'Passkey added for this device',
                                      description:
                                        'You can now unlock your chats on this device with your passkey',
                                    })
                                  }
                                } catch (error) {
                                  toast({
                                    title: getAddPasskeyErrorTitle(error),
                                    description:
                                      getAddPasskeyErrorDescription(error),
                                    variant: 'destructive',
                                  })
                                } finally {
                                  setIsSettingUpPasskey(false)
                                }
                              }}
                              disabled={isSettingUpPasskey}
                              className={cn(
                                'w-full rounded-lg border border-border-subtle p-4 text-left transition-colors',
                                isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                                isSettingUpPasskey
                                  ? 'cursor-not-allowed opacity-50'
                                  : 'hover:bg-surface-chat/80',
                              )}
                            >
                              <div className="flex gap-2">
                                <TfPersonKey
                                  className="mt-[3px] h-4 w-4 shrink-0 text-content-secondary"
                                  aria-hidden="true"
                                />
                                <div>
                                  <span className="text-sm font-medium leading-tight text-content-primary">
                                    {isSettingUpPasskey
                                      ? 'Setting up...'
                                      : 'Set Up Passkey on This Device'}
                                  </span>
                                  <p className="text-xs text-content-muted">
                                    Your other devices use a passkey already.
                                    Add one here for one-tap access.
                                  </p>
                                </div>
                              </div>
                            </button>
                          )}
                      </div>
                    )}

                  {/* Local Chats Section */}
                  {cloudSyncEnabled && localChatsEnabled && (
                    <div className="space-y-3">
                      <h3 className="font-aeonik text-sm font-medium text-content-secondary">
                        Local Chats
                      </h3>
                      <div
                        className={cn(
                          'rounded-lg border border-border-subtle p-4',
                          isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                        )}
                      >
                        <div className="space-y-3">
                          <div className="flex items-start justify-between">
                            <div className="mr-3 flex-1">
                              <div className="font-aeonik text-sm font-medium text-content-primary">
                                Enable local chats
                              </div>
                              <div className="font-aeonik-fono text-xs text-content-muted">
                                Turning this off hides the Local tab. You can’t
                                turn local chats back on.
                              </div>
                            </div>
                            <ToggleSwitch
                              aria-label="Enable local chats"
                              checked={localChatsEnabled}
                              onChange={() => setLocalOnlyModeEnabled(false)}
                            />
                          </div>
                          <div className="rounded-md border border-highlight/30 bg-primary/10 px-3 py-2">
                            <p className="text-xs font-medium text-highlight">
                              Local chats will be permanently erased when you
                              sign out. Treat local chats as temporary.
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* Data Tab */}
              {activeTab === 'data' && (
                <>
                  <div className="space-y-3">
                    <h3 className="font-aeonik text-sm font-medium text-content-secondary">
                      Import
                    </h3>
                    <div
                      hidden={!canRestoreBackup}
                      className={cn(
                        'rounded-lg border border-border-subtle',
                        isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                      )}
                    >
                      <ImportAccordionHeader
                        title="Import from Tinfoil archive"
                        panelId={`${importSectionId}-tinfoil-archive`}
                        expanded={openImportSection === 'tinfoil-archive'}
                        onToggle={() => toggleImportSection('tinfoil-archive')}
                      />
                      <div
                        id={`${importSectionId}-tinfoil-archive`}
                        hidden={openImportSection !== 'tinfoil-archive'}
                        className="border-t border-border-subtle p-4"
                      >
                        <NativeBackupRestore
                          available={canRestoreBackup}
                          ownerId={user?.id}
                          isDarkMode={isDarkMode}
                          onChatsUpdated={onChatsUpdated}
                          onProjectsUpdated={refreshProjects}
                        />
                      </div>
                    </div>
                    {!importsOffered && (
                      <div className="font-aeonik-fono text-xs text-content-muted">
                        Importing chats from ChatGPT, Claude or Tinfoil requires
                        Premium.
                      </div>
                    )}
                    {importsOffered && (
                      <>
                        {/* ChatGPT Import */}
                        <div
                          className={cn(
                            'rounded-lg border border-border-subtle',
                            isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                          )}
                        >
                          <ImportAccordionHeader
                            title="Import from ChatGPT"
                            panelId={`${importSectionId}-chatgpt`}
                            expanded={openImportSection === 'chatgpt'}
                            onToggle={() => toggleImportSection('chatgpt')}
                          />
                          {openImportSection === 'chatgpt' && (
                            <div
                              id={`${importSectionId}-chatgpt`}
                              className="space-y-3 border-t border-border-subtle p-4"
                            >
                              <ImportStep step={1}>
                                Open{' '}
                                <a
                                  href="https://chatgpt.com/#settings/DataControls"
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className={cn(
                                    'hover:underline',
                                    isDarkMode
                                      ? 'text-brand-accent-light'
                                      : 'text-[#004444]',
                                  )}
                                >
                                  ChatGPT Settings &gt; Data Controls
                                </a>
                              </ImportStep>
                              <ImportStep step={2}>
                                Click on &quot;Export data&quot; and confirm the
                                export.
                              </ImportStep>
                              <ImportStep step={3}>
                                {importsOnDevice
                                  ? 'Download and unzip the file you receive by email.'
                                  : 'Download the ZIP file you receive by email.'}
                              </ImportStep>
                              <ImportStep step={4}>
                                {importsOnDevice ? (
                                  <>
                                    Select the{' '}
                                    <code className="rounded bg-surface-chat px-1.5 py-0.5 font-mono text-xs">
                                      conversations*.json
                                    </code>{' '}
                                    files from the unzipped folder. Large
                                    exports are split into several files; select
                                    them all.
                                  </>
                                ) : (
                                  <>
                                    Select the ZIP export to include
                                    attachments, or the{' '}
                                    <code className="rounded bg-surface-chat px-1.5 py-0.5 font-mono text-xs">
                                      conversations*.json
                                    </code>{' '}
                                    files for chat text only. Large exports are
                                    split into several files; select them all.
                                  </>
                                )}
                              </ImportStep>
                              <input
                                ref={chatGptFileInputRef}
                                type="file"
                                accept={
                                  importsOnDevice ? '.json' : '.json,.zip'
                                }
                                onChange={(e) => stageImportFiles('chatgpt', e)}
                                className="hidden"
                                disabled={isImporting}
                                multiple
                              />
                              {renderImportStatus('chatgpt') ??
                                renderStagedImport('chatgpt') ?? (
                                  <button
                                    onClick={() =>
                                      chatGptFileInputRef.current?.click()
                                    }
                                    disabled={isImporting}
                                    className={cn(
                                      'mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-border-subtle px-4 py-2.5 text-sm font-medium transition-colors',
                                      isImporting
                                        ? 'cursor-not-allowed opacity-50'
                                        : 'hover:bg-surface-chat',
                                      isDarkMode
                                        ? 'bg-surface-chat text-content-primary'
                                        : 'bg-surface-sidebar text-content-primary',
                                    )}
                                  >
                                    <ArrowUpTrayIcon
                                      className="h-4 w-4"
                                      aria-hidden="true"
                                    />
                                    Select File
                                  </button>
                                )}
                            </div>
                          )}
                        </div>

                        {/* Claude Import */}
                        <div
                          className={cn(
                            'rounded-lg border border-border-subtle',
                            isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                          )}
                        >
                          <ImportAccordionHeader
                            title="Import from Claude"
                            panelId={`${importSectionId}-claude`}
                            expanded={openImportSection === 'claude'}
                            onToggle={() => toggleImportSection('claude')}
                          />
                          {openImportSection === 'claude' && (
                            <div
                              id={`${importSectionId}-claude`}
                              className="space-y-3 border-t border-border-subtle p-4"
                            >
                              <ImportStep step={1}>
                                Open{' '}
                                <a
                                  href="https://claude.ai/settings/data-privacy-controls"
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className={cn(
                                    'hover:underline',
                                    isDarkMode
                                      ? 'text-brand-accent-light'
                                      : 'text-[#004444]',
                                  )}
                                >
                                  Claude Settings &gt; Privacy
                                </a>
                              </ImportStep>
                              <ImportStep step={2}>
                                Click on &quot;Export data&quot; and confirm the
                                export.
                              </ImportStep>
                              <ImportStep step={3}>
                                {!importsOnDevice
                                  ? 'Download the ZIP file you receive by email.'
                                  : 'Download and unzip the file you receive by email.'}
                              </ImportStep>
                              <ImportStep step={4}>
                                {!importsOnDevice ? (
                                  <>
                                    Select the ZIP export with the Conversations
                                    button to include attachments. For projects,
                                    select every file in the unzipped{' '}
                                    <code className="rounded bg-surface-chat px-1.5 py-0.5 font-mono text-xs">
                                      projects
                                    </code>{' '}
                                    folder. Claude exports do not record which
                                    project a chat belonged to, so project chats
                                    import as regular chats.
                                  </>
                                ) : (
                                  <>
                                    Select the{' '}
                                    <code className="rounded bg-surface-chat px-1.5 py-0.5 font-mono text-xs">
                                      conversations*.json
                                    </code>{' '}
                                    files from the unzipped folder, or every
                                    file in its{' '}
                                    <code className="rounded bg-surface-chat px-1.5 py-0.5 font-mono text-xs">
                                      projects
                                    </code>{' '}
                                    folder. Large exports are split into several
                                    files; select them all. Claude exports do
                                    not record which project a chat belonged to,
                                    so project chats import as regular chats.
                                  </>
                                )}
                              </ImportStep>
                              <input
                                ref={claudeConversationsFileInputRef}
                                type="file"
                                accept={
                                  importsOnDevice ? '.json' : '.json,.zip'
                                }
                                onChange={(e) =>
                                  stageImportFiles('claude-conversations', e)
                                }
                                className="hidden"
                                disabled={isImporting}
                                multiple
                              />
                              <input
                                ref={claudeProjectsFileInputRef}
                                type="file"
                                accept=".json"
                                onChange={(e) =>
                                  stageImportFiles('claude-projects', e)
                                }
                                className="hidden"
                                disabled={isImporting}
                                multiple
                              />
                              {renderImportStatus('claude') ??
                                renderStagedImport('claude') ?? (
                                  <div className="mt-2 flex gap-2">
                                    <button
                                      onClick={() =>
                                        claudeConversationsFileInputRef.current?.click()
                                      }
                                      disabled={isImporting}
                                      className={cn(
                                        'flex flex-1 items-center justify-center gap-2 rounded-lg border border-border-subtle px-4 py-2.5 text-sm font-medium transition-colors',
                                        isImporting
                                          ? 'cursor-not-allowed opacity-50'
                                          : 'hover:bg-surface-chat',
                                        isDarkMode
                                          ? 'bg-surface-chat text-content-primary'
                                          : 'bg-surface-sidebar text-content-primary',
                                      )}
                                    >
                                      <ArrowUpTrayIcon
                                        className="h-4 w-4"
                                        aria-hidden="true"
                                      />
                                      Conversations
                                    </button>
                                    <button
                                      onClick={() =>
                                        claudeProjectsFileInputRef.current?.click()
                                      }
                                      disabled={isImporting}
                                      className={cn(
                                        'flex flex-1 items-center justify-center gap-2 rounded-lg border border-border-subtle px-4 py-2.5 text-sm font-medium transition-colors',
                                        isImporting
                                          ? 'cursor-not-allowed opacity-50'
                                          : 'hover:bg-surface-chat',
                                        isDarkMode
                                          ? 'bg-surface-chat text-content-primary'
                                          : 'bg-surface-sidebar text-content-primary',
                                      )}
                                    >
                                      <ArrowUpTrayIcon
                                        className="h-4 w-4"
                                        aria-hidden="true"
                                      />
                                      Projects
                                    </button>
                                  </div>
                                )}
                            </div>
                          )}
                        </div>

                        {/* Tinfoil Import */}
                        <div
                          className={cn(
                            'rounded-lg border border-border-subtle',
                            isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                          )}
                        >
                          <ImportAccordionHeader
                            title="Import from Tinfoil"
                            panelId={`${importSectionId}-tinfoil`}
                            expanded={openImportSection === 'tinfoil'}
                            onToggle={() => toggleImportSection('tinfoil')}
                          />
                          {openImportSection === 'tinfoil' && (
                            <div
                              id={`${importSectionId}-tinfoil`}
                              className="space-y-3 border-t border-border-subtle p-4"
                            >
                              <div className="font-aeonik-fono text-xs text-content-muted">
                                {importsOnDevice
                                  ? 'Import a Tinfoil export or recovery ZIP. Chats and available files stay in this browser.'
                                  : 'Import a Tinfoil export, backup, or recovery ZIP with its available files into your encrypted account.'}
                              </div>
                              <input
                                ref={tinfoilFileInputRef}
                                type="file"
                                accept=".json,.zip"
                                onChange={(event) =>
                                  void handleImportTinfoil(event)
                                }
                                className="hidden"
                                disabled={isImporting}
                              />
                              {renderImportStatus('tinfoil') ?? (
                                <button
                                  onClick={() =>
                                    tinfoilFileInputRef.current?.click()
                                  }
                                  disabled={isImporting}
                                  className={cn(
                                    'flex w-full items-center justify-center gap-2 rounded-lg border border-border-subtle px-4 py-2.5 text-sm font-medium transition-colors',
                                    isImporting
                                      ? 'cursor-not-allowed opacity-50'
                                      : 'hover:bg-surface-chat',
                                    isDarkMode
                                      ? 'bg-surface-chat text-content-primary'
                                      : 'bg-surface-sidebar text-content-primary',
                                  )}
                                >
                                  <ArrowUpTrayIcon
                                    className="h-4 w-4"
                                    aria-hidden="true"
                                  />
                                  Select Tinfoil Export
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>

                  {/* Export */}
                  <div className="space-y-3">
                    <h3 className="font-aeonik text-sm font-medium text-content-secondary">
                      Export
                    </h3>
                    <NativeBackupExport
                      available={Boolean(
                        isSignedIn &&
                        canTransferProjectData(Boolean(isPremium)) &&
                        encryptionKey,
                      )}
                    />
                    <div
                      className={cn(
                        'space-y-3 rounded-lg border border-border-subtle p-4',
                        isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                      )}
                    >
                      <div className="font-aeonik-fono text-xs text-content-muted">
                        {isSignedIn
                          ? 'Export your conversations and available attachments as a re-importable ZIP. Anyone with the ZIP can read the chats and original uploads.'
                          : 'Export the guest chats in this browser as a ZIP archive. This format can be re-imported into Tinfoil Chat.'}
                      </div>
                      <button
                        onClick={handleExportAllChats}
                        disabled={chatExport?.status === 'running'}
                        className={cn(
                          'flex w-full items-center justify-center gap-2 rounded-lg border border-border-subtle px-4 py-2.5 text-sm font-medium transition-colors',
                          chatExport?.status === 'running'
                            ? 'cursor-not-allowed opacity-50'
                            : 'hover:bg-surface-chat',
                          isDarkMode
                            ? 'bg-surface-chat text-content-primary'
                            : 'bg-surface-sidebar text-content-primary',
                        )}
                      >
                        {chatExport?.status === 'running' ? (
                          <PiSpinner
                            className="h-4 w-4 animate-spin"
                            aria-hidden="true"
                          />
                        ) : (
                          <TfDownload className="h-4 w-4" aria-hidden="true" />
                        )}
                        {chatExport?.status === 'running'
                          ? 'Exporting...'
                          : 'Export Chats'}
                      </button>
                      {chatExport && (
                        <ChatExportStatus
                          state={chatExport}
                          onCancel={() =>
                            chatExportAbortControllerRef.current?.abort()
                          }
                          onRetry={() => void handleExportAllChats()}
                        />
                      )}
                    </div>
                  </div>

                  {/* Export Projects (premium only) */}
                  {isSignedIn && isPremium && (
                    <div className="space-y-3">
                      <h3 className="font-aeonik text-sm font-medium text-content-secondary">
                        Export Projects for Claude
                      </h3>
                      <div
                        className={cn(
                          'space-y-3 rounded-lg border border-border-subtle p-4',
                          isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                        )}
                      >
                        <div className="font-aeonik-fono text-xs text-content-muted">
                          Creates a lossy, Claude-compatible projects.json with
                          project names, descriptions, instructions, and
                          extracted document text and metadata. Memory, colors,
                          chats, images, and original document bytes are not
                          included.
                        </div>
                        <button
                          onClick={downloadProjectsForClaude}
                          disabled={isExporting}
                          className={cn(
                            'flex w-full items-center justify-center gap-2 rounded-lg border border-border-subtle px-4 py-2.5 text-sm font-medium transition-colors',
                            isExporting
                              ? 'cursor-not-allowed opacity-50'
                              : 'hover:bg-surface-chat',
                            isDarkMode
                              ? 'bg-surface-chat text-content-primary'
                              : 'bg-surface-sidebar text-content-primary',
                          )}
                        >
                          {isExporting ? (
                            <PiSpinner
                              className="h-4 w-4 animate-spin"
                              aria-hidden="true"
                            />
                          ) : (
                            <TfDownload
                              className="h-4 w-4"
                              aria-hidden="true"
                            />
                          )}
                          {isExporting
                            ? 'Exporting...'
                            : 'Export Projects for Claude'}
                        </button>
                        {projectExportResult && (
                          <div
                            className="space-y-1 font-aeonik-fono text-xs text-content-muted"
                            role="status"
                          >
                            <div>{projectExportResult.message}</div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Delete */}
                  <div className="space-y-3">
                    <h3 className="font-aeonik text-sm font-medium text-content-secondary">
                      Delete
                    </h3>
                    <>
                      {/* Delete all saved chats */}
                      <div
                        className={cn(
                          'rounded-lg border border-border-subtle p-4',
                          isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                        )}
                      >
                        <div className="space-y-3">
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                            <div>
                              <div className="font-aeonik text-sm font-medium text-content-primary">
                                Delete all saved chats
                              </div>
                              <div className="font-aeonik-fono text-xs text-content-muted">
                                {deleteAllChatsDescription}
                              </div>
                            </div>
                            <ConfirmedDeleteButton
                              label="Delete all saved chats"
                              pendingLabel="Deleting…"
                              title="Delete all saved chats?"
                              message={deleteAllChatsDescription}
                              isPending={isDeletingAllChats}
                              isDarkMode={isDarkMode}
                              onConfirm={() => void handleDeleteAllChats()}
                            />
                          </div>
                          {canKeepFavorites && (
                            <label className="flex w-fit cursor-pointer items-center gap-2">
                              <span className="relative flex items-center">
                                <input
                                  type="checkbox"
                                  checked={keepFavoritesOnDelete}
                                  disabled={isDeletingAllChats}
                                  onChange={(e) =>
                                    setKeepFavoritesOnDelete(e.target.checked)
                                  }
                                  className="peer h-4 w-4 cursor-pointer appearance-none rounded border border-border-subtle bg-surface-chat transition-all checked:border-primary checked:bg-primary disabled:cursor-not-allowed disabled:opacity-60"
                                />
                                <TfBoxCheckmark
                                  className="pointer-events-none absolute left-1/2 top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 text-primary-foreground opacity-0 peer-checked:opacity-100"
                                  aria-hidden="true"
                                />
                              </span>
                              <span className="font-aeonik-fono text-xs text-content-secondary">
                                Keep favorites
                              </span>
                            </label>
                          )}
                        </div>
                      </div>

                      {/* Delete all projects remains available for account data control. */}
                      {canDeleteAllProjects(Boolean(isSignedIn)) && (
                        <div
                          className={cn(
                            'rounded-lg border border-border-subtle p-4',
                            isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                          )}
                        >
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                            <div>
                              <div className="font-aeonik text-sm font-medium text-content-primary">
                                Delete all projects
                              </div>
                              <div className="font-aeonik-fono text-xs text-content-muted">
                                {DELETE_ALL_PROJECTS_DESCRIPTION}
                              </div>
                            </div>
                            <ConfirmedDeleteButton
                              label="Delete all projects"
                              pendingLabel="Deleting…"
                              title="Delete all projects?"
                              message={DELETE_ALL_PROJECTS_DESCRIPTION}
                              isPending={isDeletingAllProjects}
                              isDarkMode={isDarkMode}
                              onConfirm={() => void handleDeleteAllProjects()}
                            />
                          </div>
                        </div>
                      )}
                    </>
                  </div>
                </>
              )}

              {activeTab === PLUGINS_TAB && isSignedIn && connectorsOffered && (
                <ConnectorsSettings isDarkMode={isDarkMode} />
              )}

              {activeTab === 'safeguards' && isSignedIn && (
                <SafeguardsSettings
                  isDarkMode={isDarkMode}
                  onNavigateToChat={() => setIsOpen(false)}
                  chats={chats}
                />
              )}

              {/* Account Tab */}
              {activeTab === 'account' && (
                <>
                  {isSignedIn ? (
                    <>
                      {/* User Info */}
                      <div
                        className={cn(
                          'rounded-lg border border-border-subtle p-4',
                          isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                        )}
                      >
                        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between md:gap-4">
                          <div className="flex items-center gap-4">
                            <UserAvatar size={48} />
                            <div>
                              <div className="font-aeonik text-base font-medium text-content-primary">
                                {user?.firstName
                                  ? `${user.firstName}${user.lastName ? ` ${user.lastName}` : ''}`
                                  : user?.emailAddresses?.[0]?.emailAddress ||
                                    'User'}
                              </div>
                              <div className="text-sm text-content-muted">
                                {user?.emailAddresses?.[0]?.emailAddress}
                              </div>
                            </div>
                          </div>
                          <button
                            onClick={() => {
                              if (
                                !cloudSyncEnabled ||
                                localChatsEnabled ||
                                chats?.some((chat) => chat.isLocalOnly)
                              )
                                setShowSignOutConfirm(true)
                              else void handleSignOut()
                            }}
                            disabled={isSigningOut}
                            className={cn(
                              'flex items-center justify-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors',
                              'w-full border md:w-auto md:border-0',
                              'disabled:cursor-not-allowed disabled:opacity-70',
                              isDarkMode
                                ? 'border-red-500/30 bg-red-950/20 text-red-400 hover:bg-red-950/40 md:bg-transparent md:hover:bg-red-500/10'
                                : 'border-red-300 bg-red-50 text-red-600 hover:bg-red-100 md:bg-transparent md:text-red-500 md:hover:bg-red-500/10',
                            )}
                          >
                            {isSigningOut && (
                              <PiSpinner
                                className="h-4 w-4 animate-spin"
                                aria-hidden="true"
                              />
                            )}
                            {isSigningOut ? 'Signing out...' : 'Sign out'}
                          </button>
                        </div>
                      </div>

                      {/* Subscription Status */}
                      <div className="space-y-3">
                        <h3 className="font-aeonik text-sm font-medium text-content-secondary">
                          Subscription
                        </h3>
                        <div
                          className={cn(
                            'rounded-lg border border-border-subtle p-4',
                            isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                          )}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <div className="font-aeonik text-sm font-medium text-content-primary">
                                {agentPlan?.plan_name ??
                                  (isPremium ? 'Premium' : 'Free Tier')}
                              </div>
                              <div className="mt-1 font-aeonik-fono text-xs text-content-muted">
                                {workspace
                                  ? `Plan provided by ${workspace.name}. Seats are managed by its admins.`
                                  : agentPlan
                                    ? 'Usage is shared with connected apps, including OpenCode, Pi, Kilo Code, omp, and Hermes Agent.'
                                    : isPremium
                                      ? 'You have access to all premium features'
                                      : 'Upgrade to unlock premium features'}
                              </div>
                            </div>
                            <div
                              className={cn(
                                'shrink-0 rounded-full px-3 py-1 text-xs font-medium',
                                isPremium
                                  ? 'bg-brand-accent-dark/20 text-brand-accent-dark dark:bg-brand-accent-light/20 dark:text-brand-accent-light'
                                  : 'bg-content-muted/20 text-content-muted',
                              )}
                            >
                              {isPremium
                                ? ownPlanEndDate
                                  ? `Ends ${ownPlanEndDate}`
                                  : 'Active'
                                : 'Free'}
                            </div>
                          </div>
                          {hasUsageWindows && (
                            <RateLimitUsage isPremium={isPremium} />
                          )}
                          {isOpen && user && canComparePlans && (
                            <PlanUpgradeLink
                              key={user.id}
                              isPremium={!!isPremium}
                            />
                          )}
                          {!isPremium && (
                            <button
                              type="button"
                              onClick={() => {
                                void handleUpgradeToPro()
                              }}
                              disabled={upgradeLoading}
                              className={cn(
                                'mt-4 w-full rounded-md bg-primary px-4 py-3 text-sm font-medium text-primary-foreground transition-all hover:bg-primary-hover',
                                upgradeLoading &&
                                  'cursor-not-allowed opacity-70',
                              )}
                            >
                              {upgradeLoading
                                ? 'Redirecting…'
                                : 'Subscribe to Premium'}
                            </button>
                          )}
                        </div>

                        {ownPlanStore && (
                          <a
                            href={ownPlanStore.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={cn(
                              'flex w-full items-start justify-between rounded-lg border border-border-subtle p-4 transition-colors hover:bg-surface-chat',
                              isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                            )}
                          >
                            <div className="text-left">
                              <div className="flex items-center gap-3">
                                <TfCard
                                  className="h-5 w-5 text-content-muted"
                                  aria-hidden="true"
                                />
                                <div className="font-aeonik text-sm font-medium text-content-primary">
                                  {ownPlanStore.heading}
                                </div>
                              </div>
                              <div className="mt-1 font-aeonik-fono text-xs text-content-muted">
                                {ownPlanStore.description}
                              </div>
                            </div>
                            <TfExternalLinkAnimated
                              className="h-4 w-4 text-content-muted"
                              aria-hidden="true"
                            />
                          </a>
                        )}

                        {offersWebSubscription && ownPlanStore && (
                          <button
                            type="button"
                            onClick={() => {
                              void handleUpgradeToPro()
                            }}
                            disabled={upgradeLoading}
                            className={cn(
                              'flex w-full items-start justify-between rounded-lg border border-border-subtle p-4 transition-colors hover:bg-surface-chat',
                              isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                              upgradeLoading && 'cursor-not-allowed opacity-70',
                            )}
                          >
                            <div className="text-left">
                              <div className="flex items-center gap-3">
                                <TfGlobe
                                  className="h-5 w-5 text-content-muted"
                                  aria-hidden="true"
                                />
                                <div className="font-aeonik text-sm font-medium text-content-primary">
                                  {upgradeLoading
                                    ? 'Redirecting…'
                                    : 'Subscribe on the web'}
                                </div>
                              </div>
                              <div className="mt-1 font-aeonik-fono text-xs text-content-muted">
                                Your {ownPlanStore.storeName} subscription ends
                                on {ownPlanEndDate}. Subscribing here starts web
                                billing now.
                              </div>
                            </div>
                          </button>
                        )}

                        {ownPlanSource === 'stripe' && (
                          <button
                            onClick={() => {
                              void handleManageBilling()
                            }}
                            disabled={billingLoading}
                            className={cn(
                              'flex w-full items-start justify-between rounded-lg border border-border-subtle p-4 transition-colors hover:bg-surface-chat',
                              isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                              billingLoading && 'cursor-not-allowed opacity-70',
                            )}
                          >
                            <div className="text-left">
                              <div className="flex items-center gap-3">
                                <TfCard
                                  className="h-5 w-5 text-content-muted"
                                  aria-hidden="true"
                                />
                                <div className="font-aeonik text-sm font-medium text-content-primary">
                                  Manage Billing
                                </div>
                              </div>
                              <div className="mt-1 font-aeonik-fono text-xs text-content-muted">
                                Update payment method, view invoices
                              </div>
                            </div>
                            <div className="text-sm text-content-muted">
                              {billingLoading ? (
                                '...'
                              ) : (
                                <TfExternalLinkAnimated
                                  className="h-4 w-4"
                                  aria-hidden="true"
                                />
                              )}
                            </div>
                          </button>
                        )}

                        {upgradeError && (
                          <p className="text-xs text-destructive">
                            {upgradeError}
                          </p>
                        )}
                      </div>

                      {/* Kept within reach of an account that allowed API
                          credits, so it can always turn them off. */}
                      {(isPremium || savedCreditsChoice) && (
                        <div
                          className={cn(
                            'rounded-lg border border-border-subtle p-4',
                            isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                          )}
                        >
                          <div className="flex items-start justify-between">
                            <div className="mr-3 flex-1">
                              <div className="font-aeonik text-sm font-medium text-content-primary">
                                {API_CREDITS_SETTING_LABEL}
                              </div>
                              <div className="font-aeonik-fono text-xs text-content-muted">
                                {apiCreditsSettingDetail(workspace)}
                              </div>
                            </div>
                            <ToggleSwitch
                              aria-label={API_CREDITS_SETTING_LABEL}
                              checked={
                                savedCreditsChoice ??
                                DEFAULT_API_CREDITS_ENABLED
                              }
                              disabled={savingCreditsChoice}
                              onChange={(allowed) =>
                                void handleCreditsToggle(allowed)
                              }
                            />
                          </div>
                        </div>
                      )}

                      <MfaSettingsCard isDarkMode={isDarkMode} />

                      {/* Account Management */}
                      <div className="space-y-3">
                        <h3 className="font-aeonik text-sm font-medium text-content-secondary">
                          Account Management
                        </h3>
                        <a
                          href={DASHBOARD_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={cn(
                            'flex w-full items-start justify-between rounded-lg border border-border-subtle p-4 transition-colors hover:bg-surface-chat',
                            isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                          )}
                        >
                          <div className="text-left">
                            <div className="flex items-center gap-3">
                              <TfPersonAnimated
                                className="h-5 w-5 text-content-muted"
                                aria-hidden="true"
                              />
                              <div className="font-aeonik text-sm font-medium text-content-primary">
                                Dashboard
                              </div>
                            </div>
                            <div className="mt-1 font-aeonik-fono text-xs text-content-muted">
                              Manage your account at dash.tinfoil.sh
                            </div>
                          </div>
                          <TfExternalLinkAnimated
                            className="h-4 w-4 text-content-muted"
                            aria-hidden="true"
                          />
                        </a>
                      </div>
                    </>
                  ) : (
                    <div className="space-y-4">
                      <div
                        className={cn(
                          'rounded-lg border border-border-subtle p-6 text-center',
                          isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                        )}
                      >
                        <TfPersonAnimated
                          className="mx-auto h-12 w-12 text-content-muted"
                          aria-hidden="true"
                        />
                        <h3 className="mt-3 font-aeonik text-base font-medium text-content-primary">
                          Sign in to your account
                        </h3>
                        <p className="mt-1 text-sm text-content-muted">
                          Sign in to sync your settings and access premium
                          features
                        </p>
                        <Link
                          href="/signin"
                          className="mt-4 flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-all hover:bg-primary-hover"
                        >
                          <TfSignIn className="h-4 w-4" aria-hidden="true" />
                          Sign in or sign up
                        </Link>
                      </div>
                    </div>
                  )}

                  {/* Legal */}
                  <div className="space-y-3">
                    <h3 className="font-aeonik text-sm font-medium text-content-secondary">
                      Legal
                    </h3>
                    <div
                      className={cn(
                        'rounded-lg border border-border-subtle p-4',
                        isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
                      )}
                    >
                      <p className="text-sm leading-relaxed text-content-secondary">
                        By using this service, you agree to Tinfoil&apos;s{' '}
                        <a
                          href={TERMS_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-content-primary underline underline-offset-2 transition-colors hover:text-content-secondary"
                        >
                          Terms of Service
                        </a>{' '}
                        and{' '}
                        <a
                          href={PRIVACY_POLICY_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-content-primary underline underline-offset-2 transition-colors hover:text-content-secondary"
                        >
                          Privacy Policy
                        </a>
                        .
                      </p>
                    </div>
                  </div>
                </>
              )}
            </fieldset>
          </div>
        </div>
      </Dialog.Panel>
      {showSignOutConfirm && (
        <Dialog
          open={showSignOutConfirm}
          onClose={() => setShowSignOutConfirm(false)}
          autoFocus
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50"
        >
          <Dialog.Panel className="mx-4 w-full max-w-sm rounded-site-lg border border-border-subtle bg-surface-card p-6 shadow-xl">
            <Dialog.Title
              as="h3"
              className="font-aeonik text-lg font-medium text-content-primary"
            >
              Sign Out
            </Dialog.Title>
            <div className="mt-3 space-y-2 text-sm text-content-secondary">
              <p>
                {!cloudSyncEnabled
                  ? 'All local data will be cleared.'
                  : passkeyActive
                    ? 'All local data will be cleared. You can recover your cloud chats by signing back in.'
                    : 'All local data will be cleared. You will need your encryption key to recover your cloud chats.'}
              </p>
              <p className="font-medium text-highlight">
                Your local chats will be deleted forever.
              </p>
            </div>
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={() => setShowSignOutConfirm(false)}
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
                  setShowSignOutConfirm(false)
                  void handleSignOut()
                }}
                disabled={isSigningOut}
                className={cn(
                  'flex flex-1 items-center justify-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors',
                  'disabled:cursor-not-allowed disabled:opacity-70',
                  isDarkMode
                    ? 'border-red-500/30 bg-red-950/30 text-red-400 hover:bg-red-950/50'
                    : 'border-red-300 bg-red-50 text-red-600 hover:bg-red-100',
                )}
              >
                {isSigningOut && (
                  <PiSpinner
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                )}
                {isSigningOut ? 'Signing out...' : 'Sign Out'}
              </button>
            </div>
          </Dialog.Panel>
        </Dialog>
      )}
    </Dialog>
  )
}
