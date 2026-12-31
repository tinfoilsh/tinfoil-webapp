import { logError } from '@tinfoil/chat-client/logging'
import {
  DEFAULT_EFFORT,
  type ReasoningEffort,
} from '@tinfoil/chat-client/models'
import { SYSTEM_RESPONSE_LANGUAGE } from '@tinfoil/chat-client/response-language'
import { DEFAULT_ACCENT, type Accent } from '@tinfoil/chat-ui/accent'
import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { storage, type WxtStorageItem } from 'wxt/utils/storage'
import { DEFAULT_SEARCH_ENGINE, type SearchEngine } from './browser/search'
import { randomSecret } from './config'
import type { Catalog } from './model-choice'

// Whether the user let Tinfoil read their tabs and act in them. A task asks
// before it first uses the browser while they have not.
export const browserAllowed = storage.defineItem<boolean>(
  'local:browserAllowed',
  { fallback: false },
)

// Whether the signed-in account lets its API credits pay for chat past the
// hourly limit, as its Clerk metadata keeps it, for the worker to read.
export const apiCreditsAllowed = storage.defineItem<{
  owner: string
  allowed: boolean
} | null>('local:apiCreditsAllowed', { fallback: null })

// Whether an action that changes a page waits for the user's approval.
export const reviewActions = storage.defineItem<boolean>(
  'local:reviewActions',
  { fallback: false },
)

export const enterToNewline = storage.defineItem<boolean>(
  'local:enterToNewline',
  { fallback: false },
)

// The model the user chose for their tasks, how hard it works, and how hard
// Auto works when it is the model.
export const chosenModel = storage.defineItem<string | null>('local:model', {
  fallback: null,
})
export const chosenEffort = storage.defineItem<ReasoningEffort>(
  'local:reasoningEffort',
  { fallback: DEFAULT_EFFORT },
)
export const chosenAutoLevel = storage.defineItem<string | null>(
  'local:autoIntelligence',
  { fallback: null },
)

export const chosenSearchEngine = storage.defineItem<SearchEngine>(
  'local:searchEngine',
  { fallback: DEFAULT_SEARCH_ENGINE },
)

export interface NamedPrompt {
  id: string
  name: string
  instructions: string
}

export interface PromptLibrary {
  prompts: NamedPrompt[]
  defaultId: string | null
}

export const promptLibrary = (owner: string) =>
  storage.defineItem<PromptLibrary>(`local:prompts:${owner}`, {
    fallback: { prompts: [], defaultId: null },
  })

export function usePromptLibrary(owner: string) {
  const item = useMemo(() => promptLibrary(owner), [owner])
  const [library] = useSetting(item)
  return library
}

// Two open settings pages can edit different prompts in the same library.
export async function editPromptLibrary(
  owner: string,
  change: (stored: PromptLibrary) => PromptLibrary,
) {
  const item = promptLibrary(owner)
  await navigator.locks.request(item.key, async () => {
    await item.setValue(change(await item.getValue()))
  })
}

const CACHE_SECRET = /^[0-9a-f]{64}$/
const promptCacheSecret = (owner: string) =>
  storage.defineItem<string | null>(`local:promptCacheSecret:${owner}`, {
    fallback: null,
  })

// The secret that scopes an account's prompt cache at the model enclaves,
// which the extension keeps once it has drawn it. Turns that send the same
// one read from the same cache, so a turn reads anew only what the chat has
// gained since the turn before it.
export async function keptCacheSecret(owner: string): Promise<string> {
  const item = promptCacheSecret(owner)
  const kept = await item.getValue()
  if (kept && CACHE_SECRET.test(kept)) return kept
  const secret = randomSecret()
  await item.setValue(secret)
  return secret
}

// The language replies are written in. The browser's language applies while
// it is the system's.
export const replyLanguage = storage.defineItem<string>('local:language', {
  fallback: SYSTEM_RESPONSE_LANGUAGE,
})

// The color of the extension's actions, selections and highlights.
export const chosenAccent = storage.defineItem<Accent>('local:accent', {
  fallback: DEFAULT_ACCENT,
})

// What the chat service last offered, which the settings page chooses from
// while no side panel is open, and whether the open panel has verified the
// service it talks to.
export const catalog = storage.defineItem<Catalog | null>('local:catalog', {
  fallback: null,
})
export const privacyVerified = storage.defineItem<boolean>(
  'session:privacyVerified',
  { fallback: false },
)

const SettingsCacheContext = createContext<Map<string, unknown> | null>(null)

const PRELOADED_SETTINGS: readonly WxtStorageItem<
  any,
  Record<string, unknown>
>[] = [
  browserAllowed,
  reviewActions,
  enterToNewline,
  chosenModel,
  chosenEffort,
  chosenAutoLevel,
  chosenSearchEngine,
  chosenAccent,
  catalog,
  privacyVerified,
]

// Keeps settings already read in memory while a page is open, so switching
// between sections renders their current values on the first frame instead of
// flashing fallback values while storage is read again.
export function SettingsCacheProvider({
  owner,
  children,
}: {
  owner?: string
  children: ReactNode
}) {
  const cacheRef = useRef<Map<string, unknown> | null>(null)
  if (!cacheRef.current) cacheRef.current = new Map()
  useEffect(() => {
    const cache = cacheRef.current!
    let active = true
    const items = owner
      ? [...PRELOADED_SETTINGS, promptLibrary(owner)]
      : PRELOADED_SETTINGS
    const unwatches = items.map((item) => {
      void item.getValue().then(
        (stored) => {
          if (active && !cache.has(item.key)) cache.set(item.key, stored)
        },
        (cause) => logError('Unable to preload a setting', cause),
      )
      return item.watch((next) => {
        if (active) cache.set(item.key, next)
      })
    })
    return () => {
      active = false
      for (const unwatch of unwatches) unwatch()
    }
  }, [owner])
  return createElement(
    SettingsCacheContext.Provider,
    { value: cacheRef.current },
    children,
  )
}

// A setting as the extension stores it, kept current as any page changes it.
// It has no value until the stored one is read.
export function useSetting<T>(
  item: WxtStorageItem<T, Record<string, unknown>>,
): [T | undefined, (value: T) => void] {
  const cache = useContext(SettingsCacheContext)
  const versionRef = useRef(0)
  const [value, setValue] = useState<T | undefined>(() =>
    cache?.has(item.key) ? (cache.get(item.key) as T) : undefined,
  )
  useEffect(() => {
    let current = true
    if (cache?.has(item.key)) setValue(cache.get(item.key) as T)
    const readVersion = versionRef.current
    const unwatch = item.watch((next) => {
      versionRef.current++
      cache?.set(item.key, next)
      if (current) setValue(next)
    })
    item.getValue().then(
      (stored) => {
        if (versionRef.current !== readVersion) return
        cache?.set(item.key, stored)
        if (current) setValue(stored)
      },
      (cause) => logError('Unable to read a setting', cause),
    )
    return () => {
      current = false
      unwatch()
    }
  }, [cache, item])
  return [
    value,
    (next) => {
      versionRef.current++
      cache?.set(item.key, next)
      setValue(next)
      item.setValue(next).catch((cause) => {
        logError('Unable to save a setting', cause)
        // The control goes back to what is stored, which is what applies.
        return item.getValue().then(
          (stored) => {
            cache?.set(item.key, stored)
            setValue(stored)
          },
          (failure) => {
            logError('Unable to read a setting', failure)
          },
        )
      })
    },
  ]
}
