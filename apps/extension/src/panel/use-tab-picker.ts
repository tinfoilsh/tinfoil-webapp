import { logError } from '@tinfoil/chat-client/logging'
import { useCallback, useState } from 'react'
import { BrowserError } from '../browser/errors'
import { controllableTabURL } from '../browser/schema'
import { tabSession, type SelectedTab } from '../browser/selected-tab'
import { browserAllowed, useSetting } from '../settings'

type TabOption = {
  id: string
  name: string
  detail: string
  tab: SelectedTab
}

async function openTabs(windowId: number) {
  const [tabs, session] = await Promise.all([
    chrome.tabs.query({ windowId }),
    tabSession(),
  ])
  const items: TabOption[] = []
  for (const tab of tabs) {
    if (tab.id === undefined || tab.incognito) continue
    try {
      const host = new URL(controllableTabURL(tab)).host
      items.push({
        id: String(tab.id),
        name: tab.title || host,
        detail: tab.title ? host : '',
        tab: { id: tab.id, session },
      })
    } catch (cause) {
      if (!(cause instanceof BrowserError)) throw cause
    }
  }
  return items
}

export function useTabPicker(windowId: number) {
  const [allowed] = useSetting(browserAllowed)
  const [selected, setSelected] = useState<TabOption>()
  const [items, setItems] = useState<TabOption[]>()
  const onOpen = useCallback(() => {
    let current = true
    if (allowed) {
      openTabs(windowId).then(
        (tabs) => {
          if (current) setItems(tabs)
        },
        (cause) => {
          logError('Unable to list open tabs', cause)
          if (current) setItems([])
        },
      )
    }
    return () => {
      current = false
      setItems(undefined)
    }
  }, [allowed, windowId])

  const loading = allowed !== false && items === undefined
  return {
    selected,
    clear: () => setSelected(undefined),
    picker: {
      items: allowed && items ? items : [],
      onOpen,
      onSelect: (id: string) =>
        setSelected(items?.find((item) => item.id === id)),
      loading,
      notice: loading
        ? 'Loading tabs…'
        : !allowed
          ? 'Allow browser access in Settings to choose a tab.'
          : !items?.length
            ? 'No available tabs in this window.'
            : undefined,
    },
  }
}
