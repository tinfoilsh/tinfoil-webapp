import type { Attachment, LoadingState, Message } from '@/components/chat/types'
import type { BaseModel } from '@/config/models'
import type { AttachmentDescriptor } from '@/services/harness/types'
import type { JSX } from 'react'

// ProcessedDocument type for chat input documents
export type ProcessedDocument = {
  id: string
  name: string
  time: Date
  content?: string
  isUploading?: boolean
  isUnsupported?: boolean
  pdf?: File
  attachment?: Attachment // The resolved attachment for this document
  // What the upload returned, which the message that uses it sends.
  descriptor?: AttachmentDescriptor
}

export interface MessageRenderProps {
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
  /**
   * Offer a report of this reply to Tinfoil once it has finished. Shared
   * chats leave it off: the chat is someone else's, and the report speaks of
   * the user's own question.
   */
  allowReport?: boolean
  onEditMessage?: (messageIndex: number, newContent: string) => void
  onRegenerateMessage?: (messageIndex: number) => void
  /** Remove this message from the conversation. */
  onDeleteMessage?: (messageIndex: number) => void
  /**
   * Rewrite an assistant response's text in place. Rejects when the chat
   * could not keep the rewrite.
   */
  onEditAssistantMessage?: (
    messageIndex: number,
    newContent: string,
  ) => void | Promise<void>
  /** Ask the model to resume an assistant response. */
  onContinueAssistantMessage?: (messageIndex: number) => void
  /** Start a new conversation containing every message up to this one. */
  onForkMessage?: (messageIndex: number) => void
  /**
   * Retry a single failed GenUI tool call in place. Resolves true when repaired
   * and preserves typed failures for the retry card.
   */
  onRetryToolCall?: (
    messageIndex: number,
    toolCallId: string,
  ) => Promise<boolean>
}

export interface InputRenderProps {
  chatId: string
  onSubmit: (content: Message['content'], attachments?: Attachment[]) => void
  isDarkMode: boolean
  isPremium: boolean
  model: BaseModel
  input: string
  setInput: (value: string) => void
  loadingState: LoadingState
  cancelGeneration: () => void
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  handleInputFocus: () => void
  handleDocumentUpload?: (file: File) => Promise<void>
  processedDocuments?: ProcessedDocument[]
  removeDocument?: (id: string) => void
  hasMessages?: boolean
  webSearchEnabled?: boolean
  onWebSearchToggle?: () => void
}

export interface MessageRenderer {
  id: string
  canRender: (message: Message, model: BaseModel) => boolean
  render: (props: MessageRenderProps) => JSX.Element
}

export interface InputRenderer {
  id: string
  canRender: (model: BaseModel) => boolean
  render: (props: InputRenderProps) => JSX.Element
}

export interface UIProvider {
  id: string
  modelPattern: RegExp
  messageRenderer: MessageRenderer
  inputRenderer: InputRenderer
  features?: {
    thoughts?: boolean
    documents?: boolean
    streaming?: boolean
    multimodal?: boolean
  }
}
