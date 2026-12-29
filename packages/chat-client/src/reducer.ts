import {
  actionOf,
  CHAT_END,
  COMPACTION_COMPLETED,
  COMPACTION_ROLE,
  ERROR_ACTIONS,
  ERROR_CODES,
  invalidResponse,
  WIDGET_PREFIX,
} from './protocol'
import { HarnessError } from './sse'
import type {
  ActivityPatch,
  Frame,
  HarnessErrorBody,
  HarnessEvent,
  Message,
  QueueItem,
  Snapshot,
  StatePatch,
  TerminalEvent,
  Thread,
  TimelineBlock,
  ToolActivity,
} from './types'

export interface ChatState {
  snapshot: Snapshot
  messages: Message[]
  hasOlder: boolean
  runId?: string
  status: 'idle' | 'submitting' | 'queued' | 'streaming' | 'error'
  error?: HarnessErrorBody
  // The run that ended with RUN_ERROR. It is run again rather than rejoined.
  failedRun?: string
  // A run continuing a reply streams into it, as RUN_STARTED names it.
  continued?: string
  // The chat's latest turn compacts it on request instead of asking for a
  // reply, so its last reply is not the one the run streams.
  compactTurn?: boolean
  // The compaction marker a run of the chat completed as the chat showed it,
  // which the chat points out until the user sends again or dismisses it:
  // the marker sits above earlier messages, often out of view.
  compacted?: string
  // The leading blocks of a continued reply that new text starts after: as
  // in the harness, only a trailing text block takes the continuation.
  sealed?: Record<string, number>
  // The last frame applied of each run, so a replayed run skips the frames
  // it applied already.
  cursors: Record<string, number>
  // The latest summary of each thinking block of the run, by block id.
  summaries?: Record<string, string>
  // The harness refused a turn because the safeguards flagged the chat.
  flagged?: boolean
  // The user stopped the run the chat shows, which has not ended yet.
  stopping?: boolean
  // What the stopped run streamed after the user stopped it. The chat shows
  // it only if the run goes on: when the stop fails, or the run ends without
  // being stopped.
  held?: Frame[]
  // Messages sent while a reply runs, which the queue shows at once, each
  // under its turn's id, until the harness lists it.
  sending?: QueueItem[]
}

export const isRunning = ({ status }: ChatState) =>
  status === 'submitting' || status === 'streaming' || status === 'queued'

export const isStopping = (state: ChatState) =>
  isRunning(state) && !!state.stopping

// The messages whose reply the user stopped, as the run they stopped ends:
// the reply it had begun, or the message it stopped before answering. A
// compaction answers no message.
export function canceledBy(state: ChatState, event: TerminalEvent): string[] {
  if (
    !state.stopping ||
    state.compactTurn ||
    event.type !== 'RUN_FINISHED' ||
    event.runId !== state.runId ||
    !event.metadata?.cancelled
  )
    return []
  // A reply the user stopped before any of it showed stays unshown.
  const replies = (event.metadata.messages ?? [])
    .map(({ id }) => id)
    .filter((id) => state.messages.some((message) => message.id === id))
  if (replies.length) return replies
  const last = state.messages.at(-1)
  return last?.role === 'user' ? [last.id] : []
}

export function initialChat(thread?: Thread): ChatState {
  return {
    snapshot: { thread: thread ?? null, queue: [] },
    messages: thread?.messages ?? [],
    hasOlder: thread?.hasOlder ?? false,
    status: 'idle',
    cursors: {},
  }
}

export const isTerminal = (event: HarnessEvent): event is TerminalEvent =>
  event.type === 'RUN_FINISHED' || event.type === 'RUN_ERROR'

export const runOf = (event: HarnessEvent): string | undefined =>
  'runId' in event ? event.runId : undefined

