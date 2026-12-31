import { expect, test } from '@playwright/test'
import { previewPage } from './preview-page'

test('the privacy border fits the button and follows its hover corners', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await previewPage(
    page,
    `
      import { createRoot } from 'react-dom/client'
      import { WelcomePrivacyButton } from './src/components/chat/welcome-privacy-button'
      document.documentElement.classList.add('dark')
      createRoot(document.querySelector('main')!).render(
        <WelcomePrivacyButton onClick={() => {}} />,
      )
    `,
  )

  const button = page.getByRole('button', {
    name: 'Your chats are end-to-end encrypted',
  })
  await expect(button.locator('svg')).toHaveAttribute('opacity', '1')
  const border = button.locator('rect')
  const box = await button.boundingBox()
  expect(box).not.toBeNull()
  expect(await border.boundingBox()).toEqual(box)
  await button.hover()
  expect(await border.boundingBox()).toEqual(box)
  const radius = await button.evaluate((el) =>
    parseFloat(getComputedStyle(el).borderTopLeftRadius),
  )
  const outerRadius = await border.evaluate((el) => {
    const style = getComputedStyle(el)
    return (
      parseFloat(style.getPropertyValue('rx')) +
      parseFloat(style.strokeWidth) / 2
    )
  })
  expect(outerRadius).toBe(radius)
  await expect(button).toHaveCSS('corner-shape', /^(round|superellipse\(1\))$/)
})
