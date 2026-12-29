// The chat service's routes and the error codes the browser acts on.
import type { paths } from './openapi'
import type {
  ClientErrorCode,
  ErrorAction,
  ErrorCode,
  HarnessErrorBody,
} from './types'

export const ROUTES = {
  session: '/v1/session',
  changes: '/v1/changes',
  profileGet: '/v1/profile/get',
  profileUpdate: '/v1/profile/update',
  profileUpgrade: '/v1/profile/upgrade',
  profileMerge: '/v1/profile/merge',
  keysCurrent: '/v1/keys/current',
  keysRegister: '/v1/keys/register',
  keysAddBundle: '/v1/keys/add-bundle',
  keysRemoveBundle: '/v1/keys/remove-bundle',
  keysMigrateAll: '/v1/keys/migrate-all',
  turn: '/v1/threads/turn',
  follow: '/v1/threads/follow',
  cancel: '/v1/threads/cancel',
  approve: '/v1/threads/approve',
  steer: '/v1/threads/steer',
  notify: '/v1/threads/notify',
  browserResult: '/v1/threads/browser/result',
  queueSend: '/v1/threads/queue/send',
  queueRemove: '/v1/threads/queue/remove',
  list: '/v1/threads/list',
  search: '/v1/threads/search',
  get: '/v1/threads/get',
  update: '/v1/threads/update',
  delete: '/v1/threads/delete',
  deleteAll: '/v1/threads/delete-all',
  fork: '/v1/threads/fork',
  messageDelete: '/v1/threads/messages/delete',
  messageUpdate: '/v1/threads/messages/update',
  messageAnswer: '/v1/threads/messages/answer',
  share: '/v1/threads/share',
  shareStatus: '/v1/threads/share/status',
  shareRevoke: '/v1/threads/share/revoke',
  shareOpen: '/v1/shares/open',
  transcript: '/v1/threads/transcript',
  threadImport: '/v1/threads/import',
  upgrade: '/v1/threads/upgrade',
  attachmentUpload: '/v1/attachments/upload',
  attachmentGet: '/v1/attachments/get',
  attachmentGetPublic: '/v1/attachments/get-public',
  projectsList: '/v1/projects/list',
  projectsGet: '/v1/projects/get',
  projectsCreate: '/v1/projects/create',
  projectsUpdate: '/v1/projects/update',
  projectsDelete: '/v1/projects/delete',
  projectsDeleteAll: '/v1/projects/delete-all',
  projectDocumentUpload: '/v1/projects/documents/upload',
  projectDocumentPromote: '/v1/projects/documents/promote',
  projectDocumentGet: '/v1/projects/documents/get',
  projectDocumentDownload: '/v1/projects/documents/download',
  projectDocumentDelete: '/v1/projects/documents/delete',
  artifactsList: '/v1/artifacts/list',
  artifactGet: '/v1/artifacts/get',
  artifactsThread: '/v1/artifacts/thread',
  connectorsCatalog: '/v1/connectors/catalog',
  connectorsList: '/v1/connectors/list',
  connectorsAdd: '/v1/connectors/add',
  connectorsAuthorize: '/v1/connectors/authorize',
  connectorsComplete: '/v1/connectors/complete',
  connectorsUpdate: '/v1/connectors/update',
  connectorsRefresh: '/v1/connectors/refresh',
  connectorsDelete: '/v1/connectors/delete',
  favicon: '/v1/metadata/favicon',
  remoteImage: '/v1/metadata/image',
  linkMetadata: '/v1/metadata/link',
  speech: '/v1/speech',
  transcriptions: '/v1/transcriptions',
  voiceSession: '/v1/voice/session',
  voiceRuns: '/v1/voice/runs',
  export: '/v1/export',
  import: '/v1/import',
  importStatus: '/v1/import/status',
} as const satisfies Record<string, keyof paths>

export type HarnessRoute = (typeof ROUTES)[keyof typeof ROUTES]

