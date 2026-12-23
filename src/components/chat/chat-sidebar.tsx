import { projectsByActivity } from '@/components/project/project-activity'
import { PAGINATION } from '@/config'
import {
  UI_EXPAND_PROJECTS_ON_MOUNT,
  UI_SIDEBAR_ACTIVE_TAB,
  UI_SIDEBAR_CHAT_HISTORY_EXPANDED,
  UI_SIDEBAR_EXPAND_SECTION,
  UI_SIDEBAR_FAVORITES_EXPANDED,
  UI_SIDEBAR_PROJECTS_EXPANDED,
  USER_PREFS_NATIVE_APP_DISMISSED,
} from '@/constants/storage-keys'
import { useProjects } from '@/hooks/use-projects'
import { useUpgradeToPro } from '@/hooks/use-upgrade-to-pro'
import { useChatOrder } from '@/services/harness/chat-order'
import { useLocalChatsSetting } from '@/services/harness/storage-mode'
import { chatStorageScope } from '@/services/storage/indexed-db'
import {
  hasUserSetLocalOnlyPreference,
  isLocalOnlyModeEnabled,
  setLocalOnlyModeEnabled,
} from '@/utils/cloud-sync-settings'
import { postAuthRedirectTarget } from '@/utils/redirect-url'
import { useAuth, useUser } from '@clerk/react'
import {
  TfBoxX,
  TfDocumentWithCode,
  TfFloppyDisk,
  TfFolderPlus,
  TfMagnifyingGlass,
  TfSetting,
  TfSparkle,
  TfWarning,
} from '@tinfoilsh/tinfoil-icons'
import {
  TfChat2Animated,
  TfChevronDownAnimated,
  TfChevronRightAnimated,
  TfCloudFaceAnimated,
  TfFolderAnimated,
  TfLockLockedAnimated,
  TfMicrophoneAnimated,
  TfSidebarCloseAnimated,
  TfSidebarOpenAnimated,
  TfThumbtackAnimated,
  TfWriting2Animated,
} from '@tinfoilsh/tinfoil-icons/animated'
import { AnimatePresence, motion } from 'framer-motion'
import { useRouter } from 'next/router'
import { PiSpinner } from 'react-icons/pi'
import { ArtifactsModal } from './artifacts-modal'
import { ChatList, type ChatItemData } from './chat-list'
import { updatedLabel } from './chat-list-utils'
import { ChatOrderMenu } from './chat-order-menu'
import { CONSTANTS } from './constants'
import { useDrag } from './drag-context'
import { consumeFavoriteDrop } from './favorite-drag'
import { isResolvedFavoriteChat } from './favorite-view'
import type { SettingsTab } from './settings-modal'
import { SidebarAccountMenu } from './sidebar-account-menu'
import { getSidebarUpsellVariant } from './sidebar-upsell-state'
import { useFavoriteDropTarget } from './use-favorite-drop-target'

import { useProject } from '@/components/project/project-context'
import { cn } from '@/components/ui/utils'
import {
  getProjectColor,
  PROJECT_COLOR_SIDEBAR_TINT_OPACITY,
  projectColorTintLayer,
} from '@/constants/project-colors'
import { useHarness } from '@/services/harness/provider'

import { logError } from '@/utils/error-handling'
import {
  getChatPath,
  getNewChatPath,
  isPlainPrimaryClick,
} from '@/utils/navigation'
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Link } from '../link'
import { Logo } from '../logo'
import { SIDEBAR_PANEL_ID, SidebarPanel, SidebarRail } from './sidebar-layout'
import { revealSidebarSection } from './sidebar-scroll'
import type { Chat } from './types'

const FAVORITES_PANEL_ID = 'sidebar-favorites-panel'
const ENCRYPTION_NOTE_ID = 'sidebar-encryption-note'
const STORAGE_TAB_CLASS_NAME =
  'flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors'
const STORAGE_TAB_ACTIVE_CLASS_NAME =
  'border-highlight bg-primary text-primary-foreground hover:bg-primary-hover'
const STORAGE_TAB_INACTIVE_CLASS_NAME =
  'border-border-subtle bg-surface-chat-background text-content-secondary hover:border-border-strong hover:text-content-primary'
const STORAGE_TAB_DROP_TARGET_CLASS_NAME = 'border-ring ring-2 ring-ring/30'
const SIDEBAR_CTA_CLASS_NAME =
  'block w-full rounded-md bg-primary px-4 py-2 text-center text-sm font-medium text-primary-foreground transition-all hover:bg-primary-hover'

// Utility function to detect iOS devices
function isIOSDevice() {
  if (typeof navigator === 'undefined') return false
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
}

type ChatSidebarProps = {
  hasMore?: boolean
  isLoadingChats?: boolean
  chatListError?: string | null
  onRetryChats?: () => void
  // The chats this device keeps could not be read.
  localChatListError?: string | null
  onRetryLocalChats?: () => void
  // Unlocks the content key, which the synced chats wait for.
  onUnlockChats?: () => void
  onLoadMore?: () => Promise<void>
  isOpen: boolean
  setIsOpen: (isOpen: boolean) => void
  chats: Chat[]
  // The open chat, by the fields the sidebar reads, so its messages
  // streaming in do not render the sidebar again.
  currentChatId?: string
  currentChatIsBlank?: boolean
  currentChatIsLocalOnly?: boolean
  currentChatIsTemporary?: boolean
  isDarkMode: boolean
  pixelateSidebarChatTitles: boolean
  createNewChat: (isLocalOnly?: boolean, fromUserAction?: boolean) => void
  handleChatSelect: (chatId: string) => void
  updateChatTitle: (chatId: string, newTitle: string) => void
  deleteChat: (chatId: string) => void
  isClient: boolean
  isPremium?: boolean
  isSubscriptionLoading?: boolean
  onCloudSyncSetupClick?: () => void
  onSetupPasskey?: () => Promise<boolean>
  passkeySetupAvailable?: boolean
  backupWarningVisible?: boolean
  /**
   * True when remote encrypted data exists but this device can't decrypt it
   * (no local key, no usable passkey). Switches the warning copy from
   * "not being backed up" to "can't access existing backup".
   */
  backupWarningNeedsRecovery?: boolean
  onDismissBackupWarning?: () => void
  isProjectMode?: boolean
  activeProjectName?: string
  onEnterProject?: (projectId: string, projectName?: string) => Promise<void>
  onCreateProject?: () => Promise<void>
  onMoveChatToProject?: (chatId: string, projectId: string) => Promise<void>
  onRemoveChatFromProject?: (chatId: string) => Promise<void>
  onConvertChatToCloud?: (chatId: string) => Promise<boolean>
  onConvertChatToLocal?: (chatId: string) => Promise<void>
  onSettingsClick?: (tab?: SettingsTab) => void
  onReportBugClick?: () => void
  onSearchClick?: () => void
  pinnedChatIds?: readonly string[]
  onToggleFavorite?: (chat: ChatItemData) => void | Promise<void>
  onRemoveFavorite?: (chatId: string) => void
  onOpenFavorite?: (chat: ChatItemData) => void | Promise<void>
  windowWidth: number
}

const MOBILE_BREAKPOINT = 1024 // Same as in chat-interface.tsx

type SidebarSection = 'favorites' | 'projects' | 'chats'

