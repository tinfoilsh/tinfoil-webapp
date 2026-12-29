import type {
  Attachment,
  Chat,
  Compaction,
  ConnectorCallStatus,
  Message,
  PromptInjectionCheckStatus,
  PromptInjectionSummary,
  ResearchSubtopicTask,
  TimelineBlock,
  TimelineBunkerStepBlock,
  TimelineResearchSubtopicsBlock,
  TitleState,
  Annotation as UIAnnotation,
  WebDownloadState,
  WebSearchSource,
} from '@/components/chat/types'
import {
  DEFAULT_CHAT_TITLE,
  GIF_IMAGE_TYPE,
  PLACEHOLDER_CHAT_TITLE,
} from '@/constants/chat'
import { isTimerTool } from '@tinfoil/chat-client/timers'
import {
  BUNKER_FAILURE_CODES,
  BUNKER_TOOLS,
  CHAT_END,
  COMPACTION_ROLE,
  RESEARCH_TOOLS,
  WIDGET_PREFIX,
} from './protocol'
import type {
  BunkerCallVerification,
  ConnectorCall,
  QueueItem,
  ThreadSort,
  ThreadSummary,
  MessageAttachment as WireAttachment,
  TimelineBlock as WireBlock,
  Message as WireMessage,
} from './types'

const SEARCH_STATUS = {
  running: 'searching',
  completed: 'completed',
  failed: 'failed',
} as const
const FETCH_STATUS = {
  running: 'fetching',
  completed: 'completed',
  failed: 'failed',
} as const
const DOWNLOAD_STATUS = {
  running: 'downloading',
  completed: 'completed',
  failed: 'failed',
} as const
type ToolStatus = keyof typeof SEARCH_STATUS

// The roles and title states this client knows. A later harness may send
// others.
const ROLES: ReadonlySet<string> = new Set<Message['role']>([
  'user',
  'assistant',
])
const TITLE_STATES: ReadonlySet<string> = new Set<TitleState>([
  'placeholder',
  'generated',
  'manual',
])
const INJECTION_STATUSES: ReadonlySet<string> =
  new Set<PromptInjectionCheckStatus>([
    'passed',
    'blocked',
    'unavailable',
    'disabled',
  ])

const isTitleState = (state: string): state is TitleState =>
  TITLE_STATES.has(state)

const injectionStatus = (
  value: string | undefined,
): PromptInjectionCheckStatus | undefined =>
  value && INJECTION_STATUSES.has(value)
    ? (value as PromptInjectionCheckStatus)
    : undefined

function promptInjectionSummary(
  raw: NonNullable<WireBlock['display']>['promptInjection'],
): PromptInjectionSummary | undefined {
  const status = injectionStatus(raw?.status)
  if (!status) return undefined
  return {
    status,
    ...(raw?.passed !== undefined ? { passed: raw.passed } : {}),
    ...(raw?.blocked !== undefined ? { blocked: raw.blocked } : {}),
  }
}

function mapDisplaySources(
  sources: NonNullable<WireBlock['display']>['sources'] | undefined,
): WebSearchSource[] {
  return (sources ?? []).map(({ url, title, snippet, injectionCheck }) => {
    const check = injectionStatus(injectionCheck)
    return {
      url,
      title,
      ...(snippet !== undefined ? { snippet } : {}),
      ...(check ? { injectionCheck: check } : {}),
    }
  })
}

// A tool status this client does not know shows as completed.
const toolStatus = (status: string): ToolStatus =>
  Object.hasOwn(SEARCH_STATUS, status) ? (status as ToolStatus) : 'completed'

const BUNKER_TOOL_NAMES: ReadonlySet<string> = new Set(
  Object.values(BUNKER_TOOLS),
)
const RESEARCH_TOOL_NAMES: ReadonlySet<string> = new Set(
  Object.values(RESEARCH_TOOLS),
)

const isShownTool = (name = '') =>
  name === 'web_search' ||
  name === 'web_fetch' ||
  isTimerTool(name) ||
  name.startsWith(WIDGET_PREFIX) ||
  BUNKER_TOOL_NAMES.has(name) ||
  RESEARCH_TOOL_NAMES.has(name)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function parsed(text = ''): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

// The pages a fetch reads, as its arguments name them; while they stream,
// the page the harness reports, if it reported one yet.
function fetchedUrls(block: WireBlock): string[] {
  const args = parsed(block.arguments)
  const urls = (isRecord(args) ? [args.urls, args.url].flat() : []).filter(
    (url): url is string => typeof url === 'string' && url !== '',
  )
  if (urls.length) return urls
  return block.display?.url ? [block.display.url] : []
}

// The pages a fetch's result lists as not read.
function unreadUrls(result: unknown): Set<string> {
  const failed =
    isRecord(result) && Array.isArray(result.failed) ? result.failed : []
  return new Set(
    failed.flatMap((page) =>
      isRecord(page) && typeof page.url === 'string' ? [page.url] : [],
    ),
  )
}

