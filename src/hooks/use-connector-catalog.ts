import type entries from '@/constants/connector-catalog.json'
import { createStore, useStore } from '@/services/harness/store'
import { logError } from '@/utils/error-handling'
import { useEffect } from 'react'

export interface ConnectorCatalog {
  entries: typeof entries
  byUrl: ReadonlyMap<string, (typeof entries)[number]>
}

const catalog = createStore<ConnectorCatalog | null>(null)
let loading: Promise<void> | undefined

export function useConnectorCatalog() {
  useEffect(() => {
    loading ??= import('@/constants/connector-catalog.json')
      .then(({ default: entries }) => {
        catalog.set({
          entries,
          byUrl: new Map(entries.map((entry) => [entry.url, entry])),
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
