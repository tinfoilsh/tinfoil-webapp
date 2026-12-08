import { logError } from '@tinfoil/chat-client/logging'

// Where the tab groups tasks gathered their tabs in, and have yet to return
// them from, are kept. They outlast the worker there: one that stops with a
// task under way leaves the task's tabs grouped, and nothing to return them.
// Chrome saves a group that is still there when its window closes, and shows
// it on the bookmarks bar from then on.
const TASK_GROUPS_KEY = 'taskGroups'

async function notedGroups(): Promise<number[]> {
  const kept = await chrome.storage.local.get<Record<string, number[]>>({
    [TASK_GROUPS_KEY]: [],
  })
  return kept[TASK_GROUPS_KEY]
}

export async function noteTaskGroup(group: number) {
  const noted = await notedGroups()
  if (!noted.includes(group))
    await chrome.storage.local.set({ [TASK_GROUPS_KEY]: [...noted, group] })
}

export async function forgetTaskGroups(groups: Iterable<number>) {
  const returned = new Set(groups)
  const noted = await notedGroups()
  const kept = noted.filter((group) => !returned.has(group))
  if (kept.length !== noted.length)
    await chrome.storage.local.set({ [TASK_GROUPS_KEY]: kept })
}

// Returns to the tab strip the tabs of the groups a worker left as it
// stopped, for the worker that starts after it. A group whose tabs could not
// be returned stays noted, for the next worker to return them.
export async function releaseLeftGroups() {
  const released: number[] = []
  for (const group of await notedGroups())
    try {
      for (const { id } of await chrome.tabs.query({ groupId: group }))
        if (id !== undefined) await chrome.tabs.ungroup(id)
      released.push(group)
    } catch (cause) {
      logError('Unable to return the tabs a task left grouped', cause)
    }
  await forgetTaskGroups(released)
}
