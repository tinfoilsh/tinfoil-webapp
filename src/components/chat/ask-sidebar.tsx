import { findSelectableModel, type BaseModel } from '@/config/models'
import { speakText } from '@/services/harness/speech'
import { TfBoxX } from '@tinfoilsh/tinfoil-icons'
import { TfChat2Animated } from '@tinfoilsh/tinfoil-icons/animated'
import { memo, useCallback, useRef } from 'react'
import { LoadingDots } from '../loading-dots'
import { CONSTANTS } from './constants'
import type { SidebarChatState } from './hooks/use-sidebar-chat'
import { MessageRendererHost } from './message-renderer-host'
import { QuoteSelectionPopover } from './quote-selection-popover'
import { messageOutputContent } from './renderers/default/timeline-segments'
import { RightSidebarPanel } from './sidebar-layout'
import { SpeechProvider } from './speech-context'
import type { AIModel, Message } from './types'

type AskSidebarProps = {
  isOpen: boolean
  onClose: () => void
  // Fired when the user highlights text inside the sidebar and chooses
  // "Quote". The quote is piped back into the main chat's input (the sidebar
  // itself has no input of its own).
  onQuote?: (text: string) => void
  state: SidebarChatState
  models: BaseModel[]
  selectedModel: AIModel
  isDarkMode: boolean
}

const SidebarMessage = memo(function SidebarMessage({
  message,
  messageIndex,
  model,
  isDarkMode,
  isLastMessage,
  isStreaming,
}: {
  message: Message
  messageIndex: number
  model: BaseModel
  isDarkMode: boolean
  isLastMessage: boolean
  isStreaming: boolean
}) {
  return (
    <MessageRendererHost
      message={message}
      messageIndex={messageIndex}
      model={model}
      isDarkMode={isDarkMode}
      isLastMessage={isLastMessage}
      isStreaming={isStreaming}
      // An ask is not kept, so its reply can be reported once it has
      // finished, with or without an id: a report never carries it.
      allowReport
    />
  )
})

export function AskSidebar({
  isOpen,
  onClose,
  onQuote,
  state,
  models,
  selectedModel,
  isDarkMode,
}: AskSidebarProps) {
  const { messages, isWaitingForResponse, isStreaming } = state
  const hasMessages = messages.length > 0
  const currentModel = findSelectableModel(selectedModel, models) || models[0]
  const sidebarScrollRef = useRef<HTMLDivElement>(null)

  const showLoadingDots = isWaitingForResponse
  // An ask's thread is not kept, so the harness reads an answer's text as it
  // reads text a user selected.
  const speak = useCallback(
    (messageId: string, signal: AbortSignal) => {
      const target = messages.find((message) => message.id === messageId)
      return speakText(target ? messageOutputContent(target) : '', signal)
    },
    [messages],
  )

  return (
    <SpeechProvider speak={speak}>
      <RightSidebarPanel
        isOpen={isOpen}
        className="overflow-hidden font-aeonik"
        style={{
          width: CONSTANTS.MOBILE_SIDEBAR_WIDTH,
          maxWidth: `${CONSTANTS.ASK_SIDEBAR_WIDTH_PX}px`,
        }}
      >
        {/* Header */}
        <div className="flex flex-shrink-0 items-center justify-between border-b border-border-subtle px-4 py-3">
          <div className="flex items-center gap-2 text-content-primary">
            <TfChat2Animated className="h-5 w-5" aria-hidden="true" />
            <span className="text-sm font-medium">Ask</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-border-subtle bg-surface-chat text-content-secondary transition-colors hover:bg-surface-chat-background"
            aria-label="Close ask sidebar"
          >
            <TfBoxX className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Messages area */}
        {isOpen && onQuote && (
          <QuoteSelectionPopover
            containerRef={sidebarScrollRef}
            onQuote={onQuote}
          />
        )}
        <div ref={sidebarScrollRef} className="flex flex-1 overflow-y-auto">
          {hasMessages && currentModel ? (
            <div className="flex-1 [container-type:inline-size]">
              <div className="flex flex-col gap-2 px-2 py-4">
                {messages.map((message, i) => (
                  <SidebarMessage
                    key={`${message.role}-${i}`}
                    message={message}
                    messageIndex={i}
                    model={currentModel}
                    isDarkMode={isDarkMode}
                    isLastMessage={i === messages.length - 1}
                    isStreaming={i === messages.length - 1 && isStreaming}
                  />
                ))}
                {showLoadingDots && (
                  <div className="mx-auto flex w-full max-w-3xl px-4">
                    <LoadingDots />
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center px-6 text-center">
              <p className="text-sm text-content-secondary">
                Highlight text in the chat and choose <strong>Ask</strong> to
                start a side-conversation about it.
              </p>
            </div>
          )}
        </div>
      </RightSidebarPanel>

      {/* Mobile overlay */}
      {isOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50 md:hidden"
          onClick={onClose}
        />
      )}
    </SpeechProvider>
  )
}
