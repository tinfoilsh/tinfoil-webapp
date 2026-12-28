import {
  DEFAULT_EFFORT,
  findSelectableModel,
  getAutoModel,
  getSelectableChatModels,
  supportsReasoningEffort,
  supportsThinkingToggle,
  type AutoIntelligenceLevel,
  type AutoIntelligenceLevelId,
  type BaseModel,
  type ReasoningEffort,
} from '@tinfoil/chat-client/models'
import { TfBoxCheckmark, TfShuffle } from '@tinfoilsh/tinfoil-icons'
import {
  TfChevronDownAnimated,
  TfChevronRightAnimated,
} from '@tinfoilsh/tinfoil-icons/animated'
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type TouchEvent,
} from 'react'
import { preload } from 'react-dom'
import { ModelLifecycleBadges } from './model-lifecycle-badges'
import { SteppedSlider } from './stepped-slider'
import { SwitchTrack } from './toggle-switch'
import { getUnzoomedViewportHeight } from './utils'

export type EffortChoice = ReasoningEffort | 'off'

export type EffortOption = {
  value: EffortChoice
  label: string
  isDefault?: boolean
}

const GRADED_EFFORT_OPTIONS: {
  value: ReasoningEffort
  label: string
  isDefault?: boolean
}[] = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium', isDefault: DEFAULT_EFFORT === 'medium' },
  { value: 'high', label: 'High' },
]

export const EFFORT_EXPLAINER =
  'Higher effort means more thorough responses, but takes longer.'

export const THINKING_EXPLAINER = 'Can think for more complex tasks'

const INTELLIGENCE_EXPLAINER =
  'Higher intelligence picks a more capable model and thinks longer.'

const DEFAULT_MODEL_ICON = '/model-icons/default.svg'
const MOBILE_BREAKPOINT_PX = 768
const EFFORT_FLYOUT_WIDTH_PX = 240
const EFFORT_FLYOUT_GAP_PX = 8
const VIEWPORT_MARGIN_PX = 10
const MAX_MENU_VIEWPORT_HEIGHT_RATIO = 0.7

// The top section grows to fill the available height so tall screens see
// more models before the "Other models" fold. Row heights are estimated from
// the Tailwind classes below (padding plus text line heights) rather than
// measured, so the count is known before the first paint.
const MIN_TOP_MODEL_COUNT = 3
const MENU_PADDING_PX = 16
const MENU_DIVIDER_HEIGHT_PX = 9
const AUTO_MODEL_ROW_HEIGHT_PX = 40
const INTELLIGENCE_SLIDER_HEIGHT_PX = 84
const MODEL_ROW_HEIGHT_PX = 56
const EFFORT_ROW_HEIGHT_PX = 40
const THINKING_ROW_HEIGHT_PX = 56
const OTHER_MODELS_ROW_HEIGHT_PX = 40

export type ModelSelectorProps = {
  selectedModel: string
  onSelect: (model: string) => void
  isDarkMode: boolean
  models: BaseModel[]
  // The levels Auto works at, as the session offers them.
  autoLevels: readonly AutoIntelligenceLevel[]
  preferredPosition?: 'above' | 'below'
  reasoningEffort?: ReasoningEffort
  onEffortChange?: (effort: ReasoningEffort) => void
  thinkingEnabled?: boolean
  onThinkingEnabledChange?: (enabled: boolean) => void
  autoIntelligence?: AutoIntelligenceLevelId
  onAutoIntelligenceChange?: (level: AutoIntelligenceLevelId) => void
}

