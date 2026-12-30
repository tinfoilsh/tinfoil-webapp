import { GenUIToolCallRenderer } from '@/components/chat/genui/GenUIToolCallRenderer'
import type { TimelineConnectorCallBlock } from '@/components/chat/types'
import { cn } from '@/components/ui/utils'
import { keptParts } from '@/services/harness/voice-speakers'
import {
  ArrowUturnLeftIcon,
  ForwardIcon,
  InformationCircleIcon,
} from '@heroicons/react/24/outline'
import { isTimerWakeupMessage } from '@tinfoil/chat-client/timers'
import {
  MESSAGE_PROSE_CLASS_NAME,
  MessageMetadata,
  USER_MESSAGE_BUBBLE_CLASS_NAME,
} from '@tinfoil/chat-ui/message'
import { TimerCallStep, TimerWakeupLabel } from '@tinfoil/chat-ui/timer-banner'
import {
  TfBoxCheckmark,
  TfFlag,
  TfFork,
  TfTrash,
} from '@tinfoilsh/tinfoil-icons'
import {
  TfChevronDownAnimated,
  TfCopyAnimated,
  TfRefreshTwoArrowsAnimated,
  TfWritingAnimated,
} from '@tinfoilsh/tinfoil-icons/animated'
import dynamic from 'next/dynamic'
import React, { memo, useState, type JSX } from 'react'
import { ConfirmDialog } from '../../components/confirm-dialog'
import { CONSTANTS } from '../../constants'
import { useEnterToNewline } from '../../hooks/use-enter-to-newline'
import { useListEditing } from '../../hooks/use-list-editing'
import { isImeComposition, isSubmitShortcut } from '../../keyboard-utils'
import { OwnBunkerLink } from '../../own-bunker-link'
import { BunkerStepProcess } from '../components/BunkerStepProcess'
import { addCitationSource } from '../components/citation-url'
import { ConnectorApprovalCard } from '../components/ConnectorApprovalCard'
import { ConnectorCallProcess } from '../components/ConnectorCallProcess'
import { DocumentList } from '../components/DocumentList'
import { MessageActions } from '../components/MessageActions'
import {
  MessageOverflowMenu,
  type MessageOverflowMenuItem,
} from '../components/MessageOverflowMenu'
import { ReadAloudButton } from '../components/ReadAloudButton'
import { ResearchSubtopicsProcess } from '../components/ResearchSubtopicsProcess'
import { ResearchTab } from '../components/ResearchTab'
import { SentAnswers } from '../components/SentAnswers'
import { SourcesButton } from '../components/SourcesButton'
import { SpokenTurn } from '../components/SpokenTurn'
import { StreamingChunkedText } from '../components/StreamingChunkedText'
import { StreamingContentWrapper } from '../components/StreamingContentWrapper'
import { StreamingTracerDot } from '../components/StreamingTracerDot'
import { ThoughtProcess } from '../components/ThoughtProcess'
import {
  URLFetchProcess,
  WebDownloadProcess,
} from '../components/URLFetchProcess'
import { WebSearchProcess } from '../components/WebSearchProcess'
import { WorkProcess } from '../components/WorkProcess'
import type { MessageRenderer, MessageRenderProps } from '../types'
import {
  isInvisibleBlock,
  isRunningStep,
  segmentTimeline,
  visibleOutputContent,
  withoutRetriedWidgetCalls,
} from './timeline-segments'

const ReportReplyModalLazy = dynamic(
  () =>
    import('@/components/modals/report-reply-modal').then(
      (m) => m.ReportReplyModal,
    ),
  { ssr: false },
)

const blockFetchedSources = (
  block: NonNullable<MessageRenderProps['message']['timeline']>[number],
) => {
  if (block.type === 'url_fetches') {
    return block.fetches.flatMap((fetch) => fetch.sources ?? [])
  }
  if (block.type === 'web_download') {
    return block.downloads.flatMap((download) => download.sources ?? [])
  }
  return []
}

const hasVisibleAssistantMessage = (message: MessageRenderProps['message']) =>
  !!message.content || !!message.timeline?.length

