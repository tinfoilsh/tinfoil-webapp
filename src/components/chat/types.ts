import type {
  HeardPart,
  SavedAnswers,
  WidgetAnswers,
  WrittenAnswers,
} from '@/services/harness/types'

export type URLCitation = {
  title: string
  url: string
  start_index?: number
  end_index?: number
}

export type Annotation = {
  type: 'url_citation'
  url_citation: URLCitation
}

export type PromptInjectionCheckStatus =
  'passed' | 'blocked' | 'unavailable' | 'disabled'

export type PromptInjectionSummary = {
  status: PromptInjectionCheckStatus
  passed?: number
  blocked?: number
}

export type WebSearchSource = {
  title: string
  url: string
  snippet?: string
  injectionCheck?: PromptInjectionCheckStatus
}

export type WebSearchState = {
  query?: string
  status: 'searching' | 'completed' | 'failed' | 'blocked'
  sources?: WebSearchSource[]
  reason?: string
  promptInjection?: PromptInjectionSummary
}

export type URLFetchState = {
  id: string
  url: string
  status: 'fetching' | 'completed' | 'failed' | 'blocked'
  sources?: WebSearchSource[]
  injectionCheck?: PromptInjectionCheckStatus
}

export type WebDownloadState = {
  id: string
  url: string
  status: 'downloading' | 'completed' | 'failed' | 'blocked'
  sources?: WebSearchSource[]
  injectionCheck?: PromptInjectionCheckStatus
  contentType?: string
  sizeBytes?: number
}

// Wall-clock stamps (epoch ms) recorded while streaming so a running step
// can show how long it has run. Absent on legacy messages and on builders
// constructed without a clock.
export type TimelineTiming = {
  startedAt?: number
  endedAt?: number
}

export type TimelineThinkingBlock = TimelineTiming & {
  type: 'thinking'
  id: string
  content: string
  isThinking: boolean
  duration?: number
  // The chat service's live summary of the thinking while it goes on.
  summary?: string
}

export type TimelineWebSearchBlock = TimelineTiming & {
  type: 'web_search'
  id: string
  state: WebSearchState
}

export type TimelineURLFetchBlock = TimelineTiming & {
  type: 'url_fetches'
  id: string
  fetches: URLFetchState[]
}

export type TimelineWebDownloadBlock = TimelineTiming & {
  type: 'web_download'
  id: string
  downloads: WebDownloadState[]
}

export type ResearchSubtopicTask = {
  id: string
  title: string
  status: 'running' | 'completed' | 'failed' | 'stopped'
  searches?: number
  pagesRead?: number
  commandsRun?: number
  latestNote?: string
}

export type TimelineResearchSubtopicsBlock = TimelineTiming & {
  type: 'research_subtopics'
  id: string
  status: 'running' | 'completed' | 'failed' | 'stopped'
  tasks: ResearchSubtopicTask[]
  progressNotes: string[]
}

export type TimelineResearchSteerBlock = TimelineTiming & {
  type: 'research_steer'
  id: string
  content: string
  awaitingStep?: boolean
}

// What a command printed, as the Bunker returned it.
export type BunkerCommandOutput = {
  exitCode: number
  stdout: string
  stderr: string
  // Part of stdout or stderr was cut.
  truncated: boolean
}

// The file an export saved as an attachment of the reply.
export type BunkerSavedFile = {
  attachmentId: string
  fileName: string
  size?: number
}

// The image a bunker_view_image step inspected temporarily for the model.
export type BunkerViewedImage = {
  fileName: string
  size?: number
  width?: number
  height?: number
  tiles?: number
}

// The artifact a bunker_publish_artifact step published to the chat's preview.
export type BunkerPublishedArtifact = {
  artifactId: string
  title: string
  kind: string
  size?: number
}