// A reply's reasoning streams under the reply's id with this suffix.
const REASONING_SUFFIX = /-reasoning$/
// A tool's activity streams under the tool call's id with this prefix.
const ACTIVITY_PREFIX = /^act_/
// The status of a widget call's result when the harness refused its
// arguments and asked the model to call the widget again.
const REFUSED_WIDGET_STATUS = 'error'

function invalidPatch(): never {
  throw new HarnessError({
    code: ERROR_CODES.invalidStream,
    action: ERROR_ACTIONS.stop,
    message: 'The chat stream contained an invalid state patch.',
  })
}

const replaceAt = <T>(items: readonly T[], index: number, item: T): T[] =>
  items.map((current, at) => (at === index ? item : current))

// Whether a widget call's result refuses the arguments it was drawn from.
function refusesWidget(block: TimelineBlock, result: unknown) {
  return (
    !!block.name?.startsWith(WIDGET_PREFIX) &&
    typeof result === 'object' &&
    result !== null &&
    'status' in result &&
    result.status === REFUSED_WIDGET_STATUS
  )
}

// When an event happened, in epoch milliseconds, if it says.
function millisOf(timestamp: string | undefined): number | undefined {
  const at = timestamp ? Date.parse(timestamp) : NaN
  return Number.isNaN(at) ? undefined : at
}

// How long a reasoning block has thought by a chunk at `at`, as the harness
// stores it.
function thoughtUntil(
  block: TimelineBlock,
  at: number | undefined,
): Partial<TimelineBlock> {
  if (block.startedAt === undefined || at === undefined || at < block.startedAt)
    return {}
  const duration = (at - block.startedAt) / 1000
  return { endedAt: at, ...(duration > 0 ? { duration } : {}) }
}

// A queued turn's path: QUEUED_TURN and its queueId.
const QUEUED_TURN = '/queue/'

// The turn a queue change names, which a client that has not listed it yet
// leaves alone.
function queuedTurn(
  queue: Snapshot['queue'],
  path: string,
): Snapshot['queue'][number] | undefined {
  const queueId = path.slice(QUEUED_TURN.length)
  return queue.find((turn) => turn.queueId === queueId)
}

// The queue and title changes a run sends. Each change copies only what it
// changes.
function applyStateDelta(
  snapshot: Snapshot,
  patches: readonly StatePatch[],
): Snapshot {
  let next = snapshot
  for (const patch of patches) {
    // The running reply's stream lists a queued turn as the turn's own
    // stream adds it, in either order, so the chat lists it once.
    if (patch.op === 'add' && patch.path === '/queue/-') {
      if (!next.queue.some(({ queueId }) => queueId === patch.value.queueId))
        next = { ...next, queue: [...next.queue, patch.value] }
    } else if (patch.op === 'remove' && patch.path.startsWith(QUEUED_TURN)) {
      const turn = queuedTurn(next.queue, patch.path)
      if (turn) next = { ...next, queue: next.queue.filter((t) => t !== turn) }
    } else if (
      patch.op === 'move' &&
      patch.path === '/queue/0' &&
      patch.from.startsWith(QUEUED_TURN)
    ) {
      const turn = queuedTurn(next.queue, patch.from)
      if (turn)
        next = {
          ...next,
          queue: [turn, ...next.queue.filter((t) => t !== turn)],
        }
    } else if (patch.op === 'replace' && patch.path === '/queue')
      next = { ...next, queue: patch.value }
    else if (
      patch.op === 'replace' &&
      patch.path === '/thread/title' &&
      next.thread
    )
      next = { ...next, thread: { ...next.thread, title: patch.value } }
    else if (
      patch.op === 'replace' &&
      patch.path === '/thread/titleState' &&
      next.thread
    )
      next = { ...next, thread: { ...next.thread, titleState: patch.value } }
    else invalidPatch()
  }
  return next
}

// A tool's progress and the output lines it adds.
// The output a block gathered from its earlier activity events, if any.
function gathered(activity: unknown): ToolActivity {
  return typeof activity === 'object' &&
    activity !== null &&
    'output' in activity &&
    Array.isArray(activity.output)
    ? (activity as ToolActivity)
    : { output: [] }
}

