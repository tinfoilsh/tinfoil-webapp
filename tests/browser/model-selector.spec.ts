import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { previewPage } from './preview-page'

test('the model icon is ready before opening and stays visible on reopen', async ({
  page,
}) => {
  await previewPage(
    page,
    `
    import { createRoot } from 'react-dom/client'
    import { ComposerPicker, MODEL } from './tests/components/chat/composer-picker'
    createRoot(document.querySelector('main')).render(<ComposerPicker model={MODEL} />)
  `,
  )
  const iconPath = '/model-icons/openai-light.png'
  await page.route(`**${iconPath}`, (route) =>
    route.fulfill({ path: `public${iconPath}` }),
  )
  const trigger = page.getByRole('button', { name: /Current model/ })
  const loaded = page.waitForResponse(`**${iconPath}`)
  await trigger.focus()
  expect((await loaded).ok()).toBe(true)
  const icon = page
    .getByRole('menuitemradio', { name: /GPT-OSS/ })
    .locator('img')
  for (const open of ['first', 'second']) {
    await trigger.click()
    await expect(icon).toHaveAttribute('src', iconPath)
    const appearance = await icon.evaluate((image: HTMLImageElement) => ({
      decoded: image.naturalWidth > 0,
      opacity: getComputedStyle(image).opacity,
    }))
    expect(appearance, open).toEqual({ decoded: true, opacity: '1' })
    await icon.click()
  }
})

test('a reply uses the chosen chat text size and the welcome draft stays larger', async ({
  page,
}) => {
  await previewPage(
    page,
    `
    import { createRoot } from 'react-dom/client'
    import { useRef, useState } from 'react'
    import { Composer } from '@tinfoil/chat-ui/composer'
    function Chat() {
      const [started, setStarted] = useState(false)
      return <>
        <button onClick={() => setStarted(true)}>Start chat</button>
        <Composer input="" inputRef={useRef(null)} inputMinHeight="28px" hasMessages={started} />
      </>
    }
    createRoot(document.querySelector('main')).render(<Chat />)
  `,
  )
  const draft = page.getByRole('textbox')
  await expect(draft).toHaveCSS('font-size', '18px')
  await page.getByText('Start chat').click()
  await expect(draft).toHaveCSS('font-size', '16px')
  await page.evaluate(
    () => (document.documentElement.dataset.chatTextSize = 'large'),
  )
  await expect(draft).toHaveCSS('font-size', '18px')
})

test('shows only one reasoning control at a time across pane widths, with matching options', async ({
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
          const reasoning = { effort: true, toggle: true, defaultEnabled: true }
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
  await model.click()
  await expect(page.getByRole('button', { name: /^Effort/ })).toBeHidden()
  await model.click()

  await shortcut.click()
  await page.getByRole('option', { name: 'High' }).click()
  await expect(shortcut).toHaveAccessibleName('Reasoning effort: High')
  await shortcut.click()
  await page.getByRole('option', { name: 'Off' }).click()
  await expect(shortcut).toHaveAccessibleName('Reasoning effort: Off')

  await resize('calc(48rem - 1px)')
  await expect(shortcut).toBeHidden()
  await model.click()
  const effortRow = page.getByRole('button', { name: 'Effort Off' })
  await expect(effortRow).toBeVisible()
  await effortRow.click()
  await expect(
    page.getByRole('menuitemradio', { name: 'Off' }),
  ).toHaveAttribute('aria-checked', 'true')
  await expect(
    page.getByRole('menuitemradio', { name: 'Medium Default' }),
  ).toBeVisible()
  await page.getByRole('menuitemradio', { name: 'Low' }).click()
  await model.click()

  await resize('49rem')
  await expect(shortcut).toHaveAccessibleName('Reasoning effort: Low')
})
