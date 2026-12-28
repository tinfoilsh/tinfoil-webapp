import type { WebSearchSource, WebSearchState } from '@/components/chat/types'
import { Favicon } from '@/components/ui/favicon'
import { sanitizeUrl } from '@braintree/sanitize-url'
import { memo, useId, useMemo, useState } from 'react'
import {
  getWebSearchInjectionStatus,
  PromptInjectionNotice,
} from './PromptInjectionStatus'
import { StepDetails, StepHeader } from './WorkStep'

interface WebSearchProcessProps {
  webSearch: WebSearchState
  // When the search started, in epoch milliseconds.
  startedAt?: number
  // A step of a group shows its results in the group's box.
  inGroup?: boolean
  // True when the enclosing WorkProcess owns the passed summary (while active
  // or once its group footer reports passed).
  hidePassedFooter?: boolean
}

function getDomainName(url: string): string {
  try {
    const parsedUrl = new URL(url)
    const hostname = parsedUrl.hostname.replace(/^www\./, '')
    const parts = hostname.split('.')
    return parts.length > 1 ? parts[parts.length - 2] : hostname
  } catch {
    return ''
  }
}

function FadeInFavicon({ url, className }: { url: string; className: string }) {
  return (
    <span className="relative block">
      <Favicon url={url} className={className} />
    </span>
  )
}

// The favicons overlap each other. A favicon that is loading or has none
// renders nothing, so it neither takes space nor shifts the next one.
function InlineSourceFavicons({ sources }: { sources: WebSearchSource[] }) {
  return (
    <span className="inline-flex shrink-0 items-center align-middle">
      {sources.map((source, index) => (
        <Favicon
          key={`${source.url}-${index}`}
          url={source.url}
          className="-ml-1.5 h-4 w-4 shrink-0 rounded-full border border-surface-chat bg-surface-chat first:ml-0"
        />
      ))}
    </span>
  )
}

// What a search's header says of it.
export function WebSearchLabel({ webSearch }: { webSearch: WebSearchState }) {
  if (webSearch.status === 'blocked') {
    const detail =
      webSearch.reason ??
      (webSearch.promptInjection?.status === 'blocked'
        ? 'Prompt injection detected'
        : undefined)
    return (
      <span>
        <span className="font-medium">Web search blocked</span>
        {detail && <span className="font-normal"> — {detail}</span>}
      </span>
    )
  }
  return (
    <span>
      <span className="font-medium">
        {webSearch.status === 'searching'
          ? 'Searching the web'
          : webSearch.status === 'failed'
            ? webSearch.promptInjection?.status === 'unavailable'
              ? 'Search failed — Check unavailable'
              : 'Search failed'
            : 'Searched the web'}
      </span>
      {webSearch.query && (
        <span className="font-normal"> for &quot;{webSearch.query}&quot;</span>
      )}
    </span>
  )
}

export const WebSearchProcess = memo(function WebSearchProcess({
  webSearch,
  startedAt,
  inGroup = false,
  hidePassedFooter = false,
}: WebSearchProcessProps) {
  const [isExpanded, setIsExpanded] = useState(false)
  const detailsId = useId()
  const isSearching = webSearch.status === 'searching'
  const isFailed = webSearch.status === 'failed'
  const isBlocked = webSearch.status === 'blocked'

  const uniqueSources = useMemo(() => {
    if (!webSearch.sources) return []
    const seen = new Set<string>()
    return webSearch.sources.filter((source) => {
      if (seen.has(source.url)) return false
      seen.add(source.url)
      return true
    })
  }, [webSearch.sources])

  const hasSources = uniqueSources.length > 0
  const sourcesToShow = uniqueSources.slice(0, 5)
  const injectionStatus = useMemo(
    () => getWebSearchInjectionStatus(webSearch),
    [webSearch],
  )
  const footerStatus =
    hidePassedFooter && injectionStatus === 'passed' ? null : injectionStatus

  const handleToggle = () => {
    if (hasSources) {
      setIsExpanded(!isExpanded)
    }
  }

  return (
    <div>
      <StepHeader
        label={<WebSearchLabel webSearch={webSearch} />}
        extra={
          !isSearching &&
          !isFailed &&
          !isBlocked &&
          hasSources && <InlineSourceFavicons sources={sourcesToShow} />
        }
        isRunning={isSearching}
        startedAt={startedAt}
        isExpanded={isExpanded}
        onToggle={handleToggle}
        detailsId={hasSources ? detailsId : undefined}
        labelClassName={
          isFailed || isBlocked ? 'text-destructive/80' : undefined
        }
      />

      {hasSources && (
        <StepDetails
          id={detailsId}
          isExpanded={isExpanded}
          inGroup={inGroup}
          boxClassName="divide-y divide-border-subtle"
        >
          <div
            className={
              inGroup ? 'flex flex-col gap-2' : 'flex flex-col gap-2 p-1.5'
            }
          >
            {uniqueSources.map((source, index) => (
              <a
                key={`${source.url}-${index}`}
                href={sanitizeUrl(source.url)}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:bg-surface-secondary/50 flex items-start gap-3 rounded-md px-2 py-1.5 text-sm text-content-primary/70 transition-colors"
              >
                <FadeInFavicon
                  url={source.url}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded-full"
                />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-xs opacity-50">
                    {getDomainName(source.url)}
                  </span>
                  <span className="truncate font-medium">{source.title}</span>
                </div>
              </a>
            ))}
          </div>
          {footerStatus && (
            <div
              className={
                inGroup
                  ? 'mt-1.5 border-t border-border-subtle px-2 pt-2'
                  : 'px-3 py-2'
              }
            >
              <PromptInjectionNotice status={footerStatus} />
            </div>
          )}
        </StepDetails>
      )}
    </div>
  )
})
