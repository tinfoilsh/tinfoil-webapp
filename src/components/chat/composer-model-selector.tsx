import {
  getSelectedModelLabel,
  type AutoIntelligenceLevelId,
} from '@/config/models'
import {
  Listbox,
  ListboxButton,
  ListboxOption,
  ListboxOptions,
} from '@headlessui/react'
import type { ReasoningEffort } from '@tinfoil/chat-client/models'
import {
  EFFORT_OPTIONS,
  getReasoningControls,
  preloadModelIcons,
  type ModelSelectorProps,
} from '@tinfoil/chat-ui/model-selector'
import { TfBoxCheckmark, TfBrain } from '@tinfoilsh/tinfoil-icons'
import { TfChevronDownAnimated } from '@tinfoilsh/tinfoil-icons/animated'
import { ModelSelector } from './model-selector'
import { ModelSelectorTriggerLabel } from './model-selector-trigger-label'

type SelectorProps = Omit<ModelSelectorProps, 'autoLevels'> & {
  autoIntelligence: AutoIntelligenceLevelId
}

type Choice = ReasoningEffort | 'on' | 'off'
const MENU_GAP_PX = 8

function ReasoningSelector(props: SelectorProps) {
  const {
    showEffort,
    showThinkingToggle,
    isThinkingActive,
    currentEffort,
    selectEffort,
  } = getReasoningControls(props)
  if (!showEffort && !showThinkingToggle) return null

  const options: { value: Choice; label: string }[] = []
  if (showThinkingToggle) options.push({ value: 'off', label: 'Off' })
  if (showEffort) options.push(...EFFORT_OPTIONS)
  else options.push({ value: 'on', label: 'On' })
  const current = !isThinkingActive
    ? 'off'
    : showEffort
      ? currentEffort.value
      : 'on'
  const label = options.find((option) => option.value === current)?.label
  const name = showEffort ? 'Reasoning effort' : 'Thinking'

  const select = (choice: Choice) => {
    if (choice === 'off' || choice === 'on') {
      props.onThinkingEnabledChange?.(choice === 'on')
    } else {
      selectEffort(choice)
    }
  }

  return (
    <Listbox value={current} onChange={select}>
      <ListboxButton
        aria-label={`${name}: ${label}`}
        title={name}
        onKeyDown={(event) => {
          // Headless UI otherwise submits the surrounding composer on Enter.
          if (event.key === 'Enter') {
            event.preventDefault()
            event.currentTarget.click()
          }
        }}
        className="group hidden items-center gap-1 whitespace-nowrap py-1.5 text-xs font-medium text-content-secondary transition-colors hover:text-content-primary @3xl/conversation:flex"
      >
        <TfBrain className="h-3.5 w-3.5" aria-hidden="true" />
        {label}
        <TfChevronDownAnimated
          className="h-3 w-3 transition-transform group-data-[open]:rotate-180"
          aria-hidden="true"
        />
      </ListboxButton>
      <ListboxOptions
        modal={false}
        anchor={{
          to: props.preferredPosition === 'below' ? 'bottom end' : 'top end',
          gap: MENU_GAP_PX,
        }}
        className="z-[60] w-44 rounded-lg border border-border-subtle bg-surface-chat p-2 font-aeonik-fono text-sm text-content-secondary shadow-lg focus:outline-none"
      >
        <div className="px-3 py-1 text-xs text-content-muted">{name}</div>
        {options.map(({ value, label }) => (
          <ListboxOption
            key={value}
            value={value}
            className="flex cursor-pointer items-center justify-between rounded-md px-3 py-2 font-medium data-[focus]:bg-surface-card/70 data-[selected]:bg-primary/20 data-[selected]:text-content-primary"
          >
            {label}
            {current === value && (
              <TfBoxCheckmark
                className="h-4 w-4 text-highlight"
                aria-hidden="true"
              />
            )}
          </ListboxOption>
        ))}
      </ListboxOptions>
    </Listbox>
  )
}

export function ComposerModelSelector({
  isOpen,
  onToggle,
  ...props
}: SelectorProps & { isOpen: boolean; onToggle: () => void }) {
  const { models, selectedModel, autoIntelligence } = props
  const prepareMenu = () => preloadModelIcons(props)
  return (
    <div className="flex items-center gap-3">
      <ReasoningSelector key={selectedModel} {...props} />
      <div className="relative">
        <button
          type="button"
          data-model-selector
          aria-haspopup="menu"
          aria-expanded={isOpen}
          onPointerEnter={prepareMenu}
          onFocus={prepareMenu}
          aria-label={`Current model ${getSelectedModelLabel(selectedModel, models, autoIntelligence) ?? ''}`}
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onToggle()
          }}
          className="flex items-center gap-1 py-1.5 text-content-secondary transition-colors hover:text-content-primary"
        >
          <ModelSelectorTriggerLabel
            selectedModel={selectedModel}
            models={models}
            autoIntelligence={autoIntelligence}
            isOpen={isOpen}
          />
        </button>
        {isOpen && <ModelSelector {...props} />}
      </div>
    </div>
  )
}
