import { isTimerTool, isTimerWakeupMessage } from '@tinfoil/chat-client/timers'
import type { Message, TimelineBlock } from '@tinfoil/chat-client/types'
import {
  MESSAGE_PROSE_CLASS_NAME,
  MessageMetadata,
  USER_MESSAGE_BUBBLE_CLASS_NAME,
} from '@tinfoil/chat-ui/message'
import type { QuestionsArgs } from '@tinfoil/chat-ui/questions-card'
import { SentAnswers } from '@tinfoil/chat-ui/sent-answers'
import { StockCard, type StockCardProps } from '@tinfoil/chat-ui/stock-card'
import {
  StreamingMarkdown,
  type MarkdownComponents,
} from '@tinfoil/chat-ui/StreamingMarkdown'
import { StreamingTracerDot } from '@tinfoil/chat-ui/StreamingTracerDot'
import { ThoughtProcess } from '@tinfoil/chat-ui/ThoughtProcess'
import { TimerCallStep, TimerWakeupLabel } from '@tinfoil/chat-ui/timer-banner'
import { TfAttachment } from '@tinfoilsh/tinfoil-icons'
import remarkGfm from 'remark-gfm'
import {
  BROWSER_TOOL,
  BrowserStep,
  connectingStep,
  WorkSteps,
  type WorkBlock,
} from './browser-steps'
import { webURL } from './browser/schema'
import { JPEG_SOURCE_PREFIX } from './captures'
import { isQuestionsCall, questionsOf } from './questions'
import { Questions, QuestionsUnshown } from './questions-view'
import { isStockCall, stockOf } from './stock'

const REMARK_PLUGINS = [remarkGfm]
const REHYPE_PLUGINS: [] = []
const MARKDOWN_COMPONENTS: MarkdownComponents = {
  a: ({ href, children }) => {
    let safe: string | undefined
    try {
      safe = webURL(href || '')
    } catch {
      safe = undefined
    }
    return safe ? (
      <a href={safe} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    )
  },
  img: ({ alt }) => <span>[Image: {alt || 'image'}]</span>,
  pre: ({ children }) => (
    <pre className="my-3 rounded-lg border border-border-subtle !bg-surface-chat !p-3 font-mono text-sm text-content-primary">
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div className="overflow-x-auto">
      <table>{children}</table>
    </div>
  ),
}

type Segment =
  | { kind: 'work'; key: string; blocks: WorkBlock[] }
  | { kind: 'content'; block: TimelineBlock }
  | { kind: 'questions'; block: TimelineBlock; asked: QuestionsArgs }
  | { kind: 'stock'; block: TimelineBlock; stock: StockCardProps }
  | { kind: 'timer'; block: TimelineBlock }
  | { kind: 'unshown'; block: TimelineBlock }

const isWork = (block: TimelineBlock) =>
  block.type === 'thinking' ||
  (block.type === 'tool_call' && block.name === BROWSER_TOOL)

// A block that shows nothing: text of only whitespace between steps, or a
// thought that ended without one. It neither shows nor splits a run of steps.
const isInvisible = (block: TimelineBlock, running: boolean) =>
  block.type === 'tool_call' ? false : !block.content?.trim() && !running

