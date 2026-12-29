'use client'

import { cn } from '@/components/ui/utils'
import {
  AUTO_LOCK_TIMEOUT_OPTIONS,
  isValidFourDigitPin,
  saveChatAutoLock,
  type AutoLockTimeoutMinutes,
} from '@/services/auto-lock/config'
import {
  disableAutoLock,
  recordActivity,
  useAutoLockConfig,
} from '@/services/auto-lock/coordinator'
import { verifyCurrentPinForAccount } from '@/services/auto-lock/vault'
import { encryptionService } from '@/services/encryption/encryption-service'
import { useAutoLockControl } from '@/services/harness/provider'
import { logError } from '@/utils/error-handling'
import { useUser } from '@clerk/react'
import {
  createPinLockBundle,
  unwrapPinLockPrivateKeyWithRecoveryKey,
} from '@tinfoilsh/passkey-kit'
import { TfLock, TfPersonKey } from '@tinfoilsh/tinfoil-icons'
import { useState } from 'react'
import { PinCodeInput } from './pin-code-input'

const DEFAULT_TIMEOUT_MINUTES: AutoLockTimeoutMinutes = 5

type SettingsFlow = 'idle' | 'setup' | 'change-pin' | 'disable'
type PinStep = 'current' | 'enter' | 'confirm'

interface AutoLockSettingsProps {
  isDarkMode: boolean
  isSignedIn: boolean
}

function formatTimeoutLabel(minutes: AutoLockTimeoutMinutes): string {
  return minutes === 1 ? '1 minute' : `${minutes} minutes`
}

