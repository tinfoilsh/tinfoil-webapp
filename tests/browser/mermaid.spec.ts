import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { previewPage } from './preview-page'

const diagram = `flowchart TD
  Start --> Receive --> Process
  Process --> Approve --> Publish
  Process --> Reject --> Revise
  Publish --> Finish
  Revise --> Finish`

test('a diagram fits inline, follows the chat theme and exports the displayed image and source', async ({
  page,
}) => {
  await previewPage(
    page,
    `
    import { createRoot } from 'react-dom/client'
    import { MermaidDiagram } from './src/components/preview/mermaid-diagram'
    const root = createRoot(document.querySelector('main'))
    function render(dark) {
      document.documentElement.classList.toggle('dark', dark)
      root.render(<>
        <button onClick={() => render(!dark)}>Switch theme</button>
        <div className="prose">
          <MermaidDiagram code={${JSON.stringify(diagram)}} isDarkMode={dark} />
        </div>
      </>)
    }
    render(true)
  `,
  )
  const frame = page.getByTitle('Mermaid preview')
  const svg = frame.contentFrame().locator('body > svg')
  await expect(svg).toContainText('Finish')
  await expect(
    page.getByRole('button', { name: 'Expand diagram' }),
  ).toBeVisible()
  const bounds = (await svg.boundingBox())!
  const area = (await page.getByRole('figure').boundingBox())!
  expect(bounds.height).toBeGreaterThan(320)
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(area.y + area.height + 1)

  const colors = async (png: Buffer) =>
    page.evaluate(async (data) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(image, 0, 0)
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      return {
        background: Array.from(pixels.slice(0, 4)),
        hasLightText: pixels.some(
          (value, index) => index % 4 === 0 && value > 100,
        ),
      }
    }, png.toString('base64'))
  const dark = await colors(await frame.screenshot())
  expect(dark.background[0]).toBeLessThan(50)
  expect(dark.hasLightText).toBe(true)
  const choose = async (name: string) => {
    await page.getByRole('button', { name: 'Diagram options' }).click()
    await page.getByRole('menuitem', { name }).click()
  }
  const download = async (name: string) => {
    const saved = page.waitForEvent('download')
    await choose(name)
    return readFile(await (await saved).path())
  }
  expect(await colors(await download('Download image'))).toEqual(dark)
  await choose('Show source')
  await expect(page.getByLabel('Mermaid source')).toHaveText(diagram)
  expect((await download('Download source')).toString()).toBe(diagram)
  await page.getByRole('button', { name: 'Show diagram' }).click()
  const node = svg.locator('.node rect.label-container').first()
  const fill = () => node.evaluate((el) => getComputedStyle(el).fill)
  const teal = await fill()
  await page.evaluate(() => {
    document.documentElement.dataset.accent = 'twilight'
  })
  await expect.poll(fill).not.toBe(teal)
  const twilight = await fill()
  await page.getByRole('button', { name: 'Switch theme' }).click()
  await expect.poll(fill).not.toBe(twilight)
  await expect
    .poll(async () => (await colors(await frame.screenshot())).background[0])
    .toBeGreaterThan(230)

  await page.setViewportSize({ width: 375, height: 700 })
  await page.getByRole('button', { name: 'Expand diagram' }).click()
  const dialog = page.getByRole('dialog')
  const image = dialog.getByRole('img')
  await expect(image).toBeVisible()
  const fitted = (await image.boundingBox())!
  await dialog.getByRole('button', { name: 'Zoom in' }).click()
  expect((await image.boundingBox())!.width).toBeGreaterThan(fitted.width)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})
