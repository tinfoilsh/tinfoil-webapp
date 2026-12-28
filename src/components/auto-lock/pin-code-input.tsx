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
            aria-label={`${label} digit ${index + 1}`}
            disabled={disabled}
            value={digit}
            onFocus={(event) => {
              // Keep typing sequential when clicking past the current end.
              if (index > value.length) {
                inputRefs.current[value.length]?.focus()
                return
              }
              event.currentTarget.select()
            }}
            onChange={(event) => {
              const typed = event.target.value.replace(/\D/g, '')
              const targetIndex = Math.min(index, value.length)
              if (!typed) {
                const nextValue =
                  value.slice(0, targetIndex) + value.slice(targetIndex + 1)
                updateValue(nextValue)
                return
              }
              // Replacing an existing single digit in place when the browser
              // appends after it instead of overwriting the selected character.
              if (digit && typed.length === 2 && typed.startsWith(digit)) {
                const replacement = typed[1]
                const nextValue =
                  value.slice(0, targetIndex) +
                  replacement +
                  value.slice(targetIndex + 1)
                updateValue(nextValue)
                if (targetIndex < AUTO_LOCK_PIN_LENGTH - 1) {
                  inputRefs.current[targetIndex + 1]?.focus()
                }
                return
              }
              if (typed.length > 1) {
                const combined = (
                  value.slice(0, targetIndex) +
                  typed +
                  value.slice(targetIndex + typed.length)
                ).slice(0, AUTO_LOCK_PIN_LENGTH)
                updateValue(combined)
                const nextFocus = Math.min(
                  targetIndex + typed.length,
                  AUTO_LOCK_PIN_LENGTH - 1,
                )
                inputRefs.current[nextFocus]?.focus()
                return
              }
              const nextValue = (
                value.slice(0, targetIndex) +
                typed +
                value.slice(targetIndex + 1)
              ).slice(0, AUTO_LOCK_PIN_LENGTH)
              updateValue(nextValue)
              if (targetIndex < AUTO_LOCK_PIN_LENGTH - 1) {
                inputRefs.current[targetIndex + 1]?.focus()
              }
            }}
            onKeyDown={(event) => {
              if (event.key === 'Backspace' && !digit && index > 0) {
                event.preventDefault()
                const prevIndex = Math.min(index - 1, value.length - 1)
                if (prevIndex >= 0) {
                  const nextValue =
                    value.slice(0, prevIndex) + value.slice(prevIndex + 1)
                  updateValue(nextValue)
                  inputRefs.current[prevIndex]?.focus()
                }
              } else if (event.key === 'ArrowLeft' && index > 0) {
                event.preventDefault()
                inputRefs.current[index - 1]?.focus()
              } else if (
                event.key === 'ArrowRight' &&
                index < Math.min(value.length, AUTO_LOCK_PIN_LENGTH - 1)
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
