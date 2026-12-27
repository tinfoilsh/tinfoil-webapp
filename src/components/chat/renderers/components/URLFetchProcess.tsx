import type { URLFetchState, WebDownloadState } from '@/components/chat/types'
import { Favicon } from '@/components/ui/favicon'
import { memo, useId, useMemo, useState } from 'react'
import { PiSpinner } from 'react-icons/pi'
import {
  areAllDownloadsPassed,
  areAllFetchesPassed,
  getDownloadInjectionStatus,
  getFetchInjectionStatus,
  PromptInjectionNotice,
} from './PromptInjectionStatus'
import { StepDetails, StepHeader } from './WorkStep'

interface URLFetchProcessProps {
  urlFetches: URLFetchState[]
  // When the first page read started, in epoch milliseconds.
  startedAt?: number
  // A step of a group lists its pages in the group's box.
  inGroup?: boolean
  // True when the enclosing WorkProcess owns the passed summary (while active
  // or once its group footer reports passed).
  hidePassedFooter?: boolean
}

// Max favicons shown inline next to the "Read N links" label before
// the remainder collapses into a "+N" badge.
const INLINE_FAVICON_LIMIT = 4

function getDisplayUrl(url: string): string {
  try {
    const parsed = new URL(url)
    const hostname = parsed.hostname.replace(/^www\./, '')
    const path = parsed.pathname === '/' ? '' : parsed.pathname
    return hostname + path
  } catch {
    return url
  }
}

function FetchSpinner() {
  return (
    <PiSpinner
      className="h-3.5 w-3.5 shrink-0 animate-spin text-content-primary/50"
      aria-hidden="true"
    />
  )
}

/// Single row rendering one fetched URL inside the expanded list.
/// Always compact: the verb ("Read"/"Reading") is conveyed by the
/// collapsible header, so rows just show favicon + host/path.
function URLFetchRow({
  fetch,
  showBadge,
}: {
  fetch: URLFetchState
  showBadge: boolean
}) {
  const isError = fetch.status === 'failed' || fetch.status === 'blocked'
  const badgeStatus = showBadge ? getFetchInjectionStatus(fetch) : null
  return (
    <div className="flex min-h-7 items-start gap-2 py-1 text-sm">
      <span className="flex h-5 shrink-0 items-center">
        {fetch.status === 'fetching' ? (
          <FetchSpinner />
        ) : (
          <Favicon
            url={fetch.url}
            className="h-3.5 w-3.5 shrink-0 rounded-sm"
          />
        )}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          className={`truncate ${
            isError
              ? 'text-content-primary/40 line-through'
              : 'text-content-primary/60'
          }`}
        >
          {getDisplayUrl(fetch.url)}
        </span>
        {badgeStatus && <PromptInjectionNotice status={badgeStatus} />}
      </div>
    </div>
  )
}

/// Inline stack of favicons shown next to the "Read N links" header.
/// Mirrors the overlap + overflow "+N" treatment used by the iOS web
/// search row so the two visual groupings feel related.
function InlineFavicons({
  items,
}: {
  items: ReadonlyArray<{ id: string; url: string }>
}) {
  const visible = items.slice(0, INLINE_FAVICON_LIMIT)
  const overflow = items.length - visible.length

  return (
    <span className="flex shrink-0 items-center">
      <span className="flex -space-x-1.5">
        {visible.map((item) => (
          <span
            key={item.id}
            className="bg-surface-secondary inline-flex h-4 w-4 items-center justify-center overflow-hidden rounded-full ring-1 ring-border-subtle"
          >
            <Favicon url={item.url} className="h-3 w-3" />
          </span>
        ))}
      </span>
      {overflow > 0 && (
        <span className="ml-1.5 text-xs text-content-primary/50">
          +{overflow}
        </span>
      )}
    </span>
  )
}

export function isAnyURLFetching(urlFetches: URLFetchState[]): boolean {
  return urlFetches.some((f) => f.status === 'fetching')
}

export function getURLFetchHeaderLabel(urlFetches: URLFetchState[]): string {
  const count = urlFetches.length
  if (isAnyURLFetching(urlFetches)) {
    return `Reading ${count} link${count === 1 ? '' : 's'}`
  }
  const completedCount = urlFetches.filter(
    (f) => f.status === 'completed',
  ).length
  return `Read ${completedCount} link${completedCount === 1 ? '' : 's'}`
}