// Every widget the harness declares is named with this prefix.
export const WIDGET_PREFIX = 'render_'
// The widget whose questions the user answers in place, and whose answers
// the harness sends the model with the user's next message.
export const QUESTIONS_WIDGET = 'render_questions'
// The widget displaying a stock, ETF, index, or crypto ticker card and graph.
export const STOCK_WIDGET = 'render_stock'
// Client-side timer tools offered on web and browser extension turns when
// options.timers is enabled.
export const SET_TIMER_TOOL = 'set_timer'
export const CANCEL_TIMER_TOOL = 'cancel_timer'
export const TIMERS_FEATURE = 'timers'

// The role of a compaction marker: a summary of the messages before it,
// which the model reads in their place.
export const COMPACTION_ROLE = 'compaction'
// The outcome of a compaction that wrote its marker. A client treats any
// other as failed.
export const COMPACTION_COMPLETED = 'completed'
// What a compaction marker at the end of the chat, after its last message,
// sits before: COMPACTION_START names no message for it.
export const CHAT_END = ''
// The session feature under which the harness takes a chat kept on this
// device from its latest compaction marker on.
export const PARTIAL_THREAD_FEATURE = 'partialThread'

export const PROJECT_DOCUMENT_METADATA_FEATURE = 'projectDocumentMetadata'
export const PROJECT_DOCUMENT_PROMOTE_FEATURE = 'projectDocumentPromote'
// The session feature under which a signed-in account may connect servers,
// whose tools its stored chats' replies call.
export const CONNECTORS_FEATURE = 'connectors'
// The session feature under which deleting every chat can keep the
// favorites; a harness without it deletes them too.
export const KEEP_PINNED_FEATURE = 'keepPinned'
// The session feature under which artifacts live apart from the chats that
// drew them: each is named by an artifactId, and a chat's drawings follow it
// to its latest version.
export const ARTIFACT_VERSIONS_FEATURE = 'artifactVersions'
// The session feature under which the profile keeps alwaysNotifyEnabled; a
// harness without it refuses a profile change that names it.
export const ALWAYS_NOTIFY_FEATURE = 'alwaysNotify'
// The session feature under which the profile keeps promptCacheSecret; a
// harness without it refuses a profile change that names it.
export const PROMPT_CACHE_SECRET_FEATURE = 'promptCacheSecret'
// The session feature under which the harness takes what the user wrote in
// answer to a question; a harness without it refuses an answer that names
// written.
export const WRITTEN_ANSWERS_FEATURE = 'writtenAnswers'
// The session feature under which a signed-in account's stored chats may
// work in the account's Bunker. A client sends nothing of the Bunker
// while it is off.
export const BUNKER_FEATURE = 'bunker'
export const BUNKER_MANAGED_KEYS_FEATURE = 'bunkerManagedKeys'
export const BUNKER_STEER_FEATURE = 'bunkerSteer'
// The tools a reply that works in the Bunker calls: one runs a command in
// the chat's directory in the Bunker, the other copies a file out of it.
// Each names a summary the model writes for the user. The harness copies a
// chat's attachments into the Bunker itself, before the first command.
export const BUNKER_TOOLS = {
  remoteBash: 'remote_bash',
  export: 'bunker_export',
  viewImage: 'bunker_view_image',
  publishArtifact: 'bunker_publish_artifact',
} as const
// The session feature under which an active deep research run accepts live
// steering instructions, and the tools a research's timeline records beyond
// web_search, web_fetch and the Bunker tools.
export const RESEARCH_STEER_FEATURE = 'researchSteer'
export const RESEARCH_TOOLS = {
  webDownload: 'web_download',
  subtopics: 'research_subtopics',
  steer: 'research_steer',
} as const
// Codes a Bunker tool call's failure carries beyond those ERROR_CODES names.
export const BUNKER_FAILURE_CODES = {
  // The reply's stop cut the call off.
  callStopped: 'BUNKER_CALL_STOPPED',
  // The connection to the Bunker was lost while the command ran, which may
  // have partly run.
  callInterrupted: 'BUNKER_CALL_INTERRUPTED',
} as const

