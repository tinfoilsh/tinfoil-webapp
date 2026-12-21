import { cn } from '@/components/ui/utils'
import {
  voiceSelection,
  type VoiceChoice,
  type VoiceSelection,
} from '@/services/harness/voice'
import {
  completeVoiceOnboarding,
  hasCompletedVoiceOnboarding,
} from '@/services/voice-onboarding'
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
import { useId, useState } from 'react'
import { PiWaveform } from 'react-icons/pi'

const ICON_BUTTON =
  'flex size-9 items-center justify-center rounded-full text-content-secondary hover:bg-surface-muted hover:text-content-primary focus-visible:ring-2 focus-visible:ring-ring'

export interface VoicePreferences {
  selection: VoiceSelection
  onChange: (choice: VoiceChoice) => void
}

function VoiceOptions({
  selection: { catalog, choice, preset: selected },
  onChange,
  inline = false,
}: VoicePreferences & { inline?: boolean }) {
  const group = useId()
  const languages = [...new Set(catalog.voices.map((item) => item.language))]
  const voices = catalog.voices.filter(
    (item) => item.language === selected.language,
  )
  return (
    <>
      <div
        className={
          inline
            ? 'space-y-3'
            : 'overflow-hidden rounded-2xl border border-border-subtle'
        }
      >
        <label
          className={cn(
            'flex items-center justify-between gap-2 text-sm',
            inline
              ? 'flex-wrap font-medium text-content-primary'
              : 'bg-surface-muted px-4 py-3 text-content-secondary',
          )}
        >
          Voice language
          <select
            value={selected.language}
            className={cn(
              'min-w-0 max-w-full rounded-md text-sm text-content-primary focus-visible:ring-2 focus-visible:ring-ring',
              inline
                ? 'border border-border-subtle bg-surface-sidebar py-2 pl-3 pr-8 font-normal dark:border-border-strong dark:bg-surface-chat dark:text-content-secondary'
                : 'bg-transparent font-medium',
            )}
            onChange={(event) => {
              const preset = catalog.voices.find(
                (item) => item.language === event.target.value,
              )
              if (preset) onChange({ ...choice, voice: preset.id })
            }}
          >
            {languages.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        <fieldset
          className={cn(
            'min-w-0',
            inline
              ? 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,6.5rem),1fr))] gap-2'
              : 'divide-y divide-border-subtle',
          )}
        >
          <legend className="sr-only">Voice</legend>
          {voices.map((preset) => (
            <label
              key={preset.id}
              className={cn(
                'flex min-w-0 cursor-pointer items-center text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                inline
                  ? 'flex-col justify-center gap-1 rounded-lg border p-2 text-center transition-colors'
                  : 'gap-2.5 px-4 py-3 hover:bg-surface-muted has-[:checked]:bg-primary/10 has-[:focus-visible]:ring-inset',
                inline &&
                  (choice.voice === preset.id
                    ? 'border-highlight bg-primary/20'
                    : 'border-border-subtle hover:border-border-strong'),
              )}
            >
              <input
                className="peer sr-only"
                type="radio"
                name={group}
                value={preset.id}
                checked={choice.voice === preset.id}
                onChange={() => onChange({ ...choice, voice: preset.id })}
              />
              {!inline && (
                <TfCheckmark
                  className="invisible size-4 text-highlight peer-checked:visible"
                  aria-hidden
                />
              )}
              <span className="flex items-center gap-1 font-medium text-content-primary [overflow-wrap:anywhere]">
                {inline && choice.voice === preset.id && (
                  <TfCheckmark
                    aria-hidden
                    className="size-3.5 shrink-0 text-highlight"
                  />
                )}
                {preset.name}
              </span>
              {(preset.style || preset.gender) && (
                <span
                  className={cn(
                    'text-content-secondary [overflow-wrap:anywhere]',
                    inline ? 'text-[11px]' : 'ml-auto text-xs',
                  )}
                >
                  {preset.style}
                  {preset.style && preset.gender && ' · '}
                  {preset.gender && (
                    <span className="capitalize">{preset.gender}</span>
                  )}
                </span>
              )}
            </label>
          ))}
        </fieldset>
      </div>
      <label
        className={cn(
          'block text-sm text-content-primary',
          inline
            ? 'mt-4 border-t border-border-subtle pt-4 font-medium'
            : 'mt-5',
        )}
      >
        <span className="flex justify-between">
          Speaking speed
          <span className="tabular-nums text-highlight" aria-hidden>
            {choice.speed}×
          </span>
        </span>
        <input
          type="range"
          className="mt-1 block h-7 w-full cursor-pointer accent-primary focus-visible:ring-2 focus-visible:ring-ring"
          min={catalog.minSpeed}
          max={catalog.maxSpeed}
          step={catalog.speedStep}
          value={choice.speed}
          aria-valuetext={`${choice.speed}×`}
          onChange={(event) =>
            onChange({ ...choice, speed: event.target.valueAsNumber })
          }
        />
      </label>
    </>
  )
}

