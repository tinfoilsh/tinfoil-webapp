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
    // The portrait sits inside a square image element. Measure the painted
    // rectangle to catch stretching, cropping and off-center placement.
    const portrait = pictures.nth(2)
    const edge = column.width - 2
    expect((await portrait.boundingBox())!.height).toBeCloseTo(edge, 1)
    const png = await portrait.screenshot({ scale: 'css' })
    const margins = await page.evaluate(async (data) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(image, 0, -Math.floor(image.naturalHeight / 2))
      const row = ctx.getImageData(0, 0, canvas.width, 1).data
      const navy = (value: number, i: number) => i % 4 === 0 && value < 128
      return [
        row.findIndex(navy) / 4,
        canvas.width - 1 - row.findLastIndex(navy) / 4,
      ]
    }, png.toString('base64'))
    const expectedMargin = (edge - edge / 10) / 2
    for (const margin of margins) {
      expect(Math.abs(margin - expectedMargin)).toBeLessThan(1)
    }
  }
  expect(await page.title()).toBe('')
  await page.getByRole('button', { name: 'Open Landscape' }).click()
  await expect(page).toHaveTitle('Landscape')
})
