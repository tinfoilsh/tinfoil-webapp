import {
  BUNKER_PANEL_ID,
  useBunkerPanel,
} from '@/components/chat/bunker-panel-context'
import type {
  TimelineBunkerStepBlock,
  TimelineConnectorCallBlock,
  TimelineContentBlock,
  TimelineResearchSteerBlock,
  TimelineResearchSubtopicsBlock,
  TimelineThinkingBlock,
  TimelineURLFetchBlock,
  TimelineWebDownloadBlock,
  TimelineWebSearchBlock,
} from '@/components/chat/types'
import { TfBunker, TfWebSearch } from '@tinfoilsh/tinfoil-icons'
import { memo, useId, useMemo, useState, type ReactNode } from 'react'
import { BunkerStepLabel, BunkerStepProcess } from './BunkerStepProcess'
import { connectorCallName, ConnectorCallProcess } from './ConnectorCallProcess'
import {
  PromptInjectionNotice,
  summarizeWorkInjection,
} from './PromptInjectionStatus'
import {
  ResearchSteerLabel,
  ResearchSteerProcess,
} from './ResearchSteerProcess'
import {
  ResearchSubtopicsLabel,
  ResearchSubtopicsProcess,
} from './ResearchSubtopicsProcess'
import { StepMarkdown } from './StepMarkdown'
import { ThinkingLabel, ThoughtProcess } from './ThoughtProcess'
import {
  getURLFetchHeaderLabel,
  getWebDownloadHeaderLabel,
  isAnyFileDownloading,
  isAnyURLFetching,
  URLFetchProcess,
  WebDownloadProcess,
} from './URLFetchProcess'
import { WebSearchLabel, WebSearchProcess } from './WebSearchProcess'
import { StepDetails, StepHeader } from './WorkStep'

export type WorkBlock =
  | TimelineThinkingBlock
  | TimelineWebSearchBlock
  | TimelineURLFetchBlock
  | TimelineWebDownloadBlock
  | TimelineResearchSubtopicsBlock
  | TimelineResearchSteerBlock
  | TimelineBunkerStepBlock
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
const filesNoun = (count: number) => (count === 1 ? 'a file' : `${count} files`)

