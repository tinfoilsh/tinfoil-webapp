'use client'

import { cn } from '@/components/ui/utils'
import { AUTO_LOCK_PIN_LENGTH } from '@/services/auto-lock/config'
import { useEffect, useRef } from 'react'

interface PinCodeInputProps {
  value: string
  onChange: (value: string) => void
  onComplete?: (pin: string) => void
  disabled?: boolean
  autoFocus?: boolean
  error?: boolean
  label: string
}

export function PinCodeInput({
  value,
  onChange,
  onComplete,
  disabled = false,
  autoFocus = false,
  error = false,
  label,
}: PinCodeInputProps) {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([])

  useEffect(() => {
    if (autoFocus && !disabled) {
      inputRefs.current[0]?.focus()
    }
  }, [autoFocus, disabled])

  const updateValue = (nextRaw: string) => {
    const digits = nextRaw.replace(/\D/g, '').slice(0, AUTO_LOCK_PIN_LENGTH)
    onChange(digits)
    if (digits.length === AUTO_LOCK_PIN_LENGTH) {
      onComplete?.(digits)
    }
  }

  return (
    <div
      role="group"
      aria-label={label}
      className="flex items-center justify-center gap-3"
    >
      {Array.from({ length: AUTO_LOCK_PIN_LENGTH }, (_, index) => {
        const digit = value[index] ?? ''
        return (
          <input
            key={index}
            ref={(el) => {
              inputRefs.current[index] = el
            }}
            type="password"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={AUTO_LOCK_PIN_LENGTH}
            aria-label={`${label} digit ${index + 1}`}
            disabled={disabled}
            value={digit}
            onChange={(event) => {
              const typed = event.target.value.replace(/\D/g, '')
              if (!typed) {
                const chars = value.split('')
                chars[index] = ''
                updateValue(chars.join(''))
                return
              }
              if (typed.length > 1) {
                const combined = (
                  value.slice(0, index) +
                  typed +
                  value.slice(index + typed.length)
                ).slice(0, AUTO_LOCK_PIN_LENGTH)
                updateValue(combined)
                const nextFocus = Math.min(
                  index + typed.length,
                  AUTO_LOCK_PIN_LENGTH - 1,
                )
                inputRefs.current[nextFocus]?.focus()
                return
              }
              const chars = Array.from(
                { length: AUTO_LOCK_PIN_LENGTH },
                (_, i) => value[i] ?? '',
              )
              chars[index] = typed
              const nextValue = chars.join('').slice(0, AUTO_LOCK_PIN_LENGTH)
              updateValue(nextValue)
              if (index < AUTO_LOCK_PIN_LENGTH - 1) {
                inputRefs.current[index + 1]?.focus()
              }
            }}
            onKeyDown={(event) => {
              if (event.key === 'Backspace' && !digit && index > 0) {
                event.preventDefault()
                const nextValue = value.slice(0, index - 1) + value.slice(index)
                updateValue(nextValue)
                inputRefs.current[index - 1]?.focus()
              } else if (event.key === 'ArrowLeft' && index > 0) {
                event.preventDefault()
                inputRefs.current[index - 1]?.focus()
              } else if (
                event.key === 'ArrowRight' &&
                index < AUTO_LOCK_PIN_LENGTH - 1
              ) {
                event.preventDefault()
                inputRefs.current[index + 1]?.focus()
              }
            }}
            onPaste={(event) => {
              event.preventDefault()
              const pasted = event.clipboardData
                .getData('text')
                .replace(/\D/g, '')
                .slice(0, AUTO_LOCK_PIN_LENGTH)
              if (!pasted) return
              updateValue(pasted)
              const focusIdx = Math.min(pasted.length, AUTO_LOCK_PIN_LENGTH - 1)
              inputRefs.current[focusIdx]?.focus()
            }}
            className={cn(
              'h-12 w-12 rounded-lg border bg-surface-raised text-center font-aeonik-fono text-xl font-medium text-content-primary transition-colors focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50',
              error
                ? 'border-red-500 focus:ring-red-500'
                : 'border-border-subtle focus:border-highlight',
            )}
          />
        )
      })}
    </div>
  )
}