export const URLFetchProcess = memo(function URLFetchProcess({
  urlFetches,
  startedAt,
  inGroup = false,
  hidePassedFooter = false,
}: URLFetchProcessProps) {
  const [isExpanded, setIsExpanded] = useState(false)
  const detailsId = useId()
  const anyFetching = useMemo(() => isAnyURLFetching(urlFetches), [urlFetches])
  const label = useMemo(() => getURLFetchHeaderLabel(urlFetches), [urlFetches])
  const allPassed = useMemo(() => areAllFetchesPassed(urlFetches), [urlFetches])
  const showFooter = allPassed && !hidePassedFooter
  if (urlFetches.length === 0) return null

  return (
    <div>
      <StepHeader
        label={<span className="font-medium">{label}</span>}
        extra={<InlineFavicons items={urlFetches} />}
        isRunning={anyFetching}
        startedAt={startedAt}
        isExpanded={isExpanded}
        onToggle={() => setIsExpanded((v) => !v)}
        detailsId={detailsId}
        truncate
      />

      <StepDetails
        id={detailsId}
        isExpanded={isExpanded}
        inGroup={inGroup}
        boxClassName="divide-y divide-border-subtle"
      >
        <div
          className={
            inGroup
              ? 'flex flex-col gap-0.5'
              : 'flex flex-col gap-0.5 px-3 py-1.5'
          }
        >
          {urlFetches.map((fetch) => (
            <URLFetchRow key={fetch.id} fetch={fetch} showBadge={!allPassed} />
          ))}
        </div>
        {showFooter && (
          <div
            className={
              inGroup
                ? 'mt-1.5 border-t border-border-subtle pt-2'
                : 'px-3 py-2'
            }
          >
            <PromptInjectionNotice status="passed" />
          </div>
        )}
      </StepDetails>
    </div>
  )
})

interface WebDownloadProcessProps {
  downloads: WebDownloadState[]
  startedAt?: number
  inGroup?: boolean
  hidePassedFooter?: boolean
}

function WebDownloadRow({
  download,
  showBadge,
}: {
  download: WebDownloadState
  showBadge: boolean
}) {
  const isError = download.status === 'failed' || download.status === 'blocked'
  const badgeStatus = showBadge ? getDownloadInjectionStatus(download) : null
  return (
    <div className="flex min-h-7 items-start gap-2 py-1 text-sm">
      <span className="flex h-5 shrink-0 items-center">
        {download.status === 'downloading' ? (
          <FetchSpinner />
        ) : (
          <Favicon
            url={download.url}
            className="h-3.5 w-3.5 shrink-0 rounded-sm"
          />
        )}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          className={`truncate ${
            isError
              ? 'text-content-primary/40 line-through'
              : 'text-content-primary/60'
          }`}
        >
          {getDisplayUrl(download.url)}
        </span>
        {badgeStatus && <PromptInjectionNotice status={badgeStatus} />}
      </div>
    </div>
  )
}

export function isAnyFileDownloading(downloads: WebDownloadState[]): boolean {
  return downloads.some((download) => download.status === 'downloading')
}

export function getWebDownloadHeaderLabel(
  downloads: WebDownloadState[],
): string {
  const count = downloads.length
  if (isAnyFileDownloading(downloads)) {
    return `Downloading ${count} file${count === 1 ? '' : 's'}`
  }
  const completedCount = downloads.filter(
    (download) => download.status === 'completed',
  ).length
  return `Downloaded ${completedCount} file${completedCount === 1 ? '' : 's'}`
}

export const WebDownloadProcess = memo(function WebDownloadProcess({
  downloads,
  startedAt,
  inGroup = false,
  hidePassedFooter = false,
}: WebDownloadProcessProps) {
  const [isExpanded, setIsExpanded] = useState(false)
  const detailsId = useId()
  const anyDownloading = useMemo(
    () => isAnyFileDownloading(downloads),
    [downloads],
  )
  const label = useMemo(() => getWebDownloadHeaderLabel(downloads), [downloads])
  const allPassed = useMemo(() => areAllDownloadsPassed(downloads), [downloads])
  const showFooter = allPassed && !hidePassedFooter
  if (downloads.length === 0) return null

  return (
    <div>
      <StepHeader
        label={<span className="font-medium">{label}</span>}
        extra={<InlineFavicons items={downloads} />}
        isRunning={anyDownloading}
        startedAt={startedAt}
        isExpanded={isExpanded}
        onToggle={() => setIsExpanded((v) => !v)}
        detailsId={detailsId}
        truncate
      />

      <StepDetails
        id={detailsId}
        isExpanded={isExpanded}
        inGroup={inGroup}
        boxClassName="divide-y divide-border-subtle"
      >
        <div
          className={
            inGroup
              ? 'flex flex-col gap-0.5'
              : 'flex flex-col gap-0.5 px-3 py-1.5'
          }
        >
          {downloads.map((download) => (
            <WebDownloadRow
              key={download.id}
              download={download}
              showBadge={!allPassed}
            />
          ))}
        </div>
        {showFooter && (
          <div
            className={
              inGroup
                ? 'mt-1.5 border-t border-border-subtle pt-2'
                : 'px-3 py-2'
            }
          >
            <PromptInjectionNotice status="passed" />
          </div>
        )}
      </StepDetails>
    </div>
  )
})
