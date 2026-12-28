import type {
  Message,
  TimelineBlock,
  TimelineContentBlock,
  TimelineToolCallBlock,
} from '@/components/chat/types'
import {
  isAnyFileDownloading,
  isAnyURLFetching,
} from '../components/URLFetchProcess'
import type { WorkBlock } from '../components/WorkProcess'

export type TimelineSegment =
  | { kind: 'block'; block: TimelineBlock; blockIndex: number }
  | { kind: 'work'; key: string; blocks: WorkBlock[] }

type TraceBlock = Exclude<WorkBlock, TimelineContentBlock>

function isTraceBlock(block: TimelineBlock): block is TraceBlock {
  return (
    block.type === 'thinking' ||
    block.type === 'web_search' ||
    block.type === 'url_fetches' ||
    block.type === 'web_download' ||
    block.type === 'research_subtopics' ||
    block.type === 'research_steer' ||
    block.type === 'bunker_step' ||
    block.type === 'connector_call'
  )
}

/**
 * Blocks that render nothing (stray "\n\n" between tool calls, an empty
 * closed thinking block). They neither show up nor split a work run.
 */
export function isInvisibleBlock(block: TimelineBlock): boolean {
  switch (block.type) {
    case 'content':
      return !block.content.trim()
    case 'thinking':
      return !block.content.trim() && !block.isThinking
    case 'url_fetches':
      return block.fetches.length === 0
    case 'web_download':
      return block.downloads.length === 0
    case 'research_steer':
      return !block.content.trim()
    default:
      return false
  }
}

// Whether the harness accepted a widget call's arguments, which it answers
// with a result, and they can be drawn.
function isAcceptedCall(block: TimelineToolCallBlock): boolean {
  if (block.invalidArguments || block.result === undefined) return false
  try {
    JSON.parse(block.arguments)
    return true
  } catch {
    return false
  }
}

/**
 * Leaves out widget calls the harness refused once it accepts a later call to
 * the same widget in the reply. The harness asks the model to call a widget
 * again when it refuses its arguments, so the later call is the retry and the
 * refused one has nothing left to show or offer.
 */
export function withoutRetriedWidgetCalls(
  timeline: TimelineBlock[],
): TimelineBlock[] {
  const refused = new Set(
    timeline.flatMap((block) =>
      block.type === 'tool_call' && block.invalidArguments ? [block.name] : [],
    ),
  )
  if (refused.size === 0) return timeline
  const drawnLater = new Set<string>()
  const shown: TimelineBlock[] = []
  for (const block of [...timeline].reverse()) {
    if (block.type === 'tool_call' && refused.has(block.name)) {
      if (block.invalidArguments && drawnLater.has(block.name)) continue
      if (isAcceptedCall(block)) drawnLater.add(block.name)
    }
    shown.push(block)
  }
  return shown.length === timeline.length ? timeline : shown.reverse()
}

// Whether a block is a step that still runs.
export function isRunningStep(block: TimelineBlock): boolean {
  switch (block.type) {
    case 'thinking':
      return block.isThinking
    case 'web_search':
      return block.state.status === 'searching'
    case 'url_fetches':
      return isAnyURLFetching(block.fetches)
    case 'web_download':
      return isAnyFileDownloading(block.downloads)
    case 'research_subtopics':
    case 'bunker_step':
    case 'connector_call':
      return block.status === 'running'
    default:
      return false
  }
}

/**
 * Groups consecutive trace blocks (thinking, web search, URL fetches, Bunker
 * steps and connector calls) into
 * a single "work" segment so the renderer can collapse them behind one row.
 * Text blocks between trace blocks (with no GenUI widget in between) fold into
 * the same work segment as intermediate commentary, leaving leading text,
 * final answer text and GenUI widgets outside. Runs of a single block are left
 * as plain blocks. A research's steps always show as a run,
 * even a single one, as its first is while the research starts.
 */