export const ChatSidebar = memo(function ChatSidebar({
  hasMore: hasMoreRemote = false,
  isLoadingChats = false,
  chatListError,
  onRetryChats,
  localChatListError,
  onRetryLocalChats,
  onUnlockChats,
  onLoadMore,
  isOpen,
  setIsOpen,
  chats,
  currentChatId,
  currentChatIsBlank,
  currentChatIsLocalOnly,
  currentChatIsTemporary,
  isDarkMode,
  pixelateSidebarChatTitles,
  createNewChat,
  handleChatSelect,
  updateChatTitle,
  deleteChat,
  isClient,
  isPremium = true,
  isSubscriptionLoading = false,
  onCloudSyncSetupClick,
  onSetupPasskey,
  passkeySetupAvailable,
  backupWarningVisible = false,
  backupWarningNeedsRecovery = false,
  onDismissBackupWarning,
  isProjectMode,
  activeProjectName,
  onEnterProject,
  onCreateProject,
  onMoveChatToProject,
  onRemoveChatFromProject,
  onConvertChatToCloud,
  onConvertChatToLocal: moveToLocal,
  onSettingsClick,
  onReportBugClick,
  onSearchClick,
  pinnedChatIds = [],
  onToggleFavorite,
  onRemoveFavorite,
  onOpenFavorite,
  windowWidth,
}: ChatSidebarProps) {
  const router = useRouter()
  const authRedirectUrl = postAuthRedirectTarget(router.asPath)
  const [isInitialLoad, setIsInitialLoad] = useState(true)
  const [isProjectsExpanded, setIsProjectsExpanded] = useState(() => {
    if (typeof window !== 'undefined') {
      const shouldExpand = sessionStorage.getItem(UI_EXPAND_PROJECTS_ON_MOUNT)
      if (shouldExpand === 'true') {
        sessionStorage.removeItem(UI_EXPAND_PROJECTS_ON_MOUNT)
        return true
      }
      const expandSection = sessionStorage.getItem(UI_SIDEBAR_EXPAND_SECTION)
      if (expandSection === 'projects') {
        return true
      }
      const stored = sessionStorage.getItem(UI_SIDEBAR_PROJECTS_EXPANDED)
      if (stored !== null) {
        return stored === 'true'
      }
    }
    return false
  })
  const [isCreatingProject, setIsCreatingProject] = useState(false)
  const [isFavoritesExpanded, setIsFavoritesExpanded] = useState(false)
  const hasLoadedFavoritesExpandedRef = useRef(false)
  const [isChatHistoryExpanded, setIsChatHistoryExpanded] = useState(() => {
    if (typeof window !== 'undefined') {
      const stored = sessionStorage.getItem(UI_SIDEBAR_CHAT_HISTORY_EXPANDED)
      if (stored !== null) {
        return stored === 'true'
      }
    }
    return true
  })
  const sidebarScrollRef = useRef<HTMLDivElement>(null)
  const favoritesSectionRef = useRef<HTMLElement>(null)
  const projectsStartRef = useRef<HTMLDivElement>(null)
  const projectsHeaderRef = useRef<HTMLDivElement>(null)
  const projectsPanelRef = useRef<HTMLDivElement>(null)
  const chatsSectionRef = useRef<HTMLDivElement>(null)
  // The section last asked for, shown once the sidebar has laid it out, and
  // the one still growing open, shown again once it has its full height.
  const [sectionToReveal, setSectionToReveal] = useState<{
    section: SidebarSection
  } | null>(null)
  const growingSectionRef = useRef<SidebarSection | null>(null)
  // Hides the sidebar scrollbar while a section expand/collapse animates;
  // the scroll height changes every frame and the scrollbar would flicker.
  const [hideScrollbarDuringAnimation, setHideScrollbarDuringAnimation] =
    useState(false)
  const scrollbarHideTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  )
  const [isIOS, setIsIOS] = useState(false)
  const [nativeAppDismissed, setNativeAppDismissed] = useState(false)
  const {
    startUpgrade: handleUpgradeToPro,
    upgradeLoading,
    upgradeError,
  } = useUpgradeToPro()
  // Without cloud sync every chat stays on this device. With it, "Enable
  // local chats" adds a Local tab whose new chats stay on this device.
  const { keyLocked, keyReady, cloud: cloudSyncEnabled, session } = useHarness()
  // The harness lists the artifacts of the chats it stores, which the
  // content key opens.
  const artifactsAvailable =
    session?.features.artifacts === true && cloudSyncEnabled && keyReady
  const [isArtifactsOpen, setIsArtifactsOpen] = useState(false)
  const { order: chatOrder, offered: chatOrderOffered } = useChatOrder()
  const settingsAttentionId = useId()
  const { isLoaded: isAuthLoaded, isSignedIn } = useAuth()
  const localOnlyModeEnabled = useLocalChatsSetting()
  const showStorageTabs = cloudSyncEnabled && localOnlyModeEnabled
  const onConvertChatToLocal = showStorageTabs ? moveToLocal : undefined
  const [activeTab, setActiveTab] = useState<'cloud' | 'local'>(() => {
    if (currentChatIsBlank && currentChatIsLocalOnly) {
      return 'local'
    }
    if (typeof window !== 'undefined') {
      const stored = sessionStorage.getItem(UI_SIDEBAR_ACTIVE_TAB)
      if (stored === 'local' && isLocalOnlyModeEnabled()) {
        return 'local'
      }
    }
    return 'cloud'
  })
  const showLocalTab = showStorageTabs && activeTab === 'local'
  const upsellVariant = getSidebarUpsellVariant({
    isAuthLoaded,
    isSignedIn,
    isSubscriptionLoading,
    isPremium,
  })
  // Favorites are an account's, kept with its chats: in the cloud, and on
  // this device for the chats it keeps.
  const favoritesAvailable = Boolean(isSignedIn)
  const { user } = useUser()

  const {
    draggingChatId,
    draggingChatFromProjectId,
    draggingChatSource,
    dropTargetProjectId,
    dropTargetTab,
    isDropTargetChatHistory,
    setDraggingChat,
    setDropTargetProject,
    setDropTargetTab,
    setDropTargetChatHistory,
    clearDragState,
  } = useDrag()

  const [isDropTargetChatList, setIsDropTargetChatList] = useState(false)
  const [isDropTargetProjectsHeader, setIsDropTargetProjectsHeader] =
    useState(false)
  const projectHoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  )

  const [isMac, setIsMac] = useState(false)
  useEffect(() => {
    setIsMac(/Mac|iPod|iPhone|iPad/.test(navigator.platform))
  }, [])
  const modKey = isMac ? '⌘' : 'Ctrl+'
  const newChatHref = getNewChatPath({ isLocalOnly: showLocalTab })
  // With cloud sync, a blank chat kept on the device is not the New chat the
  // sidebar offers once local chats are turned off.
  const isCurrentNewChat =
    currentChatIsBlank &&
    !currentChatIsTemporary &&
    (!cloudSyncEnabled || Boolean(currentChatIsLocalOnly) === showLocalTab)

  const {
    projects,
    loading: projectsLoading,
    refresh: refreshProjects,
  } = useProjects({
    autoLoad: cloudSyncEnabled && isPremium && !keyLocked,
  })

  const listedProjects = useMemo(
    () => projectsByActivity(projects, chats),
    [projects, chats],
  )

  const { activeProject } = useProject()

  const sidebarTintColor = getProjectColor(activeProject?.color)
  const sidebarTintStyle = sidebarTintColor
    ? {
        backgroundImage: projectColorTintLayer(
          sidebarTintColor,
          PROJECT_COLOR_SIDEBAR_TINT_OPACITY,
        ),
      }
    : undefined

  // Subtle background applied to expanded section panels so they read as
  // distinct drawers against the sidebar surface.
  // Opaque so pinned panels hide content scrolling beneath them.
  const expandedPanelClass = 'bg-surface-sidebar-panel'

  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [hasAttemptedLoadMore, setHasAttemptedLoadMore] = useState(false)
  const [visibleCloudChatCount, setVisibleCloudChatCount] = useState<number>(
    PAGINATION.CHATS_PER_PAGE,
  )

  // Persist active tab selection to sessionStorage
  useEffect(() => {
    sessionStorage.setItem(UI_SIDEBAR_ACTIVE_TAB, activeTab)
  }, [activeTab])

  useEffect(() => {
    if (!localOnlyModeEnabled && activeTab === 'local') setActiveTab('cloud')
  }, [localOnlyModeEnabled, activeTab])

  // Auto-enable local-only mode if user has existing local chats and hasn't
  // explicitly set the preference (matches iOS ChatViewModel behavior)
  useEffect(() => {
    if (!cloudSyncEnabled || hasUserSetLocalOnlyPreference()) return
    if (chats.some((chat) => chat.isLocalOnly && !chat.isBlankChat)) {
      setLocalOnlyModeEnabled(true)
    }
  }, [cloudSyncEnabled, chats])

  // Update blank chat's isLocalOnly when active tab changes. Only a blank
  // chat switches, so a selected chat is never interrupted, and temporary
  // chats keep their mode.
  useEffect(() => {
    if (!showStorageTabs) return
    if (
      currentChatIsBlank &&
      !currentChatIsTemporary &&
      Boolean(currentChatIsLocalOnly) !== showLocalTab
    ) {
      createNewChat(showLocalTab, false)
    }
  }, [
    showStorageTabs,
    showLocalTab,
    createNewChat,
    currentChatIsBlank,
    currentChatIsLocalOnly,
    currentChatIsTemporary,
  ])

  // Persist projects expanded state to sessionStorage
  useEffect(() => {
    sessionStorage.setItem(
      UI_SIDEBAR_PROJECTS_EXPANDED,
      isProjectsExpanded ? 'true' : 'false',
    )
  }, [isProjectsExpanded])

  // Persist chat history expanded state to sessionStorage
  useEffect(() => {
    sessionStorage.setItem(
      UI_SIDEBAR_CHAT_HISTORY_EXPANDED,
      isChatHistoryExpanded ? 'true' : 'false',
    )
  }, [isChatHistoryExpanded])

  useEffect(() => {
    if (!hasLoadedFavoritesExpandedRef.current) {
      hasLoadedFavoritesExpandedRef.current = true
      setIsFavoritesExpanded(
        sessionStorage.getItem(UI_SIDEBAR_FAVORITES_EXPANDED) === 'true',
      )
      return
    }
    sessionStorage.setItem(
      UI_SIDEBAR_FAVORITES_EXPANDED,
      isFavoritesExpanded ? 'true' : 'false',
    )
  }, [isFavoritesExpanded])

  useEffect(() => {
    if (isAuthLoaded && !favoritesAvailable && isFavoritesExpanded) {
      setIsFavoritesExpanded(false)
      setIsChatHistoryExpanded(true)
    }
  }, [favoritesAvailable, isAuthLoaded, isFavoritesExpanded])

  // Detect iOS device
  useEffect(() => {
    if (isClient) {
      setIsIOS(isIOSDevice())
      try {
        setNativeAppDismissed(
          localStorage.getItem(USER_PREFS_NATIVE_APP_DISMISSED) === 'true',
        )
      } catch {
        setNativeAppDismissed(false)
      }
    }
  }, [isClient])

  // Remove initial load state after mount
  useEffect(() => {
    setIsInitialLoad(false)
  }, [])

  // Handle sidebar expand section when sidebar opens
  useEffect(() => {
    if (isOpen) {
      const expandSection = sessionStorage.getItem(UI_SIDEBAR_EXPAND_SECTION)
      if (expandSection === 'projects') {
        setIsProjectsExpanded(true)
        refreshProjects()
      } else if (expandSection === 'chats') {
        setIsChatHistoryExpanded(true)
      }
      sessionStorage.removeItem(UI_SIDEBAR_EXPAND_SECTION)
    }
  }, [isOpen, refreshProjects])

  // Instead of trying to detect Safari, let's use CSS custom properties
  // that will apply the padding only when needed
  useEffect(() => {
    if (isClient) {
      // Add CSS variables to root to handle Safari bottom bar
      document.documentElement.style.setProperty(
        '--safe-area-inset-bottom',
        'env(safe-area-inset-bottom, 0px)',
      )
    }
  }, [isClient])

  // Drives both the Projects section's visibility and the Chats header's
  // sticky offset so the two can never drift apart.
  const hasPinnedProjectsHeader = Boolean(isSignedIn && isPremium)
  // Heal stale section state: a stored Projects=true flag (e.g. from a
  // premium session) would otherwise leave a signed-out/non-premium user
  // with no Projects section AND possibly a collapsed chat list — an empty
  // sidebar.
  useEffect(() => {
    if (isAuthLoaded && !hasPinnedProjectsHeader && isProjectsExpanded) {
      setIsProjectsExpanded(false)
      setIsChatHistoryExpanded(true)
    }
  }, [hasPinnedProjectsHeader, isAuthLoaded, isProjectsExpanded])

  const hideScrollbarWhileSectionsAnimate = useCallback(() => {
    setHideScrollbarDuringAnimation(true)
    if (scrollbarHideTimeoutRef.current !== null) {
      clearTimeout(scrollbarHideTimeoutRef.current)
    }
    scrollbarHideTimeoutRef.current = setTimeout(() => {
      scrollbarHideTimeoutRef.current = null
      setHideScrollbarDuringAnimation(false)
    }, CONSTANTS.SIDEBAR_SECTION_SCROLLBAR_HIDE_MS)
  }, [])

  useEffect(
    () => () => {
      if (scrollbarHideTimeoutRef.current !== null) {
        clearTimeout(scrollbarHideTimeoutRef.current)
      }
    },
    [],
  )

  // Favorites, Projects, and Chats open and close independently. Opening one
  // scrolls the sidebar just enough to show it: one opened while scrolled
  // past it would otherwise render far above the view and appear to do
  // nothing, and one near the bottom would open out of view below.
  const revealSection = useCallback(
    (section: SidebarSection, behavior?: ScrollBehavior) => {
      const scroller = sidebarScrollRef.current
      const start = {
        favorites: favoritesSectionRef.current,
        projects: projectsStartRef.current,
        chats: chatsSectionRef.current,
      }[section]
      const end =
        section === 'projects'
          ? (projectsPanelRef.current ?? projectsHeaderRef.current)
          : start
      if (!scroller || !start || !end) return
      revealSidebarSection(
        scroller,
        {
          start,
          end,
          // The Projects header stays pinned over the top of the view.
          coveredTop:
            section === 'chats'
              ? (projectsHeaderRef.current?.offsetHeight ?? 0)
              : 0,
        },
        behavior,
      )
    },
    [],
  )

  useLayoutEffect(() => {
    if (sectionToReveal) revealSection(sectionToReveal.section)
  }, [sectionToReveal, revealSection])

  const revealGrownSection = useCallback(
    (section: SidebarSection) => {
      if (growingSectionRef.current !== section) return
      growingSectionRef.current = null
      revealSection(section, 'smooth')
    },
    [revealSection],
  )

  const requestReveal = useCallback(
    (section: SidebarSection, isOpening: boolean) => {
      growingSectionRef.current = isOpening ? section : null
      setSectionToReveal({ section })
    },
    [],
  )

  const expandProjectsSection = useCallback(() => {
    hideScrollbarWhileSectionsAnimate()
    setIsProjectsExpanded(true)
    requestReveal('projects', !isProjectsExpanded)
    if (projects.length === 0) {
      refreshProjects()
    }
  }, [
    isProjectsExpanded,
    projects.length,
    refreshProjects,
    hideScrollbarWhileSectionsAnimate,
    requestReveal,
  ])

  const expandChatsSection = useCallback(() => {
    hideScrollbarWhileSectionsAnimate()
    setIsChatHistoryExpanded(true)
    requestReveal('chats', !isChatHistoryExpanded)
  }, [isChatHistoryExpanded, hideScrollbarWhileSectionsAnimate, requestReveal])

  const expandFavoritesSection = useCallback(() => {
    hideScrollbarWhileSectionsAnimate()
    setIsFavoritesExpanded(true)
    requestReveal('favorites', !isFavoritesExpanded)
  }, [isFavoritesExpanded, hideScrollbarWhileSectionsAnimate, requestReveal])

  const filteredChats = useMemo(() => {
    // The incoming `chats` array is already sorted. We only filter here;
    // the display order matches the server's pagination so newly-loaded
    // pages slot in at the bottom without reshuffling.
    if (cloudSyncEnabled) {
      if (showLocalTab) {
        return chats.filter(
          (chat) => chat.isLocalOnly && !chat.projectId && !chat.isBlankChat,
        )
      }
      // Cached cloud chats cannot be opened with a refused key, so the tab
      // offers to unlock instead.
      if (keyLocked) return []
      return chats.filter(
        (chat) => !chat.isLocalOnly && !chat.projectId && !chat.isBlankChat,
      )
    }
    return chats.filter(
      (chat) => chat.isLocalOnly && !chat.projectId && !chat.isBlankChat,
    )
  }, [chats, cloudSyncEnabled, keyLocked, showLocalTab])

  const favoriteChats = useMemo(() => {
    const chatsById = new Map(chats.map((chat) => [chat.id, chat]))
    return pinnedChatIds
      .map((chatId) => chatsById.get(chatId))
      .filter((chat): chat is Chat =>
        Boolean(
          chat &&
          isResolvedFavoriteChat(chat) &&
          (isPremium || !chat.projectId),
        ),
      )
  }, [chats, isPremium, pinnedChatIds])

  const { isFavoriteDropTarget, favoriteDropTargetProps } =
    useFavoriteDropTarget({
      chats,
      pinnedChatIds,
      draggingChatId,
      onToggleFavorite,
      onActivate: expandFavoritesSection,
      clearDragState,
      canPinLocalChats: favoritesAvailable,
    })

  const paginatesCloudChats = cloudSyncEnabled && !showLocalTab
  const sortedChats = useMemo(
    () =>
      paginatesCloudChats
        ? filteredChats.slice(0, visibleCloudChatCount)
        : filteredChats,
    [filteredChats, paginatesCloudChats, visibleCloudChatCount],
  )
  const hasMoreLoadedChats = filteredChats.length > visibleCloudChatCount
  const shouldShowLoadMore =
    paginatesCloudChats && (hasMoreLoadedChats || hasMoreRemote)

  useEffect(() => {
    setVisibleCloudChatCount(PAGINATION.CHATS_PER_PAGE)
    setHasAttemptedLoadMore(false)
  }, [user?.id])

  const loadMoreChats = async (): Promise<void> => {
    if (isLoadingMore) return
    if (hasMoreLoadedChats) {
      setVisibleCloudChatCount((count) => count + PAGINATION.CHATS_PER_PAGE)
      return
    }
    setIsLoadingMore(true)
    try {
      await onLoadMore?.()
      setVisibleCloudChatCount((count) => count + PAGINATION.CHATS_PER_PAGE)
    } catch (error) {
      logError('Failed to load more chats', error, {
        component: 'ChatSidebar',
        action: 'loadMoreChats',
      })
    } finally {
      setHasAttemptedLoadMore(true)
      setIsLoadingMore(false)
    }
  }

  // Prefer backing up the existing key with a passkey (PRF-capable devices
  // must stay in the passkey-only flow); fall back to the manual cloud-sync
  // setup modal only when passkey setup is unavailable or fails.
  const trySetupPasskeyFirst = async (): Promise<boolean> => {
    if (!passkeySetupAvailable || !onSetupPasskey) return false
    try {
      return await onSetupPasskey()
    } catch (error) {
      logError('Passkey setup from sidebar failed', error, {
        component: 'ChatSidebar',
        action: 'trySetupPasskeyFirst',
      })
      return false
    }
  }

  const openCloudSyncSetup = async () => {
    if (await trySetupPasskeyFirst()) return
    if (onCloudSyncSetupClick) {
      onCloudSyncSetupClick()
    }
  }

  const [isEncryptionNoteExpanded, setIsEncryptionNoteExpanded] =
    useState(false)

  // Check if mobile
  const isMobile = windowWidth < MOBILE_BREAKPOINT

  return (
    <>
      {/* Collapsed sidebar rail - shown on desktop when sidebar is closed. */}
      {!isMobile && (
        <SidebarRail
          isOpen={isOpen}
          style={sidebarTintStyle}
          aria-label="Chat history"
        >
          {/* Logo icon - shows expand icon on hover */}
          <div className="flex h-16 flex-none items-center justify-center">
            <button
              onClick={() => setIsOpen(true)}
              className="group/logo relative rounded-lg p-2"
              aria-label="Expand sidebar"
              aria-expanded={isOpen}
              aria-controls={SIDEBAR_PANEL_ID}
              data-sidebar-toggle
            >
              <img
                src={isDarkMode ? '/icon-dark.png' : '/icon-light.png'}
                alt=""
                className="h-6 w-6 group-hover/logo:opacity-0"
              />
              <TfSidebarOpenAnimated
                className="absolute inset-0 m-auto h-5 w-5 -scale-x-100 text-content-secondary opacity-0 group-hover/logo:opacity-100"
                aria-hidden="true"
              />
            </button>
          </div>
          {/* Action buttons */}
          <div className="flex flex-col items-center gap-1 px-2">
            {/* New chat button */}
            <div className="group relative">
              <Link
                href={newChatHref}
                onClick={(e) => {
                  if (!isPlainPrimaryClick(e)) return
                  e.preventDefault()
                  createNewChat(showLocalTab, true)
                }}
                className={cn(
                  'flex h-10 w-10 items-center justify-center rounded-lg transition-colors',
                  'text-content-secondary hover:bg-surface-chat hover:text-content-primary',
                )}
                aria-label="New chat"
              >
                <TfWriting2Animated className="h-5 w-5" aria-hidden="true" />
              </Link>
              <span className="pointer-events-none absolute left-full top-1/2 z-50 ml-2 -translate-y-1/2 whitespace-nowrap rounded border border-border-subtle bg-surface-chat-background px-2 py-1 text-xs text-content-primary opacity-0 shadow-sm transition-opacity group-hover:opacity-100">
                New chat{' '}
                <span className="text-content-muted">
                  {modKey}
                  {isMac ? '⇧' : 'Shift+'}O
                </span>
              </span>
            </div>

            {favoritesAvailable && (
              <div className="group relative" {...favoriteDropTargetProps}>
                <button
                  onClick={() => {
                    expandFavoritesSection()
                    setIsOpen(true)
                  }}
                  className={cn(
                    'flex h-10 w-10 items-center justify-center rounded-lg transition-colors',
                    'text-content-secondary hover:bg-surface-chat hover:text-content-primary',
                    isFavoriteDropTarget &&
                      (isDarkMode
                        ? 'border border-white/30 bg-white/10'
                        : 'border border-gray-400 bg-gray-200/30'),
                  )}
                  aria-label="Favorites"
                >
                  <TfThumbtackAnimated className="h-5 w-5" aria-hidden="true" />
                </button>
                <span className="pointer-events-none absolute left-full top-1/2 z-50 ml-2 -translate-y-1/2 whitespace-nowrap rounded border border-border-subtle bg-surface-chat-background px-2 py-1 text-xs text-content-primary opacity-0 shadow-sm transition-opacity group-hover:opacity-100">
                  Favorites
                </span>
              </div>
            )}

            {/* Projects button - only for premium users */}
            {isSignedIn && isPremium && (
              <div className="group relative">
                <button
                  onClick={() => {
                    sessionStorage.setItem(
                      UI_SIDEBAR_EXPAND_SECTION,
                      'projects',
                    )
                    expandProjectsSection()
                    setIsOpen(true)
                  }}
                  className={cn(
                    'flex h-10 w-10 items-center justify-center rounded-lg transition-colors',
                    'text-content-secondary hover:bg-surface-chat hover:text-content-primary',
                  )}
                  aria-label="Projects"
                >
                  <TfFolderAnimated className="h-5 w-5" aria-hidden="true" />
                </button>
                <span className="pointer-events-none absolute left-full top-1/2 z-50 ml-2 -translate-y-1/2 whitespace-nowrap rounded border border-border-subtle bg-surface-chat-background px-2 py-1 text-xs text-content-primary opacity-0 shadow-sm transition-opacity group-hover:opacity-100">
                  Projects
                </span>
              </div>
            )}

            {/* Chats button */}
            <div className="group relative">
              <button
                onClick={() => {
                  sessionStorage.setItem(UI_SIDEBAR_EXPAND_SECTION, 'chats')
                  expandChatsSection()
                  setIsOpen(true)
                }}
                className={cn(
                  'flex h-10 w-10 items-center justify-center rounded-lg transition-colors',
                  'text-content-secondary hover:bg-surface-chat hover:text-content-primary',
                )}
                aria-label="Chats"
              >
                <TfChat2Animated className="h-5 w-5" aria-hidden="true" />
              </button>
              <span className="pointer-events-none absolute left-full top-1/2 z-50 ml-2 -translate-y-1/2 whitespace-nowrap rounded border border-border-subtle bg-surface-chat-background px-2 py-1 text-xs text-content-primary opacity-0 shadow-sm transition-opacity group-hover:opacity-100">
                Chats <span className="text-content-muted">{modKey}.</span>
              </span>
            </div>

            {artifactsAvailable && (
              <div className="group relative">
                <button
                  onClick={() => setIsArtifactsOpen(true)}
                  className={cn(
                    'flex h-10 w-10 items-center justify-center rounded-lg transition-colors',
                    'text-content-secondary hover:bg-surface-chat hover:text-content-primary',
                  )}
                  aria-label="Artifacts"
                >
                  <TfDocumentWithCode className="h-5 w-5" aria-hidden="true" />
                </button>
                <span className="pointer-events-none absolute left-full top-1/2 z-50 ml-2 -translate-y-1/2 whitespace-nowrap rounded border border-border-subtle bg-surface-chat-background px-2 py-1 text-xs text-content-primary opacity-0 shadow-sm transition-opacity group-hover:opacity-100">
                  Artifacts
                </span>
              </div>
            )}
          </div>

          {/* Settings button, pinned to the bottom of the rail. Centered in a
              square as wide as the rail, so it sits as far from the rail's
              bottom as from its sides. */}
          <div className="mt-auto flex aspect-square w-full items-center justify-center">
            <div className="group relative">
              <button
                onClick={() => onSettingsClick?.()}
                className={cn(
                  'flex h-10 w-10 items-center justify-center rounded-lg transition-colors',
                  'text-content-secondary hover:bg-surface-chat hover:text-content-primary',
                )}
                aria-label="Settings"
                aria-describedby={keyLocked ? settingsAttentionId : undefined}
              >
                <TfSetting className="h-5 w-5" aria-hidden="true" />
                {keyLocked && (
                  <>
                    <span
                      className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-highlight"
                      title="Cloud sync needs attention"
                      aria-hidden="true"
                    />
                    <span id={settingsAttentionId} className="sr-only">
                      Cloud sync needs attention
                    </span>
                  </>
                )}
              </button>
              <span className="pointer-events-none absolute left-full top-1/2 z-50 ml-2 -translate-y-1/2 whitespace-nowrap rounded border border-border-subtle bg-surface-chat-background px-2 py-1 text-xs text-content-primary opacity-0 shadow-sm transition-opacity group-hover:opacity-100">
                Settings
              </span>
            </div>
          </div>
        </SidebarRail>
      )}

      {/* Expanded sidebar wrapper */}
      <SidebarPanel
        aria-label="Chat history"
        isOpen={isOpen}
        isMobile={isMobile}
        animate={!isInitialLoad}
        style={sidebarTintStyle}
        onDismiss={() => setIsOpen(false)}
      >
        {/* Header */}
        <div className="flex h-16 flex-none items-center justify-between p-4">
          <Link href="/" title="Home" className="-ml-1 flex items-center">
            <Logo className="h-6 w-auto" dark={isDarkMode} />
          </Link>
          {/* Close sidebar button */}
          <div className="group relative flex items-center">
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="rounded-lg p-1.5 text-content-muted transition-colors hover:bg-surface-chat hover:text-content-secondary"
              aria-label="Close sidebar"
              data-sidebar-close
            >
              <TfSidebarCloseAnimated
                className="h-5 w-5 -scale-x-100"
                aria-hidden="true"
              />
            </button>
            <span className="pointer-events-none absolute right-full top-1/2 z-50 mr-2 -translate-y-1/2 whitespace-nowrap rounded border border-border-subtle bg-surface-chat-background px-2 py-1 text-xs text-content-primary opacity-0 shadow-sm transition-opacity group-hover:opacity-100">
              Close sidebar{' '}
              <span className="text-content-muted">{modKey}.</span>
            </span>
          </div>
        </div>

        {/* Main sidebar content - one scroll area covering the upsell box,
            New Chat button, Projects, and Chats so long project or chat
            lists never squeeze each other out of view. The footer (and iOS
            banner) stay pinned below. */}
        <div
          ref={sidebarScrollRef}
          className={cn(
            // Scroll anchoring would hold the content below an opening
            // section in place and push the section out of view; opening a
            // section scrolls it into view instead.
            'no-scroll-anchoring relative flex min-h-0 flex-1 flex-col overflow-y-auto',
            hideScrollbarDuringAnimation && 'scrollbar-hide',
          )}
        >
          {/* Toolbar: New chat */}
          <div className="relative z-20 flex flex-none items-center gap-2 px-2">
            <Link
              href={newChatHref}
              aria-current={isCurrentNewChat ? 'page' : undefined}
              onClick={(e) => {
                if (!isPlainPrimaryClick(e)) return
                e.preventDefault()
                if (isCurrentNewChat) return
                createNewChat(showLocalTab, true)
              }}
              className={cn(
                'flex min-w-0 flex-1 items-center justify-between rounded-lg border px-2 py-2 text-sm transition-all duration-200',
                isCurrentNewChat
                  ? 'cursor-default border-border-subtle bg-surface-chat text-content-muted'
                  : 'border-transparent text-content-secondary hover:border-border-subtle hover:bg-surface-chat hover:text-content-primary',
              )}
            >
              <span className="flex items-center gap-2">
                <TfWriting2Animated className="h-4 w-4" aria-hidden="true" />
                <span className="font-aeonik font-medium">New chat</span>
              </span>
              <span className="hidden text-xs text-content-muted pointer-fine:inline">
                {modKey}
                {isMac ? '⇧' : 'Shift+'}O
              </span>
            </Link>
          </div>

          {/* Artifacts open in a dialog, so the list takes no room here. */}
          {artifactsAvailable && (
            <div className="relative z-20 flex flex-none items-center gap-2 px-2 pt-1">
              <button
                type="button"
                onClick={() => setIsArtifactsOpen(true)}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-transparent px-2 py-2 text-sm text-content-secondary transition-all duration-200 hover:border-border-subtle hover:bg-surface-chat hover:text-content-primary"
              >
                <TfDocumentWithCode className="h-4 w-4" aria-hidden="true" />
                <span className="font-aeonik font-medium">Artifacts</span>
              </button>
            </div>
          )}

          {/* Message for non-premium users (signed in or not) */}
          {upsellVariant && (
            <div
              className={cn(
                'relative z-10 m-2 flex-none rounded-lg border border-border-subtle bg-surface-chat p-4 transition-all duration-300',
              )}
            >
              <div className="flex-1">
                <h4 className="mb-3 text-sm font-semibold text-content-primary">
                  Get more out of Tinfoil Chat
                </h4>
                {upsellVariant === 'premium' ? (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-3 text-xs text-content-secondary">
                      <TfMicrophoneAnimated
                        className="h-4 w-4 flex-shrink-0 !text-content-muted"
                        aria-hidden="true"
                      />
                      <span>Speech-to-text voice input</span>
                    </div>

                    <div className="flex items-center gap-3 text-xs text-content-secondary">
                      <TfSparkle
                        className="h-4 w-4 flex-shrink-0 !text-content-muted"
                        aria-hidden="true"
                      />
                      <span>No daily request limits</span>
                    </div>

                    <div className="flex items-center gap-3 text-xs text-content-secondary">
                      <TfFolderAnimated
                        className="h-4 w-4 flex-shrink-0 !text-content-muted"
                        aria-hidden="true"
                      />
                      <span>Create projects to chat with files</span>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-3 text-xs text-content-secondary">
                      <TfChat2Animated
                        className="h-4 w-4 flex-shrink-0 text-content-muted"
                        aria-hidden="true"
                      />
                      <span>Keep your chat history</span>
                    </div>

                    <div className="flex items-center gap-3 text-xs text-content-secondary">
                      <TfCloudFaceAnimated
                        className="h-4 w-4 flex-shrink-0 text-content-muted"
                        aria-hidden="true"
                      />
                      <span>Encrypted sync across devices</span>
                    </div>

                    <div className="flex items-center gap-3 text-xs text-content-secondary">
                      <TfThumbtackAnimated
                        className="h-4 w-4 flex-shrink-0 text-content-muted"
                        aria-hidden="true"
                      />
                      <span>Save your favorite chats</span>
                    </div>
                  </div>
                )}
                <div className="mt-4">
                  {upsellVariant === 'premium' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          void handleUpgradeToPro()
                        }}
                        disabled={upgradeLoading}
                        className={cn(
                          SIDEBAR_CTA_CLASS_NAME,
                          upgradeLoading && 'cursor-not-allowed opacity-70',
                        )}
                      >
                        {upgradeLoading
                          ? 'Redirecting…'
                          : 'Subscribe to Premium'}
                      </button>
                      {upgradeError && (
                        <p className="mt-2 text-xs text-destructive">
                          {upgradeError}
                        </p>
                      )}
                    </>
                  ) : (
                    <div className="space-y-2">
                      <Link
                        href={`/signup?redirect_url=${authRedirectUrl}`}
                        className={cn(
                          SIDEBAR_CTA_CLASS_NAME,
                          'relative cursor-pointer',
                        )}
                      >
                        Create account
                      </Link>
                      <p className="text-center text-xs text-content-secondary">
                        Already signed up?{' '}
                        <Link
                          href={`/signin?redirect_url=${authRedirectUrl}`}
                          className="cursor-pointer underline hover:text-content-primary"
                        >
                          Log in
                        </Link>
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Backup warning - shown when chats aren't backed up, or when
              encrypted backups exist remotely but this device can't decrypt
              them yet. */}
          {backupWarningVisible && (
            <div className="relative z-10 flex-none px-2 pt-2">
              <div className="rounded-lg border border-highlight/30 bg-primary/10 p-3">
                <div className="flex items-start gap-2">
                  <TfWarning
                    className="mt-0.5 h-4 w-4 flex-shrink-0 !text-highlight"
                    aria-hidden="true"
                  />
                  <div className="flex-1">
                    <p className="font-aeonik text-xs font-semibold text-content-primary">
                      {backupWarningNeedsRecovery
                        ? "Can't access your existing backup"
                        : "Chats aren't being backed up"}
                    </p>
                    <p className="mt-1 text-xs text-content-secondary">
                      {backupWarningNeedsRecovery
                        ? 'Set up cloud sync on this device to unlock your existing chats.'
                        : 'Your chats only exist on this device.'}
                    </p>
                  </div>
                  {onDismissBackupWarning && (
                    <button
                      type="button"
                      onClick={onDismissBackupWarning}
                      className="-mr-1 -mt-1 flex-shrink-0 rounded p-1 text-content-muted transition-colors hover:bg-primary/10 hover:text-content-secondary"
                      aria-label="Dismiss"
                    >
                      <TfBoxX className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
                {onCloudSyncSetupClick && (
                  <button
                    type="button"
                    onClick={onCloudSyncSetupClick}
                    className="mt-2 w-full rounded-md bg-primary px-2.5 py-1.5 font-aeonik text-xs font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
                  >
                    {backupWarningNeedsRecovery
                      ? 'Set Up Cloud Sync'
                      : 'Enable Cloud Sync'}
                  </button>
                )}
              </div>
            </div>
          )}

          {favoritesAvailable && (
            <hr className="mx-4 mt-3 border-border-subtle" />
          )}
          {favoritesAvailable && (
            <section
              ref={favoritesSectionRef}
              {...favoriteDropTargetProps}
              className={cn(
                'relative z-10 mt-2 flex-none transition-colors',
                isFavoriteDropTarget &&
                  (isDarkMode ? 'bg-white/10' : 'bg-gray-200/50'),
              )}
            >
              <button
                type="button"
                aria-expanded={isFavoritesExpanded}
                aria-controls={FAVORITES_PANEL_ID}
                onClick={() => {
                  if (isFavoritesExpanded) {
                    hideScrollbarWhileSectionsAnimate()
                    setIsFavoritesExpanded(false)
                  } else {
                    expandFavoritesSection()
                  }
                }}
                className={cn(
                  'relative z-10 mx-2 flex w-[calc(100%-1rem)] items-center justify-between rounded-lg border bg-surface-sidebar px-4 py-3 text-sm text-content-secondary transition-colors hover:border-border-subtle hover:text-content-primary',
                  isFavoritesExpanded
                    ? 'border-border-subtle'
                    : 'border-transparent',
                  isFavoriteDropTarget &&
                    (isDarkMode
                      ? 'border-white/30 bg-white/10'
                      : 'border-gray-400 bg-gray-200/50'),
                )}
              >
                <span className="flex items-center gap-2">
                  <TfThumbtackAnimated className="h-4 w-4" aria-hidden="true" />
                  <span
                    role="heading"
                    aria-level={2}
                    className="font-aeonik font-medium"
                  >
                    Favorites
                  </span>
                </span>
                {isFavoritesExpanded ? (
                  <TfChevronDownAnimated className="h-4 w-4" />
                ) : (
                  <TfChevronRightAnimated className="h-4 w-4" />
                )}
              </button>
              <AnimatePresence initial={false}>
                {isFavoritesExpanded && (
                  <motion.div
                    id={FAVORITES_PANEL_ID}
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{
                      duration: CONSTANTS.SIDEBAR_SECTION_ANIMATION_S,
                      ease: 'easeInOut',
                    }}
                    onAnimationComplete={() => revealGrownSection('favorites')}
                    className={cn(
                      '-mt-3 overflow-hidden rounded-t-lg pt-3',
                      expandedPanelClass,
                    )}
                  >
                    <div
                      className="overflow-y-auto"
                      style={{
                        maxHeight: isChatHistoryExpanded
                          ? CONSTANTS.SIDEBAR_SECTION_BESIDE_CHATS_MAX_HEIGHT
                          : undefined,
                      }}
                    >
                      {favoriteChats.length > 0 ? (
                        <ChatList
                          chats={favoriteChats}
                          currentChatId={currentChatId}
                          isDarkMode={isDarkMode}
                          pixelateSidebarChatTitles={pixelateSidebarChatTitles}
                          getChatHref={(chat) =>
                            getChatPath(chat.id, {
                              isLocalOnly: chat.isLocalOnly,
                              projectId: chat.projectId,
                            })
                          }
                          onSelectChat={(chatId) => {
                            const favorite = favoriteChats.find(
                              (chat) => chat.id === chatId,
                            )
                            if (favorite) void onOpenFavorite?.(favorite)
                          }}
                          onUpdateTitle={updateChatTitle}
                          onDeleteChat={deleteChat}
                          isDraggable={Boolean(onRemoveFavorite)}
                          onDragStart={(chatId) =>
                            setDraggingChat(chatId, null, 'favorites')
                          }
                          onDragEnd={clearDragState}
                          pinnedChatIds={pinnedChatIds}
                          showPinnedIndicators={false}
                          onTogglePin={onToggleFavorite}
                        />
                      ) : (
                        <p className="px-4 pb-3 font-aeonik-fono text-xs text-content-muted">
                          Pin chats for quick access.
                        </p>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </section>
          )}

          {/* Projects dropdown - show for premium users. */}
          {hasPinnedProjectsHeader && (
            <>
              {/* Where the Projects header sits in the flow, which the
                  header itself stops reporting once it is pinned. */}
              <div ref={projectsStartRef} />
              <div
                ref={projectsHeaderRef}
                className="sticky top-0 z-30 flex-none bg-surface-sidebar px-2"
                style={{ paddingTop: `${CONSTANTS.SIDEBAR_SECTION_GAP_PX}px` }}
              >
                {isProjectsExpanded && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-3 rounded-t-lg bg-surface-sidebar-panel"
                  />
                )}
                <button
                  type="button"
                  aria-expanded={isProjectsExpanded}
                  onClick={() => {
                    if (isProjectsExpanded) {
                      hideScrollbarWhileSectionsAnimate()
                      setIsProjectsExpanded(false)
                    } else {
                      expandProjectsSection()
                    }
                  }}
                  onDragOver={(e) => {
                    if (
                      e.dataTransfer.types.includes('application/x-chat-id') &&
                      cloudSyncEnabled
                    ) {
                      e.preventDefault()
                      if (draggingChatSource !== 'favorites') {
                        e.dataTransfer.dropEffect = 'move'
                        setIsDropTargetProjectsHeader(true)
                      }
                    }
                  }}
                  onDragEnter={(e) => {
                    if (
                      e.dataTransfer.types.includes('application/x-chat-id') &&
                      cloudSyncEnabled
                    ) {
                      e.preventDefault()
                      if (draggingChatSource !== 'favorites') {
                        setIsDropTargetProjectsHeader(true)
                        if (!isProjectsExpanded) {
                          expandProjectsSection()
                        }
                      }
                    }
                  }}
                  onDragLeave={() => {
                    setIsDropTargetProjectsHeader(false)
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    const chatId = e.dataTransfer.getData(
                      'application/x-chat-id',
                    )
                    if (chatId) {
                      consumeFavoriteDrop({
                        source: draggingChatSource,
                        chatId,
                        pinnedChatIds,
                        onRemoveFavorite,
                      })
                    }
                    setIsDropTargetProjectsHeader(false)
                    clearDragState()
                  }}
                  style={{
                    height: `${CONSTANTS.SIDEBAR_PINNED_HEADER_OFFSET_PX}px`,
                  }}
                  className={cn(
                    'relative z-10 flex w-full cursor-pointer items-center justify-between rounded-lg border bg-surface-sidebar px-4 text-sm transition-colors hover:border-border-subtle',
                    isProjectsExpanded
                      ? 'border-border-subtle'
                      : 'border-transparent',
                    isDropTargetProjectsHeader
                      ? isDarkMode
                        ? 'border border-white/30 bg-white/10'
                        : 'border border-gray-400 bg-gray-200/30'
                      : isProjectMode
                        ? isDarkMode
                          ? 'text-brand-accent-light'
                          : 'text-brand-accent-dark'
                        : 'text-content-secondary',
                  )}
                >
                  <span className="flex items-center gap-2">
                    <TfFolderAnimated className="h-4 w-4" aria-hidden="true" />
                    <span className="font-aeonik font-medium">
                      {isProjectMode && activeProjectName
                        ? activeProjectName
                        : 'Projects'}
                    </span>
                  </span>
                  <span className="flex items-center gap-1">
                    {isProjectsExpanded ? (
                      <TfChevronDownAnimated className="h-4 w-4" />
                    ) : (
                      <TfChevronRightAnimated className="h-4 w-4" />
                    )}
                  </span>
                </button>
              </div>

              {/* Expanded projects list. flex-none matters here too: this
                  panel is a direct child of the flex-col scroll container,
                  and overflow-hidden (required by the height animation)
                  would otherwise clip the list when flexbox shrinks it to
                  the viewport instead of letting the sidebar scroll. */}
              <AnimatePresence initial={false}>
                {isProjectsExpanded && (
                  <motion.div
                    ref={projectsPanelRef}
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{
                      duration: CONSTANTS.SIDEBAR_SECTION_ANIMATION_S,
                      ease: 'easeInOut',
                    }}
                    onAnimationComplete={() => revealGrownSection('projects')}
                    className={cn(
                      '-mt-3 flex-none overflow-hidden rounded-t-lg pt-3',
                      expandedPanelClass,
                    )}
                  >
                    <div
                      className="space-y-1 overflow-y-auto px-2 py-2"
                      style={{
                        maxHeight: isChatHistoryExpanded
                          ? CONSTANTS.SIDEBAR_SECTION_BESIDE_CHATS_MAX_HEIGHT
                          : undefined,
                      }}
                    >
                      {/* Cloud sync disabled message */}
                      {!cloudSyncEnabled ? (
                        <div className="px-3 py-2">
                          <p className="text-xs text-content-muted">
                            The projects feature requires end-to-end encrypted
                            cloud sync to be enabled on this device.
                          </p>
                          <button
                            onClick={openCloudSyncSetup}
                            className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-border-subtle bg-surface-chat px-3 py-2 text-xs font-medium text-content-primary transition-colors hover:bg-surface-chat/80"
                          >
                            <TfCloudFaceAnimated
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            Enable Cloud Sync
                          </button>
                        </div>
                      ) : (
                        <>
                          {/* Create new project button */}
                          {onCreateProject && !keyLocked && (
                            <button
                              onClick={async () => {
                                setIsCreatingProject(true)
                                try {
                                  await onCreateProject()
                                  if (windowWidth < MOBILE_BREAKPOINT) {
                                    setIsOpen(false)
                                  }
                                } finally {
                                  setIsCreatingProject(false)
                                }
                              }}
                              disabled={isCreatingProject}
                              className={cn(
                                'flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors',
                                'text-content-secondary hover:text-content-primary',
                                isDarkMode
                                  ? 'hover:bg-surface-chat'
                                  : 'hover:bg-surface-sidebar',
                                isCreatingProject &&
                                  'cursor-not-allowed opacity-50',
                              )}
                            >
                              {isCreatingProject ? (
                                <PiSpinner
                                  className="h-4 w-4 animate-spin text-content-muted"
                                  aria-hidden="true"
                                />
                              ) : (
                                <TfFolderPlus className="h-4 w-4 shrink-0" />
                              )}
                              <span className="truncate">
                                {isCreatingProject
                                  ? 'Creating...'
                                  : 'New Project'}
                              </span>
                            </button>
                          )}

                          {/* Projects list */}
                          {keyLocked ? (
                            <div className="px-3 py-2 text-xs text-content-muted">
                              Your projects are locked
                            </div>
                          ) : projectsLoading && projects.length === 0 ? (
                            <div className="flex justify-center px-3 py-2">
                              <PiSpinner className="h-4 w-4 animate-spin text-content-muted" />
                            </div>
                          ) : projects.length === 0 ? (
                            <div className="px-3 py-2 text-xs text-content-muted">
                              No projects yet
                            </div>
                          ) : (
                            <>
                              {listedProjects.map((project) => {
                                const projectContent = (
                                  <>
                                    <TfFolderAnimated
                                      className={cn(
                                        'mt-0.5 h-4 w-4 shrink-0 self-start',
                                        !getProjectColor(project.color) &&
                                          '!text-content-muted',
                                      )}
                                      style={
                                        getProjectColor(project.color)
                                          ? {
                                              color: getProjectColor(
                                                project.color,
                                              )!.hex,
                                            }
                                          : undefined
                                      }
                                    />
                                    <div className="flex min-w-0 flex-1 flex-col text-left">
                                      <span className="truncate font-aeonik-fono text-sm font-medium leading-5 text-content-primary">
                                        {project.name}
                                      </span>
                                      {updatedLabel(project.activityAt) && (
                                        <span className="text-xs text-content-muted">
                                          {updatedLabel(project.activityAt)}
                                        </span>
                                      )}
                                    </div>
                                  </>
                                )
                                const projectClassName = cn(
                                  'group flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors',
                                  dropTargetProjectId === project.id
                                    ? isDarkMode
                                      ? 'border-white/30 bg-white/10'
                                      : 'border-gray-400 bg-gray-200/30'
                                    : 'border-transparent hover:border-border-subtle',
                                  isDarkMode
                                    ? 'cursor-pointer text-content-secondary hover:bg-surface-chat'
                                    : 'cursor-pointer text-content-secondary hover:bg-surface-sidebar',
                                )
                                const projectDragHandlers = {
                                  onDragOver: (
                                    e: React.DragEvent<HTMLElement>,
                                  ) => {
                                    if (
                                      e.dataTransfer.types.includes(
                                        'application/x-chat-id',
                                      )
                                    ) {
                                      e.preventDefault()
                                      if (draggingChatSource !== 'favorites') {
                                        e.dataTransfer.dropEffect = 'move'
                                        setDropTargetProject(project.id)
                                      }
                                    }
                                  },
                                  onDragEnter: (
                                    e: React.DragEvent<HTMLElement>,
                                  ) => {
                                    if (
                                      e.dataTransfer.types.includes(
                                        'application/x-chat-id',
                                      )
                                    ) {
                                      e.preventDefault()
                                      if (draggingChatSource !== 'favorites') {
                                        setDropTargetProject(project.id)
                                        if (projectHoverTimerRef.current) {
                                          clearTimeout(
                                            projectHoverTimerRef.current,
                                          )
                                        }
                                        projectHoverTimerRef.current =
                                          setTimeout(() => {
                                            onEnterProject?.(
                                              project.id,
                                              project.name,
                                            )
                                          }, 400)
                                      }
                                    }
                                  },
                                  onDragLeave: (
                                    e: React.DragEvent<HTMLElement>,
                                  ) => {
                                    // Only clear if actually leaving the button (not just moving between children)
                                    if (
                                      !e.currentTarget.contains(
                                        e.relatedTarget as Node,
                                      )
                                    ) {
                                      if (dropTargetProjectId === project.id) {
                                        setDropTargetProject(null)
                                      }
                                      if (projectHoverTimerRef.current) {
                                        clearTimeout(
                                          projectHoverTimerRef.current,
                                        )
                                        projectHoverTimerRef.current = null
                                      }
                                    }
                                  },
                                  onDrop: async (
                                    e: React.DragEvent<HTMLElement>,
                                  ) => {
                                    e.preventDefault()
                                    if (projectHoverTimerRef.current) {
                                      clearTimeout(projectHoverTimerRef.current)
                                      projectHoverTimerRef.current = null
                                    }
                                    const chatId = e.dataTransfer.getData(
                                      'application/x-chat-id',
                                    )
                                    const favoriteDropConsumed = chatId
                                      ? consumeFavoriteDrop({
                                          source: draggingChatSource,
                                          chatId,
                                          pinnedChatIds,
                                          onRemoveFavorite,
                                        })
                                      : false
                                    if (
                                      !favoriteDropConsumed &&
                                      chatId &&
                                      onMoveChatToProject
                                    ) {
                                      await onMoveChatToProject(
                                        chatId,
                                        project.id,
                                      )
                                    }
                                    clearDragState()
                                  },
                                }

                                return (
                                  <Link
                                    key={project.id}
                                    href={getNewChatPath({
                                      projectId: project.id,
                                    })}
                                    prefetch={false}
                                    draggable={false}
                                    onClick={(e) => {
                                      if (
                                        !isPlainPrimaryClick(e) ||
                                        !onEnterProject
                                      )
                                        return
                                      e.preventDefault()
                                      void onEnterProject(
                                        project.id,
                                        project.name,
                                      )
                                    }}
                                    className={projectClassName}
                                    {...projectDragHandlers}
                                  >
                                    {projectContent}
                                  </Link>
                                )
                              })}
                            </>
                          )}
                        </>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </>
          )}

          {favoritesAvailable && (
            <hr className="mx-4 mt-3 border-border-subtle" />
          )}
          {/* Chats section. Like Projects, header and content sit directly
              in the scroll container; the header pins below the Projects
              header while the chat list scrolls. */}
          <div
            ref={chatsSectionRef}
            className={cn(
              'relative isolate z-10 flex flex-col',
              // When expanded the section takes the rest of the sidebar and
              // the list scrolls inside it, so the header, tabs, and note
              // never move. Collapsed, it just takes its natural height.
              isChatHistoryExpanded ? 'flex-1' : 'flex-none',
            )}
            style={{
              // What sits above cannot squeeze the open chat list shut; past
              // this height the sidebar scrolls instead.
              minHeight: isChatHistoryExpanded
                ? CONSTANTS.SIDEBAR_CHATS_SECTION_MIN_HEIGHT_PX
                : undefined,
            }}
          >
            <div
              className="relative z-30 flex-none px-2"
              style={{ paddingTop: `${CONSTANTS.SIDEBAR_SECTION_GAP_PX}px` }}
            >
              <div
                onDragOver={(e) => {
                  const chatId = e.dataTransfer.types.includes(
                    'application/x-chat-id',
                  )
                  if (chatId) {
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'move'
                    setDropTargetChatHistory(true)
                  }
                }}
                onDragEnter={(e) => {
                  const chatId = e.dataTransfer.types.includes(
                    'application/x-chat-id',
                  )
                  if (chatId) {
                    e.preventDefault()
                    setDropTargetChatHistory(true)
                    if (
                      !isChatHistoryExpanded &&
                      draggingChatSource !== 'favorites'
                    ) {
                      expandChatsSection()
                    }
                  }
                }}
                onDragLeave={() => {
                  setDropTargetChatHistory(false)
                }}
                onDrop={async (e) => {
                  e.preventDefault()
                  const chatId = e.dataTransfer.getData('application/x-chat-id')
                  const favoriteDropConsumed = chatId
                    ? consumeFavoriteDrop({
                        source: draggingChatSource,
                        chatId,
                        pinnedChatIds,
                        onRemoveFavorite,
                      })
                    : false
                  if (
                    !favoriteDropConsumed &&
                    chatId &&
                    onRemoveChatFromProject
                  ) {
                    await onRemoveChatFromProject(chatId)
                  }
                  clearDragState()
                }}
                className={cn(
                  'relative flex w-full items-center rounded-lg border bg-surface-sidebar text-sm transition-colors hover:border-border-subtle',
                  isChatHistoryExpanded
                    ? 'border-border-subtle'
                    : 'border-transparent',
                  isDropTargetChatHistory
                    ? isDarkMode
                      ? 'border border-white/30 bg-white/10'
                      : 'border border-gray-400 bg-gray-200/30'
                    : 'text-content-secondary',
                )}
                style={{
                  height: `${CONSTANTS.SIDEBAR_PINNED_HEADER_OFFSET_PX}px`,
                }}
              >
                <button
                  type="button"
                  aria-expanded={isChatHistoryExpanded}
                  onClick={() => {
                    if (isChatHistoryExpanded) {
                      hideScrollbarWhileSectionsAnimate()
                      setIsChatHistoryExpanded(false)
                    } else {
                      expandChatsSection()
                    }
                  }}
                  className="flex min-w-0 flex-1 items-center justify-between py-3 pl-4 pr-4 text-left"
                >
                  <span className="flex items-center gap-2">
                    <TfChat2Animated className="h-4 w-4" aria-hidden="true" />
                    <span className="truncate font-aeonik font-medium">
                      Chats
                    </span>
                  </span>
                  {isChatHistoryExpanded ? (
                    <TfChevronDownAnimated
                      className="h-4 w-4"
                      aria-hidden="true"
                    />
                  ) : (
                    <TfChevronRightAnimated
                      className="h-4 w-4"
                      aria-hidden="true"
                    />
                  )}
                </button>
                {(chatOrderOffered || onSearchClick) && (
                  <div className="absolute right-10 top-1/2 z-10 flex -translate-y-1/2 items-center">
                    {chatOrderOffered && <ChatOrderMenu order={chatOrder} />}
                    {onSearchClick && (
                      <div className="group relative flex items-center">
                        <button
                          type="button"
                          onClick={onSearchClick}
                          aria-label="Search chats"
                          className="rounded-md p-1.5 text-content-muted transition-colors hover:bg-surface-chat hover:text-content-primary"
                        >
                          <TfMagnifyingGlass
                            className="h-4 w-4"
                            aria-hidden="true"
                          />
                        </button>
                        <span className="pointer-events-none absolute right-0 top-full z-50 mt-1 whitespace-nowrap rounded border border-border-subtle bg-surface-chat-background px-2 py-1 text-xs text-content-primary opacity-0 shadow-sm transition-opacity group-hover:opacity-100">
                          Search{' '}
                          <span className="text-content-muted">{modKey}K</span>
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Expanded Chats content */}
            <AnimatePresence initial={false}>
              {isChatHistoryExpanded && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{
                    duration: CONSTANTS.SIDEBAR_SECTION_ANIMATION_S,
                    ease: 'easeInOut',
                  }}
                  className={cn(
                    // The -mt-3 tucks the panel's rounded top under the
                    // header card above.
                    'relative z-20 -mt-3 flex-none overflow-hidden rounded-t-lg border-b border-border-subtle',
                    expandedPanelClass,
                  )}
                >
                  <div className="pt-3">
                    {/* Tabs for Cloud/Local chats - show when signed in, cloud sync enabled, and local-only mode enabled */}
                    {showStorageTabs && (
                      <div
                        className="mx-4 mt-4 flex gap-2"
                        role="tablist"
                        aria-label="Chat storage"
                      >
                        <button
                          id="chat-cloud-tab"
                          role="tab"
                          aria-selected={activeTab === 'cloud'}
                          aria-controls="chat-storage-panel"
                          onClick={() => setActiveTab('cloud')}
                          onDragOver={(e) => {
                            if (
                              e.dataTransfer.types.includes(
                                'application/x-chat-id',
                              ) &&
                              onConvertChatToCloud
                            ) {
                              e.preventDefault()
                              if (draggingChatSource !== 'favorites') {
                                e.dataTransfer.dropEffect = 'move'
                                setDropTargetTab('cloud')
                              }
                            }
                          }}
                          onDragEnter={(e) => {
                            if (
                              e.dataTransfer.types.includes(
                                'application/x-chat-id',
                              ) &&
                              onConvertChatToCloud
                            ) {
                              e.preventDefault()
                              if (draggingChatSource !== 'favorites') {
                                setDropTargetTab('cloud')
                                setActiveTab('cloud')
                              }
                            }
                          }}
                          onDragLeave={() => {
                            if (dropTargetTab === 'cloud') {
                              setDropTargetTab(null)
                            }
                          }}
                          onDrop={async (e) => {
                            e.preventDefault()
                            const chatId = e.dataTransfer.getData(
                              'application/x-chat-id',
                            )
                            if (chatId) {
                              const favoriteDropConsumed = consumeFavoriteDrop({
                                source: draggingChatSource,
                                chatId,
                                pinnedChatIds,
                                onRemoveFavorite,
                              })
                              if (
                                !favoriteDropConsumed &&
                                draggingChatFromProjectId &&
                                onRemoveChatFromProject
                              ) {
                                // Chat from project is already cloud, just remove from project
                                await onRemoveChatFromProject(chatId)
                              } else if (
                                !favoriteDropConsumed &&
                                onConvertChatToCloud &&
                                chats.find((chat) => chat.id === chatId)
                                  ?.isLocalOnly
                              ) {
                                // Only convert if dragging from local (not from project)
                                await onConvertChatToCloud(chatId)
                              }
                            }
                            clearDragState()
                          }}
                          className={cn(
                            STORAGE_TAB_CLASS_NAME,
                            activeTab === 'cloud'
                              ? STORAGE_TAB_ACTIVE_CLASS_NAME
                              : STORAGE_TAB_INACTIVE_CLASS_NAME,
                            dropTargetTab === 'cloud' &&
                              STORAGE_TAB_DROP_TARGET_CLASS_NAME,
                          )}
                        >
                          <TfCloudFaceAnimated
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                          Cloud
                        </button>
                        <button
                          id="chat-local-tab"
                          role="tab"
                          aria-selected={activeTab === 'local'}
                          aria-controls="chat-storage-panel"
                          onClick={() => setActiveTab('local')}
                          onDragOver={(e) => {
                            if (
                              e.dataTransfer.types.includes(
                                'application/x-chat-id',
                              ) &&
                              onConvertChatToLocal
                            ) {
                              e.preventDefault()
                              if (draggingChatSource !== 'favorites') {
                                e.dataTransfer.dropEffect = 'move'
                                setDropTargetTab('local')
                              }
                            }
                          }}
                          onDragEnter={(e) => {
                            if (
                              e.dataTransfer.types.includes(
                                'application/x-chat-id',
                              ) &&
                              onConvertChatToLocal
                            ) {
                              e.preventDefault()
                              if (draggingChatSource !== 'favorites') {
                                setActiveTab('local')
                                setDropTargetTab('local')
                              }
                            }
                          }}
                          onDragLeave={() => {
                            if (dropTargetTab === 'local') {
                              setDropTargetTab(null)
                            }
                          }}
                          onDrop={async (e) => {
                            e.preventDefault()
                            const chatId = e.dataTransfer.getData(
                              'application/x-chat-id',
                            )
                            const favoriteDropConsumed = chatId
                              ? consumeFavoriteDrop({
                                  source: draggingChatSource,
                                  chatId,
                                  pinnedChatIds,
                                  onRemoveFavorite,
                                })
                              : false
                            if (
                              !favoriteDropConsumed &&
                              chatId &&
                              onConvertChatToLocal &&
                              !chats.find((chat) => chat.id === chatId)
                                ?.isLocalOnly
                            ) {
                              // A chat moved to this device leaves its project
                              await onConvertChatToLocal(chatId)
                            }
                            clearDragState()
                          }}
                          className={cn(
                            STORAGE_TAB_CLASS_NAME,
                            activeTab === 'local'
                              ? STORAGE_TAB_ACTIVE_CLASS_NAME
                              : STORAGE_TAB_INACTIVE_CLASS_NAME,
                            dropTargetTab === 'local' &&
                              STORAGE_TAB_DROP_TARGET_CLASS_NAME,
                          )}
                        >
                          <TfFloppyDisk
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                          Local
                        </button>
                      </div>
                    )}

                    {/* Description text - show when NOT displaying the cloud sync box */}
                    {(!isSignedIn || cloudSyncEnabled) && (
                      <div className="font-base mx-4 min-h-[36px] pb-3 pt-3 font-aeonik-fono text-xs text-content-muted">
                        {!isSignedIn ? (
                          chatStorageScope(null) === 'tab' ? (
                            'Your chats are stored temporarily in this browser tab.'
                          ) : (
                            'Chats stay in this browser and move to your account when you sign in. Use Temporary chat to leave no history.'
                          )
                        ) : showLocalTab ? (
                          "Local chats are stored only on this device and won't sync across devices."
                        ) : (
                          <>
                            <button
                              type="button"
                              aria-expanded={isEncryptionNoteExpanded}
                              aria-controls={ENCRYPTION_NOTE_ID}
                              onClick={() =>
                                setIsEncryptionNoteExpanded((open) => !open)
                              }
                              className="flex w-full items-center gap-2 text-left transition-colors hover:text-content-secondary"
                            >
                              <TfLockLockedAnimated
                                className="h-3 w-3 shrink-0"
                                aria-hidden="true"
                              />
                              <span className="flex-1">
                                Your chats are end-to-end encrypted.
                              </span>
                              <TfChevronDownAnimated
                                className={cn(
                                  'h-3.5 w-3.5 shrink-0 transition-transform',
                                  isEncryptionNoteExpanded && 'rotate-180',
                                )}
                                aria-hidden="true"
                              />
                            </button>
                            <AnimatePresence initial={false}>
                              {isEncryptionNoteExpanded && (
                                <motion.p
                                  id={ENCRYPTION_NOTE_ID}
                                  initial={{ height: 0, opacity: 0 }}
                                  animate={{ height: 'auto', opacity: 1 }}
                                  exit={{ height: 0, opacity: 0 }}
                                  transition={{
                                    duration:
                                      CONSTANTS.SIDEBAR_SECTION_ANIMATION_S,
                                    ease: 'easeInOut',
                                  }}
                                  className="overflow-hidden pl-5"
                                >
                                  <span className="block pt-1.5">
                                    Your chats are synced to the cloud,
                                    encrypted with a key stored only on this
                                    browser. Tinfoil cannot decrypt them.
                                  </span>
                                </motion.p>
                              )}
                            </AnimatePresence>
                          </>
                        )}
                      </div>
                    )}

                    {/* Cloud Sync Setup - show when signed in and cloud sync is OFF */}
                    {isSignedIn && !cloudSyncEnabled && (
                      <div className="px-3 py-2">
                        <p className="text-xs text-content-muted">
                          Chats are only stored locally on this device. Set up
                          end-to-end encrypted cloud sync to back up and access
                          your data across multiple devices.
                        </p>
                        <button
                          onClick={openCloudSyncSetup}
                          className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-border-subtle bg-surface-chat px-3 py-2 text-xs font-medium text-content-primary transition-colors hover:bg-surface-chat/80"
                        >
                          <TfCloudFaceAnimated
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                          Enable Cloud Sync
                        </button>
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Chat List - flows within the unified sidebar scroll area */}
            <AnimatePresence initial={false}>
              {isChatHistoryExpanded && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{
                    duration: CONSTANTS.SIDEBAR_SECTION_ANIMATION_S,
                    ease: 'easeInOut',
                  }}
                  onAnimationComplete={() => revealGrownSection('chats')}
                  className={cn(
                    'relative isolate z-0 flex min-h-0 flex-1 flex-col overflow-hidden',
                    expandedPanelClass,
                  )}
                >
                  <div
                    {...(showStorageTabs
                      ? {
                          id: 'chat-storage-panel',
                          role: 'tabpanel',
                          'aria-labelledby': showLocalTab
                            ? 'chat-local-tab'
                            : 'chat-cloud-tab',
                        }
                      : {})}
                    onDragOver={(e) => {
                      if (
                        e.dataTransfer.types.includes('application/x-chat-id')
                      ) {
                        e.preventDefault()
                        e.dataTransfer.dropEffect = 'move'
                        setIsDropTargetChatList(true)
                      }
                    }}
                    onDragEnter={(e) => {
                      if (
                        e.dataTransfer.types.includes('application/x-chat-id')
                      ) {
                        e.preventDefault()
                        setIsDropTargetChatList(true)
                      }
                    }}
                    onDragLeave={(e) => {
                      // Only clear if leaving the container entirely
                      if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                        setIsDropTargetChatList(false)
                      }
                    }}
                    onDrop={async (e) => {
                      e.preventDefault()
                      const chatId = e.dataTransfer.getData(
                        'application/x-chat-id',
                      )
                      if (chatId) {
                        const chat = chats.find((c) => c.id === chatId)
                        const favoriteDropConsumed = consumeFavoriteDrop({
                          source: draggingChatSource,
                          chatId,
                          pinnedChatIds,
                          onRemoveFavorite,
                        })
                        if (
                          !favoriteDropConsumed &&
                          draggingChatFromProjectId
                        ) {
                          // Dragging from project - remove from project
                          if (showLocalTab && onConvertChatToLocal) {
                            await onConvertChatToLocal(chatId)
                          } else if (onRemoveChatFromProject) {
                            await onRemoveChatFromProject(chatId)
                          }
                        } else if (
                          !favoriteDropConsumed &&
                          chat?.isLocalOnly &&
                          showStorageTabs &&
                          !showLocalTab &&
                          onConvertChatToCloud
                        ) {
                          // Local chat dropped on cloud tab area - convert to cloud
                          await onConvertChatToCloud(chatId)
                        } else if (
                          !favoriteDropConsumed &&
                          chat &&
                          !chat.isLocalOnly &&
                          showLocalTab &&
                          onConvertChatToLocal
                        ) {
                          // Cloud chat dropped on local tab area - convert to local
                          await onConvertChatToLocal(chatId)
                        }
                      }
                      setIsDropTargetChatList(false)
                      clearDragState()
                    }}
                    className={cn(
                      'relative z-10 min-h-0 flex-1 overflow-y-auto',
                      hideScrollbarDuringAnimation && 'scrollbar-hide',
                      isDropTargetChatList &&
                        (isDarkMode
                          ? 'border border-white/30 bg-white/10'
                          : 'border border-gray-400 bg-gray-200/30'),
                    )}
                  >
                    {isClient && (
                      <ChatList
                        chats={sortedChats as ChatItemData[]}
                        isLoading={
                          paginatesCloudChats &&
                          isLoadingChats &&
                          sortedChats.length === 0
                        }
                        error={
                          paginatesCloudChats
                            ? chatListError
                            : localChatListError
                        }
                        onRetry={
                          paginatesCloudChats ? onRetryChats : onRetryLocalChats
                        }
                        currentChatId={currentChatId}
                        currentChatIsBlank={currentChatIsBlank}
                        currentChatIsLocalOnly={currentChatIsLocalOnly}
                        isDarkMode={isDarkMode}
                        pixelateSidebarChatTitles={pixelateSidebarChatTitles}
                        enableTitleAnimation={true}
                        isDraggable={
                          cloudSyncEnabled &&
                          (!!onConvertChatToCloud ||
                            !!onConvertChatToLocal ||
                            (paginatesCloudChats && !!onMoveChatToProject))
                        }
                        // A chat kept on this device joins a project by
                        // moving to the cloud.
                        showMoveToProject={
                          cloudSyncEnabled &&
                          isPremium &&
                          !!onMoveChatToProject &&
                          (paginatesCloudChats || !!onConvertChatToCloud)
                        }
                        getChatHref={(chat) =>
                          chat.isBlankChat
                            ? getNewChatPath({
                                isLocalOnly: chat.isLocalOnly,
                              })
                            : getChatPath(chat.id, {
                                isLocalOnly: chat.isLocalOnly,
                              })
                        }
                        onSelectChat={handleChatSelect}
                        onAfterSelect={undefined}
                        onUpdateTitle={updateChatTitle}
                        onDeleteChat={deleteChat}
                        onDragStart={(chatId) => setDraggingChat(chatId, null)}
                        onDragEnd={() => {
                          clearDragState()
                        }}
                        projects={projects.map((p) => ({
                          id: p.id,
                          name: p.name,
                        }))}
                        onMoveToProject={
                          onMoveChatToProject
                            ? async (chatId, projectId) => {
                                await onMoveChatToProject(chatId, projectId)
                              }
                            : undefined
                        }
                        onConvertToCloud={onConvertChatToCloud}
                        onConvertToLocal={onConvertChatToLocal}
                        pinnedChatIds={pinnedChatIds}
                        onTogglePin={onToggleFavorite}
                        canPinLocalChats={favoritesAvailable}
                        emptyState={
                          showLocalTab ? (
                            <div className="rounded-lg border border-border-subtle bg-surface-sidebar p-4 text-center">
                              <p className="text-sm text-content-muted">
                                No local chats yet
                              </p>
                              <p className="mt-1 text-xs text-content-muted">
                                Start a chat from this tab to keep it only on
                                this device
                              </p>
                            </div>
                          ) : onUnlockChats ? (
                            <div className="rounded-lg border border-border-subtle bg-surface-sidebar p-4 text-center">
                              <p className="text-sm text-content-muted">
                                Your chats are locked
                              </p>
                              <p className="mt-1 text-xs text-content-muted">
                                Unlock your encryption key to see your synced
                                chats
                              </p>
                              <button
                                type="button"
                                onClick={onUnlockChats}
                                className="mt-3 rounded-md bg-primary px-2.5 py-1.5 font-aeonik text-xs font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
                              >
                                Unlock
                              </button>
                            </div>
                          ) : undefined
                        }
                        loadMoreButton={
                          <>
                            {/* Shimmer placeholder while loading or waiting for chats to render */}
                            {isLoadingMore && (
                              <div className="space-y-1 px-2">
                                {[...Array(3)].map((_, i) => (
                                  <div
                                    key={i}
                                    className="animate-pulse rounded-lg px-3 py-2"
                                  >
                                    <div
                                      className={cn(
                                        'mb-1.5 h-3.5 w-3/4 rounded',
                                        isDarkMode
                                          ? 'bg-gray-700'
                                          : 'bg-gray-200',
                                      )}
                                    />
                                    <div
                                      className={cn(
                                        'h-3 w-1/3 rounded',
                                        isDarkMode
                                          ? 'bg-gray-700'
                                          : 'bg-gray-200',
                                      )}
                                    />
                                  </div>
                                ))}
                              </div>
                            )}
                            {shouldShowLoadMore && (
                              <div className="px-3 py-2">
                                <button
                                  type="button"
                                  onClick={() => void loadMoreChats()}
                                  disabled={isLoadingMore}
                                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-border-subtle bg-surface-sidebar px-3 py-2 text-xs font-medium text-content-secondary transition-colors hover:border-border-strong hover:text-content-primary disabled:cursor-wait disabled:opacity-60"
                                >
                                  {isLoadingMore && (
                                    <PiSpinner className="h-3.5 w-3.5 animate-spin" />
                                  )}
                                  {isLoadingMore
                                    ? 'Loading chats...'
                                    : 'Load more chats'}
                                </button>
                              </div>
                            )}
                            {isSignedIn &&
                              !shouldShowLoadMore &&
                              !hasMoreRemote &&
                              hasAttemptedLoadMore && (
                                <div className="px-3 py-2 text-center text-xs text-content-muted">
                                  No more chats
                                </div>
                              )}
                          </>
                        }
                      />
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* App Store button for iOS users - pinned below the scroll area */}
        {isClient && isIOS && !nativeAppDismissed && (
          <div className="relative z-10 flex-none border-t border-border-subtle p-3">
            <button
              type="button"
              onClick={() => {
                setNativeAppDismissed(true)
                try {
                  localStorage.setItem(USER_PREFS_NATIVE_APP_DISMISSED, 'true')
                } catch {}
              }}
              aria-label="Dismiss"
              className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center text-content-muted transition-colors hover:text-content-primary"
            >
              <TfBoxX className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="text-center">
              <p
                className={`mb-2 text-sm font-medium ${'text-content-secondary'}`}
              >
                Get the native app
              </p>
              <a
                href="https://apps.apple.com/app/tinfoil/id6745201750"
                target="_blank"
                rel="noopener noreferrer"
                className="block w-full"
              >
                <img
                  src={
                    isDarkMode ? '/appstore-dark.svg' : '/appstore-light.svg'
                  }
                  alt="Download on the App Store"
                  className="mx-auto h-10 w-auto transition-opacity hover:opacity-80"
                />
              </a>
            </div>
          </div>
        )}

        {/* Account menu: settings, sync, help. Pinned below the scroll area. */}
        <div className="relative z-10 mt-auto flex-none border-t border-border-subtle bg-surface-sidebar p-2">
          <SidebarAccountMenu
            isSidebarOpen={isOpen}
            isSignedIn={Boolean(isSignedIn)}
            isPremium={Boolean(isPremium)}
            isDarkMode={isDarkMode}
            syncNeedsAttention={keyLocked}
            onOpenSettings={(tab) => onSettingsClick?.(tab)}
            onReportBug={() => onReportBugClick?.()}
          />
        </div>
      </SidebarPanel>

      {/* Mobile overlay */}
      {isOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50 md:hidden"
          onClick={() => setIsOpen(false)}
        />
      )}

      {artifactsAvailable && (
        <ArtifactsModal
          isOpen={isArtifactsOpen}
          onClose={() => setIsArtifactsOpen(false)}
          onOpenChat={(chatId) => {
            handleChatSelect(chatId)
            if (isMobile) setIsOpen(false)
          }}
        />
      )}
    </>
  )
})
