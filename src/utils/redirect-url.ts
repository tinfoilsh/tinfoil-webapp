const PLACEHOLDER_ORIGIN = 'https://placeholder.invalid'
const CONTROL_CHAR_PATTERN = /[\x00-\x1f\x7f]/
const DEFAULT_REDIRECT_URL = '/'
const REDIRECT_PARAMS = [
  'redirect_url',
  'sign_in_force_redirect_url',
  'sign_up_force_redirect_url',
  'sign_in_fallback_redirect_url',
  'sign_up_fallback_redirect_url',
]

/**
 * Only allow same-origin relative paths as post-auth redirect targets:
 * must start with a single '/', and must not contain backslashes, which
 * some URL parsers treat as path separators (enabling open redirects
 * like `/\evil.com`).
 */
export function sanitizeRelativeRedirect(value: unknown): string | null {
  if (typeof value !== 'string') return null
  if (!value.startsWith('/')) return null
  if (value.startsWith('//')) return null
  if (value.includes('\\')) return null
  if (CONTROL_CHAR_PATTERN.test(value)) return null
  try {
    const url = new URL(value, PLACEHOLDER_ORIGIN)
    if (url.origin !== PLACEHOLDER_ORIGIN || url.pathname.startsWith('//')) {
      return null
    }
    // Clerk puts both URLs in the SSO request body. Fragments can contain
    // prompts or share keys, and a nested redirect can carry either again.
    for (const key of [MESSAGE_QUERY_PARAM, ...REDIRECT_PARAMS]) {
      if (url.searchParams.has(key)) url.searchParams.delete(key)
    }
    return url.pathname + url.search
  } catch {
    return null
  }
}

export const MESSAGE_QUERY_PARAM = 'q'
export const MESSAGE_HASH_PREFIX = '#send='

export function extractMessageMarkers(url: URL) {
  const query = url.searchParams.get(MESSAGE_QUERY_PARAM)
  const hash = url.hash.startsWith(MESSAGE_HASH_PREFIX) ? url.hash : ''
  if (query !== null) url.searchParams.delete(MESSAGE_QUERY_PARAM)
  if (hash) url.hash = ''
  return { query, hash }
}

// Clerk can also read redirect parameters directly from the browser URL.
export function sanitizeRedirectParams(params: URLSearchParams) {
  for (const key of REDIRECT_PARAMS) {
    const values = params.getAll(key)
    if (!values.length) continue
    const safe =
      values.length === 1 ? sanitizeRelativeRedirect(values[0]) : null
    if (!safe) params.delete(key)
    else if (safe !== values[0]) params.set(key, safe)
  }
}

/**
 * Removes the `?q=` and `#send=` prefill markers from a relative path. Those
 * carry message text, so they must not be forwarded through sign-in links or
 * any other URL that leaves the page.
 */
export function stripMessageMarkers(relativePath: string): string {
  const url = new URL(relativePath, PLACEHOLDER_ORIGIN)
  extractMessageMarkers(url)
  return url.pathname + url.search + url.hash
}

/**
 * Builds the `redirect_url` value for sign-in and sign-up links so the user
 * returns to their current page after authenticating, minus any prefilled
 * message.
 */
export function postAuthRedirectTarget(asPath: string): string {
  return encodeURIComponent(
    sanitizeRelativeRedirect(asPath) ?? DEFAULT_REDIRECT_URL,
  )
}
