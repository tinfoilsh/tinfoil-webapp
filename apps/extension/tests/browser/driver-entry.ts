import type { BrowserAction } from '@tinfoil/chat-client/types'
import { BrowserDriver } from '../../src/browser/driver'
import { BrowserError } from '../../src/browser/errors'
import type { SearchEngine } from '../../src/browser/search'

export { forgetTaskGroups, noteTaskGroup } from '../../src/browser/task-groups'

let task:
  | { driver: BrowserDriver; abort: AbortController; interruption?: string }
  | undefined
export async function start(
  url: string,
  actionTimeoutMs?: number,
  engine?: SearchEngine,
) {
  await stop()
  const abort = new AbortController()
  const started: NonNullable<typeof task> = {
    driver: new BrowserDriver(
      abort.signal,
      (cause) => {
        started.interruption = cause.code
        abort.abort(cause)
      },
      actionTimeoutMs,
      engine,
    ),
    abort,
  }
  task = started
  try {
    const tab = (await chrome.tabs.query({})).find((tab) => tab.url === url)
    if (!tab?.id) throw new Error('Fixture tab missing')
    return tab.id
  } catch (cause) {
    await stop()
    throw cause
  }
}
export async function execute(action: BrowserAction) {
  if (!task) throw new Error('Browser control is stopped')
  return task.driver.execute(action)
}
export async function attempt(action: BrowserAction) {
  try {
    return { ok: true as const, result: await execute(action) }
  } catch (cause) {
    if (!(cause instanceof BrowserError)) throw cause
    return { ok: false as const, code: cause.code }
  }
}
// What becomes of an action of another task's, at work beside the one under
// test.
export async function elsewhere(action: BrowserAction) {
  const abort = new AbortController()
  const driver = new BrowserDriver(abort.signal, () => {})
  try {
    await driver.execute(action)
    return { ok: true as const }
  } catch (cause) {
    if (!(cause instanceof BrowserError)) throw cause
    return { ok: false as const, code: cause.code }
  } finally {
    abort.abort()
    await driver.dispose()
  }
}
// The code of what interrupted the task, if anything did.
export function interruption() {
  return task?.interruption
}
export async function stop() {
  const previous = task
  task = undefined
  previous?.abort.abort()
  await previous?.driver.dispose()
}
