import { cn } from '@/components/ui/utils'
import { TfTrash } from '@tinfoilsh/tinfoil-icons'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { PiSpinner } from 'react-icons/pi'

interface ConfirmInPlaceButtonProps {
  label: string
  confirmLabel: string
  pendingLabel: string
  isPending: boolean
  isDarkMode: boolean
  onConfirm: () => void
}

// A destructive action asked again on the same button, so the pointer does
// not move between the two clicks. The quick clicks of a double-click
// confirm nothing, and pressing anywhere else, leaving the button or
// pressing Escape asks again.
export function ConfirmInPlaceButton({
  label,
  confirmLabel,
  pendingLabel,
  isPending,
  isDarkMode,
  onConfirm,
}: ConfirmInPlaceButtonProps) {
  const [isArmed, setIsArmed] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  // Some browsers do not focus a button that is clicked or tapped, so a
  // press elsewhere does not blur it.
  useEffect(() => {
    if (!isArmed) return
    const disarmOutside = (event: PointerEvent) => {
      if (!buttonRef.current?.contains(event.target as Node)) setIsArmed(false)
    }
    document.addEventListener('pointerdown', disarmOutside, true)
    return () =>
      document.removeEventListener('pointerdown', disarmOutside, true)
  }, [isArmed])
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (!isArmed) {
      setIsArmed(true)
      return
    }
    // A pointer click counts the clicks of a double-click; a key press
    // counts none.
    if (event.detail > 1) return
    setIsArmed(false)
    onConfirm()
  }
  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={handleClick}
      onBlur={() => setIsArmed(false)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !isArmed) return
        event.stopPropagation()
        setIsArmed(false)
      }}
      disabled={isPending}
      className={cn(
        'flex w-full shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md border px-3 py-2 text-sm font-medium transition-colors disabled:opacity-60 sm:w-52',
        isArmed
          ? isDarkMode
            ? 'border-red-600 bg-red-600 text-white hover:bg-red-500'
            : 'border-red-600 bg-red-600 text-white hover:bg-red-700'
          : isDarkMode
            ? 'border-red-500/40 bg-red-950/30 text-red-400 hover:bg-red-950/50'
            : 'border-red-300 bg-white text-red-600 hover:bg-red-100',
      )}
    >
      {isPending ? (
        <PiSpinner
          className="h-4 w-4 shrink-0 animate-spin"
          aria-hidden="true"
        />
      ) : (
        <TfTrash className="h-4 w-4 shrink-0" aria-hidden="true" />
      )}
      {isPending ? pendingLabel : isArmed ? confirmLabel : label}
    </button>
  )
}