export function getReasoningControls({
  selectedModel,
  models,
  reasoningEffort,
  onEffortChange,
  thinkingEnabled,
  onThinkingEnabledChange,
}: Omit<ModelSelectorProps, 'autoLevels'>) {
  const model = findSelectableModel(selectedModel, models)
  const showEffort =
    !model?.auto &&
    supportsReasoningEffort(model) &&
    reasoningEffort !== undefined &&
    onEffortChange !== undefined
  const showThinkingToggle =
    !model?.auto &&
    supportsThinkingToggle(model) &&
    thinkingEnabled !== undefined &&
    onThinkingEnabledChange !== undefined
  const isThinkingActive = !showThinkingToggle || thinkingEnabled === true
  const currentEffort =
    GRADED_EFFORT_OPTIONS.find((o) => o.value === reasoningEffort) ??
    GRADED_EFFORT_OPTIONS[1]
  const effortOptions: EffortOption[] = showThinkingToggle
    ? [{ value: 'off', label: 'Off' }, ...GRADED_EFFORT_OPTIONS]
    : GRADED_EFFORT_OPTIONS
  const selectedEffort: EffortChoice = isThinkingActive
    ? currentEffort.value
    : 'off'
  const selectEffort = (value: EffortChoice) => {
    if (value === 'off') {
      onThinkingEnabledChange?.(false)
      return
    }
    if (!isThinkingActive) onThinkingEnabledChange?.(true)
    onEffortChange?.(value)
  }
  return {
    showEffort,
    showThinkingToggle,
    isThinkingActive,
    currentEffort,
    effortOptions,
    selectedEffort,
    selectEffort,
  }
}

function modelIcon(model: BaseModel, isDarkMode: boolean) {
  if (!model.icon) return DEFAULT_MODEL_ICON
  if (model.icon === 'openai.png')
    return `/model-icons/openai-${isDarkMode ? 'dark' : 'light'}.png`
  if (model.icon === 'moonshot.png')
    return `/model-icons/moonshot-${isDarkMode ? 'dark' : 'light'}.png`
  return `/model-icons/${model.icon}`
}

export function preloadModelIcons({
  models,
  selectedModel,
  isDarkMode,
}: Pick<ModelSelectorProps, 'models' | 'selectedModel' | 'isDarkMode'>) {
  for (const model of getSelectableChatModels(models, selectedModel)) {
    if (!model.auto) preload(modelIcon(model, isDarkMode), { as: 'image' })
  }
}

