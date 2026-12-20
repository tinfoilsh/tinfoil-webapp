export const PLUGINS_TAB = 'plugins' as const

export const SETTINGS_TABS = [
  'general',
  'chat',
  'personalization',
  'prompts',
  'cloud-sync',
  PLUGINS_TAB,
  'safeguards',
  'data',
  'account',
] as const

export type SettingsTab = (typeof SETTINGS_TABS)[number]
