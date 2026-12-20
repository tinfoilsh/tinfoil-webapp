import type entries from '@/constants/connector-catalog.json'
import { createStore, useStore } from '@/services/harness/store'
import { logError } from '@/utils/error-handling'
import { useEffect } from 'react'

export interface ConnectorCatalog {
  entries: typeof entries
  websites: ReadonlyMap<string, string>
}

const catalog = createStore<ConnectorCatalog | null>(null)
let loading: Promise<void> | undefined

export function useConnectorCatalog() {
  useEffect(() => {
    loading ??= import('@/constants/connector-catalog.json')
      .then(({ default: entries }) => {
        catalog.set({
          entries,
          websites: new Map(entries.map(({ url, website }) => [url, website])),
        })
      })
      .catch((cause) => {
        loading = undefined
        logError('Failed to load the connector catalog', cause, {
          component: 'useConnectorCatalog',
        })
      })
  }, [])
  return useStore(catalog)
}
