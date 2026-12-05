import { normalizeAccent } from '@tinfoil/chat-ui/accent'
import { useLayoutEffect, useSyncExternalStore } from 'react'
import { chosenAccent, useSetting } from '../settings'
import { ACCENT_CACHE_KEY } from './accent-cache'

const DARK_SCHEME = '(prefers-color-scheme: dark)'

function subscribe(changed: () => void) {
  const media = matchMedia(DARK_SCHEME)
  media.addEventListener('change', changed)
  return () => media.removeEventListener('change', changed)
}

// Whether the browser's color scheme is dark, which the page follows. The
// theme is named on the document both ways the web app's styles and
// components read it.
export function useDarkMode(): boolean {
  const dark = useSyncExternalStore(
    subscribe,
    () => matchMedia(DARK_SCHEME).matches,
  )
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  }, [dark])
  return dark
}

// The accent the user chose, which the page follows as it changes on any
// page of the extension. The web app's styles read it from the document.
export function useAccent() {
  const [accent] = useSetting(chosenAccent)
  useLayoutEffect(() => {
    if (accent === undefined) return
    const chosen = normalizeAccent(accent)
    document.documentElement.dataset.accent = chosen
    try {
      localStorage.setItem(ACCENT_CACHE_KEY, chosen)
    } catch {
      // Storage can be blocked; the next page opens in the default first.
    }
  }, [accent])
}