// The session feature under which the harness carries spoken conversations
// through the voice harness beside it, and the one under which it carries
// them in the chats it stores too.
export const VOICE_FEATURE = 'voice'
export const VOICE_STORED_FEATURE = 'voiceStored'
// The session feature under which a spoken question keeps who said each of
// its parts beside its words, not in them.
export const VOICE_SPEAKERS_FEATURE = 'voiceSpeakers'
// Where a voice session's WebSocket connects, on the harness's own host, and
// the parameter of that address that names the session.
export const VOICE_REALTIME_PATH =
  '/v1/voice/realtime' as const satisfies keyof paths
export const VOICE_SESSION_PARAMETER = 'session'

// The longest chat title the harness keeps, which it refuses a rename past.
export const MAX_TITLE_LENGTH = 256
// The longest answer the harness takes written to a question, which it
// counts in Unicode code points. A string's length is never less.
export const MAX_WRITTEN_ANSWER_LENGTH = 2000

// A run's stream: a turn starts one, and following one replays it.
export type RunRoute = typeof ROUTES.turn | typeof ROUTES.follow

export const ERROR_CODES = {
  // The harness had applied a turn sent again.
  alreadyApplied: 'ALREADY_APPLIED',
  // The run is not live on the instance that answered.
  runNotFound: 'RUN_NOT_FOUND',
  // A run's browser did not answer an action in the time the harness waits.
  browserTimeout: 'BROWSER_TIMEOUT',
  runInFlight: 'RUN_IN_FLIGHT',
  // A run whose time ran out, which keeps what it replied.
  runTimeout: 'RUN_TIMEOUT',
  // A run whose model kept calling tools past the step limit.
  maxTurns: 'MAX_TURNS',
  quotaExhausted: 'QUOTA_EXHAUSTED',
  // A deep research started within the hour of the last one. Only another
  // research waits; the chat is not limited.
  researchLimitReached: 'RESEARCH_LIMIT_REACHED',
  rateLimited: 'RATE_LIMITED',
  contextTooLarge: 'CONTEXT_TOO_LARGE',
  // The chat's earlier messages could not be summarized to make room for a
  // turn.
  compactionFailed: 'COMPACTION_FAILED',
  // A chat compacted on request holds nothing its latest compaction did not
  // summarize.
  nothingToCompact: 'NOTHING_TO_COMPACT',
  // A text read aloud holds nothing to read once its code, images and bare
  // links are left out.
  nothingToRead: 'NOTHING_TO_READ',
  modelUnavailable: 'MODEL_UNAVAILABLE',
  // A stream that closed before its run ended. The run may go on.
  streamInterrupted: 'STREAM_INTERRUPTED',
  invalidStream: 'INVALID_STREAM',
  // Set by this client, not the harness: a refusal or a run's error without
  // the members the protocol requires of it.
  invalidResponse: 'INVALID_RESPONSE',
  upstreamRefused: 'UPSTREAM_REFUSED',
  keyRequired: 'KEY_REQUIRED',
  keyMismatch: 'KEY_MISMATCH',
  unauthenticated: 'UNAUTHENTICATED',
  badRequest: 'BAD_REQUEST',
  configuration: 'CONFIGURATION',
  connection: 'CONNECTION',
  threadNotFound: 'THREAD_NOT_FOUND',
  threadExists: 'THREAD_EXISTS',
  // The chat changed while a run that edits it in place ran.
  revisionConflict: 'REVISION_CONFLICT',
  // The account holds the most connectors it may.
  connectorLimit: 'CONNECTOR_LIMIT',
  connectorNotFound: 'CONNECTOR_NOT_FOUND',
  // A sign-in to a connector that did not match the one pending, expired, or
  // that its authorization server refused.
  connectorSignInFailed: 'CONNECTOR_SIGN_IN_FAILED',
  // A connector's authorization server no longer accepts what the harness
  // signs in with.
  connectorSignedOut: 'CONNECTOR_SIGNED_OUT',
  // The address did not answer as an MCP server.
  connectorUnreachable: 'CONNECTOR_UNREACHABLE',
  // The server signs in only clients registered with it in advance.
  connectorUnsupported: 'CONNECTOR_UNSUPPORTED',
  // A tool, such as a widget, is not offered to the client.
  toolUnavailable: 'TOOL_UNAVAILABLE',
  threadTooLarge: 'THREAD_TOO_LARGE',
  attachmentsUnavailable: 'ATTACHMENTS_UNAVAILABLE',
  attachmentTooLarge: 'ATTACHMENT_TOO_LARGE',
  attachmentUnsupported: 'ATTACHMENT_UNSUPPORTED',
  // The safeguards flagged the chat, which takes no more turns.
  chatFlagged: 'CHAT_FLAGGED',
  // The chat already holds the most turns it queues behind a running reply.
  // It is not the caller's quota.
  queueFull: 'QUEUE_FULL',
  // An archive holds more than the harness can process.
  archiveTooLarge: 'ARCHIVE_TOO_LARGE',
  // Other archives hold the harness's temporary space for now.
  tempSpaceBusy: 'TEMP_SPACE_BUSY',
  projectsRequireCloud: 'PROJECTS_REQUIRE_CLOUD',
  // The search index could not be rebuilt for a search.
  searchIndexFailed: 'SEARCH_INDEX_FAILED',
  importInvalid: 'IMPORT_INVALID',
  importTooLarge: 'IMPORT_TOO_LARGE',
  // Only a Tinfoil Chat subscriber imports or restores an archive.
  subscriptionRequired: 'SUBSCRIPTION_REQUIRED',
  payloadTooLarge: 'PAYLOAD_TOO_LARGE',
  // The request needs the chat access the browser mints, which it lacked or
  // which expired.
  credentialRequired: 'CREDENTIAL_REQUIRED',
  // The Bunker keys sent are not the ones the account stored.
  bunkerKeyMismatch: 'BUNKER_KEY_MISMATCH',
  // The account's Bunker is not ready yet; the request may be sent again
  // after the error's retryAfter.
  bunkerStarting: 'BUNKER_STARTING',
  // The account's Bunker could not be started or reached.
  bunkerUnavailable: 'BUNKER_UNAVAILABLE',
  // Set by this client, not the harness: a reply this device could not store.
  localSaveFailed: 'LOCAL_SAVE_FAILED',
  // Set by this client, not the harness: an old chat on this device that the
  // harness refused to upgrade, or that this device cannot read.
  localChatUnreadable: 'LOCAL_CHAT_UNREADABLE',
  // Set by this client, not the harness: a change that needs the account's
  // settings before they have loaded.
  profileLoading: 'PROFILE_LOADING',
  // Set by this client, not the harness: the harness refused a sign-in or
  // chat access the account had just renewed.
  signInUnconfirmed: 'SIGN_IN_UNCONFIRMED',
  // The organization no longer gives the caller an active seat in the
  // workspace a request named. Set by this client too, when the control plane
  // refuses the workspace's chat access for it.
  seatRequired: 'SEAT_REQUIRED',
  // Set by this client, not the harness: the harness's session named another
  // workspace than the one the client acts in.
  workspaceUnconfirmed: 'WORKSPACE_UNCONFIRMED',
} as const satisfies Record<string, ErrorCode | ClientErrorCode>

