import type { BrowserAction, TimelineBlock } from '@tinfoil/chat-client/types'
import { ThinkingLabel, ThoughtProcess } from '@tinfoil/chat-ui/ThoughtProcess'
import { StepDetails, StepHeader } from '@tinfoil/chat-ui/WorkStep'
import { useId, useState, type ReactNode } from 'react'
import { actionSchema } from './browser/schema'
import { SEARCH_DESTINATION } from './browser/search'
import { useCaptures } from './captures'
import { ChromeLogo } from './ui/chrome-logo'

export const BROWSER_TOOL = 'browser_action'

// What a browser step's header says of it, while it runs and once it ends.
const ACTION_LABELS: Record<BrowserAction['action'], BrowserStepView> = {
  tabs: { running: 'Checking open tabs', done: 'Checked open tabs' },
  read: { running: 'Reading the page', done: 'Read the page' },
  text: { running: "Reading the page's text", done: "Read the page's text" },
  screenshot: { running: 'Taking a screenshot', done: 'Took a screenshot' },
  click: { running: 'Clicking', done: 'Clicked' },
  hover: { running: 'Pointing at the page', done: 'Pointed at the page' },
  fill: { running: 'Typing', done: 'Typed', failed: 'Typing failed' },
  type: { running: 'Typing', done: 'Typed', failed: 'Typing failed' },
  select: {
    running: 'Choosing an option',
    done: 'Chose an option',
    failed: 'Selection failed',
  },
  press: { running: 'Pressing', done: 'Pressed' },
  scroll: { running: 'Scrolling', done: 'Scrolled' },
  navigate: { running: 'Going to', done: 'Went to' },
  back: { running: 'Going back', done: 'Went back' },
  forward: { running: 'Going forward', done: 'Went forward' },
  open: { running: 'Opening', done: 'Opened' },
  switch: { running: 'Switching tabs', done: 'Switched tabs' },
  close: { running: 'Closing a tab', done: 'Closed a tab' },
  wait: { running: 'Waiting for the page', done: 'Waited for the page' },
}
const UNKNOWN_ACTION = {
  running: 'Using the browser',
  done: 'Used the browser',
}
// What a reply's first step in a page says while it runs: the task connects
// to the page before it acts there.
const CONNECTING_LABEL = 'Connecting to the page'
// The actions that work in no page, or go to one and say where.
const ELSEWHERE_ACTIONS: ReadonlySet<BrowserAction['action']> = new Set([
  'tabs',
  'navigate',
  'open',
  'switch',
  'close',
])
const ACTION_LIST = new Intl.ListFormat('en', {
  style: 'long',
  type: 'conjunction',
})

export type BrowserStepView = {
  running: string
  done: string
  failed?: string
  // What the step acts on, as its header says after the label.
  detail?: string
}