function applyActivityDelta(
  activity: ToolActivity,
  patches: readonly ActivityPatch[],
): ToolActivity {
  let next = activity
  for (const patch of patches) {
    if (patch.op === 'replace' && patch.path === '/progress')
      next = { ...next, progress: patch.value }
    else if (patch.op === 'add' && patch.path === '/output/-')
      next = { ...next, output: [...next.output, patch.value] }
    else invalidPatch()
  }
  return next
}

// Changes the timeline of a reply, which the first chunk naming it starts.
function withReply(
  messages: Message[],
  id: string,
  createdAt: string | undefined,
  change: (timeline: TimelineBlock[]) => TimelineBlock[],
): Message[] {
  const index = messages.findIndex((message) => message.id === id)
  if (index < 0)
    return [
      ...messages,
      {
        id,
        role: 'assistant',
        createdAt: createdAt ?? '',
        timeline: change([]),
      },
    ]
  const message = messages[index]
  return replaceAt(messages, index, {
    ...message,
    timeline: change(message.timeline ?? []),
  })
}

// Changes a tool call's block, wherever it is; null when no block has it.
function withToolCall(
  messages: Message[],
  toolCallId: string,
  change: (block: TimelineBlock) => TimelineBlock,
): Message[] | null {
  for (const [index, message] of messages.entries()) {
    const timeline = message.timeline ?? []
    const at = timeline.findIndex(
      (block) =>
        block.type === 'tool_call' &&
        (block.toolCallId ?? block.id) === toolCallId,
    )
    if (at >= 0)
      return replaceAt(messages, index, {
        ...message,
        timeline: replaceAt(timeline, at, change(timeline[at])),
      })
  }
  return null
}

// Puts a compaction marker before the message `before` names, or at the end
// of the chat when it names none. A marker whose message is not loaded sits
// among earlier messages the view has not loaded, so the view leaves it out.
function withMarker(
  messages: Message[],
  marker: Message,
  before: string,
): Message[] {
  if (before === CHAT_END) return [...messages, marker]
  const at = messages.findIndex(({ id }) => id === before)
  return at < 0
    ? messages
    : [...messages.slice(0, at), marker, ...messages.slice(at)]
}

// The leading blocks of a continued reply that new text does not extend.
function sealOf(messages: Message[], id: string): Record<string, number> {
  const blocks = messages.find((message) => message.id === id)?.timeline ?? []
  return {
    [id]: blocks.length - (blocks.at(-1)?.type === 'content' ? 1 : 0),
  }
}

// A window of the chat's latest messages, after the earlier messages the
// view loaded before the window's first.
export function afterLoaded(
  view: Pick<ChatState, 'messages' | 'hasOlder'>,
  messages: Message[],
  hasOlder: boolean,
): Pick<ChatState, 'messages' | 'hasOlder'> {
  const start = view.messages.findIndex(
    (message) => message.id === messages[0]?.id,
  )
  if (start <= 0) return { messages, hasOlder }
  return {
    messages: [...view.messages.slice(0, start), ...messages],
    hasOlder: view.hasOlder,
  }
}

// The replies the chat shows after its last question that a stored copy of
// it lacks, marked as interrupted: what a run streamed before its stream was
// cut off and the harness no longer had it. Replies are told apart by the
// ids the harness gives them, which a stored copy keeps. A copy that holds
// nothing of the run, as a device chat's before the run's final event
// returns the thread, also lacks what the run streamed into the reply it
// continued.
export function cutOffReplies(
  state: ChatState,
  stored: readonly Pick<Message, 'id'>[],
  unstored: boolean,
): Message[] {
  const kept = new Set(stored.map(({ id }) => id))
  const question = state.messages.findLastIndex(({ role }) => role === 'user')
  return state.messages
    .slice(question + 1)
    .filter(
      ({ id, role }) =>
        role === 'assistant' &&
        (!kept.has(id) || (unstored && id === state.continued)),
    )
    .map((reply) => ({ ...reply, isInterrupted: true }))
}