// The summary a Bunker tool's arguments give for the user, once they parse.
function bunkerSummary(args: unknown): string | undefined {
  const summary = isRecord(args) ? args.summary : undefined
  return typeof summary === 'string' && summary.trim()
    ? summary.trim()
    : undefined
}

const text = (value: unknown) => (typeof value === 'string' ? value : '')

function bunkerTool(name: string | undefined): TimelineBunkerStepBlock['tool'] {
  switch (name) {
    case BUNKER_TOOLS.export:
      return 'bunker_export'
    case BUNKER_TOOLS.viewImage:
      return 'bunker_view_image'
    case BUNKER_TOOLS.publishArtifact:
      return 'bunker_publish_artifact'
    default:
      return 'remote_bash'
  }
}

// What a call names and returned, for the Bunker panel: remote_bash's
// script and output, or bunker_export's path and the file it saved. A value
// of an unexpected shape is left out.
function bunkerDetails(
  block: WireBlock,
  args: unknown,
): Partial<TimelineBunkerStepBlock> {
  const value =
    typeof block.result === 'string' ? parsed(block.result) : block.result
  const result = isRecord(value) ? value : {}
  const named = isRecord(args) ? args : {}
  if (block.name === BUNKER_TOOLS.export)
    return {
      ...(typeof named.path === 'string' ? { path: named.path } : {}),
      ...(typeof result.attachmentId === 'string' &&
      typeof result.fileName === 'string'
        ? {
            saved: {
              attachmentId: result.attachmentId,
              fileName: result.fileName,
              ...(typeof result.size === 'number' ? { size: result.size } : {}),
            },
          }
        : {}),
    }
  if (block.name === BUNKER_TOOLS.viewImage)
    return {
      ...(typeof named.path === 'string' ? { path: named.path } : {}),
      ...(typeof result.fileName === 'string'
        ? {
            viewed: {
              fileName: result.fileName,
              ...(typeof result.size === 'number' ? { size: result.size } : {}),
              ...(typeof result.width === 'number'
                ? { width: result.width }
                : {}),
              ...(typeof result.height === 'number'
                ? { height: result.height }
                : {}),
              ...(typeof result.tiles === 'number'
                ? { tiles: result.tiles }
                : {}),
            },
          }
        : {}),
    }
  if (block.name === BUNKER_TOOLS.publishArtifact)
    return {
      ...(typeof named.path === 'string' ? { path: named.path } : {}),
      ...(typeof result.artifactId === 'string' &&
      typeof result.title === 'string' &&
      typeof result.kind === 'string'
        ? {
            published: {
              artifactId: result.artifactId,
              title: result.title,
              kind: result.kind,
              ...(typeof result.size === 'number' ? { size: result.size } : {}),
            },
          }
        : {}),
    }
  return {
    ...(typeof named.script === 'string' ? { script: named.script } : {}),
    ...(typeof result.exitCode === 'number'
      ? {
          output: {
            exitCode: result.exitCode,
            stdout: text(result.stdout),
            stderr: text(result.stderr),
            truncated: result.truncated === true,
          },
        }
      : {}),
  }
}

// When the harness verified the Bunker a call ran in, as its result's
// metadata says, in epoch milliseconds.
function bunkerVerifiedAt(block: WireBlock): number | undefined {
  const bunker:
    Partial<Record<keyof BunkerCallVerification, unknown>> | undefined =
    isRecord(block.metadata) && isRecord(block.metadata.bunker)
      ? block.metadata.bunker
      : undefined
  const verifiedAt =
    typeof bunker?.verifiedAt === 'string' ? Date.parse(bunker.verifiedAt) : NaN
  return Number.isFinite(verifiedAt) ? verifiedAt : undefined
}

// A Bunker tool's result that is a `BunkerToolFailure`: the call did not
// run or did not finish. Its `code` names why, when the harness knows.
function bunkerFailure(result: unknown): { code?: unknown } | undefined {
  const value = typeof result === 'string' ? parsed(result) : result
  return isRecord(value) &&
    (value.error !== undefined || value.code !== undefined)
    ? value
    : undefined
}

// The exit codes of a command the Bunker cut off: 124 when it ran out of
// time, 137 when it was killed for printing too much. Any other exit, as
// `grep` finding nothing or `diff` finding a difference, is the command's
// own answer, not a failed step.
const CUT_OFF_EXITS: ReadonlySet<unknown> = new Set([124, 137])

