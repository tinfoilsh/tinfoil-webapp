import { useAccentSync } from '@/components/chat/hooks/use-accent'
import { useChatFontSync } from '@/components/chat/hooks/use-chat-font'
import {
  CHAT_TEXT_SIZES,
  useChatTextSizeSync,
} from '@/components/chat/hooks/use-chat-text-size'
import { useUIState } from '@/components/chat/hooks/use-ui-state'
import {
  SETTINGS_ACCENT,
  SETTINGS_CHAT_FONT,
  SETTINGS_CHAT_TEXT_SIZE,
  SETTINGS_THEME,
  SETTINGS_THEME_MODE,
} from '@/constants/storage-keys'
import { getView, publish } from '@/services/harness/runtime'
import { act, renderHook } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Runs public/js/boot.js as a page load with these saved settings does, and
// answers the attributes it sets on <html>.
function bootAttributes(
  saved: Record<string, string>,
  page = document.implementation.createHTMLDocument(),
  prefersDark = false,
) {
  runInNewContext(
    readFileSync(resolve(process.cwd(), 'public/js/boot.js'), 'utf8'),
    {
      localStorage: { getItem: (key: string) => saved[key] ?? null },
      document: page,
      window: {
        matchMedia: () => ({ matches: prefersDark }),
        innerHeight: 800,
      },
    },
  )
  return new Map(
    Array.from(page.documentElement.attributes)
      .filter(({ name }) => name.startsWith('data-'))
      .map(({ name, value }) => [name, value]),
  )
}

beforeEach(() => {
  document.documentElement.removeAttribute('data-accent')
  document.documentElement.removeAttribute('data-chat-font')
  document.documentElement.removeAttribute('data-chat-text-size')
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.classList.remove('dark')
})

describe('the theme', () => {
  it.each([
    { mode: 'dark', legacy: '', prefersDark: false, expected: 'dark' },
    { mode: 'sepia', legacy: 'dark', prefersDark: false, expected: 'dark' },
    { mode: 'sepia', legacy: '', prefersDark: true, expected: 'dark' },
  ])(
    'paints $expected with saved mode "$mode", legacy theme "$legacy", and device dark mode $prefersDark',
    ({ mode, legacy, prefersDark, expected }) => {
      const page = document.implementation.createHTMLDocument()
      const scheme = page.createElement('meta')
      scheme.name = 'color-scheme'
      scheme.content = 'light dark'
      page.head.append(scheme)

      const attributes = bootAttributes(
        { [SETTINGS_THEME_MODE]: mode, [SETTINGS_THEME]: legacy },
        page,
        prefersDark,
      )

      expect(scheme.content).toBe(expected)
      expect(attributes.get('data-theme')).toBe(expected)
    },
  )

  it('stays the one this device saved until the settings load', () => {
    localStorage.setItem(SETTINGS_THEME_MODE, 'dark')
    publish({ profile: {}, profileReady: false })

    const { result } = renderHook(() => useUIState())

    expect(result.current.themeMode).toBe('dark')
    expect(result.current.isDarkMode).toBe(true)
    expect(document.documentElement).toHaveClass('dark')

    act(() => publish({ profile: { themeMode: 'light' }, profileReady: true }))

    expect(result.current.themeMode).toBe('light')
    expect(result.current.isDarkMode).toBe(false)
    expect(document.documentElement).not.toHaveClass('dark')
    expect(localStorage.getItem(SETTINGS_THEME_MODE)).toBe('light')
  })

  it('is the system theme for a mode this client does not know, which the settings keep', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as MediaQueryList)
    localStorage.setItem(SETTINGS_THEME_MODE, 'light')
    publish({ profile: {}, profileReady: false })

    const { result } = renderHook(() => useUIState())
    expect(result.current.themeMode).toBe('light')

    act(() => publish({ profile: { themeMode: 'sepia' }, profileReady: true }))

    expect(result.current.themeMode).toBe('system')
    expect(result.current.isDarkMode).toBe(true)
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
    expect(localStorage.getItem(SETTINGS_THEME_MODE)).toBe('system')
    expect(getView().profile).toEqual({ themeMode: 'sepia' })
  })
})

