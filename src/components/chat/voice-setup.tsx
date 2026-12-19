import { useToast } from '@/hooks/use-toast'
import {
  FASTEST_PACE,
  SLOWEST_PACE,
  VOICES,
  voicePreset,
  type VoiceChoice,
} from '@/services/harness/voice'
import { completeVoiceOnboarding } from '@/services/voice-onboarding'
import { logError } from '@/utils/error-handling'
import { useUser } from '@clerk/react'
import { Dialog, DialogPanel, DialogTitle } from '@headlessui/react'
import { VoiceButton } from '@tinfoil/chat-ui/voice-bar'
import { VoiceCords } from '@tinfoil/chat-ui/voice-cords'
import {
  TfAdjustmentToggle,
  TfArrowLeft,
  TfBoxX,
  TfCheckmark,
  TfLockLocked,
} from '@tinfoilsh/tinfoil-icons'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { PiWaveform } from 'react-icons/pi'

const LANGUAGES = [...new Set(VOICES.map((voice) => voice.language))]
const PACE_INCREMENT = 0.01
const SAMPLE_DIRECTORY = '/voice-samples'
const ICON_BUTTON =
  'flex size-9 items-center justify-center rounded-full text-content-secondary hover:bg-surface-muted hover:text-content-primary focus-visible:ring-2 focus-visible:ring-ring'

export interface VoicePreferences {
  choice: VoiceChoice
  onSave: (choice: VoiceChoice) => void
}

function VoiceDialog({
  choice,
  onSave,
  onClose,
  onboarding = false,
}: VoicePreferences & { onClose: () => void; onboarding?: boolean }) {
  const [intro, setIntro] = useState(onboarding)
  const [draft, setDraft] = useState(choice)
  const sample = useRef<HTMLAudioElement | null>(null)
  const [previewFailed, setPreviewFailed] = useState(false)
  const { language } = voicePreset(draft.voice)
  const group = useId()
  const stopSample = useCallback(() => {
    const audio = sample.current
    sample.current = null
    audio?.pause()
  }, [])
  useEffect(() => stopSample, [stopSample])

  const preview = (voice: string) => {
    stopSample()
    setPreviewFailed(false)
    const audio = new Audio(`${SAMPLE_DIRECTORY}/${voice}.mp3`)
    sample.current = audio
    audio.defaultPlaybackRate = draft.speed
    audio.playbackRate = draft.speed
    void audio.play().catch(() => {
      if (sample.current === audio) setPreviewFailed(true)
    })
  }

  const selectVoice = (voice: string) => {
    setDraft({ ...draft, voice })
    preview(voice)
  }
  return (
    <Dialog open onClose={onClose} className="relative z-[60] font-aeonik">
      <div className="fixed inset-0 bg-black/50" aria-hidden="true" />
      <div className="fixed inset-0 flex items-center justify-center p-4">
        <DialogPanel className="relative flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col rounded-site-lg border border-border-subtle bg-surface-raised text-content-primary shadow-xl">
          <div className="flex shrink-0 items-center justify-between px-3 pt-3">
            {onboarding && !intro && (
              <button
                type="button"
                aria-label="Back"
                className={ICON_BUTTON}
                onClick={() => {
                  stopSample()
                  setPreviewFailed(false)
                  setIntro(true)
                }}
              >
                <TfArrowLeft className="size-5" aria-hidden />
              </button>
            )}
            <button
              type="button"
              aria-label="Close"
              className={`${ICON_BUTTON} ml-auto`}
              onClick={onClose}
            >
              <TfBoxX className="size-5" aria-hidden />
            </button>
          </div>
          <div className="min-h-0 overflow-y-auto overscroll-contain px-6 sm:px-8">
            <div className={intro ? 'h-32' : 'h-20'}>
              <VoiceCords analyser="illustration" />
            </div>
            <DialogTitle
              aria-live="polite"
              className="mb-5 mt-3 text-center text-2xl font-medium tracking-tight"
            >
              {intro ? 'Talk with Tinfoil' : 'Choose a voice'}
            </DialogTitle>
            {intro ? (
              <div className="space-y-5 text-sm leading-relaxed text-content-secondary">
                <p className="flex gap-3">
                  <PiWaveform
                    className="mt-0.5 size-5 shrink-0 text-highlight"
                    aria-hidden
                  />
                  Speak naturally and pause for a reply. You can interrupt at
                  any time by speaking again.
                </p>
                <p className="flex gap-3">
                  <TfLockLocked
                    className="mt-0.5 size-5 shrink-0 text-highlight"
                    aria-hidden
                  />
                  Your audio is processed in secure enclaves and Tinfoil doesn’t
                  see or log any recordings. The conversation transcript stays
                  in this chat.
                </p>
                <p className="flex gap-3">
                  <TfAdjustmentToggle
                    className="mt-0.5 size-5 shrink-0 text-highlight"
                    aria-hidden
                  />
                  Choose a voice and speaking speed. You can change both in
                  Settings → Chat Settings.
                </p>
              </div>
            ) : (
              <>
                <div className="overflow-hidden rounded-2xl border border-border-subtle">
                  <label className="flex items-center justify-between gap-2 bg-surface-muted px-4 py-3 text-sm text-content-secondary">
                    Voice language
                    <select
                      value={language}
                      className="min-w-0 rounded-md bg-transparent text-sm font-medium text-content-primary focus-visible:ring-2 focus-visible:ring-ring"
                      onChange={(event) => {
                        const preset = VOICES.find(
                          (item) => item.language === event.target.value,
                        )
                        if (preset) selectVoice(preset.id)
                      }}
                    >
                      {LANGUAGES.map((name) => (
                        <option key={name}>{name}</option>
                      ))}
                    </select>
                  </label>
                  <fieldset className="divide-y divide-border-subtle">
                    <legend className="sr-only">Voice</legend>
                    {VOICES.filter(
                      (preset) => preset.language === language,
                    ).map((preset) => (
                      <label
                        key={preset.id}
                        className="flex cursor-pointer items-center gap-2.5 px-4 py-3 text-sm hover:bg-surface-muted has-[:checked]:bg-primary/10 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-ring"
                      >
                        <input
                          className="peer sr-only"
                          type="radio"
                          name={group}
                          value={preset.id}
                          checked={draft.voice === preset.id}
                          onChange={() => selectVoice(preset.id)}
                          onClick={() => {
                            if (draft.voice === preset.id) preview(preset.id)
                          }}
                        />
                        <TfCheckmark
                          className="invisible size-4 text-highlight peer-checked:visible"
                          aria-hidden
                        />
                        <span className="font-medium">{preset.name}</span>
                        <span className="ml-auto text-xs text-content-secondary">
                          {preset.style && `${preset.style} · `}
                          {preset.gender === 'male' ? 'Male' : 'Female'}
                        </span>
                      </label>
                    ))}
                  </fieldset>
                </div>
                {previewFailed && (
                  <p
                    role="status"
                    className="mt-2 text-sm text-content-secondary"
                  >
                    Couldn’t play the preview. Select the voice to try again.
                  </p>
                )}
                <label className="mt-5 block text-sm">
                  <span className="flex justify-between">
                    Speaking speed
                    <span className="tabular-nums text-highlight" aria-hidden>
                      {draft.speed}×
                    </span>
                  </span>
                  <input
                    type="range"
                    className="mt-1 h-7 w-full cursor-pointer accent-primary"
                    min={SLOWEST_PACE}
                    max={FASTEST_PACE}
                    step={PACE_INCREMENT}
                    value={draft.speed}
                    aria-valuetext={`${draft.speed}×`}
                    onChange={(event) => {
                      const speed = event.target.valueAsNumber
                      if (sample.current) sample.current.playbackRate = speed
                      setDraft({ ...draft, speed })
                    }}
                  />
                </label>
              </>
            )}
          </div>
          <div className="shrink-0 p-6 sm:px-8">
            <button
              type="button"
              data-autofocus
              className="w-full rounded-site-control bg-primary px-4 py-3 text-sm font-medium text-primary-foreground hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-ring active:bg-primary-active"
              onClick={() => {
                if (intro) return setIntro(false)
                stopSample()
                onSave(draft)
              }}
            >
              {intro ? 'Continue' : onboarding ? 'Start voice' : 'Save'}
            </button>
          </div>
        </DialogPanel>
      </div>
    </Dialog>
  )
}

