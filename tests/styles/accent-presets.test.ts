import { SPEAKER_SHADES } from '@/services/harness/voice-speakers'
import { ACCENTS } from '@tinfoil/chat-ui/accent'
import { Window } from 'happy-dom'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { beforeAll, describe, expect, it } from 'vitest'

// WCAG AA for normal text.
const MIN_TEXT_CONTRAST = 4.5
const THEMES = ['light', 'dark'] as const
const SURFACES = ['--surface-canvas', '--surface-raised', '--surface-muted']
// The hues from green to blue; a gray keeps one of them at a low saturation.
const GREEN_TO_BLUE_HUES = [150, 230]

let css: string

beforeAll(async () => {
  const stylesheetPath = resolve('src/styles/tailwind.css')
  const result = await postcss([
    tailwindcss(resolve('tailwind.config.js')),
  ]).process(await readFile(stylesheetPath, 'utf8'), { from: stylesheetPath })
  css = result.css
})

// The page's color tokens, as "H S% L%" triples, with the theme and accent
// named on <html> the way the app names them, and a speaker's shade as the
// app names it on a bubble.
async function tokens(
  theme: (typeof THEMES)[number],
  accent?: string,
  speakerShade?: string,
) {
  const browserWindow = new Window()
  try {
    const style = browserWindow.document.createElement('style')
    style.textContent = css
    browserWindow.document.head.append(style)
    const html = browserWindow.document.documentElement
    html.setAttribute('data-theme', theme)
    if (theme === 'dark') html.classList.add('dark')
    if (accent) html.setAttribute('data-accent', accent)
    if (speakerShade) html.setAttribute('data-speaker-shade', speakerShade)
    const computed = browserWindow.getComputedStyle(html)
    const read = (name: string) => computed.getPropertyValue(name).trim()
    return {
      primary: read('--primary'),
      foreground: read('--primary-foreground'),
      hover: read('--primary-hover'),
      active: read('--primary-active'),
      highlight: read('--highlight'),
      shade: read('--speaker-shade'),
      shadeText: read('--color-brand-dark'),
      surfaces: SURFACES.map(read),
    }
  } finally {
    await browserWindow.happyDOM.close()
  }
}

function luminance(hsl: string): number {
  const [h, s, l] = hsl.match(/[\d.]+/g)!.map(Number)
  const chroma = (1 - Math.abs((2 * l) / 100 - 1)) * (s / 100)
  const channel = (n: number) => {
    const k = (n + h / 30) % 12
    const value =
      l / 100 - (chroma / 2) * Math.max(-1, Math.min(k - 3, 9 - k, 1))
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(0) + 0.7152 * channel(8) + 0.0722 * channel(4)
}

function contrast(a: string, b: string): number {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (lighter + 0.05) / (darker + 0.05)
}

describe('speaker shades', () => {
  it('are the same in both themes', async () => {
    const [light, dark] = await Promise.all(
      THEMES.map((theme) =>
        Promise.all(
          SPEAKER_SHADES.map(
            async (name) => (await tokens(theme, undefined, name)).shade,
          ),
        ),
      ),
    )

    expect(light.every(Boolean)).toBe(true)
    expect(dark).toEqual(light)
  })
})

describe.each(THEMES)('accent presets in the %s theme', (theme) => {
  it.each(ACCENTS.map(({ id }) => id))(
    'keeps %s readable on its buttons and as accent text on every surface',
    async (accent) => {
      const { primary, foreground, hover, active, highlight, surfaces } =
        await tokens(theme, accent)

      for (const fill of [primary, hover, active])
        expect(contrast(foreground, fill)).toBeGreaterThanOrEqual(
          MIN_TEXT_CONTRAST,
        )
      for (const surface of surfaces)
        expect(contrast(highlight, surface)).toBeGreaterThanOrEqual(
          MIN_TEXT_CONTRAST,
        )
    },
  )

  it('keeps the text on every speaker shade readable, and the shades apart and between green and blue', async () => {
    const shades = await Promise.all(
      SPEAKER_SHADES.map((name) => tokens(theme, undefined, name)),
    )

    for (const { shade, shadeText } of shades) {
      expect(contrast(shadeText, shade)).toBeGreaterThanOrEqual(
        MIN_TEXT_CONTRAST,
      )
      const hue = Number(shade.match(/[\d.]+/)![0])
      expect(hue).toBeGreaterThanOrEqual(GREEN_TO_BLUE_HUES[0])
      expect(hue).toBeLessThanOrEqual(GREEN_TO_BLUE_HUES[1])
    }
    expect(new Set(shades.map(({ shade }) => shade)).size).toBe(
      SPEAKER_SHADES.length,
    )
  })

  it('gives every preset buttons of their own color, and a page without one the teal preset', async () => {
    const chosen = await Promise.all(ACCENTS.map(({ id }) => tokens(theme, id)))

    expect(new Set(chosen.map(({ primary }) => primary)).size).toBe(
      ACCENTS.length,
    )
    expect(await tokens(theme)).toEqual(await tokens(theme, 'teal'))
  })
})
