import type {
  PromptInjectionCheckStatus,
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

function areAllTransfersPassed<
  T extends {
    status: string
    injectionCheck?: PromptInjectionCheckStatus
  },
>(items: T[], runningStatus: string, rejectFailed: boolean): boolean {
  let hasPassed = false
  for (const item of items) {
    if (
      item.status === runningStatus ||
      (rejectFailed && item.status === 'failed') ||
      item.status === 'blocked' ||
      item.injectionCheck === 'blocked' ||
      item.injectionCheck === 'unavailable' ||
      item.injectionCheck === 'disabled'
    ) {
      return false
    }
    if (item.status === 'completed') {
      if (item.injectionCheck !== 'passed') return false
      hasPassed = true
    }
  }
  return hasPassed
}

export function areAllFetchesPassed(urlFetches: URLFetchState[]): boolean {
  return areAllTransfersPassed(urlFetches, 'fetching', false)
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
  return areAllTransfersPassed(downloads, 'downloading', true)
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

  const recordTransferItem = (
    status: string,
    runningStatus: string,
    injectionCheck: PromptInjectionCheckStatus | undefined,
    itemStatus: PromptInjectionDisplayStatus | null,
    countFailedAsUnscreened: boolean,
  ) => {
    if (status === runningStatus) {
      hasRunning = true
      return
    }
    if (itemStatus === 'blocked') {
      hasBlocked = true
      hasHiddenBlocked = true
    } else if (itemStatus === 'unavailable') {
      hasUnavailable = true
      hasHiddenUnavailable = true
    } else if (itemStatus === 'passed') {
      hasPassed = true
    } else if (injectionCheck === 'disabled') {
      hasDisabled = true
    } else if (
      status === 'completed' ||
      (countFailedAsUnscreened && status === 'failed')
    ) {
      hasUnscreened = true
    }
  }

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
        recordTransferItem(
          download.status,
          'downloading',
          download.injectionCheck,
          getDownloadInjectionStatus(download),
          true,
        )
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
      recordTransferItem(
        fetch.status,
        'fetching',
        fetch.injectionCheck,
        getFetchInjectionStatus(fetch),
        false,
      )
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
