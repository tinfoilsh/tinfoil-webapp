import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { afterEach, expect, test, vi } from 'vitest'
import type { ResolvedPublicFile, Wxt, WxtHooks } from 'wxt'
import wxtConfig from '../wxt.config'

const EXTENSION_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
)
const REPO_ROOT = path.resolve(EXTENSION_ROOT, '../..')
const CLERK_BUNDLE_PATH = path.join(
  REPO_ROOT,
  'node_modules/@clerk/clerk-js/dist/clerk.no-rhc.mjs',
)
const PATCH_SCRIPT_PATH = path.join(REPO_ROOT, 'scripts/patch-clerk-worker.mjs')
const WORKER_CREATION_PATTERN = /new Worker\("(\/workers\/[^"]+)"/
const EXPECTED_TIMER_DELAY_MS = 10

afterEach(() => vi.useRealTimers())

test('packages the Clerk timer worker referenced by the patched clerk-js bundle', () => {
  vi.useFakeTimers()

  // Running the patch script from the extension workspace directory matches
  // the cwd used by prebuild/prezip/predev lifecycle hooks.
  execFileSync(process.execPath, [PATCH_SCRIPT_PATH], {
    cwd: EXTENSION_ROOT,
  })

  const clerkBundle = readFileSync(CLERK_BUNDLE_PATH, 'utf8')
  const match = clerkBundle.match(WORKER_CREATION_PATTERN)
  expect(match).not.toBeNull()
  const expectedRelativeDest = match![1].replace(/^\//, '')

  const hooks = wxtConfig.hooks as Partial<WxtHooks> | undefined
  const hook = hooks?.['build:publicAssets']
  expect(hook).toBeTypeOf('function')

  const files: ResolvedPublicFile[] = []
  hook!({ config: { root: EXTENSION_ROOT } } as unknown as Wxt, files)

  const workerAsset = files.find(
    (file) => file.relativeDest === expectedRelativeDest,
  )
  expect(workerAsset).toBeDefined()
  expect('absoluteSrc' in workerAsset!).toBe(true)
  if (!workerAsset || !('absoluteSrc' in workerAsset)) {
    throw new Error('Expected worker asset to reference a file on disk')
  }

  const workerSource = readFileSync(workerAsset.absoluteSrc, 'utf8')
  const postMessage = vi.fn()
  let handleMessage!: (event: {
    data: { type: string; id: string; ms?: number }
  }) => void
  const addEventListener = vi.fn(
    (type: string, listener: typeof handleMessage) => {
      expect(type).toBe('message')
      handleMessage = listener
    },
  )

  runInNewContext(workerSource, {
    self: { postMessage, addEventListener },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  })

  expect(addEventListener).toHaveBeenCalledOnce()
  handleMessage({
    data: { type: 'setTimeout', id: 'timer-1', ms: EXPECTED_TIMER_DELAY_MS },
  })
  handleMessage({
    data: { type: 'setTimeout', id: 'canceled', ms: EXPECTED_TIMER_DELAY_MS },
  })
  handleMessage({ data: { type: 'clearTimeout', id: 'canceled' } })
  vi.advanceTimersByTime(EXPECTED_TIMER_DELAY_MS)
  expect(postMessage.mock.calls).toEqual([[{ id: 'timer-1' }]])
})