function parsedJSON(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function hostname(url: string | undefined): string | undefined {
  return url && URL.canParse(url)
    ? new URL(url).hostname.replace(/^www\./, '')
    : undefined
}

// A browser step as its header names it, from the arguments of its call.
// Arguments still streaming, or of an action this client does not know, name
// no action.
export function describeBrowserStep(args: string | undefined): BrowserStepView {
  const parsed = actionSchema.safeParse(parsedJSON(args ?? ''))
  if (!parsed.success) return UNKNOWN_ACTION
  const action = parsed.data
  if (action.action === 'open' && action.url === SEARCH_DESTINATION)
    return {
      running: 'Searching the web',
      done: 'Searched the web',
      detail: action.text,
    }
  const labels = ACTION_LABELS[action.action]
  const detail =
    action.action === 'navigate' || action.action === 'open'
      ? hostname(action.url)
      : action.action === 'press'
        ? action.key
        : action.action === 'scroll'
          ? action.direction
          : undefined
  return { ...labels, detail }
}

// The step of a reply's timeline that connects the task to a page: its first
// in a browser the reply has not yet gone anywhere in.
export function connectingStep(timeline: TimelineBlock[]): string | undefined {
  for (const block of timeline) {
    if (block.type !== 'tool_call' || block.name !== BROWSER_TOOL) continue
    const parsed = actionSchema.safeParse(parsedJSON(block.arguments ?? ''))
    if (!parsed.success) return undefined
    if (parsed.data.action === 'tabs') continue
    return ELSEWHERE_ACTIONS.has(parsed.data.action) ? undefined : block.id
  }
  return undefined
}

// Why a browser step failed, as the extension answered its call.
export function browserStepFailure(result: unknown): string | undefined {
  const text =
    typeof result === 'object' && result !== null && 'text' in result
      ? result.text
      : undefined
  const answer = typeof text === 'string' ? parsedJSON(text) : undefined
  if (
    typeof answer !== 'object' ||
    answer === null ||
    !('error' in answer) ||
    typeof answer.error !== 'string'
  )
    return undefined
  return 'message' in answer && typeof answer.message === 'string'
    ? answer.message
    : answer.error
}

function resultText(result: unknown): string {
  if (typeof result === 'string') return result
  if (
    typeof result === 'object' &&
    result !== null &&
    'text' in result &&
    typeof result.text === 'string'
  )
    return result.text
  return JSON.stringify(result, null, 2)
}

function BrowserStepLabel({
  view,
  running,
  connects = false,
  failure,
}: {
  view: BrowserStepView
  running: boolean
  connects?: boolean
  failure?: string
}) {
  if (running && connects)
    return <span className="font-medium">{CONNECTING_LABEL}</span>
  return (
    <span>
      <span className="font-medium">
        {running
          ? view.running
          : failure && view.failed
            ? view.failed
            : view.done}
      </span>
      {view.detail && <span className="font-normal"> {view.detail}</span>}
      {failure && <span className="font-normal"> — {failure}</span>}
    </span>
  )
}

// A small picture of the page as a step saw it, after the step's label, and
// how many more its steps took.
function CaptureThumbnail({ src, more = 0 }: { src: string; more?: number }) {
  return (
    <span className="flex items-center gap-1" aria-hidden="true">
      <img
        src={src}
        alt=""
        className="h-5 w-8 rounded-[3px] border border-border-subtle object-cover object-top"
      />
      {more > 0 && (
        <span className="text-xs tabular-nums text-content-muted">+{more}</span>
      )}
    </span>
  )
}

// A browser action the reply took: what it did, and what it saw of the page
// afterwards.
export function BrowserStep({
  block,
  running,
  connects = false,
  inGroup = false,
}: {
  block: TimelineBlock
  running: boolean
  // The step is the one that connects the task to a page.
  connects?: boolean
  // A step of a group shows its details in the group's box.
  inGroup?: boolean
}) {
  const [isExpanded, setIsExpanded] = useState(false)
  const detailsId = useId()
  const capture = useCaptures().get(block.id)
  const view = describeBrowserStep(block.arguments)
  const failure = browserStepFailure(block.result)
  const hasResult = block.result !== undefined && !failure
  // A step of a group leaves the browser's logo to the group's header.
  const marked = !inGroup
  return (
    <div>
      <StepHeader
        label={
          <BrowserStepLabel
            view={view}
            running={running}
            connects={connects}
            failure={failure}
          />
        }
        extra={capture && <CaptureThumbnail src={capture} />}
        isRunning={running}
        runningIcon={marked ? <ChromeLogo active /> : undefined}
        icon={marked ? <ChromeLogo /> : undefined}
        startedAt={block.startedAt}
        isExpanded={isExpanded}
        onToggle={() => setIsExpanded((value) => !value)}
        detailsId={hasResult ? detailsId : undefined}
        labelClassName={failure ? 'text-destructive/80' : undefined}
      />
      {hasResult && (
        <StepDetails id={detailsId} isExpanded={isExpanded} inGroup={inGroup}>
          {/* A step that took a picture of the page shows it, in place of
              what the picture's answer told the model of it. */}
          {capture ? (
            <img
              src={capture}
              alt="The page as this step saw it"
              className="w-full rounded-md border border-border-subtle"
            />
          ) : (
            <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-content-primary/70">
              {resultText(block.result)}
            </pre>
          )}
        </StepDetails>
      )}
    </div>
  )
}

export type WorkBlock = {
  block: TimelineBlock
  // The reply is still thinking in this block, or still taking its action.
  running: boolean
  // The block is the step that connects the task to a page.
  connects?: boolean
}

const actionsNoun = (count: number) =>
  count === 1 ? 'a browser action' : `${count} browser actions`

// What the steps did, in the order each kind first appears, as "Thought and
// took 3 browser actions".
export function describeWork(blocks: WorkBlock[]): string {
  const actions = blocks.filter(
    ({ block }) => block.type === 'tool_call',
  ).length
  const kinds = new Map<string, string>()
  for (const { block } of blocks) {
    if (kinds.has(block.type)) continue
    kinds.set(
      block.type,
      block.type === 'thinking' ? 'thought' : `took ${actionsNoun(actions)}`,
    )
  }
  const description = ACTION_LIST.format(kinds.values())
  return description.charAt(0).toUpperCase() + description.slice(1)
}

function liveLabel(blocks: WorkBlock[], isDarkMode: boolean): ReactNode {
  const last = blocks[blocks.length - 1]
  if (last?.running && last.block.type === 'thinking')
    return <ThinkingLabel summary="" isDarkMode={isDarkMode} />
  if (last?.running)
    return (
      <BrowserStepLabel
        view={describeBrowserStep(last.block.arguments)}
        running
        connects={last.connects}
      />
    )
  return <span className="font-medium">Working</span>
}

// Consecutive thinking and browser steps of a reply, behind one row that
// says what the reply is doing while it works, and what it did afterwards.
export function WorkSteps({
  blocks,
  isActive,
  isDarkMode,
}: {
  blocks: WorkBlock[]
  // The reply is still inside this run of steps.
  isActive: boolean
  isDarkMode: boolean
}) {
  const [isExpanded, setIsExpanded] = useState(false)
  const detailsId = useId()
  const captures = useCaptures()
  const pictures = blocks.flatMap(({ block }) => captures.get(block.id) ?? [])
  const latest = pictures.at(-1)
  const starts = blocks.flatMap(({ block }) =>
    block.startedAt === undefined ? [] : [block.startedAt],
  )
  const browsed = blocks.some(({ block }) => block.type === 'tool_call')
  return (
    <div>
      <StepHeader
        label={
          isActive ? (
            liveLabel(blocks, isDarkMode)
          ) : (
            <span className="font-medium">{describeWork(blocks)}</span>
          )
        }
        extra={
          latest && <CaptureThumbnail src={latest} more={pictures.length - 1} />
        }
        isRunning={isActive}
        runningIcon={browsed ? <ChromeLogo active /> : undefined}
        icon={browsed ? <ChromeLogo /> : undefined}
        startedAt={starts.length > 0 ? Math.min(...starts) : undefined}
        isExpanded={isExpanded}
        onToggle={() => setIsExpanded((value) => !value)}
        detailsId={detailsId}
      />
      <StepDetails
        id={detailsId}
        isExpanded={isExpanded}
        boxClassName="divide-y divide-border-subtle"
      >
        {blocks.map(({ block, running, connects }) => (
          <div key={block.id} className="px-3 py-1">
            {block.type === 'thinking' ? (
              <ThoughtProcess
                thoughts={block.content ?? ''}
                isDarkMode={isDarkMode}
                isThinking={running}
                thinkingDuration={block.duration}
                startedAt={block.startedAt}
                inGroup
              />
            ) : (
              <BrowserStep
                block={block}
                running={running}
                connects={connects}
                inGroup
              />
            )}
          </div>
        ))}
      </StepDetails>
    </div>
  )
}