export function segmentTimeline(
  timeline: TimelineBlock[],
  research = false,
): TimelineSegment[] {
  if (research) {
    const visible = timeline
      .map((block, blockIndex) => ({ block, blockIndex }))
      .filter(({ block }) => !isInvisibleBlock(block))
    const firstTrace = visible.findIndex(({ block }) => isTraceBlock(block))
    if (firstTrace < 0) {
      return visible.map(({ block, blockIndex }) => ({
        kind: 'block',
        block,
        blockIndex,
      }))
    }
    const lastNonAnswer = visible.findLastIndex(
      ({ block }) => block.type !== 'content',
    )
    const leading: TimelineSegment[] = visible
      .slice(0, firstTrace)
      .map(({ block, blockIndex }) => ({
        kind: 'block',
        block,
        blockIndex,
      }))
    const workBlocks: WorkBlock[] = []
    const widgets: TimelineSegment[] = []
    const trailing: TimelineSegment[] = []
    for (let i = firstTrace; i < visible.length; i++) {
      const { block, blockIndex } = visible[i]
      if (isTraceBlock(block)) {
        workBlocks.push(block)
      } else if (block.type === 'content') {
        if (i < lastNonAnswer) {
          workBlocks.push(block)
        } else {
          trailing.push({ kind: 'block', block, blockIndex })
        }
      } else {
        widgets.push({ kind: 'block', block, blockIndex })
      }
    }
    return [
      ...leading,
      { kind: 'work', key: `work-${workBlocks[0].id}`, blocks: workBlocks },
      ...widgets,
      ...trailing,
    ]
  }

  const segments: TimelineSegment[] = []
  let run: WorkBlock[] = []
  let runStartIndex = -1
  let pendingText: Array<{ block: TimelineContentBlock; blockIndex: number }> =
    []

  const flushPendingText = () => {
    for (const entry of pendingText) {
      segments.push({
        kind: 'block',
        block: entry.block,
        blockIndex: entry.blockIndex,
      })
    }
    pendingText = []
  }

  const flush = () => {
    if (run.length > 1 || (research && run.length === 1)) {
      segments.push({ kind: 'work', key: `work-${run[0].id}`, blocks: run })
    } else if (run.length === 1) {
      segments.push({
        kind: 'block',
        block: run[0],
        blockIndex: runStartIndex,
      })
    }
    run = []
    runStartIndex = -1
    flushPendingText()
  }

  timeline.forEach((block, blockIndex) => {
    if (isInvisibleBlock(block)) return
    if (isTraceBlock(block)) {
      if (pendingText.length > 0) {
        for (const entry of pendingText) run.push(entry.block)
        pendingText = []
      }
      if (block.type === 'research_steer') {
        flush()
        segments.push({ kind: 'block', block, blockIndex })
        return
      }
      if (run.length === 0) runStartIndex = blockIndex
      run.push(block)
      return
    }
    if (block.type === 'content') {
      if (run.length > 0) {
        pendingText.push({ block, blockIndex })
      } else {
        segments.push({ kind: 'block', block, blockIndex })
      }
      return
    }
    flush()
    segments.push({ kind: 'block', block, blockIndex })
  })
  flush()
  return segments
}

export function visibleOutputContent(
  segments: TimelineSegment[],
  fallback: string,
): string {
  const foldedNarration = segments.some(
    (segment) =>
      segment.kind === 'work' &&
      segment.blocks.some((block) => block.type === 'content'),
  )
  const hasVisibleText = segments.some(
    (segment) => segment.kind === 'block' && segment.block.type === 'content',
  )
  if (!foldedNarration && !hasVisibleText) return fallback
  const parts: string[] = []
  let lastWasText = false
  for (const segment of segments) {
    if (segment.kind === 'block' && segment.block.type === 'content') {
      if (lastWasText && parts.length > 0) {
        parts[parts.length - 1] += segment.block.content
      } else {
        parts.push(segment.block.content)
      }
      lastWasText = true
    } else {
      lastWasText = false
    }
  }
  return parts.join('\n\n')
}

export function messageOutputContent(
  message: Pick<Message, 'role' | 'content' | 'timeline' | 'research'>,
): string {
  if (message.role === 'user' || !message.timeline?.length) {
    return message.content
  }
  const segments = segmentTimeline(
    withoutRetriedWidgetCalls(message.timeline),
    message.research,
  )
  return visibleOutputContent(segments, message.content)
}
