'use client'

import { cn } from '@/components/ui/utils'
import { AUTO_LOCK_PIN_LENGTH } from '@/services/auto-lock/config'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { useEffect, useRef, useState } from 'react'

const SLIDE_OFFSET_PX = 28
const SLIDE_DURATION_S = 0.2

function moveCaretToEnd(input: HTMLInputElement) {
  const end = input.value.length
  if (input.selectionStart !== end || input.selectionEnd !== end) {
    input.setSelectionRange(end, end)
  }
}

interface PinCodeInputProps {
  value: string
  onChange: (value: string) => void
  onComplete?: (pin: string) => void
  disabled?: boolean
  autoFocus?: boolean
  error?: boolean
  label: string
  /** Optional prompt displayed above the slots; slides together with the slots when stepKey changes. */
  prompt?: string
  /** Changing this key slides the prompt and visual slots without unmounting the underlying input. */
  stepKey?: string
  /** Slide direction: 1 slides forward (right-to-left), -1 slides back (left-to-right). */
  slideDirection?: 1 | -1
}

export function PinCodeInput({
  value,
  onChange,
  onComplete,
  disabled = false,
  autoFocus = false,
  error = false,
  label,
  prompt,
  stepKey = 'default',
  slideDirection = 1,
}: PinCodeInputProps) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [focused, setFocused] = useState(false)
  const prefersReducedMotion = useReducedMotion()

  useEffect(() => {
    if (autoFocus && !disabled) {
      inputRef.current?.focus()
    }
  }, [autoFocus, disabled, stepKey])

  const activeIndex = Math.min(value.length, AUTO_LOCK_PIN_LENGTH - 1)

  return (
    <div
      className="relative mx-auto w-full overflow-hidden py-1"
      aria-live="polite"
    >
      <AnimatePresence initial={false}>
        <motion.div
          key={stepKey}
          initial={
            prefersReducedMotion
              ? false
              : { opacity: 0, x: slideDirection * SLIDE_OFFSET_PX }
          }
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: SLIDE_DURATION_S, ease: 'easeOut' }}
          className="flex flex-col items-center gap-3"
        >
          {prompt && (
            <div className="font-aeonik text-xs font-medium text-content-secondary">
              {prompt}
            </div>
          )}
          <div
            aria-hidden="true"
            className="flex items-center justify-center gap-3"
          >
            {Array.from({ length: AUTO_LOCK_PIN_LENGTH }, (_, index) => {
              const filled = index < value.length
              const isActive = focused && !disabled && index === activeIndex
              return (
                <div
                  key={index}
                  className={cn(
                    'flex h-12 w-12 items-center justify-center rounded-xl border bg-surface-raised transition-colors',
                    error
                      ? 'border-red-500'
                      : isActive
                        ? 'border-highlight ring-2 ring-ring/40'
                        : filled
                          ? 'border-border-strong'
                          : 'border-border-subtle',
                    disabled && 'opacity-50',
                  )}
                >
                  <span
                    className={cn(
                      'h-2.5 w-2.5 rounded-full bg-content-primary transition-transform duration-150',
                      filled ? 'scale-100' : 'scale-0',
                    )}
                  />
                </div>
              )
            })}
          </div>
        </motion.div>
      </AnimatePresence>

      {/* Single persistent input overlaid across the slots keeps focus and the
          iOS Safari numeric keypad open seamlessly across every digit and step. */}
      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        data-1p-ignore
        data-lpignore="true"
        data-bwignore="true"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        maxLength={AUTO_LOCK_PIN_LENGTH}
        aria-label={label}
        aria-invalid={error}
        disabled={disabled}
        value={value}
        onFocus={(event) => {
          moveCaretToEnd(event.currentTarget)
          setFocused(true)
        }}
        onClick={(event) => moveCaretToEnd(event.currentTarget)}
        onSelect={(event) => moveCaretToEnd(event.currentTarget)}
        onBlur={() => setFocused(false)}
        onChange={(event) => {
          const digits = event.target.value
            .replace(/\D/g, '')
            .slice(0, AUTO_LOCK_PIN_LENGTH)
          onChange(digits)
          if (digits.length === AUTO_LOCK_PIN_LENGTH) {
            onComplete?.(digits)
          }
        }}
        className="absolute inset-0 h-full w-full cursor-text select-none text-base text-transparent caret-transparent opacity-0 [-webkit-text-security:disc]"
      />
    </div>
  )
}