export function AutoLockSettings({
  isDarkMode,
  isSignedIn,
}: AutoLockSettingsProps) {
  const { user } = useUser()
  const autoLockControl = useAutoLockControl()
  const config = useAutoLockConfig(isSignedIn ? user : null)

  const [flow, setFlow] = useState<SettingsFlow>('idle')
  const [pinStep, setPinStep] = useState<PinStep>('enter')
  const [slideDirection, setSlideDirection] = useState<1 | -1>(1)
  const [selectedTimeout, setSelectedTimeout] =
    useState<AutoLockTimeoutMinutes>(
      config?.timeout_minutes ?? DEFAULT_TIMEOUT_MINUTES,
    )
  const [pinInput, setPinInput] = useState('')
  const [firstPin, setFirstPin] = useState('')
  const [verifiedViaRecovery, setVerifiedViaRecovery] = useState(false)
  const [manualKey, setManualKey] = useState('')
  const [showRecoveryOptions, setShowRecoveryOptions] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  if (!isSignedIn) return null

  const controlsDisabled = busy || Boolean(autoLockControl?.isLocking)

  const cardClass = cn(
    'rounded-lg border border-border-subtle p-4',
    isDarkMode ? 'bg-surface-sidebar' : 'bg-white',
  )

  const resetForm = () => {
    setFlow('idle')
    setPinStep('enter')
    setSlideDirection(1)
    setPinInput('')
    setFirstPin('')
    setManualKey('')
    setVerifiedViaRecovery(false)
    setShowRecoveryOptions(false)
    setError(null)
  }

  const startFlow = (nextFlow: Exclude<SettingsFlow, 'idle'>) => {
    setNotice(null)
    setError(null)
    setPinInput('')
    setFirstPin('')
    setManualKey('')
    setVerifiedViaRecovery(false)
    setShowRecoveryOptions(false)
    setSlideDirection(1)
    setFlow(nextFlow)
    setPinStep(nextFlow === 'setup' ? 'enter' : 'current')
  }

  const verifyRecoveryDek = async (dekBytes: Uint8Array) => {
    if (!config?.pin_bundle.recovery) {
      throw new Error('Recovery is not available for this PIN.')
    }
    const privateKey = await unwrapPinLockPrivateKeyWithRecoveryKey(
      config.pin_bundle,
      dekBytes,
    )
    privateKey.fill(0)
  }

  const onRecoveryVerified = () => {
    setVerifiedViaRecovery(true)
    setShowRecoveryOptions(false)
    setPinInput('')
    setError(null)
    if (flow === 'change-pin') {
      setSlideDirection(1)
      setPinStep('enter')
    }
  }

  const handlePasskeyVerify = async () => {
    if (controlsDisabled || !config) return
    setBusy(true)
    setError(null)
    try {
      const { loadPasskeyCredentials, recoverPasskeyKeyBundle } =
        await import('@/services/passkey/passkey-key-storage')
      const entries = await loadPasskeyCredentials()
      if (!entries.length) {
        setError('No passkey is registered on this account.')
        return
      }
      const recovered = await recoverPasskeyKeyBundle(entries)
      if (!recovered) {
        setError('Passkey verification was canceled.')
        return
      }
      const dekBytes = encryptionService.getAlternativeKeyBytes(
        recovered.keyBundle.primary,
      )
      if (!dekBytes) {
        setError('Recovered encryption key had an unexpected format.')
        return
      }
      try {
        await verifyRecoveryDek(dekBytes)
      } finally {
        dekBytes.fill(0)
      }
      onRecoveryVerified()
    } catch {
      setError('Passkey could not verify this PIN lock.')
    } finally {
      setBusy(false)
    }
  }

  const handleManualKeyVerify = async () => {
    if (controlsDisabled || !config || !manualKey.trim()) return
    setBusy(true)
    setError(null)
    let dekBytes: Uint8Array | null = null
    try {
      dekBytes = encryptionService.getAlternativeKeyBytes(manualKey.trim())
      if (!dekBytes) {
        setError('That encryption key is not valid.')
        return
      }
      await verifyRecoveryDek(dekBytes)
      setManualKey('')
      onRecoveryVerified()
    } catch {
      setError('That encryption key did not match this account.')
    } finally {
      dekBytes?.fill(0)
      setBusy(false)
    }
  }

  const persistNewPin = async (
    confirmedPin: string,
    timeoutMinutes: AutoLockTimeoutMinutes,
    successNotice: string,
    action: 'enable' | 'changePin',
  ) => {
    setBusy(true)
    setError(null)
    setNotice(null)
    let dekBytes: Uint8Array | null = null
    try {
      dekBytes = encryptionService.getCurrentKeyBytes()
      const pinBundle = await createPinLockBundle(confirmedPin, {
        recoveryKey: dekBytes ?? undefined,
      })
      await saveChatAutoLock({
        timeout_minutes: timeoutMinutes,
        pin_bundle: pinBundle,
      })
      if (action === 'enable' && user?.id) {
        recordActivity(user.id, { force: true })
      }
      await user?.reload()
      resetForm()
      setNotice(successNotice)
    } catch (cause) {
      logError(
        action === 'enable'
          ? 'Failed to enable auto-lock'
          : 'Failed to change auto-lock PIN',
        cause,
        {
          component: 'AutoLockSettings',
          action,
        },
      )
      setPinInput('')
      setError(
        cause instanceof Error ? cause.message : 'Failed to save PIN settings.',
      )
    } finally {
      dekBytes?.fill(0)
      setBusy(false)
    }
  }

  const performDisable = async () => {
    if (!user || !config) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await disableAutoLock(user.id, config.pin_bundle.publicKeyHex)
      resetForm()
      setNotice('Auto-lock disabled.')
      await user.reload().catch((cause) =>
        logError('Failed to refresh account after disabling auto-lock', cause, {
          component: 'AutoLockSettings',
        }),
      )
    } catch (cause) {
      logError('Failed to disable auto-lock', cause, {
        component: 'AutoLockSettings',
        action: 'disable',
      })
      setPinInput('')
      setError(
        cause instanceof Error ? cause.message : 'Failed to disable auto-lock.',
      )
    } finally {
      setBusy(false)
    }
  }

  const handlePinComplete = async (digits: string) => {
    if (controlsDisabled || !isValidFourDigitPin(digits)) return

    if (pinStep === 'current') {
      if (!config) return
      setBusy(true)
      setError(null)
      try {
        const valid = await verifyCurrentPinForAccount(
          config.pin_bundle,
          digits,
        )
        if (!valid) {
          setPinInput('')
          setError('Current PIN is incorrect.')
          return
        }
      } finally {
        setBusy(false)
      }
      if (flow === 'disable') {
        await performDisable()
      } else if (flow === 'change-pin') {
        setPinInput('')
        setShowRecoveryOptions(false)
        setSlideDirection(1)
        setPinStep('enter')
      }
      return
    }

    if (pinStep === 'enter') {
      setFirstPin(digits)
      setPinInput('')
      setError(null)
      setSlideDirection(1)
      setPinStep('confirm')
      return
    }

    if (pinStep === 'confirm') {
      if (digits !== firstPin) {
        setPinInput('')
        setError('PINs do not match. Try again.')
        return
      }
      if (flow === 'setup') {
        await persistNewPin(
          digits,
          selectedTimeout,
          'Auto-lock enabled.',
          'enable',
        )
      } else if (flow === 'change-pin' && config) {
        await persistNewPin(
          digits,
          config.timeout_minutes,
          'PIN updated.',
          'changePin',
        )
      }
    }
  }

  const handleTimeoutChange = async (minutes: AutoLockTimeoutMinutes) => {
    setSelectedTimeout(minutes)
    if (!config || controlsDisabled) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await saveChatAutoLock({
        timeout_minutes: minutes,
        pin_bundle: config.pin_bundle,
      })
      await user?.reload()
      setNotice(`Auto-lock timeout updated to ${formatTimeoutLabel(minutes)}.`)
    } catch (cause) {
      logError('Failed to update auto-lock timeout', cause, {
        component: 'AutoLockSettings',
        action: 'updateTimeout',
      })
      setError(
        cause instanceof Error ? cause.message : 'Failed to update timeout.',
      )
    } finally {
      setBusy(false)
    }
  }

  const currentTimeout = config?.timeout_minutes ?? selectedTimeout

  const stepPrompt =
    pinStep === 'current'
      ? flow === 'disable'
        ? 'Enter your current PIN to turn off auto-lock'
        : 'Enter your current 4-digit PIN'
      : pinStep === 'enter'
        ? flow === 'change-pin'
          ? 'Choose a new 4-digit PIN'
          : 'Choose a 4-digit PIN'
        : 'Confirm your 4-digit PIN'

  const stepLabel =
    pinStep === 'current'
      ? 'Current PIN'
      : pinStep === 'enter'
        ? 'New PIN'
        : 'Confirm PIN'

  return (
    <div className={cardClass}>
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1">
            <div className="font-aeonik text-sm font-medium text-content-primary">
              Auto-lock with PIN
            </div>
            <div className="font-aeonik-fono text-xs text-content-muted">
              Lock the chat window behind a 4-digit PIN and encrypt local data
              after being idle. Applies across your account.
            </div>
          </div>
          {config && flow === 'idle' && (
            <button
              type="button"
              disabled={controlsDisabled}
              onClick={() => void autoLockControl?.lockNow()}
              className="flex shrink-0 items-center gap-1.5 rounded-lg border border-border-subtle px-3 py-1.5 font-aeonik text-xs font-medium text-content-primary transition-colors hover:bg-surface-chat disabled:opacity-50"
            >
              <TfLock className="h-3.5 w-3.5" aria-hidden="true" />
              Lock now
            </button>
          )}
        </div>

        {notice && (
          <p role="status" className="font-aeonik-fono text-xs text-highlight">
            {notice}
          </p>
        )}

        {!config && flow === 'idle' && (
          <button
            type="button"
            disabled={controlsDisabled}
            onClick={() => startFlow('setup')}
            className="rounded-lg bg-primary px-3.5 py-2 font-aeonik text-xs font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-50"
          >
            Set up auto-lock PIN
          </button>
        )}

        {config && flow === 'idle' && (
          <div className="space-y-4 border-t border-border-subtle pt-4">
            <div className="space-y-2">
              <div className="font-aeonik text-xs font-medium text-content-secondary">
                Lock after inactivity
              </div>
              <div
                role="radiogroup"
                aria-label="Auto-lock timeout"
                className="grid grid-cols-4 gap-2"
              >
                {AUTO_LOCK_TIMEOUT_OPTIONS.map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    role="radio"
                    aria-checked={currentTimeout === minutes}
                    disabled={controlsDisabled}
                    onClick={() => void handleTimeoutChange(minutes)}
                    className={cn(
                      'rounded-lg border px-2 py-2 text-center font-aeonik text-xs font-medium transition-colors disabled:opacity-50',
                      currentTimeout === minutes
                        ? 'border-highlight bg-primary/20 text-content-primary'
                        : 'border-border-subtle text-content-secondary hover:border-border-strong',
                    )}
                  >
                    {minutes} min
                  </button>
                ))}
              </div>
            </div>

            {error && (
              <p role="alert" className="font-aeonik text-xs text-red-500">
                {error}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={controlsDisabled}
                onClick={() => startFlow('change-pin')}
                className="rounded-lg border border-border-subtle px-3 py-1.5 font-aeonik text-xs font-medium text-content-primary transition-colors hover:bg-surface-chat disabled:opacity-50"
              >
                Change PIN
              </button>
              <button
                type="button"
                disabled={controlsDisabled}
                onClick={() => startFlow('disable')}
                className="rounded-lg border border-border-subtle px-3 py-1.5 font-aeonik text-xs font-medium text-red-500 transition-colors hover:bg-surface-chat disabled:opacity-50"
              >
                Turn off auto-lock
              </button>
            </div>
          </div>
        )}

        {flow !== 'idle' && (
          <div className="space-y-4 border-t border-border-subtle pt-4">
            {flow === 'setup' && (
              <div className="space-y-2">
                <div className="font-aeonik text-xs font-medium text-content-secondary">
                  Lock after inactivity
                </div>
                <div
                  role="radiogroup"
                  aria-label="Auto-lock timeout"
                  className="grid grid-cols-4 gap-2"
                >
                  {AUTO_LOCK_TIMEOUT_OPTIONS.map((minutes) => (
                    <button
                      key={minutes}
                      type="button"
                      role="radio"
                      aria-checked={selectedTimeout === minutes}
                      disabled={controlsDisabled}
                      onClick={() => setSelectedTimeout(minutes)}
                      className={cn(
                        'rounded-lg border px-2 py-2 text-center font-aeonik text-xs font-medium transition-colors',
                        selectedTimeout === minutes
                          ? 'border-highlight bg-primary/20 text-content-primary'
                          : 'border-border-subtle text-content-secondary hover:border-border-strong',
                      )}
                    >
                      {minutes} min
                    </button>
                  ))}
                </div>
              </div>
            )}

            {flow === 'disable' && verifiedViaRecovery ? (
              <div className="space-y-3 text-center">
                <p className="font-aeonik-fono text-xs text-highlight">
                  Verified via account recovery key.
                </p>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    disabled={controlsDisabled}
                    onClick={resetForm}
                    className="rounded-lg border border-border-subtle px-3 py-1.5 font-aeonik text-xs text-content-secondary hover:bg-surface-chat"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={controlsDisabled}
                    onClick={() => void performDisable()}
                    className="rounded-lg bg-red-600 px-3.5 py-1.5 font-aeonik text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    {busy ? 'Turning off...' : 'Turn off auto-lock'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3 text-center">
                {verifiedViaRecovery && (
                  <p className="font-aeonik-fono text-xs text-highlight">
                    Verified via account recovery key.
                  </p>
                )}

                <PinCodeInput
                  label={stepLabel}
                  prompt={stepPrompt}
                  stepKey={`${flow}-${pinStep}`}
                  slideDirection={slideDirection}
                  value={pinInput}
                  onChange={(next) => {
                    setError(null)
                    setPinInput(next)
                  }}
                  onComplete={(completed) => void handlePinComplete(completed)}
                  disabled={controlsDisabled}
                  autoFocus
                  error={Boolean(error)}
                />

                {busy && (
                  <p
                    role="status"
                    className="font-aeonik-fono text-xs text-content-muted"
                  >
                    {pinStep === 'current' ? 'Verifying...' : 'Saving...'}
                  </p>
                )}

                {error && (
                  <p role="alert" className="font-aeonik text-xs text-red-500">
                    {error}
                  </p>
                )}

                {pinStep === 'current' &&
                  config?.pin_bundle.recovery &&
                  !verifiedViaRecovery && (
                    <div className="space-y-2 pt-1">
                      <button
                        type="button"
                        disabled={controlsDisabled}
                        onClick={() => setShowRecoveryOptions((prev) => !prev)}
                        className="font-aeonik text-xs text-content-secondary underline-offset-4 hover:text-content-primary hover:underline"
                      >
                        Forgot PIN? Verify with passkey or encryption key
                      </button>
                      {showRecoveryOptions && (
                        <div className="space-y-2 rounded-lg border border-border-subtle p-3 text-left">
                          <button
                            type="button"
                            disabled={controlsDisabled}
                            onClick={() => void handlePasskeyVerify()}
                            className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 font-aeonik text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
                          >
                            <TfPersonKey
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            Verify with passkey
                          </button>
                          <div className="flex gap-2">
                            <input
                              type="text"
                              autoComplete="off"
                              autoCorrect="off"
                              autoCapitalize="off"
                              spellCheck={false}
                              value={manualKey}
                              onChange={(event) =>
                                setManualKey(event.target.value)
                              }
                              placeholder="Personal encryption key (key_...)"
                              disabled={controlsDisabled}
                              className="min-w-0 flex-1 rounded-lg border border-border-subtle bg-surface-raised px-2.5 py-1.5 font-aeonik-fono text-xs text-content-primary placeholder:text-content-muted focus:border-highlight focus:outline-none"
                            />
                            <button
                              type="button"
                              disabled={controlsDisabled || !manualKey.trim()}
                              onClick={() => void handleManualKeyVerify()}
                              className="rounded-lg border border-border-subtle px-3 py-1.5 font-aeonik text-xs font-medium text-content-primary hover:bg-surface-chat disabled:opacity-50"
                            >
                              Verify
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                <div className="flex items-center justify-center gap-3 pt-1">
                  {pinStep === 'confirm' && (
                    <button
                      type="button"
                      disabled={controlsDisabled}
                      onClick={() => {
                        setError(null)
                        setPinInput('')
                        setFirstPin('')
                        setSlideDirection(-1)
                        setPinStep('enter')
                      }}
                      className="font-aeonik text-xs text-content-secondary underline-offset-4 hover:text-content-primary hover:underline disabled:opacity-50"
                    >
                      Back
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={controlsDisabled}
                    onClick={resetForm}
                    className="font-aeonik text-xs text-content-muted underline-offset-4 hover:text-content-primary hover:underline disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
