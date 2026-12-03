import { SETTINGS_CHAT_FONT } from '@/constants/storage-keys'
import { getView, subscribe } from '@/services/harness/runtime'
import { useEffect } from 'react'

// The profile's values for the chat font. public/js/boot.js keeps its own
// copy of the ones it applies before the first paint.
const CHAT_FONTS = [
  'system',
  'serif',
  'book',
  'mono',
  'code',
  'hyperlegible',
  'dyslexic',
] as const

export type ChatFont = (typeof CHAT_FONTS)[number]

export const normalizeChatFont = (
  value: string | null | undefined,
): ChatFont => {
  const font = CHAT_FONTS.find((known) => known === value)
  if (font) {
    return font
  }

  return 'system'
}

const applyChatFont = (font: ChatFont) => {
  document.documentElement.setAttribute('data-chat-font', font)
}

/**
 * Keeps the data-chat-font attribute on <html> in sync with the profile
 * setting loaded from the chat service. Elements using the `font-chat` class
 * pick the font up from CSS (see globals.css), so no per-component state is
 * needed. The font is also kept on the device, where public/js/boot.js
 * applies it before the first paint; until the settings load, that font
 * stays.
 */
export const useChatFontSync = () => {
  useEffect(() => {
    let applied: ChatFont | undefined
    const update = () => {
      const { profile, profileReady } = getView()
      if (!profileReady) return
      const font = normalizeChatFont(profile.chatFont)
      if (font === applied) return
      applied = font
      applyChatFont(font)
      try {
        localStorage.setItem(SETTINGS_CHAT_FONT, font)
      } catch {
        // Storage can be blocked; the next page load starts with the default.
      }
    }
    update()
    return subscribe(update)
  }, [])
}
