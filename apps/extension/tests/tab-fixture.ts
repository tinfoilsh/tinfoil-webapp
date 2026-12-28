import { vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

// Happy DOM has no Web Locks. These tests use one extension context at a time.
export function withTabStorage() {
  vi.spyOn(navigator, 'locks', 'get').mockReturnValue({
    request: (_key: string, run: () => Promise<string>) => run(),
  } as LockManager)
  return fakeBrowser.storage
}
