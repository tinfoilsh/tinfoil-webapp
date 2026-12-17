import { extractMessageMarkers, sanitizeRedirectParams } from './redirect-url'

const CHAT_PATH = /^\/(?:$|newchat\/?$|(?:chat|project)(?:\/|$))/
const AUTH_PATH = /^\/(?:signin|signup|sso-callback)\/?$/

let initialMessage:
  { href: string; query: string | null; hash: string } | undefined

export function prepareInitialUrl() {
  const url = new URL(window.location.href)
  const { query, hash } = extractMessageMarkers(url)
  sanitizeRedirectParams(url.searchParams)
  if (AUTH_PATH.test(url.pathname)) url.hash = ''
  if (url.href !== window.location.href) {
    window.history.replaceState(window.history.state, '', url.href)
  }

  // Only the original chat can claim the message. Never persist it across
  // reloads, sign-in round trips, or navigations to another conversation.
  initialMessage =
    (query || hash) && CHAT_PATH.test(url.pathname)
      ? { href: url.href, query, hash }
      : undefined
}

export function takeInitialMessage() {
  const message = initialMessage
  initialMessage = undefined
  return message
}
