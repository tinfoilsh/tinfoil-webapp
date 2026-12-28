import {
  describeCloudKeySetupFailure,
  determineGeneratedKeySetupMode,
  type CloudKeySetupMode,
  type CloudKeySetupResult,
} from '@/components/modals/cloud-sync-setup-mode'
import { KeyQrScanner } from '@/components/modals/key-qr-scanner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Modal, ModalTitle } from '@/components/ui/modal'
import { PaperGrainTexture } from '@/components/ui/paper-grain-texture'
import { cn } from '@/components/ui/utils'
import { SETTINGS_HAS_SEEN_CLOUD_SYNC_MODAL } from '@/constants/storage-keys'
import { useHasCamera } from '@/hooks/use-has-camera'
import { useToast } from '@/hooks/use-toast'
import { encryptionService } from '@/services/encryption/encryption-service'
import {
  KeyChangedElsewhereError,
  type StartFreshConfirmation,
} from '@/services/keys/start-fresh'
import { describePasskeySetupFailure } from '@/services/passkey'
import { setCloudSyncEnabled as persistCloudSyncEnabled } from '@/utils/cloud-sync-settings'
import { logError, logInfo } from '@/utils/error-handling'
import { ArrowUpTrayIcon } from '@heroicons/react/24/outline'
import {
  TfBoxCheckmark,
  TfDownload,
  TfFingerprint,
  TfKey,
  TfQrCodeScan,
  TfRefresh,
  TfTinSad,
} from '@tinfoilsh/tinfoil-icons'
import {
  TfCopyAnimated,
  TfLockLockedAnimated,
  TfRefreshTwoArrowsAnimated,
  TfShieldCheckAnimated,
} from '@tinfoilsh/tinfoil-icons/animated'
import { AnimatePresence, motion } from 'framer-motion'
import { useCallback, useEffect, useRef, useState } from 'react'

import { PiSpinner } from 'react-icons/pi'

const STEP_TRANSITION_DURATION_S = 0.2
const STEP_TRANSITION_OFFSET_PX = 16
const BUTTON_COLUMN_CLASS_NAME =
  'mx-auto grid w-full max-w-full grid-cols-1 gap-6 sm:grid-cols-2'

const ILLUSTRATION_ICON_CLASS_NAME =
  'mx-auto h-20 w-20 text-content-secondary opacity-70'

const PASSKEY_SETUP_FAILED_DESCRIPTION =
  'Could not create passkey backup. You can try again later.'

const RESET_ELSEWHERE_DESCRIPTION =
  'Cloud Sync was started fresh on another device, which deleted the chats stored in the cloud and made a new key. Unlock with the new key to keep syncing. Your old key is saved in Settings under Cloud Sync.'

interface CloudSyncSetupModalBaseProps {
  isOpen: boolean
  onClose: () => void
  onSetupComplete: (
    encryptionKey: string,
    mode: CloudKeySetupMode,
    // The registry the user confirmed starting fresh over, for a start fresh.
    startFresh?: StartFreshConfirmation,
  ) => Promise<CloudKeySetupResult>
  // Reads the key registry for the user to confirm starting fresh over.
  readStartFreshConfirmation: () => Promise<StartFreshConfirmation>
  // A start fresh on another device replaced the key this one held. Starting
  // fresh again would reset that device in turn, so it is only a secondary
  // choice, for a user without the new key.
  resetElsewhere?: boolean
  isDarkMode: boolean
  manualRecoveryNeeded?: boolean
  passkeyRecoveryFailure?: 'auth_failed' | 'stale_backup' | null
  /**
   * Called when the user clicks "Skip for Now" on the passkey-recovery step.
   * Lets the caller persist a "don't auto-reopen" flag. When omitted, the
   * button falls back to plain {@link onClose}.
   */
  onSkipRecovery?: () => void
  onSetupWithPasskey?: () => Promise<boolean>
  isContinuePending?: boolean
  onRetryCheck?: () => void
  isPasskeySetupBusy?: boolean
}
type CloudSyncSetupModalProps = CloudSyncSetupModalBaseProps &
  (
    | {
        passkeyRecoveryNeeded: true
        onRecoverWithPasskey: () => Promise<boolean>
        onSetupNewKey?: (
          startFresh: StartFreshConfirmation,
        ) => Promise<string | null>
      }
    | {
        passkeyRecoveryNeeded?: false
        onRecoverWithPasskey?: () => Promise<boolean>
        onSetupNewKey?: (
          startFresh: StartFreshConfirmation,
        ) => Promise<string | null>
      }
  )

type SetupStep =
  | 'intro'
  | 'generate-or-restore'
  | 'key-display'
  | 'restore-key'
  | 'restore-success'
  | 'passkey-recovery'
  | 'confirm-start-fresh'
  | 'confirm-start-fresh-again'
  | 'setup-failed'

