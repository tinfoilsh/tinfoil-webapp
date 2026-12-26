import type {
  TimelineConnectorCallBlock,
  TimelineContentBlock,
  TimelineThinkingBlock,
  TimelineURLFetchBlock,
  TimelineWebSearchBlock,
} from '@/components/chat/types'
import { TfWebSearch } from '@tinfoilsh/tinfoil-icons'
import { memo, useId, useMemo, useState, type ReactNode } from 'react'
import { connectorCallName, ConnectorCallProcess } from './ConnectorCallProcess'
import {
  PromptInjectionNotice,
  summarizeWorkInjection,
} from './PromptInjectionStatus'
import { StepMarkdown } from './StepMarkdown'
import { ThinkingLabel, ThoughtProcess } from './ThoughtProcess'
import {
  getURLFetchHeaderLabel,
  isAnyURLFetching,
  URLFetchProcess,
} from './URLFetchProcess'
import { WebSearchLabel, WebSearchProcess } from './WebSearchProcess'
import { StepDetails, StepHeader } from './WorkStep'

export type WorkBlock =
  | TimelineThinkingBlock
  | TimelineWebSearchBlock
  | TimelineURLFetchBlock
  | TimelineConnectorCallBlock
  | TimelineContentBlock

interface WorkProcessProps {
  /** Consecutive trace blocks, in timeline order. */
  blocks: WorkBlock[]
  /** True while the stream is still inside this run (no answer text yet). */
  isActive: boolean
  isDarkMode: boolean
  /** The steps are a research, whose report follows them. */
  research?: boolean
}

const ACTION_LIST = new Intl.ListFormat('en', {
  style: 'long',
  type: 'conjunction',
})

const linksNoun = (count: number) => (count === 1 ? 'a link' : `${count} links`)

// What the steps did, in the order each kind first appears, as "Thought,
// searched the web, and read 3 links". Links read count across the steps,
// and the connectors used are named once each.
function describeWork(blocks: WorkBlock[]): string {
  const fetches = blocks.flatMap((block) =>
    block.type === 'url_fetches' ? block.fetches : [],
  )
  const attempted = new Set<string>()
  const completed = new Set<string>()
  for (const block of blocks) {
    if (block.type !== 'connector_call') continue
    attempted.add(block.connector.name)
    if (block.status === 'completed') completed.add(block.connector.name)
  }
  const linksRead = fetches.filter(
    (fetch) => fetch.status === 'completed',
  ).length
  const actions = new Map<Exclude<WorkBlock['type'], 'content'>, string>()
  for (const block of blocks) {
    if (block.type === 'content' || actions.has(block.type)) continue
    actions.set(
      block.type,
      block.type === 'thinking'
        ? 'thought'
        : block.type === 'web_search'
          ? 'searched the web'
          : block.type === 'connector_call'
            ? completed.size
              ? `used ${ACTION_LIST.format(completed)}`
              : `tried to use ${ACTION_LIST.format(attempted)}`
            : linksRead > 0
              ? `read ${linksNoun(linksRead)}`
              : `tried to read ${linksNoun(fetches.length)}`,
    )
  }
  const description = ACTION_LIST.format(actions.values())
  return description.charAt(0).toUpperCase() + description.slice(1)
}

const searchesNoun = (count: number) =>
  count === 1 ? 'a search' : `${count} searches`

// What a research's steps did, as "Researched with 12 searches and read 30
// links". Links read count across the steps.
function describeResearch(blocks: WorkBlock[]): string {
  const searches = blocks.filter((block) => block.type === 'web_search').length
  const linksRead = blocks
    .flatMap((block) => (block.type === 'url_fetches' ? block.fetches : []))
    .filter((fetch) => fetch.status === 'completed').length
  return `Researched with ${searchesNoun(searches)} and read ${linksNoun(linksRead)}`
}

type LiveActivity =
  | { kind: 'thinking'; block: TimelineThinkingBlock }
  | { kind: 'action'; label: ReactNode }
  | { kind: 'idle' }

