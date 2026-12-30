import { expect, test } from '@playwright/test'
import { previewPage } from './preview-page'

test('voice cards reflow before their descriptions wrap', async ({ page }) => {
  await previewPage(
    page,
    `
    import { createRoot } from 'react-dom/client'
    import { VoiceSettings } from '@/components/chat/voice-setup'
    const voices = [
      ['Reed', 'Neutral', 'male'],
      ['Iris', 'Neutral', 'female'],
      ['Miles', 'Casual', 'male'],
      ['Cleo', 'Casual', 'female'],
      ['Sunny', 'Cheerful', 'female'],
    ].map(([name, style, gender]) => ({ id: name, name, style, gender, language: 'English' }))
    const catalog = { voices, minSpeed: 0.8, maxSpeed: 1.6, speedStep: 0.01 }
    const choice = { voice: voices[0].id, speed: 1.2 }
    createRoot(document.querySelector('main')).render(
      <div className="font-aeonik">
        <VoiceSettings selection={{ catalog, choice, preset: voices[0] }} />
      </div>
    )
  `,
  )

  const panel = page.getByRole('region', { name: 'Voice conversations' })
  await panel.evaluate(async () => {
    for (const [family, file, weight] of [
      ['aeonik', 'aeonik-regular', '400'],
      ['aeonik', 'aeonik-bold', '700'],
      ['aeonikFono', 'aeonikfono-regular', '400'],
    ]) {
      const face = new FontFace(family, `url(/fonts/${file}.woff2)`, { weight })
      document.fonts.add(await face.load())
    }
    await document.fonts.ready
  })

  for (const [width, columns] of [
    [622, 5],
    [586, 4],
    [270, 2],
    [204, 1],
  ]) {
    const layout = await panel.evaluate((el, size) => {
      el.style.width = `${size}px`
      const cards = Array.from(el.querySelectorAll('fieldset label'))
      return cards.map((card) => {
        const description = card.lastElementChild!
        return {
          left: card.getBoundingClientRect().left,
          fits:
            description.clientHeight <=
              parseFloat(getComputedStyle(description).lineHeight) &&
            card.scrollWidth <= card.clientWidth,
        }
      })
    }, width)
    expect(new Set(layout.map((card) => card.left)).size).toBe(columns)
    expect(
      layout.every((card) => card.fits),
      `panel width ${width}px`,
    ).toBe(true)
  }
})
