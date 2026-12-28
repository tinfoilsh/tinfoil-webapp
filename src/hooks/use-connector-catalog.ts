import {
  CONNECTOR_CATALOG_FEATURE,
  listConnectorCatalog,
} from '@/services/harness/connectors'
import {
  activeHarnessAPI,
  getServerView,
  getView,
  subscribe,
  type HarnessAPI,
} from '@/services/harness/runtime'
import { createStore, useStore } from '@/services/harness/store'
import type { ConnectorCatalogEntry } from '@/services/harness/types'
import { logError } from '@/utils/error-handling'
import { useCallback, useEffect, useSyncExternalStore } from 'react'

export interface ConnectorCatalog {
  entries: ConnectorCatalogEntry[]
  websites: ReadonlyMap<string, string>
}

type CatalogState =
  | { status: 'idle' | 'loading' | 'failed'; catalog: null }
  | { status: 'ready'; catalog: ConnectorCatalog }

const IDLE_STORE = createStore<CatalogState>({ status: 'idle', catalog: null })
const stores = new WeakMap<
  HarnessAPI,
  ReturnType<typeof createStore<CatalogState>>
>()

function storeFor(api: HarnessAPI | undefined) {
  if (!api) return IDLE_STORE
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
  const view = useSyncExternalStore(subscribe, getView, getServerView)
  const api = activeHarnessAPI()
  const session = view.session
  const offered = session?.features[CONNECTOR_CATALOG_FEATURE] === true
  const store = storeFor(api)
  const { status, catalog } = useStore(store)
  useEffect(() => {
    if (api && offered && store.get().status === 'idle') loadCatalog(api)
  }, [api, offered, store])
  const retry = useCallback(() => {
    if (api) loadCatalog(api)
  }, [api])
  if (!api || !offered) {
    return {
      catalog: null,
      offered: session ? offered : true,
      retry: undefined,
    }
  }
  return {
    catalog,
    offered: true,
    retry: status === 'failed' ? retry : undefined,
  }
}
