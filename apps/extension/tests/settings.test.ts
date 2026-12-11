import { beforeEach, expect, test, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

// The settings as they are kept in a browser's storage, which is read once
// the browser is there.
async function settings() {
  vi.stubGlobal('browser', fakeBrowser)
  vi.stubGlobal('chrome', fakeBrowser)
  return import('../src/settings')
}

beforeEach(() => {
  fakeBrowser.reset()
})

test('an account keeps one prompt cache secret, which no other account shares', async () => {
  const { keptCacheSecret } = await settings()
  const secret = await keptCacheSecret('alice')
  expect(secret).toMatch(/^[0-9a-f]{64}$/)
  expect(await keptCacheSecret('alice')).toBe(secret)
  const other = await keptCacheSecret('bob')
  expect(other).toMatch(/^[0-9a-f]{64}$/)
  expect(other).not.toBe(secret)
  expect(await keptCacheSecret('alice')).toBe(secret)
})

test('what is kept in place of a secret gives way to one', async () => {
  const { keptCacheSecret } = await settings()
  await fakeBrowser.storage.local.set({ 'promptCacheSecret:alice': 'not one' })
  const secret = await keptCacheSecret('alice')
  expect(secret).toMatch(/^[0-9a-f]{64}$/)
  expect(await keptCacheSecret('alice')).toBe(secret)
})