// Messages with each reply in place of its copy, or else after the message
// it followed in the chat shown.
export function withReplies<M extends Pick<Message, 'id'>>(
  messages: readonly M[],
  replies: readonly M[],
  shown: readonly Pick<Message, 'id'>[],
): M[] {
  const merged = [...messages]
  for (const reply of replies) {
    const at = merged.findIndex(({ id }) => id === reply.id)
    if (at >= 0) {
      merged[at] = reply
      continue
    }
    const before = shown[shown.findIndex(({ id }) => id === reply.id) - 1]
    const after = before ? merged.findIndex(({ id }) => id === before.id) : -1
    merged.splice(after < 0 ? merged.length : after + 1, 0, reply)
  }
  return merged
}

// A message sent while a reply runs shows in the queue until the harness
// lists it.
export const withSending = (state: ChatState, item: QueueItem): ChatState => ({
  ...state,
  sending: [...(state.sending ?? []), item],
})

// The message sent under the turn id is no longer waiting to be listed: the
// harness listed or refused it.
export function withoutSending(state: ChatState, id: string): ChatState {
  if (!state.sending?.some(({ queueId }) => queueId === id)) return state
  const sending = state.sending.filter(({ queueId }) => queueId !== id)
  return { ...state, sending: sending.length ? sending : undefined }
}

// The messages still waiting once the queue changed: each turn it newly
// lists stands for the first one sent with its text, so the queue never
// shows a message twice, whichever stream lists it first.
function stillSending(
  sending: QueueItem[] | undefined,
  before: readonly QueueItem[],
  after: readonly QueueItem[],
): QueueItem[] | undefined {
  if (!sending || before === after) return sending
  let left = sending
  for (const item of after) {
    if (before.some(({ queueId }) => queueId === item.queueId)) continue
    const at = left.findIndex(
      (sent) => sent.content === item.content && sent.quote === item.quote,
    )
    if (at >= 0) left = left.filter((_, index) => index !== at)
  }
  return left.length ? left : undefined
}

const withoutQueued = (snapshot: Snapshot, runId?: string): Snapshot => ({
  ...snapshot,
  queue: snapshot.queue.filter((item) => item.queueId !== runId),
})

// A run followed again replays the chat as it started, so a title the user
// gave the chat since stays: the harness never replaces one.
const keepingTitle = (shown: Snapshot, snapshot: Snapshot): Snapshot =>
  shown.thread?.titleState === 'manual' &&
  snapshot.thread?.id === shown.thread.id
    ? {
        ...snapshot,
        thread: {
          ...snapshot.thread,
          title: shown.thread.title,
          titleState: shown.thread.titleState,
        },
      }
    : snapshot

// Why a run ended with RUN_ERROR. One without the code, message and action
// the protocol requires of it is not one the client can read.
export function runErrorOf(
  event: Extract<HarnessEvent, { type: 'RUN_ERROR' }>,
): HarnessErrorBody {
  if (
    typeof event.code !== 'string' ||
    typeof event.message !== 'string' ||
    typeof event.action !== 'string'
  )
    return invalidResponse()
  return {
    code: event.code,
    message: event.message,
    ...(event.display ? { display: event.display } : {}),
    action: actionOf(event.action),
    ...(event.display ? { display: event.display } : {}),
    ...(event.kind ? { kind: event.kind } : {}),
    ...(event.resetsAt ? { resetsAt: event.resetsAt } : {}),
    ...(event.retryAfter ? { retryAfter: event.retryAfter } : {}),
    ...(event.status ? { status: event.status } : {}),
    ...(event.keyId ? { keyId: event.keyId } : {}),
    ...(event.upstreamCode ? { upstreamCode: event.upstreamCode } : {}),
    ...(event.rateLimit ? { rateLimit: event.rateLimit } : {}),
  }
}

