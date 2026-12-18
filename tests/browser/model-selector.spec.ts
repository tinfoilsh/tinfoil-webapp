import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'

test('reasoning follows the pane width and remains in the model menu', async ({
  page,
}) => {
  const from = resolve('src/styles/tailwind.css')
  const [styles, bundle] = await Promise.all([
    postcss([tailwindcss(resolve('tailwind.config.js'))]).process(
      await readFile(from, 'utf8'),
      { from },
    ),
    build({
      stdin: {
        resolveDir: process.cwd(),
        loader: 'tsx',
        contents: `
          import { createRoot } from 'react-dom/client'
          import { ComposerPicker, MODEL } from './tests/components/chat/composer-picker'
          const reasoning = { effort: true, toggle: false, defaultEnabled: true }
          createRoot(document.querySelector('main')).render(
            <ComposerPicker model={{ ...MODEL, reasoning }} />
          )
        `,
      },
      define: { 'process.env': '{}' },
      jsx: 'automatic',
      bundle: true,
      write: false,
    }),
  ])
  await page.setContent('<main class="@container/conversation"></main>')
  await page.addStyleTag({ content: styles.css })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })

  const resize = (width: string) =>
    page.locator('main').evaluate((el, size) => (el.style.width = size), width)
  const shortcut = page.getByRole('button', { name: /Reasoning effort:/ })
  const model = page.getByRole('button', { name: /Current model/ })
  await resize('48rem')
  await expect(shortcut).toBeVisible()
  await shortcut.click()
  await page.getByRole('option', { name: 'High' }).click()

  await resize('calc(48rem - 1px)')
  await expect(shortcut).toBeHidden()
  await model.click()
  await page.getByRole('button', { name: 'Effort High' }).click()
  await page.getByRole('menuitemradio', { name: 'Low' }).click()
  await model.click()

  await resize('49rem')
  await expect(shortcut).toHaveAccessibleName('Reasoning effort: Low')
})
