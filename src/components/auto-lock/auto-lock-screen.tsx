'use client'

import { Logo } from '@/components/logo'
import { PrivacyLock } from '@/components/onboarding/privacy-lock'
import {
  LOCK_SWING_DURATION_S,
  ZOOM_OUT_DURATION_S,
  ZOOM_OUT_SCALE,
} from '@/components/ui/logo-loading'
import {
  isValidFourDigitPin,
  saveChatAutoLock,
  type ChatAutoLockConfig,
} from '@/services/auto-lock/config'
import {
  broadcastAutoLockEvent,
  disableAutoLock,
  recordActivity,
} from '@/services/auto-lock/coordinator'
import {
  readAutoLockState,
  unlockAccountStorage,
  verifyRecoveryKey,
  type UnlockCredentials,
} from '@/services/auto-lock/vault'
import { encryptionService } from '@/services/encryption/encryption-service'
import type { PasskeyCredentialEntry } from '@/services/passkey/passkey-key-storage'
import { logError } from '@/utils/error-handling'
import { useUser } from '@clerk/react'
import { createPinLockBundle } from '@tinfoilsh/passkey-kit'
import { TfKey, TfPersonKey } from '@tinfoilsh/tinfoil-icons'
import { motion, useReducedMotion } from 'framer-motion'
import { useEffect, useRef, useState } from 'react'
import { PinCodeInput } from './pin-code-input'

const LOADING_RING_SIZE = 64
const LOADING_LOCK_SIZE = 32

type LockView = 'pin' | 'forgot' | 'reset-pin'
type ResetStep = 'enter' | 'confirm'

interface AutoLockScreenProps {
  userId: string
  config: ChatAutoLockConfig
  loadPasskeys: (signal: AbortSignal) => Promise<PasskeyCredentialEntry[]>
  onUnlocked: () => void
  transition?: { ready: boolean; onFinished: () => void }
  onSignOut?: () => void
}

