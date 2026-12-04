import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach } from 'vitest'

// Mock localStorage for tests
const localStorageMock = (() => {
  const store = new Map<string, string>()
  return {
    getItem: (key: string) => store.get(String(key)) ?? null,
    setItem: (key: string, value: string) => {
      store.set(String(key), String(value))
    },
    removeItem: (key: string) => {
      store.delete(String(key))
    },
    clear: () => {
      store.clear()
    },
    get length() {
      return store.size
    },
    key: (index: number) => Array.from(store.keys())[index] ?? null,
  }
})()

Object.defineProperty(globalThis, 'localStorage', {
  value: localStorageMock,
})

// Framer Motion hands opacity and transform to the Web Animations API where
// elements have one. Happy DOM's rejects an animation's finished promise
// unhandled when the animation is cancelled, as Framer Motion does on every
// unmount, and leaves inline styles unchanged until an animation ends.
// Without it, Framer Motion steps inline styles frame by frame.
delete (Element.prototype as Partial<Element>).animate

// Reset web storage before each test
beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
})

// Imported per test rather than with this file, so that the harness runtime
// and its dependencies load after a test file's mocks are registered.
let releaseHarness: (() => void) | undefined
beforeEach(async () => {
  const { signIn } = await import('./tests/harness-fixture')
  const workspaces = await import('@/services/workspaces')
  workspaces.enterWorkspace(null)
  workspaces.forgetWorkspaces()
  signIn({ userId: null })
  releaseHarness = (await import('@/services/harness/runtime')).resetHarnessAPI
})
afterEach(() => {
  releaseHarness?.()
})