function VoiceOnboarding({
  selection,
  onStart,
  onClose,
}: {
  selection: VoiceSelection | undefined
  onStart: (choice?: VoiceChoice) => void
  onClose: () => void
}) {
  const [showIntro, setShowIntro] = useState(true)
  const [edit, setDraft] = useState<VoiceChoice>()
  const current = edit ? voiceSelection(selection?.catalog, edit) : selection
  const intro = showIntro || !current
  return (
    <Dialog open onClose={onClose} className="relative z-[60] font-aeonik">
      <div className="fixed inset-0 bg-black/50" aria-hidden="true" />
      <div className="fixed inset-0 flex items-center justify-center p-4">
        <DialogPanel className="relative flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col rounded-site-lg border border-border-subtle bg-surface-raised text-content-primary shadow-xl">
          <div className="flex shrink-0 items-center justify-between px-3 pt-3">
            {!intro && (
              <button
                type="button"
                aria-label="Back"
                className={ICON_BUTTON}
                onClick={() => setShowIntro(true)}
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
                {current && (
                  <p className="flex gap-3">
                    <TfAdjustmentToggle
                      className="mt-0.5 size-5 shrink-0 text-highlight"
                      aria-hidden
                    />
                    Choose a voice and speaking speed. You can change both in
                    Settings → Chat Settings.
                  </p>
                )}
              </div>
            ) : (
              <VoiceOptions selection={current} onChange={setDraft} />
            )}
          </div>
          <div className="shrink-0 p-6 sm:px-8">
            <button
              type="button"
              data-autofocus
              className="w-full rounded-site-control bg-primary px-4 py-3 text-sm font-medium text-primary-foreground hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-ring active:bg-primary-active"
              onClick={() =>
                intro && current
                  ? setShowIntro(false)
                  : onStart(current?.choice)
              }
            >
              {intro && current ? 'Continue' : 'Start voice'}
            </button>
          </div>
        </DialogPanel>
      </div>
    </Dialog>
  )
}

export function VoiceLauncher({
  selection,
  disabled,
  primary,
  onStart,
}: {
  selection: VoiceSelection | undefined
  disabled: boolean
  primary: boolean
  onStart: (choice?: VoiceChoice) => void
}) {
  const { user } = useUser()
  const [openFor, setOpenFor] = useState<string>()
  const start = (selected?: VoiceChoice) => {
    if (!user) return
    setOpenFor(undefined)
    void completeVoiceOnboarding(user)
    onStart(selected)
  }
  return (
    <>
      <VoiceButton
        primary={primary}
        disabled={disabled || !user}
        onStart={() => {
          if (!user) return
          if (hasCompletedVoiceOnboarding(user)) start()
          else setOpenFor(user.id)
        }}
      />
      {user && openFor === user.id && !disabled && (
        <VoiceOnboarding
          selection={selection}
          onClose={() => setOpenFor(undefined)}
          onStart={start}
        />
      )}
    </>
  )
}

export function VoiceSettings(props: VoicePreferences) {
  const title = useId()
  return (
    <section aria-labelledby={title} className="space-y-3">
      <h3
        id={title}
        className="font-aeonik text-sm font-medium text-content-secondary"
      >
        Voice conversations
      </h3>
      <div className="rounded-lg border border-border-subtle bg-surface-raised p-4 dark:bg-surface-sidebar">
        <VoiceOptions {...props} inline />
      </div>
    </section>
  )
}