// How a Bunker tool's call went. It runs until its result arrives. A call
// the reply's stop cut off did not fail: one left without a result once the
// reply ended, one whose failure says the stop cut it off, and, with
// `cutByStop`, one the harness answered with a failure that names no cause,
// as a harness that does not name that code answers each call a stop cuts
// off.
function bunkerStepStatus(
  block: WireBlock,
  streaming: boolean,
  cutByStop: boolean,
  shared: boolean,
): TimelineBunkerStepBlock['status'] {
  const { result } = block
  if (result === undefined || result === null) {
    if (streaming) return 'running'
    if (shared && block.complete !== false && !cutByStop) return 'completed'
    return 'stopped'
  }
  const failure = bunkerFailure(result)
  if (failure)
    return failure.code === BUNKER_FAILURE_CODES.callStopped ||
      (cutByStop && failure.code === undefined)
      ? 'stopped'
      : 'failed'
  const value = typeof result === 'string' ? parsed(result) : result
  return isRecord(value) && CUT_OFF_EXITS.has(value.exitCode)
    ? 'failed'
    : 'completed'
}

function bunkerStep(
  block: WireBlock,
  streaming: boolean,
  cutByStop: boolean,
  starting: boolean,
  shared: boolean,
): TimelineBunkerStepBlock {
  const args = parsed(block.arguments)
  const summary = bunkerSummary(args)
  const status = bunkerStepStatus(block, streaming, cutByStop, shared)
  const code = bunkerFailure(block.result)?.code
  const verifiedAt = bunkerVerifiedAt(block)
  return {
    type: 'bunker_step',
    id: block.id,
    tool: bunkerTool(block.name),
    ...(summary ? { summary } : {}),
    ...bunkerDetails(block, args),
    ...(verifiedAt !== undefined ? { verifiedAt } : {}),
    status,
    ...(status === 'running' && starting ? { starting } : {}),
    ...(status === 'failed' && typeof code === 'string'
      ? { failureCode: code }
      : {}),
    startedAt: block.startedAt,
    endedAt: block.endedAt,
  }
}

const isBunkerCall = (block: WireBlock) =>
  block.type === 'tool_call' && BUNKER_TOOL_NAMES.has(block.name ?? '')

// The least or greatest of the times known.
function bound(
  pick: (...values: number[]) => number,
  ...values: (number | undefined)[]
): number | undefined {
  const known = values.filter((value) => value !== undefined)
  return known.length ? pick(...known) : undefined
}

// Back-to-back page reads show as one step, from the first read's start to
// the last one's end.
function mergedReads(timeline: TimelineBlock[]): TimelineBlock[] {
  const merged: TimelineBlock[] = []
  for (const block of timeline) {
    const last = merged.at(-1)
    if (block.type === 'url_fetches' && last?.type === 'url_fetches') {
      merged[merged.length - 1] = {
        ...last,
        fetches: [...last.fetches, ...block.fetches],
        startedAt: bound(Math.min, last.startedAt, block.startedAt),
        // A read that never ended counts until it started, as it does alone.
        endedAt: bound(
          Math.max,
          last.endedAt ?? last.startedAt,
          block.endedAt ?? block.startedAt,
        ),
      }
      continue
    }
    if (block.type === 'web_download' && last?.type === 'web_download') {
      merged[merged.length - 1] = {
        ...last,
        downloads: [...last.downloads, ...block.downloads],
        startedAt: bound(Math.min, last.startedAt, block.startedAt),
        endedAt: bound(
          Math.max,
          last.endedAt ?? last.startedAt,
          block.endedAt ?? block.startedAt,
        ),
      }
      continue
    }
    merged.push(block)
  }
  return merged
}

const SUBTOPIC_TITLE_LIMIT = 120

function subtopicProgressNotes(block: WireBlock): string[] {
  const raw = Array.isArray(block.progress)
    ? block.progress
    : isRecord(block.activity) && Array.isArray(block.activity.output)
      ? block.activity.output
      : []
  return raw
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter(Boolean)
}

function subtopicTasksFromArgs(
  args: unknown,
): Array<{ id: string; title: string }> {
  const tasks = isRecord(args) && Array.isArray(args.tasks) ? args.tasks : []
  return tasks.flatMap((entry, index) => {
    if (!isRecord(entry)) return []
    const rawTitle =
      (typeof entry.title === 'string' && entry.title.trim()) ||
      (typeof entry.question === 'string' && entry.question.trim()) ||
      ''
    const title = Array.from(rawTitle).slice(0, SUBTOPIC_TITLE_LIMIT).join('')
    if (!title) return []
    const id =
      (typeof entry.id === 'string' && entry.id.trim()) ||
      `subtask-${index + 1}`
    return [{ id, title }]
  })
}

function subtopicNoteForTitle(
  notes: readonly string[],
  title: string,
): { latestNote?: string; finishedStatus?: 'completed' | 'failed' } {
  const prefix = `[${title}] `
  let latestNote: string | undefined
  let finishedStatus: 'completed' | 'failed' | undefined
  for (const note of notes) {
    if (!note.startsWith(prefix)) continue
    const detail = note.slice(prefix.length).trim()
    if (!detail) continue
    latestNote = detail
    if (/^completed\b/.test(detail)) finishedStatus = 'completed'
    else if (/^failed\b/.test(detail)) finishedStatus = 'failed'
  }
  return { latestNote, finishedStatus }
}