export function AutoLockScreen({
  userId,
  config,
  loadPasskeys,
  onUnlocked,
  transition,
  onSignOut,
}: AutoLockScreenProps) {
  const { user } = useUser()
  const [view, setView] = useState<LockView>('pin')
  const [pin, setPin] = useState('')
  const [resetStep, setResetStep] = useState<ResetStep>('enter')
  const [slideDirection, setSlideDirection] = useState<1 | -1>(1)
  const [resetPinInput, setResetPinInput] = useState('')
  const [firstNewPin, setFirstNewPin] = useState('')
  const [manualKey, setManualKey] = useState('')
  const [passkeys, setPasskeys] = useState<
    PasskeyCredentialEntry[] | 'failed' | null
  >(null)
  const [lookupAttempt, setLookupAttempt] = useState(0)
  const lookup = useRef<AbortController | null>(null)
  const recoveredDek = useRef<Uint8Array | null>(null)
  const [working, setBusy] = useState(false)
  const [lockClosed, setLockClosed] = useState(true)
  const reducedMotion = useReducedMotion()
  const busy = working || !!transition
  const fading = transition?.ready && !lockClosed
  const [error, setError] = useState<string | null>(null)

  const hasRecovery = Boolean(config.pin_bundle.recovery)

  // Discover credentials before the click so the passkey prompt can use
  // the button's user activation even on a slow connection.
  useEffect(() => {
    if (view !== 'forgot' || transition) return
    const controller = new AbortController()
    lookup.current = controller
    const { signal } = controller
    void loadPasskeys(signal).then(
      (entries) => {
        if (!signal.aborted) setPasskeys(entries)
      },
      (cause) => {
        if (signal.aborted) return
        logError('Failed to load passkeys for PIN recovery', cause, {
          component: 'AutoLockScreen',
          action: 'loadPasskeys',
        })
        setPasskeys('failed')
      },
    )
    return () => controller.abort()
  }, [view, loadPasskeys, lookupAttempt, transition])

  useEffect(
    () => () => {
      recoveredDek.current?.fill(0)
      recoveredDek.current = null
    },
    [],
  )

  const finishUnlock = async (
    credentials: UnlockCredentials,
    mode: 'enabled' | 'disabled',
  ) => {
    await unlockAccountStorage(
      userId,
      config.pin_bundle,
      credentials,
      mode === 'enabled'
        ? () => recordActivity(userId, { force: true })
        : undefined,
    )
    recoveredDek.current?.fill(0)
    recoveredDek.current = null
    broadcastAutoLockEvent({ type: 'unlocked', userId })
    onUnlocked()
  }

  const handlePinComplete = async (enteredPin: string) => {
    if (busy || !isValidFourDigitPin(enteredPin)) return
    setBusy(true)
    setError(null)
    try {
      await finishUnlock({ kind: 'pin', pin: enteredPin }, 'enabled')
    } catch {
      setPin('')
      setError('Incorrect PIN. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const verifyRecovery = async (dekBytes: Uint8Array) => {
    await verifyRecoveryKey(config.pin_bundle, dekBytes)
    if (lookup.current?.signal.aborted) return
    recoveredDek.current = dekBytes.slice()
    setManualKey('')
    setError(null)
    setResetStep('enter')
    setSlideDirection(1)
    setResetPinInput('')
    setFirstNewPin('')
    setView('reset-pin')
  }

  const recoveryKeyForLock = () => {
    const state = readAutoLockState(userId)
    if (
      !recoveredDek.current ||
      state?.publicKeyHex !== config.pin_bundle.publicKeyHex
    ) {
      throw new Error('The lock changed. Reload to continue.')
    }
    return recoveredDek.current
  }

  const handlePasskeyReset = async () => {
    const signal = lookup.current?.signal
    if (busy || !signal || signal.aborted || !passkeys) return
    if (passkeys === 'failed') {
      setPasskeys(null)
      setLookupAttempt((attempt) => attempt + 1)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const { recoverLockedPasskey } =
        await import('@/services/passkey/passkey-key-storage')
      signal.throwIfAborted()
      const dekBytes = await recoverLockedPasskey(passkeys, signal)
      if (!dekBytes) {
        setError(
          'Passkey verification was canceled or could not recover your key.',
        )
        return
      }
      try {
        signal.throwIfAborted()
        await verifyRecovery(dekBytes)
      } finally {
        dekBytes.fill(0)
      }
    } catch (cause) {
      if (signal.aborted) return
      logError('Failed to reset auto-lock PIN with passkey', cause, {
        component: 'AutoLockScreen',
        action: 'passkeyReset',
      })
      setError(
        'Passkey could not verify this PIN lock. Try your encryption key instead.',
      )
    } finally {
      setBusy(false)
    }
  }

  const handleManualKeyReset = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy) return
    const trimmed = manualKey.trim()
    if (!trimmed) {
      setError('Enter your personal encryption key.')
      return
    }
    setBusy(true)
    setError(null)
    let dekBytes: Uint8Array | null = null
    try {
      dekBytes = encryptionService.getAlternativeKeyBytes(trimmed)
      if (!dekBytes) {
        setError('That encryption key is not valid.')
        return
      }
      await verifyRecovery(dekBytes)
    } catch {
      setError('That encryption key did not match this account.')
    } finally {
      dekBytes?.fill(0)
      setBusy(false)
    }
  }

  const saveResetPin = async (confirmedPin: string) => {
    setBusy(true)
    setError(null)
    try {
      const pinBundle = await createPinLockBundle(confirmedPin, {
        recoveryKey: recoveryKeyForLock(),
      })
      recoveryKeyForLock()
      await saveChatAutoLock({
        timeout_minutes: config.timeout_minutes,
        pin_bundle: pinBundle,
      })
      await user?.reload()
      await finishUnlock(
        { kind: 'recoveryKey', recoveryKey: recoveryKeyForLock() },
        'enabled',
      )
    } catch (cause) {
      logError('Failed to save reset PIN', cause, {
        component: 'AutoLockScreen',
        action: 'saveNewPin',
      })
      setResetPinInput('')
      setError(
        cause instanceof Error ? cause.message : 'Failed to save new PIN.',
      )
    } finally {
      setBusy(false)
    }
  }

  const handleResetPinComplete = async (digits: string) => {
    if (busy || !isValidFourDigitPin(digits)) return
    if (resetStep === 'enter') {
      setFirstNewPin(digits)
      setResetPinInput('')
      setError(null)
      setSlideDirection(1)
      setResetStep('confirm')
      return
    }
    if (digits !== firstNewPin) {
      setResetPinInput('')
      setError('PINs do not match. Try again.')
      return
    }
    await saveResetPin(digits)
  }

  const handleDisableAfterReset = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      recoveryKeyForLock()
      await disableAutoLock(userId, config.pin_bundle.publicKeyHex)
      await user?.reload().catch((cause) =>
        logError('Failed to refresh account after disabling auto-lock', cause, {
          component: 'AutoLockScreen',
        }),
      )
      await finishUnlock(
        { kind: 'recoveryKey', recoveryKey: recoveryKeyForLock() },
        'disabled',
      )
    } catch (cause) {
      logError('Failed to disable auto-lock after recovery', cause, {
        component: 'AutoLockScreen',
        action: 'disableAfterReset',
      })
      setError(
        cause instanceof Error ? cause.message : 'Failed to disable auto-lock.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <motion.div
      className="app-shell z-[9999] flex overflow-hidden bg-surface-chat-background"
      initial={false}
      animate={fading ? 'finished' : 'waiting'}
      variants={{ waiting: { opacity: 1 }, finished: { opacity: 0 } }}
      transition={{
        duration: reducedMotion ? 0 : ZOOM_OUT_DURATION_S,
        ease: 'easeIn',
      }}
      onAnimationComplete={(state) => {
        if (state === 'finished' && fading) transition?.onFinished()
      }}
      inert={!!transition}
    >
      <div className="flex flex-1 flex-col items-center justify-center px-6">
        <div className="flex w-full max-w-sm flex-col items-center gap-6">
          <motion.div
            className="relative flex h-16 w-16 items-center justify-center text-content-primary"
            variants={{
              waiting: { scale: 1 },
              finished: { scale: reducedMotion ? 1 : ZOOM_OUT_SCALE },
            }}
            transition={{
              duration: reducedMotion ? 0 : ZOOM_OUT_DURATION_S,
              ease: 'easeIn',
            }}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 64 64"
              width={LOADING_RING_SIZE}
              height={LOADING_RING_SIZE}
              className="pointer-events-none absolute inset-0 h-16 w-16 -rotate-90"
              fill="none"
            >
              <circle
                cx="32"
                cy="32"
                r="30"
                stroke="currentColor"
                strokeWidth="1.5"
              />
            </svg>
            <PrivacyLock
              size={LOADING_LOCK_SIZE}
              locked={!transition}
              duration={LOCK_SWING_DURATION_S}
              onSettled={setLockClosed}
              className="h-8 w-8 text-content-primary"
            />
          </motion.div>

          {view === 'pin' && (
            <div className="flex w-full flex-col items-center gap-4 text-center">
              <div className="space-y-1">
                <h1 className="font-aeonik text-lg font-medium text-content-primary">
                  Tinfoil Chat is locked
                </h1>
                <p className="font-aeonik-fono text-xs text-content-muted">
                  Enter your 4-digit PIN to unlock your chats.
                </p>
              </div>

              <PinCodeInput
                label="Unlock PIN"
                value={pin}
                onChange={(next) => {
                  setError(null)
                  setPin(next)
                }}
                onComplete={(completed) => void handlePinComplete(completed)}
                disabled={busy}
                autoFocus
                error={Boolean(error)}
              />

              {error && (
                <p role="alert" className="font-aeonik text-xs text-red-500">
                  {error}
                </p>
              )}

              <div className="flex items-center gap-4 pt-1">
                {hasRecovery && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setError(null)
                      setPasskeys(null)
                      setView('forgot')
                    }}
                    className="font-aeonik text-xs text-content-secondary underline-offset-4 transition-colors hover:text-content-primary hover:underline disabled:opacity-50"
                  >
                    Forgot PIN?
                  </button>
                )}
                {onSignOut && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onSignOut}
                    className="font-aeonik text-xs text-content-muted underline-offset-4 transition-colors hover:text-content-primary hover:underline disabled:opacity-50"
                  >
                    Sign out
                  </button>
                )}
              </div>
            </div>
          )}

          {view === 'forgot' && (
            <div className="flex w-full flex-col gap-4">
              <div className="space-y-1 text-center">
                <h1 className="font-aeonik text-lg font-medium text-content-primary">
                  Reset your PIN
                </h1>
                <p className="font-aeonik-fono text-xs text-content-muted">
                  Verify with your passkey or personal encryption key to unlock
                  and choose a new PIN.
                </p>
              </div>

              <button
                type="button"
                disabled={busy || !passkeys || passkeys.length === 0}
                onClick={() => void handlePasskeyReset()}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 font-aeonik text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-50"
              >
                <TfPersonKey className="h-4 w-4" aria-hidden="true" />
                {!passkeys
                  ? 'Checking passkeys…'
                  : passkeys === 'failed'
                    ? 'Retry passkey lookup'
                    : 'Verify with passkey'}
              </button>
              {passkeys === 'failed' && (
                <p
                  role="alert"
                  className="text-center font-aeonik text-xs text-red-500"
                >
                  Couldn’t load your passkeys. Try again or use your encryption
                  key.
                </p>
              )}
              {passkeys?.length === 0 && (
                <p className="text-center font-aeonik text-xs text-content-secondary">
                  No passkey is registered for this workspace. Enter your
                  encryption key instead.
                </p>
              )}

              <div className="flex items-center gap-3">
                <div className="h-px flex-1 bg-border-subtle" />
                <span className="font-aeonik-fono text-xs text-content-muted">
                  or
                </span>
                <div className="h-px flex-1 bg-border-subtle" />
              </div>

              <form
                onSubmit={(e) => void handleManualKeyReset(e)}
                className="space-y-3"
              >
                <label className="block space-y-1.5">
                  <span className="flex items-center gap-1.5 font-aeonik text-xs font-medium text-content-secondary">
                    <TfKey className="h-3.5 w-3.5" aria-hidden="true" />
                    Personal encryption key
                  </span>
                  <input
                    type="text"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    value={manualKey}
                    onChange={(event) => {
                      setError(null)
                      setManualKey(event.target.value)
                    }}
                    placeholder="key_..."
                    disabled={busy}
                    className="w-full rounded-lg border border-border-subtle bg-surface-raised px-3 py-2 font-aeonik-fono text-sm text-content-primary placeholder:text-content-muted focus:border-highlight focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
                  />
                </label>
                <button
                  type="submit"
                  disabled={busy || !manualKey.trim()}
                  className="w-full rounded-lg border border-border-subtle bg-surface-raised px-4 py-2 font-aeonik text-sm font-medium text-content-primary transition-colors hover:bg-surface-chat disabled:opacity-50"
                >
                  Verify encryption key
                </button>
              </form>

              {error && (
                <p
                  role="alert"
                  className="text-center font-aeonik text-xs text-red-500"
                >
                  {error}
                </p>
              )}

              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setError(null)
                  setManualKey('')
                  setView('pin')
                }}
                className="font-aeonik text-xs text-content-secondary underline-offset-4 transition-colors hover:text-content-primary hover:underline"
              >
                Back to PIN entry
              </button>
            </div>
          )}

          {view === 'reset-pin' && (
            <div className="flex w-full flex-col items-center gap-4 text-center">
              <div className="space-y-1">
                <h1 className="font-aeonik text-lg font-medium text-content-primary">
                  Choose a new PIN
                </h1>
                <p className="font-aeonik-fono text-xs text-content-muted">
                  Set a new 4-digit PIN or turn off auto-lock to unlock your
                  chats.
                </p>
              </div>

              <PinCodeInput
                label={resetStep === 'enter' ? 'New PIN' : 'Confirm new PIN'}
                prompt={
                  resetStep === 'enter'
                    ? 'Enter your new 4-digit PIN'
                    : 'Confirm your new 4-digit PIN'
                }
                stepKey={`reset-${resetStep}`}
                slideDirection={slideDirection}
                value={resetPinInput}
                onChange={(next) => {
                  setError(null)
                  setResetPinInput(next)
                }}
                onComplete={(completed) =>
                  void handleResetPinComplete(completed)
                }
                disabled={busy}
                autoFocus
                error={Boolean(error)}
              />

              {busy && (
                <p
                  role="status"
                  className="font-aeonik-fono text-xs text-content-muted"
                >
                  Saving...
                </p>
              )}

              {error && (
                <p role="alert" className="font-aeonik text-xs text-red-500">
                  {error}
                </p>
              )}

              <div className="flex items-center gap-4 pt-1">
                {resetStep === 'confirm' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setError(null)
                      setResetPinInput('')
                      setFirstNewPin('')
                      setSlideDirection(-1)
                      setResetStep('enter')
                    }}
                    className="font-aeonik text-xs text-content-secondary underline-offset-4 transition-colors hover:text-content-primary hover:underline disabled:opacity-50"
                  >
                    Back
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDisableAfterReset()}
                  className="font-aeonik text-xs text-content-muted underline-offset-4 transition-colors hover:text-content-primary hover:underline disabled:opacity-50"
                >
                  Turn off auto-lock instead
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="absolute inset-x-0 bottom-[max(2rem,env(safe-area-inset-bottom))] flex justify-center">
        <Logo className="h-5 w-auto dark:hidden" />
        <Logo dark className="hidden h-5 w-auto dark:block" />
      </div>
    </motion.div>
  )
}
