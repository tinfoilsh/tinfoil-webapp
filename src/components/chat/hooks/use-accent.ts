import { SETTINGS_ACCENT } from '@/constants/storage-keys'
import { getView, subscribe } from '@/services/harness/runtime'
import { normalizeAccent, type Accent } from '@tinfoil/chat-ui/accent'
import { useEffect } from 'react'

/**
 * Keeps the data-accent attribute on <html> in sync with the profile's
 * accent, which the presets in tailwind.css read. The accent is also kept on
 * the device, where public/js/boot.js applies it before the first paint;
 * until the settings load, that accent stays.
 */
export const useAccentSync = () => {
  useEffect(() => {
    let applied: Accent | undefined
    const update = () => {
      const { profile, profileReady } = getView()
      if (!profileReady) return
      const accent = normalizeAccent(profile.accent)
      if (accent === applied) return
      applied = accent
      document.documentElement.setAttribute('data-accent', accent)
      try {
        localStorage.setItem(SETTINGS_ACCENT, accent)
      } catch {
        // Storage can be blocked; the next page load starts with the default.
      }
    }
    update()
    return subscribe(update)
  }, [])
}