// A reply's timeline as it shows: its text, the questions it asks the user,
// and each run of thinking and browser steps between them.
function segments(timeline: TimelineBlock[], streaming: boolean): Segment[] {
  const shown: Segment[] = []
  const connecting = connectingStep(timeline)
  const asks = timeline.some(questionsOf)
  timeline.forEach((block, index) => {
    const last = streaming && index === timeline.length - 1
    // A reply thinks only in its last block, and a browser step runs until
    // the extension answers it.
    const running =
      block.type === 'thinking'
        ? last && !block.complete
        : block.type === 'tool_call' && streaming && block.result === undefined
    if (isInvisible(block, running)) return
    if (block.type === 'content') {
      shown.push({ kind: 'content', block })
      return
    }
    if (isQuestionsCall(block)) {
      const asked = questionsOf(block)
      if (asked) shown.push({ kind: 'questions', block, asked })
      // A call that asks nothing shows nothing while the reply may still
      // complete it, or ask again as the chat service tells a model whose
      // call it refused. A reply that ended without asking says so.
      else if (!streaming && !asks) shown.push({ kind: 'unshown', block })
      return
    }
    if (isStockCall(block)) {
      const stock = stockOf(block)
      if (stock) shown.push({ kind: 'stock', block, stock })
      return
    }
    if (block.type === 'tool_call' && isTimerTool(block.name)) {
      shown.push({ kind: 'timer', block })
      return
    }
    // A block of a type or a tool this client does not know has no view.
    if (!isWork(block)) return
    const work = { block, running, connects: block.id === connecting }
    const previous = shown[shown.length - 1]
    if (previous?.kind === 'work') previous.blocks.push(work)
    else shown.push({ kind: 'work', key: `work-${block.id}`, blocks: [work] })
  })
  return shown
}

function AssistantText({
  text,
  streaming,
}: {
  text: string
  streaming: boolean
}) {
  return (
    <div className="w-full px-4 py-2">
      <div className={MESSAGE_PROSE_CLASS_NAME} translate="no">
        <StreamingMarkdown
          text={text}
          streaming={streaming}
          remarkPlugins={REMARK_PLUGINS}
          rehypePlugins={REHYPE_PLUGINS}
          components={MARKDOWN_COMPONENTS}
        />
      </div>
    </div>
  )
}

