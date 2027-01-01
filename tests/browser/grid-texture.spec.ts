import { expect, test } from '@playwright/test'
import { previewPage } from './preview-page'

test('only the tinted welcome grid follows the accent in both themes', async ({
  page,
}) => {
  await previewPage(
    page,
    `
      import { createRoot } from 'react-dom/client'
      import { GridTexture } from './src/components/ui/grid-texture'
      const stage = { position: 'relative', height: 64 }
      createRoot(document.querySelector('main')!).render(
        <>
          <section style={stage}><GridTexture /></section>
          <section style={stage}><GridTexture tinted /></section>
        </>,
      )
    `,
  )

  const normal = page.locator('section').first()
  const temporary = page.locator('section').last()
  const accent = (value: string) =>
    page.evaluate((choice) => {
      document.documentElement.dataset.accent = choice
    }, value)

  for (const dark of [false, true]) {
    await page.evaluate((enabled) => {
      document.documentElement.classList.toggle('dark', enabled)
    }, dark)
    await accent('teal')
    const neutral = await normal.screenshot()
    const teal = await temporary.screenshot()
    await accent('twilight')
    expect(await normal.screenshot()).toEqual(neutral)
    expect(await temporary.screenshot()).not.toEqual(teal)
    await accent('teal')
    expect(await temporary.screenshot()).toEqual(teal)
  }
})
