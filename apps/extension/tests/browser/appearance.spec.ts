import {
  chromium,
  expect,
  test,
  type BrowserContext,
  type Locator,
} from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../..', import.meta.url))
let context: BrowserContext
let profile: string
let extensionId: string

test.beforeAll(async () => {
  profile = await mkdtemp(path.join(tmpdir(), 'tinfoil-appearance-test-'))
  const extension = path.join(root, '.output/chrome-mv3')
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
    ],
  })
  const worker =
    context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'))
  extensionId = new URL(worker.url()).host
  await context.route(/^https?:/, (route) => route.abort())
})

test.afterAll(async () => {
  await context?.close()
  if (profile) await rm(profile, { recursive: true, force: true })
})

const fill = (locator: Locator) =>
  locator.evaluate((element) => getComputedStyle(element).backgroundColor)

test('Enter sends by default and the new line choice survives reopening settings', async () => {
  const settings = await context.newPage()
  try {
    await settings.goto(
      `chrome-extension://${extensionId}/options.html#shortcuts`,
    )
    const newline = settings.getByRole('checkbox', {
      name: 'Press Enter for new line',
    })
    await expect(newline).toBeEnabled()
    await expect(newline).not.toBeChecked()
    await newline.press('Space')
    await settings.reload()
    await expect(newline).toBeChecked()
    await newline.press('Space')
    await settings.reload()
    await expect(newline).toBeEnabled()
    await expect(newline).not.toBeChecked()
  } finally {
    await settings.close()
  }
})

test('the search engine defaults to DuckDuckGo and persists a new choice', async () => {
  const settings = await context.newPage()
  try {
    await settings.goto(
      `chrome-extension://${extensionId}/options.html#personalization`,
    )
    const engine = settings.getByRole('combobox', { name: 'Search engine' })
    await expect(engine).toBeEnabled()
    await expect(engine).toHaveValue('DuckDuckGo')
    await engine.selectOption('Brave')
    await settings.reload()
    await expect(engine).toHaveValue('Brave')
  } finally {
    await settings.close()
  }
})

test('an accent chosen in settings colors the settings page in both color schemes and opens the side panel in it', async () => {
  const settings = await context.newPage()
  await settings.goto(
    `chrome-extension://${extensionId}/options.html#appearance`,
  )
  const accents = settings.getByRole('radiogroup', { name: 'Accent color' })
  const swatch = (name: string) =>
    accents
      .locator('label')
      .filter({ has: settings.getByRole('radio', { name, exact: true }) })
  // The settings page marks its current section with the accent's fill.
  const current = settings.getByRole('link', { name: 'Appearance' })
  await expect(accents.getByRole('radio', { name: 'Teal' })).toBeChecked()
  await expect.poll(() => fill(current)).toBe(await fill(swatch('Teal')))

  await swatch('Twilight').click()

  await expect(accents.getByRole('radio', { name: 'Twilight' })).toBeChecked()
  await expect(settings.locator('html')).toHaveAttribute(
    'data-accent',
    'twilight',
  )
  await expect.poll(() => fill(current)).toBe(await fill(swatch('Twilight')))
  expect(await fill(swatch('Twilight'))).not.toBe(await fill(swatch('Teal')))

  const panel = await context.newPage()
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`)
  await expect(panel.locator('html')).toHaveAttribute('data-accent', 'twilight')

  const light = {
    twilight: await fill(swatch('Twilight')),
    neutral: await fill(swatch('Neutral')),
  }
  await settings.emulateMedia({ colorScheme: 'dark' })
  await expect(settings.locator('html')).toHaveClass(/\bdark\b/)

  expect(await fill(swatch('Twilight'))).not.toBe(light.twilight)
  expect(await fill(swatch('Neutral'))).not.toBe(light.neutral)
  await expect.poll(() => fill(current)).toBe(await fill(swatch('Twilight')))
})