export function VoiceLauncher({
  choice,
  disabled,
  onStart,
}: {
  choice: VoiceChoice
  disabled: boolean
  onStart: (choice?: VoiceChoice) => void
}) {
  const { user } = useUser()
  const { toast } = useToast()
  const [openFor, setOpenFor] = useState<string>()
  const completed =
    user?.publicMetadata?.has_completed_voice_onboarding === true
  return (
    <>
      <VoiceButton
        disabled={disabled || !user}
        onStart={() => (completed ? onStart() : setOpenFor(user?.id))}
      />
      {user && openFor === user.id && !disabled && (
        <VoiceDialog
          onboarding
          choice={choice}
          onClose={() => setOpenFor(undefined)}
          onSave={(selected) => {
            setOpenFor(undefined)
            onStart(selected)
            void completeVoiceOnboarding()
              .then(() => user.reload())
              .catch((error) => {
                logError('Failed to sync voice onboarding', error, {
                  component: 'VoiceLauncher',
                })
                toast({
                  title: 'Couldn’t sync voice setup',
                  description: 'You may see the introduction again next time.',
                })
              })
          }}
        />
      )}
    </>
  )
}

export function VoiceSettings({ choice, onSave }: VoicePreferences) {
  const [open, setOpen] = useState(false)
  const preset = voicePreset(choice.voice)
  return (
    <>
      <button
        type="button"
        className="flex w-full items-center gap-3 rounded-lg border border-border-subtle bg-surface-raised p-4 text-left text-sm text-content-primary hover:border-border-strong focus-visible:ring-2 focus-visible:ring-ring"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <PiWaveform className="size-5 shrink-0 text-highlight" aria-hidden />
        <span className="flex-1">
          <span className="block font-medium">Voice conversations</span>
          <span className="font-aeonik-fono text-xs text-content-secondary">
            {preset.name} · {preset.language} · {choice.speed}×
          </span>
        </span>
        <span className="text-highlight">Change</span>
      </button>
      {open && (
        <VoiceDialog
          choice={choice}
          onClose={() => setOpen(false)}
          onSave={(next) => {
            onSave(next)
            setOpen(false)
          }}
        />
      )}
    </>
  )
}
