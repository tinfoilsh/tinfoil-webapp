import type { BrowserAction } from '@tinfoil/chat-client/types'
import { BrowserError } from './errors'
import { webURL } from './schema'

export const SEARCH_ENGINES = {
  DuckDuckGo: 'https://duckduckgo.com/',
  Brave: 'https://search.brave.com/search',
  Google: 'https://www.google.com/search',
  Bing: 'https://www.bing.com/search',
} as const
export type SearchEngine = keyof typeof SEARCH_ENGINES
export const DEFAULT_SEARCH_ENGINE: SearchEngine = 'DuckDuckGo'

// A destination interpreted by the extension, never passed to Chrome.
export const SEARCH_DESTINATION = 'search:'

export function openURL(action: BrowserAction, engine: SearchEngine): string {
  if (action.url !== SEARCH_DESTINATION) return webURL(action.url ?? '')
  const query = action.text?.trim()
  if (!query)
    throw new BrowserError(
      'EMPTY_SEARCH',
      'Provide search terms in the text field.',
    )
  const url = new URL(SEARCH_ENGINES[engine])
  url.searchParams.set('q', query)
  return url.href
}
