import type {
  URLFetchState,
  WebDownloadState,
  WebSearchState,
} from '@/components/chat/types'
import { TfCheckmark, TfWarning, TfXmarkCircle } from '@tinfoilsh/tinfoil-icons'
import type { WorkBlock } from './WorkProcess'

type PromptInjectionDisplayStatus = 'passed' | 'blocked' | 'unavailable'

export function PromptInjectionNotice({
  status,
}: {
  status: PromptInjectionDisplayStatus
}) {
  if (status === 'blocked') {
    return (
      <div className="flex items-start gap-1.5 text-xs text-destructive/80">
        <span className="flex h-4 shrink-0 items-center" aria-hidden="true">
          <TfXmarkCircle className="h-3.5 w-3.5" />
        </span>
        <span>Prompt injection detected</span>
      </div>
    )
  }
  if (status === 'unavailable') {
    return (
      <div className="flex items-start gap-1.5 text-xs text-destructive/80">
        <span className="flex h-4 shrink-0 items-center" aria-hidden="true">
          <TfWarning className="h-3.5 w-3.5" />
        </span>
        <span>Check unavailable</span>
      </div>
    )
  }
  return (
    <div className="flex items-start gap-1.5 text-xs text-content-primary/50">
      <span className="flex h-4 shrink-0 items-center" aria-hidden="true">
        <TfCheckmark className="h-3.5 w-3.5 text-highlight" />
      </span>
      <span>No prompt injection detected</span>
    </div>
  )
}

export function getWebSearchInjectionStatus(
  webSearch: WebSearchState,
): PromptInjectionDisplayStatus | null {
  if (webSearch.status !== 'completed') return null
  const pi = webSearch.promptInjection
  const sources = webSearch.sources ?? []
  if (
    pi?.status === 'blocked' ||
    (pi?.blocked ?? 0) > 0 ||
    sources.some((source) => source.injectionCheck === 'blocked')
  ) {
    return 'blocked'
  }
  if (
    pi?.status === 'unavailable' ||
    sources.some((source) => source.injectionCheck === 'unavailable')
  ) {
    return 'unavailable'
  }
  if (
    pi?.status === 'disabled' ||
    sources.some((source) => source.injectionCheck === 'disabled')
  ) {
    return null
  }
  if (pi?.status === 'passed' && (pi.passed ?? 0) > 0) {
    return 'passed'
  }
  if (
    !pi &&
    sources.length > 0 &&
    sources.every((source) => source.injectionCheck === 'passed')
  ) {
    return 'passed'
  }
  return null
}

export function getFetchInjectionStatus(
  fetch: URLFetchState,
): PromptInjectionDisplayStatus | null {
  if (fetch.status === 'fetching') return null
  if (fetch.status === 'blocked' || fetch.injectionCheck === 'blocked') {
    return 'blocked'
  }
  if (fetch.status === 'failed' && fetch.injectionCheck === 'unavailable') {
    return 'unavailable'
  }
  if (fetch.status === 'completed' && fetch.injectionCheck === 'passed') {
    return 'passed'
  }
  return null
}

export function areAllFetchesPassed(urlFetches: URLFetchState[]): boolean {
  let hasPassed = false
  for (const fetch of urlFetches) {
    if (fetch.status === 'fetching') return false
    if (
      fetch.status === 'blocked' ||
      fetch.injectionCheck === 'blocked' ||
      fetch.injectionCheck === 'unavailable' ||
      fetch.injectionCheck === 'disabled'
    ) {
      return false
    }
    if (fetch.status === 'completed') {
      if (fetch.injectionCheck !== 'passed') return false
      hasPassed = true
    }
  }
  return hasPassed
}

export function getDownloadInjectionStatus(
  download: WebDownloadState,
): PromptInjectionDisplayStatus | null {
  if (download.status === 'downloading') return null
  if (download.status === 'blocked' || download.injectionCheck === 'blocked') {
    return 'blocked'
  }
  if (
    download.status === 'failed' &&
    download.injectionCheck === 'unavailable'
  ) {
    return 'unavailable'
  }
  if (download.status === 'completed' && download.injectionCheck === 'passed') {
    return 'passed'
  }
  return null
}