// The events of a widget's retry that the chat applies: the call redrawn
// from its new arguments, and what the call read for them, as a link
// preview's page. The run reports the reply it redrew as its own, under the
// model the chat has now.
const WIDGET_RETRY_EVENTS: ReadonlySet<HarnessEvent['type']> = new Set([
  'TOOL_CALL_START',
  'TOOL_CALL_ARGS',
  'TOOL_CALL_END',
  'TOOL_CALL_RESULT',
])

// The events of a stopped run the chat goes on applying: how the run goes,
// and the messages it started from, but nothing its model streams.
const RUN_STATE_EVENTS: ReadonlySet<HarnessEvent['type']> = new Set([
  'RUN_STARTED',
  'STATE_SNAPSHOT',
  'STATE_DELTA',
  'MESSAGES_SNAPSHOT',
  'RUN_FINISHED',
  'RUN_ERROR',
])

// The chat no longer stops its run, and shows what the run streamed since
// the user stopped it.
export function unstopped(state: ChatState): ChatState {
  const { stopping, held, ...rest } = state
  if (!stopping || !held) return rest
  return held.reduce<ChatState>(
    (current, { event }) => applyEvent(current, event, current.runId),
    rest,
  )
}

// Applies one frame of a run. A frame the state applied already, as when a
// run is replayed from its first frame, returns the state itself. A widget's
// retry redraws the widget and leaves the chat's run, status and error as
// they were.
export function reduceEvent(
  state: ChatState,
  frame: Frame,
  runHint?: string,
  widgetRetry = false,
): ChatState {
  const { event } = frame
  const runId = runOf(event) ?? runHint ?? state.runId
  if (
    frame.id !== undefined &&
    runId &&
    Object.hasOwn(state.cursors, runId) &&
    frame.id <= state.cursors[runId]
  )
    return state
  const cursors =
    frame.id !== undefined && runId
      ? { ...state.cursors, [runId]: frame.id }
      : state.cursors
  const next: ChatState = { ...state, cursors }
  if (widgetRetry && !WIDGET_RETRY_EVENTS.has(event.type)) return next
  // A queued run has its own stream. Its cancellation cannot stop the active
  // run, and late frames from the previous run cannot modify a newer snapshot.
  if (
    !widgetRetry &&
    runId &&
    state.runId &&
    runId !== state.runId &&
    event.type !== 'RUN_STARTED' &&
    event.type !== 'STATE_DELTA'
  ) {
    if (!isTerminal(event)) return next
    const ended = { ...next, snapshot: withoutQueued(next.snapshot, runId) }
    if (event.type !== 'RUN_ERROR') return ended
    // A queued turn that fails leaves the queue without a reply, so the chat
    // shows why, as it does for one refused when sent. A reply still
    // streaming goes on.
    const error = runErrorOf(event)
    return {
      ...(ended.status === 'streaming' || ended.status === 'queued'
        ? ended
        : { ...unstopped(ended), status: 'error' as const }),
      error,
      ...(error.code === ERROR_CODES.chatFlagged ? { flagged: true } : {}),
    }
  }
  // The reply the user stopped stays as it showed when they stopped it,
  // unless the run turns out to go on.
  if (!widgetRetry && next.stopping && !RUN_STATE_EVENTS.has(event.type))
    return { ...next, held: [...(next.held ?? []), frame] }
  if (isTerminal(event)) {
    const { held: _held, ...kept } = next
    const stopped =
      event.type === 'RUN_FINISHED' && event.metadata?.cancelled === true
    return applyEvent(stopped ? kept : unstopped(next), event, runId)
  }
  return applyEvent(next, event, runId)
}

