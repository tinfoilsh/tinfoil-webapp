import { TfStop } from '@tinfoilsh/tinfoil-icons'
import { useEffect, useRef } from 'react'
import { PiWaveform } from 'react-icons/pi'
import { COMPOSER_ACTION_CLASS_NAME } from './composer'
import { cn } from './utils'
import { VoiceCords, type VoiceSide } from './voice-cords'

/**
 * "off": no conversation. "connecting": its session is being opened. The
 * rest is what the assistant is doing.
 */
export type VoiceStatus =
  | 'off'
  | 'connecting'
  | 'microphone'
  | 'transcription'
  | 'idle'
  | 'listening'
  | 'hearing'
  | 'thinking'
  | 'speaking'

// What a conversation is doing, as its bar shows or announces it.
const STATUS_LABELS: Record<VoiceStatus, string> = {
  off: '',
  connecting: 'Verifying secure connection...',
  microphone: 'Starting microphone...',
  transcription: 'Connecting speech recognition...',
  idle: 'Listening...',
  listening: 'Listening...',
  hearing: 'Listening...',
  thinking: 'Thinking...',
  speaking: 'Speaking...',
}

const START_LABEL = 'Start voice conversation'
const END_LABEL = 'Stop voice conversation'

export function startingVoice(status: VoiceStatus) {
  return (
    status === 'connecting' ||
    status === 'microphone' ||
    status === 'transcription'
  )
}

// Starts a spoken conversation in the chat.
export function VoiceButton({
  onStart,
  disabled,
  primary,
}: {
  onStart: () => void
  disabled?: boolean
  primary: boolean
}) {
  return (
    // Remount when switching between the filled primary slot and the
    // transparent toolbar slot so transition-colors does not animate the old
    // fill color across the move.
    <button
      key={primary ? 'primary' : 'secondary'}
      type="button"
      onClick={onStart}
      className={
        primary
          ? cn(COMPOSER_ACTION_CLASS_NAME, 'ml-2')
          : 'rounded-lg bg-transparent p-2.5 text-content-secondary transition-colors hover:bg-surface-chat-background hover:text-content-primary disabled:opacity-50 md:p-1.5'
      }
      style={{ WebkitTapHighlightColor: 'transparent' }}
      title={START_LABEL}
      aria-label={START_LABEL}
      disabled={disabled}
    >
      <PiWaveform
        className={cn('size-6', primary ? 'md:size-5' : 'md:size-4')}
        aria-hidden="true"
      />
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
  const connecting = startingVoice(status)
  // The bar takes the place of the control that had the focus: it takes the
  // focus itself, for a keyboard to end the conversation.
  const endRef = useRef<HTMLButtonElement>(null)
  useEffect(() => endRef.current?.focus({ preventScroll: true }), [])
  return (
    <div
      className={cn(
        'flex min-w-0 items-center gap-3',
        connecting && 'h-16 justify-between',
        className,
      )}
    >
      {!connecting && status !== 'off' && status !== 'idle' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-0 -z-10 h-56 w-[min(100cqw,calc(100%+20rem))] -translate-x-1/2 -translate-y-1/2 [mask-image:linear-gradient(transparent_10%,black_45%,black_52%,transparent_72%)] md:h-64"
        >
          <VoiceCords
            className="motion-safe:animate-stream-fade"
            analyser={analyser}
            thinking={status === 'thinking'}
            hearing={status === 'hearing'}
            speaking={status === 'speaking'}
          />
        </div>
      )}
      {/* What the cords show, in words: read out, and shown until there are
          cords. */}
      <span
        role="status"
        aria-live="polite"
        className={cn(
          'flex min-w-0 items-center gap-2 text-sm text-content-secondary',
          !connecting && 'sr-only sm:not-sr-only',
        )}
      >
        {connecting && (
          <span
            aria-hidden
            className="size-4 shrink-0 animate-spin rounded-full border-2 border-highlight border-t-transparent motion-reduce:animate-none"
          />
        )}
        <span className="truncate">{STATUS_LABELS[status]}</span>
      </span>
      <button
        ref={endRef}
        type="button"
        onClick={onEnd}
        className="flex h-10 shrink-0 items-center gap-1.5 rounded-site-control bg-primary px-3.5 text-sm font-medium text-primary-foreground hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:bg-primary-active md:h-8"
        style={{ WebkitTapHighlightColor: 'transparent' }}
        title={END_LABEL}
        aria-label={END_LABEL}
      >
        <TfStop className="size-4" aria-hidden="true" />
        Stop
      </button>
    </div>
  )
}