export function CloudSyncSetupModal({
  isOpen,
  onClose,
  onSetupComplete,
  readStartFreshConfirmation,
  resetElsewhere = false,
  isDarkMode,
  passkeyRecoveryNeeded = false,
  manualRecoveryNeeded = false,
  passkeyRecoveryFailure = null,
  onSkipRecovery,
  onSetupWithPasskey,
  isContinuePending = false,
  onRetryCheck,
  isPasskeySetupBusy = false,
  onRecoverWithPasskey,
  onSetupNewKey,
}: CloudSyncSetupModalProps) {
  const initialStep: SetupStep = passkeyRecoveryNeeded
    ? 'passkey-recovery'
    : manualRecoveryNeeded || resetElsewhere
      ? 'generate-or-restore'
      : 'intro'
  const [currentStep, setCurrentStep] = useState<SetupStep>(initialStep)
  const [generatedKey, setGeneratedKey] = useState<string | null>(null)
  const [generatedKeyMode, setGeneratedKeyMode] =
    useState<CloudKeySetupMode>('recoverExisting')
  const [inputKey, setInputKey] = useState('')
  const [isProcessing, setIsProcessing] = useState(false)
  const [isRecovering, setIsRecovering] = useState(false)
  const [recoveryFailed, setRecoveryFailed] = useState(false)
  const [isCopied, setIsCopied] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [isScanningKey, setIsScanningKey] = useState(false)
  const hasCamera = useHasCamera()
  const [isStartingFresh, setIsStartingFresh] = useState(false)
  const [setupErrorTitle, setSetupErrorTitle] = useState('Setup Failed')
  const [setupError, setSetupError] = useState('')
  const [setupFailedOrigin, setSetupFailedOrigin] = useState<
    'passkey' | 'manual'
  >('manual')
  const [startFreshOrigin, setStartFreshOrigin] = useState<
    'passkey-recovery' | 'generate-or-restore'
  >('passkey-recovery')
  const [startFresh, setStartFresh] = useState<StartFreshConfirmation | null>(
    null,
  )
  const [startFreshKeyChanged, setStartFreshKeyChanged] = useState(false)
  const startFreshReadRef = useRef(0)
  const { toast } = useToast()
  const copyTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current) {
        clearTimeout(copyTimeoutRef.current)
      }
    }
  }, [])

  // The background probe can discover a remote passkey after the modal
  // mounts; advance neutral entry steps to recovery without overriding
  // deliberate navigation into other steps.
  useEffect(() => {
    if (!passkeyRecoveryNeeded) return
    setCurrentStep((step) =>
      step === 'intro' || step === 'generate-or-restore'
        ? 'passkey-recovery'
        : step,
    )
  }, [passkeyRecoveryNeeded])

  const enterSetupFailed = (
    origin: 'passkey' | 'manual' = 'manual',
    title = 'Setup Failed',
  ) => {
    setSetupErrorTitle(title)
    setSetupFailedOrigin(origin)
    setCurrentStep('setup-failed')
  }

  // The registry is read as the confirmation shows, so that starting fresh
  // replaces the key the user confirmed it over, and refuses one another
  // device registered meanwhile. Only the latest read, while the
  // confirmation still shows, counts.
  const confirmStartFresh = async (
    origin: 'passkey-recovery' | 'generate-or-restore',
    { keyChanged = false } = {},
  ) => {
    const read = ++startFreshReadRef.current
    setStartFreshOrigin(origin)
    setStartFresh(null)
    setStartFreshKeyChanged(keyChanged)
    setCurrentStep('confirm-start-fresh')
    try {
      const confirmation = await readStartFreshConfirmation()
      if (read === startFreshReadRef.current) setStartFresh(confirmation)
    } catch (error) {
      if (read !== startFreshReadRef.current) return
      logError('Failed to read the key registry before starting fresh', error, {
        component: 'CloudSyncSetupModal',
        action: 'confirmStartFresh',
      })
      setSetupError(
        "We couldn't check your cloud data. Check your connection and try again.",
      )
      enterSetupFailed()
    }
  }

  const handleMaybeLater = () => {
    localStorage.setItem(SETTINGS_HAS_SEEN_CLOUD_SYNC_MODAL, 'true')
    onClose()
  }

  const handleContinue = async () => {
    if (onSetupWithPasskey) {
      try {
        const success = await onSetupWithPasskey()
        if (success) {
          setCurrentStep('restore-success')
        } else {
          setSetupError(PASSKEY_SETUP_FAILED_DESCRIPTION)
          enterSetupFailed('passkey')
        }
      } catch (error) {
        const failure = describePasskeySetupFailure(error)
        if (failure) {
          setSetupError(failure.description)
          enterSetupFailed('passkey', failure.title)
        } else {
          logError('Could not start passkey setup', error, {
            component: 'CloudSyncSetupModal',
            action: 'handleContinue',
          })
          setSetupError(PASSKEY_SETUP_FAILED_DESCRIPTION)
          enterSetupFailed('passkey')
        }
      }
      return
    }
    setCurrentStep(
      passkeyRecoveryNeeded ? 'passkey-recovery' : 'generate-or-restore',
    )
  }

  const handleGenerateKey = async () => {
    setIsProcessing(true)
    try {
      // A key whose setup failed may still have been registered, so another
      // try keeps it rather than generating one the account then refuses.
      const newKey = generatedKey ?? (await encryptionService.generateKey())
      const keySetupMode = await determineGeneratedKeySetupMode({
        manualRecoveryNeeded: manualRecoveryNeeded || resetElsewhere,
      })
      setGeneratedKey(newKey)
      setGeneratedKeyMode(keySetupMode)

      logInfo('Generated new encryption key for cloud sync', {
        component: 'CloudSyncSetupModal',
        action: 'handleGenerateKey',
      })

      // Activating a generated key over existing cloud data wipes that
      // data (start_fresh), so it must never happen on a single click —
      // route through the explicit confirmation step first.
      if (keySetupMode === 'explicitStartFresh') {
        await confirmStartFresh('generate-or-restore')
        return
      }

      await proceedWithGeneratedKey(newKey, keySetupMode)
    } catch (error) {
      logError('Failed to generate encryption key', error, {
        component: 'CloudSyncSetupModal',
        action: 'handleGenerateKey',
      })
      setSetupError('Failed to generate encryption key')
      enterSetupFailed()
    } finally {
      setIsProcessing(false)
    }
  }

  // A key is shown as the one to save only once the account holds it, so a
  // key whose registration failed is never kept as a backup.
  const proceedWithGeneratedKey = async (
    newKey: string,
    keySetupMode: CloudKeySetupMode,
  ) => {
    const result = await onSetupComplete(
      newKey,
      keySetupMode,
      startFresh ?? undefined,
    )
    if (!result.ok) {
      if (result.reason === 'key_changed') {
        await confirmStartFresh('generate-or-restore', { keyChanged: true })
        return
      }
      const { description } = describeCloudKeySetupFailure(result.reason)
      setSetupError(description)
      enterSetupFailed()
      return
    }
    persistCloudSyncEnabled(true)
    setCurrentStep('key-display')
  }

  const handleRestoreKey = async () => {
    if (!inputKey.trim()) return

    setIsScanningKey(false)
    setIsProcessing(true)
    try {
      const result = await onSetupComplete(inputKey, 'recoverExisting')

      if (!result.ok) {
        const { description } = describeCloudKeySetupFailure(result.reason)
        setSetupError(description)
        enterSetupFailed()
        return
      }

      persistCloudSyncEnabled(true)
      localStorage.setItem(SETTINGS_HAS_SEEN_CLOUD_SYNC_MODAL, 'true')

      logInfo('Restored encryption key for cloud sync', {
        component: 'CloudSyncSetupModal',
        action: 'handleRestoreKey',
      })

      setCurrentStep('restore-success')
    } catch (error) {
      logError('Failed to restore encryption key', error, {
        component: 'CloudSyncSetupModal',
        action: 'handleRestoreKey',
      })
      setSetupError(describeCloudKeySetupFailure('setup_failed').description)
      enterSetupFailed()
    } finally {
      setIsProcessing(false)
    }
  }

  const handleCopyKey = async () => {
    if (!generatedKey) return

    try {
      await navigator.clipboard.writeText(generatedKey)
      setIsCopied(true)

      if (copyTimeoutRef.current) {
        clearTimeout(copyTimeoutRef.current)
      }

      copyTimeoutRef.current = setTimeout(() => {
        setIsCopied(false)
        copyTimeoutRef.current = null
      }, 2000)
    } catch (error) {
      toast({
        title: 'Failed to copy',
        description: 'Could not copy encryption key to clipboard',
        variant: 'destructive',
      })
    }
  }

  const downloadKeyAsPEM = () => {
    if (!generatedKey) return

    const pemContent = `-----BEGIN TINFOIL CHAT ENCRYPTION KEY-----
${generatedKey.replace('key_', '')}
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

  const extractKeyFromPEM = (pemContent: string): string | null => {
    const lines = pemContent.split('\n')
    const startIndex = lines.findIndex((line) =>
      line.includes('BEGIN TINFOIL CHAT ENCRYPTION KEY'),
    )
    const endIndex = lines.findIndex((line) =>
      line.includes('END TINFOIL CHAT ENCRYPTION KEY'),
    )

    if (startIndex !== -1 && endIndex !== -1 && startIndex < endIndex) {
      const keyLines = lines.slice(startIndex + 1, endIndex)
      const keyContent = keyLines.join('').trim()
      return keyContent ? `key_${keyContent}` : null
    }

    return null
  }

  const handleFileImport = useCallback(
    async (file: File) => {
      try {
        const content = await file.text()
        const extractedKey = extractKeyFromPEM(content)

        if (extractedKey) {
          setInputKey(extractedKey)
        } else {
          toast({
            title: 'Invalid file',
            description: 'Could not extract encryption key from the PEM file',
            variant: 'destructive',
          })
        }
      } catch (error) {
        toast({
          title: 'Import failed',
          description: 'Failed to read the PEM file',
          variant: 'destructive',
        })
      }
    },
    [toast],
  )

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(true)
  }, [])

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
  }, [])

  const handleDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault()
      setIsDragging(false)

      const files = Array.from(e.dataTransfer.files)
      const pemFile = files.find((file) => file.name.endsWith('.pem'))

      if (pemFile) {
        await handleFileImport(pemFile)
      } else {
        toast({
          title: 'Invalid file',
          description: 'Please drop a .pem file',
          variant: 'destructive',
        })
      }
    },
    [handleFileImport, toast],
  )

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      await handleFileImport(file)
      e.target.value = ''
    }
  }

  const handleComplete = () => {
    if (!generatedKey) return

    localStorage.setItem(SETTINGS_HAS_SEEN_CLOUD_SYNC_MODAL, 'true')
    persistCloudSyncEnabled(true)
    onClose()
  }

  const renderIntroStep = () => (
    <div className="flex h-full flex-col gap-6">
      <TfRefreshTwoArrowsAnimated
        animation="appear"
        className={ILLUSTRATION_ICON_CLASS_NAME}
        aria-hidden="true"
      />

      <div className="space-y-3">
        <ModalTitle
          as="h2"
          className="text-balance text-center text-xl font-bold leading-7"
        >
          Encrypted Backups &amp; Sync
        </ModalTitle>
        <p className="text-balance text-center text-sm text-content-secondary">
          Tinfoil offers seamless end-to-end encrypted backups and sync across
          devices.
        </p>
      </div>

      <div className="flex flex-1 items-center justify-center">
        <div className="grid w-full max-w-xs grid-cols-1 gap-8">
          <Card dashedLines texture className="relative z-10 space-y-1 p-4">
            <TfLockLockedAnimated
              animation="appear"
              className="mx-auto h-5 w-5 text-content-secondary"
              aria-hidden="true"
            />
            <p className="text-balance text-center text-sm font-medium text-content-primary">
              End-to-End Encrypted
            </p>
            <p className="text-balance text-center text-xs text-content-muted">
              All chats are encrypted with a key that lives on your device.
            </p>
          </Card>

          <Card dashedLines texture className="relative z-10 space-y-1 p-4">
            <TfKey
              className="mx-auto h-5 w-5 text-content-secondary"
              aria-hidden="true"
            />
            <p className="text-balance text-center text-sm font-medium text-content-primary">
              You Control Your Key
            </p>
            <p className="text-balance text-center text-xs text-content-muted">
              Only you have access to your encryption key.
            </p>
          </Card>
        </div>
      </div>

      <div
        className={`mx-auto mt-auto grid w-fit grid-cols-1 gap-2 sm:grid-cols-2`}
      >
        <Button
          variant="landingOutline"
          size="landing"
          chevron
          onClick={handleMaybeLater}
          disabled={isContinuePending || isPasskeySetupBusy}
          className="w-full min-w-[7rem]"
        >
          Maybe later
        </Button>
        <Button
          variant="solid"
          size="landing"
          chevron
          onClick={handleContinue}
          disabled={isContinuePending || isPasskeySetupBusy}
          className="w-full min-w-[7rem]"
        >
          {isPasskeySetupBusy ? 'Setting up...' : 'Continue'}
        </Button>
      </div>
    </div>
  )

  const renderGenerateOrRestoreStep = () => (
    <div className="flex h-full flex-col gap-5">
      <TfKey className={ILLUSTRATION_ICON_CLASS_NAME} aria-hidden="true" />

      <div className="space-y-2">
        <ModalTitle
          as="h2"
          className="text-balance text-center text-xl font-bold leading-7"
        >
          {resetElsewhere ? 'Cloud Sync Was Reset' : 'Encryption Key'}
        </ModalTitle>
        <p className="text-balance text-center text-sm leading-relaxed text-content-secondary">
          {resetElsewhere
            ? RESET_ELSEWHERE_DESCRIPTION
            : manualRecoveryNeeded
              ? 'Use the encryption key saved in your password manager or copy it from Cloud Sync settings on a device where your chats are unlocked. Starting fresh permanently deletes your cloud data.'
              : 'This device does not have a passkey. You can generate a new personal encryption key or restore an existing one from another device. Your chats will be encrypted and synced with this personal key.'}
        </p>
      </div>

      {resetElsewhere ? (
        <div className="mx-auto mt-auto flex flex-col items-center gap-3 pt-4">
          <Button
            variant="solid"
            size="landing"
            chevron
            onClick={() => setCurrentStep('restore-key')}
            disabled={isProcessing || isContinuePending}
          >
            Enter New Key
          </Button>
          <Button
            variant="ghost"
            size="landingSm"
            onClick={handleGenerateKey}
            disabled={isProcessing || isContinuePending}
            className="text-content-muted hover:bg-transparent hover:text-content-secondary"
          >
            I don&apos;t have the new key
          </Button>
        </div>
      ) : (
        <div className={`mt-auto pt-4 ${BUTTON_COLUMN_CLASS_NAME}`}>
          <div className="w-full space-y-3">
            <p className="text-center text-sm font-medium text-content-primary">
              Have an existing key?
            </p>
            <Button
              variant="solid"
              size="landing"
              chevron
              onClick={() => setCurrentStep('restore-key')}
              disabled={isProcessing || isContinuePending}
              className="w-full"
            >
              Restore Encryption Key
            </Button>
          </div>
          <div className="w-full space-y-3">
            <p className="text-center text-sm font-medium text-content-primary">
              {manualRecoveryNeeded ? 'Need a new key?' : 'First time set up?'}
            </p>
            <Button
              variant="landingOutline"
              size="landing"
              chevron
              onClick={handleGenerateKey}
              disabled={isProcessing || isContinuePending}
              className="w-full"
            >
              {isProcessing && (
                <PiSpinner
                  data-testid="generate-key-spinner"
                  aria-hidden
                  className="h-4 w-4 animate-spin"
                />
              )}
              {isProcessing
                ? 'Generating...'
                : manualRecoveryNeeded
                  ? 'Start Fresh'
                  : 'Generate Encryption Key'}
            </Button>
          </div>
        </div>
      )}
      {(manualRecoveryNeeded || resetElsewhere) && (
        <Button
          variant="ghost"
          size="landingSm"
          onClick={onSkipRecovery ?? onClose}
          disabled={isProcessing || isContinuePending}
          className="self-center text-content-muted"
        >
          Skip for Now
        </Button>
      )}
    </div>
  )

  const renderKeyDisplayStep = () => (
    <div className="flex h-full flex-col gap-8">
      <TfShieldCheckAnimated
        animation="appear"
        className={ILLUSTRATION_ICON_CLASS_NAME}
        aria-hidden="true"
      />

      <div className="space-y-3">
        <ModalTitle
          as="h2"
          className="text-balance text-center text-xl font-bold leading-7"
        >
          Success!
        </ModalTitle>

        <p className="text-balance text-center text-sm text-content-secondary">
          {generatedKeyMode === 'explicitStartFresh'
            ? 'Save this key securely. Using it will start a new encrypted cloud history on this device.'
            : "Save this key securely. You'll need it to access your chats and projects on other devices."}
        </p>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center gap-4">
        {generatedKey && (
          <Card dashedLines texture className="w-full max-w-xs p-3">
            <div className="max-h-24 overflow-y-auto">
              <code className="break-all font-mono text-sm text-blue-400 drop-shadow-[0_0_6px_rgba(96,165,250,0.5)]">
                {generatedKey}
              </code>
            </div>
          </Card>
        )}

        {generatedKey && (
          <div className="grid w-fit grid-cols-1 gap-2 sm:grid-cols-2">
            <Button
              variant="landingOutline"
              size="landingSm"
              chevron
              onClick={downloadKeyAsPEM}
              className="w-full min-w-[5rem]"
              title="Download as PEM file"
            >
              <TfDownload className="h-4 w-4" />
              Download
            </Button>
            <Button
              variant="landingOutline"
              size="landingSm"
              chevron
              onClick={handleCopyKey}
              className={`w-full min-w-[5rem] ${
                isCopied
                  ? 'border-primary bg-primary text-primary-foreground hover:border-primary-hover hover:bg-primary-hover'
                  : ''
              }`}
              title="Copy to clipboard"
            >
              {isCopied ? (
                <>
                  <TfBoxCheckmark className="h-4 w-4" aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <TfCopyAnimated className="h-4 w-4" aria-hidden="true" />
                  Copy
                </>
              )}
            </Button>
          </div>
        )}
      </div>

      <Button
        variant="solid"
        size="landing"
        chevron
        onClick={handleComplete}
        className="mx-auto mt-auto"
      >
        {"Let's go!"}
      </Button>
    </div>
  )

  const renderRestoreKeyStep = () => (
    <div className="flex h-full flex-col gap-8">
      <TfRefresh className={ILLUSTRATION_ICON_CLASS_NAME} aria-hidden="true" />

      <div className="space-y-3">
        <ModalTitle
          as="h2"
          className="text-balance text-center text-xl font-bold leading-7"
        >
          Restore Encryption Key
        </ModalTitle>

        <p className="text-balance text-center text-sm text-content-secondary">
          {hasCamera
            ? 'Enter, upload or scan your personal encryption key.'
            : 'Enter or upload your personal encryption key.'}
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!isProcessing && inputKey.trim()) {
            handleRestoreKey()
          }
        }}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className="flex flex-1 flex-col items-center justify-center gap-2"
        id="encryption-key-form"
      >
        {isScanningKey ? (
          <KeyQrScanner
            onScan={(text) => {
              setInputKey(text.trim())
              setIsScanningKey(false)
            }}
            onClose={() => setIsScanningKey(false)}
          />
        ) : (
          <div className="flex w-full max-w-xs gap-2">
            <input
              type="text"
              value={inputKey}
              onChange={(e) => setInputKey(e.target.value)}
              placeholder="Enter encryption key"
              autoComplete="off"
              className="flex-1 rounded-lg border border-blue-500 bg-surface-input px-3 py-2 text-sm text-content-primary placeholder:text-content-muted focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <input
              ref={fileInputRef}
              type="file"
              onChange={handleFileSelect}
              className="hidden"
            />
            <Button
              variant="landingOutline"
              size="icon"
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="shrink-0"
              title="Upload PEM file"
            >
              <ArrowUpTrayIcon className="h-5 w-5" />
            </Button>
            {hasCamera && (
              <Button
                variant="landingOutline"
                size="icon"
                type="button"
                onClick={() => setIsScanningKey(true)}
                className="shrink-0"
                title="Scan QR code"
              >
                <TfQrCodeScan className="h-5 w-5" aria-hidden="true" />
              </Button>
            )}
          </div>
        )}
        {isDragging && (
          <p className="text-center text-sm text-blue-500">
            Drop your PEM file here
          </p>
        )}
      </form>

      <div className="mx-auto mt-auto grid w-fit grid-cols-1 gap-2 pt-4 sm:grid-cols-2">
        <Button
          variant="landingOutline"
          size="landing"
          chevron
          back
          type="button"
          onClick={() => {
            setIsScanningKey(false)
            setCurrentStep(
              passkeyRecoveryNeeded
                ? 'passkey-recovery'
                : 'generate-or-restore',
            )
          }}
          className="w-full min-w-[6rem]"
        >
          Back
        </Button>
        <Button
          variant="solid"
          size="landing"
          chevron
          type="submit"
          disabled={isProcessing || !inputKey.trim()}
          className="w-full min-w-[6rem]"
          form="encryption-key-form"
        >
          {isProcessing ? 'Restoring...' : 'Restore Key'}
        </Button>
      </div>
    </div>
  )

  const renderRestoreSuccessStep = () => (
    <div className="flex h-full flex-col gap-8">
      <TfShieldCheckAnimated
        animation="appear"
        className={ILLUSTRATION_ICON_CLASS_NAME}
        aria-hidden="true"
      />

      <div className="space-y-3">
        <ModalTitle
          as="h2"
          className="text-balance text-center text-xl font-bold leading-7"
        >
          Success!
        </ModalTitle>

        <p className="text-balance text-center text-sm text-content-secondary">
          Your encryption key was restored successfully. Your encrypted chats
          are now synced to this device.
        </p>
      </div>

      <Button
        variant="solid"
        size="landing"
        chevron
        onClick={onClose}
        className="mx-auto mt-auto"
      >
        Let&apos;s go!
      </Button>
    </div>
  )

  const renderSetupFailedStep = () => (
    <div className="flex h-full flex-col gap-8">
      <TfTinSad className={ILLUSTRATION_ICON_CLASS_NAME} aria-hidden="true" />

      <div className="space-y-3">
        <ModalTitle
          as="h2"
          className="text-balance text-center text-xl font-bold leading-7"
        >
          {setupErrorTitle}
        </ModalTitle>

        <p className="text-balance text-center text-sm text-content-secondary">
          {setupError}
        </p>
      </div>

      <div className="mx-auto mt-auto grid w-fit grid-cols-1 gap-2 pt-4 sm:grid-cols-2">
        <Button
          variant="landingOutline"
          size="landing"
          chevron
          back
          onClick={() =>
            // A failed passkey setup on a PRF-capable device must return to
            // the passkey flow, never expose the manual key setup.
            setCurrentStep(
              setupFailedOrigin === 'passkey' ? 'intro' : 'generate-or-restore',
            )
          }
          className="w-full min-w-[6rem]"
        >
          Go Back
        </Button>
        <Button
          variant="solid"
          size="landing"
          chevron
          onClick={onClose}
          className="w-full min-w-[6rem]"
        >
          Close
        </Button>
      </div>
    </div>
  )

  const handlePasskeyRecovery = async () => {
    if (!onRecoverWithPasskey) return
    setIsRecovering(true)
    setRecoveryFailed(false)
    try {
      const success = await onRecoverWithPasskey()
      if (success) {
        setCurrentStep('restore-success')
      } else {
        setRecoveryFailed(true)
      }
    } catch (error) {
      logError('Passkey recovery failed', error, {
        component: 'CloudSyncSetupModal',
        action: 'handlePasskeyRecovery',
      })
      setRecoveryFailed(true)
    } finally {
      setIsRecovering(false)
    }
  }

  const handleStartFresh = async (confirmed: StartFreshConfirmation) => {
    if (!onSetupNewKey) return
    setIsStartingFresh(true)
    try {
      const key = await onSetupNewKey(confirmed)
      if (key) {
        setGeneratedKey(key)
        setGeneratedKeyMode('explicitStartFresh')
        setCurrentStep('key-display')
      } else {
        setSetupError(
          'Could not create a new encryption key. Please try again.',
        )
        enterSetupFailed()
      }
    } catch (error) {
      if (error instanceof KeyChangedElsewhereError) {
        await confirmStartFresh('passkey-recovery', { keyChanged: true })
        return
      }
      const failure = describePasskeySetupFailure(error)
      if (failure) {
        setSetupError(failure.description)
        enterSetupFailed('manual', failure.title)
      } else {
        logError('Start fresh failed', error, {
          component: 'CloudSyncSetupModal',
          action: 'handleStartFresh',
        })
        setSetupError(
          'Could not create a new encryption key. Please try again.',
        )
        enterSetupFailed()
      }
    } finally {
      setIsStartingFresh(false)
    }
  }

  const renderPasskeyRecoveryStep = () => (
    <div className="flex h-full flex-col gap-8">
      <TfLockLockedAnimated
        animation="appear"
        className={ILLUSTRATION_ICON_CLASS_NAME}
        aria-hidden="true"
      />

      <div className="space-y-3">
        <ModalTitle
          as="h2"
          className="text-balance text-center text-xl font-bold leading-7"
        >
          {resetElsewhere ? 'Cloud Sync Was Reset' : 'Unlock Your Chats'}
        </ModalTitle>

        <p className="text-balance text-center text-sm text-content-secondary">
          {resetElsewhere
            ? RESET_ELSEWHERE_DESCRIPTION
            : 'Your encrypted chats are stored in the cloud. Authenticate with your passkey to recover your encryption key on this device.'}
        </p>

        {recoveryFailed && (
          <div className="rounded-lg border border-highlight/30 bg-primary/10 p-3">
            <p className="text-balance text-center text-xs text-highlight">
              {passkeyRecoveryFailure === 'stale_backup'
                ? "This passkey is valid, but its backup key doesn't match your existing cloud data. Enter your backup key manually, or start fresh if you no longer need the old data."
                : 'Passkey authentication failed. You can try again or enter your encryption key manually.'}
            </p>
          </div>
        )}
      </div>

      <div className="flex flex-1 flex-col items-center justify-center gap-4">
        <Button
          variant="solid"
          size="landing"
          chevron
          onClick={handlePasskeyRecovery}
          disabled={isRecovering}
          className="min-w-[11rem] border-brand-accent-dark-darker bg-brand-accent-dark-darker text-white hover:border-brand-accent-dark hover:bg-brand-accent-dark"
        >
          <TfFingerprint className="h-4 w-4" aria-hidden="true" />
          {isRecovering ? 'Authenticating...' : 'Unlock with Passkey'}
        </Button>

        <div className="relative my-2 w-full">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-border-subtle" />
          </div>
          <div className="relative flex justify-center text-xs">
            <span className="bg-surface-card px-2 text-content-muted">or</span>
          </div>
        </div>

        <div
          className={cn(
            'grid w-fit grid-cols-1 gap-2',
            !resetElsewhere && 'sm:grid-cols-2',
          )}
        >
          <Button
            variant="landingOutline"
            size="landing"
            chevron
            onClick={() => setCurrentStep('restore-key')}
            disabled={isRecovering || isStartingFresh}
            className="w-full"
          >
            <TfKey className="h-4 w-4" aria-hidden="true" />
            {resetElsewhere ? 'Enter New Key' : 'Enter Key Manually'}
          </Button>

          {onSetupNewKey &&
            (resetElsewhere ? (
              <Button
                variant="ghost"
                size="landingSm"
                onClick={() => void confirmStartFresh('passkey-recovery')}
                disabled={isRecovering || isStartingFresh}
                className="text-content-muted hover:bg-transparent hover:text-content-secondary"
              >
                I don&apos;t have the new key
              </Button>
            ) : (
              <Button
                variant="landingOutline"
                size="landing"
                chevron
                onClick={() => void confirmStartFresh('passkey-recovery')}
                disabled={isRecovering || isStartingFresh}
                className="w-full"
              >
                <TfRefresh className="h-4 w-4" aria-hidden="true" />
                Start Fresh
              </Button>
            ))}
        </div>
      </div>

      <Button
        variant="ghost"
        size="landingSm"
        onClick={onSkipRecovery ?? onClose}
        disabled={isRecovering || isStartingFresh}
        className="self-center text-content-muted hover:bg-transparent hover:text-content-secondary"
      >
        Skip for Now
      </Button>
    </div>
  )

  const handleConfirmStartFresh = async () => {
    if (!startFresh) return
    if (startFreshOrigin === 'generate-or-restore') {
      if (!generatedKey) return
      setIsStartingFresh(true)
      try {
        await proceedWithGeneratedKey(generatedKey, 'explicitStartFresh')
      } catch (error) {
        logError('Start fresh with generated key failed', error, {
          component: 'CloudSyncSetupModal',
          action: 'handleConfirmStartFresh',
        })
        setSetupError(
          'Could not activate the new encryption key. Please try again.',
        )
        enterSetupFailed()
      } finally {
        setIsStartingFresh(false)
      }
      return
    }
    await handleStartFresh(startFresh)
  }

  const renderConfirmStartFreshStep = () => (
    <div className="flex h-full flex-col gap-8">
      <TfTinSad className={ILLUSTRATION_ICON_CLASS_NAME} aria-hidden="true" />

      <div className="space-y-3">
        <ModalTitle
          as="h2"
          className="text-balance text-center text-xl font-bold leading-7"
        >
          You will lose your conversations
        </ModalTitle>

        <p className="text-balance text-center text-sm text-content-secondary">
          Starting fresh will generate a new encryption key that is not
          compatible with your existing one. Your other devices will need to
          unlock again with it.
        </p>

        {startFreshKeyChanged && (
          <div className="rounded-lg border border-highlight/30 bg-primary/10 p-3">
            <p className="text-balance text-center text-xs text-highlight">
              {describeCloudKeySetupFailure('key_changed').description}
            </p>
          </div>
        )}
      </div>

      <div className="flex flex-1 items-center justify-center">
        <div className="max-w-sm rounded-lg border border-red-500/30 bg-red-500/10 p-4">
          <p className="text-balance text-center text-sm font-semibold text-red-700 dark:text-red-400">
            Everything this account keeps in the cloud will be permanently
            deleted on every device: chats and their files, projects, settings,
            plugins and shared links. Chats kept only on this device stay.
          </p>
        </div>
      </div>

      <div className="mx-auto mt-auto grid w-fit grid-cols-1 gap-2 pt-4 sm:grid-cols-2">
        <Button
          variant="landingOutline"
          size="landing"
          chevron
          back
          onClick={() => {
            startFreshReadRef.current += 1
            setCurrentStep(startFreshOrigin)
          }}
          disabled={isStartingFresh}
          className="w-full min-w-[7rem]"
        >
          Go Back
        </Button>

        <Button
          variant="solid"
          size="landing"
          chevron
          onClick={() => setCurrentStep('confirm-start-fresh-again')}
          disabled={!startFresh}
          className="w-full min-w-[7rem] border-red-600 bg-red-600 hover:border-red-700 hover:bg-red-700"
        >
          Yes, start fresh
        </Button>
      </div>
    </div>
  )

  const renderConfirmStartFreshAgainStep = () => (
    <div className="flex h-full flex-col gap-8">
      <TfTinSad className={ILLUSTRATION_ICON_CLASS_NAME} aria-hidden="true" />

      <div className="space-y-3">
        <ModalTitle
          as="h2"
          className="text-balance text-center text-xl font-bold leading-7"
        >
          Are you absolutely sure?
        </ModalTitle>

        <p className="text-balance text-center text-sm text-content-secondary">
          This cannot be undone. If another device or your password manager has
          your {resetElsewhere ? 'new' : 'current'} key, go back and use it
          instead.
        </p>
      </div>

      <div className="mx-auto mt-auto grid w-fit grid-cols-1 gap-2 pt-4 sm:grid-cols-2">
        {/* Going back takes the place the first confirmation's button had, so
            a double click there never confirms both. */}
        <Button
          variant="solid"
          size="landing"
          chevron
          onClick={handleConfirmStartFresh}
          disabled={isStartingFresh}
          className="w-full min-w-[7rem] border-red-600 bg-red-600 hover:border-red-700 hover:bg-red-700"
        >
          {isStartingFresh ? 'Deleting...' : 'Delete and start fresh'}
        </Button>

        <Button
          variant="landingOutline"
          size="landing"
          chevron
          back
          onClick={() => {
            startFreshReadRef.current += 1
            setCurrentStep(startFreshOrigin)
          }}
          disabled={isStartingFresh}
          className="w-full min-w-[7rem]"
        >
          Go Back
        </Button>
      </div>
    </div>
  )

  const renderCurrentStep = () => {
    if (onRetryCheck) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-5">
          <ModalTitle as="h2">Couldn’t check Cloud Sync</ModalTitle>
          <p className="text-center text-sm text-content-secondary">
            Check your connection and try again to find your backup.
          </p>
          <Button onClick={onRetryCheck} disabled={isContinuePending}>
            {isContinuePending ? 'Checking...' : 'Try Again'}
          </Button>
          <Button
            variant="ghost"
            onClick={onClose}
            disabled={isContinuePending}
          >
            Close
          </Button>
        </div>
      )
    }
    switch (currentStep) {
      case 'intro':
        return renderIntroStep()
      case 'generate-or-restore':
        return renderGenerateOrRestoreStep()
      case 'key-display':
        return renderKeyDisplayStep()
      case 'restore-key':
        return renderRestoreKeyStep()
      case 'restore-success':
        return renderRestoreSuccessStep()
      case 'setup-failed':
        return renderSetupFailedStep()
      case 'passkey-recovery':
        return renderPasskeyRecoveryStep()
      case 'confirm-start-fresh':
        return renderConfirmStartFreshStep()
      case 'confirm-start-fresh-again':
        return renderConfirmStartFreshAgainStep()
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      dismissible={false}
      enterToConfirm={
        currentStep !== 'confirm-start-fresh' &&
        currentStep !== 'confirm-start-fresh-again'
      }
      overlayClassName="bg-black/30 backdrop-blur-md"
      className={cn(
        'h-[calc(100dvh-2rem)] max-h-[40rem] max-w-xl p-4 pt-8 sm:p-10 sm:pt-16',
        isDarkMode
          ? 'border-border-subtle bg-surface-card'
          : 'border-black/10 bg-[#F9F8F6]',
      )}
    >
      {!isDarkMode && <PaperGrainTexture />}

      <div className="relative z-10 h-full">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={currentStep}
            className="h-full overflow-y-auto"
            initial={{
              opacity: 0,
              x: STEP_TRANSITION_OFFSET_PX,
            }}
            animate={{ opacity: 1, x: 0 }}
            exit={{
              opacity: 0,
              x: -STEP_TRANSITION_OFFSET_PX,
            }}
            transition={{
              duration: STEP_TRANSITION_DURATION_S,
              ease: 'easeOut',
            }}
          >
            {renderCurrentStep()}
          </motion.div>
        </AnimatePresence>
      </div>
    </Modal>
  )
}