// The quotas a QUOTA_EXHAUSTED error names in its kind that this client acts
// on.
export const QUOTA_KINDS = {
  hourly: 'hourly',
  // A free account's requests for the day.
  freeDaily: 'free_daily',
  // The workspace owner's API credits, which paid for chat past the hourly
  // limit, can no longer pay.
  credits: 'credits',
} as const

// The kind of an error that a limit of the free plan left, which only
// Premium lifts.
export const FREE_CHAT_KIND = 'free_chat'

// The kind of a RUN_TIMEOUT error from a non-research run that used the chat's
// Bunker, whose partial files remain in the chat.
export const BUNKER_TIMEOUT_KIND = 'bunker'

// What this client does about an error it has no handling of its own for.
export const ERROR_ACTIONS = {
  reauthenticate: 'reauthenticate',
  reload: 'reload',
  retry: 'retry',
  wait: 'wait',
  unlock: 'unlock',
  revise: 'revise',
  stop: 'stop',
} as const satisfies Record<string, ErrorAction>

// The action an error asks for. One this client does not know, as a later
// harness may ask for, fails the request: the client shows the error and
// offers nothing more.
export const actionOf = (action: string): ErrorAction =>
  Object.values<string>(ERROR_ACTIONS).includes(action)
    ? (action as ErrorAction)
    : ERROR_ACTIONS.stop

