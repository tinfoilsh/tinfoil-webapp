import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import { renderToString } from 'katex'

test('display math fits tall fractions and scrolls only across wide equations', async ({
  page,
}) => {
  const styles = await build({
    entryPoints: ['katex/dist/katex.css'],
    bundle: true,
    loader: { '.woff2': 'dataurl', '.woff': 'dataurl', '.ttf': 'dataurl' },
    write: false,
  })
  const fraction = String.raw`z = \frac{295 - 298}{3} = -1`
  const math = renderToString(fraction, { displayMode: true })
  await page.setContent(
    `<main class="prose" style="font-size: 24px">${math}</main>`,
  )
  await page.addStyleTag({ path: 'src/styles/globals.css' })
  await page.addStyleTag({ content: styles.outputFiles[0].text })
  await page.evaluate(() => document.fonts.ready)

  const display = page.locator('.katex-display')
  const verticalOverflow = () =>
    display.evaluate(
      (outer) =>
        [outer, ...outer.querySelectorAll('.katex, .katex-html')].filter(
          (el) =>
            getComputedStyle(el).overflowY !== 'visible' &&
            el.scrollHeight > el.clientHeight,
        ).length,
    )
  expect(await verticalOverflow()).toBe(0)
  await page.locator('main').evaluate((el) => (el.style.width = '120px'))
  expect(await verticalOverflow()).toBe(0)
  expect(
    await display.evaluate((el) => {
      el.scrollLeft = el.scrollWidth
      return el.scrollLeft
    }),
  ).toBeGreaterThan(0)
})
