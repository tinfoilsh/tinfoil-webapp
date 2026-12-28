import {
  findSelectableModel,
  getAutoModel,
  getSelectableChatModels,
  supportsReasoningEffort,
  supportsThinkingToggle,
  type BaseModel,
  type ReasoningEffort,
} from '@/config/models'
import type { PromptPresetSettings } from './types'

// Sentinel value for the "leave the chat as is" option in the editor's
// select controls. Chosen so it can never collide with a real model id.
export const PRESET_SETTING_UNSET = ''

export const PRESET_WEB_SEARCH_ON = 'on'
export const PRESET_WEB_SEARCH_OFF = 'off'

export type PresetWebSearchOption =
  | typeof PRESET_SETTING_UNSET
  | typeof PRESET_WEB_SEARCH_ON
  | typeof PRESET_WEB_SEARCH_OFF

export const PRESET_THINKING_ON = 'on'
export const PRESET_THINKING_OFF = 'off'

export type PresetThinkingOption =
  | typeof PRESET_SETTING_UNSET
  | typeof PRESET_THINKING_ON
  | typeof PRESET_THINKING_OFF

export type PresetEffortOption = typeof PRESET_SETTING_UNSET | ReasoningEffort

export const PRESET_EFFORT_OPTIONS: readonly {
  value: ReasoningEffort
  label: string
}[] = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
]

export const isValidReasoningEffort = (
  value: unknown,
): value is ReasoningEffort =>
  value === 'low' || value === 'medium' || value === 'high'

export const webSearchToOption = (
  value: boolean | undefined,
): PresetWebSearchOption => {
  if (value === undefined) return PRESET_SETTING_UNSET
  return value ? PRESET_WEB_SEARCH_ON : PRESET_WEB_SEARCH_OFF
}

export const optionToWebSearch = (
  option: PresetWebSearchOption,
): boolean | undefined => {
  if (option === PRESET_SETTING_UNSET) return undefined
  return option === PRESET_WEB_SEARCH_ON
}

export const thinkingToOption = (
  value: boolean | undefined,
): PresetThinkingOption => {
  if (value === undefined) return PRESET_SETTING_UNSET
  return value ? PRESET_THINKING_ON : PRESET_THINKING_OFF
}

export const optionToThinking = (
  option: PresetThinkingOption,
): boolean | undefined => {
  if (option === PRESET_SETTING_UNSET) return undefined
  return option === PRESET_THINKING_ON
}

export const effortToOption = (
  value: ReasoningEffort | undefined,
): PresetEffortOption => value ?? PRESET_SETTING_UNSET

export const optionToEffort = (
  option: PresetEffortOption,
): ReasoningEffort | undefined =>
  isValidReasoningEffort(option) ? option : undefined

export const getPresetReasoningVisibility = (
  modelId: string | undefined,
  models: BaseModel[],
): { showThinking: boolean; showEffort: boolean } => {
  if (!modelId) return { showThinking: true, showEffort: true }
  const model = findSelectableModel(modelId, models)
  if (!model || model.auto) return { showThinking: false, showEffort: false }
  return {
    showThinking: supportsThinkingToggle(model),
    showEffort: supportsReasoningEffort(model),
  }
}

// Whether the catalog still offers a model a preset names, Auto included.
// The harness applies no deprecated model.
export const isPresetModelAvailable = (
  modelName: string,
  models: BaseModel[],
): boolean =>
  models.some((model) => model.id === modelName && !model.deprecated)

/**
 * Models offered in the preset editor: Auto followed by the same chat models
 * the picker shows for the value being edited.
 */
export const getPresetModelOptions = (
  models: BaseModel[],
  currentModel: string | undefined,
): BaseModel[] => {
  const chatModels = getSelectableChatModels(models, currentModel)
  const auto = getAutoModel(models)
  return auto ? [auto, ...chatModels] : chatModels
}

export const PRESET_SETTING_UNSET_LABEL = 'No override set'

export type PresetSettingsSummary = {
  model: string
  webSearch: string
  thinking?: string
  reasoningEffort?: string
}

/**
 * Human-readable values for a preset's chat settings in the detail pane.
 * Unset settings read as PRESET_SETTING_UNSET_LABEL so the pane always shows
 * both rows. A model the catalog no longer offers is not applied, so it
 * reads as unset too.
 */
export const describePresetSettings = (
  settings: PromptPresetSettings,
  models: BaseModel[],
  showReasoning = false,
): PresetSettingsSummary => {
  const selectedModel =
    settings.model !== undefined
      ? findSelectableModel(settings.model, models)
      : undefined
  const visibility = getPresetReasoningVisibility(
    selectedModel ? settings.model : undefined,
    models,
  )
  const effortLabel =
    settings.reasoningEffort !== undefined
      ? (PRESET_EFFORT_OPTIONS.find((o) => o.value === settings.reasoningEffort)
          ?.label ?? PRESET_SETTING_UNSET_LABEL)
      : PRESET_SETTING_UNSET_LABEL
  return {
    model: selectedModel?.label || PRESET_SETTING_UNSET_LABEL,
    webSearch:
      settings.webSearchEnabled === undefined
        ? PRESET_SETTING_UNSET_LABEL
        : settings.webSearchEnabled
          ? 'On'
          : 'Off',
    ...(showReasoning &&
    (visibility.showThinking || settings.thinkingEnabled !== undefined)
      ? {
          thinking:
            settings.thinkingEnabled === undefined
              ? PRESET_SETTING_UNSET_LABEL
              : settings.thinkingEnabled
                ? 'On'
                : 'Off',
        }
      : {}),
    ...(showReasoning &&
    (visibility.showEffort || settings.reasoningEffort !== undefined)
      ? { reasoningEffort: effortLabel }
      : {}),
  }
}
