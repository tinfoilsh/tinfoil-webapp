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

// Changes what is noted, one change at a time: each starts from what the one
// before it kept, whichever of a task and a worker that is starting makes it.
async function update(change: (noted: number[]) => number[]) {
  await navigator.locks.request(TASK_GROUPS_KEY, async () => {
    await chrome.storage.local.set({
      [TASK_GROUPS_KEY]: change(await notedGroups()),
    })
  })
}

export function noteTaskGroup(group: number) {
  return update((noted) => [...new Set([...noted, group])])
}

export function forgetTaskGroups(groups: Iterable<number>) {
  const returned = new Set(groups)
  return update((noted) => noted.filter((group) => !returned.has(group)))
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
