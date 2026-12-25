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
import {
  EFFORT_EXPLAINER,
  getReasoningControls,
  preloadModelIcons,
  THINKING_EXPLAINER,
  type EffortChoice,
  type ModelSelectorProps,
} from '@tinfoil/chat-ui/model-selector'
import { TfBoxCheckmark, TfBrain } from '@tinfoilsh/tinfoil-icons'
import { TfChevronDownAnimated } from '@tinfoilsh/tinfoil-icons/animated'
import { ModelSelector } from './model-selector'
import { ModelSelectorTriggerLabel } from './model-selector-trigger-label'

type SelectorProps = Omit<ModelSelectorProps, 'autoLevels'> & {
  autoIntelligence: AutoIntelligenceLevelId
}

type Choice = EffortChoice | 'on'
const MENU_GAP_PX = 8

function ReasoningSelector(props: SelectorProps) {
  const {
    showEffort,
    showThinkingToggle,
    isThinkingActive,
    effortOptions,
    selectedEffort,
    selectEffort,
  } = getReasoningControls(props)
  if (!showEffort && !showThinkingToggle) return null

  const options: { value: Choice; label: string; isDefault?: boolean }[] =
    showEffort
      ? effortOptions
      : [
          { value: 'off', label: 'Off' },
          { value: 'on', label: 'On' },
        ]
  const current: Choice = showEffort
    ? selectedEffort
    : isThinkingActive
      ? 'on'
      : 'off'
  const label = options.find((option) => option.value === current)?.label
  const name = showEffort ? 'Reasoning effort' : 'Thinking'
  const explainer = showEffort ? EFFORT_EXPLAINER : THINKING_EXPLAINER

  const select = (choice: Choice) => {
    if (choice === 'on') {
      props.onThinkingEnabledChange?.(true)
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
        className="z-[60] w-60 rounded-lg border border-border-subtle bg-surface-chat p-2 font-aeonik-fono text-sm text-content-secondary shadow-lg focus:outline-none"
      >
        <p className="px-3 py-1 text-xs text-content-muted">{explainer}</p>
        {options.map(({ value, label, isDefault }) => (
          <ListboxOption
            key={value}
            value={value}
            className="flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 data-[focus]:bg-surface-card/70 data-[selected]:bg-primary/20 data-[selected]:text-content-primary"
          >
            <span className="font-medium">{label}</span>
            {isDefault && (
              <span className="rounded bg-surface-card px-1.5 py-0.5 text-xs text-content-muted">
                Default
              </span>
            )}
            <span className="flex-1" />
            {current === value && (
              <TfBoxCheckmark
                className="h-4 w-4 flex-none text-highlight"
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
