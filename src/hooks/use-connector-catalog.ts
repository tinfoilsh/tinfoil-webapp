import type entries from '@/constants/connector-catalog.json'
import { createStore, useStore } from '@/services/harness/store'
import { logError } from '@/utils/error-handling'
import { useEffect } from 'react'

export interface ConnectorCatalog {
  entries: typeof entries
  websites: ReadonlyMap<string, string>
}

type CatalogState =
  | { status: 'idle' | 'loading' | 'failed'; catalog: null }
  | { status: 'ready'; catalog: ConnectorCatalog }

const state = createStore<CatalogState>({ status: 'idle', catalog: null })

function loadCatalog() {
  const { status } = state.get()
  if (status === 'loading' || status === 'ready') return
  state.set({ status: 'loading', catalog: null })
  void import('@/constants/connector-catalog.json')
    .then(({ default: entries }) => {
      state.set({
        status: 'ready',
        catalog: {
          entries,
          websites: new Map(entries.map(({ url, website }) => [url, website])),
        },
      })
    })
    .catch((cause) => {
      state.set({ status: 'failed', catalog: null })
      logError('Failed to load the connector catalog', cause, {
        component: 'useConnectorCatalog',
      })
    })
}

export function useConnectorCatalog() {
  const { status, catalog } = useStore(state)
  useEffect(() => {
    if (state.get().status === 'idle') loadCatalog()
  }, [])
  return { catalog, retry: status === 'failed' ? loadCatalog : undefined }
}
