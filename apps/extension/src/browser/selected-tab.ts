import { z } from 'zod'
import { BrowserError } from './errors'
import { controllableTabURL } from './schema'

export const selectedTabSchema = z.object({
  id: z.number().int().positive(),
  session: z.uuid(),
})
export type SelectedTab = z.infer<typeof selectedTabSchema>
export type StartTab = number | SelectedTab

// A queued message can outlive Chrome's tab numbers. Its selection expires
// with the browser session, even if a new tab gets the same number.
const TAB_SESSION = 'tabPickerSession'

export async function tabSession(): Promise<string> {
  return navigator.locks.request(TAB_SESSION, async () => {
    const stored = await chrome.storage.session.get(TAB_SESSION)
    const current = stored[TAB_SESSION]
    if (typeof current === 'string') return current
    const session = crypto.randomUUID()
    await chrome.storage.session.set({ [TAB_SESSION]: session })
    return session
  })
}

export async function getSelectedTab(tab: SelectedTab) {
  const current =
    tab.session === (await chrome.storage.session.get(TAB_SESSION))[TAB_SESSION]
      ? await chrome.tabs.get(tab.id).catch(() => undefined)
      : undefined
  if (!current || current.incognito)
    throw new BrowserError(
      'TAB_UNAVAILABLE',
      'The selected tab is no longer available. Choose another tab.',
    )
  controllableTabURL(current)
  return current
}