// What the steps did, in the order each kind first appears, as "Thought,
// searched the web, and read 3 links". Links read count across the steps,
// and the connectors used are named once each.
function describeWork(blocks: WorkBlock[]): string {
  const fetches = blocks.flatMap((block) =>
    block.type === 'url_fetches' ? block.fetches : [],
  )
  const downloads = blocks.flatMap((block) =>
    block.type === 'web_download' ? block.downloads : [],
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
  const filesDownloaded = downloads.filter(
    (download) => download.status === 'completed',
  ).length
  const actions = new Map<
    Exclude<WorkBlock['type'], 'content' | 'research_steer'>,
    string
  >()
  for (const block of blocks) {
    if (
      block.type === 'content' ||
      block.type === 'research_steer' ||
      actions.has(block.type)
    )
      continue
    actions.set(
      block.type,
      block.type === 'thinking'
        ? 'thought'
        : block.type === 'web_search'
          ? 'searched the web'
          : block.type === 'bunker_step'
            ? 'worked in a Tinfoil Bunker'
            : block.type === 'research_subtopics'
              ? 'researched subtopics'
              : block.type === 'web_download'
                ? filesDownloaded > 0
                  ? `downloaded ${filesNoun(filesDownloaded)}`
                  : `tried to download ${filesNoun(downloads.length)}`
                : block.type === 'connector_call'
                  ? completed.size
                    ? `used ${ACTION_LIST.format(completed)}`
                    : `tried to use ${ACTION_LIST.format(attempted)}`
                  : linksRead > 0
                    ? `read ${linksNoun(linksRead)}`
                    : `tried to read ${linksNoun(fetches.length)}`,
    )
  }
  if (actions.size === 0) return 'Steered'
  const description = ACTION_LIST.format(actions.values())
  return description.charAt(0).toUpperCase() + description.slice(1)
}

const searchesNoun = (count: number) =>
  count === 1 ? 'a search' : `${count} searches`

// What a research's steps did, as "Researched with 12 searches and read 30
// links". Links read count across the steps.
function describeResearch(blocks: WorkBlock[]): string {
  const subtopicTasks = blocks.flatMap((block) =>
    block.type === 'research_subtopics' ? block.tasks : [],
  )
  const searches =
    blocks.filter((block) => block.type === 'web_search').length +
    subtopicTasks.reduce((sum, task) => sum + (task.searches ?? 0), 0)
  const linksRead =
    blocks
      .flatMap((block) => (block.type === 'url_fetches' ? block.fetches : []))
      .filter((fetch) => fetch.status === 'completed').length +
    subtopicTasks.reduce((sum, task) => sum + (task.pagesRead ?? 0), 0)
  const filesDownloaded = blocks
    .flatMap((block) => (block.type === 'web_download' ? block.downloads : []))
    .filter((download) => download.status === 'completed').length
  if (filesDownloaded > 0) {
    return `Researched with ${searchesNoun(searches)}, read ${linksNoun(linksRead)}, and downloaded ${filesNoun(filesDownloaded)}`
  }
  return `Researched with ${searchesNoun(searches)} and read ${linksNoun(linksRead)}`
}

type LiveActivity =
  | { kind: 'thinking'; block: TimelineThinkingBlock }
  | { kind: 'action'; label: ReactNode; detail?: ReactNode }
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
    case 'bunker_step':
      if (last.status !== 'running') return { kind: 'idle' }
      return { kind: 'action', label: <BunkerStepLabel step={last} /> }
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
    case 'web_download':
      if (!isAnyFileDownloading(last.downloads)) return { kind: 'idle' }
      return {
        kind: 'action',
        label: (
          <span className="font-medium">
            {getWebDownloadHeaderLabel(last.downloads)}
          </span>
        ),
      }
    case 'research_subtopics':
      if (last.status !== 'running') return { kind: 'idle' }
      return {
        kind: 'action',
        label: <ResearchSubtopicsLabel subtopics={last} />,
        detail: last.progressNotes.at(-1),
      }
    case 'research_steer':
      return {
        kind: 'action',
        label: <ResearchSteerLabel step={last} />,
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
  // Work done only in the Bunker opens the reply's Bunker panel, which shows
  // all of it; work that also thought or searched expands as before, and
  // offers the panel beside its row.
  const panel = useBunkerPanel()
  const bunkerStepCount = useMemo(
    () => blocks.filter((block) => block.type === 'bunker_step').length,
    [blocks],
  )
  const bunkerStepBadge =
    isActive && !research && bunkerStepCount > 1 ? (
      <span className="tabular-nums text-content-muted">
        {' '}
        <span aria-hidden="true">· </span>
        {bunkerStepCount} steps
      </span>
    ) : undefined
  const bunkerStep = blocks.find((block) => block.type === 'bunker_step')
  const bunkerOnly =
    !research &&
    !!panel &&
    !!bunkerStep &&
    blocks.every((b) => b.type === 'bunker_step')
  const panelShown = !!bunkerStep && !!panel?.shownStepIds.has(bunkerStep.id)
  const openPanel = () => bunkerStep && panel?.open(bunkerStep.id)

  const header = (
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
      detail={activity?.kind === 'action' ? activity.detail : undefined}
      extra={bunkerStepBadge}
      isRunning={isActive}
      runningIcon={
        research ? (
          <TfWebSearch className="h-4 w-4 animate-pulse text-content-muted motion-reduce:animate-none" />
        ) : undefined
      }
      startedAt={startedAt}
      isExpanded={bunkerOnly ? panelShown : isExpanded}
      onToggle={bunkerOnly ? openPanel : () => setIsExpanded((v) => !v)}
      detailsId={bunkerOnly ? BUNKER_PANEL_ID : detailsId}
      detailsBeside={bunkerOnly}
    />
  )

  if (bunkerOnly) return <div>{header}</div>

  return (
    <div>
      {panel && bunkerStep ? (
        <div className="flex min-w-0 items-start gap-1">
          {header}
          <button
            type="button"
            onClick={openPanel}
            aria-controls={BUNKER_PANEL_ID}
            aria-expanded={panelShown}
            aria-label="View the work in the Tinfoil Bunker"
            className="hover:bg-surface-secondary/50 mt-1 flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-sm text-content-primary/50 transition-colors hover:text-content-primary/70"
          >
            <TfBunker className="h-3.5 w-3.5" aria-hidden="true" />
            View work
          </button>
        </div>
      ) : (
        header
      )}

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
            ) : block.type === 'bunker_step' ? (
              <BunkerStepProcess step={block} />
            ) : block.type === 'research_subtopics' ? (
              <ResearchSubtopicsProcess subtopics={block} inGroup />
            ) : block.type === 'research_steer' ? (
              <ResearchSteerProcess step={block} />
            ) : block.type === 'web_download' ? (
              <WebDownloadProcess
                downloads={block.downloads}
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