function applyEvent(
  next: ChatState,
  event: HarnessEvent,
  runId: string | undefined,
): ChatState {
  switch (event.type) {
    case 'RUN_STARTED': {
      const {
        error: _error,
        failedRun: _failedRun,
        sealed: _sealed,
        continued: _continued,
        summaries: _summaries,
        compactTurn,
        ...rest
      } = next
      return {
        ...rest,
        // A compaction is the run of the turn the chat submitted, not one
        // queued after it.
        ...(compactTurn && next.status === 'submitting' ? { compactTurn } : {}),
        runId: event.runId,
        status: 'streaming',
        ...(event.messageId
          ? {
              continued: event.messageId,
              sealed: sealOf(rest.messages, event.messageId),
            }
          : {}),
      }
    }
    case 'STATE_SNAPSHOT':
      return {
        ...next,
        snapshot: keepingTitle(next.snapshot, event.snapshot),
        sending: stillSending(
          next.sending,
          next.snapshot.queue,
          event.snapshot.queue,
        ),
      }
    case 'STATE_DELTA': {
      const snapshot = keepingTitle(
        next.snapshot,
        applyStateDelta(next.snapshot, event.delta),
      )
      const sending = stillSending(
        next.sending,
        next.snapshot.queue,
        snapshot.queue,
      )
      return event.runId && next.status !== 'streaming'
        ? { ...next, snapshot, sending, status: 'queued', runId: event.runId }
        : { ...next, snapshot, sending }
    }
    case 'MESSAGES_SNAPSHOT': {
      const shown = afterLoaded(next, event.messages, event.hasOlder ?? false)
      return {
        ...next,
        ...shown,
        // The window holds the continued reply as the harness stored it.
        ...(next.continued
          ? { sealed: sealOf(shown.messages, next.continued) }
          : {}),
      }
    }
    case 'TEXT_MESSAGE_CHUNK':
    case 'REASONING_MESSAGE_CHUNK': {
      const thinking = event.type === 'REASONING_MESSAGE_CHUNK'
      const id = thinking
        ? event.messageId.replace(REASONING_SUFFIX, '')
        : event.messageId
      const type = thinking ? 'thinking' : 'content'
      const sealed = next.sealed?.[id] ?? 0
      const at = millisOf(event.timestamp)
      return {
        ...next,
        messages: withReply(next.messages, id, event.timestamp, (blocks) => {
          const last = blocks.at(-1)
          const before = blocks.at(-2)
          // Reasoning that arrives after the reply's text began is the tail
          // of the reasoning before that text, as the harness keeps it.
          if (
            thinking &&
            blocks.length - 2 >= sealed &&
            last?.type === 'content' &&
            before?.type === 'thinking'
          )
            return replaceAt(blocks, blocks.length - 2, {
              ...before,
              content: (before.content ?? '') + event.delta,
            })
          if (last?.type === type && blocks.length > sealed)
            return replaceAt(blocks, blocks.length - 1, {
              ...last,
              content: (last.content ?? '') + event.delta,
              ...(thinking ? thoughtUntil(last, at) : {}),
            })
          return [
            ...blocks,
            {
              id: `${id}_${type}_${blocks.length}`,
              type,
              content: event.delta,
              ...(thinking && at !== undefined
                ? { startedAt: at, endedAt: at }
                : {}),
            },
          ]
        }),
      }
    }
    case 'REASONING_SUMMARY':
      return {
        ...next,
        summaries: { ...next.summaries, [event.blockId]: event.content },
      }
    case 'TOOL_CALL_START': {
      const { toolCallId, toolCallName: name } = event
      const at = millisOf(event.timestamp)
      const restarted = withToolCall(
        next.messages,
        toolCallId,
        ({ invalidArguments: _invalid, ...block }) => ({
          ...block,
          arguments: '',
          name,
          complete: false,
        }),
      )
      return {
        ...next,
        messages:
          restarted ??
          withReply(
            next.messages,
            event.parentMessageId ?? `msg_${toolCallId}`,
            event.timestamp,
            (blocks) => [
              ...blocks,
              {
                id: toolCallId,
                toolCallId,
                type: 'tool_call',
                name,
                arguments: '',
                complete: false,
                progress: [],
                ...(at !== undefined ? { startedAt: at } : {}),
              },
            ],
          ),
      }
    }
    case 'TOOL_CALL_ARGS':
      return {
        ...next,
        messages:
          withToolCall(next.messages, event.toolCallId, (block) => ({
            ...block,
            arguments: (block.arguments ?? '') + event.delta,
          })) ?? next.messages,
      }
    case 'TOOL_CALL_END':
      return {
        ...next,
        messages:
          withToolCall(next.messages, event.toolCallId, (block) => ({
            ...block,
            complete: true,
          })) ?? next.messages,
      }
    case 'TOOL_CALL_RESULT': {
      const at = millisOf(event.timestamp)
      return {
        ...next,
        messages:
          withToolCall(next.messages, event.toolCallId, (block) => ({
            ...block,
            result: event.content,
            metadata: event.metadata,
            ...(event.display ? { display: event.display } : {}),
            ...(refusesWidget(block, event.content)
              ? { invalidArguments: true }
              : {}),
            ...(at !== undefined &&
            (block.startedAt === undefined || at >= block.startedAt)
              ? { endedAt: at }
              : {}),
          })) ?? next.messages,
      }
    }
    case 'ACTIVITY_SNAPSHOT':
    case 'ACTIVITY_DELTA': {
      const toolCallId = event.messageId.replace(ACTIVITY_PREFIX, '')
      return {
        ...next,
        messages:
          withToolCall(next.messages, toolCallId, (block) => {
            const activity =
              event.type === 'ACTIVITY_SNAPSHOT'
                ? event.content
                : applyActivityDelta(gathered(block.activity), event.patch)
            return {
              ...block,
              activity,
              ...(Array.isArray(activity.output)
                ? { progress: activity.output }
                : {}),
              ...(event.display ? { display: event.display } : {}),
            }
          }) ?? next.messages,
      }
    }
    // A compaction marker shows before the first message the model goes on
    // reading, or after the last message when the model reads none of them,
    // while its summary is written, and holds the summary once a completed
    // compaction closes it; a compaction that did not complete leaves no
    // marker.
    case 'COMPACTION_START':
      return next.messages.some(({ id }) => id === event.messageId)
        ? next
        : {
            ...next,
            messages: withMarker(
              next.messages,
              {
                id: event.messageId,
                role: COMPACTION_ROLE,
                createdAt: event.timestamp ?? '',
              },
              event.beforeMessageId,
            ),
          }
    case 'COMPACTION_END': {
      const at = next.messages.findIndex(({ id }) => id === event.messageId)
      if (event.outcome !== COMPACTION_COMPLETED || !event.marker)
        return at < 0
          ? next
          : {
              ...next,
              messages: next.messages.filter((_, index) => index !== at),
            }
      return {
        ...next,
        messages:
          at < 0
            ? withMarker(next.messages, event.marker, event.beforeMessageId)
            : replaceAt(next.messages, at, event.marker),
        compacted: event.messageId,
      }
    }
    case 'RUN_FINISHED':
    case 'RUN_ERROR': {
      const failed = event.type === 'RUN_ERROR'
      const committed = new Map(
        event.metadata?.messages?.map((message) => [message.id, message]),
      )
      const { stopping: _stopping, compactTurn, ...rest } = next
      return {
        ...rest,
        // A compaction that failed is retried as one.
        ...(failed && compactTurn ? { compactTurn } : {}),
        snapshot: withoutQueued(next.snapshot, runId),
        status: failed ? 'error' : 'idle',
        ...(failed
          ? {
              error: runErrorOf(event),
              ...(runId ? { failedRun: runId } : {}),
              ...(event.code === ERROR_CODES.chatFlagged
                ? { flagged: true }
                : {}),
            }
          : {}),
        messages: next.messages.map((message) => {
          const metadata = committed.get(message.id)
          return metadata ? { ...message, ...metadata } : message
        }),
      }
    }
  }
  return next
}
