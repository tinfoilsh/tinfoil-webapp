import {
  findSelectableModel,
  supportsReasoningEffort,
  type ReasoningEffort,
} from '@/config/models'
import {
  DEFAULT_WEB_FETCH_MAX_CHARS,
  PLACEHOLDER_CHAT_TITLE,
  PROMPT_INJECTION_CHECK_FEATURE,
  WEB_FETCH_MAX_CHARS_FEATURE,
} from '@/constants/chat'
import { REQUEST_UPGRADE_EVENT } from '@/constants/chat-events'
import { PLUGINS_TAB } from '@/constants/settings-tabs'
import { UI_EXPAND_PROJECT_DOCUMENTS } from '@/constants/storage-keys'
import { useConnectors } from '@/hooks/use-connectors'
import { useOnboarding } from '@/hooks/use-onboarding'
import { useProjects } from '@/hooks/use-projects'
import { useChatCredits, useRateLimit } from '@/hooks/use-rate-limit'
import { useSafeguardsReset } from '@/hooks/use-safeguards'
import { useSubscriptionStatus } from '@/hooks/use-subscription-status'
import { toast } from '@/hooks/use-toast'
import { useWorkspaceChoice } from '@/hooks/use-workspace-choice'
import { logError } from '@/utils/error-handling'
import { isPdfFile } from '@/utils/file-types'
import { useAuth, useUser } from '@clerk/react'
import { saveCreditsChoice } from '@tinfoil/chat-client/api-credits-consent'
import {
  TfApplicationWindow,
  TfDocumentPlus,
  TfGhost,
  TfGhostFilled,
  TfRefresh,
  TfShare,
  TfTinSad,
} from '@tinfoilsh/tinfoil-icons'
import {
  TfArrowDownAnimated,
  TfSidebarOpenAnimated,
  TfWriting2Animated,
} from '@tinfoilsh/tinfoil-icons/animated'
import { AnimatePresence, motion } from 'framer-motion'
import Link from 'next/link'
import { PiSpinner } from 'react-icons/pi'

import { ApiCreditsConfirmation } from '@/components/chat/api-credits-confirmation'
import { useStreamNotifyBanner } from '@/components/chat/hooks/use-stream-notify-banner'
import {
  ApiCreditsIndicator,
  RateLimitBanner,
  shouldShowRateLimitBanner,
} from '@/components/chat/rate-limit-banner'
import { SafeguardFlagBanner } from '@/components/chat/safeguard-flag-banner'
import { StreamErrorBanner } from '@/components/chat/stream-error-banner'
import { StreamNotifyBanner } from '@/components/chat/stream-notify-banner'
import { classifyCloudKeySetupError } from '@/components/modals/cloud-sync-setup-mode'
import {
  ProjectModeIndicator,
  ProjectSidebar,
  useProject,
} from '@/components/project'
import { GridTexture } from '@/components/ui/grid-texture'
import { LogoLoading } from '@/components/ui/logo-loading'
import { cn, getUnzoomedViewportHeight } from '@/components/ui/utils'
import { usePasskeyBackup } from '@/hooks/use-passkey-backup'

