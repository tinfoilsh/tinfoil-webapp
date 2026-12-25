import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { afterEach, describe, expect, it, vi } from 'vitest'

// scripts/patch-clerk-worker.mjs (postinstall) rewrites the pinned clerk-js
// bundle to load its timer worker from this origin instead of a blob URL,
// which worker-src 'self' forbids, and extracts the worker source verbatim.
describe('Clerk timer worker', () => {
  afterEach(() => vi.useRealTimers())

  it('returns the worker to Clerk with the original options', () => {
    const file = 'node_modules/@clerk/clerk-js/dist/clerk.no-rhc.mjs'
    const bundle = ts.createSourceFile(
      file,
      readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    )
    // Exercise the installed factory without depending on its minified name.
    function findFactory(node: ts.Node): ts.ArrowFunction | undefined {
      if (ts.isStringLiteral(node) && node.text === '/workers/clerk-timers.js')
        return ts.findAncestor(node, ts.isArrowFunction)
      return ts.forEachChild(node, findFactory)
    }
    const factory = findFactory(bundle)
    if (!factory) throw new Error('Missing Clerk timer worker factory')

    class TestWorker {
      constructor(
        readonly url: string,
        readonly options: WorkerOptions,
      ) {}
    }
    const createWorker = runInNewContext(`(${factory.getText()})`, {
      Worker: TestWorker,
    })
    const options = { name: 'clerk-timers' }
    const worker = createWorker('', options)
    expect(worker).toBeInstanceOf(TestWorker)
    expect(worker.url).toBe('/workers/clerk-timers.js')
    expect(worker.options).toBe(options)
  })

  it('has its source extracted next to the other static assets', () => {
    vi.useFakeTimers()
    const worker = readFileSync('public/workers/clerk-timers.js', 'utf8')
    const postMessage = vi.fn()
    let handle!: (event: {
      data: { type: string; id: string; ms?: number }
    }) => void
    const addEventListener = vi.fn((type, listener) => {
      expect(type).toBe('message')
      handle = listener
    })
    runInNewContext(worker, {
      self: { postMessage, addEventListener },
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    })
    expect(addEventListener).toHaveBeenCalledOnce()
    handle({ data: { type: 'setTimeout', id: 'once', ms: 10 } })
    handle({ data: { type: 'setTimeout', id: 'canceled', ms: 10 } })
    handle({ data: { type: 'clearTimeout', id: 'canceled' } })
    vi.advanceTimersByTime(9)
    expect(postMessage).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(postMessage.mock.calls).toEqual([[{ id: 'once' }]])
    handle({ data: { type: 'setInterval', id: 'repeat', ms: 10 } })
    vi.advanceTimersByTime(20)
    expect(postMessage.mock.calls).toEqual([
      [{ id: 'once' }],
      [{ id: 'repeat' }],
      [{ id: 'repeat' }],
    ])
    handle({ data: { type: 'clearInterval', id: 'repeat' } })
    vi.advanceTimersByTime(20)
    expect(postMessage).toHaveBeenCalledTimes(3)
  })
})
