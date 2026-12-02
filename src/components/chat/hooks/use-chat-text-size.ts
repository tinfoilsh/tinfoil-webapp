import { SETTINGS_CHAT_TEXT_SIZE } from '@/constants/storage-keys'
import { useEffect, useSyncExternalStore } from 'react'

// The sizes the conversation's text can be shown at, smallest first.
// globals.css holds the factor each one scales the text by, and
// `sampleClass` draws its sample in settings at that share of the base size.
export const CHAT_TEXT_SIZES = [
  { id: 'small', label: 'Small', sampleClass: 'text-sm' },
  { id: 'default', label: 'Default', sampleClass: 'text-base' },
  { id: 'large', label: 'Large', sampleClass: 'text-lg' },
  { id: 'x-large', label: 'Extra large', sampleClass: 'text-xl' },
  { id: 'xx-large', label: 'Largest', sampleClass: 'text-2xl' },
] as const
type ChatTextSize = (typeof CHAT_TEXT_SIZES)[number]['id']
const DEFAULT_CHAT_TEXT_SIZE: ChatTextSize = 'default'
const CHAT_TEXT_SIZE_ATTRIBUTE = 'data-chat-text-size'
const CHAT_TEXT_SIZE_CHANGED_EVENT = 'chatTextSizeChanged'

// The size saved on this device, or the default for one this client does not
// offer.
function savedChatTextSize(): ChatTextSize {
  try {
    const saved = localStorage.getItem(SETTINGS_CHAT_TEXT_SIZE)
    return (
      CHAT_TEXT_SIZES.find((size) => size.id === saved)?.id ??
      DEFAULT_CHAT_TEXT_SIZE
    )
  } catch {
    return DEFAULT_CHAT_TEXT_SIZE
  }
}

const defaultChatTextSize = () => DEFAULT_CHAT_TEXT_SIZE

export function setChatTextSize(size: ChatTextSize): void {
  try {
    localStorage.setItem(SETTINGS_CHAT_TEXT_SIZE, size)
    window.dispatchEvent(new Event(CHAT_TEXT_SIZE_CHANGED_EVENT))
  } catch {
    // Storage can be blocked; the size then stays as it is.
  }
}

// Sets the data-chat-text-size attribute on <html> to the size saved on this
// device. The default size has no attribute.
function applyChatTextSize() {
  const size = savedChatTextSize()
  if (size === DEFAULT_CHAT_TEXT_SIZE) {
    document.documentElement.removeAttribute(CHAT_TEXT_SIZE_ATTRIBUTE)
  } else {
    document.documentElement.setAttribute(CHAT_TEXT_SIZE_ATTRIBUTE, size)
  }
}

// Tells the listener when the size changes, in this tab or another. The new
// size is applied to the page first, so a listener that measures text sees
// it whichever listener was added first.
export function subscribeToChatTextSize(listener: () => void): () => void {
  const changed = () => {
    applyChatTextSize()
    listener()
  }
  const storage = (change: StorageEvent) => {
    if (change.key === SETTINGS_CHAT_TEXT_SIZE || change.key === null) {
      changed()
    }
  }
  window.addEventListener(CHAT_TEXT_SIZE_CHANGED_EVENT, changed)
  window.addEventListener('storage', storage)
  return () => {
    window.removeEventListener(CHAT_TEXT_SIZE_CHANGED_EVENT, changed)
    window.removeEventListener('storage', storage)
  }
}

export function useChatTextSize(): ChatTextSize {
  return useSyncExternalStore(
    subscribeToChatTextSize,
    savedChatTextSize,
    defaultChatTextSize,
  )
}

/**
 * Keeps the data-chat-text-size attribute on <html> in sync with the size
 * saved on this device, which public/js/boot.js applies before the first
 * paint. The default size has no attribute. Elements using the `font-chat`
 * class scale their text from it in CSS (see globals.css), so no
 * per-component state is needed.
 */
export const useChatTextSizeSync = () => {
  useEffect(() => {
    applyChatTextSize()
    return subscribeToChatTextSize(() => {})
  }, [])
}