function researchSubtopicsBlock(
  block: WireBlock,
  streaming: boolean,
  cutByStop: boolean,
  shared: boolean,
): TimelineResearchSubtopicsBlock {
  const args = parsed(block.arguments)
  const argTasks = subtopicTasksFromArgs(args)
  const progressNotes = subtopicProgressNotes(block)
  const timing = { startedAt: block.startedAt, endedAt: block.endedAt }
  if (block.result === undefined || block.result === null) {
    const status: TimelineResearchSubtopicsBlock['status'] = streaming
      ? 'running'
      : shared && block.complete !== false && !cutByStop
        ? 'completed'
        : 'stopped'
    const tasks: ResearchSubtopicTask[] = argTasks.map(({ id, title }) => {
      const { latestNote, finishedStatus } = subtopicNoteForTitle(
        progressNotes,
        title,
      )
      return {
        id,
        title,
        status: finishedStatus ?? status,
        ...(latestNote ? { latestNote } : {}),
      }
    })
    return {
      type: 'research_subtopics',
      id: block.id,
      status,
      tasks,
      progressNotes,
      ...timing,
    }
  }
  const value =
    typeof block.result === 'string' ? parsed(block.result) : block.result
  if (isRecord(value) && value.error !== undefined) {
    return {
      type: 'research_subtopics',
      id: block.id,
      status: 'failed',
      tasks: argTasks.map(({ id, title }) => ({
        id,
        title,
        status: 'failed',
      })),
      progressNotes,
      ...timing,
    }
  }
  const resultTasks =
    isRecord(value) && Array.isArray(value.tasks) ? value.tasks : null
  const tasks: ResearchSubtopicTask[] = resultTasks
    ? resultTasks.flatMap((entry, index) => {
        if (!isRecord(entry)) return []
        const fallback = argTasks[index]
        const rawTitle =
          (typeof entry.title === 'string' && entry.title.trim()) ||
          fallback?.title ||
          ''
        const title = Array.from(rawTitle)
          .slice(0, SUBTOPIC_TITLE_LIMIT)
          .join('')
        if (!title) return []
        const id =
          (typeof entry.id === 'string' && entry.id.trim()) ||
          fallback?.id ||
          `subtask-${index + 1}`
        const status: ResearchSubtopicTask['status'] =
          entry.status === 'failed' ? 'failed' : 'completed'
        const { latestNote } = subtopicNoteForTitle(progressNotes, title)
        return [
          {
            id,
            title,
            status,
            ...(typeof entry.searches === 'number'
              ? { searches: entry.searches }
              : {}),
            ...(typeof entry.pagesRead === 'number'
              ? { pagesRead: entry.pagesRead }
              : {}),
            ...(typeof entry.commandsRun === 'number'
              ? { commandsRun: entry.commandsRun }
              : {}),
            ...(latestNote ? { latestNote } : {}),
          },
        ]
      })
    : argTasks.map(({ id, title }) => ({ id, title, status: 'completed' }))
  const status: TimelineResearchSubtopicsBlock['status'] =
    tasks.length > 0 && tasks.every((task) => task.status === 'failed')
      ? 'failed'
      : 'completed'
  return {
    type: 'research_subtopics',
    id: block.id,
    status,
    tasks,
    progressNotes,
    ...timing,
  }
}