// Why a request failed when the harness's answer to it is not one the
// protocol allows.
export const invalidResponse = (): HarnessErrorBody => ({
  code: ERROR_CODES.invalidResponse,
  action: ERROR_ACTIONS.stop,
  message: 'The chat service sent a response this client cannot read.',
})

// Set on every answer the enclave seals, which is every answer the harness
// gives; one without it came from whatever stands in front of the enclave.
export const RESPONSE_NONCE_HEADER = 'Ehbp-Response-Nonce'

// Why a request failed when its answer did not come from the harness: a
// refusal the enclave did not seal says nothing this client may show or act
// on, and whether the request took effect is unknown, as when the connection
// drops.
export const unsealedRefusal = (): HarnessErrorBody => ({
  code: ERROR_CODES.connection,
  action: ERROR_ACTIONS.retry,
  message:
    'The chat service could not be reached. Check your connection and try again.',
})

// Why a request failed when the harness did not answer it in time, as over a
// connection that stalled. Whether it took effect is unknown.
export const unanswered = (): HarnessErrorBody => ({
  code: ERROR_CODES.connection,
  action: ERROR_ACTIONS.retry,
  message:
    'The chat service did not answer in time. Check your connection and try again.',
})

// Why a request failed when the chat service's enclave was not verified in
// time, as over a connection that stalled. The request was not sent.
export const unverified = (): HarnessErrorBody => ({
  code: ERROR_CODES.connection,
  action: ERROR_ACTIONS.retry,
  message:
    'The chat service could not be verified in time. Check your connection and try again.',
})

// Why a request failed when the harness refused a sign-in or chat access the
// account had just renewed, as when the request took too long to arrive. The
// account is signed in, so signing in again would change nothing, and the
// request was not carried out.
export const unconfirmed = (): HarnessErrorBody => ({
  code: ERROR_CODES.signInUnconfirmed,
  action: ERROR_ACTIONS.retry,
  message:
    'The chat service could not confirm your sign-in in time. Check your connection and try again.',
})

// Carries a signed-in account's chat access, which the harness checks before
// it reads a request's body.
export const INFERENCE_KEY_HEADER = 'X-Tinfoil-Inference-Key'

// Names the harness instance holding a run, so a request about the run can
// be routed to it.
export const HARNESS_INSTANCE_HEADER = 'X-Tinfoil-Harness-Instance'

// Names the last event of a run a client applied, which following the run
// resumes after.
export const LAST_EVENT_ID_HEADER = 'Last-Event-ID'

// Names the organization workspace a signed-in caller acts in. Without it
// the harness serves the caller's personal workspace.
export const WORKSPACE_HEADER = 'X-Tinfoil-Workspace'

// Names the app that opens a session and its version, as name/version, which
// the harness counts sessions by.
export const APP_HEADER = 'X-Tinfoil-App'
