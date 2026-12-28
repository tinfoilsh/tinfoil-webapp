// ---------------------------------------------------------------------------
// Centralized storage key constants for localStorage and sessionStorage.
// All keys use lowercase dash-case with a semantic prefix.
// ---------------------------------------------------------------------------

// --- localStorage: Sensitive values (encryption keys, passkey data) --------
export const USER_ENCRYPTION_KEY = 'tinfoil-user-personal-encryption-key'
export const USER_ENCRYPTION_KEY_HISTORY =
  'tinfoil-user-personal-encryption-key-history'
// Keys a start fresh replaced, kept only for the user to copy or delete.
export const RETIRED_ENCRYPTION_KEYS =
  'tinfoil-user-personal-encryption-key-retired'
export const LEGACY_ENCRYPTION_KEY = 'tinfoil-encryption-key'
export const SECRET_PASSKEY_PRF_OUTPUT = 'tinfoil-secret-passkey-prf-output'
export const SECRET_PASSKEY_BACKED_UP = 'tinfoil-secret-passkey-backed-up'
// Per-device record of the WebAuthn credential id the user most recently
// authenticated or registered on this browser/installation. Used by the
// passkey hook to distinguish "this device has its own bundle" from
// "another device has a bundle but this one doesn't yet" so the
// multi-device setup prompt surfaces correctly.
export const LOCAL_PASSKEY_CREDENTIAL_ID = 'tinfoil-local-passkey-credential-id'
// Security keys and phones (WebAuthn credentials not built into this device)
// that have registered or unlocked on this browser. They work wherever the
// user carries them, so they count as this device's passkey too.
export const ROAMING_PASSKEY_CREDENTIAL_IDS =
  'tinfoil-roaming-passkey-credential-ids'
// Passkeys this browser created that reported being security keys, whose
// output is the same wherever they are used, so a key may be wrapped again
// with what they gave on any device.
export const SECURITY_KEY_PASSKEY_CREDENTIAL_IDS =
  'tinfoil-security-key-passkey-credential-ids'
export const PASSKEY_SYNC_VERSION = 'tinfoil-passkey-sync-version'
export const PASSKEY_BUNDLE_VERSION = 'tinfoil-passkey-bundle-version'

// --- localStorage: Auto-lock PIN vault & coordination ----------------------
export const AUTO_LOCK_VAULT = 'tinfoil-auto-lock-vault'
export const AUTO_LOCK_STATE = 'tinfoil-auto-lock-state'
export const AUTO_LOCK_LAST_ACTIVITY = 'tinfoil-auto-lock-last-activity'

// --- localStorage: Auth ----------------------------------------------------
export const AUTH_ACTIVE_USER_ID = 'tinfoil-auth-active-user-id'
export const AUTH_ACCOUNT_RESET_SIGNAL = 'tinfoil-auth-account-reset-signal'
export const AUTH_SIGNOUT_REQUESTED_AT = 'tinfoil-auth-signout-requested-at'

// --- Workspaces --------------------------------------------------------------
// The workspace a tab works in (sessionStorage), and the one a user last
// chose on this device, which a new tab opens in (localStorage). Each holds
// the user and the organization, or no organization for the personal
// workspace.
export const WORKSPACE_SELECTED = 'tinfoil-workspace-selected'
export const WORKSPACE_LAST_USED = 'tinfoil-workspace-last-used'
// localStorage: the organization workspaces this device keeps data of, which
// signing out clears.
export const WORKSPACE_DEVICE_ORGS = 'tinfoil-workspace-device-orgs'
// sessionStorage: the organization whose seat a tab lost, told once the tab
// reopens in the personal workspace.
export const WORKSPACE_SEAT_LOST = 'tinfoil-workspace-seat-lost'

// --- localStorage: Sidebar cache --------------------------------------------
export const CLOUD_CHAT_LIST_CACHE_PREFIX = 'tinfoil-cloud-chat-list-v1'

// --- localStorage: Prompt cache scope ---------------------------------------
export const PROMPT_CACHE_SECRET_PREFIX = 'tinfoil-prompt-cache-secret-v1'

// --- localStorage: Cloud settings cache -------------------------------------
// The settings the chat service last stored for an account with cloud sync,
// shown on this device until they load and while the account's key is
// refused.
export const CLOUD_PROFILE_CACHE_PREFIX = 'tinfoil-cloud-profile-v1'

// --- localStorage: App settings --------------------------------------------
export const SETTINGS_CLOUD_SYNC_ENABLED = 'tinfoil-settings-cloud-sync-enabled'
export const SETTINGS_CLOUD_SYNC_EXPLICITLY_DISABLED =
  'tinfoil-settings-cloud-sync-explicitly-disabled'
export const SETTINGS_HAS_SEEN_CLOUD_SYNC_MODAL =
  'tinfoil-settings-has-seen-cloud-sync-modal'
