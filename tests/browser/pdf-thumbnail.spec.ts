import { expect, test } from '@playwright/test'
import { previewPage } from './preview-page'

test('the composer shows the top of the first PDF page and still opens the document', async ({
  page,
}) => {
  await page.setContent(`
    <style>@page { margin: 0 } body { margin: 0 }</style>
    <div style="height: 25vh; background: lime; break-after: page"></div>
    <div style="height: 25vh; background: red"></div>`)
  const buffer = await page.pdf({ printBackground: true })
  await previewPage(
    page,
    `
    import { createRoot } from 'react-dom/client'
    import { ComposerFilePreview } from './src/components/chat/components/composer-file-preview'
    const root = createRoot(document.querySelector('main'))
    root.render(<input type="file" onChange={event => {
      const file = event.target.files[0]
      root.render(<div className="w-32">
        <ComposerFilePreview doc={{name: file.name, pdf: file, content: 'Extracted report'}} />
      </div>)
    }} />)
  `,
  )
  const worker = page.waitForEvent('worker')
  await page.locator('input').setInputFiles({
    name: 'report.pdf',
    mimeType: 'application/pdf',
    buffer,
  })
  const preview = page.getByRole('button', { name: 'Preview report.pdf' })
  const canvas = preview.locator('canvas')
  await expect(canvas).toBeVisible()
  expect(new URL((await worker).url()).origin).toBe(new URL(page.url()).origin)
  expect(
    await canvas.evaluate((element: HTMLCanvasElement) => {
      const context = element.getContext('2d')!
      return [
        [0.1, 0.1],
        [0.9, 0.1],
        [0.1, 0.9],
      ].map(([x, y]) =>
        Array.from(
          context.getImageData(element.width * x, element.height * y, 1, 1)
            .data,
        ),
      )
    }),
  ).toEqual([
    [0, 255, 0, 255],
    [0, 255, 0, 255],
    [255, 255, 255, 255],
  ])
  await preview.click()
  await expect(page.getByRole('dialog')).toContainText('Extracted report')
})