// A Bunker tool's call: what the model said the call does, and how it went,
// which its step shows; and the command, the file it names and what it
// printed or saved, which only the Bunker panel shows.
export type TimelineBunkerStepBlock = TimelineTiming & {
  type: 'bunker_step'
  id: string
  tool:
    | 'remote_bash'
    | 'bunker_export'
    | 'bunker_view_image'
    | 'bunker_publish_artifact'
  // The model's summary of the call; absent until its arguments name one.
  summary?: string
  // A step the reply's stop cut off is stopped, not failed.
  status: 'running' | 'completed' | 'failed' | 'stopped'
  // The reply's first Bunker step, running while none of its steps has a
  // result yet, which is while the Bunker starts.
  starting?: boolean
  // Why a failed step failed, as its failure's code names it.
  failureCode?: string
  // remote_bash's script and, once it ran, its output.
  script?: string
  output?: BunkerCommandOutput
  // bunker_export's, bunker_view_image's, or bunker_publish_artifact's path in
  // the chat's directory and, once it ran, its outcome.
  path?: string
  saved?: BunkerSavedFile
  viewed?: BunkerViewedImage
  published?: BunkerPublishedArtifact
  // When the harness last verified the Bunker the call ran in, in epoch
  // milliseconds.
  verifiedAt?: number
}

export type TimelineContentBlock = {
  type: 'content'
  id: string
  content: string
}

// GenUI tool calls — one block per call. Arguments arrive as JSON-string
// deltas during streaming.
export type TimelineToolCallBlock = TimelineTiming & {
  type: 'tool_call'
  id: string
  toolCallId: string
  name: string
  // Accumulating JSON string from streamed argument deltas.
  arguments: string
  complete?: boolean
  result?: unknown
  metadata?: unknown
  progress?: unknown[]
  // The harness found the stored arguments no longer match the widget.
  invalidArguments?: boolean
  // The options the user picked in a questions widget, and what they wrote
  // in answer to its questions.
  answers?: SavedAnswers
  written?: WrittenAnswers
}

// How a call to a connector's tool went: whether it ran, or the user
// declined it or did not answer in time.
export type ConnectorCallStatus =
  'running' | 'completed' | 'failed' | 'declined' | 'expired'

// A call to a tool of a server the user connected.
export type TimelineConnectorCallBlock = TimelineTiming & {
  type: 'connector_call'
  id: string
  toolCallId: string
  connector: { id: string; name: string; url: string }
  // The tool's name on its server, and its title when the server gives one.
  tool: string
  title?: string
  status: ConnectorCallStatus
  // The call's arguments as the model wrote them, a JSON string.
  arguments: string
  // What the tool returned, once it ran.
  output?: string
  // The approval the call waits for while its reply runs.
  approval?: { id: string; expiresAt?: string }
}

export type TimelineTimerCallBlock = TimelineTiming & {
  type: 'timer_call'
  id: string
  toolCallId: string
  name: string
  result?: unknown
}

export type TimelineBlock =
  | TimelineThinkingBlock
  | TimelineWebSearchBlock
  | TimelineURLFetchBlock
  | TimelineWebDownloadBlock
  | TimelineResearchSubtopicsBlock
  | TimelineResearchSteerBlock
  | TimelineBunkerStepBlock
  | TimelineContentBlock
  | TimelineToolCallBlock
  | TimelineConnectorCallBlock
  | TimelineTimerCallBlock

export type DocumentPage = {
  page: number
  text: string
  image: string
  is_scanned: boolean
}

export type Attachment = {
  id: string
  type: 'image' | 'document'
  fileName: string
  mimeType?: string
  base64?: string
  thumbnailBase64?: string
  // The GIF the user picked, while this page holds it, which plays in place
  // of the still thumbnail before the chat shows the image.
  pickedGif?: Blob
  textContent?: string
  description?: string
  fileSize?: number
  pages?: DocumentPage[]
  // v1 format: per-attachment encryption key material (base64-encoded)
  encryptionKey?: string
  // The chat service keeps the file as it was uploaded, to download.
  hasOriginal?: boolean
  originalFileName?: string
  originalMimeType?: string
  // A GIF the chat can load plays in place of the image's still thumbnail:
  // the image itself, or the file it was uploaded as.
  animated?: boolean
}

export type BunkerTimeoutNotice = {
  title: string
  suggestion: string
  dedicatedUrl?: string
}