// A web search or page fetch shows what the harness reports of it. A call
// it reports nothing of yet runs while its reply streams; one still running
// once the reply stopped was cut off. A fetch shows once it names a page.
function toolBlock(
  block: WireBlock,
  streaming: boolean,
  cutByStop = false,
  starting = false,
  shared = false,
): TimelineBlock | null {
  if (BUNKER_TOOL_NAMES.has(block.name ?? ''))
    return bunkerStep(block, streaming, cutByStop, starting, shared)
  if (block.name === RESEARCH_TOOLS.subtopics)
    return researchSubtopicsBlock(block, streaming, cutByStop, shared)
  if (block.name === RESEARCH_TOOLS.steer) {
    const args = parsed(block.arguments)
    const content =
      isRecord(args) && typeof args.content === 'string'
        ? args.content.trim()
        : ''
    if (!content) return null
    return {
      type: 'research_steer',
      id: block.id,
      content,
      startedAt: block.startedAt,
      endedAt: block.endedAt,
    }
  }
  const toolCallId = block.toolCallId ?? block.id
  const { display } = block
  const reported = display && toolStatus(display.status)
  const status = streaming
    ? (reported ?? 'running')
    : reported === 'completed'
      ? 'completed'
      : 'failed'
  const timing = { startedAt: block.startedAt, endedAt: block.endedAt }
  if (block.name === 'web_search') {
    const promptInjection = promptInjectionSummary(display?.promptInjection)
    const searchStatus =
      status === 'completed' && promptInjection?.status === 'blocked'
        ? 'blocked'
        : SEARCH_STATUS[status]
    return {
      type: 'web_search',
      id: block.id,
      state: {
        query: display?.query,
        status: searchStatus,
        sources: mapDisplaySources(display?.sources),
        ...(promptInjection ? { promptInjection } : {}),
      },
      ...timing,
    }
  }
  if (block.name === 'web_fetch') {
    const urls = fetchedUrls(block)
    if (!urls.length) return null
    const unread = unreadUrls(block.result)
    const sources = mapDisplaySources(display?.sources)
    const sourceChecks = new Map<string, PromptInjectionCheckStatus>()
    for (const source of sources) {
      if (source.injectionCheck)
        sourceChecks.set(source.url, source.injectionCheck)
    }
    const failedChecks = new Map<
      string,
      PromptInjectionCheckStatus | undefined
    >()
    for (const entry of display?.failed ?? []) {
      failedChecks.set(entry.url, injectionStatus(entry.injectionCheck))
    }
    const batchInjection = promptInjectionSummary(display?.promptInjection)
    return {
      type: 'url_fetches',
      id: block.id,
      ...timing,
      fetches: urls.map((url, index) => {
        const failedCheck = failedChecks.get(url)
        const isFailed = failedChecks.has(url) || unread.has(url)
        let fetchStatus: 'fetching' | 'completed' | 'failed' | 'blocked'
        let check: PromptInjectionCheckStatus | undefined
        if (status === 'running') {
          fetchStatus = FETCH_STATUS.running
        } else if (status === 'failed') {
          fetchStatus = 'failed'
          check =
            batchInjection?.status === 'unavailable'
              ? 'unavailable'
              : failedCheck
        } else if (isFailed) {
          fetchStatus = failedCheck === 'blocked' ? 'blocked' : 'failed'
          check = failedCheck
        } else {
          fetchStatus = 'completed'
          check = sourceChecks.get(url)
        }
        return {
          id: index ? `${toolCallId}-${index}` : toolCallId,
          url,
          status: fetchStatus,
          sources: sources.filter((source) => source.url === url),
          ...(check ? { injectionCheck: check } : {}),
        }
      }),
    }
  }
  if (isTimerTool(block.name)) {
    return {
      type: 'timer_call',
      id: block.id,
      toolCallId,
      name: block.name ?? '',
      ...(block.result !== undefined ? { result: block.result } : {}),
      ...timing,
    }
  }
  if (block.name === RESEARCH_TOOLS.webDownload) {
    const resultValue =
      typeof block.result === 'string' ? parsed(block.result) : block.result
    const finalUrl =
      isRecord(resultValue) &&
      typeof resultValue.finalUrl === 'string' &&
      resultValue.finalUrl.trim()
        ? resultValue.finalUrl.trim()
        : undefined
    const resultUrl =
      isRecord(resultValue) &&
      typeof resultValue.url === 'string' &&
      resultValue.url.trim()
        ? resultValue.url.trim()
        : undefined
    const rawUrl =
      fetchedUrls(block)[0] ?? resultUrl ?? display?.sources?.[0]?.url
    const url = finalUrl ?? rawUrl
    if (!url) return null
    const unread = unreadUrls(resultValue)
    const resultPages =
      isRecord(resultValue) && Array.isArray(resultValue.pages)
        ? resultValue.pages.flatMap((page) =>
            isRecord(page) && typeof page.url === 'string' && page.url
              ? [
                  {
                    url: page.url,
                    title:
                      typeof page.title === 'string'
                        ? page.title
                        : 'Downloaded file',
                    ...(typeof page.injectionCheck === 'string'
                      ? { injectionCheck: page.injectionCheck }
                      : {}),
                  },
                ]
              : [],
          )
        : []
    const sources = display?.sources?.length
      ? mapDisplaySources(display.sources)
      : mapDisplaySources(resultPages)
    const resultFailedEntries =
      isRecord(resultValue) && Array.isArray(resultValue.failed)
        ? resultValue.failed
        : undefined
    const failedEntry =
      display?.failed?.[0] ??
      (isRecord(resultFailedEntries?.[0]) ? resultFailedEntries[0] : undefined)
    const failedCheck =
      failedEntry && typeof failedEntry.injectionCheck === 'string'
        ? injectionStatus(failedEntry.injectionCheck)
        : undefined
    const rawPromptInjection =
      display?.promptInjection ??
      (isRecord(resultValue) && isRecord(resultValue.promptInjection)
        ? (resultValue.promptInjection as NonNullable<
            WireBlock['display']
          >['promptInjection'])
        : undefined)
    const batchInjection = promptInjectionSummary(rawPromptInjection)
    const hasResultPages = resultPages.length > 0
    const hasNoResultFailed =
      !resultFailedEntries || resultFailedEntries.length === 0
    const completedFromResult =
      isRecord(resultValue) &&
      resultValue.error === undefined &&
      (hasResultPages || hasNoResultFailed)
    const downloadToolStatus: ToolStatus = reported
      ? status
      : block.result === undefined || block.result === null
        ? streaming
          ? 'running'
          : 'failed'
        : completedFromResult
          ? 'completed'
          : 'failed'
    const isFailed =
      (display?.failed?.length ?? 0) > 0 ||
      unread.size > 0 ||
      (isRecord(resultValue) && resultValue.error !== undefined) ||
      (!hasResultPages && !hasNoResultFailed)
    const hasBlockedCheck =
      failedCheck === 'blocked' ||
      batchInjection?.status === 'blocked' ||
      sources.some((source) => source.injectionCheck === 'blocked')
    const hasUnavailableCheck =
      failedCheck === 'unavailable' ||
      batchInjection?.status === 'unavailable' ||
      sources.some((source) => source.injectionCheck === 'unavailable')
    let downloadStatus: WebDownloadState['status']
    let check: PromptInjectionCheckStatus | undefined
    if (downloadToolStatus === 'running') {
      downloadStatus = DOWNLOAD_STATUS.running
    } else if (hasBlockedCheck) {
      downloadStatus = 'blocked'
      check = 'blocked'
    } else if (hasUnavailableCheck) {
      downloadStatus = 'failed'
      check = 'unavailable'
    } else if (downloadToolStatus === 'failed' || isFailed) {
      downloadStatus = 'failed'
      check = failedCheck
    } else {
      downloadStatus = 'completed'
      check =
        sources.find((source) => source.injectionCheck)?.injectionCheck ??
        batchInjection?.status
    }
    const contentType =
      isRecord(resultValue) && typeof resultValue.contentType === 'string'
        ? resultValue.contentType
        : undefined
    const sizeBytes =
      isRecord(resultValue) && typeof resultValue.sizeBytes === 'number'
        ? resultValue.sizeBytes
        : undefined
    return {
      type: 'web_download',
      id: block.id,
      ...timing,
      downloads: [
        {
          id: toolCallId,
          url,
          status: downloadStatus,
          sources,
          ...(check ? { injectionCheck: check } : {}),
          ...(contentType ? { contentType } : {}),
          ...(sizeBytes !== undefined ? { sizeBytes } : {}),
        },
      ],
    }
  }
  return {
    ...block,
    type: 'tool_call',
    toolCallId,
    name: block.name ?? '',
    arguments: block.arguments ?? '',
  }
}

