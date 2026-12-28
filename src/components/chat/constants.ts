import { RECORDING_WAVEFORM_CONSTANTS } from '@tinfoil/chat-ui/recording-waveform'

export const CONSTANTS = {
  PROMPT_LIBRARY_LABEL: 'Prompt library',
  PLUGINS_LABEL: 'Plugins',
  CONNECTORS_ANNOUNCEMENT_KEY: 'has_seen_connectors_announcement',
  BUNKER_ANNOUNCEMENT_KEY: 'has_seen_bunker_announcement',
  MOBILE_BREAKPOINT: 768,
  INPUT_MIN_HEIGHT: '28px',
  // Welcome-screen composer: one comfortable line of text before it grows.
  WELCOME_INPUT_MIN_HEIGHT: '36px',
  CHAT_INPUT_BOTTOM_GAP_PX: 32,
  CHAT_MESSAGE_TOP_GAP_PX: 16,
  CHAT_SCROLL_BUTTON_THRESHOLD_PX: 200,
  // Scroll offsets are fractional while scroll and client heights are whole
  // pixels, so the same position can measure up to a pixel apart.
  CHAT_SCROLL_ROUNDING_PX: 1,
  CHAT_INPUT_FADE_HEIGHT_PX: 80,
  CHAT_INPUT_FADE_SOLID_AT_PX: 72,
  // Shrinkage of the visual viewport relative to the layout viewport above
  // which the on-screen keyboard is open on iOS Safari, exceeding browser
  // toolbar height changes.
  KEYBOARD_INSET_THRESHOLD_PX: 100,
  CHAT_INPUT_KEYBOARD_PADDING_BOTTOM: '0.5rem',
  SINGLE_SIDEBAR_BREAKPOINT: 1024, // Below this width, only one sidebar can be open at a time
  ...RECORDING_WAVEFORM_CONSTANTS,
  VOICE_SILENCE_TIMEOUT_MS: 10_000,
  // Copy button timeout in milliseconds (2 seconds)
  COPY_TIMEOUT_MS: 2000,
  // Gap between a message's overflow menu trigger and the dropdown
  OVERFLOW_MENU_OFFSET_PX: 4,
  // Minimum distance kept between an overflow menu and the viewport edges
  OVERFLOW_MENU_VIEWPORT_MARGIN_PX: 8,
  // Maximum width for table columns in pixels
  TABLE_COLUMN_MAX_WIDTH_PX: 300,
  // Sidebar widths
  CHAT_SIDEBAR_WIDTH_PX: 300,
  CHAT_SIDEBAR_COLLAPSED_WIDTH_PX: 48,
  // Sidebars float this far from the window edges and from the chat.
  SIDEBAR_INSET_PX: 8,
  MOBILE_SIDEBAR_WIDTH: '85vw',
  // Sidebar geometry and the adjacent chat area share one transition.
  SIDEBAR_LAYOUT_TRANSITION_CLASS_NAME:
    'transition-[transform,left,right,box-shadow] duration-200 ease-in-out motion-reduce:transition-none',
  // How long the dimmed "forking" overlay stays up after the fork lands
  // so a fast fork still reads as an action instead of a flicker.
  FORK_OVERLAY_MIN_VISIBLE_MS: 600,
  // Grace period before a hover-opened account menu closes once the pointer
  // leaves it, so brushing past the gap between trigger and panel doesn't
  // dismiss it.
  SIDEBAR_MENU_HOVER_CLOSE_DELAY_MS: 400,
  // How far outside the trigger/panel the pointer may wander before the
  // hover-opened account menu starts its close countdown.
  SIDEBAR_MENU_HOVER_TOLERANCE_PX: 48,
  // Recent chats listed in the search modal before a term is typed.
  SEARCH_RECENT_CHAT_COUNT: 8,
  // The most chats a user can pin to favorites.
  MAX_FAVORITE_CHATS: 100,
  // Separates messages put back into the composer from what it holds.
  RESTORED_MESSAGE_SEPARATOR: '\n\n',
  // Height of a pinned sidebar section header (Projects/Chats). The Chats
  // header offsets by this amount so it stacks below the pinned Projects
  // header while scrolling.
  SIDEBAR_PINNED_HEADER_OFFSET_PX: 44,
  // Vertical gap between floating sidebar section cards (matches mt-2).
  SIDEBAR_SECTION_GAP_PX: 8,
  // Duration of a sidebar section expand/collapse animation (seconds),
  // shared by the Projects and Chats height animations.
  SIDEBAR_SECTION_ANIMATION_S: 0.2,
  // How long the sidebar scrollbar stays hidden while sections animate.
  // Slightly longer than the animation so the scrollbar reappears only
  // once the scroll height has settled, instead of flickering as it
  // changes mid-animation.
  SIDEBAR_SECTION_SCROLLBAR_HIDE_MS: 300,
  // While Chats is open, an open Favorites or Projects list scrolls within
  // this height, so the chat list keeps the rest of the sidebar.
  SIDEBAR_SECTION_BESIDE_CHATS_MAX_HEIGHT: '25dvh',
  // The least height an open Chats section keeps: its header, notes, and a
  // few chats. Past it the whole sidebar scrolls instead.
  SIDEBAR_CHATS_SECTION_MIN_HEIGHT_PX: 280,
  SETTINGS_SIDEBAR_WIDTH_PX: 345,
  VERIFIER_SIDEBAR_WIDTH_PX: 345,
  // The verification panel retries a failed verification, each wait longer
  // than the last by the backoff factor.
  VERIFICATION_MAX_RETRIES: 5,
  VERIFICATION_RETRY_DELAY_MS: 2000,
  VERIFICATION_RETRY_BACKOFF_FACTOR: 1.5,
  ASK_SIDEBAR_WIDTH_PX: 420,
  ARTIFACT_SIDEBAR_WIDTH_PX: 420,
  BUNKER_PANEL_WIDTH_PX: 480,
  ARTIFACT_SIDEBAR_MIN_WIDTH_PX: 360,
  ARTIFACT_SIDEBAR_MAX_WIDTH_PX: 840,
  ARTIFACT_SIDEBAR_RESIZE_STEP_PX: 40,
  // How long a reply must have streamed before the push-notification offer
  // appears above the input area
  NOTIFY_BANNER_DELAY_MS: 5000,
  // How long the "you'll be notified" confirmation stays before auto-hiding
  NOTIFY_BANNER_CONFIRMATION_MS: 4000,
  // Duration of the notification offer's appear/disappear animation (seconds)
  NOTIFY_BANNER_ANIMATION_S: 0.2,
  // How far the notification offer tucks under the chat input, at least the
  // input's largest corner radius so the input's rounded corners sit on it.
  NOTIFY_BANNER_OVERLAP_PX: 20,
  // Base document title used when no chat title is meaningful
  BASE_DOCUMENT_TITLE: 'Tinfoil Chat',
  // Row bounds for the in-place message edit textarea
  EDIT_TEXTAREA_MIN_ROWS: 3,
  EDIT_TEXTAREA_MAX_ROWS: 10,
} as const