export const SETTINGS_SELECTED_MODEL = 'tinfoil-settings-selected-model'
export const SETTINGS_AUTO_INTELLIGENCE = 'tinfoil-settings-auto-intelligence'
export const SETTINGS_REASONING_EFFORT = 'tinfoil-settings-reasoning-effort'
export const SETTINGS_THINKING_ENABLED = 'tinfoil-settings-thinking-enabled'
export const SETTINGS_WEB_SEARCH_ENABLED = 'tinfoil-settings-web-search-enabled'
export const SETTINGS_WEB_SEARCH_AVAILABLE =
  'tinfoil-settings-web-search-available'
export const SETTINGS_PIXELATE_SIDEBAR_CHAT_TITLES_ENABLED =
  'tinfoil-settings-pixelate-sidebar-chat-titles-enabled'
// When disabled, the browser tab shows only the base app title instead of
// the active chat's title.
export const SETTINGS_BROWSER_TAB_CHAT_TITLE_ENABLED =
  'tinfoil-settings-browser-tab-chat-title-enabled'
export const SETTINGS_PII_CHECK_ENABLED = 'tinfoil-settings-pii-check-enabled'
// When enabled, pressing Enter in the chat input inserts a newline instead
// of submitting the message; submit via Cmd/Ctrl+Enter or the send button.
export const SETTINGS_ENTER_TO_NEWLINE_ENABLED =
  'tinfoil-settings-enter-to-newline-enabled'
export const SETTINGS_GENUI_ENABLED = 'tinfoil-settings-genui-enabled'
export const SETTINGS_THEME_MODE = 'tinfoil-settings-theme-mode'
export const SETTINGS_THEME = 'tinfoil-settings-theme'
export const SETTINGS_CHAT_FONT = 'tinfoil-settings-chat-font'
export const SETTINGS_ACCENT = 'tinfoil-settings-accent'
// The conversation's text size on this device. Unlike the chat font it is
// not part of the profile: the size that suits a phone does not suit a
// monitor.
export const SETTINGS_CHAT_TEXT_SIZE = 'tinfoil-settings-chat-text-size'
export const SETTINGS_CACHED_SUBSCRIPTION_STATUS =
  'tinfoil-settings-cached-subscription-status'
// Set once the first-open onboarding (founders letter + privacy switch) has
// been shown on this browser. For signed-in users the same fact is mirrored
// to Clerk unsafeMetadata so it follows the account across devices.
export const SETTINGS_HAS_SEEN_ONBOARDING =
  'tinfoil-settings-has-seen-onboarding'
export const SETTINGS_HAS_SEEN_WEB_SEARCH_INTRO =
  'tinfoil-settings-has-seen-web-search-intro'
export const SETTINGS_LOCAL_ONLY_MODE_ENABLED =
  'tinfoil-settings-local-only-mode-enabled'
// The order of every chat list on this device: by latest activity or by
// creation, newest first. It is not part of the profile, so signing out
// keeps it.
export const SETTINGS_CHAT_LIST_ORDER = 'tinfoil-settings-chat-list-order'
// Persists across sessions: set when the user explicitly dismisses the
// recovery / setup-failed warning after a cancelled passkey recovery attempt.
// While set, the recovery modal is not auto-opened on page load so the user
// isn't pestered on every reload. Cleared when they successfully unlock via
// passkey or manual backup.
export const SETTINGS_PASSKEY_RECOVERY_DISMISSED =
  'tinfoil-settings-passkey-recovery-dismissed'
// Persists across sessions: set when the brand-new-user first-time setup
// prompt was dismissed via "Not Now". While set, the prompt is not
// auto-opened on page load so the user isn't pestered on every new tab.
// Cleared automatically when the user signs in as a different user, or
// when they explicitly re-enable cloud sync from settings.
export const SETTINGS_PASSKEY_FIRST_TIME_PROMPT_DISMISSED =
  'tinfoil-settings-passkey-first-time-prompt-dismissed'
// Persists across sessions: set when the user dismisses the
// "Unlock Your Chats" / manual-recovery warning while in a state where there
// is no passkey credential to retry against (e.g. orphan remote data left
// over from a pre-account session). While set, the manual-recovery prompt
// is not auto-opened on page load. Cleared automatically when the user
// successfully recovers a key, signs in as a different user, or explicitly
// re-enables cloud sync from settings.
export const SETTINGS_MANUAL_RECOVERY_DISMISSED =
  'tinfoil-settings-manual-recovery-dismissed'
// Persists across sessions: set when the user dismisses the sidebar
// "your chats aren't being backed up" warning. Cleared automatically when
// the underlying state clears (passkey backup is set up, key is recovered,
// or the user signs in as a different user) so the warning can resurface
// for genuinely new warning conditions later.
export const SETTINGS_BACKUP_WARNING_DISMISSED =
  'tinfoil-settings-backup-warning-dismissed'