export function areAllDownloadsPassed(downloads: WebDownloadState[]): boolean {
  let hasPassed = false
  for (const download of downloads) {
    if (download.status === 'downloading') return false
    if (
      download.status === 'blocked' ||
      download.injectionCheck === 'blocked' ||
      download.injectionCheck === 'unavailable' ||
      download.injectionCheck === 'disabled'
    ) {
      return false
    }
    if (download.status === 'completed') {
      if (download.injectionCheck !== 'passed') return false
      hasPassed = true
    }
  }
  return hasPassed
}

// Summarizes prompt-injection screening for a grouped work box so one footer
// row covers every search and page read inside it, while surfacing blocked or
// unavailable outcomes that a collapsed step header does not already name.
export function summarizeWorkInjection(
  blocks: WorkBlock[],
  isActive: boolean,
): PromptInjectionDisplayStatus | null {
  let hasRunning = false
  let hasPassed = false
  let hasBlocked = false
  let hasHiddenBlocked = false
  let hasUnavailable = false
  let hasHiddenUnavailable = false
  let hasDisabled = false
  let hasUnscreened = false

  for (const block of blocks) {
    if (
      block.type === 'thinking' ||
      block.type === 'bunker_step' ||
      block.type === 'connector_call' ||
      block.type === 'research_subtopics' ||
      block.type === 'research_steer' ||
      block.type === 'content'
    )
      continue
    if (block.type === 'web_download') {
      for (const download of block.downloads) {
        if (download.status === 'downloading') {
          hasRunning = true
          continue
        }
        const downloadStatus = getDownloadInjectionStatus(download)
        if (downloadStatus === 'blocked') {
          hasBlocked = true
          hasHiddenBlocked = true
        } else if (downloadStatus === 'unavailable') {
          hasUnavailable = true
          hasHiddenUnavailable = true
        } else if (downloadStatus === 'passed') {
          hasPassed = true
        } else if (download.injectionCheck === 'disabled') {
          hasDisabled = true
        } else if (download.status === 'completed') {
          hasUnscreened = true
        }
      }
      continue
    }
    if (block.type === 'web_search') {
      const search = block.state
      if (search.status === 'searching') {
        hasRunning = true
        continue
      }
      const pi = search.promptInjection
      const sources = search.sources ?? []
      if (search.status === 'blocked' && pi?.status === 'blocked') {
        hasBlocked = true
        continue
      }
      if (search.status === 'failed' && pi?.status === 'unavailable') {
        hasUnavailable = true
        continue
      }
      const completedStatus = getWebSearchInjectionStatus(search)
      if (completedStatus === 'blocked') {
        hasBlocked = true
        hasHiddenBlocked = true
      } else if (completedStatus === 'unavailable') {
        hasUnavailable = true
        hasHiddenUnavailable = true
      } else if (completedStatus === 'passed') {
        hasPassed = true
      } else if (
        pi?.status === 'disabled' ||
        sources.some((source) => source.injectionCheck === 'disabled')
      ) {
        hasDisabled = true
      } else if (search.status === 'completed' && sources.length > 0) {
        hasUnscreened = true
      }
      continue
    }

    for (const fetch of block.fetches) {
      if (fetch.status === 'fetching') {
        hasRunning = true
        continue
      }
      const fetchStatus = getFetchInjectionStatus(fetch)
      if (fetchStatus === 'blocked') {
        hasBlocked = true
        hasHiddenBlocked = true
      } else if (fetchStatus === 'unavailable') {
        hasUnavailable = true
        hasHiddenUnavailable = true
      } else if (fetchStatus === 'passed') {
        hasPassed = true
      } else if (fetch.injectionCheck === 'disabled') {
        hasDisabled = true
      } else if (fetch.status === 'completed') {
        hasUnscreened = true
      }
    }
  }

  if (hasHiddenBlocked) return 'blocked'
  if (hasHiddenUnavailable) return 'unavailable'
  if (
    !isActive &&
    !hasRunning &&
    hasPassed &&
    !hasBlocked &&
    !hasUnavailable &&
    !hasDisabled &&
    !hasUnscreened
  ) {
    return 'passed'
  }
  return null
}