// What a tool's result says it returned, when it is text.
function outputOf(result: unknown): string | undefined {
  return isRecord(result) && typeof result.output === 'string'
    ? result.output
    : undefined
}

// A call to a connector's tool shows what the harness reports of it, as a
// search does. A call the user declined, or did not answer in time, says so;
// an answer of a status this client does not know shows as declined. Only a
// call of the reply still running waits for the user's approval.
function connectorCallBlock(
  block: WireBlock,
  connector: ConnectorCall,
  reported: ToolStatus,
  streaming: boolean,
): TimelineBlock {
  const { approval } = connector
  const answered =
    approval && approval.status !== 'pending' && approval.status !== 'approved'
  const status: ConnectorCallStatus = answered
    ? approval.status === 'expired'
      ? 'expired'
      : 'declined'
    : streaming
      ? reported
      : reported === 'completed'
        ? 'completed'
        : 'failed'
  const output = outputOf(block.result)
  return {
    type: 'connector_call',
    id: block.id,
    toolCallId: block.toolCallId ?? block.id,
    connector: { id: connector.id, name: connector.name, url: connector.url },
    tool: connector.tool,
    ...(connector.title ? { title: connector.title } : {}),
    status,
    arguments: block.arguments ?? '',
    ...(output !== undefined ? { output } : {}),
    ...(status === 'running' && approval?.status === 'pending' && approval.id
      ? {
          approval: {
            id: approval.id,
            ...(approval.expiresAt ? { expiresAt: approval.expiresAt } : {}),
          },
        }
      : {}),
    startedAt: block.startedAt,
    endedAt: block.endedAt,
  }
}

// What a view shows of an attachment, which a stored chat's, a device chat's
// and a share's attachments all hold.
type ViewedAttachment = Pick<
  WireAttachment,
  | 'id'
  | 'kind'
  | 'fileName'
  | 'mimeType'
  | 'size'
  | 'textContent'
  | 'thumbnail'
  | 'hasOriginal'
  | 'originalFileName'
  | 'originalMimeType'
>

