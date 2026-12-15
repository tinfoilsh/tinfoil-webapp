import type { WebSearchSource, WebSearchState } from '@/components/chat/types'
import { Favicon } from '@/components/ui/favicon'
import { sanitizeUrl } from '@braintree/sanitize-url'
import { TfCheckmark, TfWarning } from '@tinfoilsh/tinfoil-icons'
import { memo, useId, useMemo, useState } from 'react'
import { StepDetails, StepHeader } from './WorkStep'

interface WebSearchProcessProps {
  webSearch: WebSearchState
  // When the search started, in epoch milliseconds.
  startedAt?: number
  // A step of a group shows its results in the group's box.
  inGroup?: boolean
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

function SearchInjectionSummaryBadge({
  webSearch,
}: {
  webSearch: WebSearchState
}) {
  const pi = webSearch.promptInjection
  if (!pi) return null
  if (pi.status === 'passed' && (pi.passed ?? 0) > 0) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 text-xs text-content-primary/50">
        <TfCheckmark
          className="h-3.5 w-3.5 shrink-0 text-highlight"
          aria-hidden="true"
        />
        <span>No prompt injection detected</span>
      </span>
    )
  }
  if (pi.status === 'partial' || pi.status === 'unchecked') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 text-xs text-highlight">
        <TfWarning className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Content not checked</span>
      </span>
    )
  }
  return null
}

export const WebSearchProcess = memo(function WebSearchProcess({
  webSearch,
  startedAt,
  inGroup = false,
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
          !isBlocked && (
            <span className="inline-flex shrink-0 items-center gap-2">
              {hasSources && <InlineSourceFavicons sources={sourcesToShow} />}
              <SearchInjectionSummaryBadge webSearch={webSearch} />
            </span>
          )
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
          boxClassName="p-1.5"
        >
          <div className="flex flex-col gap-2">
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
                  <div className="flex items-center gap-2">
                    <span className="text-xs opacity-50">
                      {getDomainName(source.url)}
                    </span>
                    {source.injectionCheck === 'passed' && (
                      <span className="inline-flex items-center gap-1 text-xs text-content-primary/50">
                        <TfCheckmark
                          className="h-3 w-3 shrink-0 text-highlight"
                          aria-hidden="true"
                        />
                        <span>No prompt injection detected</span>
                      </span>
                    )}
                    {source.injectionCheck === 'unchecked' && (
                      <span className="inline-flex items-center gap-1 text-xs text-highlight">
                        <TfWarning
                          className="h-3 w-3 shrink-0"
                          aria-hidden="true"
                        />
                        <span>Content not checked</span>
                      </span>
                    )}
                  </div>
                  <span className="truncate font-medium">{source.title}</span>
                </div>
              </a>
            ))}
          </div>
        </StepDetails>
      )}
    </div>
  )
})
