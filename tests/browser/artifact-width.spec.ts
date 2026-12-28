import { expect, test } from '@playwright/test'
import { previewPage } from './preview-page'

test('pictures fill the chat column at their own aspect ratio as it resizes', async ({
  page,
}) => {
  await previewPage(
    page,
    `
    import { createRoot } from 'react-dom/client'
    import { widget as artifact, OPEN_ARTIFACT_PREVIEW_EVENT } from './src/components/chat/genui/widgets/ArtifactPreview'
    import { widget as image } from './src/components/chat/genui/widgets/Image'

    const picture = (title, size) => artifact.render({
      title,
      source: { type: 'svg', svg: '<svg viewBox="0 0 ' + size + '"><rect width="100%" height="100%" fill="navy"/></svg>' },
    }, { isStreaming: true })
    const canvas = document.createElement('canvas')
    canvas.width = 300
    canvas.height = 200
    window.addEventListener(OPEN_ARTIFACT_PREVIEW_EVENT, event => {
      document.title = event.detail.artifact.title
    })
    createRoot(document.querySelector('main')).render(<>
      <div id="column" />
      {picture('Landscape', '1200 800')}
      {picture('Square', '320 320')}
      {picture('Portrait', '100 1000')}
      {image.render({ images: [{ url: canvas.toDataURL(), alt: 'Photo' }] }, {})}
    </>)
    `,
  )
  const pictures = page.locator('img[alt="SVG preview"]')
  const photo = page.getByRole('img', { name: 'Photo' })
  await expect(pictures).toHaveCount(3)
  await photo.scrollIntoViewIfNeeded()
  await expect(photo).toHaveJSProperty('naturalWidth', 300)
  for (const picture of await pictures.all()) {
    await expect(picture).toHaveJSProperty('complete', true)
  }
  for (const width of [1200, 375]) {
    await page.setViewportSize({ width, height: 800 })
    const column = (await page.locator('#column').boundingBox())!
    for (const [image, ratio] of [
      [pictures.nth(0), 3 / 2],
      [pictures.nth(1), 1],
      [photo, 3 / 2],
    ] as const) {
      const box = (await image.boundingBox())!
      expect(box.x).toBe(column.x + 1)
      expect(box.width).toBe(column.width - 2)
      expect(Math.abs(box.height - box.width / ratio)).toBeLessThan(1)
    }
    expect((await pictures.nth(2).boundingBox())!.height).toBeLessThanOrEqual(
      column.width,
    )
  }
  expect(await page.title()).toBe('')
  await page.getByRole('button', { name: 'Open Landscape' }).click()
  await expect(page).toHaveTitle('Landscape')
})