export function attachmentView(a: ViewedAttachment): Attachment {
  // A type the original names counts only when the chat keeps that file.
  const animated =
    a.kind === 'image' &&
    (a.mimeType === GIF_IMAGE_TYPE ||
      (!!a.hasOriginal && a.originalMimeType === GIF_IMAGE_TYPE))
  return {
    id: a.id,
    type: a.kind === 'image' ? 'image' : 'document',
    fileName: a.fileName,
    mimeType: a.mimeType,
    fileSize: a.size,
    textContent: a.textContent,
    thumbnailBase64: a.thumbnail ?? undefined,
    ...(a.hasOriginal ? { hasOriginal: true } : {}),
    ...(a.originalFileName ? { originalFileName: a.originalFileName } : {}),
    ...(a.originalMimeType ? { originalMimeType: a.originalMimeType } : {}),
    ...(animated ? { animated: true } : {}),
  }
}
// The files a reply's Bunker exports saved, as each call's result names
// them, so one shows as soon as its call ends rather than once the reply is
// stored, which lists it among the reply's attachments.
function exportedAttachments(blocks: readonly WireBlock[]): ViewedAttachment[] {
  return blocks.flatMap((block) => {
    if (block.type !== 'tool_call' || block.name !== BUNKER_TOOLS.export)
      return []
    const attachment = isRecord(block.metadata)
      ? block.metadata.attachment
      : undefined
    return isRecord(attachment) &&
      typeof attachment.id === 'string' &&
      typeof attachment.fileName === 'string'
      ? [attachment as unknown as ViewedAttachment]
      : []
  })
}
// A reply's attachments, with those its exports saved that it does not list
// yet.
function replyAttachments(
  listed: readonly ViewedAttachment[] = [],
  blocks: readonly WireBlock[],
): ViewedAttachment[] | undefined {
  const ids = new Set(listed.map(({ id }) => id))
  const exported = exportedAttachments(blocks).filter(({ id }) => {
    if (ids.has(id)) return false
    ids.add(id)
    return true
  })
  return exported.length ? [...listed, ...exported] : undefined
}
// A queued turn's attachments that can be shown. One the chat already holds
// is named by its id alone.
export function queuedAttachmentViews(
  attachments: QueueItem['attachments'],
): Attachment[] {
  return attachments.flatMap(({ id, kind, fileName, mimeType, ...rest }) =>
    id && kind && fileName !== undefined
      ? [
          attachmentView({
            id,
            kind,
            fileName,
            mimeType: mimeType ?? '',
            ...rest,
          }),
        ]
      : [],
  )
}
// A message of a role this client knows.
type Known<M> = M & { role: Message['role'] }
export type ShownMessage = Known<WireMessage>