// --- sessionStorage: Auth ---------------------------------------------------
export const AUTH_ACCOUNT_RESET_FAILED = 'tinfoil-auth-account-reset-failed'

// --- sessionStorage: Passkey setup failure ---------------------------------
// Tracks whether the user has dismissed the "passkey backup failed" warning
// during the current session so we don't re-prompt on every re-init.
export const SETTINGS_PASSKEY_SETUP_WARNING_DISMISSED =
  'tinfoil-settings-passkey-setup-warning-dismissed'

// --- localStorage: Voice conversations ---------------------------------------
// The voice and pace the user asked the assistant to speak with.
export const VOICE_CHOICE = 'tinfoil-voice-choice'
export const VOICE_ONBOARDING_PREFIX = 'tinfoil-voice-onboarding'

// --- localStorage: User personalization preferences ------------------------
export const USER_PREFS_NICKNAME = 'tinfoil-user-prefs-nickname'
export const USER_PREFS_PROFESSION = 'tinfoil-user-prefs-profession'
export const USER_PREFS_TRAITS = 'tinfoil-user-prefs-traits'
export const USER_PREFS_ADDITIONAL_CONTEXT =
  'tinfoil-user-prefs-additional-context'
export const USER_PREFS_LANGUAGE = 'tinfoil-user-prefs-language'
export const USER_PREFS_PERSONALIZATION_ENABLED =
  'tinfoil-user-prefs-personalization-enabled'
export const USER_PREFS_CUSTOM_PROMPT_ENABLED =
  'tinfoil-user-prefs-custom-prompt-enabled'
export const USER_PREFS_CUSTOM_SYSTEM_PROMPT =
  'tinfoil-user-prefs-custom-system-prompt'
export const USER_PREFS_CUSTOM_PROMPT_PRESETS =
  'tinfoil-user-prefs-custom-prompt-presets'
export const USER_PREFS_FAVORITE_PROMPT_PRESETS =
  'tinfoil-user-prefs-favorite-prompt-presets'
export const USER_PREFS_DEFAULT_PROMPT_PRESET_ID =
  'tinfoil-user-prefs-default-prompt-preset-id'
// Settings of an account without cloud sync and of a signed-out visitor, in
// the chat service's profile format.
export const USER_PREFS_LOCAL_PROFILE = 'tinfoil-user-prefs-local-profile'
export const USER_PREFS_PENDING_PROFILE_MERGE =
  'tinfoil-user-prefs-pending-profile-merge'
export const USER_PREFS_LOCAL_PROFILE_CHANGES =
  'tinfoil-user-prefs-local-profile-changes'
// Set once the local profile needs no upgrade from what older clients
// stored: the chat service upgraded it, it was empty, or it is the cloud
// profile kept on this device when cloud sync was turned off.
export const USER_PREFS_LOCAL_PROFILE_UPGRADED =
  'tinfoil-user-prefs-local-profile-upgraded'
export const USER_PREFS_NATIVE_APP_DISMISSED =
  'tinfoil-user-prefs-native-app-dismissed'

// --- localStorage: Development ---------------------------------------------
export { DEV_ENABLE_DEBUG_LOGS } from '@tinfoil/chat-client/config'

// --- sessionStorage: UI state ----------------------------------------------
export const UI_SIDEBAR_OPEN = 'tinfoil-ui-sidebar-open'
export const UI_SIDEBAR_ACTIVE_TAB = 'tinfoil-ui-sidebar-active-tab'
export const UI_SIDEBAR_PROJECTS_EXPANDED =
  'tinfoil-ui-sidebar-projects-expanded'
export const UI_SIDEBAR_CHAT_HISTORY_EXPANDED =
  'tinfoil-ui-sidebar-chat-history-expanded'
export const UI_SIDEBAR_FAVORITES_EXPANDED =
  'tinfoil-ui-sidebar-favorites-expanded'
export const UI_SIDEBAR_EXPAND_SECTION = 'tinfoil-ui-sidebar-expand-section'
export const UI_EXPAND_PROJECTS_ON_MOUNT = 'tinfoil-ui-expand-projects-on-mount'
export const UI_EXPAND_PROJECT_DOCUMENTS = 'tinfoil-ui-expand-project-documents'

// --- sessionStorage: App updates -------------------------------------------
// The deployment this tab last reloaded to reach, so a tab the reload left on
// an older one does not reload for it again.
export const UPDATE_RELOADED_FOR_DEPLOYMENT =
  'tinfoil-update-reloaded-for-deployment'

// --- sessionStorage: Connectors --------------------------------------------
// The connector sign-ins this tab started, by the state each sign-in page
// returns, with where the user goes once it finishes.
export const CONNECTOR_SIGN_INS = 'tinfoil-connector-sign-ins'

// --- sessionStorage: Sync --------------------------------------------------
export const SYNC_SESSION_CHATS = 'tinfoil-sync-session-chats'
export const SYNC_DELETED_CHATS = 'tinfoil-sync-deleted-chats'