function getLiveActivity(blocks: WorkBlock[]): LiveActivity {
  const last = blocks[blocks.length - 1]
  if (!last) return { kind: 'idle' }
  switch (last.type) {
    case 'thinking':
      return last.isThinking
        ? { kind: 'thinking', block: last }
        : { kind: 'idle' }
    case 'web_search':
      if (last.state.status !== 'searching') return { kind: 'idle' }
      return {
        kind: 'action',
        label: <WebSearchLabel webSearch={last.state} />,
      }
    case 'url_fetches':
      if (!isAnyURLFetching(last.fetches)) return { kind: 'idle' }
      return {
        kind: 'action',
        label: (
          <span className="font-medium">
            {getURLFetchHeaderLabel(last.fetches)}
          </span>
        ),
      }
    case 'connector_call':
      if (last.status !== 'running') return { kind: 'idle' }
      return {
        kind: 'action',
        label: (
          <span className="font-medium">
            {last.approval
              ? `Waiting for approval · ${last.connector.name}`
              : connectorCallName(last)}
          </span>
        ),
      }
    case 'content':
      return { kind: 'idle' }
  }
}

export const WorkProcess = memo(function WorkProcess({
  blocks,
  isActive,
  isDarkMode,
  research = false,
}: WorkProcessProps) {
  const [isExpanded, setIsExpanded] = useState(false)
  const detailsId = useId()

  const activity = useMemo(
    () => (isActive ? getLiveActivity(blocks) : null),
    [blocks, isActive],
  )
  const activeThinking = activity?.kind === 'thinking' ? activity.block : null
  const summary = activeThinking?.summary ?? ''

  const description = useMemo(
    () => (research ? describeResearch(blocks) : describeWork(blocks)),
    [blocks, research],
  )
  const startedAt = useMemo(() => {
    const starts = blocks.flatMap((block) =>
      block.type !== 'content' && block.startedAt !== undefined
        ? [block.startedAt]
        : [],
    )
    return starts.length > 0 ? Math.min(...starts) : undefined
  }, [blocks])
  const injectionStatus = useMemo(
    () => summarizeWorkInjection(blocks, isActive),
    [blocks, isActive],
  )
  const hidePassedFooter = injectionStatus === 'passed' || isActive

  return (
    <div>
      <StepHeader
        label={
          activity?.kind === 'thinking' ? (
            <ThinkingLabel summary={summary} isDarkMode={isDarkMode} />
          ) : activity?.kind === 'action' ? (
            activity.label
          ) : activity?.kind === 'idle' ? (
            <span className="font-medium">
              {research ? 'Researching' : 'Working'}
            </span>
          ) : (
            <span className="font-medium">{description}</span>
          )
        }
        isRunning={isActive}
        runningIcon={
          research ? (
            <TfWebSearch className="h-4 w-4 animate-pulse text-content-muted motion-reduce:animate-none" />
          ) : undefined
        }
        startedAt={startedAt}
        isExpanded={isExpanded}
        onToggle={() => setIsExpanded((v) => !v)}
        detailsId={detailsId}
      />

      <StepDetails
        id={detailsId}
        isExpanded={isExpanded}
        boxClassName="divide-y divide-border-subtle"
      >
        {blocks.map((block) => (
          <div key={block.id} className="px-3 py-1">
            {block.type === 'thinking' ? (
              <ThoughtProcess
                thoughts={block.content}
                isDarkMode={isDarkMode}
                isThinking={block.isThinking}
                thinkingDuration={block.duration}
                startedAt={block.startedAt}
                summary={block === activeThinking ? summary : ''}
                inGroup
              />
            ) : block.type === 'web_search' ? (
              <WebSearchProcess
                webSearch={block.state}
                startedAt={block.startedAt}
                inGroup
                hidePassedFooter={hidePassedFooter}
              />
            ) : block.type === 'connector_call' ? (
              <ConnectorCallProcess call={block} inGroup />
            ) : block.type === 'content' ? (
              <div className="py-1.5 text-sm leading-relaxed text-content-primary/70">
                <StepMarkdown content={block.content} />
              </div>
            ) : (
              <URLFetchProcess
                urlFetches={block.fetches}
                startedAt={block.startedAt}
                inGroup
                hidePassedFooter={hidePassedFooter}
              />
            )}
          </div>
        ))}
        {injectionStatus && (
          <div className="px-3 py-2">
            <PromptInjectionNotice status={injectionStatus} />
          </div>
        )}
      </StepDetails>
    </div>
  )
})
