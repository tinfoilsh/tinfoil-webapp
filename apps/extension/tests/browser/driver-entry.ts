import type { BrowserAction } from '@tinfoil/chat-client/types'
import { BrowserDriver } from '../../src/browser/driver'
import { BrowserError } from '../../src/browser/errors'
import type { SearchEngine } from '../../src/browser/search'
import { tabSession } from '../../src/browser/selected-tab'

export { forgetTaskGroups, noteTaskGroup } from '../../src/browser/task-groups'

let task:
  | { driver: BrowserDriver; abort: AbortController; interruption?: string }
  | undefined
// The panel of a task whose chat no test opens.
const PANEL = 'sidepanel.html'
export async function start(
  url: string,
  actionTimeoutMs?: number,
  engine?: SearchEngine,
  panelPath = PANEL,
  // The task is given the fixture's tab to start in, as one whose message
  // was sent from it is.
  sentFromIt: boolean | 'selected' = false,
) {
  await stop()
  const tab = (await chrome.tabs.query({})).find((tab) => tab.url === url)
  if (!tab?.id) throw new Error('Fixture tab missing')
  const abort = new AbortController()
  const started: NonNullable<typeof task> = {
    driver: new BrowserDriver(
      abort.signal,
      (cause) => {
        started.interruption = cause.code
        abort.abort(cause)
      },
      tab.windowId,
      sentFromIt === 'selected'
        ? { id: tab.id, session: await tabSession() }
        : sentFromIt
          ? tab.id
          : undefined,
      panelPath,
      actionTimeoutMs,
      engine,
    ),
    abort,
  }
  task = started
  return tab.id
}
export async function execute(action: BrowserAction) {
  if (!task) throw new Error('Browser control is stopped')
  return task.driver.execute(action)
}
// What a refused action is refused with, as the model and the panel read it.
export async function refusal(action: BrowserAction) {
  if (!task) throw new Error('Browser control is stopped')
  try {
    await task.driver.execute(action)
    return undefined
  } catch (cause) {
    if (!(cause instanceof BrowserError)) throw cause
    return { code: cause.code, message: cause.message }
  }
}
// What the user is shown of an action as they review it.
export async function describe(action: BrowserAction) {
  if (!task) throw new Error('Browser control is stopped')
  return task.driver.describe(action)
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
export async function elsewhere(action: BrowserAction & { tabId: number }) {
  const abort = new AbortController()
  const { windowId } = await chrome.tabs.get(action.tabId)
  const driver = new BrowserDriver(
    abort.signal,
    () => {},
    windowId,
    undefined,
    PANEL,
  )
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