import {
  ENCRYPTION_KEY_CHANGED_EVENT,
  encryptionService,
} from '@/services/encryption/encryption-service'
import {
  isCloudSyncEnabled,
  setCloudSyncEnabled,
} from '@/utils/cloud-sync-settings'
import {
  getChatPath,
  getNewChatPath,
  isPlainPrimaryClick,
} from '@/utils/navigation'
import dynamic from 'next/dynamic'
import Head from 'next/head'
import { useRouter } from 'next/router'
import {
  Activity,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { TimerBanner } from '@tinfoil/chat-ui/timer-banner'
import {
  BunkerAnnouncementModal,
  isBunkerAnnouncementActive,
  isBunkerAnnouncementBlocking,
} from '../modals/bunker-announcement-modal'
import { SubscribePromptModal } from '../modals/subscribe-prompt-modal'
import { WorkspaceChoiceScreen } from '../onboarding/workspace-choice-screen'
import { UrlHashMessageHandler } from '../url-hash-message-handler'
import { UrlHashSettingsHandler } from '../url-hash-settings-handler'
import { ArtifactSidebar } from './artifact-sidebar'
import { AskSidebar } from './ask-sidebar'
import { BunkerPanel, useBunkerPanelState } from './bunker-panel'
import { BunkerPanelProvider } from './bunker-panel-context'
import { ChatAnnouncer } from './chat-announcer'
import { ChatHeader } from './chat-header'
import { ChatHeaderMenu } from './chat-header-menu'
import {
  ChatHistoryStatus,
  type ChatHistoryProblem,
} from './chat-history-status'
import {
  ChatInput,
  type ComposerConnectors,
  type ComposerVoice,
} from './chat-input'
import { ChatMessages } from './chat-messages'
import {
  getChatContentBottomScrollTop,
  getChatSpacerHeight,
  resizeChatViewport,
} from './chat-scroll'
import { ChatSidebar } from './chat-sidebar'
import { CloudSyncPrompt } from './cloud-sync-prompt'
import { CompactedNotice, CompactionStatus } from './compaction-status'
import type { ComposerError } from './components/composer-error-notice'
import { SuggestedQuestions } from './components/suggested-questions'
import { ComposerModelSelector } from './composer-model-selector'
import { CONSTANTS } from './constants'
import { DragProvider } from './drag-context'
import { canRequestChatPin } from './favorite-view'
import { ForkOverlay } from './fork-overlay'
import { type ArtifactVersions } from './genui/artifact-versions-context'
import { type QuestionAnswering } from './genui/questions-context'
import { ArtifactRetryError } from './genui/retry'
import {
  artifactPreviewTargetsEqual,
  loadLatestArtifact,
  OPEN_ARTIFACT_PREVIEW_EVENT,
  type ArtifactPreviewSidebarEventDetail,
  type OpenedArtifactPreview,
} from './genui/widgets/ArtifactPreview'
import { useAutoIntelligence } from './hooks/use-auto-intelligence'
import { useOpenedArtifact } from './hooks/use-opened-artifact'
import { usePromptLibrary } from './hooks/use-prompt-library'
import {
  useReasoningEffort,
  useThinkingEnabled,
} from './hooks/use-reasoning-effort'
import { useSidebarChat } from './hooks/use-sidebar-chat'
import { useSpokenMessages } from './hooks/use-spoken-messages'
import { useStableHandlers } from './hooks/use-stable-handlers'
import { useSuggestedQuestions } from './hooks/use-suggested-questions'
import { useVoiceMode, voiceErrorMessage } from './hooks/use-voice-mode'
import { MessageQueue } from './message-queue'
import { OwnBunkerLink, safeHttpsUrl } from './own-bunker-link'
import { PageNotice } from './page-notice'
import { openProjectChat } from './project-navigation'
import { QuoteSelectionPopover } from './quote-selection-popover'
import { initializeRenderers } from './renderers/client'
import type { ConnectorApproving } from './renderers/components/ConnectorApprovalCard'
import type { ProcessedDocument } from './renderers/types'
import type { SettingsTab } from './settings-modal'
import {
  rightSidebarOffsetPx,
  SIDEBAR_COLLAPSED_OFFSET_PX,
  SIDEBAR_OPEN_OFFSET_PX,
  SIDEBAR_PANEL_ID,
} from './sidebar-layout'
import type { Attachment, Chat } from './types'
import { uploadErrorMessage } from './upload-error'
import {
  VerificationStatusButton,
  type VerificationStatus,
} from './verification-status-button'
// Lazy-load modals that aren't shown on initial load. The loaders are
// hoisted so they can be pre-warmed (see preloadCloudSyncModals) before
// the user clicks, keeping the chunk fetch off the click critical path.
const loadCloudSyncSetupModal = () => import('../modals/cloud-sync-setup-modal')

const CloudSyncSetupModal = dynamic(
  () => loadCloudSyncSetupModal().then((m) => m.CloudSyncSetupModal),
  { ssr: false },
)
const AddToProjectContextModal = dynamic(
  () =>
    import('../modals/add-to-project-context-modal').then(
      (m) => m.AddToProjectContextModal,
    ),
  { ssr: false },
)
// Lazy-load heavy, non-critical UI to reduce initial bundle and speed up FCP
const VerifierSidebarLazy = dynamic(
  () => import('../verification-sidebar').then((m) => m.VerifierSidebar),
  { ssr: false },
)
const SettingsModalLazy = dynamic(
  () => import('./settings-modal').then((m) => m.SettingsModal),
  { ssr: false },
)
const ShareModalLazy = dynamic(
  () => import('./share-modal').then((m) => m.ShareModal),
  { ssr: false },
)
const ChatSearchModalLazy = dynamic(
  () => import('./chat-search-modal').then((m) => m.ChatSearchModal),
  { ssr: false },
)
const ReportBugModalLazy = dynamic(
  () => import('../modals/report-bug-modal').then((m) => m.ReportBugModal),
  { ssr: false },
)
const PromptLibraryModalLazy = dynamic(
  () => import('./prompt-library-modal').then((m) => m.PromptLibraryModal),
  { ssr: false },
)

const OnboardingView = dynamic(
  () => import('../onboarding/onboarding-view').then((m) => m.OnboardingView),
  { ssr: false },
)

import {
  verifyChatService,
  watchChatService,
} from '@/services/harness/attestation'
import { uploadsForBunker } from '@/services/harness/composer'
import {
  BUNKER_FEATURE,
  BUNKER_MANAGED_KEYS_FEATURE,
  ERROR_CODES,
  PROJECT_DOCUMENT_PROMOTE_FEATURE,
  QUOTA_KINDS,
  VOICE_FEATURE,
  WRITTEN_ANSWERS_FEATURE,
} from '@/services/harness/protocol'
import { reportProfileError, useHarness } from '@/services/harness/provider'
import { HarnessError } from '@/services/harness/sse'
import { createStore, useStore } from '@/services/harness/store'
import { isAttachmentsUnavailable } from '@/services/harness/transfer'
import type { FileGroup, Turn } from '@/services/harness/types'
import { useThread } from '@/services/harness/use-thread'
import { voiceOffered } from '@/services/harness/voice'
import {
  authorizeCurrentPrimaryKeyOrThrow,
  registerStartFreshKeyIfNeeded,
} from '@/services/keys/cloud-key-authorization'
import { KeyOpensNoDataError } from '@/services/keys/key-opens-no-data'
import {
  KeyChangedElsewhereError,
  readStartFreshConfirmation,
  requireStartFreshConfirmation,
  type StartFreshConfirmation,
} from '@/services/keys/start-fresh'
import {
  describePasskeySetupFailure,
  isPrfSupported,
  PasskeyNotOnThisDeviceError,
  PrfNotSupportedError,
} from '@/services/passkey'
import { useReloadHold } from '@/services/reload-when-updated'
import {
  chatStorageScope,
  guestIndexedDBStorage,
  indexedDBStorage,
} from '@/services/storage/indexed-db'
import { hasPasskeyBackup } from '@/utils/signout-cleanup'
import { useUIState } from './hooks/use-ui-state'

// What a loading project's New chat does: nothing until the project opens.
const NO_ACTION = () => {}

// The `upgrade` values of a link that opens the offer of Premium.
const UPGRADE_PROMPTS = ['projects', 'premium']

// Where Escape belongs to what holds the focus rather than to the reply.
const ESCAPE_KEEPERS =
  'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]'

// A message that waits on this page for files to finish uploading, its own
// or those of a message sent before it, in the chat it was written in and
// with the settings it was sent with.
type HeldMessage = {
  id: string
  text: string
  quote?: string
  documents: ProcessedDocument[]
  options: Turn['options']
  // Whether the chat it was written in is still open.
  inChat: () => boolean
}

// What a message's files send: each file's upload, in the order attached.
const uploadsOf = (documents: ProcessedDocument[]) =>
  documents.flatMap(({ descriptor }) => (descriptor ? [descriptor] : []))

type ChatInterfaceProps = {
  initialChatId?: string | null
  initialProjectId?: string | null
  isLocalChatUrl?: boolean
  initialNewChatIsLocalOnly?: boolean
  suppressIntroModals?: boolean
  inputMinHeight?: string
}
export function ChatInterface({
  initialChatId,
  initialProjectId,
  isLocalChatUrl = false,
  initialNewChatIsLocalOnly = false,
  suppressIntroModals = false,
  inputMinHeight = CONSTANTS.INPUT_MIN_HEIGHT,
}: ChatInterfaceProps) {
  const {
    api,
    session,
    profile,
    keyReady,
    keyLocked,
    profileReady,
    error: sessionError,
    // The harness stores chats only for a signed-in account with cloud
    // sync; otherwise every chat stays on this device.
    cloud: cloudSyncEnabled,
  } = useHarness()
  const { isLoaded: isAuthLoaded, isSignedIn } = useAuth()
  const { user } = useUser()
  const storageScope = chatStorageScope(api.userId)
  const databaseAccess = useStore(
    (api.userId ? indexedDBStorage : guestIndexedDBStorage).access,
  )
  const router = useRouter()
  const {
    isClient,
    isSidebarOpen,
    setIsSidebarOpen,
    isDarkMode,
    themeMode,
    setThemeMode,
    windowWidth,
    handleInputFocus,
  } = useUIState()
  const {
    activeProject,
    loadingProject,
    isProjectMode,
    enterProjectMode,
    exitProjectMode,
    createProject,
    uploadDocument,
    fileSave,
    error: projectError,
    addUploadingFile,
    removeUploadingFile,
  } = useProject()
  const { projects } = useProjects({ autoLoad: cloudSyncEnabled })
  const thread = useThread(
    initialChatId,
    activeProject?.id ?? initialProjectId,
    {
      local: isLocalChatUrl,
      newChatLocal: initialNewChatIsLocalOnly,
    },
  )
  const {
    chat: currentChat,
    chats,
    loading: isChatHydrating,
    running: isStreaming,
    model: chatModel,
    presetId: activePresetId,
  } = thread
  const questions = useSuggestedQuestions(currentChat.id)
  const suggestedQuestions = isAuthLoaded && !isSignedIn ? questions : undefined
  const {
    bannerState: notifyBannerState,
    requestNotification,
    enableAlwaysNotify,
    dismissBanner: dismissNotifyBanner,
  } = useStreamNotifyBanner({
    chat: currentChat,
    run: thread.replyRun,
    notify: thread.notifyWhenDone,
  })
  // A selected chat owns its URL change until the router finishes.
  const selectionNavigation = useRef<symbol | null>(null)
  const [workspaceChoiceSkippedForChat, setWorkspaceChoiceSkippedForChat] =
    useState<string>()
  useEffect(() => {
    if (
      selectionNavigation.current ||
      isChatHydrating ||
      thread.loadFailed ||
      !currentChat.id ||
      currentChat.isTemporary ||
      currentChat.pendingSave ||
      (currentChat.id === initialChatId &&
        !!currentChat.isLocalOnly === isLocalChatUrl)
    )
      return
    const path = getChatPath(currentChat.id, {
      isLocalOnly: currentChat.isLocalOnly,
      projectId: currentChat.projectId,
    })
    if (window.location.pathname !== path) {
      if (suppressIntroModals) setWorkspaceChoiceSkippedForChat(currentChat.id)
      void router
        .replace(path, undefined, { shallow: true })
        .catch(thread.report)
    }
  }, [
    isChatHydrating,
    thread.loadFailed,
    currentChat.id,
    currentChat.isTemporary,
    currentChat.isLocalOnly,
    currentChat.pendingSave,
    currentChat.projectId,
    initialChatId,
    isLocalChatUrl,
    suppressIntroModals,
    router,
    thread.report,
  ])
  const models = useMemo(() => session?.models ?? [], [session])
  // A chat whose model was retired continues on the user's pick, or else
  // the session's default.
  const pickedModel: string = profile.selectedModel ?? ''
  const selectedModel = findSelectableModel(chatModel, models)
    ? chatModel
    : findSelectableModel(pickedModel, models)
      ? pickedModel
      : (session?.defaultModel ?? chatModel)
  const isLoadingConfig = !session
  const hasValidatedModel = !!session
  // A reply the user stopped shows as stopped at once, and leaves the
  // composer ready for the next message, which goes once the reply stopped.
  const isReplyStreaming = isStreaming && !thread.stopping
  const loadingState = isReplyStreaming ? 'loading' : 'idle'
  // A compaction runs: one the user asked for, or one a turn makes before
  // the model answers.
  const isCompacting =
    thread.compacting ||
    Object.values(thread.compactions).some(({ isRunning }) => isRunning)
  // The compaction the chat just completed, whose marker sits above earlier
  // messages, often out of view.
  const compacted = thread.compacted
  const showCompaction = () => {
    if (!compacted) return
    document
      .querySelector(`[data-compaction-id="${compacted.id}"]`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const historyProblem: ChatHistoryProblem | null =
    initialChatId && !isLocalChatUrl && isAuthLoaded && !isSignedIn
      ? 'sign-in'
      : initialChatId &&
          !isLocalChatUrl &&
          !keyReady &&
          (keyLocked || !cloudSyncEnabled)
        ? 'unlock'
        : thread.loadFailed &&
            thread.errorDetail?.code === ERROR_CODES.keyMismatch
          ? 'wrong-key'
          : thread.notFound
            ? isAuthLoaded && !isSignedIn
              ? 'not-kept'
              : 'not-found'
            : thread.loadFailed &&
                thread.errorDetail?.code === ERROR_CODES.localChatUnreadable
              ? 'unreadable'
              : thread.loadFailed ||
                  (initialChatId &&
                    !isLocalChatUrl &&
                    !profileReady &&
                    sessionError)
                ? 'failed'
                : null
  const isTemporaryMode = thread.temporary
  useSafeguardsReset()
  // A chat the safeguards flagged is read-only, as the harness reports it.
  const currentChatIsFlagged = !!currentChat.flagged
  const generationBlocked = currentChatIsFlagged
  const rateLimit = useRateLimit()
  const retryInfo = null
  const failure = thread.errorDetail
  // The latest message the user sent, which a refused turn leaves shown.
  const lastSentIndex = currentChat.messages.findLastIndex(
    ({ role }) => role === 'user',
  )
  const inlineBunkerTimeout =
    (failure?.code === ERROR_CODES.runTimeout ||
      failure?.code === ERROR_CODES.maxTurns) &&
    !!currentChat.messages.at(-1)?.bunkerTimeout
  const streamError =
    thread.error && !inlineBunkerTimeout
      ? {
          message: thread.error,
          display: failure?.display,
          code: failure?.code,
          kind: failure?.kind,
          windowHours: failure?.rateLimit?.windowHours,
          resetsAt: failure?.resetsAt,
          retryAfter: failure?.retryAfter,
          upstreamCode: failure?.upstreamCode,
          action: failure?.action,
          timestamp: thread.errorAt,
          compactTurn: thread.compactTurn,
          hasEarlierMessages: thread.hasOlder || lastSentIndex > 0,
        }
      : null
  // A capped subscriber's cap may lift before it resets.
  const checkQuota = () => api.refresh({ credentials: true })
  const credits = useChatCredits()
  // The user is asked to accept the offer of API credits until this reset,
  // as long as the control plane still makes it.
  const [dismissedCredits, setDismissedCredits] = useState<number | null>(null)
  const [acceptingCredits, setAcceptingCredits] = useState(false)
  const [creditFailure, setCreditFailure] = useState<{
    until: number
    message: string
  } | null>(null)
  const creditsOffer =
    credits?.mode === 'offered' && credits.until !== dismissedCredits
      ? credits
      : null
  const dismissStreamError = thread.dismissError
  const { isLoading: isSubscriptionLoading, chat_subscription_active } =
    useSubscriptionStatus()
  const isPremium = !isSubscriptionLoading && chat_subscription_active
  const previousSubscription = useRef(chat_subscription_active)
  useEffect(() => {
    if (isSubscriptionLoading) return
    const changed = previousSubscription.current !== chat_subscription_active
    previousSubscription.current = chat_subscription_active
    if (changed && isSignedIn) {
      void api.refresh({ credentials: true }).catch((cause) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        logError('Failed to refresh after a subscription change', cause, {
          component: 'ChatInterface',
          action: 'refreshSubscription',
        })
      })
    }
  }, [api, isSignedIn, isSubscriptionLoading, chat_subscription_active])
  // The composer only uses premium status to decide which controls to show,
  // and the server enforces access on every request. Using the cached value
  // while auth loads keeps the toolbar from reflowing once Clerk resolves.
  const showPremiumComposerControls = chat_subscription_active
  const encryptionKey = encryptionService.getKey()
  // A start fresh on another device replaced the key this one held.
  const cloudSyncReset =
    !encryptionKey && encryptionService.getRetiredKeys().length > 0
  const [input, setInput] = useState('')
  const [uploadError, setUploadError] = useState<ComposerError | null>(null)
  const dismissUploadError = useCallback(() => setUploadError(null), [])
  useEffect(() => {
    setUploadError(null)
    setSteerError(null)
  }, [currentChat.id])
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [expandedLabel, setExpandedLabel] = useState<
    'model' | 'verify' | 'info' | null
  >(null)
  const handleLabelClick = (
    label: 'model' | 'verify' | 'info',
    action: () => void,
  ) => {
    setExpandedLabel((value) => (value === label ? null : label))
    action()
  }
  useEffect(() => {
    if (expandedLabel !== 'model') return
    const selector = '[data-model-selector], [data-model-menu]'
    const dismissOutside = (event: Event) => {
      if (event.target instanceof Element && !event.target.closest(selector))
        setExpandedLabel(null)
    }
    const dismissWithKeyboard = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setExpandedLabel(null)
      Array.from(
        document.querySelectorAll<HTMLElement>('[data-model-selector]'),
      )
        .find((element) => element.getClientRects().length > 0)
        ?.focus()
    }
    document.addEventListener('mousedown', dismissOutside)
    document.addEventListener('focusin', dismissOutside)
    document.addEventListener('keydown', dismissWithKeyboard)
    return () => {
      document.removeEventListener('mousedown', dismissOutside)
      document.removeEventListener('focusin', dismissOutside)
      document.removeEventListener('keydown', dismissWithKeyboard)
    }
  }, [expandedLabel])
  // The composer's files and the messages held for files, which an upload
  // that ends and a send read as they are, not as last rendered.
  const [composerDocuments] = useState(() =>
    createStore<ProcessedDocument[]>([]),
  )
  const processedDocuments = useStore(composerDocuments)
  const [heldStore] = useState(() => createStore<HeldMessage[]>([]))
  const heldMessages = useStore(heldStore)
  const [quote, setQuote] = useState<string | null>(null)
  const hasDraft = !!input.trim() || !!quote || processedDocuments.length > 0
  // A reload loses the message being written: its text, quote and files.
  useReloadHold(hasDraft)
  // It loses the messages held for their files too.
  useReloadHold(heldMessages.length > 0)
  // A chat opened through /newchat keeps its workspace when its first
  // message gives it a permanent URL.
  const workspaceChoice = useWorkspaceChoice(
    isSignedIn &&
      !suppressIntroModals &&
      !(initialChatId && initialChatId === workspaceChoiceSkippedForChat)
      ? user?.id
      : undefined,
  )
  // Onboarding is shown to signed-in users once their profile has loaded,
  // unless the account completed it on any device. A refused key keeps the
  // profile from loading, so the account and this device decide then.
  // Onboarding, and the passkey prompts after it, wait for the choice of
  // workspace, which may load the page into another.
  const { showOnboarding, isOnboardingReady, dismissOnboarding } =
    useOnboarding({
      isAuthLoaded:
        isAuthLoaded &&
        !!session &&
        (profileReady || keyLocked) &&
        !workspaceChoice.isPending,
      isSignedIn,
      userId: user?.id,
      hasCompletedOnboarding:
        user?.unsafeMetadata?.has_completed_onboarding === true ||
        profile.hasSeenOnboarding === true,
      suppressIntroModals,
    })
  const [logoPhase, setLogoPhase] = useState<'loading' | 'fading' | 'done'>(
    'loading',
  )
  const chatVisible = logoPhase !== 'loading'
  const handleLogoAnimFinished = useCallback(() => {
    setLogoPhase('done')
  }, [])
  const [isVerifierSidebarOpen, setIsVerifierSidebarOpen] = useState(false)
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false)
  const [hasMountedSettingsModal, setHasMountedSettingsModal] = useState(false)
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>()
  const [isShareModalOpen, setIsShareModalOpen] = useState(false)
  const [hasMountedShareModal, setHasMountedShareModal] = useState(false)
  const [isPromptLibraryModalOpen, setIsPromptLibraryModalOpen] =
    useState(false)
  const [hasMountedPromptLibrary, setHasMountedPromptLibrary] = useState(false)
  const [isSearchModalOpen, setIsSearchModalOpen] = useState(false)
  const [hasMountedSearchModal, setHasMountedSearchModal] = useState(false)
  const [isReportBugModalOpen, setIsReportBugModalOpen] = useState(false)
  const [hasMountedReportBugModal, setHasMountedReportBugModal] =
    useState(false)
  const [showCloudSyncSetupModal, setShowCloudSyncSetupModal] = useState(false)
  const [isCloudSyncRoutePending, setIsCloudSyncRoutePending] = useState(false)
  const [isFirstTimePasskeySetupBusy, setIsFirstTimePasskeySetupBusy] =
    useState(false)
  const [isSubscribePromptOpen, setIsSubscribePromptOpen] = useState(false)
  const [dismissedBunkerAnnouncementApi, setDismissedBunkerAnnouncementApi] =
    useState<typeof api | null>(null)
  const [isAskSidebarOpen, setIsAskSidebarOpen] = useState(false)
  const [isArtifactSidebarOpen, setIsArtifactSidebarOpen] = useState(false)
  const [artifactSidebarWidth, setArtifactSidebarWidth] = useState<number>(
    CONSTANTS.ASK_SIDEBAR_WIDTH_PX,
  )
  const [artifactPreview, setArtifactPreview] =
    useState<OpenedArtifactPreview | null>(null)
  const [activeArtifactToolCallId, setActiveArtifactToolCallId] = useState<
    string | null
  >(null)
  const [verificationStatus, setVerificationStatus] =
    useState<VerificationStatus>('pending')
  const [isVerificationAnnounced, setIsVerificationAnnounced] = useState(false)
  const [showAddToProjectModal, setShowAddToProjectModal] = useState(false)
  const [pendingProjectUpload, setPendingProjectUpload] = useState<{
    projectId: string
    files: File[]
  } | null>(null)
  const [isGlobalDragActive, setIsGlobalDragActive] = useState(false)
  const dragCounterRef = useRef(0)
  const {
    reasoningEffort: profileReasoningEffort,
    setReasoningEffort: setProfileReasoningEffort,
  } = useReasoningEffort()
  const {
    thinkingEnabled: profileThinkingEnabled,
    setThinkingEnabled: setProfileThinkingEnabled,
  } = useThinkingEnabled()
  const hasChatReasoningOverride =
    thread.reasoningEffort !== undefined || thread.thinkingEnabled !== undefined
  const selectedModelDefinition = findSelectableModel(selectedModel, models)
  const reasoningEffort = thread.reasoningEffort ?? profileReasoningEffort
  const thinkingEnabled =
    thread.thinkingEnabled ??
    (thread.reasoningEffort !== undefined &&
    supportsReasoningEffort(selectedModelDefinition)
      ? true
      : profileThinkingEnabled)
  const { autoIntelligence, setAutoIntelligence } = useAutoIntelligence()
  const { allPresets, getPresetById } = usePromptLibrary()

  const activePreset = getPresetById(activePresetId)
  const pixelateSidebarChatTitles =
    profile.pixelateSidebarChatTitlesEnabled ?? false
  // Settings can turn web search off for every chat; otherwise each chat
  // searches unless it was turned off for that chat.
  const webSearchAvailable =
    (session?.features.webSearch ?? false) &&
    (profile.webSearchAvailable ?? true)
  const chatWebSearchEnabled = currentChat.webSearchEnabled ?? true
  // Deep research, which a subscriber's session offers, searches the web, so
  // Settings turning web search off turns it off too.
  const researchOffered =
    (session?.features.research ?? false) &&
    (profile.webSearchAvailable ?? true)
  const researchAvailable =
    researchOffered && thread.cloud && !thread.local && !isTemporaryMode
  const researchEnabled = researchAvailable && thread.research
  const { offered: connectorsOffered, list: connectorList } = useConnectors()
  // Connectors run in the chats the harness stores: not in one kept on this
  // device, or a temporary one.
  const connectorsAvailable = thread.cloud && !thread.local && !isTemporaryMode
  // A researched question searches the web whatever its chat's setting, so
  // web search shows on while deep research is.
  const effectiveWebSearchEnabled =
    webSearchAvailable && (chatWebSearchEnabled || researchEnabled)
  const contextUsage = thread.contextUsage
  const modKey =
    typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
      ? '⌘'
      : 'Ctrl+'
  // Blank, temporary, loading and placeholder chats keep the base title, as
  // what they show as a title is a generic label.
  const shownChatTitle = currentChat.title.trim()
  const documentTitle =
    (profile.browserTabChatTitleEnabled ?? true) &&
    !isChatHydrating &&
    !currentChat.isBlankChat &&
    !currentChat.isTemporary &&
    currentChat.titleState !== 'placeholder' &&
    !!shownChatTitle &&
    shownChatTitle !== PLACEHOLDER_CHAT_TITLE
      ? `${shownChatTitle} · ${CONSTANTS.BASE_DOCUMENT_TITLE}`
      : CONSTANTS.BASE_DOCUMENT_TITLE
  // A free account out of daily requests is asked to subscribe instead of
  // sending; focusing the composer asks once each time the quota runs out.
  const dailyQuotaExhausted =
    rateLimit?.kind === 'free_daily' &&
    typeof rateLimit.remaining === 'number' &&
    rateLimit.remaining <= 0
  const quotaPromptDismissed = useRef(false)
  useEffect(() => {
    if (!dailyQuotaExhausted) quotaPromptDismissed.current = false
  }, [dailyQuotaExhausted])
  const handleInputFocusWithRateLimitCheck = () => {
    if (dailyQuotaExhausted && !quotaPromptDismissed.current)
      setIsSubscribePromptOpen(true)
    handleInputFocus()
  }
  const promptedForQuota = () => {
    if (dailyQuotaExhausted) setIsSubscribePromptOpen(true)
    return dailyQuotaExhausted
  }
  const canChangeMessages = thread.canChangeMessages
  const canFork =
    !!currentChat.id && !currentChat.isTemporary && !currentChat.isBlankChat
  const canShare = !currentChat.isTemporary && currentChat.messages.length > 0
  // The header renames the chats the sidebar does, once their store holds
  // them. A temporary chat is titled as one, whatever it is named.
  const canRename =
    !currentChat.isBlankChat &&
    !currentChat.isTemporary &&
    !currentChat.pendingSave
  const canChat = thread.canSend && !historyProblem
  const reloadChats = () => thread.refresh()
  const loadEarlierMessages = () =>
    thread.older().then(
      () => true,
      (cause) => {
        thread.report(cause)
        return false
      },
    )
  const createNewChat = (isLocalOnly = false, fromUserAction = true) => {
    selectionNavigation.current = null
    thread.newChat({ local: isLocalOnly })
    // The sidebar switches a blank chat to its tab's storage without moving
    // the page, which may still be opening a chat from its URL.
    if (!fromUserAction) return
    // As selecting a chat does, starting one adds nothing to history.
    void router.replace(
      activeProject ? `/project/${activeProject.id}` : '/',
      undefined,
      { shallow: true },
    )
  }
  const handleChatSelect = (id: string) => {
    if (id === currentChat.id && currentChat.pendingSave) return
    const selection = Symbol()
    selectionNavigation.current = selection
    const isLocalOnly =
      !cloudSyncEnabled || !!chats.find((chat) => chat.id === id)?.isLocalOnly
    void thread
      .open(id, { local: isLocalOnly })
      .then((result) => {
        if (
          selectionNavigation.current !== selection ||
          result.status === 'superseded'
        )
          return
        const projectId =
          result.status === 'opened'
            ? (result.thread.projectId ?? undefined)
            : activeProject?.id
        // Selecting a chat changes the address without adding to history.
        return router.replace(
          getChatPath(id, {
            isLocalOnly,
            projectId: isLocalOnly ? undefined : projectId,
          }),
          undefined,
          { shallow: true },
        )
      })
      .catch((cause) => {
        if (selectionNavigation.current === selection) thread.report(cause)
      })
      .finally(() => {
        if (selectionNavigation.current === selection)
          selectionNavigation.current = null
      })
  }
  // A chat list action that fails is undone in the list and logged, rather
  // than shown as a failure of the open chat.
  const logListAction =
    (message: string, chatId: string) => (cause: unknown) => {
      if (cause instanceof DOMException && cause.name === 'AbortError') return
      logError(message, cause, {
        component: 'ChatInterface',
        action: 'chatListAction',
        metadata: { chatId },
      })
    }
  // A change to a chat that fails is undone where it showed, logged, and
  // explained in a notice, rather than shown as a failure of the open
  // chat's reply. The chat service, or this client, says why it failed.
  const reportChatChange =
    (message: string, chatId: string) => (cause: unknown) => {
      if (cause instanceof DOMException && cause.name === 'AbortError') return
      logListAction(message, chatId)(cause)
      toast({
        title: message,
        description:
          cause instanceof HarnessError ? cause.message : 'Please try again.',
        variant: 'destructive',
      })
    }
  // Deleting the open chat leaves its address for a new chat's, which
  // replaces it in the history, as the chat is gone.
  const deleteChat = (id: string) => {
    const leaving = currentChat.id === id
    void thread.remove(id).catch(reportChatChange('Failed to delete chat', id))
    if (!leaving) return
    void router
      .replace(
        activeProject ? getNewChatPath({ projectId: activeProject.id }) : '/',
        undefined,
        { shallow: true },
      )
      .catch(logListAction('Failed to leave a deleted chat', id))
  }
  // A chat setting that fails to save is logged, rather than shown as a
  // failure of the open chat's reply.
  const logSettingError = (message: string) => (cause: unknown) => {
    if (cause instanceof DOMException && cause.name === 'AbortError') return
    logError(message, cause, {
      component: 'ChatInterface',
      action: 'chatSetting',
    })
  }
  const updateChatTitle = (id: string, title: string) => {
    void thread
      .update(id, { title })
      .catch(reportChatChange('Failed to rename chat', id))
  }
  const handleModelSelect = (model: string) => {
    thread.setModel(model)
    if (!findSelectableModel(model, models)?.auto) setExpandedLabel(null)
    if (currentChat.id)
      void thread
        .update(currentChat.id, { model })
        .catch(logSettingError('Failed to save the chat model'))
    void api.updateProfile({ selectedModel: model }).catch(reportProfileError)
  }
  const setReasoningEffort = (next: ReasoningEffort) => {
    if (hasChatReasoningOverride) {
      thread.setReasoningEffort(next)
      if (currentChat.id)
        void thread
          .update(currentChat.id, { reasoningEffort: next })
          .catch(logSettingError('Failed to save the chat reasoning effort'))
      return
    }
    setProfileReasoningEffort(next)
  }
  const setThinkingEnabled = (next: boolean) => {
    if (hasChatReasoningOverride) {
      thread.setThinkingEnabled(next)
      if (currentChat.id)
        void thread
          .update(currentChat.id, { thinkingEnabled: next })
          .catch(logSettingError('Failed to save the chat thinking setting'))
      return
    }
    setProfileThinkingEnabled(next)
  }
  // Choosing a prompt also applies its model and web search setting.
  const handleSetActivePreset = (presetId: string | null) => {
    void thread
      .selectPreset(presetId)
      .catch(logSettingError('Failed to save the chat prompt'))
  }
  const options = {
    model: selectedModel,
    autoIntelligence,
    reasoningEffort,
    thinking: thinkingEnabled,
    // While Settings turns search off, the harness leaves it out and keeps
    // the chat's own setting for when it is turned back on.
    webSearch: (session?.features.webSearch ?? false) && chatWebSearchEnabled,
    piiCheck: profile.piiCheckEnabled ?? true,
    ...(session?.features[PROMPT_INJECTION_CHECK_FEATURE] === true
      ? {
          promptInjectionCheck: profile.promptInjectionCheckEnabled ?? true,
        }
      : {}),
    ...(session?.features[WEB_FETCH_MAX_CHARS_FEATURE] === true
      ? {
          webFetchMaxChars:
            profile.webFetchMaxChars ?? DEFAULT_WEB_FETCH_MAX_CHARS,
        }
      : {}),
    genUI: profile.genUIEnabled ?? true,
    // This client shows connector calls and answers their approvals, which
    // the harness offers only to clients that ask.
    ...(connectorsOffered && connectorsAvailable ? { connectors: true } : {}),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }
  const voiceAvailable =
    !!user &&
    voiceOffered(session, {
      onDevice: thread.local || thread.temporary,
      keyReady,
    })
  const voiceActions = useStableHandlers({
    converse: async (signal: AbortSignal) =>
      generationBlocked || promptedForQuota()
        ? null
        : thread.converse({ options }, signal),
    onError: (error: unknown) => {
      logError('A voice conversation failed', error, {
        component: 'ChatInterface',
        action: 'voice',
      })
      toast({
        title: 'Voice conversation',
        description: voiceErrorMessage(error),
        variant: 'destructive',
      })
    },
  })
  const voice = useVoiceMode({ chatId: currentChat.id, ...voiceActions })
  // A spoken conversation prints both sides as they are said.
  const printed = useSpokenMessages(currentChat.messages, voice)
  const isWaitingForResponse =
    printed.waiting ||
    (isReplyStreaming && printed.messages.at(-1)?.role !== 'assistant')
  // Its next reply returns the chat as the conversation holds it, which
  // would undo a message changed meanwhile; and a reply read aloud would be
  // heard as the caller.
  const canChangeShownMessages = canChangeMessages && !voice.active
  const composerVoice = useMemo<ComposerVoice | undefined>(
    () =>
      voiceAvailable || voice.active
        ? {
            status: voice.status,
            selection: voice.selection,
            analyser: voice.analyser,
            onStart: voice.start,
            onEnd: voice.stop,
          }
        : undefined,
    [
      voiceAvailable,
      voice.active,
      voice.status,
      voice.selection,
      voice.analyser,
      voice.start,
      voice.stop,
    ],
  )
  const handleQuery = (content: string, fields: Partial<Turn> = {}) => {
    if (generationBlocked || promptedForQuota()) return
    return thread.send({ content, options, ...fields })
  }
  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    submitComposer(input)
  }
  const submitComposer = (draft: string) => {
    if (currentChatIsFlagged || isSteering) return
    // Files the harness cannot read are cleared with the message.
    const documents = composerDocuments.get().filter((d) => !d.isUnsupported)
    const text = draft.trim()
    if (isChatHydrating || (!text && !quote?.trim() && !documents.length))
      return
    setUploadError(null)
    setSteerError(null)
    // The live endpoint accepts text only. Keep uploads and quotes intact
    // on the ordinary queue, which waits for the running reply to finish.
    if (thread.steerKind === 'bunker' && text && !quote && !documents.length) {
      void steerActiveRun(text)
      return
    }
    // A message whose files still upload waits for them, and one sent while
    // a message waits goes after it; the composer clears at once either way.
    if (documents.some((d) => d.isUploading) || heldStore.get().length) {
      if (promptedForQuota()) return
      heldStore.update((held) => [
        ...held,
        {
          id: crypto.randomUUID(),
          text,
          quote: quote ?? undefined,
          documents,
          options,
          inChat: thread.track(),
        },
      ])
    } else {
      const result = handleQuery(text, {
        quote: quote ?? undefined,
        attachments: uploadsOf(documents),
      })
      if (!result) return
    }
    setInput('')
    setQuote(null)
    composerDocuments.update((previous) =>
      previous.filter((d) => !documents.includes(d) && !d.isUnsupported),
    )
  }
  const editMessage = (index: number, content: string) => {
    void handleQuery(content, {
      kind: 'edit',
      messageId: currentChat.messages[index]?.id,
    })
  }
  const regenerateMessage = (index: number) => {
    if (generationBlocked || promptedForQuota()) return
    void thread.regenerate(index, { options }).catch(thread.report)
  }
  const retryToolCall = async (index: number, toolCallId: string) => {
    if (promptedForQuota()) throw new ArtifactRetryError('request_failed')
    return thread.retryToolCall({
      options,
      messageId: currentChat.messages[index]?.id,
      toolCallId,
    })
  }
  const retryLastMessage = () => {
    if (generationBlocked) return
    setSteerError(null)
    void thread.retry({ options }).catch(thread.report)
  }
  // Once the API credits are accepted, the send the hourly limit refused
  // goes again.
  const acceptCredits = async () => {
    if (!creditsOffer || acceptingCredits || !user || user.id !== api.userId)
      return
    const { until } = creditsOffer
    if (until <= Date.now()) return
    setAcceptingCredits(true)
    setCreditFailure(null)
    try {
      // The account keeps the choice of the offer accepted, so no device asks
      // again in this workspace.
      // Permission to spend still expires at the specific reset shown here.
      await saveCreditsChoice(user, api.client.workspace, true)
      if (api.lifetime.signal.aborted || !(await api.acceptCredits(until)))
        return
      setDismissedCredits(until)
      if (
        streamError?.code === ERROR_CODES.quotaExhausted &&
        streamError.kind === QUOTA_KINDS.hourly &&
        openChatIdRef.current === currentChat.id
      )
        retryLastMessage()
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return
      logError('Failed to keep chatting with API credits', cause, {
        component: 'ChatInterface',
        action: 'acceptCredits',
      })
      setCreditFailure({
        until,
        message:
          cause instanceof HarnessError
            ? cause.message
            : 'Failed to keep chatting with API credits. Try again.',
      })
    } finally {
      setAcceptingCredits(false)
    }
  }
  const compactChat = () => {
    if (generationBlocked) return
    void thread.compact({ options })?.catch(thread.report)
  }
  const [steeringChatId, setSteeringChatId] = useState<string | null>(null)
  const [steerError, setSteerError] = useState<{
    chatId: string
    title: string
    description: string
  } | null>(null)
  const openChatIdRef = useRef(currentChat.id)
  openChatIdRef.current = currentChat.id
  const activeSteerError =
    steerError?.chatId === currentChat.id ? steerError : null
  const dismissSteerError = useCallback(() => setSteerError(null), [])
  const isSteering = !!currentChat.id && steeringChatId === currentChat.id
  const steerActiveRun = async (text: string) => {
    const steeredChatId = currentChat.id
    if (!steeredChatId || currentChatIsFlagged || isSteering) return
    if (!text) return
    const kind = thread.steerKind
    const unsupported = composerDocuments
      .get()
      .filter((doc) => doc.isUnsupported)
    const inChat = thread.track()
    setSteerError((current) =>
      current?.chatId === steeredChatId ? null : current,
    )
    setSteeringChatId(steeredChatId)
    try {
      const steered = await thread.steer(text)
      if (steered && inChat() && openChatIdRef.current === steeredChatId) {
        setInput((current) => (current.trim() === text ? '' : current))
        if (unsupported.length)
          composerDocuments.update((current) =>
            current.filter((doc) => !unsupported.includes(doc)),
          )
      }
    } catch (cause) {
      if (isAbort(cause)) return
      logError('Failed to steer active run', cause, {
        component: 'ChatInterface',
        action: 'steerResearch',
        metadata: { chatId: steeredChatId, steerKind: kind },
      })
      if (inChat() && openChatIdRef.current === steeredChatId) {
        setSteerError({
          chatId: steeredChatId,
          title:
            kind === 'bunker'
              ? 'Could not steer Bunker'
              : 'Could not steer research',
          description:
            cause instanceof HarnessError ? cause.message : 'Please try again.',
        })
      }
    } finally {
      setSteeringChatId((active) => (active === steeredChatId ? null : active))
    }
  }
  // The open chat's questions widgets take answers while the chat is idle
  // and can change, and their button sends a question of the answers alone.
  const questionActions = useRef({
    answer: thread.answerQuestions,
    retry: thread.retryAnswers,
    submit: () => void handleQuery(''),
  })
  useEffect(() => {
    questionActions.current = {
      answer: thread.answerQuestions,
      retry: thread.retryAnswers,
      submit: () => void handleQuery(''),
    }
  })
  // The calls of the reply running now that wait for the user's approval
  // take answers while it runs.
  const approvalActions = useRef(thread.approve)
  useEffect(() => {
    approvalActions.current = thread.approve
  })
  const connectorApprovals = useMemo<ConnectorApproving | undefined>(
    () =>
      isStreaming && !currentChatIsFlagged
        ? {
            approve: (approvalId, approved) =>
              approvalActions.current(approvalId, approved),
            allowTool: (connectorId, tool) =>
              connectorList.update(connectorId, {
                tools: { [tool]: 'allow' },
              }),
          }
        : undefined,
    [isStreaming, currentChatIsFlagged, connectorList],
  )
  const canAnswer = canChangeMessages && !isStreaming && !currentChatIsFlagged
  const canSubmitAnswers = canChat && !isStreaming && !generationBlocked
  const canWriteAnswers = session?.features[WRITTEN_ANSWERS_FEATURE] === true
  const questionAnswering = useMemo<QuestionAnswering>(
    () => ({
      canAnswer,
      canSubmit: canSubmitAnswers,
      canWrite: canWriteAnswers,
      saves: thread.answerSaves,
      sent: thread.sentAnswers,
      answer: (messageId, toolCallId, changes) =>
        void questionActions.current.answer(messageId, toolCallId, changes),
      retry: () => void questionActions.current.retry(),
      submit: () => questionActions.current.submit(),
    }),
    [
      canAnswer,
      canSubmitAnswers,
      canWriteAnswers,
      thread.answerSaves,
      thread.sentAnswers,
    ],
  )
  const artifactVersions = useMemo<ArtifactVersions | undefined>(
    () =>
      currentChat.id &&
      !currentChat.isLocalOnly &&
      !currentChat.isTemporary &&
      keyReady
        ? {
            threadId: currentChat.id,
            lookup: thread.artifactLookup,
            loadLatest: (artifactId) => loadLatestArtifact(api, artifactId),
          }
        : undefined,
    [
      thread.artifactLookup,
      currentChat.id,
      currentChat.isLocalOnly,
      currentChat.isTemporary,
      keyReady,
      api,
    ],
  )
  const openedArtifact = useOpenedArtifact(artifactPreview, artifactVersions)
  // Message actions wait for the reply in progress, as on main.
  const deleteMessage = (index: number) => {
    if (isStreaming || currentChatIsFlagged) return
    void thread
      .deleteMessage(index)
      .catch(reportChatChange('Failed to delete message', currentChat.id))
  }
  const editAssistantMessage = (index: number, content: string) => {
    if (isStreaming || currentChatIsFlagged) return
    const editing = thread.editReply(index, content)
    editing.catch(reportChatChange('Failed to edit response', currentChat.id))
    return editing
  }
  const continueAssistantMessage = (index: number) => {
    if (isStreaming || generationBlocked || promptedForQuota()) return
    try {
      void thread.continueReply(index, { options })
    } catch (cause) {
      thread.report(cause)
    }
  }
  const [isForking, setIsForking] = useState(false)
  const forkInFlight = useRef(false)
  const handleForkMessage = async (index: number) => {
    if (isStreaming || forkInFlight.current) return
    forkInFlight.current = true
    setIsForking(true)
    const startedAt = Date.now()
    try {
      const forkId = await thread.fork(index)
      if (!forkId) return
      // The overlay stays long enough to read as a step, not a flicker.
      const elapsed = Date.now() - startedAt
      if (elapsed < CONSTANTS.FORK_OVERLAY_MIN_VISIBLE_MS)
        await new Promise((resolve) =>
          setTimeout(resolve, CONSTANTS.FORK_OVERLAY_MIN_VISIBLE_MS - elapsed),
        )
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return
      logError('Failed to fork conversation', cause, {
        component: 'ChatInterface',
        action: 'handleForkMessage',
      })
      toast({
        title: 'Failed to fork conversation',
        description: 'Please try again.',
        variant: 'destructive',
      })
    } finally {
      forkInFlight.current = false
      setIsForking(false)
    }
  }
  // The messages before a streaming reply do not render again with each of
  // its updates, as what they are given keeps its identity.
  const messageActions = useStableHandlers({
    editMessage,
    regenerateMessage,
    deleteMessage,
    editAssistantMessage,
    continueAssistantMessage,
    forkMessage: handleForkMessage,
    retryToolCall,
    loadImage: thread.loadImage,
    loadDocumentText: thread.documentText,
    loadOriginalFile: thread.originalFile,
    speak: thread.speak,
  })
  // The harness ends the turns queued behind a reply it stops, so with a
  // message queued Stop sends that message now, which stops the reply first.
  // A message the harness has not listed yet cannot be named.
  const cancelGenerationAndResumeQueue = () => {
    const next = thread.queue.find(({ sending }) => !sending)
    void (next ? thread.sendQueued(next.id) : thread.cancel()).catch(
      thread.report,
    )
  }
  // Escape stops the reply from anywhere in the chat. A dialog, menu or
  // field that uses Escape holds the focus, or marks it handled first.
  const stopReply = useRef(cancelGenerationAndResumeQueue)
  stopReply.current = cancelGenerationAndResumeQueue
  useEffect(() => {
    if (loadingState !== 'loading' || workspaceChoice.isPending) return
    const stopWithEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing)
        return
      if (
        (event.target instanceof Element &&
          event.target.closest(ESCAPE_KEEPERS)) ||
        document.querySelector('[aria-modal="true"]')
      )
        return
      event.preventDefault()
      stopReply.current()
    }
    window.addEventListener('keydown', stopWithEscape)
    return () => window.removeEventListener('keydown', stopWithEscape)
  }, [loadingState, workspaceChoice.isPending])
  const queuedMessages = thread.queue
  const removeQueuedMessage = (id: string) => {
    if (heldStore.get().some((message) => message.id === id))
      removeHeldMessage(id)
    else void thread.removeQueued(id).catch(thread.report)
  }
  // Every favorite listed, the most recently pinned first.
  const favoriteChats = useMemo(() => {
    const chatsById = new Map(chats.map((chat) => [chat.id, chat]))
    return thread.favoriteIds.flatMap((id) => chatsById.get(id) ?? [])
  }, [chats, thread.favoriteIds])
  const pinnedChatIds = useMemo(
    () => favoriteChats.map((c) => c.id),
    [favoriteChats],
  )
  const unpinChat = (id: string) => {
    void thread
      .update(id, { pinned: false })
      .catch(reportChatChange('Failed to unpin chat', id))
  }
  // Chats move between the cloud and this device with cloud sync.
  const canMoveChats = cloudSyncEnabled
  const isAbort = (cause: unknown) =>
    cause instanceof DOMException && cause.name === 'AbortError'
  const handleConvertChatToCloud = async (chatId: string): Promise<boolean> => {
    try {
      await thread.moveToCloud(chatId)
      await reloadChats()
      toast({
        title: 'Chat moved to cloud',
        description: 'The chat will now sync across your devices.',
      })
      return true
    } catch (error) {
      if (isAbort(error)) return false
      logError('Failed to convert chat to cloud', error, {
        component: 'ChatInterface',
        action: 'handleConvertChatToCloud',
        metadata: { chatId },
      })
      toast({
        title: 'Failed to move chat to cloud',
        description: 'Please try again.',
        variant: 'destructive',
      })
      return false
    }
  }
  const handleConvertChatToLocal = async (chatId: string): Promise<void> => {
    try {
      await thread.moveToDevice(chatId)
      toast({
        title: 'Chat moved to local',
        description: 'The chat is now only stored on this device.',
      })
    } catch (error) {
      if (isAbort(error)) return
      logError('Failed to convert chat to local', error, {
        component: 'ChatInterface',
        action: 'handleConvertChatToLocal',
        metadata: { chatId },
      })
      toast({
        title: 'Failed to move chat to local',
        description: isAttachmentsUnavailable(error)
          ? error instanceof HarnessError && error.detail.action === 'stop'
            ? error.message
            : 'Some attachments in this chat could not be downloaded. Check your connection and try again.'
          : 'Please try again.',
        variant: 'destructive',
      })
    }
  }
  // A chat kept on this device stays there as a favorite.
  const handleToggleFavorite = async (favorite: { id: string }) => {
    if (pinnedChatIds.includes(favorite.id)) {
      unpinChat(favorite.id)
      return
    }
    if (pinnedChatIds.length >= CONSTANTS.MAX_FAVORITE_CHATS) {
      toast({
        title: 'Favorites are full',
        description: `You can pin up to ${CONSTANTS.MAX_FAVORITE_CHATS} chats. Remove one to pin another.`,
        variant: 'destructive',
      })
      return
    }
    await thread
      .update(favorite.id, { pinned: true })
      .catch(reportChatChange('Failed to pin chat', favorite.id))
  }
  const handleOpenFavorite = (chat: { id: string }) => handleChatSelect(chat.id)
  // A chat kept on this device moves to the cloud before it joins a project;
  // when the move into the project fails, it returns to the device as it was.
  const handleMoveChatToProject = async (chatId: string, projectId: string) => {
    if (!isPremium) {
      setIsSubscribePromptOpen(true)
      return
    }
    const moving = chats.find((chat) => chat.id === chatId)
    let original: Awaited<ReturnType<typeof thread.moveToCloud>> | undefined
    try {
      if (moving?.isLocalOnly) {
        if (!canMoveChats) throw new Error('Chats cannot move to the cloud')
        original = await thread.moveToCloud(chatId)
      }
      await thread.update(chatId, { projectId })
      await reloadChats()
      if (currentChat.id === chatId) createNewChat(false, true)
      toast({
        title: 'Chat moved to project',
        description: 'The chat has been moved successfully.',
      })
    } catch (error) {
      if (original) {
        try {
          await thread.moveToDevice(chatId, original)
        } catch (rollbackError) {
          logError(
            'Failed to restore local chat after project move',
            rollbackError,
            {
              component: 'ChatInterface',
              action: 'handleMoveChatToProject.rollback',
              metadata: { chatId, projectId },
            },
          )
        }
      }
      if (isAbort(error)) return
      logError('Failed to move chat to project', error, {
        component: 'ChatInterface',
        action: 'handleMoveChatToProject',
        metadata: { chatId, projectId },
      })
      await reloadChats().catch(thread.report)
      toast({
        title: 'Failed to move chat',
        description: 'Please try again.',
        variant: 'destructive',
      })
    }
  }
  // Settles either way, so a drop that removes the chat can end its drag.
  const handleRemoveChatFromProject = async (id: string) => {
    try {
      await thread.update(id, { projectId: null })
      await reloadChats()
      toast({
        title: 'Chat removed from project',
        description: 'The chat is now in your main chat list.',
      })
    } catch (error) {
      if (isAbort(error)) return
      logError('Failed to remove chat from project', error, {
        component: 'ChatInterface',
        action: 'handleRemoveChatFromProject',
        metadata: { chatId: id },
      })
      await reloadChats().catch(thread.report)
      toast({
        title: 'Failed to remove chat',
        description: 'Please try again.',
        variant: 'destructive',
      })
    }
  }
  const handleDeleteProjectChats = async () => {
    if (!activeProject) return
    await thread.removeProjectChats(activeProject.id)
  }
  const handleCreateProject = async () => {
    try {
      const project = await createProject({
        name: `My Project #${projects.length + 1}`,
        description: '',
      })
      createNewChat()
      await handleEnterProjectMode(project.id)
    } catch (error) {
      logError('Failed to create project', error, {
        component: 'ChatInterface',
        action: 'handleCreateProject',
      })
      // A harness error, from the service or this client, says why it failed;
      // anything else may pass on a retry.
      toast({
        title: 'Failed to create project',
        description:
          error instanceof HarnessError ? error.message : 'Please try again.',
        variant: 'destructive',
      })
    }
  }
  const handleEnterProjectMode = async (id: string, name?: string) => {
    const entered = await enterProjectMode(id, name)
    if (entered)
      await router.replace(getNewChatPath({ projectId: id }), undefined, {
        shallow: true,
      })
    return entered
  }
  const handleExitProject = () => {
    exitProjectMode()
    thread.newChat()
    void router.replace('/')
  }
  // Leaving a project while one of its chats is dragged keeps the open chat,
  // so the drag can end on the Cloud or Local tab. The page leaves the
  // project for the chat's own address, so the chat list shows every chat.
  const handleExitProjectWhileDragging = () => {
    setPendingProjectUpload(null)
    setShowAddToProjectModal(false)
    exitProjectMode()
    void router.replace(
      currentChat.id && !currentChat.isTemporary
        ? getChatPath(currentChat.id, { isLocalOnly: currentChat.isLocalOnly })
        : '/',
      undefined,
      { shallow: true },
    )
  }
  // A temporary chat saved while its reply streams is kept once the reply
  // is stored.
  const canToggleTemporaryChat = (chat: Chat) =>
    !!chat.isBlankChat || !!chat.isTemporary
  // The temporary chat whose save waits for its reply to be stored.
  const [savingTemporaryChatId, setSavingTemporaryChatId] = useState<
    string | null
  >(null)
  const handleSaveTemporaryChat = async () => {
    const savingId = currentChat.id
    setSavingTemporaryChatId(savingId)
    try {
      await thread.saveTemporary()
    } catch (error) {
      if (isAbort(error)) return
      logError('Failed to save temporary chat', error, {
        component: 'ChatInterface',
        action: 'handleSaveTemporaryChat',
      })
      toast({
        title: 'Failed to save chat',
        description: 'Please try again.',
        variant: 'destructive',
      })
    } finally {
      setSavingTemporaryChatId((saving) =>
        saving === savingId ? null : saving,
      )
    }
  }
  const handleToggleTemporaryMode = () => {
    if (!canToggleTemporaryChat(currentChat)) return
    if (thread.temporary && currentChat.messages.length > 0)
      void handleSaveTemporaryChat()
    else thread.setTemporary(!thread.temporary)
  }
  const handleWebSearchToggle = () => {
    thread.setWebSearch(!effectiveWebSearchEnabled)
    if (currentChat.id)
      void thread
        .update(currentChat.id, {
          webSearchEnabled: !effectiveWebSearchEnabled,
        })
        .catch(logSettingError('Failed to save the chat web search setting'))
  }
  const handleResearchToggle = () => {
    if (!researchAvailable) return
    thread.setResearch(!researchEnabled)
  }
  const handleOpenVerifierSidebar = () => {
    handleSetVerifierSidebarOpen(!isVerifierSidebarOpen)
    if (!isVerifierSidebarOpen) {
      setIsSettingsModalOpen(false)
      setIsAskSidebarOpen(false)
      setIsArtifactSidebarOpen(false)
      bunkerPanel.close()
      sidebarChat.reset()
    }
  }
  const handleSetVerifierSidebarOpen = (open: boolean) => {
    setIsVerifierSidebarOpen(open)
    if (open && windowWidth < CONSTANTS.SINGLE_SIDEBAR_BREAKPOINT)
      setIsSidebarOpen(false)
  }
  const handleOpenSettingsModal = (tab?: SettingsTab) => {
    if (isSettingsModalOpen && !tab) {
      setIsSettingsModalOpen(false)
      return
    }
    // A refused key is explained on the Cloud Sync tab.
    setSettingsInitialTab(tab ?? (keyLocked ? 'cloud-sync' : undefined))
    setHasMountedSettingsModal(true)
    setIsSettingsModalOpen(true)
    setIsVerifierSidebarOpen(false)
    setIsAskSidebarOpen(false)
    setIsArtifactSidebarOpen(false)
    bunkerPanel.close()
    if (windowWidth < CONSTANTS.SINGLE_SIDEBAR_BREAKPOINT)
      setIsSidebarOpen(false)
  }
  const handleOpenSafeguardsSettings = () => {
    handleOpenSettingsModal('safeguards')
  }
  const handleOpenShareModal = () => {
    setHasMountedShareModal(true)
    setIsShareModalOpen(true)
  }
  const handleOpenPromptLibrary = () => {
    setHasMountedPromptLibrary(true)
    setIsPromptLibraryModalOpen(true)
  }
  const handleClosePromptLibrary = () => setIsPromptLibraryModalOpen(false)
  const handleOpenSearchModal = useCallback(() => {
    setIsSettingsModalOpen(false)
    setIsShareModalOpen(false)
    setIsPromptLibraryModalOpen(false)
    setIsReportBugModalOpen(false)
    setHasMountedSearchModal(true)
    setIsSearchModalOpen(true)
  }, [])
  const handleOpenReportBugModal = () => {
    setHasMountedReportBugModal(true)
    setIsReportBugModalOpen(true)
  }
  // Without a key on this device, the setup opens at once while the account
  // is checked for a passkey to recover with, and then for a first passkey
  // setup; the modal follows what the checks find.
  const handleOpenCloudSyncSetup = async () => {
    setShowCloudSyncSetupModal(true)
    if (encryptionService.getKey()) return
    setIsCloudSyncRoutePending(true)
    try {
      await showCloudSyncPrompt()
    } finally {
      setIsCloudSyncRoutePending(false)
    }
  }
  const handleCloseSubscribePrompt = () => {
    setIsSubscribePromptOpen(false)
    if (dailyQuotaExhausted) quotaPromptDismissed.current = true
  }
  // The account has only this key once it is registered, so one this browser
  // cannot store goes on to be shown for the user to save.
  const keepStartedFreshKey = () => {
    try {
      encryptionService.persistCurrentKeyState({ retireReplaced: true })
    } catch (error) {
      logError('Failed to store the key started fresh with', error, {
        component: 'ChatInterface',
        action: 'keepStartedFreshKey',
      })
      toast({
        title: 'Your new key could not be saved in this browser',
        description:
          'Copy or download it now. You will need it to unlock Cloud Sync.',
        variant: 'destructive',
      })
    }
  }
  const handleKeyChanged = async (
    key: string,
    options?: { mode?: string; startFresh?: StartFreshConfirmation },
  ) => {
    const previous = encryptionService.getKey()
    await encryptionService.setKey(key, { persist: false })
    try {
      if (options?.mode === 'explicitStartFresh')
        await registerStartFreshKeyIfNeeded(
          requireStartFreshConfirmation(options.startFresh),
        )
      else await authorizeCurrentPrimaryKeyOrThrow()
      api.lifetime.signal.throwIfAborted()
      if (options?.mode === 'explicitStartFresh') keepStartedFreshKey()
      else encryptionService.persistCurrentKeyState()
      // A passkey backup is encrypted again with a new key, so the passkey
      // goes on recovering the key in use.
      if (key !== previous && hasPasskeyBackup()) void updatePasskeyBackup()
    } catch (cause) {
      if (!api.lifetime.signal.aborted) {
        if (previous)
          await encryptionService.setKey(previous, { persist: false })
        else encryptionService.clearKey({ persist: false })
      }
      throw cause
    }
    // The account keeps the key it accepted even if the session then fails
    // to reload.
    await api.refresh().catch(thread.report)
  }
  // A key started fresh lives only on this device until a passkey backs it
  // up. An active passkey's backup is encrypted again as the key changes.
  // A cancel or failure leaves the sidebar's backup warning in place.
  const backupStartFreshKeyWithPasskey = async () => {
    if (passkeyActive) return
    try {
      if (!(await isPrfSupported())) return
      await setupPasskey()
    } catch (error) {
      if (error instanceof PrfNotSupportedError) return
      if (error instanceof PasskeyNotOnThisDeviceError) {
        const described = describePasskeySetupFailure(error)
        if (described) toast({ ...described, variant: 'destructive' })
        return
      }
      logError(
        'Failed to back up new key with passkey after start fresh',
        error,
        {
          component: 'ChatInterface',
          action: 'backupStartFreshKeyWithPasskey',
        },
      )
    }
  }
  // A key that opens none of the account's chats cannot be backed up; the
  // user is told so, and the backup warning then asks for the right key.
  const setupPasskeyOrAskForKey = async () => {
    try {
      return await setupPasskey()
    } catch (error) {
      if (!(error instanceof KeyOpensNoDataError)) throw error
      toast({
        title: "This key doesn't open your chats",
        description: error.message,
        variant: 'destructive',
      })
      return false
    }
  }
  const sidebarChat = useSidebarChat({ context: thread.askContext, options })
  // A reply's Bunker panel shows beside the chat in place of any other
  // right-side panel.
  const bunkerPanel = useBunkerPanelState(
    currentChat.id,
    currentChat.messages,
    () => {
      setIsVerifierSidebarOpen(false)
      setIsSettingsModalOpen(false)
      setIsArtifactSidebarOpen(false)
      setIsAskSidebarOpen(false)
      sidebarChat.reset()
      if (windowWidth < CONSTANTS.SINGLE_SIDEBAR_BREAKPOINT)
        setIsSidebarOpen(false)
    },
  )
  const closeBunkerPanel = bunkerPanel.close
  // An ask and its answer live only in this page, and only while the
  // sidebar shows them: the next ask replaces one it closed on.
  useReloadHold(isAskSidebarOpen && sidebarChat.messages.length > 0)
  // A flag stops the chat: its reply in progress, which takes the turns
  // queued behind it with it, and an ask about it.
  const runningRef = useRef(isStreaming)
  runningRef.current = isStreaming
  const queueRef = useRef(thread.queue)
  queueRef.current = thread.queue
  useEffect(() => {
    if (!currentChatIsFlagged) return
    if (runningRef.current) void thread.cancel().catch(thread.report)
    else
      for (const item of queueRef.current)
        if (!item.sending)
          void thread.removeQueued(item.id).catch(thread.report)
    setIsAskSidebarOpen(false)
    sidebarChat.reset()
    // Only a newly flagged chat is stopped.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentChatIsFlagged, currentChat.id])
  // The uploads under way, by the file the composer, or a message held for
  // it, shows for each, which removing the file or the message ends.
  const uploadsRef = useRef(new Map<string, AbortController>())
  // The uploads end with the page, which leaves nothing to send them with.
  useEffect(() => {
    const uploads = uploadsRef.current
    return () => {
      for (const upload of uploads.values()) upload.abort()
    }
  }, [])
  // An upload that ends changes its file where the file is: in the composer,
  // or in the message held for it.
  const changeDocument = (
    id: string,
    change: (document: ProcessedDocument) => ProcessedDocument,
  ) => {
    const changed = (documents: ProcessedDocument[]) =>
      documents.map((d) => (d.id === id ? change(d) : d))
    composerDocuments.update(changed)
    heldStore.update((held) =>
      held.map((message) =>
        message.documents.some((d) => d.id === id)
          ? { ...message, documents: changed(message.documents) }
          : message,
      ),
    )
  }
  // Messages that were not sent go back to the composer, ahead of what was
  // written since, with the files they still hold.
  const restoreHeld = (
    messages: Pick<HeldMessage, 'id' | 'text' | 'quote' | 'documents'>[],
  ) => {
    const ids = new Set(messages.map(({ id }) => id))
    heldStore.update((held) => held.filter(({ id }) => !ids.has(id)))
    const joined = (parts: (string | null | undefined)[]) =>
      parts
        .filter((part): part is string => !!part?.trim())
        .join(CONSTANTS.RESTORED_MESSAGE_SEPARATOR)
    setInput((draft) => joined([...messages.map(({ text }) => text), draft]))
    setQuote(
      (current) =>
        joined([...messages.map(({ quote }) => quote), current]) || null,
    )
    composerDocuments.update((current) => [
      ...messages.flatMap(({ documents }) => documents),
      ...current,
    ])
  }
  // The message the key refused, or whose answer is awaited, which only the
  // open chat shows. A start fresh on another device closes that chat, so the
  // message goes back to the composer before it does.
  const lastMessage = currentChat.messages.at(-1)
  const unsavedMessage = useRef<Chat['messages'][number] | null>(null)
  unsavedMessage.current =
    lastMessage?.role === 'user' &&
    !currentChat.isLocalOnly &&
    (thread.status === 'submitting' ||
      (!thread.loadFailed && failure?.code === ERROR_CODES.keyMismatch))
      ? lastMessage
      : null
  const returnUnsavedMessage = useRef(() => {})
  returnUnsavedMessage.current = () => {
    const message = unsavedMessage.current
    if (!message || encryptionService.getKey()) return
    unsavedMessage.current = null
    restoreHeld([
      {
        id: crypto.randomUUID(),
        text: message.content,
        quote: message.quote,
        documents: [],
      },
    ])
  }
  useEffect(() => {
    // Capturing runs this ahead of the listener that closes the chat.
    const options = { capture: true }
    const listener = () => returnUnsavedMessage.current()
    window.addEventListener(ENCRYPTION_KEY_CHANGED_EVENT, listener, options)
    return () =>
      window.removeEventListener(
        ENCRYPTION_KEY_CHANGED_EVENT,
        listener,
        options,
      )
  }, [])
  // A message held for a file that did not upload goes back to the composer
  // without it, rather than being sent without it, and takes the messages
  // held after it along, so none goes ahead of it.
  const returnHeldWithout = (id: string, fileName: string, cause: unknown) => {
    const held = heldStore.get()
    const index = held.findIndex(({ documents }) =>
      documents.some((d) => d.id === id),
    )
    if (index < 0) return false
    const message = held[index]
    restoreHeld([
      { ...message, documents: message.documents.filter((d) => d.id !== id) },
      ...held.slice(index + 1),
    ])
    if (!isAbort(cause))
      setUploadError({
        title: 'Processing failed',
        description: `${uploadErrorMessage(cause)} Your message is back in the message box without ${fileName}.`,
      })
    return true
  }
  const uploadErrorDescription = (
    file: File,
    cause: unknown,
    groups: readonly FileGroup[] | undefined,
    fallback?: string,
  ) => {
    const dedicatedUrl = safeHttpsUrl(session?.bunker?.dedicatedUrl)
    const pointsToOwnBunker =
      bunkerAvailable &&
      isPremium &&
      !!dedicatedUrl &&
      cause instanceof HarnessError &&
      cause.code === ERROR_CODES.attachmentTooLarge &&
      uploadsForBunker(file, groups)
    return pointsToOwnBunker ? (
      <>
        {uploadErrorMessage(cause, fallback)} For larger files, use{' '}
        <OwnBunkerLink href={dedicatedUrl} />.
      </>
    ) : (
      uploadErrorMessage(cause, fallback)
    )
  }
  async function processFileForChat(file: File) {
    setUploadError(null)
    const localId = crypto.randomUUID()
    const upload = new AbortController()
    uploadsRef.current.set(localId, upload)
    composerDocuments.update((previous) => [
      ...previous,
      {
        id: localId,
        name: file.name,
        time: new Date(),
        isUploading: true,
        pdf: isPdfFile(file) ? file : undefined,
      },
    ])
    try {
      const descriptor = await thread.upload(file, upload.signal)
      changeDocument(localId, (d) => ({
        id: localId,
        name: descriptor.fileName,
        time: d.time,
        pdf: d.pdf,
        attachment: thread.previewUpload(descriptor),
        descriptor,
      }))
    } catch (cause) {
      if (returnHeldWithout(localId, file.name, cause)) return
      // A file the harness cannot read stays, marked, until it is removed.
      if (
        cause instanceof HarnessError &&
        cause.code === ERROR_CODES.attachmentUnsupported
      ) {
        composerDocuments.update((previous) =>
          previous.map((d) =>
            d.id === localId
              ? {
                  id: localId,
                  name: file.name,
                  time: d.time,
                  isUnsupported: true,
                }
              : d,
          ),
        )
        return
      }
      composerDocuments.update((previous) =>
        previous.filter((d) => d.id !== localId),
      )
      if (cause instanceof DOMException && cause.name === 'AbortError') return
      setUploadError({
        title: 'Processing failed',
        description: uploadErrorDescription(
          file,
          cause,
          session?.composer.attachments,
        ),
      })
    } finally {
      uploadsRef.current.delete(localId)
    }
  }
  // A file added in a project, or one still loading, is offered to it.
  const handleFileUpload = async (file: File) => {
    const target = loadingProject ?? activeProject
    if (target) {
      setPendingProjectUpload((previous) => ({
        projectId: target.id,
        files:
          previous?.projectId === target.id
            ? [...previous.files, file]
            : [file],
      }))
    } else await processFileForChat(file)
  }
  // The offer waits for its project to open, and is dropped if another
  // project opens or the project fails to.
  useEffect(() => {
    if (!pendingProjectUpload) return
    const cancel = (title: string, description: string) => {
      setPendingProjectUpload(null)
      setShowAddToProjectModal(false)
      toast({
        title,
        description,
        variant: 'destructive',
        position: 'top-right',
      })
    }
    if (loadingProject) {
      if (loadingProject.id !== pendingProjectUpload.projectId)
        cancel(
          'Upload canceled',
          'The file was not attached because the project changed.',
        )
    } else if (activeProject?.id === pendingProjectUpload.projectId)
      setShowAddToProjectModal(true)
    else if (projectError)
      cancel(
        'Project unavailable',
        'The file was not attached because the project failed to load.',
      )
    else
      cancel(
        'Upload canceled',
        activeProject
          ? 'The file was not attached because the project changed.'
          : 'The file was not attached because project mode ended.',
      )
  }, [activeProject, loadingProject, pendingProjectUpload, projectError])
  // A document being added shows uploading among the project's documents.
  const addFileToProject = async (file: File) => {
    setUploadError(null)
    const uploadId = crypto.randomUUID()
    addUploadingFile({ id: uploadId, name: file.name, size: file.size })
    try {
      await uploadDocument(file, '')
    } catch (cause) {
      setUploadError({
        title: 'Upload failed',
        description: uploadErrorDescription(
          file,
          cause,
          session?.composer.projectDocuments,
          'Failed to add document to project context.',
        ),
      })
    } finally {
      removeUploadingFile(uploadId)
    }
  }
  const handleAddToProjectConfirm = async (addToProject: boolean) => {
    const pending = pendingProjectUpload
    setPendingProjectUpload(null)
    setShowAddToProjectModal(false)
    if (!pending) return
    if (!addToProject) {
      await Promise.all(pending.files.map(processFileForChat))
      return
    }
    // The sidebar opens to the project's documents, where every file shows
    // uploading at once.
    sessionStorage.setItem(UI_EXPAND_PROJECT_DOCUMENTS, 'true')
    setIsSidebarOpen(true)
    await Promise.all(pending.files.map(addFileToProject))
  }
  const removeDocument = (id: string) => {
    uploadsRef.current.get(id)?.abort()
    composerDocuments.update((previous) => previous.filter((d) => d.id !== id))
  }
  // A held message removed is not sent, and its uploads end.
  const removeHeldMessage = (id: string) => {
    const message = heldStore.get().find((held) => held.id === id)
    if (!message) return
    heldStore.update((held) => held.filter((other) => other.id !== id))
    for (const document of message.documents)
      uploadsRef.current.get(document.id)?.abort()
  }
  useEffect(() => {
    initializeRenderers()
    void verifyChatService()
      .then(() => setVerificationStatus('verified'))
      .catch(() => setVerificationStatus('failed'))
    return watchChatService((verified) =>
      setVerificationStatus(verified ? 'verified' : 'failed'),
    )
  }, [api])
  const {
    passkeyActive,
    passkeyRecoveryNeeded,
    manualRecoveryNeeded,
    cloudSyncCheckFailed,
    passkeySetupAvailable,
    passkeyAddDeviceAvailable,
    passkeySetupFailed,
    passkeyRecoveryFailure,
    passkeyFirstTimePromptAvailable,
    passkeyCheckPending,
    setupPasskey,
    setupFirstTimePasskey,
    showCloudSyncPrompt,
    dismissFirstTimePasskeyPrompt,
    recoverWithPasskey,
    setupNewKeySplit,
    updatePasskeyBackup,
    dismissBackupWarning,
    skipPasskeyRecovery,
    addPasskeyToThisDevice,
    refreshBundleState,
  } = usePasskeyBackup({
    encryptionKey,
    // Passkey prompts wait for onboarding to be dismissed.
    initialized: !!session && isOnboardingReady && !showOnboarding,
    isSignedIn,
    user,
    onEncryptionKeyRecovered: useCallback(
      (key: string) => {
        void api.refresh().catch(thread.report)
      },
      [api, thread.report],
    ),
  })
  // The sidebar does not render again with each update of a streaming
  // reply, as what it is given keeps its identity.
  const sidebarActions = useStableHandlers({
    retryChats: thread.retryChatList,
    retryLocalChats: thread.retryLocalChatList,
    loadMoreChats: thread.loadMoreChats,
    createNewChat,
    selectChat: handleChatSelect,
    updateChatTitle,
    deleteChat,
    openCloudSyncSetup: handleOpenCloudSyncSetup,
    setupPasskey: setupPasskeyOrAskForKey,
    dismissBackupWarning,
    enterProject: async (projectId: string, projectName?: string) => {
      // Create a new blank chat before entering project mode
      // This prevents the current chat from being associated with the project
      await openProjectChat({
        projectId,
        projectName,
        createNewChat,
        enterProjectMode: handleEnterProjectMode,
      })
    },
    createProject: handleCreateProject,
    moveChatToProject: handleMoveChatToProject,
    removeChatFromProject: handleRemoveChatFromProject,
    convertChatToCloud: handleConvertChatToCloud,
    convertChatToLocal: handleConvertChatToLocal,
    openSettings: handleOpenSettingsModal,
    openReportBug: handleOpenReportBugModal,
    toggleFavorite: handleToggleFavorite,
    unpinChat,
    openFavorite: handleOpenFavorite,
    exitProject: handleExitProject,
    exitProjectWhileDragging: handleExitProjectWhileDragging,
    startProjectChat: () => createNewChat(false, true),
    deleteProjectChats: handleDeleteProjectChats,
    addChatToProject: async (chatId: string) => {
      if (activeProject) await handleMoveChatToProject(chatId, activeProject.id)
    },
  })
  const promptForManualRecovery = !encryptionKey && manualRecoveryNeeded
  // Passkey recovery opens because remote chats need unlocking, and a
  // first passkey setup starts here so the cloud sync intro shows first.
  // Without cloud sync every chat stays on this device.
  const cloudSyncPromptAvailable =
    cloudSyncCheckFailed ||
    passkeyRecoveryNeeded ||
    passkeyFirstTimePromptAvailable ||
    promptForManualRecovery
  const closeCloudSyncSetup = () => {
    setShowCloudSyncSetupModal(false)
    if (passkeyFirstTimePromptAvailable) dismissFirstTimePasskeyPrompt()
    // The reset is told once, not on every visit.
    else if (passkeyRecoveryNeeded || manualRecoveryNeeded)
      skipPasskeyRecovery()
    if (!encryptionService.getKey() && isCloudSyncEnabled()) {
      setCloudSyncEnabled(false)
    }
  }
  // The chat service's chats close once cloud sync is off, and the page
  // leaves the link of the one that was open.
  const previousCloudSync = useRef(cloudSyncEnabled)
  useEffect(() => {
    if (previousCloudSync.current === cloudSyncEnabled) return
    previousCloudSync.current = cloudSyncEnabled
    if (cloudSyncEnabled || !initialChatId || isLocalChatUrl) return
    setInput('')
    setQuote(null)
    heldStore.set([])
    for (const upload of uploadsRef.current.values()) upload.abort()
    composerDocuments.set([])
    void router.replace('/', undefined, { shallow: true })
    // Only a change of the storage mode moves the view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudSyncEnabled])
  // The chat the message sent last from the hold went to, until its turn
  // has started or failed to.
  const sentFromHold = useRef<(() => boolean) | null>(null)
  // A held message is sent once its files have uploaded, after the messages
  // held before it, as a message sent then is: into the queue while a reply
  // runs. It waits while the chat takes another turn, stops its reply or
  // has yet to send the message written as it stopped, or has yet to list a
  // message in its queue, any of which it would otherwise race. Held
  // messages go back to the composer once their chat closes, and so does
  // one the chat refuses, as a refused message stays there, with those held
  // after it. Those held after one whose turn failed to start go back too,
  // rather than ahead of it, which the chat offers to send again. This runs
  // after the effect that clears what a chat closed with cloud sync held.
  useEffect(() => {
    const held = heldStore.get()
    const left = held.filter(({ inChat }) => !inChat())
    if (left.length) {
      restoreHeld(left)
      toast({
        title: 'Message not sent',
        description:
          'The chat closed before its files finished uploading, so your message is back in the message box.',
        position: 'top-right',
      })
      return
    }
    if (
      isChatHydrating ||
      thread.status === 'submitting' ||
      thread.stopping ||
      thread.waitsForStop() ||
      queuedMessages.some(({ sending }) => sending)
    )
      return
    const sentTo = sentFromHold.current
    sentFromHold.current = null
    if (sentTo?.() && thread.error) {
      restoreHeld(held)
      return
    }
    const [next] = held
    if (!next || next.documents.some((d) => d.isUploading)) return
    heldStore.update((messages) => messages.filter(({ id }) => id !== next.id))
    const result = handleQuery(next.text, {
      options: next.options,
      quote: next.quote,
      attachments: uploadsOf(next.documents),
    })
    if (result) sentFromHold.current = next.inChat
    else restoreHeld([next, ...heldStore.get()])
  })
  // A project the address names that cannot open, because it failed to
  // load or the key is refused, leaves the address, whose chat list would
  // hide every chat outside it.
  const projectUnavailable =
    !!initialProjectId &&
    !activeProject &&
    !loadingProject &&
    (!!projectError || keyLocked)
  useEffect(() => {
    if (!projectUnavailable) return
    void router.replace(
      currentChat.id
        ? getChatPath(currentChat.id, { isLocalOnly: currentChat.isLocalOnly })
        : '/',
      undefined,
      { shallow: true },
    )
    // The address moves once the project turns out unavailable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectUnavailable])
  // A link that asks for Premium opens the offer: a project route's, or the
  // browser extension's at the free daily limit. A subscriber, who may follow
  // the extension's link after upgrading, is not offered it again.
  useEffect(() => {
    const asked = router.query.upgrade
    if (
      !router.isReady ||
      typeof asked !== 'string' ||
      !UPGRADE_PROMPTS.includes(asked) ||
      isSubscriptionLoading
    )
      return
    if (!chat_subscription_active) setIsSubscribePromptOpen(true)
    void router.replace('/chat', undefined, { shallow: true })
  }, [router, isSubscriptionLoading, chat_subscription_active])

  // Handle upgrade requests from error CTA buttons and quota-gated sends
  useEffect(() => {
    const handleRequestUpgrade = () => {
      setIsSubscribePromptOpen(true)
    }
    window.addEventListener(REQUEST_UPGRADE_EVENT, handleRequestUpgrade)
    return () => {
      window.removeEventListener(REQUEST_UPGRADE_EVENT, handleRequestUpgrade)
    }
  }, [])

  const hasCurrentMessages = currentChat.messages.length > 0
  const createNewChatRef = useRef(createNewChat)
  createNewChatRef.current = createNewChat
  // Keyboard shortcuts
  useEffect(() => {
    if (workspaceChoice.isPending) return
    const handleKeyDown = (e: KeyboardEvent) => {
      // Cmd+. (or Ctrl+.) to toggle sidebar
      if ((e.metaKey || e.ctrlKey) && e.key === '.') {
        e.preventDefault()
        setIsSidebarOpen((prev) => !prev)
        return
      }

      // Cmd+K (or Ctrl+K) to search chats and projects
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === 'k'
      ) {
        e.preventDefault()
        if (isSearchModalOpen) setIsSearchModalOpen(false)
        else handleOpenSearchModal()
        return
      }

      // Shift+Cmd+O (or Shift+Ctrl+O) for new chat
      if (
        (e.metaKey || e.ctrlKey) &&
        e.shiftKey &&
        e.key.toLowerCase() === 'o'
      ) {
        e.preventDefault()
        if (hasCurrentMessages) {
          createNewChatRef.current()
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    setIsSidebarOpen,
    hasCurrentMessages,
    isSearchModalOpen,
    handleOpenSearchModal,
    workspaceChoice.isPending,
  ])

  // iOS Safari keyboard fix: keep a CSS var in sync with the *visual* viewport height.
  // Without this, fixed full-screen layouts can leave an untouchable "dead zone"
  // after the keyboard is dismissed.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return

    const root = document.documentElement
    const vv = window.visualViewport

    let zoomed = false

    const update = () => {
      const height = getUnzoomedViewportHeight()
      // Pinch-zooming changes the visual viewport's height as well, and the
      // conversation should stay under the fingers instead of following it.
      const wasZoomed = zoomed
      zoomed = !!vv && vv.scale !== 1
      // iOS slides the visual viewport down the page to show the focused
      // field above the on-screen keyboard, and the shell moves with it to
      // stay in view. A zoomed page is panned the same way and stays put.
      const top = zoomed ? 0 : Math.max(0, vv?.offsetTop ?? 0)
      // iOS Safari keeps env(safe-area-inset-bottom) for the home indicator
      // even when the on-screen keyboard covers the bottom of the screen.
      const keyboardOpen =
        !!vv &&
        !zoomed &&
        window.innerHeight - height > CONSTANTS.KEYBOARD_INSET_THRESHOLD_PX
      const setAppViewport = () => {
        root.style.setProperty('--app-height', `${Math.round(height)}px`)
        root.style.setProperty('--app-top', `${Math.round(top)}px`)
        if (keyboardOpen) {
          root.style.setProperty(
            '--app-input-padding-bottom',
            CONSTANTS.CHAT_INPUT_KEYBOARD_PADDING_BOTTOM,
          )
        } else {
          root.style.removeProperty('--app-input-padding-bottom')
        }
      }
      if (zoomed || wasZoomed) setAppViewport()
      else resizeChatViewport(scrollContainerRef.current, setAppViewport)
    }

    update()

    window.addEventListener('orientationchange', update)
    if (vv) {
      vv.addEventListener('resize', update)
      vv.addEventListener('scroll', update)
      return () => {
        window.removeEventListener('orientationchange', update)
        vv.removeEventListener('resize', update)
        vv.removeEventListener('scroll', update)
        // Nothing follows the visual viewport from here on, so the next app
        // shell (the loading screen) must not inherit a keyboard's offset.
        root.style.removeProperty('--app-top')
        root.style.removeProperty('--app-input-padding-bottom')
      }
    }

    window.addEventListener('resize', update)
    return () => {
      window.removeEventListener('orientationchange', update)
      window.removeEventListener('resize', update)
    }
  }, [])

  useEffect(() => {
    if (windowWidth < CONSTANTS.SINGLE_SIDEBAR_BREAKPOINT && isSidebarOpen) {
      setIsVerifierSidebarOpen(false)
      setIsAskSidebarOpen(false)
      setIsArtifactSidebarOpen(false)
      closeBunkerPanel()
    }
  }, [windowWidth, isSidebarOpen, closeBunkerPanel])

  // Listen for `OPEN_ARTIFACT_PREVIEW_EVENT` dispatched by the
  // `render_artifact_preview` inline card. Shows the artifact in the right
  // slide-over and closes any other right-side panel so only one is visible.
  useEffect(() => {
    const handleOpenArtifactPreview = (
      event: CustomEvent<ArtifactPreviewSidebarEventDetail>,
    ) => {
      if (!event.detail) return
      const { action, artifact, toolCallId, latestArtifactId } = event.detail
      const opened: OpenedArtifactPreview = {
        artifact,
        ...(latestArtifactId ? { latestArtifactId } : {}),
      }
      // Toggle: clicking the inline card while its artifact is already open
      // closes the sidebar instead of re-opening it.
      const sameArtifact =
        artifactPreview !== null &&
        isArtifactSidebarOpen &&
        artifactPreviewTargetsEqual(
          artifactPreview,
          activeArtifactToolCallId,
          opened,
          toolCallId,
        )
      if (action === 'toggle' && sameArtifact) {
        setIsArtifactSidebarOpen(false)
        return
      }
      setArtifactPreview(opened)
      setActiveArtifactToolCallId(toolCallId ?? null)
      setIsArtifactSidebarOpen(true)
      setIsVerifierSidebarOpen(false)
      setIsSettingsModalOpen(false)
      setIsAskSidebarOpen(false)
      closeBunkerPanel()
      if (windowWidth < CONSTANTS.SINGLE_SIDEBAR_BREAKPOINT) {
        setIsSidebarOpen(false)
      }
    }
    window.addEventListener(
      OPEN_ARTIFACT_PREVIEW_EVENT,
      handleOpenArtifactPreview as EventListener,
    )
    return () => {
      window.removeEventListener(
        OPEN_ARTIFACT_PREVIEW_EVENT,
        handleOpenArtifactPreview as EventListener,
      )
    }
  }, [
    windowWidth,
    setIsSidebarOpen,
    isArtifactSidebarOpen,
    artifactPreview,
    activeArtifactToolCallId,
    closeBunkerPanel,
  ])

  // Global drag and drop handlers
  const handleGlobalDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()

    const hasFiles = e.dataTransfer.types.includes('Files')
    if (hasFiles && e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      dragCounterRef.current += 1
      if (dragCounterRef.current === 1) {
        setIsGlobalDragActive(true)
      }
    }
  }, [])

  const handleGlobalDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
  }, [])

  const handleGlobalDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()

    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1)
    if (dragCounterRef.current === 0) {
      setIsGlobalDragActive(false)
    }
  }, [])

  const handleGlobalDrop = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()

    dragCounterRef.current = 0
    setIsGlobalDragActive(false)

    const files = e.dataTransfer.files
    if (files && files.length > 0) {
      for (const file of Array.from(files)) {
        handleFileUpload(file)
      }
    }
  }

  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const [showScrollButton, setShowScrollButton] = useState(false)
  const [inputAreaHeight, setInputAreaHeight] = useState(0)
  const inputAreaObserver = useRef<ResizeObserver | null>(null)
  const inputAreaRef = useCallback((node: HTMLFieldSetElement | null) => {
    inputAreaObserver.current?.disconnect()
    if (!node) {
      setInputAreaHeight(0)
      return
    }
    const measure = () =>
      setInputAreaHeight(node.getBoundingClientRect().height)
    measure()
    inputAreaObserver.current = new ResizeObserver(measure)
    inputAreaObserver.current.observe(node)
  }, [])
  useEffect(() => () => inputAreaObserver.current?.disconnect(), [])
  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current
    if (el)
      setShowScrollButton(
        getChatContentBottomScrollTop(
          el.scrollHeight,
          el.clientHeight,
          getChatSpacerHeight(el),
        ) -
          el.scrollTop >
          CONSTANTS.CHAT_SCROLL_BUTTON_THRESHOLD_PX,
      )
  }, [])
  useEffect(() => {
    const el = scrollContainerRef.current
    if (!el) return
    const observer = new ResizeObserver(handleScroll)
    observer.observe(el)
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    return () => observer.disconnect()
  }, [handleScroll, chatVisible])
  const scrollToLastMessage = () => {
    const el = scrollContainerRef.current
    if (!el) return
    el.scrollTo({
      top: getChatContentBottomScrollTop(
        el.scrollHeight,
        el.clientHeight,
        getChatSpacerHeight(el),
      ),
      behavior: 'smooth',
    })
    // Move keyboard/screen-reader focus to the latest message so it is read
    // out and becomes the navigation anchor. preventScroll avoids fighting the
    // smooth scroll above.
    const messageEls = el.querySelectorAll('[data-message-role]')
    const lastMessage = messageEls[messageEls.length - 1] as HTMLElement | null
    lastMessage?.focus({ preventScroll: true })
  }
  const showChatHeader =
    voice.active ||
    currentChat.messages.length > 0 ||
    isChatHydrating ||
    !!historyProblem
  const showEmptyChatGrid = !showChatHeader && !isWaitingForResponse
  // The composer does not render again with each update of a streaming
  // reply, as what it is given keeps its identity.
  const composerActions = useStableHandlers({
    submit: handleSubmit,
    // A suggested question is sent as if typed into the empty composer.
    askQuestion: submitComposer,
    cancelGeneration: cancelGenerationAndResumeQueue,
    focusInput: handleInputFocusWithRateLimitCheck,
    uploadFile: handleFileUpload,
    removeDocument,
    clearQuote: () => setQuote(null),
    openPromptLibrary: handleOpenPromptLibrary,
    selectPromptPreset: handleSetActivePreset,
    toggleWebSearch: handleWebSearchToggle,
    toggleResearch: handleResearchToggle,
    steerResearch: () => void steerActiveRun(input.trim()),
    manageConnectors: () => handleOpenSettingsModal(PLUGINS_TAB),
    selectModel: handleModelSelect,
    clickLabel: handleLabelClick,
    setReasoningEffort,
    setThinkingEnabled,
    setAutoIntelligence,
    compact: compactChat,
    requestNotification,
    enableAlwaysNotify,
    dismissNotifyBanner,
  })
  const bunkerAvailable =
    thread.cloud &&
    !thread.local &&
    !isTemporaryMode &&
    session?.features[BUNKER_FEATURE] === true &&
    session?.features[BUNKER_MANAGED_KEYS_FEATURE] === true
  const canShowWelcomePrompt =
    currentChat.isBlankChat &&
    !hasDraft &&
    !voice.active &&
    isOnboardingReady &&
    !showOnboarding &&
    !showCloudSyncSetupModal &&
    !isSettingsModalOpen &&
    !isShareModalOpen &&
    !isPromptLibraryModalOpen &&
    !isSearchModalOpen &&
    !isReportBugModalOpen &&
    !showAddToProjectModal &&
    !isSubscribePromptOpen &&
    !creditsOffer &&
    !suppressIntroModals &&
    !!isSignedIn &&
    !!user &&
    user.id === api.userId
  const cloudSyncPrompt = canShowWelcomePrompt &&
    cloudSyncPromptAvailable &&
    !passkeyCheckPending &&
    showEmptyChatGrid &&
    !isTemporaryMode &&
    !streamError && (
      <CloudSyncPrompt
        mode={
          cloudSyncCheckFailed
            ? 'retry'
            : passkeyRecoveryNeeded
              ? 'passkey'
              : promptForManualRecovery
                ? 'key'
                : 'setup'
        }
        onOpen={handleOpenCloudSyncSetup}
        onDismiss={
          cloudSyncCheckFailed ? dismissBackupWarning : closeCloudSyncSetup
        }
      />
    )
  const announceBunker =
    bunkerAvailable &&
    canShowWelcomePrompt &&
    !cloudSyncPromptAvailable &&
    ((!keyLocked && isBunkerAnnouncementActive(api)) ||
      (keyReady && !passkeyCheckPending))
  const bunkerAnnouncementBlocking =
    announceBunker &&
    dismissedBunkerAnnouncementApi !== api &&
    isBunkerAnnouncementBlocking(api, user)
  const announceConnectors =
    currentChat.isBlankChat &&
    keyReady &&
    isOnboardingReady &&
    !showOnboarding &&
    !showCloudSyncSetupModal &&
    !cloudSyncPromptAvailable &&
    !passkeyCheckPending &&
    !isSettingsModalOpen &&
    !bunkerAnnouncementBlocking &&
    !suppressIntroModals
  const composerConnectors = useMemo<ComposerConnectors | undefined>(
    () =>
      connectorsOffered
        ? {
            available: connectorsAvailable,
            onManage: composerActions.manageConnectors,
            announce: announceConnectors,
          }
        : undefined,
    [
      connectorsOffered,
      connectorsAvailable,
      composerActions,
      announceConnectors,
    ],
  )
  const notifyBanner = useMemo(
    () => (
      <StreamNotifyBanner
        bannerState={notifyBannerState}
        onNotify={composerActions.requestNotification}
        onNotifyAlways={composerActions.enableAlwaysNotify}
        onDismiss={composerActions.dismissNotifyBanner}
      />
    ),
    [notifyBannerState, composerActions],
  )
  const composerHeader = useMemo(
    () =>
      suggestedQuestions && !showChatHeader && !hasDraft ? (
        <SuggestedQuestions
          questions={suggestedQuestions}
          onAsk={composerActions.askQuestion}
          // With a preset active, the preset tab attached to the input card
          // already opens the library; the mobile Prompts button would collide
          // with it.
          // Stands clear of the preset tab, which juts out above the card.
          className={cn('md:hidden', activePreset ? 'mb-8' : 'mb-3')}
        />
      ) : undefined,
    [
      showChatHeader,
      hasDraft,
      activePreset,
      suggestedQuestions,
      composerActions,
    ],
  )
  const modelSelectorButton = useMemo(
    () =>
      models.length > 0 && selectedModel ? (
        <ComposerModelSelector
          isOpen={expandedLabel === 'model'}
          onToggle={() => composerActions.clickLabel('model', () => {})}
          selectedModel={selectedModel}
          onSelect={composerActions.selectModel}
          isDarkMode={isDarkMode}
          models={models}
          reasoningEffort={reasoningEffort}
          onEffortChange={composerActions.setReasoningEffort}
          thinkingEnabled={thinkingEnabled}
          onThinkingEnabledChange={composerActions.setThinkingEnabled}
          autoIntelligence={autoIntelligence}
          onAutoIntelligenceChange={composerActions.setAutoIntelligence}
        />
      ) : undefined,
    [
      models,
      selectedModel,
      expandedLabel,
      autoIntelligence,
      isDarkMode,
      reasoningEffort,
      thinkingEnabled,
      composerActions,
    ],
  )

  // The chats of the project the sidebar shows, open or still loading.
  const sidebarProjectId =
    isProjectMode && activeProject ? activeProject.id : loadingProject?.id
  const projectChats = useMemo(
    () =>
      chats
        .filter((c) => c.projectId === sidebarProjectId)
        .map((c) => ({
          id: c.id,
          title: c.title,
          messageCount: c.isMetadataOnly
            ? (c.messageCount ?? 0)
            : c.messages.length,
          createdAt: c.createdAt,
          updatedAt: c.updatedAt,
          activityAt: c.activityAt,
          projectId: c.projectId,
          isBlankChat: c.isBlankChat,
          isTemporary: c.isTemporary,
          activeRun: c.activeRun,
          flagged: c.flagged,
        })),
    [chats, sidebarProjectId],
  )
  const projectOptions = useMemo(
    () => projects.map((p) => ({ id: p.id, name: p.name })),
    [projects],
  )

  const promoteOffered = Boolean(
    session?.features[PROJECT_DOCUMENT_PROMOTE_FEATURE],
  )
  const canPromoteInProject = Boolean(
    isProjectMode && activeProject && promoteOffered && !currentChat.flagged,
  )
  const promoteAttachment =
    canPromoteInProject &&
    currentChat.id &&
    !currentChat.isLocalOnly &&
    !currentChat.isTemporary
      ? (attachment: Attachment) =>
          fileSave({
            threadId: currentChat.id,
            attachmentId: attachment.id,
          })
      : undefined

  // Chats kept in this browser can be neither read nor saved until the
  // database opens.
  if (databaseAccess === 'outdated') {
    return (
      <PageNotice
        icon={TfRefresh}
        title="Tinfoil Chat was updated"
        action={{ label: 'Reload', onClick: () => window.location.reload() }}
      >
        A newer version of Tinfoil Chat was opened in another tab. Reload this
        page to keep using your chats.
      </PageNotice>
    )
  }

  if (databaseAccess === 'blocked') {
    return (
      <PageNotice
        icon={TfApplicationWindow}
        title="Close your other Tinfoil Chat tabs"
      >
        Tinfoil Chat is updating the chats saved in this browser. Close Tinfoil
        Chat in your other tabs and windows, and this page will continue on its
        own.
      </PageNotice>
    )
  }

  if (!session && sessionError) {
    return (
      <PageNotice
        icon={TfTinSad}
        title="Something went wrong"
        action={{ label: 'Try Now', onClick: () => window.location.reload() }}
      >
        Tinfoil Chat is experiencing some technical difficulties. We&apos;re
        working on resolving it. Please try again later.
      </PageNotice>
    )
  }

  if (workspaceChoice.isAsking)
    return (
      <WorkspaceChoiceScreen
        workspaces={workspaceChoice.offered}
        onChoose={workspaceChoice.choose}
        onDismiss={workspaceChoice.dismiss}
      />
    )

  if (workspaceChoice.isPending)
    return (
      <div role="status" aria-label="Loading workspace">
        <LogoLoading />
      </div>
    )

  const loadingScreen = (
    <LogoLoading
      isLoading={!session}
      onFadeStart={() => setLogoPhase('fading')}
      onFinished={handleLogoAnimFinished}
    />
  )
  if (!session || (!chatVisible && !showEmptyChatGrid)) return loadingScreen

  const showChatLoading = isChatHydrating && !historyProblem
  // The hourly limit, or the API credits that pay past it in its place.
  const creditPrompt = creditsOffer && (
    <ApiCreditsConfirmation
      offer={creditsOffer}
      busy={acceptingCredits}
      error={
        creditFailure?.until === creditsOffer.until
          ? creditFailure.message
          : null
      }
      onConfirm={() => void acceptCredits()}
      onCancel={() => {
        setDismissedCredits(creditsOffer.until)
        setCreditFailure(null)
      }}
    />
  )
  const quotaNotice = (className: string, pillClassName?: string) =>
    creditsOffer ? null : credits?.mode === 'credits' ? (
      <ApiCreditsIndicator
        until={credits.until}
        className={className}
        pillClassName={pillClassName}
      />
    ) : shouldShowRateLimitBanner(rateLimit) ? (
      <RateLimitBanner
        rateLimit={rateLimit}
        onCheckAgain={checkQuota}
        credits={credits}
        onUseCredits={
          credits?.mode === 'offered'
            ? () => setDismissedCredits(null)
            : undefined
        }
        className={className}
        pillClassName={pillClassName}
      />
    ) : null
  // A chat whose history could not open explains why in its place.
  const streamErrorBanner = streamError &&
    !historyProblem &&
    !(
      creditsOffer &&
      streamError.code === ERROR_CODES.quotaExhausted &&
      streamError.kind === QUOTA_KINDS.hourly
    ) && (
      <StreamErrorBanner
        key={streamError.timestamp}
        error={streamError}
        onDismiss={dismissStreamError}
        onRetry={retryLastMessage}
        onUnlock={handleOpenCloudSyncSetup}
        isDarkMode={isDarkMode}
      />
    )
  // On desktop the welcome screen holds the composer until a first message,
  // so a send the locked key refused before showing it is explained there.
  const showKeyErrorOnWelcome =
    windowWidth >= CONSTANTS.MOBILE_BREAKPOINT &&
    !showChatHeader &&
    (streamError?.code === ERROR_CODES.keyRequired ||
      streamError?.code === ERROR_CODES.keyMismatch)
  // The queue above the composer, the welcome screen's too: the messages the
  // chat queued, then those held for their files, which were sent after.
  const messageQueue = (
    <MessageQueue
      queue={[
        ...queuedMessages,
        ...heldMessages.map(({ id, text, quote, documents }) => ({
          id,
          text,
          ...(quote ? { quote } : {}),
          attachments: documents.flatMap((d) =>
            d.attachment ? [d.attachment] : [],
          ),
          uploading: documents
            .filter((d) => d.isUploading)
            .map((d) => ({ id: d.id, fileName: d.name })),
          held: true,
        })),
      ]}
      onRemove={removeQueuedMessage}
      onSend={(queueId) => {
        void thread.sendQueued(queueId).catch(thread.report)
      }}
    />
  )

  const hideTopControlsOnMobile =
    windowWidth < CONSTANTS.MOBILE_BREAKPOINT &&
    (isSidebarOpen ||
      isVerifierSidebarOpen ||
      isSettingsModalOpen ||
      isAskSidebarOpen ||
      isArtifactSidebarOpen ||
      bunkerPanel.isOpen)

  // Below the mobile breakpoint the open sidebar covers the chat, so the chat
  // must be unreachable by keyboard and screen readers until it closes.
  const isSidebarCoveringChat =
    isSidebarOpen && windowWidth < CONSTANTS.MOBILE_BREAKPOINT

  // Below the mobile breakpoint the left sidebar covers the chat rather than
  // reserving space beside it.
  const chatLeftOffsetPx =
    windowWidth >= CONSTANTS.MOBILE_BREAKPOINT
      ? isSidebarOpen
        ? SIDEBAR_OPEN_OFFSET_PX
        : windowWidth >= CONSTANTS.SINGLE_SIDEBAR_BREAKPOINT
          ? SIDEBAR_COLLAPSED_OFFSET_PX
          : 0
      : 0

  // Below the mobile breakpoint a right sidebar covers the chat instead.
  const chatRightOffsetPx =
    windowWidth < CONSTANTS.MOBILE_BREAKPOINT
      ? 0
      : bunkerPanel.isOpen
        ? rightSidebarOffsetPx(CONSTANTS.BUNKER_PANEL_WIDTH_PX)
        : isArtifactSidebarOpen
          ? rightSidebarOffsetPx(artifactSidebarWidth)
          : isAskSidebarOpen
            ? rightSidebarOffsetPx(CONSTANTS.ASK_SIDEBAR_WIDTH_PX)
            : isVerifierSidebarOpen
              ? rightSidebarOffsetPx(CONSTANTS.VERIFIER_SIDEBAR_WIDTH_PX)
              : 0

  const hasVisibleChatHeader = showChatHeader && !hideTopControlsOnMobile
  const sidebarToggle = windowWidth < CONSTANTS.SINGLE_SIDEBAR_BREAKPOINT &&
    !isSidebarOpen &&
    !(
      isVerifierSidebarOpen ||
      isSettingsModalOpen ||
      isAskSidebarOpen ||
      isArtifactSidebarOpen ||
      bunkerPanel.isOpen
    ) && (
      <div className="group relative">
        <button
          type="button"
          className={cn(
            'flex items-center justify-center gap-2 rounded-lg border border-transparent bg-surface-chat-background p-2.5 text-content-secondary transition-all duration-200 hover:border-border-subtle hover:bg-surface-chat hover:text-content-primary',
            !hasVisibleChatHeader &&
              'fixed left-4 top-[calc(var(--app-top,0px)_+_1rem)] z-50',
          )}
          onClick={() => {
            setIsSidebarOpen(true)
            setIsVerifierSidebarOpen(false)
            setIsSettingsModalOpen(false)
          }}
          aria-label="Open sidebar"
          aria-expanded={isSidebarOpen}
          aria-controls={SIDEBAR_PANEL_ID}
          data-sidebar-toggle
        >
          <TfSidebarOpenAnimated
            className="h-5 w-5 -scale-x-100"
            aria-hidden="true"
          />
        </button>
        <span
          className={cn(
            'pointer-events-none z-50 whitespace-nowrap rounded border border-border-subtle bg-surface-chat-background px-2 py-1 text-xs text-content-primary opacity-0 shadow-sm transition-opacity group-hover:opacity-100',
            hasVisibleChatHeader
              ? 'absolute left-0 top-full mt-1'
              : 'fixed left-4 top-[calc(var(--app-top,0px)_+_4rem)]',
          )}
        >
          Open sidebar{' '}
          <span className="ml-1.5 text-content-muted">{modKey}.</span>
        </span>
      </div>
    )

  const isOpenChatPinned = pinnedChatIds.includes(currentChat.id)
  // Favorites are an account's; a signed-out visitor's chats last only as
  // long as the browser tab. A favorite stays removable.
  const canTogglePinOpenChat =
    isOpenChatPinned || canRequestChatPin(currentChat, !!isSignedIn)
  const topControls = (
    <>
      {/* New chat button - only show in compact conversations with messages */}
      {currentChat.messages.length > 0 && (
        <Link
          href={getNewChatPath({
            isLocalOnly: currentChat.isLocalOnly,
            projectId: activeProject?.id,
          })}
          onClick={(e) => {
            if (!isPlainPrimaryClick(e)) return
            e.preventDefault()
            createNewChat(currentChat.isLocalOnly, true)
          }}
          className="flex items-center justify-center rounded-lg border border-transparent bg-surface-chat-background p-2.5 text-content-secondary transition-all duration-200 hover:border-border-subtle hover:bg-surface-chat hover:text-content-primary @3xl/conversation:hidden"
          aria-label="New chat"
        >
          <TfWriting2Animated className="h-4 w-4" aria-hidden="true" />
        </Link>
      )}

      {!isChatHydrating &&
        canToggleTemporaryChat(currentChat) &&
        (() => {
          const hasMessages = currentChat.messages.length > 0
          const saving =
            !!currentChat.id && savingTemporaryChatId === currentChat.id
          const label = isTemporaryMode
            ? saving
              ? 'Saving chat'
              : hasMessages
                ? 'Save chat'
                : 'Exit temporary chat'
            : 'Temporary chat'
          return (
            <div className="group relative">
              <button
                type="button"
                onClick={handleToggleTemporaryMode}
                disabled={saving}
                aria-label={label}
                aria-pressed={isTemporaryMode}
                className={cn(
                  'flex items-center justify-center rounded-lg border p-2.5 transition-all duration-200 disabled:cursor-wait disabled:opacity-60',
                  isTemporaryMode
                    ? 'border-highlight/40 bg-primary/10 text-highlight hover:bg-primary/20'
                    : 'border-transparent bg-surface-chat-background text-content-secondary hover:border-border-subtle hover:bg-surface-chat hover:text-content-primary',
                )}
              >
                {isTemporaryMode ? (
                  <TfGhostFilled className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <TfGhost className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -bottom-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded border border-border-subtle bg-surface-chat-background px-2 py-1 text-xs text-content-primary opacity-0 shadow-sm transition-opacity group-hover:opacity-100"
              >
                {label}
              </span>
            </div>
          )
        })()}

      {/* Share button - a signed-in user shares a chat the harness stores,
          or one kept on this device when the harness seals local shares. A
          signed-out visitor can copy the chat's markdown. A compact
          conversation keeps it in the menu below. */}
      {canShare && (
        <button
          type="button"
          onClick={handleOpenShareModal}
          className="hidden items-center justify-center gap-1.5 rounded-lg border border-transparent bg-surface-chat-background px-3 py-2 text-content-secondary transition-all duration-200 hover:border-border-subtle hover:bg-surface-chat hover:text-content-primary @3xl/conversation:flex"
          aria-label="Share"
        >
          <TfShare className="h-4 w-4" aria-hidden="true" />
          <span className="text-sm">Share</span>
        </button>
      )}

      {hasVisibleChatHeader && (
        <ChatHeaderMenu
          className="@3xl/conversation:hidden"
          verificationStatus={verificationStatus}
          onOpenVerification={handleOpenVerifierSidebar}
          onShare={canShare ? handleOpenShareModal : undefined}
          isPinned={isOpenChatPinned}
          onTogglePin={
            canTogglePinOpenChat
              ? () => void handleToggleFavorite(currentChat)
              : undefined
          }
        />
      )}

      {/* Verifier toggle button - a compact conversation's header keeps it
          in the menu above */}
      <VerificationStatusButton
        className={
          hasVisibleChatHeader ? 'hidden @3xl/conversation:block' : undefined
        }
        status={verificationStatus}
        isPanelOpen={isVerifierSidebarOpen}
        onTogglePanel={handleOpenVerifierSidebar}
        announceVerified={!isVerificationAnnounced}
        onVerifiedAnnounced={() => setIsVerificationAnnounced(true)}
      />
    </>
  )

  const chatShell = (
    <div
      className="app-shell flex overflow-hidden bg-surface-chat-background"
      onDragEnter={handleGlobalDragEnter}
      onDragOver={handleGlobalDragOver}
      onDragLeave={handleGlobalDragLeave}
      onDrop={handleGlobalDrop}
    >
      <Head>
        <title>{documentTitle}</title>
      </Head>

      {/* Global drag and drop overlay */}
      {isGlobalDragActive && (
        <div className="pointer-events-none fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-4">
            <TfDocumentPlus
              className="h-20 w-20 text-white"
              aria-hidden="true"
            />
            <p className="text-lg font-medium text-white">
              Drop files here to add to chat
            </p>
          </div>
        </div>
      )}

      {/* URL Hash Message Handler */}
      <UrlHashMessageHandler
        isReady={
          !isLoadingConfig &&
          isClient &&
          canChat &&
          !isChatHydrating &&
          hasValidatedModel &&
          !generationBlocked
        }
        onSubmit={({ text }) => {
          handleQuery(text)
        }}
      />

      {/* URL Hash Settings Handler */}
      <UrlHashSettingsHandler
        isReady={
          isAuthLoaded && !isLoadingConfig && isClient && hasValidatedModel
        }
        onSettingsTabReady={(tab) => {
          setSettingsInitialTab(tab)
          setHasMountedSettingsModal(true)
          setIsSettingsModalOpen(true)
          handleSetVerifierSidebarOpen(false)
          if (windowWidth < CONSTANTS.SINGLE_SIDEBAR_BREAKPOINT) {
            setIsSidebarOpen(false)
          }
        }}
      />

      {/* Mobile sidebar toggle - only visible when collapsed sidebar rail is hidden */}
      {!hasVisibleChatHeader && sidebarToggle}

      {/* Temporary chat indicator (top-left, fills inner corner). Once a
          chat has messages the header's metadata line marks it instead. */}
      {(isTemporaryMode || currentChat.isTemporary) && !showChatHeader && (
        <div
          inert={isSidebarCoveringChat}
          className="pointer-events-none fixed top-[var(--app-top,0px)] z-40 flex items-center gap-1.5 rounded-br-lg bg-primary py-7 pl-16 pr-3 text-xs font-medium text-primary-foreground transition-all duration-300 md:py-2 md:pl-3"
          style={{
            left: (() => {
              const isMobile = windowWidth < CONSTANTS.MOBILE_BREAKPOINT
              if (isMobile) {
                return isSidebarOpen ? '-9999px' : '0px'
              }
              if (isSidebarOpen) {
                return `${SIDEBAR_OPEN_OFFSET_PX}px`
              }
              return `${SIDEBAR_COLLAPSED_OFFSET_PX}px`
            })(),
          }}
        >
          <TfGhostFilled className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Temporary chat</span>
        </div>
      )}

      {/* Right side toggle buttons - float over the welcome screen; once a
          chat has messages they move into the chat header. */}
      {!showChatHeader && !hideTopControlsOnMobile && (
        <div
          className="fixed top-[calc(var(--app-top,0px)_+_1rem)] z-50 mr-4 flex gap-2 transition-all duration-300"
          style={{
            right: `${chatRightOffsetPx}px`,
          }}
        >
          {topControls}
        </div>
      )}

      {/* Left Sidebar Component - Show ProjectSidebar when in project mode or loading */}
      <DragProvider>
        <AnimatePresence mode="wait" initial={false}>
          {isProjectMode || loadingProject ? (
            <motion.div
              key="sidebar-project-context"
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.2, ease: 'easeInOut' }}
              className="z-40"
            >
              {isProjectMode && activeProject ? (
                <ProjectSidebar
                  hasMore={thread.hasMoreChats}
                  onLoadMore={sidebarActions.loadMoreChats}
                  isLoadingChats={thread.loadingChats}
                  chatListError={thread.chatListError}
                  onRetryChats={sidebarActions.retryChats}
                  isOpen={isSidebarOpen}
                  setIsOpen={setIsSidebarOpen}
                  project={activeProject}
                  isDarkMode={isDarkMode}
                  pixelateSidebarChatTitles={pixelateSidebarChatTitles}
                  onExitProject={sidebarActions.exitProject}
                  onExitProjectWhileDragging={
                    sidebarActions.exitProjectWhileDragging
                  }
                  onNewChat={sidebarActions.startProjectChat}
                  onSelectChat={sidebarActions.selectChat}
                  currentChatId={currentChat.id}
                  isClient={isClient}
                  chats={projectChats}
                  deleteChat={sidebarActions.deleteChat}
                  updateChatTitle={sidebarActions.updateChatTitle}
                  onRemoveChatFromProject={sidebarActions.removeChatFromProject}
                  onDeleteProjectChats={sidebarActions.deleteProjectChats}
                  onAddChatToProject={sidebarActions.addChatToProject}
                  onMoveChatToProject={sidebarActions.moveChatToProject}
                  projects={projectOptions}
                  onSettingsClick={sidebarActions.openSettings}
                  onReportBugClick={sidebarActions.openReportBug}
                  favoriteChats={favoriteChats}
                  pinnedChatIds={pinnedChatIds}
                  onToggleFavorite={sidebarActions.toggleFavorite}
                  onRemoveFavorite={sidebarActions.unpinChat}
                  onOpenFavorite={sidebarActions.openFavorite}
                  windowWidth={windowWidth}
                  isPremium={isPremium}
                />
              ) : (
                <ProjectSidebar
                  isOpen={isSidebarOpen}
                  setIsOpen={setIsSidebarOpen}
                  project={null}
                  loadingProjectId={loadingProject?.id}
                  projectName={loadingProject?.name}
                  isLoading={true}
                  isDarkMode={isDarkMode}
                  pixelateSidebarChatTitles={pixelateSidebarChatTitles}
                  onExitProject={sidebarActions.exitProject}
                  onExitProjectWhileDragging={
                    sidebarActions.exitProjectWhileDragging
                  }
                  onNewChat={NO_ACTION}
                  onSelectChat={sidebarActions.selectChat}
                  currentChatId={currentChat.id}
                  isClient={isClient}
                  chats={projectChats}
                  deleteChat={sidebarActions.deleteChat}
                  updateChatTitle={sidebarActions.updateChatTitle}
                  onSettingsClick={sidebarActions.openSettings}
                  onReportBugClick={sidebarActions.openReportBug}
                  favoriteChats={favoriteChats}
                  pinnedChatIds={pinnedChatIds}
                  onToggleFavorite={sidebarActions.toggleFavorite}
                  onRemoveFavorite={sidebarActions.unpinChat}
                  onOpenFavorite={sidebarActions.openFavorite}
                  windowWidth={windowWidth}
                  isPremium={isPremium}
                />
              )}
            </motion.div>
          ) : (
            <motion.div
              key="sidebar-chat-context"
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.2, ease: 'easeInOut' }}
              className="z-40"
            >
              <ChatSidebar
                isLoadingChats={thread.loadingChats}
                chatListError={thread.chatListError}
                onRetryChats={sidebarActions.retryChats}
                localChatListError={thread.localChatListError}
                onRetryLocalChats={sidebarActions.retryLocalChats}
                onUnlockChats={
                  keyLocked ? sidebarActions.openCloudSyncSetup : undefined
                }
                isOpen={isSidebarOpen}
                setIsOpen={setIsSidebarOpen}
                chats={chats}
                hasMore={thread.hasMoreChats}
                onLoadMore={sidebarActions.loadMoreChats}
                currentChatId={currentChat.id}
                currentChatIsBlank={currentChat.isBlankChat}
                currentChatIsLocalOnly={currentChat.isLocalOnly}
                currentChatIsTemporary={currentChat.isTemporary}
                isDarkMode={isDarkMode}
                pixelateSidebarChatTitles={pixelateSidebarChatTitles}
                createNewChat={sidebarActions.createNewChat}
                handleChatSelect={sidebarActions.selectChat}
                updateChatTitle={sidebarActions.updateChatTitle}
                deleteChat={sidebarActions.deleteChat}
                isClient={isClient}
                isPremium={isPremium}
                isSubscriptionLoading={isSubscriptionLoading}
                onCloudSyncSetupClick={
                  isSignedIn ? sidebarActions.openCloudSyncSetup : undefined
                }
                passkeySetupAvailable={passkeySetupAvailable}
                onSetupPasskey={sidebarActions.setupPasskey}
                backupWarningVisible={
                  isSignedIn &&
                  (passkeySetupFailed || manualRecoveryNeeded) &&
                  !passkeyRecoveryNeeded
                }
                backupWarningNeedsRecovery={manualRecoveryNeeded}
                onDismissBackupWarning={sidebarActions.dismissBackupWarning}
                isProjectMode={isProjectMode}
                activeProjectName={activeProject?.name}
                onEnterProject={sidebarActions.enterProject}
                onCreateProject={sidebarActions.createProject}
                onMoveChatToProject={sidebarActions.moveChatToProject}
                onRemoveChatFromProject={sidebarActions.removeChatFromProject}
                onConvertChatToCloud={
                  canMoveChats ? sidebarActions.convertChatToCloud : undefined
                }
                onConvertChatToLocal={
                  canMoveChats ? sidebarActions.convertChatToLocal : undefined
                }
                onSettingsClick={sidebarActions.openSettings}
                onReportBugClick={sidebarActions.openReportBug}
                onSearchClick={handleOpenSearchModal}
                pinnedChatIds={pinnedChatIds}
                onToggleFavorite={sidebarActions.toggleFavorite}
                onRemoveFavorite={sidebarActions.unpinChat}
                onOpenFavorite={sidebarActions.openFavorite}
                windowWidth={windowWidth}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </DragProvider>

      {/* Right Verifier Sidebar */}
      {isClient && (
        <VerifierSidebarLazy
          isOpen={isVerifierSidebarOpen}
          setIsOpen={handleSetVerifierSidebarOpen}
          onVerificationComplete={(success) =>
            setVerificationStatus(success ? 'verified' : 'failed')
          }
          isDarkMode={isDarkMode}
          isClient={isClient}
        />
      )}

      {/* Ask Sidebar - ephemeral, context-aware side conversation seeded from
          highlighted text. Discarded on close or on the next "Ask" click. */}
      <AskSidebar
        isOpen={isAskSidebarOpen}
        onClose={() => {
          setIsAskSidebarOpen(false)
          sidebarChat.reset()
        }}
        onQuote={(text) => {
          // Highlighting text inside the sidebar quotes back into the main
          // chat's input. The sidebar itself has no input.
          setQuote(text)
          setIsAskSidebarOpen(false)
          sidebarChat.reset()
          // Defer focus so the layout has settled after the sidebar closes.
          setTimeout(() => inputRef.current?.focus(), 0)
        }}
        state={sidebarChat}
        models={models}
        selectedModel={selectedModel}
        isDarkMode={isDarkMode}
      />

      <BunkerPanel
        isOpen={bunkerPanel.isOpen}
        onClose={bunkerPanel.close}
        steps={bunkerPanel.steps}
        attachments={bunkerPanel.attachments}
        focusStepId={bunkerPanel.focusStepId}
        focusRequest={bunkerPanel.focusRequest}
        isDarkMode={isDarkMode}
        isMobile={windowWidth < CONSTANTS.MOBILE_BREAKPOINT}
        loadOriginal={messageActions.loadOriginalFile}
        onPromoteToProject={promoteAttachment}
      />

      <ArtifactSidebar
        isOpen={isArtifactSidebarOpen}
        onClose={() => setIsArtifactSidebarOpen(false)}
        artifact={openedArtifact.artifact}
        loading={openedArtifact.loading}
        latestFailed={openedArtifact.latestFailed}
        retryLookup={openedArtifact.retryLookup}
        isDarkMode={isDarkMode}
        width={artifactSidebarWidth}
        onWidthChange={setArtifactSidebarWidth}
        isResizable={windowWidth >= CONSTANTS.MOBILE_BREAKPOINT}
        fileSave={
          canPromoteInProject &&
          !isStreaming &&
          openedArtifact.artifact?.drawing
            ? fileSave(openedArtifact.artifact.drawing)
            : undefined
        }
      />

      {hasMountedSearchModal && (
        <ChatSearchModalLazy
          isOpen={isSearchModalOpen}
          onClose={() => setIsSearchModalOpen(false)}
          chats={chats}
          projects={projects}
          searchEnabled={cloudSyncEnabled && keyReady}
          projectScoped={!!(activeProject?.id ?? initialProjectId)}
          isPremium={isPremium}
          onOpenChat={handleOpenFavorite}
          onOpenProject={(project) =>
            openProjectChat({
              projectId: project.id,
              projectName: project.name,
              createNewChat,
              enterProjectMode: handleEnterProjectMode,
            })
          }
        />
      )}

      {hasMountedReportBugModal && (
        <ReportBugModalLazy
          isOpen={isReportBugModalOpen}
          onClose={() => setIsReportBugModalOpen(false)}
          isDarkMode={isDarkMode}
          selectedModel={selectedModel}
        />
      )}

      {/* Share Modal */}
      {hasMountedShareModal && (
        <ShareModalLazy
          isOpen={isShareModalOpen}
          onClose={() => setIsShareModalOpen(false)}
          messages={currentChat.messages}
          isDarkMode={isDarkMode}
          isSidebarOpen={
            isSidebarOpen && windowWidth >= CONSTANTS.MOBILE_BREAKPOINT
          }
          isRightSidebarOpen={
            (isVerifierSidebarOpen ||
              isSettingsModalOpen ||
              isAskSidebarOpen ||
              isArtifactSidebarOpen ||
              bunkerPanel.isOpen) &&
            windowWidth >= CONSTANTS.MOBILE_BREAKPOINT
          }
          chatTitle={currentChat.title}
          chatCreatedAt={currentChat.createdAt}
          chatId={currentChat.id}
          share={isSignedIn ? thread.share : undefined}
          loadDocumentText={thread.documentText}
        />
      )}

      {/* Prompt Library Modal. Also mounted (closed) alongside Settings so its
          lazy chunk is already loaded when Settings hands off to it; otherwise
          the overlay drops for a frame while the chunk resolves. */}
      {(hasMountedPromptLibrary || hasMountedSettingsModal) && (
        <PromptLibraryModalLazy
          isOpen={isPromptLibraryModalOpen}
          onClose={handleClosePromptLibrary}
          activePresetId={activePresetId}
          onSelectPreset={handleSetActivePreset}
          models={models}
          isSidebarOpen={
            isSidebarOpen && windowWidth >= CONSTANTS.MOBILE_BREAKPOINT
          }
          isRightSidebarOpen={
            (isVerifierSidebarOpen ||
              isSettingsModalOpen ||
              isAskSidebarOpen ||
              isArtifactSidebarOpen ||
              bunkerPanel.isOpen) &&
            windowWidth >= CONSTANTS.MOBILE_BREAKPOINT
          }
        />
      )}

      {/* Settings Modal */}
      {hasMountedSettingsModal && (
        <SettingsModalLazy
          isOpen={isSettingsModalOpen}
          setIsOpen={setIsSettingsModalOpen}
          isDarkMode={isDarkMode}
          themeMode={themeMode}
          setThemeMode={setThemeMode}
          isClient={isClient}
          onOpenPromptLibrary={handleOpenPromptLibrary}
          onCloudSyncSetupClick={
            isSignedIn ? handleOpenCloudSyncSetup : undefined
          }
          onChatsUpdated={reloadChats}
          onDeleteAllChats={thread.removeAll}
          onAllChatsDeleted={() => createNewChat()}
          onAllProjectsDeleted={() => {
            // Only a chat in a project closes with the projects.
            if (!activeProject && !loadingProject && !currentChat.projectId)
              return
            exitProjectMode()
            thread.newChat()
            void router.replace('/')
          }}
          isSignedIn={isSignedIn}
          isPremium={isPremium}
          voicePreferences={
            isPremium && session.features[VOICE_FEATURE] && voice.selection
              ? { selection: voice.selection, onChange: voice.choose }
              : undefined
          }
          encryptionKey={encryptionKey}
          passkeyActive={passkeyActive}
          passkeySetupAvailable={passkeySetupAvailable}
          passkeyAddDeviceAvailable={passkeyAddDeviceAvailable}
          onSetupPasskey={setupPasskeyOrAskForKey}
          onAddPasskeyToThisDevice={addPasskeyToThisDevice}
          onRefreshBundleState={refreshBundleState}
          initialTab={settingsInitialTab}
          chats={chats}
        />
      )}

      {/* Outside the main area so it keeps announcing while the mobile
          sidebar makes that area inert. */}
      {!voice.active && (
        <ChatAnnouncer
          messages={currentChat.messages}
          isStreaming={isStreaming && !thread.compacting}
          isWaitingForResponse={isWaitingForResponse}
        />
      )}

      {/* Main Chat Area - Modified for sliding effect */}
      <div
        inert={isSidebarCoveringChat}
        className={cn(
          'absolute overflow-hidden @container/conversation',
          CONSTANTS.SIDEBAR_LAYOUT_TRANSITION_CLASS_NAME,
        )}
        style={{
          right: `${chatRightOffsetPx}px`,
          bottom: 0,
          left: chatLeftOffsetPx ? `${chatLeftOffsetPx}px` : '0',
          top: 0,
        }}
      >
        {(isProjectMode && activeProject) || loadingProject ? (
          <ProjectModeIndicator
            projectName={activeProject?.name || loadingProject?.name || ''}
            color={activeProject?.color}
          />
        ) : null}
        <div
          className={cn(
            'relative flex h-full flex-col transition-colors',
            isTemporaryMode
              ? 'bg-primary/15 p-2'
              : 'bg-surface-chat-background',
          )}
        >
          <div
            className={cn(
              'chat-conversation relative flex h-full flex-col',
              isTemporaryMode
                ? 'overflow-hidden rounded-lg bg-surface-chat-background'
                : '',
            )}
          >
            {showEmptyChatGrid && <GridTexture tinted={isTemporaryMode} />}
            {/* Rate Limit Banner (desktop) — on mobile this renders as a
                floating pill above the chat input instead. */}
            {!hasVisibleChatHeader && quotaNotice('hidden md:flex')}

            {hasVisibleChatHeader && (
              <ChatHeader
                chat={currentChat}
                isStreaming={isStreaming}
                isLoading={showChatLoading}
                isUnavailable={!!historyProblem}
                isSynced={thread.synced}
                onRename={
                  canRename
                    ? (title) => updateChatTitle(currentChat.id, title)
                    : undefined
                }
                actions={topControls}
                leadingAction={sidebarToggle}
                notice={quotaNotice('w-auto px-0')}
                className="relative z-30"
              />
            )}

            {/* Messages Area */}
            <QuoteSelectionPopover
              enabled={
                showChatHeader && !isSettingsModalOpen && !currentChatIsFlagged
              }
              containerRef={scrollContainerRef}
              onQuote={(text) => {
                setQuote(text)
                inputRef.current?.focus()
              }}
              onAsk={(text) => {
                setIsVerifierSidebarOpen(false)
                setIsSettingsModalOpen(false)
                setIsArtifactSidebarOpen(false)
                bunkerPanel.close()
                if (
                  windowWidth < CONSTANTS.SINGLE_SIDEBAR_BREAKPOINT &&
                  isSidebarOpen
                ) {
                  setIsSidebarOpen(false)
                }
                setIsAskSidebarOpen(true)
                // The chat service reads the current conversation as context
                // for the highlighted snippet; only the quote and assistant
                // reply are shown in the sidebar UI.
                sidebarChat.askQuote(text)
              }}
            />
            <div className="relative flex min-h-0 flex-1">
              <AnimatePresence>{isForking && <ForkOverlay />}</AnimatePresence>
              <div
                ref={scrollContainerRef}
                onScroll={handleScroll}
                data-scroll-container="main"
                role="main"
                aria-label="Conversation"
                className={cn(
                  'relative z-0 flex-1 overflow-y-auto',
                  showEmptyChatGrid
                    ? 'bg-transparent'
                    : 'bg-surface-chat-background',
                )}
                style={
                  {
                    paddingBottom:
                      inputAreaHeight > 0
                        ? inputAreaHeight + CONSTANTS.CHAT_INPUT_BOTTOM_GAP_PX
                        : 0,
                    '--input-area-height': `${inputAreaHeight}px`,
                  } as React.CSSProperties
                }
              >
                <div className="flex min-h-full min-w-0 flex-1 [container-type:inline-size]">
                  {historyProblem ? (
                    <ChatHistoryStatus
                      problem={historyProblem}
                      path={router.asPath}
                      local={thread.local}
                      onRetry={() => {
                        if (!profileReady)
                          void api.refresh().catch(thread.report)
                        else void thread.retryOpen()?.catch(thread.report)
                      }}
                      onUnlock={handleOpenCloudSyncSetup}
                      onNewChat={() => createNewChat()}
                    />
                  ) : isChatHydrating ? (
                    <div
                      className="flex min-h-full flex-1 items-center justify-center text-content-secondary"
                      role="status"
                      aria-label="Loading chat history"
                    >
                      <PiSpinner className="h-6 w-6 animate-spin" />
                    </div>
                  ) : (
                    <BunkerPanelProvider value={bunkerPanel.context}>
                      <ChatMessages
                        messages={printed.messages}
                        compactions={thread.compactions}
                        isDarkMode={isDarkMode}
                        chatId={currentChat.id}
                        isWaitingForResponse={isWaitingForResponse}
                        isStreamingResponse={
                          (isReplyStreaming && !thread.compacting) ||
                          printed.printing
                        }
                        activeArtifactToolCallId={
                          isArtifactSidebarOpen
                            ? activeArtifactToolCallId
                            : null
                        }
                        readOnly={currentChatIsFlagged}
                        isPremium={showPremiumComposerControls}
                        models={models}
                        onSubmit={handleSubmit}
                        input={input}
                        setInput={setInput}
                        loadingState={loadingState}
                        retryInfo={retryInfo}
                        cancelGeneration={cancelGenerationAndResumeQueue}
                        inputRef={inputRef}
                        handleInputFocus={handleInputFocusWithRateLimitCheck}
                        handleDocumentUpload={handleFileUpload}
                        processedDocuments={processedDocuments}
                        removeDocument={removeDocument}
                        selectedModel={selectedModel}
                        handleModelSelect={handleModelSelect}
                        expandedLabel={expandedLabel}
                        handleLabelClick={handleLabelClick}
                        onEditMessage={messageActions.editMessage}
                        onRegenerateMessage={messageActions.regenerateMessage}
                        onDeleteMessage={
                          canChangeShownMessages &&
                          currentChat.messages.length > 1
                            ? messageActions.deleteMessage
                            : undefined
                        }
                        onEditAssistantMessage={
                          canChangeShownMessages
                            ? messageActions.editAssistantMessage
                            : undefined
                        }
                        onContinueAssistantMessage={
                          messageActions.continueAssistantMessage
                        }
                        onForkMessage={
                          canFork && !isStreaming && !isForking
                            ? messageActions.forkMessage
                            : undefined
                        }
                        onRetryToolCall={messageActions.retryToolCall}
                        loadImage={messageActions.loadImage}
                        loadDocumentText={messageActions.loadDocumentText}
                        loadOriginalFile={messageActions.loadOriginalFile}
                        promoteAttachment={promoteAttachment}
                        speak={voice.active ? undefined : messageActions.speak}
                        questions={questionAnswering}
                        approvals={connectorApprovals}
                        artifactVersions={artifactVersions}
                        imagesUnsaved={
                          storageScope === 'tab' && !isTemporaryMode
                        }
                        earlierMessageCount={Math.max(
                          0,
                          (currentChat.messageCount ?? 0) -
                            currentChat.messages.length,
                        )}
                        loadEarlierMessages={
                          thread.hasOlder ? loadEarlierMessages : undefined
                        }
                        showScrollButton={showScrollButton}
                        webSearchEnabled={effectiveWebSearchEnabled}
                        onWebSearchToggle={
                          webSearchAvailable ? handleWebSearchToggle : undefined
                        }
                        researchEnabled={researchEnabled}
                        researchAvailable={researchAvailable}
                        onResearchToggle={
                          researchOffered ? handleResearchToggle : undefined
                        }
                        connectors={composerConnectors}
                        voice={composerVoice}
                        reasoningEffort={reasoningEffort}
                        setReasoningEffort={setReasoningEffort}
                        thinkingEnabled={thinkingEnabled}
                        setThinkingEnabled={setThinkingEnabled}
                        autoIntelligence={autoIntelligence}
                        setAutoIntelligence={setAutoIntelligence}
                        isTemporaryMode={isTemporaryMode}
                        activePromptPreset={activePreset}
                        promptPresets={allPresets}
                        onOpenPromptLibrary={handleOpenPromptLibrary}
                        onSelectPromptPreset={handleSetActivePreset}
                        suggestedQuestions={suggestedQuestions}
                        onAskSuggestedQuestion={composerActions.askQuestion}
                        hasDraft={hasDraft}
                        composerNotice={
                          <>
                            {windowWidth >= CONSTANTS.MOBILE_BREAKPOINT &&
                              cloudSyncPrompt}
                            {showKeyErrorOnWelcome && streamErrorBanner}
                            {messageQueue}
                            {windowWidth >= CONSTANTS.MOBILE_BREAKPOINT &&
                              creditPrompt}
                          </>
                        }
                        uploadError={uploadError}
                        onDismissUploadError={dismissUploadError}
                        quote={quote}
                        onClearQuote={() => setQuote(null)}
                      />
                    </BunkerPanelProvider>
                  )}
                </div>
              </div>
            </div>

            {/* Input Form - Show on mobile always, on desktop for conversations and while they load */}
            {isClient &&
              (windowWidth < CONSTANTS.MOBILE_BREAKPOINT || showChatHeader) && (
                <fieldset
                  ref={inputAreaRef}
                  data-chat-input-area
                  disabled={isChatHydrating || !!historyProblem}
                  aria-busy={isForking || showChatLoading || undefined}
                  className={cn(
                    'pointer-events-none absolute inset-x-0 bottom-0 isolate z-20 min-w-0 px-4 pb-4',
                    voice.active && 'pt-10',
                    // The fork overlay only covers the transcript; the
                    // composer lives in this sibling layer, so it goes
                    // inert here or a send could race the fork.
                    isForking &&
                      '[&_.pointer-events-auto]:pointer-events-none [&_.pointer-events-auto]:opacity-50',
                  )}
                  style={{
                    minHeight: '80px',
                    paddingBottom:
                      'var(--app-input-padding-bottom, max(1rem, env(safe-area-inset-bottom, 0px)))',
                  }}
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 z-0"
                    style={{
                      top: `-${CONSTANTS.CHAT_INPUT_FADE_HEIGHT_PX}px`,
                      background: `linear-gradient(to bottom, hsl(var(--surface-chat-background) / 0) 0%, hsl(var(--surface-chat-background)) ${CONSTANTS.CHAT_INPUT_FADE_SOLID_AT_PX}px)`,
                    }}
                  />
                  {/* Scroll button - absolutely positioned above the input, and
                      placed before it so focus order matches what is on screen. */}
                  {showScrollButton && currentChat.messages.length > 0 && (
                    <div className="pointer-events-auto absolute -top-[50px] left-1/2 z-10 -translate-x-1/2">
                      <button
                        onClick={() => scrollToLastMessage()}
                        className="flex h-10 w-10 items-center justify-center rounded-full border border-border-subtle bg-surface-sidebar-button shadow-md transition-colors hover:bg-surface-sidebar-button-hover"
                        aria-label="Scroll to latest message"
                      >
                        <TfArrowDownAnimated
                          className="h-4 w-4 text-content-secondary"
                          aria-hidden="true"
                        />
                      </button>
                    </div>
                  )}
                  <div className="pointer-events-auto relative z-10 mx-auto max-w-3xl px-1 @3xl/conversation:px-8">
                    <SafeguardFlagBanner
                      flagged={currentChatIsFlagged}
                      isDarkMode={isDarkMode}
                      onOpenSettings={
                        isSignedIn ? handleOpenSafeguardsSettings : undefined
                      }
                    />
                  </div>
                  {currentChatIsFlagged ? null : (
                    <form
                      onSubmit={handleSubmit}
                      className="pointer-events-auto relative z-10 mx-auto max-w-3xl px-1 @3xl/conversation:px-8"
                    >
                      {quotaNotice(
                        'mb-2 flex @3xl/conversation:hidden',
                        'rounded-full border',
                      )}
                      {streamErrorBanner}
                      {cloudSyncPrompt}
                      {isCompacting ? (
                        <CompactionStatus />
                      ) : (
                        compacted && (
                          <CompactedNotice
                            messageCount={compacted.messageCount}
                            onShow={showCompaction}
                            onDismiss={thread.dismissCompacted}
                          />
                        )
                      )}
                      {thread.activeTimer && (
                        <TimerBanner
                          timer={thread.activeTimer}
                          onCancel={thread.cancelTimer}
                        />
                      )}
                      {messageQueue}
                      {creditPrompt}
                      <ChatInput
                        key={isChatHydrating ? 'loading' : 'ready'}
                        chatId={currentChat.id}
                        input={input}
                        setInput={setInput}
                        handleSubmit={composerActions.submit}
                        loadingState={loadingState}
                        cancelGeneration={composerActions.cancelGeneration}
                        inputRef={inputRef}
                        handleInputFocus={composerActions.focusInput}
                        inputMinHeight={inputMinHeight}
                        isDarkMode={isDarkMode}
                        handleDocumentUpload={composerActions.uploadFile}
                        processedDocuments={processedDocuments}
                        removeDocument={composerActions.removeDocument}
                        uploadError={uploadError}
                        onDismissUploadError={dismissUploadError}
                        isPremium={showPremiumComposerControls}
                        contextUsage={contextUsage}
                        canCompact={thread.canCompact && !generationBlocked}
                        compacting={thread.compacting}
                        onCompact={composerActions.compact}
                        quote={quote}
                        onClearQuote={composerActions.clearQuote}
                        isTemporaryMode={isTemporaryMode}
                        activePromptPreset={activePreset}
                        promptPresets={allPresets}
                        onOpenPromptLibrary={composerActions.openPromptLibrary}
                        onSelectPromptPreset={
                          composerActions.selectPromptPreset
                        }
                        mobileHeader={composerHeader}
                        banner={notifyBanner}
                        hideTabs={notifyBannerState !== 'hidden'}
                        hasMessages={showChatHeader}
                        modelSelectorButton={modelSelectorButton}
                        webSearchEnabled={effectiveWebSearchEnabled}
                        onWebSearchToggle={
                          webSearchAvailable
                            ? composerActions.toggleWebSearch
                            : undefined
                        }
                        researchEnabled={researchEnabled}
                        researchAvailable={researchAvailable}
                        onResearchToggle={
                          researchOffered
                            ? composerActions.toggleResearch
                            : undefined
                        }
                        onSteerResearch={
                          thread.canSteerResearch && !generationBlocked
                            ? composerActions.steerResearch
                            : undefined
                        }
                        isSteering={isSteering}
                        steerError={activeSteerError}
                        onDismissSteerError={dismissSteerError}
                        connectors={composerConnectors}
                        voice={composerVoice}
                      />
                    </form>
                  )}
                </fieldset>
              )}
          </div>
        </div>
      </div>

      {/* Cloud Sync Setup Modal - manually triggered from settings */}
      {showCloudSyncSetupModal && (
        <CloudSyncSetupModal
          isOpen={showCloudSyncSetupModal}
          onClose={closeCloudSyncSetup}
          onSetupComplete={async (key: string, mode, startFresh) => {
            try {
              await handleKeyChanged(key, { mode, startFresh })
              if (mode === 'explicitStartFresh') {
                void backupStartFreshKeyWithPasskey()
              }
              return { ok: true }
            } catch (error) {
              return { ok: false, reason: classifyCloudKeySetupError(error) }
            }
          }}
          readStartFreshConfirmation={readStartFreshConfirmation}
          isDarkMode={isDarkMode}
          passkeyRecoveryNeeded={passkeyRecoveryNeeded}
          manualRecoveryNeeded={manualRecoveryNeeded}
          resetElsewhere={cloudSyncReset}
          passkeyRecoveryFailure={passkeyRecoveryFailure}
          isContinuePending={isCloudSyncRoutePending}
          onRetryCheck={
            cloudSyncCheckFailed ? handleOpenCloudSyncSetup : undefined
          }
          onSetupWithPasskey={
            passkeyFirstTimePromptAvailable
              ? async () => {
                  setIsFirstTimePasskeySetupBusy(true)
                  try {
                    return await setupFirstTimePasskey()
                  } finally {
                    setIsFirstTimePasskeySetupBusy(false)
                  }
                }
              : undefined
          }
          isPasskeySetupBusy={isFirstTimePasskeySetupBusy}
          onRecoverWithPasskey={async () => {
            const key = await recoverWithPasskey()
            if (!key) return false
            try {
              await handleKeyChanged(key, { mode: 'recoverExisting' })
            } catch {
              return false
            }
            return true
          }}
          onSetupNewKey={async (startFresh) => {
            const key = await setupNewKeySplit(startFresh)
            if (!key) return null
            try {
              await handleKeyChanged(key, {
                mode: 'explicitStartFresh',
                startFresh,
              })
            } catch (error) {
              // The setup asks again over the key another device set.
              if (error instanceof KeyChangedElsewhereError) throw error
              return null
            }
            return key
          }}
        />
      )}

      {/* Add to Project Context Modal */}
      <AddToProjectContextModal
        isOpen={showAddToProjectModal}
        onClose={() => {
          setPendingProjectUpload(null)
          setShowAddToProjectModal(false)
        }}
        onConfirm={handleAddToProjectConfirm}
        fileName={
          pendingProjectUpload?.files.length === 1
            ? pendingProjectUpload.files[0].name
            : `${pendingProjectUpload?.files.length ?? 0} files`
        }
        projectName={activeProject?.name ?? ''}
        isDarkMode={isDarkMode}
      />

      <AnimatePresence>
        {showOnboarding && (
          <OnboardingView
            key={user?.id}
            onComplete={() => {
              dismissOnboarding()
              // The account records completion too, so the profile failing
              // to save it, as while the key is refused, is only logged.
              void api
                .updateProfile({ hasSeenOnboarding: true })
                .catch((cause) =>
                  logError('Failed to save onboarding completion', cause, {
                    component: 'ChatInterface',
                    action: 'completeOnboarding',
                  }),
                )
            }}
          />
        )}
      </AnimatePresence>

      {announceBunker && (
        <BunkerAnnouncementModal
          key={user.id}
          api={api}
          user={user}
          leftOffsetPx={chatLeftOffsetPx}
          rightOffsetPx={chatRightOffsetPx}
          onDismiss={() => setDismissedBunkerAnnouncementApi(api)}
        />
      )}

      <SubscribePromptModal
        isOpen={isSubscribePromptOpen}
        onClose={handleCloseSubscribePrompt}
        isSignedIn={!!isSignedIn}
      />
    </div>
  )

  // Prepare the welcome screen while the lock closes. Activity defers focus
  // and the privacy and verification animations until the UI is visible.
  return (
    <>
      {logoPhase !== 'done' && loadingScreen}
      <Activity mode={chatVisible ? 'visible' : 'hidden'}>{chatShell}</Activity>
    </>
  )
}