describe('the chat font', () => {
  it.each(['serif', 'book', 'mono', 'code', 'hyperlegible', 'dyslexic'])(
    'is applied from this device before the first paint (%s)',
    (font) => {
      const attributes = bootAttributes({
        [SETTINGS_CHAT_FONT]: font,
      })

      expect(attributes.get('data-chat-font')).toBe(font)
    },
  )

  it('is left to the system font before the first paint for a font this client does not know', () => {
    const attributes = bootAttributes({
      [SETTINGS_CHAT_FONT]: 'comic',
    })

    expect(attributes.get('data-theme')).toBe('light')
    expect(attributes.has('data-chat-font')).toBe(false)
  })

  it('stays the one this device saved until the settings load, then is saved', () => {
    document.documentElement.setAttribute('data-chat-font', 'dyslexic')
    publish({ profile: {}, profileReady: false })

    renderHook(() => useChatFontSync())
    expect(document.documentElement).toHaveAttribute(
      'data-chat-font',
      'dyslexic',
    )

    act(() => publish({ profile: { chatFont: 'serif' }, profileReady: true }))

    expect(document.documentElement).toHaveAttribute('data-chat-font', 'serif')
    expect(localStorage.getItem(SETTINGS_CHAT_FONT)).toBe('serif')
  })

  it('is the system font for a font this client does not know, which the settings keep', () => {
    publish({ profile: { chatFont: 'serif' }, profileReady: true })
    renderHook(() => useChatFontSync())
    expect(document.documentElement).toHaveAttribute('data-chat-font', 'serif')

    act(() => publish({ profile: { chatFont: 'comic' }, profileReady: true }))

    expect(document.documentElement).toHaveAttribute('data-chat-font', 'system')
    expect(localStorage.getItem(SETTINGS_CHAT_FONT)).toBe('system')
    expect(getView().profile).toEqual({ chatFont: 'comic' })
  })
})

describe('the accent', () => {
  it.each(['blue', 'oak', 'twilight', 'neutral'])(
    'is applied from this device before the first paint (%s)',
    (accent) => {
      const attributes = bootAttributes({ [SETTINGS_ACCENT]: accent })

      expect(attributes.get('data-accent')).toBe(accent)
    },
  )

  it.each(['teal', 'orange'])(
    'leaves the page teal before the first paint for a saved "%s"',
    (accent) => {
      const attributes = bootAttributes({
        [SETTINGS_CHAT_FONT]: 'serif',
        [SETTINGS_ACCENT]: accent,
      })

      expect([...attributes.keys()].sort()).toEqual([
        'data-chat-font',
        'data-theme',
      ])
    },
  )

  it('stays the one this device saved until the settings load, then is saved', () => {
    document.documentElement.setAttribute('data-accent', 'neutral')
    publish({ profile: {}, profileReady: false })

    renderHook(() => useAccentSync())
    expect(document.documentElement).toHaveAttribute('data-accent', 'neutral')

    act(() => publish({ profile: { accent: 'oak' }, profileReady: true }))

    expect(document.documentElement).toHaveAttribute('data-accent', 'oak')
    expect(localStorage.getItem(SETTINGS_ACCENT)).toBe('oak')
  })

  it('is teal for an accent this client does not know, which the settings keep', () => {
    publish({ profile: { accent: 'oak' }, profileReady: true })
    renderHook(() => useAccentSync())
    expect(document.documentElement).toHaveAttribute('data-accent', 'oak')

    act(() => publish({ profile: { accent: 'orange' }, profileReady: true }))

    expect(document.documentElement).toHaveAttribute('data-accent', 'teal')
    expect(localStorage.getItem(SETTINGS_ACCENT)).toBe('teal')
    expect(getView().profile).toEqual({ accent: 'orange' })
  })
})

describe('the conversation text size', () => {
  it.each(CHAT_TEXT_SIZES.map(({ id }) => id).filter((id) => id !== 'default'))(
    'is applied from this device before the first paint (%s)',
    (size) => {
      const attributes = bootAttributes({ [SETTINGS_CHAT_TEXT_SIZE]: size })

      expect(attributes.get('data-chat-text-size')).toBe(size)
    },
  )

  it.each(['default', 'huge'])(
    'leaves the page at the default size before the first paint for a saved "%s"',
    (size) => {
      const attributes = bootAttributes({
        [SETTINGS_CHAT_FONT]: 'serif',
        [SETTINGS_CHAT_TEXT_SIZE]: size,
      })

      expect([...attributes.keys()].sort()).toEqual([
        'data-chat-font',
        'data-theme',
      ])
    },
  )

  it('is applied when the app loads, and again when another tab changes it', () => {
    localStorage.setItem(SETTINGS_CHAT_TEXT_SIZE, 'large')

    renderHook(() => useChatTextSizeSync())
    expect(document.documentElement).toHaveAttribute(
      'data-chat-text-size',
      'large',
    )

    localStorage.setItem(SETTINGS_CHAT_TEXT_SIZE, 'xx-large')
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: SETTINGS_CHAT_TEXT_SIZE }),
      )
    })

    expect(document.documentElement).toHaveAttribute(
      'data-chat-text-size',
      'xx-large',
    )
  })

  it('is the default size for a saved size this client does not know', () => {
    document.documentElement.setAttribute('data-chat-text-size', 'large')
    localStorage.setItem(SETTINGS_CHAT_TEXT_SIZE, 'huge')

    renderHook(() => useChatTextSizeSync())

    expect(document.documentElement).not.toHaveAttribute('data-chat-text-size')
  })
})
