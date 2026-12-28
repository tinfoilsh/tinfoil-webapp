'use client'

import { cn } from '@/components/ui/utils'
import {
  AUTO_LOCK_TIMEOUT_OPTIONS,
  clearChatAutoLock,
  isValidFourDigitPin,
  parseChatAutoLockMetadata,
  saveChatAutoLock,
  type AutoLockTimeoutMinutes,
} from '@/services/auto-lock/config'
import {
  clearLastActivity,
  recordActivity,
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
  const config = isSignedIn
    ? parseChatAutoLockMetadata(user?.publicMetadata)
    : null

  const [flow, setFlow] = useState<SettingsFlow>('idle')
  const [selectedTimeout, setSelectedTimeout] =
    useState<AutoLockTimeoutMinutes>(
      config?.timeout_minutes ?? DEFAULT_TIMEOUT_MINUTES,
    )
  const [currentPin, setCurrentPin] = useState('')
  const [newPin, setNewPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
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
    setCurrentPin('')
    setNewPin('')
    setConfirmPin('')
    setManualKey('')
    setVerifiedViaRecovery(false)
    setShowRecoveryOptions(false)
    setError(null)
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

  const handlePasskeyVerify = async () => {
    if (busy || !config) return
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
      setVerifiedViaRecovery(true)
      setShowRecoveryOptions(false)
    } catch {
      setError('Passkey could not verify this PIN lock.')
    } finally {
      setBusy(false)
    }
  }

  const handleManualKeyVerify = async () => {
    if (busy || !config || !manualKey.trim()) return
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
      setVerifiedViaRecovery(true)
      setShowRecoveryOptions(false)
      setManualKey('')
    } catch {
      setError('That encryption key did not match this account.')
    } finally {
      dekBytes?.fill(0)
      setBusy(false)
    }
  }

  const handleSetupSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (!isValidFourDigitPin(newPin)) {
      setError('Enter a 4-digit PIN.')
      return
    }
    if (newPin !== confirmPin) {
      setConfirmPin('')
      setError('PINs do not match.')
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    const dekBytes = encryptionService.getCurrentKeyBytes()
    try {
      const pinBundle = await createPinLockBundle(newPin, {
        recoveryKey: dekBytes ?? undefined,
      })
      await saveChatAutoLock({
        timeout_minutes: selectedTimeout,
        pin_bundle: pinBundle,
      })
      if (user?.id) recordActivity(user.id, { force: true })
      await user?.reload()
      resetForm()
      setNotice('Auto-lock enabled.')
    } catch (cause) {
      logError('Failed to enable auto-lock', cause, {
        component: 'AutoLockSettings',
        action: 'enable',
      })
      setError(
        cause instanceof Error ? cause.message : 'Failed to enable auto-lock.',
      )
    } finally {
      dekBytes?.fill(0)
      setBusy(false)
    }
  }

  const handleTimeoutChange = async (minutes: AutoLockTimeoutMinutes) => {
    setSelectedTimeout(minutes)
    if (!config || busy) return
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

  const handleChangePinSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy || !config) return
    if (!verifiedViaRecovery && !isValidFourDigitPin(currentPin)) {
      setError('Enter your current 4-digit PIN.')
      return
    }
    if (!isValidFourDigitPin(newPin)) {
      setError('Enter a new 4-digit PIN.')
      return
    }
    if (newPin !== confirmPin) {
      setConfirmPin('')
      setError('New PINs do not match.')
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    const dekBytes = encryptionService.getCurrentKeyBytes()
    try {
      if (!verifiedViaRecovery) {
        const valid = await verifyCurrentPinForAccount(
          config.pin_bundle,
          currentPin,
        )
        if (!valid) {
          setCurrentPin('')
          setError('Current PIN is incorrect.')
          return
        }
      }
      const pinBundle = await createPinLockBundle(newPin, {
        recoveryKey: dekBytes ?? undefined,
      })
      await saveChatAutoLock({
        timeout_minutes: config.timeout_minutes,
        pin_bundle: pinBundle,
      })
      await user?.reload()
      resetForm()
      setNotice('PIN updated.')
    } catch (cause) {
      logError('Failed to change auto-lock PIN', cause, {
        component: 'AutoLockSettings',
        action: 'changePin',
      })
      setError(cause instanceof Error ? cause.message : 'Failed to update PIN.')
    } finally {
      dekBytes?.fill(0)
      setBusy(false)
    }
  }

  const handleDisableSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy || !config) return
    if (!verifiedViaRecovery && !isValidFourDigitPin(currentPin)) {
      setError('Enter your current 4-digit PIN.')
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      if (!verifiedViaRecovery) {
        const valid = await verifyCurrentPinForAccount(
          config.pin_bundle,
          currentPin,
        )
        if (!valid) {
          setCurrentPin('')
          setError('Current PIN is incorrect.')
          return
        }
      }
      await clearChatAutoLock()
      clearLastActivity()
      await user?.reload()
      resetForm()
      setNotice('Auto-lock disabled.')
    } catch (cause) {
      logError('Failed to disable auto-lock', cause, {
        component: 'AutoLockSettings',
        action: 'disable',
      })
      setError(
        cause instanceof Error ? cause.message : 'Failed to disable auto-lock.',
      )
    } finally {
      setBusy(false)
    }
  }

  const currentTimeout = config?.timeout_minutes ?? selectedTimeout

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
            onClick={() => {
              setNotice(null)
              setError(null)
              setFlow('setup')
            }}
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
                onClick={() => {
                  setNotice(null)
                  setError(null)
                  setFlow('change-pin')
                }}
                className="rounded-lg border border-border-subtle px-3 py-1.5 font-aeonik text-xs font-medium text-content-primary transition-colors hover:bg-surface-chat disabled:opacity-50"
              >
                Change PIN
              </button>
              <button
                type="button"
                disabled={controlsDisabled}
                onClick={() => {
                  setNotice(null)
                  setError(null)
                  setFlow('disable')
                }}
                className="rounded-lg border border-border-subtle px-3 py-1.5 font-aeonik text-xs font-medium text-red-500 transition-colors hover:bg-surface-chat disabled:opacity-50"
              >
                Turn off auto-lock
              </button>
            </div>
          </div>
        )}

        {flow === 'setup' && (
          <form
            onSubmit={(e) => void handleSetupSubmit(e)}
            className="space-y-4 border-t border-border-subtle pt-4"
          >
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
                    disabled={busy}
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

            <div className="space-y-2 text-center">
              <div className="font-aeonik text-xs text-content-secondary">
                Choose a 4-digit PIN
              </div>
              <PinCodeInput
                label="New PIN"
                value={newPin}
                onChange={(next) => {
                  setError(null)
                  setNewPin(next)
                }}
                disabled={busy}
                autoFocus
              />
            </div>

            <div className="space-y-2 text-center">
              <div className="font-aeonik text-xs text-content-secondary">
                Confirm 4-digit PIN
              </div>
              <PinCodeInput
                label="Confirm PIN"
                value={confirmPin}
                onChange={(next) => {
                  setError(null)
                  setConfirmPin(next)
                }}
                disabled={busy}
                error={Boolean(error)}
              />
            </div>

            {error && (
              <p
                role="alert"
                className="text-center font-aeonik text-xs text-red-500"
              >
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={resetForm}
                className="rounded-lg border border-border-subtle px-3 py-1.5 font-aeonik text-xs text-content-secondary hover:bg-surface-chat"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  controlsDisabled ||
                  !isValidFourDigitPin(newPin) ||
                  !isValidFourDigitPin(confirmPin)
                }
                className="rounded-lg bg-primary px-3.5 py-1.5 font-aeonik text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
              >
                {busy ? 'Saving...' : 'Enable auto-lock'}
              </button>
            </div>
          </form>
        )}

        {(flow === 'change-pin' || flow === 'disable') && config && (
          <form
            onSubmit={(e) =>
              void (flow === 'change-pin'
                ? handleChangePinSubmit(e)
                : handleDisableSubmit(e))
            }
            className="space-y-4 border-t border-border-subtle pt-4"
          >
            {!verifiedViaRecovery ? (
              <div className="space-y-3 text-center">
                <div className="font-aeonik text-xs text-content-secondary">
                  Enter your current 4-digit PIN
                </div>
                <PinCodeInput
                  label="Current PIN"
                  value={currentPin}
                  onChange={(next) => {
                    setError(null)
                    setCurrentPin(next)
                  }}
                  disabled={busy}
                  autoFocus
                  error={Boolean(error)}
                />
                {config.pin_bundle.recovery && (
                  <div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setShowRecoveryOptions((prev) => !prev)}
                      className="font-aeonik text-xs text-content-secondary underline-offset-4 hover:text-content-primary hover:underline"
                    >
                      Forgot PIN? Verify with passkey or encryption key
                    </button>
                  </div>
                )}
                {showRecoveryOptions && (
                  <div className="space-y-2 rounded-lg border border-border-subtle p-3 text-left">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handlePasskeyVerify()}
                      className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 font-aeonik text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
                    >
                      <TfPersonKey className="h-3.5 w-3.5" aria-hidden="true" />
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
                        onChange={(event) => setManualKey(event.target.value)}
                        placeholder="Personal encryption key (key_...)"
                        disabled={controlsDisabled}
                        className="min-w-0 flex-1 rounded-lg border border-border-subtle bg-surface-raised px-2.5 py-1.5 font-aeonik-fono text-xs text-content-primary placeholder:text-content-muted focus:border-highlight focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={busy || !manualKey.trim()}
                        onClick={() => void handleManualKeyVerify()}
                        className="rounded-lg border border-border-subtle px-3 py-1.5 font-aeonik text-xs font-medium text-content-primary hover:bg-surface-chat disabled:opacity-50"
                      >
                        Verify
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-center font-aeonik-fono text-xs text-highlight">
                Verified via account recovery key.
              </p>
            )}

            {flow === 'change-pin' && (
              <>
                <div className="space-y-2 text-center">
                  <div className="font-aeonik text-xs text-content-secondary">
                    New 4-digit PIN
                  </div>
                  <PinCodeInput
                    label="New PIN"
                    value={newPin}
                    onChange={(next) => {
                      setError(null)
                      setNewPin(next)
                    }}
                    disabled={busy}
                  />
                </div>
                <div className="space-y-2 text-center">
                  <div className="font-aeonik text-xs text-content-secondary">
                    Confirm new 4-digit PIN
                  </div>
                  <PinCodeInput
                    label="Confirm new PIN"
                    value={confirmPin}
                    onChange={(next) => {
                      setError(null)
                      setConfirmPin(next)
                    }}
                    disabled={busy}
                    error={Boolean(error)}
                  />
                </div>
              </>
            )}

            {error && (
              <p
                role="alert"
                className="text-center font-aeonik text-xs text-red-500"
              >
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={resetForm}
                className="rounded-lg border border-border-subtle px-3 py-1.5 font-aeonik text-xs text-content-secondary hover:bg-surface-chat"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  controlsDisabled ||
                  (!verifiedViaRecovery && !isValidFourDigitPin(currentPin)) ||
                  (flow === 'change-pin' &&
                    (!isValidFourDigitPin(newPin) ||
                      !isValidFourDigitPin(confirmPin)))
                }
                className={cn(
                  'rounded-lg px-3.5 py-1.5 font-aeonik text-xs font-medium disabled:opacity-50',
                  flow === 'disable'
                    ? 'bg-red-600 text-white hover:bg-red-700'
                    : 'bg-primary text-primary-foreground hover:bg-primary-hover',
                )}
              >
                {busy
                  ? 'Saving...'
                  : flow === 'disable'
                    ? 'Turn off auto-lock'
                    : 'Update PIN'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
