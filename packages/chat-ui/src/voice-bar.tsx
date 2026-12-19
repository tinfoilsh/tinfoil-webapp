import { useEffect, useRef } from 'react'
import { PiWaveform } from 'react-icons/pi'
import { cn } from './utils'
import { VoiceCords, type VoiceSide } from './voice-cords'

/**
 * "off": no conversation. "connecting": its session is being opened. The
 * rest is what the assistant is doing.
 */
export type VoiceStatus =
  | 'off'
  | 'connecting'
  | 'idle'
  | 'listening'
  | 'hearing'
  | 'thinking'
  | 'speaking'

// What a conversation is doing, as its bar shows or announces it.
const STATUS_LABELS: Record<VoiceStatus, string> = {
  off: '',
  connecting: 'Verifying secure connection...',
  idle: '',
  listening: 'Listening...',
  hearing: 'Listening...',
  thinking: 'Thinking...',
  speaking: 'Speaking...',
}

const START_LABEL = 'Start voice conversation'
const END_LABEL = 'End voice conversation'

// Starts a spoken conversation in the chat.
export function VoiceButton({
  onStart,
  disabled,
}: {
  onStart: () => void
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onStart}
      className="rounded-lg bg-transparent p-2.5 text-content-secondary transition-colors hover:bg-surface-chat-background hover:text-content-primary disabled:opacity-50 md:p-1.5"
      style={{ WebkitTapHighlightColor: 'transparent' }}
      title={START_LABEL}
      aria-label={START_LABEL}
      disabled={disabled}
    >
      <PiWaveform className="h-6 w-6 md:h-4 md:w-4" aria-hidden="true" />
    </button>
  )
}

/**
 * Takes the place of the draft during a spoken conversation: the two voices
 * as cords that swing when they sound, across the whole bar. A touch on
 * them ends the conversation. The words of both sides are in the chat above.
 */
export function VoiceBar({
  status,
  analyser,
  onEnd,
  className,
}: {
  status: VoiceStatus
  /** The analyser of one of the two voices, once its audio is prepared. */
  analyser: (of: VoiceSide) => AnalyserNode | undefined
  onEnd: () => void
  className?: string
}) {
  const connecting = status === 'connecting'
  // The bar takes the place of the control that had the focus: it takes the
  // focus itself, for a keyboard to end the conversation.
  const endRef = useRef<HTMLButtonElement>(null)
  useEffect(() => endRef.current?.focus({ preventScroll: true }), [])
  return (
    <div className={cn('relative h-16', className)}>
      <button
        ref={endRef}
        type="button"
        onClick={onEnd}
        className="block h-full w-full cursor-pointer rounded-site-control"
        style={{ WebkitTapHighlightColor: 'transparent' }}
        title={END_LABEL}
        aria-label={END_LABEL}
      >
        {!connecting && (
          <VoiceCords
            analyser={analyser}
            thinking={status === 'thinking'}
            hearing={status === 'hearing'}
          />
        )}
      </button>
      {/* What the cords show, in words: read out, and shown until there are
          cords. */}
      <span
        role="status"
        aria-live="polite"
        className={
          connecting
            ? 'pointer-events-none absolute inset-0 flex items-center justify-center truncate px-2 text-sm text-content-secondary'
            : 'sr-only'
        }
      >
        {STATUS_LABELS[status]}
      </span>
    </div>
  )
}