// The messages a chat shows, without those whose role this client does not
// know. The message actions name a message by its index among them.
export const shownMessages = <M extends Pick<WireMessage, 'role'>>(
  messages: readonly M[],
) => messages.filter((message): message is Known<M> => ROLES.has(message.role))
// The compaction markers a chat shows, by the id of the shown message each
// shows before, or by CHAT_END for one after the last message. A marker
// whose summary is being written shows only while the chat's run goes on to
// write it.
export function compactionViews(
  messages: readonly WireMessage[],
  running: boolean,
): Record<string, Compaction> {
  const views: Record<string, Compaction> = {}
  let pending: Compaction | undefined
  for (const message of messages) {
    if (message.role === COMPACTION_ROLE) {
      if (message.compaction)
        pending = {
          id: message.id,
          isRunning: false,
          summary: message.content ?? '',
          messageCount: message.compaction.messages,
        }
      else if (running) {
        const startedAt = Date.parse(message.createdAt)
        pending = {
          id: message.id,
          isRunning: true,
          summary: '',
          messageCount: 0,
          ...(Number.isNaN(startedAt) ? {} : { startedAt }),
        }
      }
    } else if (pending && ROLES.has(message.role)) {
      views[message.id] = pending
      pending = undefined
    }
  }
  if (pending) views[CHAT_END] = pending
  return views
}
// The compaction marker a run of the chat just completed, with the number of
// messages its summary covers, while the chat holds it.
export function compactedView(state: {
  compacted?: string
  messages: readonly WireMessage[]
}): { id: string; messageCount: number } | undefined {
  const marker = state.messages.find(
    ({ id, role }) => id === state.compacted && role === COMPACTION_ROLE,
  )
  return marker?.compaction
    ? { id: marker.id, messageCount: marker.compaction.messages }
    : undefined
}
// Whether compacting the chat on request has anything to summarize, as the
// harness decides it. A turn that compacts the latest exchange too needs a
// reply after the latest compaction marker. Any other needs a message after
// that marker that comes before the last question, which the harness keeps
// with its reply.
export function compactable(
  messages: readonly WireMessage[],
  includingLatest: boolean,
): boolean {
  const marker = messages.findLastIndex(({ role }) => role === COMPACTION_ROLE)
  if (includingLatest)
    return messages.findLastIndex(({ role }) => role === 'assistant') > marker
  return messages.findLastIndex(({ role }) => role === 'user') > marker + 1
}
// A message as the view shows it, with the latest summary of each thinking
// block's reasoning.
export function messageView(
  message: Omit<ShownMessage, 'attachments'> & {
    attachments?: ViewedAttachment[]
  },
  streaming = false,
  summaries: Readonly<Record<string, string>> = {},
  shared = false,
): Message {
  const blocks = message.timeline ?? []
  // Where the Bunker calls that end a stopped reply begin, which are the
  // calls its stop cut off. The harness answers such a call with a failure
  // whose text alone says so, which this client does not read.
  const stopped =
    message.isInterrupted && !streaming
      ? blocks.findLastIndex((block) => !isBunkerCall(block)) + 1
      : blocks.length
  // The reply's first Bunker call is starting the Bunker until any of its
  // Bunker calls has a result.
  const firstBunkerCall = blocks.some(
    (block) => isBunkerCall(block) && block.result != null,
  )
    ? -1
    : blocks.findIndex(isBunkerCall)
  const views = blocks.flatMap<TimelineBlock>((block, index) => {
    // A reply thinks only in its last block: reasoning ends once the reply
    // goes on to text or a tool call.
    if (block.type === 'thinking')
      return {
        ...block,
        type: 'thinking',
        content: block.content ?? '',
        isThinking: streaming && index === blocks.length - 1 && !block.complete,
        ...(summaries[block.id] ? { summary: summaries[block.id] } : {}),
      }
    if (block.type === 'content')
      return { ...block, type: 'content', content: block.content ?? '' }
    // A block of a type this client does not know has no view.
    if (block.type !== 'tool_call') return []
    if (block.display?.connector)
      return connectorCallBlock(
        block,
        block.display.connector,
        toolStatus(block.display.status),
        streaming,
      )
    // A tool that is neither a search, a widget nor a Bunker tool, as the
    // code an older chat ran, has no view.
    if (!isShownTool(block.name)) return []
    return (
      toolBlock(
        block,
        streaming,
        index >= stopped,
        index === firstBunkerCall,
        shared,
      ) ?? []
    )
  })
  const timeline = mergedReads(views)
  return {
    id: message.id,
    role: message.role,
    timestamp: new Date(message.createdAt),
    content:
      message.content ??
      timeline
        .filter((b) => b.type === 'content')
        .map((b) => b.content)
        .join(''),
    timeline,
    quote: message.quote,
    ...(message.answers?.length ? { answers: message.answers } : {}),
    ...(message.spoken?.length ? { spoken: message.spoken } : {}),
    ...(message.model ? { model: message.model } : {}),
    modelDisplayName: message.modelDisplayName,
    attachments: (message.role === 'assistant'
      ? (replyAttachments(message.attachments, blocks) ?? message.attachments)
      : message.attachments
    )?.map(attachmentView),
    annotations: message.annotations?.flatMap(
      ({ type, url_citation }): UIAnnotation[] =>
        url_citation ? [{ type, url_citation }] : [],
    ),
    isError: message.isError,
    isInterrupted: message.isInterrupted,
    ...(message.research ? { research: true } : {}),
  }
}
// A chat waiting for its generated title shows the default one.
export const chatTitle = ({
  title,
  titleState,
}: Pick<ThreadSummary, 'title' | 'titleState'>) =>
  titleState === 'placeholder' && title === PLACEHOLDER_CHAT_TITLE
    ? DEFAULT_CHAT_TITLE
    : title
// When a chat was last active, by which lists order it. A chat with no date
// at all is ordered last.
export const lastActive = (
  chat: Pick<Chat, 'activityAt' | 'createdAt'>,
): number =>
  chat.activityAt
    ? Date.parse(chat.activityAt)
    : (chat.createdAt?.getTime() ?? 0)
// When a chat was created, by which lists in the created order place it. A
// chat stored without its creation time is placed by its latest activity.
const createdTime = (chat: Pick<Chat, 'activityAt' | 'createdAt'>): number =>
  chat.createdAt?.getTime() ?? lastActive(chat)
// The time by which a list in an order places each chat, the newest first.
export const listedTime = (order: ThreadSort) =>
  order === 'created' ? createdTime : lastActive

export function threadView(
  thread: ThreadSummary,
  messages: Message[] = [],
): Chat {
  return {
    id: thread.id,
    title: chatTitle(thread),
    // The title of a state this client does not know shows as it is.
    titleState: isTitleState(thread.titleState) ? thread.titleState : undefined,
    ...(thread.createdAt ? { createdAt: new Date(thread.createdAt) } : {}),
    updatedAt: thread.updatedAt ?? undefined,
    activityAt: thread.activityAt || undefined,
    model: thread.model,
    projectId: thread.projectId ?? undefined,
    webSearchEnabled: thread.webSearchEnabled,
    messageCount: thread.messageCount,
    messages,
    isMetadataOnly: messages.length === 0,
    pinned: thread.pinned,
    activeRun: thread.activeRun,
    ...(thread.flagged ? { flagged: true } : {}),
  }
}
