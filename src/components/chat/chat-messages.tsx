import {
  findSelectableModel,
  type AutoIntelligenceLevelId,
  type BaseModel,
} from '@/config/models'
import { useChatPrint } from '@/hooks/use-chat-print'
import { CHAT_END } from '@/services/harness/protocol'
import 'katex/dist/katex.min.css'
import React, {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { ComposerConnectors, ComposerVoice } from './chat-input'
import {
  canRemoveChatSpacerWithoutJump,
  getChatContentBottomScrollTop,
  getChatPromptScrollTop,
} from './chat-scroll'
import type { ComposerError } from './components/composer-error-notice'
import { UnsavedImagesProvider } from './components/unsaved-images-notice'
import { CONSTANTS } from './constants'
import {
  DocumentTextProvider,
  type LoadDocumentText,
  type LoadOriginalFile,
  type PromoteAttachment,
} from './document-text-context'
import {
  ArtifactVersionsContext,
  type ArtifactVersions,
} from './genui/artifact-versions-context'
import {
  QuestionsContext,
  type QuestionAnswering,
} from './genui/questions-context'
import type { ReasoningEffort } from './hooks/use-reasoning-effort'
import type { SuggestedQuestion } from './hooks/use-suggested-questions'
import { ImageGalleryProvider } from './image-gallery-context'
import { MessageRendererHost } from './message-renderer-host'
import { PrintableChat } from './PrintableChat'
import type { PromptPreset } from './prompts/types'
import { priorCitationEntriesByMessage } from './renderers/components/citation-url'
import {
  COMPACTING_LABEL,
  CompactionMarker,
} from './renderers/components/CompactionMarker'
import {
  ConnectorApprovalsContext,
  type ConnectorApproving,
} from './renderers/components/ConnectorApprovalCard'
import { StreamingTracerDot } from './renderers/components/StreamingTracerDot'
import { SpeechProvider, type Speak } from './speech-context'
import type { Attachment, Compaction, LabelType, Message } from './types'
import { WelcomeScreen } from './WelcomeScreen'

type ChatMessagesProps = {
  messages: Message[]
  // The compaction markers the chat shows, by the message each shows before,
  // or by CHAT_END for one after the last message.
  compactions?: Readonly<Record<string, Compaction>>
  isDarkMode: boolean
  chatId: string
  isWaitingForResponse?: boolean
  isStreamingResponse?: boolean
  activeArtifactToolCallId?: string | null
  // A chat the safeguards flagged: its messages offer no actions.
  readOnly?: boolean
  isPremium?: boolean
  models?: BaseModel[]
  onSubmit?: (e: React.FormEvent) => void
  input?: string
  setInput?: (value: string) => void
  loadingState?: any
  retryInfo?: { attempt: number; maxRetries: number; error?: string } | null
  cancelGeneration?: () => void
  inputRef?: React.RefObject<HTMLTextAreaElement | null>
  handleInputFocus?: () => void
  handleDocumentUpload?: (file: File) => Promise<void>
  processedDocuments?: any[]
  removeDocument?: (id: string) => void
  selectedModel?: string
  handleModelSelect?: (model: string) => void
  expandedLabel?: LabelType
  handleLabelClick?: (
    label: Exclude<LabelType, null>,
    action: () => void,
  ) => void
  onEditMessage?: (messageIndex: number, newContent: string) => void
  onRegenerateMessage?: (messageIndex: number) => void
  onDeleteMessage?: (messageIndex: number) => void
  onEditAssistantMessage?: (
    messageIndex: number,
    newContent: string,
  ) => void | Promise<void>
  onContinueAssistantMessage?: (messageIndex: number) => void
  onForkMessage?: (messageIndex: number) => void
  onRetryToolCall?: (
    messageIndex: number,
    toolCallId: string,
  ) => Promise<boolean>
  // Reads a full-size image for the gallery, which shows thumbnails without
  // it, the text of a document whose message does not carry it, and the
  // file an attachment was uploaded as.
  loadImage?: (attachment: Attachment, signal: AbortSignal) => Promise<Blob>
  loadDocumentText?: LoadDocumentText
  loadOriginalFile?: LoadOriginalFile
  promoteAttachment?: PromoteAttachment
  speak?: Speak
  // What the chat's questions widgets can do; without it they take no
  // answers.
  questions?: QuestionAnswering
  // Answers the calls of the reply running now that wait for the user's
  // approval; without it they take none.
  approvals?: ConnectorApproving
  // The versions the chat's artifact cards follow; without them each card
  // shows the version it drew.
  artifactVersions?: ArtifactVersions
  // The chat keeps its images only while the page is open.
  imagesUnsaved?: boolean
  // Messages before those shown: how many, and loading them, which resolves
  // to whether they all loaded. A print loads them first.
  earlierMessageCount?: number
  loadEarlierMessages?: () => Promise<boolean>
  showScrollButton?: boolean
  webSearchEnabled?: boolean
  onWebSearchToggle?: () => void
  researchEnabled?: boolean
  researchAvailable?: boolean
  onResearchToggle?: () => void
  connectors?: ComposerConnectors
  voice?: ComposerVoice
  reasoningEffort?: ReasoningEffort
  setReasoningEffort?: (effort: ReasoningEffort) => void
  thinkingEnabled?: boolean
  setThinkingEnabled?: (enabled: boolean) => void
  autoIntelligence: AutoIntelligenceLevelId
  setAutoIntelligence: (level: AutoIntelligenceLevelId) => void
  isTemporaryMode?: boolean
  activePromptPreset?: PromptPreset | null
  promptPresets?: readonly PromptPreset[]
  onOpenPromptLibrary?: () => void
  onSelectPromptPreset?: (presetId: string | null) => void
  // Questions the welcome screen offers to send as the first message, while
  // the composer holds no draft.
  suggestedQuestions?: readonly SuggestedQuestion[]
  onAskSuggestedQuestion?: (question: string) => void
  hasDraft?: boolean
  // Shown above the welcome screen's composer, as an error from a send.
  composerNotice?: React.ReactNode
  uploadError?: ComposerError | null
  onDismissUploadError?: () => void
  quote?: string | null
  onClearQuote?: () => void
}

function getMessageActiveArtifactToolCallId(
  message: Message,
  activeArtifactToolCallId?: string | null,
): string | null {
  if (!activeArtifactToolCallId) return null
  const isActive =
    message.toolCalls?.some(
      (toolCall) => toolCall.id === activeArtifactToolCallId,
    ) ||
    message.timeline?.some(
      (block) =>
        block.type === 'tool_call' &&
        block.toolCallId === activeArtifactToolCallId,
    )
  return isActive ? activeArtifactToolCallId : null
}

// Optimized wrapper component that receives expanded state from parent
const ChatMessage = memo(
  function ChatMessage({
    message,
    messageIndex,
    model,
    isDarkMode,
    isLastMessage = false,
    isStreaming = false,
    isSpeaking = false,
    activeArtifactToolCallId,
    priorCitationEntries,
    hideActions = false,
    allowReport = false,
    outOfContext = false,
    onEditMessage,
    onRegenerateMessage,
    onDeleteMessage,
    onEditAssistantMessage,
    onContinueAssistantMessage,
    onForkMessage,
    onRetryToolCall,
  }: {
    message: Message
    messageIndex: number
    model: BaseModel
    isDarkMode: boolean
    isLastMessage?: boolean
    isStreaming?: boolean
    isSpeaking?: boolean
    activeArtifactToolCallId?: string | null
    priorCitationEntries?: string
    hideActions?: boolean
    allowReport?: boolean
    outOfContext?: boolean
    onEditMessage?: (messageIndex: number, newContent: string) => void
    onRegenerateMessage?: (messageIndex: number) => void
    onDeleteMessage?: (messageIndex: number) => void
    onEditAssistantMessage?: (
      messageIndex: number,
      newContent: string,
    ) => void | Promise<void>
    onContinueAssistantMessage?: (messageIndex: number) => void
    onForkMessage?: (messageIndex: number) => void
    onRetryToolCall?: (
      messageIndex: number,
      toolCallId: string,
    ) => Promise<boolean>
  }) {
    return (
      <MessageRendererHost
        message={message}
        messageIndex={messageIndex}
        model={model}
        isDarkMode={isDarkMode}
        isLastMessage={isLastMessage}
        isStreaming={isStreaming}
        isSpeaking={isSpeaking}
        activeArtifactToolCallId={activeArtifactToolCallId}
        priorCitationEntries={priorCitationEntries}
        hideActions={hideActions}
        allowReport={allowReport}
        outOfContext={outOfContext}
        onEditMessage={onEditMessage}
        onRegenerateMessage={onRegenerateMessage}
        onDeleteMessage={onDeleteMessage}
        onEditAssistantMessage={onEditAssistantMessage}
        onContinueAssistantMessage={onContinueAssistantMessage}
        onForkMessage={onForkMessage}
        onRetryToolCall={onRetryToolCall}
      />
    )
  },
  (prevProps, nextProps) => {
    // toMessage() creates a new Message object on every streaming chunk,
    // so reference equality naturally re-renders the active message.
    // Non-streaming messages keep stable references from the messages array.
    return (
      prevProps.message === nextProps.message &&
      prevProps.messageIndex === nextProps.messageIndex &&
      prevProps.model === nextProps.model &&
      prevProps.isDarkMode === nextProps.isDarkMode &&
      prevProps.isLastMessage === nextProps.isLastMessage &&
      prevProps.isStreaming === nextProps.isStreaming &&
      prevProps.isSpeaking === nextProps.isSpeaking &&
      prevProps.activeArtifactToolCallId ===
        nextProps.activeArtifactToolCallId &&
      prevProps.priorCitationEntries === nextProps.priorCitationEntries &&
      prevProps.hideActions === nextProps.hideActions &&
      prevProps.allowReport === nextProps.allowReport &&
      prevProps.outOfContext === nextProps.outOfContext &&
      prevProps.onEditMessage === nextProps.onEditMessage &&
      prevProps.onRegenerateMessage === nextProps.onRegenerateMessage &&
      prevProps.onDeleteMessage === nextProps.onDeleteMessage &&
      prevProps.onEditAssistantMessage === nextProps.onEditAssistantMessage &&
      prevProps.onContinueAssistantMessage ===
        nextProps.onContinueAssistantMessage &&
      prevProps.onForkMessage === nextProps.onForkMessage &&
      prevProps.onRetryToolCall === nextProps.onRetryToolCall
    )
  },
)

// Loading indicator with EXACT same structure as collapsed ThoughtProcess
const LoadingMessage = memo(function LoadingMessage({
  isDarkMode,
  isRetrying = false,
  isCompacting = false,
  retryInfo,
}: {
  isDarkMode: boolean
  isRetrying?: boolean
  isCompacting?: boolean
  retryInfo?: { attempt: number; maxRetries: number; error?: string } | null
}) {
  const getRetryMessage = () => {
    if (!retryInfo) return 'Connection issue. Retrying...'

    const { attempt, maxRetries, error } = retryInfo
    let errorType = 'Connection issue'

    if (error) {
      const lowerError = error.toLowerCase()
      if (lowerError.includes('network') || lowerError.includes('fetch')) {
        errorType = 'Network error'
      } else if (
        lowerError.includes('timeout') ||
        lowerError.includes('timed out')
      ) {
        errorType = 'Request timeout'
      } else if (lowerError.includes('rate limit') || error.includes('429')) {
        errorType = 'Rate limited'
      } else if (lowerError.includes('server') || error.includes('500')) {
        errorType = 'Server error'
      }
    }

    return `${errorType}. Attempting retry (${attempt} of ${maxRetries})...`
  }

  return (
    <div className="no-scroll-anchoring group mx-auto mb-6 flex w-full max-w-3xl flex-col items-start px-4 pt-6">
      <div className="flex w-full flex-col gap-2">
        <StreamingTracerDot
          tone="secondary"
          label={isCompacting ? COMPACTING_LABEL : 'Waiting for response'}
        />
        {isRetrying && (
          <span className="text-sm text-content-secondary">
            {getRetryMessage()}
          </span>
        )}
      </div>
    </div>
  )
})

export function ChatMessages({
  messages,
  compactions = {},
  isDarkMode,
  chatId,
  isWaitingForResponse = false,
  isStreamingResponse = false,
  activeArtifactToolCallId,
  readOnly = false,
  isPremium,
  models,
  onSubmit,
  input,
  setInput,
  loadingState,
  retryInfo,
  cancelGeneration,
  inputRef,
  handleInputFocus,
  handleDocumentUpload,
  processedDocuments,
  removeDocument,
  selectedModel,
  handleModelSelect,
  expandedLabel,
  handleLabelClick,
  onEditMessage,
  onRegenerateMessage,
  onDeleteMessage,
  onEditAssistantMessage,
  onContinueAssistantMessage,
  onForkMessage,
  onRetryToolCall,
  loadImage,
  loadDocumentText,
  loadOriginalFile,
  promoteAttachment,
  speak,
  questions,
  approvals,
  artifactVersions,
  imagesUnsaved = false,
  earlierMessageCount = 0,
  loadEarlierMessages,
  showScrollButton,
  webSearchEnabled,
  onWebSearchToggle,
  researchEnabled,
  researchAvailable,
  onResearchToggle,
  connectors,
  voice,
  reasoningEffort,
  setReasoningEffort,
  thinkingEnabled,
  setThinkingEnabled,
  autoIntelligence,
  setAutoIntelligence,
  isTemporaryMode,
  activePromptPreset,
  promptPresets,
  onOpenPromptLibrary,
  onSelectPromptPreset,
  suggestedQuestions,
  onAskSuggestedQuestion,
  hasDraft,
  composerNotice,
  uploadError,
  onDismissUploadError,
  quote,
  onClearQuote,
}: ChatMessagesProps) {
  const [mounted, setMounted] = useState(false)
  const messageActions = readOnly
    ? {}
    : {
        onEditMessage,
        onRegenerateMessage,
        onDeleteMessage,
        onEditAssistantMessage,
        onContinueAssistantMessage,
        onForkMessage,
        onRetryToolCall,
      }
  const [showSpacer, setShowSpacer] = useState(false)
  const prevMessageCountRef = React.useRef(messages.length)
  const previousLastMessageRef = useRef(
    messages.at(-1)?.id ?? messages.at(-1)?.turnId,
  )
  const previousChatIdRef = useRef(chatId)
  const anchorPendingRef = useRef(false)
  const messageCountWhenSpacerSetRef = React.useRef<number | null>(null)
  const spacerRef = React.useRef<HTMLDivElement>(null)
  const conversationRef = useRef<HTMLDivElement>(null)
  const printRef = useRef<HTMLDivElement>(null)
  const printReadyResolverRef = useRef<(() => void) | null>(null)
  const [printRequested, setPrintRequested] = useState(false)

  const preparePrint = useCallback(async () => {
    if (loadEarlierMessages && !(await loadEarlierMessages()))
      throw new Error('Earlier messages could not be loaded')
    await new Promise<void>((resolve) => {
      printReadyResolverRef.current = resolve
      setPrintRequested(true)
    })
  }, [loadEarlierMessages])

  useLayoutEffect(() => {
    if (!printRequested) return
    printReadyResolverRef.current?.()
    printReadyResolverRef.current = null
  }, [printRequested])

  useEffect(() => {
    const resolver = printReadyResolverRef
    return () => {
      resolver.current?.()
      resolver.current = null
    }
  }, [])

  const cleanupPrint = useCallback(() => {
    printReadyResolverRef.current?.()
    printReadyResolverRef.current = null
    setPrintRequested(false)
  }, [])

  useChatPrint({
    printRef,
    enabled: messages.length > 0,
    prepare: preparePrint,
    cleanup: cleanupPrint,
  })

  // Show spacer when user sends a new message
  useLayoutEffect(() => {
    const changedChat =
      previousChatIdRef.current !== chatId && !!previousChatIdRef.current
    previousChatIdRef.current = chatId
    const lastMessage = messages[messages.length - 1]
    const lastMessageId = lastMessage?.id ?? lastMessage?.turnId
    if (changedChat) {
      setShowSpacer(false)
      anchorPendingRef.current = false
      messageCountWhenSpacerSetRef.current = null
    } else if (
      messages.length > prevMessageCountRef.current &&
      lastMessageId !== previousLastMessageRef.current &&
      lastMessage?.role === 'user'
    ) {
      anchorPendingRef.current = true
      setShowSpacer(true)
      messageCountWhenSpacerSetRef.current = messages.length
    }
    prevMessageCountRef.current = messages.length
    previousLastMessageRef.current = lastMessageId
  }, [chatId, messages])

  useLayoutEffect(() => {
    if (!anchorPendingRef.current || !spacerRef.current) return
    const container = spacerRef.current.closest<HTMLElement>(
      '[data-scroll-container="main"]',
    )
    const top = container ? getChatPromptScrollTop(container) : null
    if (!container || top === null) return
    anchorPendingRef.current = false
    container.scrollTo({ top, behavior: 'smooth' })
  }, [showSpacer, messages, mounted])

  useLayoutEffect(() => {
    const container = conversationRef.current?.closest<HTMLElement>(
      '[data-scroll-container="main"]',
    )
    if (container && !anchorPendingRef.current && !spacerRef.current)
      container.scrollTo({
        top: getChatContentBottomScrollTop(
          container.scrollHeight,
          container.clientHeight,
          0,
        ),
      })
  }, [chatId, mounted])

  // Reset spacer after an active response has grown beyond the viewport
  React.useEffect(() => {
    const spacerSetForCurrentMessage =
      messageCountWhenSpacerSetRef.current === messages.length
    const spacer = spacerRef.current
    const scrollContainer = spacer?.closest(
      '[data-scroll-container="main"]',
    ) as HTMLElement | null

    if (
      !isStreamingResponse &&
      !spacerSetForCurrentMessage &&
      spacer &&
      scrollContainer &&
      canRemoveChatSpacerWithoutJump(
        scrollContainer.scrollHeight,
        scrollContainer.scrollTop,
        scrollContainer.clientHeight,
        spacer.offsetHeight,
      )
    ) {
      setShowSpacer(false)
    }
  }, [showScrollButton, messages.length, isStreamingResponse])

  // Get the current model - always defined since config must load
  const currentModel = useMemo(() => {
    if (!models || models.length === 0 || !selectedModel) {
      // This should never happen since chat interface doesn't load without config
      // but TypeScript needs this check
      return models?.[0] || null
    }
    return findSelectableModel(selectedModel, models) || models[0]
  }, [models, selectedModel])

  const priorCitationsCacheRef = useRef<{
    prefix: Message[]
    entries: string[]
  } | null>(null)
  const priorCitations = useMemo(() => {
    const prefix = messages.slice(0, -1)
    const cached = priorCitationsCacheRef.current
    if (
      cached &&
      cached.entries.length === messages.length &&
      cached.prefix.length === prefix.length &&
      prefix.every((message, index) => message === cached.prefix[index])
    ) {
      return cached.entries
    }
    const entries = priorCitationEntriesByMessage(messages)
    priorCitationsCacheRef.current = { prefix, entries }
    return entries
  }, [messages])

  // Separate messages into archived and live sections - memoize this calculation
  useEffect(() => {
    setMounted(true)
  }, [])

  if (
    messages.length === 0 &&
    !isWaitingForResponse &&
    (!voice || voice.status === 'off')
  ) {
    return (
      <WelcomeScreen
        chatId={chatId}
        isDarkMode={isDarkMode}
        isPremium={isPremium}
        models={models}
        onSubmit={readOnly ? undefined : onSubmit}
        input={input}
        setInput={setInput}
        loadingState={loadingState}
        cancelGeneration={cancelGeneration}
        inputRef={inputRef}
        handleInputFocus={handleInputFocus}
        handleDocumentUpload={handleDocumentUpload}
        processedDocuments={processedDocuments}
        removeDocument={removeDocument}
        selectedModel={selectedModel}
        handleModelSelect={handleModelSelect}
        expandedLabel={expandedLabel as LabelType}
        handleLabelClick={handleLabelClick}
        webSearchEnabled={webSearchEnabled}
        onWebSearchToggle={onWebSearchToggle}
        researchEnabled={researchEnabled}
        researchAvailable={researchAvailable}
        onResearchToggle={onResearchToggle}
        connectors={connectors}
        voice={voice}
        reasoningEffort={reasoningEffort}
        setReasoningEffort={setReasoningEffort}
        thinkingEnabled={thinkingEnabled}
        setThinkingEnabled={setThinkingEnabled}
        autoIntelligence={autoIntelligence}
        setAutoIntelligence={setAutoIntelligence}
        isTemporaryMode={isTemporaryMode}
        activePromptPreset={activePromptPreset}
        promptPresets={promptPresets}
        onOpenPromptLibrary={onOpenPromptLibrary}
        onSelectPromptPreset={onSelectPromptPreset}
        suggestedQuestions={suggestedQuestions}
        onAskSuggestedQuestion={readOnly ? undefined : onAskSuggestedQuestion}
        hasDraft={hasDraft}
        composerNotice={composerNotice}
        uploadError={uploadError}
        onDismissUploadError={onDismissUploadError}
        quote={quote}
        onClearQuote={onClearQuote}
      />
    )
  }

  if (!mounted) {
    return <div className="h-full"></div>
  }

  // Early return if no model (should never happen)
  if (!currentModel) {
    return <div className="mx-auto w-full max-w-3xl px-4 pb-6 pt-6"></div>
  }

  const isSpeaking = voice?.status === 'speaking'
  // Show loading dots only if waiting and no assistant thinking message exists yet
  const showLoadingPlaceholder = isWaitingForResponse && !isSpeaking
  // The messages before the chat's latest written compaction marker, which
  // the model reads only as the marker's summary. A marker still being
  // written may fail, so the messages before it stay as they are until then.
  const endCompaction = compactions[CHAT_END]
  const contextStart =
    endCompaction?.isRunning === false
      ? messages.length
      : messages.findLastIndex(
          ({ id }) => !!id && compactions[id]?.isRunning === false,
        )
  return (
    <ImageGalleryProvider
      key={chatId}
      messages={messages}
      loadImage={loadImage}
      loadOriginal={loadOriginalFile}
    >
      <DocumentTextProvider
        load={loadDocumentText}
        loadOriginal={loadOriginalFile}
        promote={readOnly ? undefined : promoteAttachment}
      >
        <SpeechProvider speak={readOnly ? undefined : speak}>
          {/* Not a live region: ChatAnnouncer reads each finished response once.
          role="log" implies aria-live="polite", which would read the
          response (and every message of a newly opened chat) a second time. */}
          <div
            ref={conversationRef}
            role="log"
            aria-label="Conversation"
            aria-live="off"
            aria-busy={isStreamingResponse}
            className="mx-auto w-full min-w-0 px-0 pb-6 pt-6 font-chat md:px-4"
          >
            {loadEarlierMessages && (
              <div className="flex justify-center px-4 pb-8">
                <button
                  type="button"
                  onClick={() => void loadEarlierMessages()}
                  className="hover:bg-surface-secondary rounded-full border border-border-subtle bg-surface-chat px-4 py-2 text-sm text-content-secondary transition-colors hover:text-content-primary"
                >
                  {earlierMessageCount > 0
                    ? `Show ${earlierMessageCount} earlier ${earlierMessageCount === 1 ? 'message' : 'messages'}`
                    : 'Show earlier messages'}
                </button>
              </div>
            )}
            <UnsavedImagesProvider value={imagesUnsaved}>
              <QuestionsContext.Provider value={questions ?? null}>
                <ConnectorApprovalsContext.Provider
                  value={readOnly ? null : (approvals ?? null)}
                >
                  <ArtifactVersionsContext.Provider
                    value={artifactVersions ?? null}
                  >
                    {messages.map((message, index) => {
                      const isLast = index === messages.length - 1
                      const compaction = message.id
                        ? compactions[message.id]
                        : undefined
                      return (
                        <React.Fragment
                          key={message.id ?? `${chatId}-${index}`}
                        >
                          {compaction && (
                            <CompactionMarker
                              id={compaction.id}
                              isRunning={compaction.isRunning}
                              summary={compaction.summary}
                              messageCount={compaction.messageCount}
                              startedAt={compaction.startedAt}
                              outOfContext={index < contextStart}
                            />
                          )}
                          <ChatMessage
                            message={message}
                            messageIndex={index}
                            model={currentModel}
                            isDarkMode={isDarkMode}
                            isLastMessage={isLast}
                            isStreaming={
                              isLast &&
                              isStreamingResponse &&
                              (message.role === 'user' || !isWaitingForResponse)
                            }
                            isSpeaking={isLast && isSpeaking}
                            activeArtifactToolCallId={getMessageActiveArtifactToolCallId(
                              message,
                              activeArtifactToolCallId,
                            )}
                            priorCitationEntries={
                              priorCitations[index] || undefined
                            }
                            hideActions={readOnly}
                            // A chat's reply can be reported once the chat
                            // service stored it, in a flagged chat too.
                            allowReport={!!message.id}
                            outOfContext={index < contextStart}
                            {...messageActions}
                          />
                        </React.Fragment>
                      )
                    })}
                  </ArtifactVersionsContext.Provider>
                </ConnectorApprovalsContext.Provider>
              </QuestionsContext.Provider>
            </UnsavedImagesProvider>
            {endCompaction && (
              <CompactionMarker
                id={endCompaction.id}
                isRunning={endCompaction.isRunning}
                summary={endCompaction.summary}
                messageCount={endCompaction.messageCount}
                startedAt={endCompaction.startedAt}
              />
            )}
            {showLoadingPlaceholder && (
              <LoadingMessage
                isDarkMode={isDarkMode}
                isRetrying={loadingState === 'retrying'}
                isCompacting={Object.values(compactions).some(
                  ({ isRunning }) => isRunning,
                )}
                retryInfo={retryInfo}
              />
            )}
            {/* Spacer allows scrolling the user message to the top of the viewport.
          Subtracts the composer height (set on the scroll container as
          --input-area-height) so the total over-scroll is just enough for the
          fade above the input area, not a full viewport of empty space.
          Sized from --app-height, like the app shell, so the two change
          height together when the on-screen keyboard opens or closes. */}
            {showSpacer && (
              <div
                ref={spacerRef}
                data-spacer
                className="flex-shrink-0"
                style={{
                  height: `max(0px, calc(var(--app-height, 100dvh) - var(--input-area-height, 0px) - ${CONSTANTS.CHAT_INPUT_BOTTOM_GAP_PX}px))`,
                }}
                aria-hidden="true"
              />
            )}
            {printRequested && (
              <PrintableChat messages={messages} printRef={printRef} />
            )}
          </div>
        </SpeechProvider>
      </DocumentTextProvider>
    </ImageGalleryProvider>
  )
}