export type Message = {
  id?: string
  isInterrupted?: boolean
  // The user stopped this reply here, or the reply to this message before it
  // began.
  canceledByUser?: boolean
  // The model ran out of room for this reply in its context window, which
  // stopped it here.
  truncated?: boolean
  // The reply reached the chat Bunker's run time limit and kept its files.
  bunkerTimeout?: BunkerTimeoutNotice
  role: 'user' | 'assistant'
  content: string
  turnId?: string
  // The id of the model that wrote this reply: for Auto, the model it chose.
  model?: string
  modelDisplayName?: string
  attachments?: Attachment[]
  // Legacy fields — kept for reading old messages, not written for new ones
  documentContent?: string
  multimodalText?: string
  documents?: Array<{ name: string }>
  imageData?: Array<{ base64: string; mimeType: string }>
  timestamp: Date
  thoughts?: string
  isThinking?: boolean
  thinkingDuration?: number // Duration in seconds
  isError?: boolean
  isRateLimitError?: boolean
  isHourlyRateLimitError?: boolean
  urlFetches?: URLFetchState[]
  webSearch?: WebSearchState
  webSearchBeforeThinking?: boolean // True if web search started before thinking
  annotations?: Annotation[] // URL citations from web search
  // The reply researched its question: its steps are the research, and its
  // text the report.
  research?: boolean
  searchReasoning?: string // Search agent's reasoning for multi-turn context
  quote?: string // Highlighted text the user is replying to
  // The caller of a voice conversation is still saying this message: its
  // words show as they are heard. Never stored.
  isBeingHeard?: boolean
  // The answers to questions widgets a user message sent the model.
  answers?: WidgetAnswers[]
  // Who said each part of a question a voice conversation heard, in a chat
  // that keeps this beside the question's words.
  spoken?: HeardPart[]
  timeline?: TimelineBlock[] // Chronological sequence of blocks for rendering
  // GenUI tool calls emitted by the model (derived from timeline)
  toolCalls?: Array<{
    id: string
    name: string
    arguments: string
  }>
}

// A summary of the messages before it, which the model reads in their place.
export type Compaction = {
  id: string
  // The chat's run is still writing the summary.
  isRunning: boolean
  // The summary, in Markdown, once written.
  summary: string
  // How many earlier messages the summary covers.
  messageCount: number
  // When the summary was started, in epoch milliseconds.
  startedAt?: number
}

export type TitleState = 'placeholder' | 'generated' | 'manual'

export type Chat = {
  activeRun?: { runId: string } | null
  // The safeguards flagged the chat: it is read-only.
  flagged?: boolean
  pinned?: boolean
  id: string
  title: string
  titleState?: TitleState
  messages: Message[]
  messageCount?: number
  isMetadataOnly?: boolean
  createdAt?: Date
  // Latest server-bumped write time, independent of conversation activity.
  updatedAt?: string
  activityAt?: string
  // Blank chat flag - true for new chats that haven't been used yet
  isBlankChat?: boolean
  // Local-only flag - true for chats that should never sync to cloud
  isLocalOnly?: boolean
  // Temporary flag - true for ephemeral chats that are never persisted anywhere
  isTemporary?: boolean
  // Pending save flag - true while initial save is in progress
  pendingSave?: boolean
  // Project association - when set, chat belongs to a project
  projectId?: string
  // Prompt library preset association - when set, this preset's system
  // prompt overrides the default for this chat.
  presetId?: string
  // Model this chat is associated with. Drives the selector when the chat
  // is active and the model used for new messages. Falls back to the first
  // available model when unset or no longer available.
  model?: string
  // Per-chat web search preference. When unset, falls back to the global
  // default. Persisted with the chat and synced across devices (the iOS
  // app reads/writes the same field).
  webSearchEnabled?: boolean
}

export type LoadingState = 'idle' | 'loading' | 'streaming' | 'retrying'

export type QueuedMessage = {
  id: string
  text: string
  attachments?: Attachment[]
  quote?: string
  // Sent, but not yet in the chat service's queue, so it cannot be sent
  // now or removed.
  sending?: boolean
}

export type AIModel = string

export type ModelInfo = {
  name: string
  nameShort: string
  description: string
  image: string
  endpoint?: string
}

export type LabelType = 'verify' | 'model' | 'info' | null

// Document processing types
export type DocumentProcessingStatus =
  'idle' | 'uploading' | 'processing' | 'complete' | 'error'

export interface DocumentMetadata {
  filename?: string
  size?: number
  type?: string
  lastModified?: number
}

export interface DocumentProcessingResult {
  document?: {
    md_content: string
    pages?: DocumentPage[]
    filename?: string
  } & DocumentMetadata
  status?: DocumentProcessingStatus
  error?: string
}

export interface DocumentUploadProps {
  onUploadStart: () => void
  onUploadComplete: (content: string) => void
  onUploadError: (error: Error) => void
  setIsUploading: (isUploading: boolean) => void
}