export function ModelSelector(props: ModelSelectorProps) {
  const {
    selectedModel,
    onSelect,
    isDarkMode,
    models,
    autoLevels,
    preferredPosition = 'above',
    onThinkingEnabledChange,
    autoIntelligence,
    onAutoIntelligenceChange,
  } = props
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({})
  const menuRef = useRef<HTMLDivElement>(null)
  const isScrollingRef = useRef(false)
  const [showOtherModels, setShowOtherModels] = useState(false)
  const [showEffortOptions, setShowEffortOptions] = useState(false)
  const effortRowRef = useRef<HTMLButtonElement>(null)
  const effortFlyoutRef = useRef<HTMLDivElement>(null)
  const [isMobileLayout, setIsMobileLayout] = useState(false)
  const [effortFlyout, setEffortFlyout] = useState<{
    top: number
    left: number
  } | null>(null)

  const [dynamicStyles, setDynamicStyles] = useState<{
    maxHeight: string
    bottom?: string
    top?: string
    left?: string
    right?: string
  }>({
    maxHeight: '400px',
    ...(preferredPosition === 'below' ? { top: '100%' } : { bottom: '100%' }),
  })

  const handleImageError = (modelName: string) => {
    setFailedImages((prev) => ({ ...prev, [modelName]: true }))
  }

  useLayoutEffect(() => {
    let animationFrameId: number | null = null

    const calculatePosition = () => {
      const menuElement = menuRef.current
      if (!menuElement) return

      const buttonElement = menuElement.parentElement
      if (!buttonElement) return

      const buttonRect = buttonElement.getBoundingClientRect()

      // On mobile browsers (notably Firefox for Android) window.innerHeight
      // does not account for the dynamic toolbar or on-screen keyboard, which
      // can collapse the computed space and hide below-the-fold models. The
      // visual viewport reflects the actually-visible area, so prefer it.
      const viewportHeight = getUnzoomedViewportHeight()

      const spaceAbove = buttonRect.top - 20
      const spaceBelow = viewportHeight - buttonRect.bottom - 20

      let useAbove = preferredPosition === 'above'

      if (
        preferredPosition === 'above' &&
        spaceAbove < 150 &&
        spaceBelow > 150
      ) {
        useAbove = false
      } else if (
        preferredPosition === 'below' &&
        spaceBelow < 150 &&
        spaceAbove > 150
      ) {
        useAbove = true
      }

      const maxHeightCap = viewportHeight * MAX_MENU_VIEWPORT_HEIGHT_RATIO

      const menuWidth = 280
      const viewportWidth = window.innerWidth
      const buttonLeft = buttonRect.left
      const buttonRight = buttonRect.right

      let horizontalStyles: { left?: string; right?: string } = {}

      // Left-anchoring to the trigger is the default; when that would push
      // the menu past the right edge, right-align it to the trigger instead,
      // and if even that overflows the left edge, pin it to the viewport.
      if (buttonLeft + menuWidth > viewportWidth - VIEWPORT_MARGIN_PX) {
        const dropdownLeft = buttonRight - menuWidth
        if (dropdownLeft < VIEWPORT_MARGIN_PX) {
          horizontalStyles = { left: `${-buttonLeft + VIEWPORT_MARGIN_PX}px` }
        } else {
          horizontalStyles = { right: '0' }
        }
      }

      if (useAbove) {
        setDynamicStyles({
          maxHeight: `${Math.min(Math.max(0, spaceAbove), maxHeightCap)}px`,
          bottom: '100%',
          top: undefined,
          ...horizontalStyles,
        })
      } else {
        setDynamicStyles({
          maxHeight: `${Math.min(Math.max(0, spaceBelow), maxHeightCap)}px`,
          top: '100%',
          bottom: undefined,
          ...horizontalStyles,
        })
      }
    }

    const throttledCalculatePosition = () => {
      if (animationFrameId !== null) {
        return
      }
      animationFrameId = requestAnimationFrame(() => {
        calculatePosition()
        animationFrameId = null
      })
    }

    calculatePosition()

    window.addEventListener('resize', throttledCalculatePosition)
    window.addEventListener('scroll', throttledCalculatePosition)
    // The visual viewport changes when the mobile toolbar or keyboard shows
    // or hides without firing window resize, so track it to keep the menu
    // height and position in sync (e.g. Firefox for Android).
    const visualViewport = window.visualViewport
    visualViewport?.addEventListener('resize', throttledCalculatePosition)
    visualViewport?.addEventListener('scroll', throttledCalculatePosition)

    return () => {
      if (animationFrameId !== null) {
        cancelAnimationFrame(animationFrameId)
      }
      window.removeEventListener('resize', throttledCalculatePosition)
      window.removeEventListener('scroll', throttledCalculatePosition)
      visualViewport?.removeEventListener('resize', throttledCalculatePosition)
      visualViewport?.removeEventListener('scroll', throttledCalculatePosition)
    }
  }, [preferredPosition])

  useLayoutEffect(() => {
    const updateLayout = () =>
      setIsMobileLayout(window.innerWidth < MOBILE_BREAKPOINT_PX)
    updateLayout()
    window.addEventListener('resize', updateLayout)
    return () => window.removeEventListener('resize', updateLayout)
  }, [])

  // Anchors the effort flyout beside the menu at the Effort row's height,
  // preferring the right side, otherwise the roomier side, and clamping into
  // the viewport (overlapping the menu beats rendering off-screen).
  const recalcEffortFlyout = useCallback(() => {
    const menuElement = menuRef.current
    const rowElement = effortRowRef.current
    if (!menuElement || !rowElement) return
    const menuRect = menuElement.getBoundingClientRect()
    const rowRect = rowElement.getBoundingClientRect()
    const viewportWidth = window.innerWidth
    const viewportHeight = getUnzoomedViewportHeight()
    const spaceRight =
      viewportWidth -
      VIEWPORT_MARGIN_PX -
      (menuRect.right + EFFORT_FLYOUT_GAP_PX)
    const spaceLeft = menuRect.left - EFFORT_FLYOUT_GAP_PX - VIEWPORT_MARGIN_PX
    const useRight =
      spaceRight >= EFFORT_FLYOUT_WIDTH_PX || spaceRight >= spaceLeft
    const desiredLeft = useRight
      ? menuRect.right + EFFORT_FLYOUT_GAP_PX
      : menuRect.left - EFFORT_FLYOUT_GAP_PX - EFFORT_FLYOUT_WIDTH_PX
    const left = Math.max(
      VIEWPORT_MARGIN_PX,
      Math.min(
        desiredLeft,
        viewportWidth - VIEWPORT_MARGIN_PX - EFFORT_FLYOUT_WIDTH_PX,
      ),
    )
    const flyoutHeight = effortFlyoutRef.current?.offsetHeight ?? 0
    const maxTop = viewportHeight - VIEWPORT_MARGIN_PX - flyoutHeight
    const top = Math.min(rowRect.top, Math.max(VIEWPORT_MARGIN_PX, maxTop))
    setEffortFlyout({ top: top - menuRect.top, left: left - menuRect.left })
  }, [])

  useLayoutEffect(() => {
    if (!showEffortOptions || isMobileLayout) {
      setEffortFlyout(null)
      return
    }
    // Measure the row after the menu applies its viewport adjustment.
    recalcEffortFlyout()
  }, [showEffortOptions, isMobileLayout, dynamicStyles, recalcEffortFlyout])

  const autoModel = getAutoModel(models)
  const isAutoSelected =
    autoModel !== undefined && autoModel.id === selectedModel
  const showIntelligenceSlider =
    isAutoSelected &&
    autoModel !== undefined &&
    autoIntelligence !== undefined &&
    onAutoIntelligenceChange !== undefined

  // Reasoning controls live at the bottom of the menu and reflect the
  // currently selected model. They only render when the parent wires the
  // reasoning props and the model exposes the matching capability. Auto hides
  // them: the router chooses the effort from the intelligence level.
  const {
    showEffort,
    showThinkingToggle,
    isThinkingActive,
    currentEffort,
    effortOptions,
    selectedEffort,
    selectEffort,
  } = getReasoningControls(props)

  // A deprecated model stays visible while it is the active selection so the
  // menu agrees with the trigger label for chats that already use it.
  const displayModels = getSelectableChatModels(models, selectedModel)

  const availableHeight = Number.parseInt(dynamicStyles.maxHeight, 10) || 0
  const fixedHeight =
    MENU_PADDING_PX +
    (autoModel ? AUTO_MODEL_ROW_HEIGHT_PX + MENU_DIVIDER_HEIGHT_PX : 0) +
    (showIntelligenceSlider ? INTELLIGENCE_SLIDER_HEIGHT_PX : 0) +
    (showEffort || showThinkingToggle ? MENU_DIVIDER_HEIGHT_PX : 0) +
    (showEffort
      ? EFFORT_ROW_HEIGHT_PX
      : showThinkingToggle
        ? THINKING_ROW_HEIGHT_PX
        : 0) +
    MENU_DIVIDER_HEIGHT_PX +
    OTHER_MODELS_ROW_HEIGHT_PX
  const topModelCount = Math.max(
    MIN_TOP_MODEL_COUNT,
    Math.floor((availableHeight - fixedHeight) / MODEL_ROW_HEIGHT_PX),
  )
  const topModels = displayModels.slice(0, topModelCount)
  const otherModels = displayModels.slice(topModelCount)

  const focusTrigger = () => {
    requestAnimationFrame(() => {
      menuRef.current?.parentElement
        ?.querySelector<HTMLElement>('[data-model-selector]')
        ?.focus()
    })
  }

  // Shared handlers for every actionable menu row: taps only activate when
  // the touch was not a scroll gesture, and propagation is stopped so the
  // document-level dismiss handler does not close the menu first.
  const menuItemHandlers = (action: () => void) => ({
    onClick: (e: MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      action()
    },
    onTouchEnd: (e: TouchEvent) => {
      e.stopPropagation()
      if (isScrollingRef.current) return
      e.preventDefault()
      action()
    },
    onMouseDown: (e: MouseEvent) => e.stopPropagation(),
  })

  const renderEffortContent = () => (
    <>
      <p className="px-3 py-1 text-xs text-content-muted">{EFFORT_EXPLAINER}</p>
      {effortOptions.map((option) => {
        const isActive = selectedEffort === option.value
        return (
          <button
            key={option.value}
            type="button"
            role="menuitemradio"
            aria-checked={isActive}
            className={`relative flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors ${isActive ? 'bg-primary/20 text-content-primary' : 'cursor-pointer text-content-secondary hover:bg-surface-card/70'}`}
            {...menuItemHandlers(() => selectEffort(option.value))}
          >
            <span className="font-medium">{option.label}</span>
            {option.isDefault && (
              <span className="rounded bg-surface-card px-1.5 py-0.5 text-xs text-content-muted">
                Default
              </span>
            )}
            <span className="flex-1" />
            {isActive && (
              <TfBoxCheckmark
                className="h-4 w-4 flex-none text-highlight"
                aria-hidden="true"
              />
            )}
          </button>
        )
      })}
    </>
  )

  const renderModelItem = (model: BaseModel) => {
    const isSelected = model.id === selectedModel
    return (
      <button
        type="button"
        key={model.id}
        role="menuitemradio"
        aria-checked={isSelected}
        className={`relative flex w-full items-start gap-3 rounded-md px-3 py-2.5 text-left text-sm transition-colors ${isSelected ? 'bg-primary/20 text-content-primary' : 'cursor-pointer text-content-secondary hover:bg-surface-card/70'}`}
        {...menuItemHandlers(() => {
          onSelect(model.id)
          focusTrigger()
        })}
      >
        <div className="relative flex h-5 w-5 flex-none items-center justify-center">
          {model.auto ? (
            <TfShuffle
              className="h-5 w-5 text-brand-accent-dark dark:text-brand-accent-light"
              aria-hidden="true"
            />
          ) : (
            <img
              src={
                failedImages[model.id]
                  ? DEFAULT_MODEL_ICON
                  : modelIcon(model, isDarkMode)
              }
              alt=""
              className="h-5 w-5"
              onError={() => handleImageError(model.id)}
            />
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="font-medium">{model.label}</span>
          {isSelected && !model.auto && model.description && (
            <span className="text-xs text-content-muted">
              {model.description}
            </span>
          )}
          {!model.auto && <ModelLifecycleBadges badges={model.badges} />}
        </div>
        {isSelected && (
          <TfBoxCheckmark
            className="mt-0.5 h-4 w-4 flex-none text-highlight"
            aria-hidden="true"
          />
        )}
      </button>
    )
  }

  return (
    <div
      ref={menuRef}
      data-model-menu
      role="menu"
      aria-label="Select a model"
      className={`absolute z-50 flex w-[280px] flex-col rounded-lg border border-border-subtle bg-surface-chat font-aeonik-fono text-content-secondary shadow-lg ${dynamicStyles.bottom ? 'mb-2' : 'mt-2'}`}
      style={{
        maxHeight: dynamicStyles.maxHeight,
        ...(dynamicStyles.bottom && { bottom: dynamicStyles.bottom }),
        ...(dynamicStyles.top && { top: dynamicStyles.top }),
        ...(dynamicStyles.left && { left: dynamicStyles.left }),
        ...(dynamicStyles.right && { right: dynamicStyles.right }),
      }}
      onTouchStart={(e) => {
        e.stopPropagation()
        isScrollingRef.current = false
      }}
      onTouchMove={(e) => {
        e.stopPropagation()
        isScrollingRef.current = true
      }}
      onTouchEnd={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div
        className="min-h-0 flex-1 overflow-y-auto p-2"
        onScroll={() => {
          if (showEffortOptions && !isMobileLayout) recalcEffortFlyout()
        }}
      >
        {autoModel && renderModelItem(autoModel)}

        {showIntelligenceSlider && (
          <div className="px-3 pb-2 pt-1">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-medium text-content-secondary">
                Intelligence
              </span>
              <span className="text-content-muted">
                {
                  autoLevels.find((level) => level.id === autoIntelligence)
                    ?.label
                }
              </span>
            </div>
            <SteppedSlider
              steps={autoLevels}
              value={autoIntelligence}
              onValueChange={onAutoIntelligenceChange}
              aria-label="Auto intelligence"
            />
            <p className="mt-2 text-xs text-content-muted">
              {INTELLIGENCE_EXPLAINER}
            </p>
          </div>
        )}

        {autoModel && (
          <div className="mx-3 my-1 border-t border-border-subtle" />
        )}

        {topModels.map((model) => renderModelItem(model))}

        {(showEffort || showThinkingToggle) && (
          <div className="@3xl/conversation:hidden">
            <div className="mx-3 my-1 border-t border-border-subtle" />
            {showEffort ? (
              <>
                <button
                  ref={effortRowRef}
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={showEffortOptions}
                  className={`flex w-full items-center justify-between rounded-md px-3 py-2.5 text-left text-sm font-medium transition-colors ${showEffortOptions ? 'bg-surface-card/70 text-content-primary' : 'text-content-secondary hover:bg-surface-card/70'}`}
                  {...menuItemHandlers(() =>
                    setShowEffortOptions((prev) => !prev),
                  )}
                >
                  <span>Effort</span>
                  <span className="flex items-center gap-1 text-content-muted">
                    <span className="text-xs">
                      {isThinkingActive ? currentEffort.label : 'Off'}
                    </span>
                    <TfChevronRightAnimated
                      className={`h-4 w-4 transition-transform ${showEffortOptions && isMobileLayout ? 'rotate-90' : ''}`}
                      aria-hidden="true"
                    />
                  </span>
                </button>

                {showEffortOptions && isMobileLayout && renderEffortContent()}
              </>
            ) : (
              <button
                type="button"
                role="switch"
                aria-checked={isThinkingActive}
                className="flex w-full items-center justify-between gap-3 rounded-md px-3 py-2.5 text-left text-sm font-medium text-content-secondary transition-colors hover:bg-surface-card/70"
                {...menuItemHandlers(() =>
                  onThinkingEnabledChange?.(!isThinkingActive),
                )}
              >
                <div className="flex min-w-0 flex-1 flex-col">
                  <span>Thinking</span>
                  <span className="text-xs font-normal text-content-muted">
                    {THINKING_EXPLAINER}
                  </span>
                </div>
                <SwitchTrack checked={isThinkingActive} />
              </button>
            )}
          </div>
        )}

        {otherModels.length > 0 && (
          <>
            <div className="mx-3 my-1 border-t border-border-subtle" />
            <button
              type="button"
              aria-expanded={showOtherModels}
              className="flex w-full items-center justify-between rounded-md px-3 py-2.5 text-left text-sm font-medium text-content-secondary transition-colors hover:bg-surface-card/70"
              {...menuItemHandlers(() => setShowOtherModels((prev) => !prev))}
            >
              <span>Other models</span>
              <TfChevronDownAnimated
                className={`h-4 w-4 text-content-muted transition-transform ${showOtherModels ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>

            {showOtherModels &&
              otherModels.map((model) => renderModelItem(model))}
          </>
        )}
      </div>

      {showEffort && showEffortOptions && !isMobileLayout && (
        <div
          ref={effortFlyoutRef}
          role="menu"
          aria-label="Reasoning effort"
          className="absolute rounded-lg border border-border-subtle bg-surface-chat p-2 shadow-lg @3xl/conversation:hidden"
          style={{
            width: `${EFFORT_FLYOUT_WIDTH_PX}px`,
            top: `${effortFlyout?.top ?? 0}px`,
            left: `${effortFlyout?.left ?? 0}px`,
          }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {renderEffortContent()}
        </div>
      )}
    </div>
  )
}
