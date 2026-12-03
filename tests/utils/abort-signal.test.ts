import { settleWithAbortSignal } from '@tinfoil/chat-client/abort-signal'
import { expect, it } from 'vitest'

it('rejects with the reason of a signal aborted before it was called, and leaves the operation handled', async () => {
  const controller = new AbortController()
  const reason = new DOMException('Left the page', 'AbortError')
  controller.abort(reason)
  let fail!: (error: unknown) => void
  const operation = new Promise<string>((_, reject) => {
    fail = reject
  })

  let settled: Promise<string> | undefined
  expect(() => {
    settled = settleWithAbortSignal(operation, controller.signal)
  }).not.toThrow()
  await expect(settled).rejects.toBe(reason)
  // Fails after the caller stopped waiting, which nothing reports.
  fail(new Error('late failure'))
  await Promise.resolve()
})
