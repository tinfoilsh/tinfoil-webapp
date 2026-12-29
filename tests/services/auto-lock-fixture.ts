import pLimit from 'p-limit'
import { vi } from 'vitest'

// Happy DOM has no Web Locks. The vault uses a single exclusive lock.
export function installVaultLock() {
  const exclusive = pLimit(1)
  vi.spyOn(navigator, 'locks', 'get').mockReturnValue({
    request: (_key: string, run: () => Promise<unknown>) => exclusive(run),
  } as LockManager)
}
