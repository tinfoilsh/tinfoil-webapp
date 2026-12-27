import {
  CONNECTOR_CATALOG_FEATURE,
  listConnectorCatalog,
} from '@/services/harness/connectors'
import { useHarness, useSessionFeature } from '@/services/harness/provider'
import type { HarnessAPI } from '@/services/harness/runtime'
import { createStore, useStore } from '@/services/harness/store'
import type { ConnectorCatalogEntry } from '@/services/harness/types'
import { logError } from '@/utils/error-handling'
import { useCallback, useEffect } from 'react'

export interface ConnectorCatalog {
  entries: ConnectorCatalogEntry[]
  websites: ReadonlyMap<string, string>
}

type CatalogState =
  | { status: 'idle' | 'loading' | 'failed'; catalog: null }
  | { status: 'ready'; catalog: ConnectorCatalog }

const EMPTY_CATALOG: ConnectorCatalog = {
  entries: [],
  websites: new Map(),
}

const stores = new WeakMap<
  HarnessAPI,
  ReturnType<typeof createStore<CatalogState>>
>()

function storeFor(api: HarnessAPI) {
  let store = stores.get(api)
  if (!store) {
    store = createStore<CatalogState>({ status: 'idle', catalog: null })
    stores.set(api, store)
  }
  return store
}

function loadCatalog(api: HarnessAPI) {
  const store = storeFor(api)
  const { status } = store.get()
  if (status === 'loading' || status === 'ready') return
  store.set({ status: 'loading', catalog: null })
  void listConnectorCatalog(api)
    .then((entries) => {
      store.set({
        status: 'ready',
        catalog: {
          entries,
          websites: new Map(entries.map(({ url, website }) => [url, website])),
        },
      })
    })
    .catch((cause) => {
      store.set({ status: 'failed', catalog: null })
      logError('Failed to load the connector catalog', cause, {
        component: 'useConnectorCatalog',
      })
    })
}

export function useConnectorCatalog() {
  const { api } = useHarness()
  const offered = useSessionFeature(CONNECTOR_CATALOG_FEATURE)
  const store = storeFor(api)
  const { status, catalog } = useStore(store)
  useEffect(() => {
    if (offered && store.get().status === 'idle') loadCatalog(api)
  }, [api, offered, store])
  const retry = useCallback(() => loadCatalog(api), [api])
  if (!offered) return { catalog: EMPTY_CATALOG, retry: undefined }
  return { catalog, retry: status === 'failed' ? retry : undefined }
}
