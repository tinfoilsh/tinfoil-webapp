import { expect, test } from '@playwright/test'
import { previewPage } from './preview-page'

test.use({ hasTouch: true })

test('typing advances the PIN slots without changing focus or inserting before earlier digits', async ({
  page,
  browserName,
}) => {
  const mobile = browserName === 'webkit'
  if (mobile) await page.setViewportSize({ width: 390, height: 844 })
  await previewPage(
    page,
    `
    import { useState } from 'react'
    import { createRoot } from 'react-dom/client'
    import { PinCodeInput } from '@/components/auto-lock/pin-code-input'
    function Entry() {
      const [pin, setPin] = useState('')
      return <PinCodeInput label="Unlock PIN" value={pin} onChange={setPin} />
    }
    createRoot(document.querySelector('main')).render(<Entry />)
    `,
  )
  const input = page.getByLabel('Unlock PIN')
  await expect(input).toHaveAttribute('type', 'text')
  await expect(input).toHaveAttribute('inputmode', 'numeric')
  await expect(input).toHaveAttribute('autocomplete', 'off')
  if (mobile) await input.tap()
  else await input.click()
  for (const value of ['0', '00', '001']) {
    await page.keyboard.press(value.slice(-1))
    await expect(input).toHaveValue(value)
    await expect(input).toBeFocused()
    await expect
      .poll(() =>
        page
          .locator('main span')
          .evaluateAll(
            (dots) =>
              dots.filter((dot) => dot.getBoundingClientRect().width > 0)
                .length,
          ),
      )
      .toBe(value.length)
  }
  const start = { position: { x: 1, y: 10 } }
  if (mobile) await input.tap(start)
  else await input.click(start)
  await page.keyboard.press('2')
  await expect(input).toHaveValue('0012')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('3')
  await expect(input).toHaveValue('0013')
})