const DefaultMessageComponent = ({
  message,
  messageIndex,
  isDarkMode,
  isLastMessage,
  isStreaming,
  isSpeaking,
  activeArtifactToolCallId,
  priorCitationEntries,
  hideActions,
  allowReport,
  onEditMessage,
  onRegenerateMessage,
  onDeleteMessage,
  onEditAssistantMessage,
  onContinueAssistantMessage,
  onForkMessage,
  onRetryToolCall,
}: MessageRenderProps) => {
  const isUser = message.role === 'user'
  const hasUserAttachments = isUser && !!message.attachments?.length
  // A reply can hold files too, as ones its tools saved for the user.
  const hasReplyAttachments = !isUser && !!message.attachments?.length
  const hasUserAnswers = isUser && !!message.answers?.length
  // A spoken question may say who said each of its parts. One speaker's
  // words show as typed ones do; another's, or several people's, each in
  // their own bubble, as do words the voice session overheard. Nobody is
  // named.
  const spoken = isUser && message.spoken ? keptParts(message.spoken) : null
  const speakers =
    spoken &&
    (spoken.length > 1 || spoken[0].speaker > 1 || spoken[0].overheard)
      ? spoken
      : null
  const enterToNewline = useEnterToNewline()
  const [isEditing, setIsEditing] = React.useState(false)
  const [editContent, setEditContent] = React.useState(message.content || '')
  const handleListKeyDown = useListEditing(editContent, setEditContent)
  const [copiedUser, setCopiedUser] = React.useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = React.useState(false)
  const [isReporting, setIsReporting] = React.useState(false)
  const [isUserMessageExpanded, setIsUserMessageExpanded] =
    React.useState(false)
  const [isUserMessageOverflowing, setIsUserMessageOverflowing] =
    React.useState(false)
  const userMessageContentRef = React.useRef<HTMLDivElement>(null)
  const editTextareaRef = React.useRef<HTMLTextAreaElement>(null)
  const editButtonRef = React.useRef<HTMLButtonElement>(null)

  React.useEffect(() => {
    if (hideActions) {
      setIsEditing(false)
      setShowDeleteConfirm(false)
    }
  }, [hideActions])

  const modelDisplayName = message.modelDisplayName?.trim()
  const showMetadata = hasVisibleAssistantMessage(message)

  const displayTimeline = React.useMemo(
    () => (isUser ? [] : withoutRetriedWidgetCalls(message.timeline ?? [])),
    [isUser, message.timeline],
  )
  const timelineSegments = React.useMemo(
    () => segmentTimeline(displayTimeline, message.research),
    [displayTimeline, message.research],
  )
  // Steering separates groups of work, but the counter follows the whole reply.
  const runningSteps =
    isStreaming && isLastMessage && !message.research
      ? displayTimeline.filter((block) => block.type === 'bunker_step').length
      : 0
  const outputContent = React.useMemo(
    () =>
      isUser
        ? message.content
        : visibleOutputContent(timelineSegments, message.content),
    [isUser, timelineSegments, message.content],
  )
  // The calls the reply waits on the user to approve, whose cards follow
  // its steps.
  const awaitingApproval = React.useMemo(
    () =>
      displayTimeline.filter(
        (block): block is TimelineConnectorCallBlock =>
          block.type === 'connector_call' && !!block.approval,
      ),
    [displayTimeline],
  )
  // A reply that searched lists its last search's results and what it
  // cites; earlier searches and read pages list theirs in their own rows. A
  // research's report draws on every page it found or read, which it lists
  // after what the report cites.
  const sources = React.useMemo(() => {
    const cited = (message.annotations ?? []).map(
      (annotation) => annotation.url_citation,
    )
    if (message.research)
      return [
        ...cited,
        ...displayTimeline.flatMap((block) =>
          block.type === 'web_search'
            ? (block.state.sources ?? [])
            : blockFetchedSources(block),
        ),
      ]
    const lastSearch = displayTimeline.findLast(
      (block) => block.type === 'web_search',
    )
    if (lastSearch?.type !== 'web_search') return []
    return [...(lastSearch.state.sources ?? []), ...cited]
  }, [displayTimeline, message.annotations, message.research])
  // A link to a page the reply's searches or reads found shows as a
  // citation while the reply streams, before the harness names what it
  // cites. The lookup changes only when its pages do, not with each chunk.
  const citationEntries = React.useMemo(() => {
    const titles = new Map<string, string>()
    for (const { url, title } of [
      ...(message.annotations ?? []).map(
        (annotation) => annotation.url_citation,
      ),
      ...displayTimeline.flatMap((block) =>
        block.type === 'web_search' ? (block.state.sources ?? []) : [],
      ),
      ...displayTimeline.flatMap(blockFetchedSources),
    ])
      addCitationSource(titles, url, title)
    if (priorCitationEntries) {
      for (const [url, title] of JSON.parse(priorCitationEntries) as [
        string,
        string,
      ][])
        addCitationSource(titles, url, title)
    }
    return JSON.stringify([...titles])
  }, [displayTimeline, message.annotations, priorCitationEntries])
  const citationUrlTitles = React.useMemo(() => {
    const entries: [string, string][] = JSON.parse(citationEntries)
    return entries.length > 0 ? new Map(entries) : undefined
  }, [citationEntries])
  const [showActions, setShowActions] = React.useState(false)
  const lastContentRef = React.useRef(message.content)
  const showActionsTimeoutRef = React.useRef<ReturnType<
    typeof setTimeout
  > | null>(null)
  const hasInitialized = React.useRef(false)

  // Track content changes to show/hide copy button during streaming
  React.useEffect(() => {
    if (!isUser) {
      // Initial render - check if message has content
      if (!hasInitialized.current) {
        hasInitialized.current = true
        lastContentRef.current = message.content

        // If message already has content and not actively streaming, show actions
        if (message.content && !(isStreaming && isLastMessage)) {
          setShowActions(true)
        }
        return
      }

      // If streaming just ended, show actions
      if (!isStreaming && message.content && !showActions) {
        if (showActionsTimeoutRef.current) {
          clearTimeout(showActionsTimeoutRef.current)
          showActionsTimeoutRef.current = null
        }
        setShowActions(true)
        return
      }

      // For last message, track content changes
      if (isLastMessage && isStreaming) {
        // Content changed, likely streaming — hide actions
        if (message.content !== lastContentRef.current) {
          lastContentRef.current = message.content
          setShowActions(false)

          // Clear any existing timeout
          if (showActionsTimeoutRef.current) {
            clearTimeout(showActionsTimeoutRef.current)
          }
        }
      } else if (!isLastMessage) {
        // Not last message, always show actions if has content
        if (message.content && !showActions) {
          setShowActions(true)
        }
      }
    }

    return () => {
      if (showActionsTimeoutRef.current) {
        clearTimeout(showActionsTimeoutRef.current)
      }
    }
  }, [message.content, isUser, isLastMessage, isStreaming, showActions])

  const USER_MESSAGE_MAX_HEIGHT = 150
  // A turn of several speakers is a stretch of talk, bubble after bubble.
  const SPOKEN_TURN_MAX_HEIGHT = 480
  const userMessageMaxHeight = speakers
    ? SPOKEN_TURN_MAX_HEIGHT
    : USER_MESSAGE_MAX_HEIGHT
  const QUOTE_PREVIEW_MAX_LENGTH = 240
  const [isQuoteExpanded, setIsQuoteExpanded] = useState(false)
  const shouldTruncateQuote =
    !!message.quote && message.quote.length > QUOTE_PREVIEW_MAX_LENGTH
  const displayedQuote =
    message.quote && shouldTruncateQuote && !isQuoteExpanded
      ? `${message.quote.slice(0, QUOTE_PREVIEW_MAX_LENGTH).trimEnd()}…`
      : (message.quote ?? '')

  React.useEffect(() => {
    if (isUser && userMessageContentRef.current) {
      setIsUserMessageOverflowing(
        userMessageContentRef.current.scrollHeight > userMessageMaxHeight,
      )
    }
  }, [isUser, message.content, userMessageMaxHeight])

  const handleStartEdit = React.useCallback(() => {
    setEditContent(message.content || '')
    setIsEditing(true)
    setTimeout(() => {
      if (editTextareaRef.current) {
        editTextareaRef.current.focus()
        editTextareaRef.current.setSelectionRange(
          editTextareaRef.current.value.length,
          editTextareaRef.current.value.length,
        )
      }
    }, 0)
  }, [message.content])

  const handleCancelEdit = React.useCallback(() => {
    setIsEditing(false)
    setEditContent(message.content || '')
    setTimeout(() => {
      editButtonRef.current?.focus()
    }, 0)
  }, [message.content])

  const handleSubmitEdit = React.useCallback(() => {
    if (editContent.trim() && onEditMessage) {
      onEditMessage(messageIndex, editContent.trim())
      setIsEditing(false)
    }
  }, [editContent, messageIndex, onEditMessage])

  const handleSubmitAssistantEdit = React.useCallback(() => {
    const content = editContent.trim()
    if (!content || !onEditAssistantMessage) return
    setIsEditing(false)
    // A rewrite the chat could not keep opens again with the text typed.
    void Promise.resolve(onEditAssistantMessage(messageIndex, content)).catch(
      () => {
        setEditContent(content)
        setIsEditing(true)
      },
    )
  }, [editContent, messageIndex, onEditAssistantMessage])

  const handleContinue = React.useCallback(() => {
    onContinueAssistantMessage?.(messageIndex)
  }, [messageIndex, onContinueAssistantMessage])

  const handleDelete = React.useCallback(() => {
    if (!onDeleteMessage) return
    setShowDeleteConfirm(true)
  }, [onDeleteMessage])

  const handleConfirmDelete = React.useCallback(() => {
    setShowDeleteConfirm(false)
    onDeleteMessage?.(messageIndex)
  }, [messageIndex, onDeleteMessage])

  const handleCancelDelete = React.useCallback(() => {
    setShowDeleteConfirm(false)
  }, [])

  const handleReport = React.useCallback(() => setIsReporting(true), [])

  const handleCloseReport = React.useCallback(() => setIsReporting(false), [])

  const handleFork = React.useCallback(() => {
    onForkMessage?.(messageIndex)
  }, [messageIndex, onForkMessage])

  const handleRegenerate = React.useCallback(() => {
    if (onRegenerateMessage) {
      onRegenerateMessage(messageIndex)
    }
  }, [messageIndex, onRegenerateMessage])

  const handleCopyUser = React.useCallback(() => {
    if (message.content) {
      navigator.clipboard.writeText(message.content)
      setCopiedUser(true)
      setTimeout(() => setCopiedUser(false), 2000)
    }
  }, [message.content])

  // Format the message date (short for display, full for tooltip)
  const { formattedDate, fullDate } = React.useMemo(() => {
    if (!message.timestamp) return { formattedDate: null, fullDate: null }
    const date =
      message.timestamp instanceof Date
        ? message.timestamp
        : new Date(message.timestamp)
    return {
      formattedDate: date.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
      }),
      fullDate: date.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }),
    }
  }, [message.timestamp])
  const showAssistantFooter =
    !isUser && showMetadata && !(isStreaming && isLastMessage)
  // A reply without text, as one holding only a widget, can be reported too.
  const canReport =
    !!allowReport && !isUser && showMetadata && !isStreaming && !message.isError
  const reportItem = React.useMemo<MessageOverflowMenuItem | null>(
    () =>
      canReport
        ? {
            label: 'Report this reply',
            icon: <TfFlag className="h-4 w-4" aria-hidden="true" />,
            onSelect: handleReport,
          }
        : null,
    [canReport, handleReport],
  )

  const assistantOverflowItems = React.useMemo<
    MessageOverflowMenuItem[]
  >(() => {
    const items: MessageOverflowMenuItem[] = []
    if (onContinueAssistantMessage) {
      items.push({
        label: 'Continue',
        ariaLabel: 'Continue response',
        icon: <ForwardIcon className="h-4 w-4" aria-hidden="true" />,
        onSelect: handleContinue,
      })
    }
    if (onEditAssistantMessage) {
      items.push({
        label: 'Edit',
        ariaLabel: 'Edit response',
        icon: <TfWritingAnimated className="h-4 w-4" aria-hidden="true" />,
        onSelect: handleStartEdit,
      })
    }
    if (onForkMessage) {
      items.push({
        label: 'Fork from here',
        ariaLabel: 'Fork conversation from here',
        icon: <TfFork className="h-4 w-4" aria-hidden="true" />,
        onSelect: handleFork,
      })
    }
    if (reportItem) items.push(reportItem)
    if (onDeleteMessage) {
      items.push({
        label: 'Delete',
        ariaLabel: 'Delete message',
        icon: <TfTrash className="h-4 w-4" aria-hidden="true" />,
        onSelect: handleDelete,
        destructive: true,
      })
    }
    return items
  }, [
    onContinueAssistantMessage,
    onEditAssistantMessage,
    onForkMessage,
    onDeleteMessage,
    reportItem,
    handleContinue,
    handleStartEdit,
    handleFork,
    handleDelete,
  ])

  if (isTimerWakeupMessage(message)) {
    return <TimerWakeupLabel timestamp={message.timestamp} />
  }

  return (
    <div
      className={`relative mx-auto flex w-full max-w-3xl flex-col ${isUser ? 'items-end' : 'items-start'} group mb-6`}
    >
      {/* Display the quoted reply preview above the user's message */}
      {isUser && message.quote && !isEditing && (
        <div className="flex w-full justify-end px-4 pb-1 pt-2">
          <div className="flex max-w-[95%] items-start gap-2 opacity-70">
            <ArrowUturnLeftIcon
              className="mt-1 h-3.5 w-3.5 flex-shrink-0 text-content-secondary"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p
                className={cn(
                  'whitespace-pre-wrap text-sm italic text-content-secondary',
                  !isQuoteExpanded && 'line-clamp-3',
                )}
              >
                {displayedQuote}
              </p>
              {shouldTruncateQuote && (
                <button
                  type="button"
                  onClick={() => setIsQuoteExpanded((prev) => !prev)}
                  className="mt-0.5 text-xs font-medium text-content-secondary underline-offset-2 transition-colors hover:text-content-primary hover:underline"
                >
                  {isQuoteExpanded ? 'Show less' : 'Show more'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Display documents and images for user messages */}
      {hasUserAttachments && (
        <DocumentList
          messageIndex={messageIndex}
          attachments={message.attachments}
        />
      )}

      {hasUserAnswers && !isEditing && (
        <div className="flex w-full flex-col items-end px-4 pt-2">
          {message.research && <ResearchTab />}
          <SentAnswers answers={message.answers ?? []} />
        </div>
      )}

      {/* Chronological timeline rendering (assistant only) */}
      {!isUser &&
        !isEditing &&
        timelineSegments.map((segment, segmentIndex) => {
          if (segment.kind === 'work') {
            const isActive =
              !!isStreaming &&
              !!isLastMessage &&
              (segmentIndex === timelineSegments.length - 1 ||
                segment.blocks.some(isRunningStep))
            return (
              <div
                key={segment.key}
                className="no-scroll-anchoring w-full px-4"
              >
                <WorkProcess
                  blocks={segment.blocks}
                  isActive={isActive}
                  runningSteps={runningSteps}
                  isDarkMode={isDarkMode}
                  research={message.research}
                />
              </div>
            )
          }
          const { block, blockIndex } = segment
          switch (block.type) {
            case 'thinking':
              return (
                <div key={block.id} className="no-scroll-anchoring w-full px-4">
                  <ThoughtProcess
                    thoughts={block.content}
                    isDarkMode={isDarkMode}
                    isThinking={block.isThinking}
                    thinkingDuration={block.duration}
                    startedAt={block.startedAt}
                    summary={block.summary}
                  />
                </div>
              )
            case 'web_search':
              return (
                <div key={block.id} className="no-scroll-anchoring w-full px-4">
                  <WebSearchProcess
                    webSearch={block.state}
                    startedAt={block.startedAt}
                  />
                </div>
              )
            case 'url_fetches':
              return (
                <div key={block.id} className="no-scroll-anchoring w-full px-4">
                  <URLFetchProcess
                    urlFetches={block.fetches}
                    startedAt={block.startedAt}
                  />
                </div>
              )
            case 'web_download':
              return (
                <div key={block.id} className="no-scroll-anchoring w-full px-4">
                  <WebDownloadProcess
                    downloads={block.downloads}
                    startedAt={block.startedAt}
                  />
                </div>
              )
            case 'research_subtopics':
              return (
                <div key={block.id} className="no-scroll-anchoring w-full px-4">
                  <ResearchSubtopicsProcess subtopics={block} />
                </div>
              )
            case 'research_steer':
              return (
                <div
                  key={block.id}
                  role="group"
                  aria-label="Your steering message"
                  className="no-scroll-anchoring flex w-full flex-col items-end gap-1 px-4 py-3"
                >
                  <div
                    className={cn(
                      USER_MESSAGE_BUBBLE_CLASS_NAME,
                      'max-w-[95%] whitespace-pre-wrap break-words',
                    )}
                  >
                    {block.content}
                  </div>
                  <span className="px-1 text-xs text-content-secondary">
                    Steering{block.awaitingStep && ' · Waiting for next step'}
                  </span>
                </div>
              )
            case 'bunker_step':
              return (
                <div key={block.id} className="no-scroll-anchoring w-full px-4">
                  <BunkerStepProcess
                    step={block}
                    alone
                    runningSteps={
                      segmentIndex === timelineSegments.length - 1 ||
                      isRunningStep(block)
                        ? runningSteps
                        : 0
                    }
                  />
                </div>
              )
            case 'connector_call':
              return (
                <div key={block.id} className="no-scroll-anchoring w-full px-4">
                  <ConnectorCallProcess call={block} />
                </div>
              )
            case 'timer_call':
              return (
                <div key={block.id} className="w-full px-4">
                  <TimerCallStep name={block.name} result={block.result} />
                </div>
              )
            case 'tool_call': {
              return (
                <div key={block.id} className="w-full px-4">
                  <GenUIToolCallRenderer
                    toolCalls={[
                      {
                        id: block.toolCallId,
                        name: block.name,
                        arguments: block.arguments,
                        result: block.result,
                        invalidArguments: block.invalidArguments,
                        answers: block.answers,
                        written: block.written,
                      },
                    ]}
                    messageId={message.id}
                    isStreaming={!!isStreaming && !!isLastMessage}
                    isDarkMode={isDarkMode}
                    activeArtifactToolCallId={activeArtifactToolCallId}
                    onRetry={
                      onRegenerateMessage && messageIndex > 0
                        ? () => onRegenerateMessage(messageIndex - 1)
                        : undefined
                    }
                    onRetryToolCall={
                      onRetryToolCall
                        ? (toolCallId) =>
                            onRetryToolCall(messageIndex, toolCallId)
                        : undefined
                    }
                  />
                </div>
              )
            }
            case 'content': {
              const isLastContent =
                displayTimeline.findLastIndex(
                  (b) => b.type === 'content' && !isInvisibleBlock(b),
                ) === blockIndex
              const isActivelyStreaming =
                !!isStreaming && !!isLastMessage && isLastContent
              return (
                <div key={block.id} className="w-full px-4 py-2">
                  <div className="w-full">
                    <div className={MESSAGE_PROSE_CLASS_NAME}>
                      <StreamingContentWrapper
                        isStreaming={isActivelyStreaming}
                      >
                        <StreamingChunkedText
                          content={block.content}
                          isDarkMode={isDarkMode}
                          isUser={false}
                          isStreaming={isActivelyStreaming}
                          citationUrlTitles={citationUrlTitles}
                        />
                      </StreamingContentWrapper>
                    </div>
                  </div>
                </div>
              )
            }
            default:
              return null
          }
        })}

      {!isUser &&
        !isEditing &&
        awaitingApproval.map((call) => (
          <div key={`approval-${call.id}`} className="w-full px-4 py-2">
            <ConnectorApprovalCard call={call} />
          </div>
        ))}

      {!isUser &&
        isStreaming &&
        isLastMessage &&
        !isSpeaking &&
        (() => {
          const lastSegment = timelineSegments.at(-1)
          const hasActiveWork = timelineSegments.some(
            (segment, index) =>
              segment.kind === 'work' &&
              (index === timelineSegments.length - 1 ||
                segment.blocks.some(isRunningStep)),
          )
          // A group of steps working, or a step running, shows the reply's
          // progress in its own header.
          if (
            hasActiveWork ||
            (lastSegment?.kind === 'block' && isRunningStep(lastSegment.block))
          ) {
            return null
          }
          return (
            <div className="w-full px-4 pb-2 pt-2">
              <span className="flex h-3.5 w-3.5 items-center justify-center">
                <StreamingTracerDot
                  tone={
                    lastSegment?.kind === 'block' &&
                    lastSegment.block.type === 'content'
                      ? 'primary'
                      : 'secondary'
                  }
                />
              </span>
            </div>
          )
        })()}

      {/* Full-width edit mode for assistant responses */}
      {!isUser && isEditing && (
        <div className="w-full px-4 py-2">
          <div className="rounded-lg border border-border-subtle bg-surface-chat p-4">
            <textarea
              ref={editTextareaRef}
              aria-label="Edit response"
              value={editContent}
              onChange={(e) => setEditContent(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && isImeComposition(e)) {
                  return
                }
                if (isSubmitShortcut(e, enterToNewline)) {
                  e.preventDefault()
                  handleSubmitAssistantEdit()
                } else if (handleListKeyDown(e)) {
                  return
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  handleCancelEdit()
                }
              }}
              className={cn(
                'w-full resize-none bg-transparent font-chat text-base leading-relaxed text-content-primary placeholder:text-content-muted focus:outline-none',
              )}
              rows={Math.min(
                CONSTANTS.EDIT_TEXTAREA_MAX_ROWS,
                Math.max(
                  CONSTANTS.EDIT_TEXTAREA_MIN_ROWS,
                  editContent.split('\n').length,
                ),
              )}
            />
            <div className="mt-3 flex justify-end gap-2">
              <button
                onClick={handleCancelEdit}
                className="rounded-lg px-4 py-2 text-sm font-medium text-content-primary transition-colors hover:bg-surface-chat-background"
              >
                Cancel
              </button>
              <button
                onClick={handleSubmitAssistantEdit}
                disabled={!editContent.trim()}
                className="rounded-lg bg-surface-chat-background px-4 py-2 text-sm font-medium text-content-primary transition-colors hover:bg-surface-chat-background/80 disabled:opacity-50"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* User message content (or assistant without timeline) */}
      {(message.content || hasUserAttachments || hasUserAnswers) &&
        !(!isUser && message.timeline && message.timeline.length > 0) && (
          <>
            {!isEditing && message.content && (
              <div
                className={`w-full ${isUser ? 'flex justify-end px-4 pb-8 pt-2' : 'px-4 py-2'}`}
              >
                {/* The bubble widens to hold the research tab on it. */}
                <div
                  className={isUser ? 'flex max-w-[95%] flex-col' : 'w-full'}
                >
                  {isUser && message.research && !hasUserAnswers && (
                    <ResearchTab />
                  )}
                  <div
                    className={cn(
                      isUser && !speakers && USER_MESSAGE_BUBBLE_CLASS_NAME,
                    )}
                  >
                    <div className="relative">
                      <div
                        ref={isUser ? userMessageContentRef : undefined}
                        style={
                          isUser &&
                          isUserMessageOverflowing &&
                          !isUserMessageExpanded
                            ? {
                                maxHeight: userMessageMaxHeight,
                                overflow: 'hidden',
                              }
                            : undefined
                        }
                      >
                        {speakers ? (
                          <SpokenTurn parts={speakers} />
                        ) : (
                          <div className={MESSAGE_PROSE_CLASS_NAME}>
                            {!isUser && isStreaming && isLastMessage ? (
                              <StreamingContentWrapper isStreaming={true}>
                                <StreamingChunkedText
                                  content={message.content}
                                  isDarkMode={isDarkMode}
                                  isUser={isUser}
                                  isStreaming={isStreaming}
                                  citationUrlTitles={citationUrlTitles}
                                />
                              </StreamingContentWrapper>
                            ) : (
                              <StreamingChunkedText
                                content={message.content}
                                isDarkMode={isDarkMode}
                                isUser={isUser}
                                // A user's message is written before it is
                                // sent, unless it is being heard.
                                isStreaming={
                                  isUser ? !!message.isBeingHeard : isStreaming
                                }
                                citationUrlTitles={citationUrlTitles}
                              />
                            )}
                          </div>
                        )}
                      </div>

                      {isUser &&
                        isUserMessageOverflowing &&
                        !isUserMessageExpanded && (
                          <div
                            className={cn(
                              'pointer-events-none absolute bottom-0 left-0 right-0 h-16 bg-gradient-to-t to-transparent',
                              speakers
                                ? 'from-surface-chat-background'
                                : 'from-surface-message-user/90',
                            )}
                          />
                        )}
                    </div>

                    {isUser && isUserMessageOverflowing && (
                      <button
                        onClick={() =>
                          setIsUserMessageExpanded(!isUserMessageExpanded)
                        }
                        className="mt-1 flex w-full items-center justify-center gap-1 py-1 text-xs font-medium text-content-secondary transition-colors hover:text-content-primary"
                      >
                        <span>
                          {isUserMessageExpanded ? 'Show less' : 'Show more'}
                        </span>
                        <TfChevronDownAnimated
                          aria-hidden="true"
                          className={cn(
                            'h-3 w-3 transition-transform',
                            isUserMessageExpanded && 'rotate-180',
                          )}
                        />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Full-width edit mode for user messages */}
            {isUser && isEditing && (
              <div className="w-full px-4">
                <div className="rounded-lg border border-border-subtle bg-surface-chat p-4">
                  <textarea
                    ref={editTextareaRef}
                    aria-label="Edit message"
                    value={editContent}
                    onChange={(e) => setEditContent(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && isImeComposition(e)) {
                        return
                      }
                      if (isSubmitShortcut(e, enterToNewline)) {
                        e.preventDefault()
                        handleSubmitEdit()
                      } else if (handleListKeyDown(e)) {
                        return
                      } else if (e.key === 'Escape') {
                        e.preventDefault()
                        handleCancelEdit()
                      }
                    }}
                    className={cn(
                      'w-full resize-none bg-transparent font-chat text-base leading-relaxed text-content-primary placeholder:text-content-muted focus:outline-none',
                    )}
                    rows={Math.min(
                      CONSTANTS.EDIT_TEXTAREA_MAX_ROWS,
                      Math.max(
                        CONSTANTS.EDIT_TEXTAREA_MIN_ROWS,
                        editContent.split('\n').length,
                      ),
                    )}
                  />
                  <div className="mt-3 flex items-center justify-between">
                    <div className="hidden items-center gap-2 text-sm text-content-muted sm:flex">
                      <InformationCircleIcon
                        className="h-4 w-4 shrink-0"
                        aria-hidden="true"
                      />
                      <span>
                        Editing this message will restart the conversation from
                        this point.
                      </span>
                    </div>
                    <div className="flex flex-1 justify-end gap-2">
                      <button
                        onClick={handleCancelEdit}
                        className="rounded-lg px-4 py-2 text-sm font-medium text-content-primary transition-colors hover:bg-surface-chat-background"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={handleSubmitEdit}
                        disabled={!editContent.trim()}
                        className="rounded-lg bg-surface-chat-background px-4 py-2 text-sm font-medium text-content-primary transition-colors hover:bg-surface-chat-background/80 disabled:opacity-50"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Action bar for user messages */}
            {isUser && !isEditing && (
              <div
                className={cn(
                  'flex items-center justify-end gap-1 overflow-visible px-4',
                  message.content ? 'h-0' : 'min-h-8',
                )}
              >
                {formattedDate && (
                  <div className="group/date relative">
                    <span className="px-2 py-1 text-sm text-content-muted">
                      {formattedDate}
                    </span>
                    {fullDate && (
                      <span className="pointer-events-none absolute -bottom-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded border border-border-subtle bg-surface-chat-background px-2 py-1 text-xs text-content-primary opacity-0 shadow-sm transition-opacity group-hover/date:opacity-100">
                        {fullDate}
                      </span>
                    )}
                  </div>
                )}
                {!hideActions && (
                  <>
                    {onRegenerateMessage && (
                      <div className="group/regen relative">
                        <button
                          onClick={handleRegenerate}
                          aria-label="Regenerate response"
                          className="rounded-lg p-2 text-content-secondary transition-colors hover:bg-surface-chat-background hover:text-content-primary"
                        >
                          <TfRefreshTwoArrowsAnimated
                            className="h-4 w-4"
                            aria-hidden="true"
                          />
                        </button>
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute -bottom-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded border border-border-subtle bg-surface-chat-background px-2 py-1 text-xs text-content-primary opacity-0 shadow-sm transition-opacity group-hover/regen:opacity-100"
                        >
                          Regenerate
                        </span>
                      </div>
                    )}
                    {onEditMessage && (
                      <div className="group/edit relative">
                        <button
                          ref={editButtonRef}
                          onClick={handleStartEdit}
                          aria-label="Edit message"
                          className="rounded-lg p-2 text-content-secondary transition-colors hover:bg-surface-chat-background hover:text-content-primary"
                        >
                          <TfWritingAnimated
                            className="h-4 w-4"
                            aria-hidden="true"
                          />
                        </button>
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute -bottom-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded border border-border-subtle bg-surface-chat-background px-2 py-1 text-xs text-content-primary opacity-0 shadow-sm transition-opacity group-hover/edit:opacity-100"
                        >
                          Edit
                        </span>
                      </div>
                    )}
                    {onForkMessage && (
                      <div className="group/fork relative">
                        <button
                          onClick={handleFork}
                          aria-label="Fork conversation from here"
                          className="rounded-lg p-2 text-content-secondary transition-colors hover:bg-surface-chat-background hover:text-content-primary"
                        >
                          <TfFork className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute -bottom-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded border border-border-subtle bg-surface-chat-background px-2 py-1 text-xs text-content-primary opacity-0 shadow-sm transition-opacity group-hover/fork:opacity-100"
                        >
                          Fork from here
                        </span>
                      </div>
                    )}
                    {onDeleteMessage && (
                      <div className="group/delete relative">
                        <button
                          onClick={handleDelete}
                          aria-label="Delete message"
                          className="rounded-lg p-2 text-content-secondary transition-colors hover:bg-surface-chat-background hover:text-red-500"
                        >
                          <TfTrash className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute -bottom-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded border border-border-subtle bg-surface-chat-background px-2 py-1 text-xs text-content-primary opacity-0 shadow-sm transition-opacity group-hover/delete:opacity-100"
                        >
                          Delete
                        </span>
                      </div>
                    )}
                    {message.content && (
                      <div className="group/copy relative">
                        <button
                          onClick={handleCopyUser}
                          aria-label={copiedUser ? 'Copied' : 'Copy message'}
                          className={`flex items-center gap-1.5 rounded-lg p-2 text-xs font-medium transition-all ${
                            copiedUser
                              ? 'bg-green-500/10 text-green-600 dark:bg-green-500/20 dark:text-green-400'
                              : 'text-content-secondary hover:bg-surface-chat-background hover:text-content-primary'
                          }`}
                        >
                          {copiedUser ? (
                            <>
                              <TfBoxCheckmark
                                className="h-4 w-4"
                                aria-hidden="true"
                              />
                              <span>Copied!</span>
                            </>
                          ) : (
                            <TfCopyAnimated
                              className="h-4 w-4"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                        {!copiedUser && (
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute -bottom-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded border border-border-subtle bg-surface-chat-background px-2 py-1 text-xs text-content-primary opacity-0 shadow-sm transition-opacity group-hover/copy:opacity-100"
                          >
                            Copy
                          </span>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </>
        )}

      {/* Files a reply attached, after what it says */}
      {hasReplyAttachments && !isEditing && (
        <div className="w-full pt-2">
          <DocumentList
            messageIndex={messageIndex}
            attachments={message.attachments}
            owner="reply"
          />
        </div>
      )}

      {/* A reply stopped early says so. Only one the user stopped here says
          who stopped it: the service stops replies when it restarts too, and
          when the model runs out of room for them, which says so. */}
      {!(isStreaming && isLastMessage) &&
        (message.canceledByUser ||
          message.bunkerTimeout ||
          (!isUser && message.isInterrupted)) && (
          <div
            role={message.bunkerTimeout ? 'alert' : undefined}
            className="flex w-full items-center gap-2 px-4 pt-2"
          >
            <p className="text-left text-xs text-content-muted">
              {message.canceledByUser ? (
                'Response canceled by user'
              ) : message.bunkerTimeout ? (
                <>
                  <span className="font-medium text-destructive">
                    {message.bunkerTimeout.title}.
                  </span>{' '}
                  {message.bunkerTimeout.suggestion}
                  {message.bunkerTimeout.dedicatedUrl && (
                    <>
                      {' '}
                      For longer jobs, use{' '}
                      <OwnBunkerLink
                        href={message.bunkerTimeout.dedicatedUrl}
                      />
                      .
                    </>
                  )}
                </>
              ) : message.truncated ? (
                'Response reached the length limit'
              ) : (
                'Response stopped'
              )}
            </p>
            {/* The last reply the service stopped goes on where it stopped,
                even one the model ran out of room for as it reasoned. */}
            {!message.canceledByUser &&
              !message.bunkerTimeout &&
              isLastMessage &&
              onContinueAssistantMessage &&
              !hideActions &&
              !isEditing &&
              (message.content || message.truncated) && (
                <button
                  type="button"
                  onClick={handleContinue}
                  aria-label="Continue response"
                  className="flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-content-secondary transition-colors hover:bg-surface-chat-background hover:text-content-primary"
                >
                  <ForwardIcon className="h-3.5 w-3.5" aria-hidden="true" />
                  Continue
                </button>
              )}
          </div>
        )}

      {/* Actions for assistant messages - hidden while streaming the last response */}
      {showAssistantFooter && (
        <div className="mt-4 flex w-full flex-col items-start gap-2 px-4 md:flex-row-reverse md:items-center md:justify-between md:gap-3">
          <MessageMetadata modelDisplayName={modelDisplayName} />
          {/* A reply without text has only its report, which shows once the
              reply has finished. */}
          <div
            className={`flex items-center gap-1 transition-opacity duration-500 ease-in-out ${
              showActions || !message.content
                ? 'opacity-100'
                : 'pointer-events-none opacity-0'
            }`}
          >
            {!hideActions && !isEditing && message.content && (
              <>
                {!(isStreaming && isLastMessage) && (
                  <SourcesButton sources={sources} />
                )}
                {outputContent && <MessageActions content={outputContent} />}
              </>
            )}
            {/* Whether a reply can be read aloud depends on its chat's
                speech provider, not on whether its other actions show. */}
            {!isEditing &&
              outputContent &&
              !isStreaming &&
              !message.isThinking &&
              !message.isError &&
              message.id && (
                <ReadAloudButton
                  messageId={message.id}
                  content={outputContent}
                />
              )}
            {!hideActions && !isEditing && message.content && (
              <>
                {/* Regenerate button - only on last assistant message */}
                {isLastMessage && onRegenerateMessage && messageIndex > 0 && (
                  <div className="group/regen relative">
                    <button
                      onClick={() => onRegenerateMessage(messageIndex - 1)}
                      aria-label="Regenerate response"
                      className="flex items-center gap-1.5 rounded px-2 py-2 text-xs font-medium text-content-secondary transition-all hover:bg-surface-chat-background hover:text-content-primary"
                    >
                      <TfRefreshTwoArrowsAnimated
                        className="h-3.5 w-3.5"
                        aria-hidden="true"
                      />
                    </button>
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -bottom-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded border border-border-subtle bg-surface-chat-background px-2 py-1 text-xs text-content-primary opacity-0 shadow-sm transition-opacity group-hover/regen:opacity-100"
                    >
                      Regenerate
                    </span>
                  </div>
                )}
                <MessageOverflowMenu
                  isDarkMode={isDarkMode}
                  items={assistantOverflowItems}
                  triggerRef={editButtonRef}
                />
              </>
            )}
            {(hideActions || !message.content) && !isEditing && reportItem && (
              <MessageOverflowMenu
                isDarkMode={isDarkMode}
                items={[reportItem]}
                triggerRef={editButtonRef}
              />
            )}
          </div>
        </div>
      )}
      {isReporting && (
        <ReportReplyModalLazy
          reply={message}
          isDarkMode={isDarkMode}
          onClose={handleCloseReport}
        />
      )}
      <ConfirmDialog
        isOpen={showDeleteConfirm}
        title={isUser ? 'Delete message?' : 'Delete response?'}
        description={
          isUser
            ? 'This message will be removed from the conversation. This cannot be undone.'
            : 'This response will be removed from the conversation. This cannot be undone.'
        }
        confirmLabel="Delete"
        variant="destructive"
        onConfirm={handleConfirmDelete}
        onCancel={handleCancelDelete}
      />
    </div>
  )
}

const DefaultMessage = memo(DefaultMessageComponent)

export const DefaultMessageRenderer: MessageRenderer = {
  id: 'default',
  canRender: () => true,
  render: DefaultMessage as (props: MessageRenderProps) => JSX.Element,
}