export function MessageView({
  message,
  streaming,
  isDarkMode,
}: {
  message: Message
  // The reply is the one its chat's run is still writing.
  streaming: boolean
  isDarkMode: boolean
}) {
  if (message.role === 'user') {
    if (isTimerWakeupMessage(message)) {
      return <TimerWakeupLabel timestamp={message.createdAt} />
    }
    // The chat service draws an image's thumbnail as a JPEG.
    const attachments = message.attachments ?? []
    return (
      <div className="group relative mx-auto mb-6 flex w-full max-w-3xl flex-col items-end">
        {attachments.length > 0 && (
          <div className="flex w-full flex-wrap justify-end gap-2 px-4 pt-2">
            {attachments.map(({ id, kind, fileName, thumbnail }) =>
              kind === 'image' && thumbnail ? (
                <img
                  key={id}
                  src={JPEG_SOURCE_PREFIX + thumbnail}
                  alt={fileName}
                  className="h-24 w-24 rounded-lg border border-border-subtle object-cover shadow-sm"
                />
              ) : (
                <span
                  key={id}
                  title={fileName}
                  className="inline-flex max-w-full items-center gap-2 rounded-lg border border-border-subtle px-3 py-2 text-sm text-content-secondary"
                >
                  <TfAttachment
                    className="h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">{fileName}</span>
                </span>
              ),
            )}
          </div>
        )}
        {!!message.answers?.length && (
          <div className="flex w-full justify-end px-4 pt-2">
            <SentAnswers answers={message.answers} />
          </div>
        )}
        {message.content && (
          <div className="flex w-full justify-end px-4 pt-2">
            <div className="flex max-w-[95%] flex-col">
              <div className={USER_MESSAGE_BUBBLE_CLASS_NAME}>
                <div className={MESSAGE_PROSE_CLASS_NAME}>
                  <div className="whitespace-pre-wrap break-words">
                    {message.content}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    )
  }

  const timeline = message.timeline ?? []
  const shown = segments(timeline, streaming)
  const lastSegment = shown.at(-1)
  // A group of steps working, or a step running, shows the reply's progress
  // in its own header.
  const showsProgress =
    lastSegment?.kind === 'work' &&
    (lastSegment.blocks.length > 1 || lastSegment.blocks[0].running)
  const hasText = timeline.some((block) => block.type === 'content')
  const hasContent = !!message.content || shown.length > 0
  return (
    <div className="group relative mx-auto mb-6 flex w-full max-w-3xl flex-col items-start">
      {shown.map((segment, index) => {
        if (segment.kind === 'content')
          return (
            <AssistantText
              key={segment.block.id}
              text={segment.block.content ?? ''}
              streaming={streaming && index === shown.length - 1}
            />
          )
        if (segment.kind === 'questions')
          return (
            <Questions
              key={segment.block.id}
              block={segment.block}
              asked={segment.asked}
              messageId={message.id}
              streaming={streaming}
            />
          )
        if (segment.kind === 'stock')
          return (
            <div key={segment.block.id} className="w-full px-4">
              <StockCard {...segment.stock} />
            </div>
          )
        if (segment.kind === 'timer')
          return (
            <div key={segment.block.id} className="w-full px-4">
              <TimerCallStep
                name={segment.block.name}
                result={segment.block.result}
              />
            </div>
          )
        if (segment.kind === 'unshown')
          return <QuestionsUnshown key={segment.block.id} />
        const isActive = streaming && index === shown.length - 1
        const [only] = segment.blocks
        return (
          <div key={segment.key} className="no-scroll-anchoring w-full px-4">
            {segment.blocks.length > 1 ? (
              <WorkSteps
                blocks={segment.blocks}
                isActive={isActive}
                isDarkMode={isDarkMode}
              />
            ) : only.block.type === 'thinking' ? (
              <ThoughtProcess
                thoughts={only.block.content ?? ''}
                isDarkMode={isDarkMode}
                isThinking={only.running}
                thinkingDuration={only.block.duration}
                startedAt={only.block.startedAt}
              />
            ) : (
              <BrowserStep
                block={only.block}
                running={only.running}
                connects={only.connects}
              />
            )}
          </div>
        )
      })}

      {/* A reply saved before timelines has only its text. */}
      {!hasText && message.content && (
        <AssistantText text={message.content} streaming={streaming} />
      )}

      {streaming && !showsProgress && (
        <div className="w-full px-4 pb-2 pt-2">
          <span className="flex h-3.5 w-3.5 items-center justify-center">
            <StreamingTracerDot
              tone={lastSegment?.kind === 'content' ? 'primary' : 'secondary'}
            />
          </span>
        </div>
      )}

      {!streaming && message.isInterrupted && (
        <div className="flex w-full items-center gap-2 px-4 pt-2">
          <p className="text-left text-xs text-content-muted">
            Response stopped
          </p>
        </div>
      )}

      {!streaming && hasContent && (
        <div className="mt-4 flex w-full items-center px-4">
          <MessageMetadata
            modelDisplayName={message.modelDisplayName?.trim()}
          />
        </div>
      )}
    </div>
  )
}

// A chat's messages, and a sign that its reply is on the way for as long as
// none of it has arrived.
export function Conversation({
  messages,
  hidden,
  busy,
  isDarkMode,
}: {
  messages: Message[]
  // The messages the chat does not show, by id.
  hidden: readonly string[]
  // The chat's run is still working on its reply.
  busy: boolean
  isDarkMode: boolean
}) {
  return (
    <div className="mx-auto w-full min-w-0 pb-6 pt-6 font-chat">
      {messages.map(
        (message, index) =>
          !hidden.includes(message.id) && (
            <MessageView
              key={message.id}
              message={message}
              streaming={busy && index === messages.length - 1}
              isDarkMode={isDarkMode}
            />
          ),
      )}
      {busy && messages.at(-1)?.role === 'user' && (
        <div className="no-scroll-anchoring group mx-auto mb-6 flex w-full max-w-3xl flex-col items-start px-4 pt-6">
          <StreamingTracerDot tone="secondary" label="Waiting for response" />
        </div>
      )}
    </div>
  )
}
