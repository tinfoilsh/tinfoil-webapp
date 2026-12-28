export const DEFAULT_CHAT_TITLE = 'Untitled'
// The title the harness gives a new chat until it generates one.
export const PLACEHOLDER_CHAT_TITLE = 'New Chat'
export const TEMPORARY_CHAT_TITLE = 'Temporary Chat'
export const GIF_IMAGE_TYPE = 'image/gif'

export const DEFAULT_WEB_FETCH_MAX_CHARS = 50_000
export const NO_WEB_FETCH_CHAR_LIMIT = -1
export const WEB_FETCH_MAX_CHAR_OPTIONS = [
  5_000,
  10_000,
  20_000,
  50_000,
  100_000,
  NO_WEB_FETCH_CHAR_LIMIT,
] as const
export const PROMPT_INJECTION_CHECK_FEATURE = 'promptInjectionCheck'
export const WEB_FETCH_MAX_CHARS_FEATURE = 'webFetchMaxChars'

export function formatWebFetchMaxChars(limit: number): string {
  if (limit === NO_WEB_FETCH_CHAR_LIMIT) return 'No limit'
  if (limit >= 1_000 && limit % 1_000 === 0) {
    return `${limit / 1_000}k characters`
  }
  return `${limit.toLocaleString()} characters`
}
