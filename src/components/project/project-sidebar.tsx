'use client'

import { ChatList, type ChatItemData } from '@/components/chat/chat-list'
import { updatedLabel } from '@/components/chat/chat-list-utils'
import { ChatOrderMenu } from '@/components/chat/chat-order-menu'
import {
  FilePreview,
  imageDataUrl,
} from '@/components/chat/components/file-preview'
import { useDrag } from '@/components/chat/drag-context'
import { consumeFavoriteDrop } from '@/components/chat/favorite-drag'
import { isResolvedFavoriteChat } from '@/components/chat/favorite-view'
import type { SettingsTab } from '@/components/chat/settings-modal'
import { SidebarAccountMenu } from '@/components/chat/sidebar-account-menu'
import {
  SIDEBAR_PANEL_ID,
  SidebarPanel,
  SidebarRail,
} from '@/components/chat/sidebar-layout'
import { TypingAnimation } from '@/components/chat/typing-animation'
import { uploadErrorMessage } from '@/components/chat/upload-error'
import { useFavoriteDropTarget } from '@/components/chat/use-favorite-drop-target'
import { Link } from '@/components/link'
import { projectsByActivity } from '@/components/project/project-activity'
import { cn } from '@/components/ui/utils'
import {
  getProjectColor,
  PROJECT_COLOR_SIDEBAR_TINT_OPACITY,
  projectColorTintLayer,
} from '@/constants/project-colors'
import {
  UI_EXPAND_PROJECT_DOCUMENTS,
  UI_SIDEBAR_FAVORITES_EXPANDED,
} from '@/constants/storage-keys'
import { toast } from '@/hooks/use-toast'
import { useChatOrder } from '@/services/harness/chat-order'
import { acceptOf } from '@/services/harness/composer'
import { useHarness } from '@/services/harness/provider'
import { listedTime } from '@/services/harness/view-model'
import type { Project, ProjectDocument } from '@/types/project'
import { logError } from '@/utils/error-handling'
import { formatFileSize } from '@/utils/format-file-size'
import {
  getChatPath,
  getNewChatPath,
  isPlainPrimaryClick,
} from '@/utils/navigation'
import { saveDownload } from '@/utils/save-download'
import { useAuth } from '@clerk/react'
import {
  TfDocument,
  TfDocumentPlus,
  TfDownload,
  TfRefreshTwoArrows,
  TfTrash,
} from '@tinfoilsh/tinfoil-icons'
import {
  TfArrowLeftAnimated,
  TfChat2Animated,
  TfChevronDownAnimated,
  TfChevronRightAnimated,
  TfFolderAnimated,
  TfSidebarCloseAnimated,
  TfSidebarOpenAnimated,
  TfThumbtackAnimated,
  TfWriting2Animated,
  TfWritingAnimated,
} from '@tinfoilsh/tinfoil-icons/animated'
import { AnimatePresence, motion } from 'framer-motion'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { ProjectActions } from './project-actions'
import { useProject } from './project-context'

const MOBILE_BREAKPOINT = 1024
const FAVORITES_PANEL_ID = 'project-sidebar-favorites-panel'
const SECTION_HEADER_CLASS_NAME =
  'relative z-10 mx-2 flex w-[calc(100%-1rem)] items-center justify-between rounded-lg border bg-surface-sidebar px-4 py-3 text-sm text-content-secondary transition-colors hover:border-border-subtle hover:text-content-primary'
const DOCUMENT_ACTION_CLASS_NAME =
  'rounded p-1 text-content-muted transition-colors hover:bg-surface-muted hover:text-content-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50'

interface ProjectChat {
  id: string
  title: string
  messageCount: number
  createdAt?: Date
  updatedAt?: string
  activityAt?: string
  projectId?: string
  isBlankChat?: boolean
  isTemporary?: boolean
  activeRun?: { runId: string } | null
  flagged?: boolean
}

interface ProjectOption {
  id: string
  name: string
}

interface ProjectSidebarProps {
  isOpen: boolean
  setIsOpen: (isOpen: boolean) => void
  project: Project | null
  loadingProjectId?: string
  projectName?: string
  isLoading?: boolean
  isLoadingChats?: boolean
  chatListError?: string | null
  onRetryChats?: () => void
  isDarkMode: boolean
  pixelateSidebarChatTitles: boolean
  onExitProject: () => void
  onExitProjectWhileDragging?: () => void
  onNewChat: () => void
  onSelectChat: (chatId: string) => void
  currentChatId?: string
  isClient: boolean
  chats?: ProjectChat[]
  deleteChat?: (chatId: string) => void
  updateChatTitle?: (chatId: string, newTitle: string) => void
  onRemoveChatFromProject?: (chatId: string) => Promise<void>
  onDeleteProjectChats?: (projectId: string) => Promise<void>
  onAddChatToProject?: (chatId: string) => Promise<void>
  onMoveChatToProject?: (chatId: string, projectId: string) => Promise<void>
  projects?: ProjectOption[]
  onSettingsClick?: (tab?: SettingsTab) => void
  onReportBugClick?: () => void
  favoriteChats?: ChatItemData[]
  pinnedChatIds?: readonly string[]
  onToggleFavorite?: (chat: ChatItemData) => void | Promise<void>
  onRemoveFavorite?: (chatId: string) => void
  onOpenFavorite?: (chat: ChatItemData) => void | Promise<void>
  windowWidth: number
  isPremium?: boolean
  hasMore?: boolean
  onLoadMore?: () => Promise<void>
}

function Shimmer({ className }: { className?: string }) {
  return (
    <div
      className={cn('animate-pulse rounded bg-content-muted/20', className)}
    />
  )
}

export const ProjectSidebar = memo(function ProjectSidebar({
  isOpen,
  setIsOpen,
  project,
  loadingProjectId,
  projectName,
  isLoading,
  isLoadingChats = false,
  chatListError,
  onRetryChats,
  isDarkMode,
  pixelateSidebarChatTitles,
  onExitProject,
  onExitProjectWhileDragging,
  onNewChat,
  onSelectChat,
  currentChatId,
  isClient,
  chats: chatsProp,
  deleteChat,
  updateChatTitle,
  onRemoveChatFromProject,
  onDeleteProjectChats,
  onAddChatToProject,
  onMoveChatToProject,
  projects = [],
  onSettingsClick,
  onReportBugClick,
  favoriteChats = [],
  pinnedChatIds = [],
  onToggleFavorite,
  onRemoveFavorite,
  onOpenFavorite,
  windowWidth,
  isPremium = false,
  hasMore,
  onLoadMore,
}: ProjectSidebarProps) {
  const { isSignedIn } = useAuth()
  const { cloud: cloudSyncEnabled, keyLocked, keyReady, session } = useHarness()
  const { order: chatOrder, offered: chatOrderOffered } = useChatOrder()
  const {
    draggingChatId,
    draggingChatSource,
    setDraggingChat,
    clearDragState,
  } = useDrag()
  const {
    projectDocuments,
    uploadDocument,
    replaceDocument,
    downloadDocument,
    removeDocument,
    updateProject,
    loading: contextLoading,
    uploadingFiles: contextUploadingFiles,
    addUploadingFile,
    removeUploadingFile,
  } = useProject()
  const [isFavoritesExpanded, setIsFavoritesExpanded] = useState(false)
  const hasLoadedFavoritesExpandedRef = useRef(false)
  const [documentsExpanded, setDocumentsExpanded] = useState(false)

  const [isSaving, setIsSaving] = useState(false)

  const [isEditingProjectName, setIsEditingProjectName] = useState(false)
  const [editingProjectName, setEditingProjectName] = useState(
    project?.name ?? '',
  )

  const [displayProjectName, setDisplayProjectName] = useState(
    project?.name ?? '',
  )
  const [isAnimatingName, setIsAnimatingName] = useState(false)
  const [animationFromName, setAnimationFromName] = useState('')
  const [animationToName, setAnimationToName] = useState('')
  const prevProjectNameRef = useRef(project?.name ?? '')
  // Track manual edits to skip animation when the project prop updates
  const skipNextAnimationRef = useRef(false)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const replacementInputRef = useRef<HTMLInputElement>(null)
  // The document the next file picked replaces.
  const replacedDocumentIdRef = useRef<string | null>(null)
  const [downloadingDocIds, setDownloadingDocIds] = useState<
    ReadonlySet<string>
  >(() => new Set())
  const [replacingDocIds, setReplacingDocIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  const favoritesSectionRef = useRef<HTMLElement>(null)
  const exitHoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [isExitButtonDragHover, setIsExitButtonDragHover] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [isDropTargetChatList, setIsDropTargetChatList] = useState(false)

  const [isMac, setIsMac] = useState(false)
  useEffect(() => {
    setIsMac(/Mac|iPod|iPhone|iPad/.test(navigator.platform))
  }, [])
  const modKey = isMac ? '⌘' : 'Ctrl+'

  useEffect(() => {
    if (project) {
      setEditingProjectName(project.name)

      const shouldAnimate =
        prevProjectNameRef.current !== project.name &&
        prevProjectNameRef.current !== '' &&
        !skipNextAnimationRef.current

      if (shouldAnimate) {
        setAnimationFromName(prevProjectNameRef.current)
        setAnimationToName(project.name)
        setIsAnimatingName(true)
      } else {
        setDisplayProjectName(project.name)
        prevProjectNameRef.current = project.name
      }
      skipNextAnimationRef.current = false
    }
  }, [project])

  // Expand documents section when signal is set (from file upload to project context)
  useEffect(() => {
    if (!hasLoadedFavoritesExpandedRef.current) {
      hasLoadedFavoritesExpandedRef.current = true
      const stored = sessionStorage.getItem(UI_SIDEBAR_FAVORITES_EXPANDED)
      if (stored !== null) setIsFavoritesExpanded(stored === 'true')
      return
    }
    sessionStorage.setItem(
      UI_SIDEBAR_FAVORITES_EXPANDED,
      isFavoritesExpanded ? 'true' : 'false',
    )
  }, [isFavoritesExpanded])

  useEffect(() => {
    if (isOpen) {
      const shouldExpandDocs = sessionStorage.getItem(
        UI_EXPAND_PROJECT_DOCUMENTS,
      )
      if (shouldExpandDocs === 'true') {
        setDocumentsExpanded(true)
        sessionStorage.removeItem(UI_EXPAND_PROJECT_DOCUMENTS)
      }
    }
    // An upload started while the sidebar is open asks for its documents too.
  }, [isOpen, contextUploadingFiles.length])

  const handleSaveProjectName = useCallback(async () => {
    if (!project || isSaving) return
    if (editingProjectName.trim() && editingProjectName !== project.name) {
      setIsSaving(true)
      const newName = editingProjectName.trim()
      // Skip animation when the project prop updates after save
      skipNextAnimationRef.current = true
      try {
        await updateProject(project.id, {
          name: newName,
        })
      } catch {
        // Reset the skip flag on failure since no update will occur
        skipNextAnimationRef.current = false
        toast({
          title: 'Failed to save project name',
          description: 'The project name could not be saved. Please try again.',
          variant: 'destructive',
        })
      } finally {
        setIsSaving(false)
      }
    }
    setIsEditingProjectName(false)
  }, [editingProjectName, isSaving, project, updateProject])

  const handleNameAnimationComplete = useCallback(() => {
    if (project) {
      setDisplayProjectName(project.name)
      setIsAnimatingName(false)
      prevProjectNameRef.current = project.name
    }
  }, [project])

  // Uploads files as the project's documents, or as the new version of the
  // document one replaces.
  const uploadFiles = useCallback(
    async (fileArray: File[], replacedDocumentId?: string) => {
      const uploadIds = fileArray.map(() => crypto.randomUUID())

      fileArray.forEach((file, i) => {
        addUploadingFile({
          id: uploadIds[i],
          name: file.name,
          size: file.size,
        })
      })

      if (replacedDocumentId) {
        setReplacingDocIds((current) => {
          const next = new Set(current)
          next.add(replacedDocumentId)
          return next
        })
      }

      await Promise.all(
        fileArray.map(async (file, index) => {
          try {
            if (replacedDocumentId)
              await replaceDocument(replacedDocumentId, file)
            else await uploadDocument(file, '')
          } catch (cause) {
            toast({
              title: 'Upload failed',
              description: uploadErrorMessage(
                cause,
                'Unable to upload document.',
              ),
              variant: 'destructive',
            })
          } finally {
            removeUploadingFile(uploadIds[index])
            if (replacedDocumentId) {
              setReplacingDocIds((current) => {
                if (!current.has(replacedDocumentId)) return current
                const next = new Set(current)
                next.delete(replacedDocumentId)
                return next
              })
            }
          }
        }),
      )
    },
    [uploadDocument, replaceDocument, addUploadingFile, removeUploadingFile],
  )

  const handleFileUpload = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files
      if (!files || files.length === 0) return

      await uploadFiles(Array.from(files))

      e.target.value = ''
    },
    [uploadFiles],
  )

  const handleReplaceDocument = useCallback((docId: string) => {
    replacedDocumentIdRef.current = docId
    replacementInputRef.current?.click()
  }, [])

  const handleReplacementPicked = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0]
      const replacedDocumentId = replacedDocumentIdRef.current
      replacedDocumentIdRef.current = null
      if (!file || !replacedDocumentId) return

      await uploadFiles([file], replacedDocumentId)

      e.target.value = ''
    },
    [uploadFiles],
  )

  const handleChatSelect = useCallback(
    (chatId: string) => {
      onSelectChat(chatId)
      if (windowWidth < MOBILE_BREAKPOINT) {
        setIsOpen(false)
      }
    },
    [onSelectChat, windowWidth, setIsOpen],
  )

  const handleNewChat = useCallback(() => {
    onNewChat()
    if (windowWidth < MOBILE_BREAKPOINT) {
      setIsOpen(false)
    }
  }, [onNewChat, windowWidth, setIsOpen])

  const resolvedProjectId = project?.id ?? loadingProjectId
  const newChatHref = getNewChatPath({ projectId: resolvedProjectId })

  const handleRemoveDocument = useCallback(
    async (docId: string) => {
      try {
        await removeDocument(docId)
      } catch {
        toast({
          title: 'Failed to delete document',
          description: 'The document could not be deleted. Please try again.',
          variant: 'destructive',
        })
      }
    },
    [removeDocument],
  )

  const handleDownloadDocument = useCallback(
    async (doc: ProjectDocument) => {
      if (downloadingDocIds.has(doc.id)) return
      setDownloadingDocIds((current) => {
        const next = new Set(current)
        next.add(doc.id)
        return next
      })
      try {
        const file = await downloadDocument(doc)
        saveDownload(file, file.name)
      } catch {
        toast({
          title: 'Failed to download document',
          description:
            'The document could not be downloaded. Please try again.',
          variant: 'destructive',
        })
      } finally {
        setDownloadingDocIds((current) => {
          if (!current.has(doc.id)) return current
          const next = new Set(current)
          next.delete(doc.id)
          return next
        })
      }
    },
    [downloadDocument, downloadingDocIds],
  )

  const handleDeleteChat = useCallback(
    (chatId: string) => {
      if (deleteChat) {
        deleteChat(chatId)
      }
    },
    [deleteChat],
  )

  // Convert chatsProp to ChatItemData format and sort by latest activity.
  // In the created order, each chat is placed by when it was created.
  const listedAt = listedTime(chatOrder)
  const projectChats: ChatItemData[] = (chatsProp || [])
    .filter((c) => !c.isBlankChat)
    .sort((a, b) => listedAt(b) - listedAt(a))
    .map((c) => ({
      id: c.id,
      title: c.title,
      messageCount: c.messageCount,
      projectId: c.projectId,
      isTemporary: c.isTemporary,
      activeRun: c.activeRun,
      flagged: c.flagged,
    }))

  const projectLastActiveAt = project
    ? projectsByActivity([project], chatsProp ?? [])[0].activityAt
    : undefined

  const resolvedFavoriteChats = favoriteChats.filter(
    (chat) =>
      isResolvedFavoriteChat(chat) &&
      Boolean(resolvedProjectId) &&
      chat.projectId === resolvedProjectId,
  )

  const favoriteDropChats = [...projectChats, ...resolvedFavoriteChats]
  const { isFavoriteDropTarget, favoriteDropTargetProps } =
    useFavoriteDropTarget({
      chats: favoriteDropChats,
      pinnedChatIds,
      draggingChatId,
      onToggleFavorite,
      onActivate: () => setIsFavoritesExpanded(true),
      clearDragState,
    })

  const isMobile = windowWidth < MOBILE_BREAKPOINT

  const sidebarTintColor = getProjectColor(project?.color)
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
  const expandedPanelClass = 'bg-surface-sidebar-panel'

  return (
    <>
      {/* Collapsed sidebar rail - always visible on desktop when sidebar is closed */}
      {!isMobile && (
        <SidebarRail
          isOpen={isOpen}
          style={sidebarTintStyle}
          aria-label="Project navigation"
        >
          {/* Folder icon - shows expand icon on hover */}
          <div className="flex h-16 flex-none items-center justify-center">
            <button
              onClick={() => setIsOpen(true)}
              className="group/logo relative rounded-lg p-2"
              aria-label="Expand sidebar"
              aria-expanded={isOpen}
              aria-controls={SIDEBAR_PANEL_ID}
              data-sidebar-toggle
            >
              <TfFolderAnimated
                className="h-6 w-6 !text-content-secondary group-hover/logo:opacity-0"
                aria-hidden="true"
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
                  onNewChat()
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

            {isSignedIn && cloudSyncEnabled && (
              <div className="group relative" {...favoriteDropTargetProps}>
                <button
                  onClick={() => {
                    setIsFavoritesExpanded(true)
                    setIsOpen(true)
                    requestAnimationFrame(() =>
                      favoritesSectionRef.current?.scrollIntoView({
                        block: 'start',
                      }),
                    )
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
          </div>
        </SidebarRail>
      )}

      <SidebarPanel
        as="div"
        isOpen={isOpen}
        isMobile={isMobile}
        style={sidebarTintStyle}
        onDismiss={() => setIsOpen(false)}
      >
        {/* Header: the editable project title takes the logo's slot */}
        <div className="flex h-16 flex-none items-center justify-between gap-2 border-b border-border-subtle px-4 py-3">
          <div className="flex min-w-0 flex-1 flex-col">
            {isLoading ? (
              <div className="space-y-1">
                <h2 className="truncate font-aeonik text-base font-semibold leading-5 text-content-primary">
                  {projectName || 'Loading...'}
                </h2>
                <Shimmer className="h-3 w-32" />
              </div>
            ) : isEditingProjectName && project ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  handleSaveProjectName()
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={editingProjectName}
                  onChange={(e) => setEditingProjectName(e.target.value)}
                  onBlur={handleSaveProjectName}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault()
                      setEditingProjectName(project.name)
                      setIsEditingProjectName(false)
                    }
                  }}
                  autoFocus
                  aria-label="Project name"
                  className={cn(
                    'w-full rounded-md border px-2 py-1 font-aeonik text-base font-semibold leading-5',
                    isDarkMode
                      ? 'border-border-strong bg-surface-chat text-content-primary'
                      : 'border-border-subtle bg-white text-content-primary',
                    'focus:outline-none focus:ring-1 focus:ring-border-strong',
                  )}
                />
              </form>
            ) : project ? (
              <>
                <h2 className="font-aeonik text-base font-semibold leading-5 text-content-primary">
                  <button
                    type="button"
                    onClick={() => setIsEditingProjectName(true)}
                    className="group flex max-w-full items-center gap-2 text-left"
                    title="Rename project"
                  >
                    <span className="truncate">
                      {isAnimatingName ? (
                        <TypingAnimation
                          fromText={animationFromName}
                          toText={animationToName}
                          onComplete={handleNameAnimationComplete}
                        />
                      ) : (
                        displayProjectName
                      )}
                    </span>
                    <TfWritingAnimated
                      className="h-4 w-4 shrink-0 !text-content-muted opacity-0 transition-opacity group-hover:opacity-100"
                      aria-hidden="true"
                    />
                  </button>
                </h2>
                {updatedLabel(projectLastActiveAt) && (
                  <p className="truncate font-aeonik-fono text-xs leading-4 text-content-muted">
                    {updatedLabel(projectLastActiveAt)}
                  </p>
                )}
              </>
            ) : null}
          </div>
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

        {/* Main sidebar content - a single scroll area so tall sections
            (like the expanded Project Settings panel) can never clip
            content such as the Save button out of reach. */}
        <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
          {/* Exit project sits above New chat so leaving the project is the
              first action in the sidebar. */}
          <div className="relative z-20 flex flex-none items-center gap-2 px-2 pt-2">
            <button
              type="button"
              onClick={onExitProject}
              onDragEnter={(e) => {
                if (e.dataTransfer.types.includes('application/x-chat-id')) {
                  e.preventDefault()
                  setIsExitButtonDragHover(true)
                  if (exitHoverTimerRef.current) {
                    clearTimeout(exitHoverTimerRef.current)
                  }
                  if (draggingChatSource !== 'favorites') {
                    exitHoverTimerRef.current = setTimeout(() => {
                      onExitProjectWhileDragging?.()
                    }, 400)
                  }
                }
              }}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes('application/x-chat-id')) {
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                }
              }}
              onDragLeave={() => {
                setIsExitButtonDragHover(false)
                if (exitHoverTimerRef.current) {
                  clearTimeout(exitHoverTimerRef.current)
                  exitHoverTimerRef.current = null
                }
              }}
              onDrop={(e) => {
                e.preventDefault()
                setIsExitButtonDragHover(false)
                if (exitHoverTimerRef.current) {
                  clearTimeout(exitHoverTimerRef.current)
                  exitHoverTimerRef.current = null
                }
                const chatId = e.dataTransfer.getData('application/x-chat-id')
                if (chatId) {
                  consumeFavoriteDrop({
                    source: draggingChatSource,
                    chatId,
                    pinnedChatIds,
                    onRemoveFavorite,
                  })
                }
                clearDragState()
              }}
              className={cn(
                'inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-1.5 text-sm text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong focus-visible:ring-offset-2 focus-visible:ring-offset-surface-sidebar',
                isExitButtonDragHover &&
                  'bg-primary-active ring-2 ring-ring/30',
              )}
            >
              <TfArrowLeftAnimated className="h-4 w-4" aria-hidden="true" />
              <span className="font-aeonik font-medium">Exit Project</span>
            </button>
          </div>

          <div className="relative z-20 flex flex-none items-center gap-2 px-2 py-2">
            <Link
              href={newChatHref}
              aria-current={!currentChatId ? 'page' : undefined}
              onClick={(e) => {
                if (!isPlainPrimaryClick(e)) return
                e.preventDefault()
                if (!currentChatId) return
                handleNewChat()
              }}
              className={cn(
                'flex min-w-0 flex-1 items-center justify-between rounded-lg border px-2 py-2 text-sm transition-all duration-200',
                !currentChatId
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

          <ProjectActions
            key={resolvedProjectId}
            project={isLoading ? null : project}
            showArtifacts={Boolean(
              session?.features.artifacts && cloudSyncEnabled && keyReady,
            )}
            onOpenChat={handleChatSelect}
            isDarkMode={isDarkMode}
            onExitProject={onExitProject}
            onDeleteProjectChats={onDeleteProjectChats}
            onNewChat={onNewChat}
          />
          <hr className="mx-4 mt-3 border-border-subtle" />

          {isSignedIn && cloudSyncEnabled && (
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
                onClick={() => setIsFavoritesExpanded((expanded) => !expanded)}
                className={cn(
                  SECTION_HEADER_CLASS_NAME,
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
              <AnimatePresence initial={false}>
                {isFavoritesExpanded && (
                  <motion.div
                    id={FAVORITES_PANEL_ID}
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2, ease: 'easeInOut' }}
                    className={cn(
                      '-mt-3 overflow-hidden rounded-t-lg pt-3',
                      expandedPanelClass,
                    )}
                  >
                    {resolvedFavoriteChats.length > 0 ? (
                      <ChatList
                        chats={resolvedFavoriteChats}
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
                          const favorite = resolvedFavoriteChats.find(
                            (chat) => chat.id === chatId,
                          )
                          if (favorite) {
                            void onOpenFavorite?.(favorite)
                            if (isMobile) setIsOpen(false)
                          }
                        }}
                        onUpdateTitle={updateChatTitle}
                        onDeleteChat={handleDeleteChat}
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
                  </motion.div>
                )}
              </AnimatePresence>
            </section>
          )}

          {/* Documents Section */}
          <div className="relative z-10 mt-2 flex-none">
            <button
              type="button"
              aria-expanded={documentsExpanded && !isLoading}
              onClick={() =>
                !isLoading && setDocumentsExpanded(!documentsExpanded)
              }
              disabled={isLoading}
              className={cn(
                SECTION_HEADER_CLASS_NAME,
                documentsExpanded && !isLoading
                  ? 'border-border-subtle'
                  : 'border-transparent',
                isLoading
                  ? 'cursor-default opacity-50'
                  : 'text-content-secondary hover:text-content-primary',
              )}
            >
              <span className="flex items-center gap-2">
                <TfDocument className="h-4 w-4" aria-hidden="true" />
                <span className="font-aeonik font-medium">
                  Documents {isLoading ? '' : `(${projectDocuments.length})`}
                </span>
              </span>
              {documentsExpanded && !isLoading ? (
                <TfChevronDownAnimated className="h-4 w-4" aria-hidden="true" />
              ) : (
                <TfChevronRightAnimated
                  className="h-4 w-4"
                  aria-hidden="true"
                />
              )}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={handleFileUpload}
              disabled={contextLoading}
              accept={acceptOf(session?.composer.projectDocuments)}
            />
            <input
              ref={replacementInputRef}
              type="file"
              className="hidden"
              onChange={handleReplacementPicked}
              disabled={contextLoading}
              accept={acceptOf(session?.composer.projectDocuments)}
            />

            <AnimatePresence initial={false}>
              {documentsExpanded && !isLoading && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2, ease: 'easeInOut' }}
                  className={cn(
                    '-mt-3 overflow-hidden rounded-t-lg pt-3',
                    expandedPanelClass,
                  )}
                >
                  <div className="px-2 py-3">
                    {/* Drag and drop zone - at top */}
                    <button
                      type="button"
                      aria-label="Upload documents"
                      onClick={() =>
                        !contextLoading && fileInputRef.current?.click()
                      }
                      disabled={contextLoading}
                      className={cn(
                        'flex w-full flex-col items-center justify-center rounded-lg border-2 border-dashed px-4 transition-colors',
                        contextLoading
                          ? 'cursor-not-allowed opacity-50'
                          : 'cursor-pointer',
                        projectDocuments.length > 0 ||
                          contextUploadingFiles.length > 0
                          ? 'mb-2 py-3'
                          : 'py-6',
                        isDarkMode
                          ? 'border-border-strong hover:border-brand-accent-light/50 hover:bg-surface-chat'
                          : 'border-border-subtle hover:border-brand-accent-dark/50 hover:bg-surface-sidebar',
                      )}
                    >
                      <TfDocumentPlus
                        className={cn(
                          'h-5 w-5',
                          projectDocuments.length === 0 &&
                            contextUploadingFiles.length === 0 &&
                            'mb-2 h-6 w-6',
                          isDarkMode
                            ? 'text-content-muted'
                            : 'text-content-muted',
                        )}
                        aria-hidden="true"
                      />
                      {projectDocuments.length === 0 &&
                        contextUploadingFiles.length === 0 && (
                          <>
                            <span className="text-center font-aeonik-fono text-xs text-content-muted">
                              Click to upload
                            </span>
                            <span className="mt-1 text-center font-aeonik-fono text-[10px] text-content-muted">
                              PDF, TXT, MD, DOCX, XLSX, PPTX, HTML, CSV, images
                            </span>
                          </>
                        )}
                    </button>

                    {/* Document list */}
                    {(projectDocuments.length > 0 ||
                      contextUploadingFiles.length > 0) && (
                      <div className="space-y-1">
                        {/* Uploading placeholder documents - newest at top */}
                        {[...contextUploadingFiles].reverse().map((file) => (
                          <div
                            key={file.id}
                            className={cn(
                              'flex items-center gap-2 rounded-md px-2 py-1.5 opacity-70',
                              isDarkMode
                                ? 'bg-surface-chat'
                                : 'bg-surface-sidebar',
                            )}
                          >
                            <FilePreview
                              filename={file.name}
                              size="sm"
                              isBusy
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-aeonik-fono text-xs text-content-primary">
                                {file.name}
                              </div>
                              <div className="font-aeonik-fono text-[10px] text-content-muted">
                                Uploading...
                              </div>
                            </div>
                          </div>
                        ))}
                        {/* Existing documents - newest at top */}
                        {[...projectDocuments].reverse().map((doc) => {
                          const isDownloading = downloadingDocIds.has(doc.id)
                          const isReplacing = replacingDocIds.has(doc.id)
                          const isBusy = isDownloading || isReplacing
                          const docStatus = isReplacing
                            ? 'Updating…'
                            : isDownloading
                              ? 'Downloading…'
                              : !doc.hasText && !doc.content?.trim()
                                ? 'No readable content'
                                : formatFileSize(doc.sizeBytes)
                          return (
                            <div
                              key={doc.id}
                              aria-busy={isBusy || undefined}
                              className={cn(
                                'flex items-center gap-2 rounded-md px-2 py-1.5',
                                isDarkMode
                                  ? 'bg-surface-chat'
                                  : 'bg-surface-sidebar',
                                isBusy && 'opacity-75',
                              )}
                            >
                              <FilePreview
                                filename={doc.filename}
                                imageSrc={imageDataUrl(
                                  doc.thumbnailBase64,
                                  'image/jpeg',
                                )}
                                textContent={doc.content}
                                size="sm"
                                isBusy={isBusy}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="truncate font-aeonik-fono text-xs text-content-primary">
                                  {doc.filename}
                                </div>
                                <div className="font-aeonik-fono text-[10px] text-content-muted">
                                  {docStatus}
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => handleDownloadDocument(doc)}
                                  disabled={
                                    isBusy ||
                                    (!doc.hasFile &&
                                      !doc.hasText &&
                                      !doc.content)
                                  }
                                  title="Download"
                                  aria-label={`Download ${doc.filename || 'unavailable document'}`}
                                  className={DOCUMENT_ACTION_CLASS_NAME}
                                >
                                  <TfDownload
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                </button>
                                {session?.features.documentVersions && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleReplaceDocument(doc.id)
                                    }
                                    disabled={contextLoading || isBusy}
                                    title="Update with new version"
                                    aria-label={`Replace ${doc.filename || 'unavailable document'}`}
                                    className={DOCUMENT_ACTION_CLASS_NAME}
                                  >
                                    <TfRefreshTwoArrows
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleRemoveDocument(doc.id)}
                                  disabled={contextLoading}
                                  title="Remove"
                                  aria-label={`Remove ${doc.filename || 'unavailable document'}`}
                                  className={cn(
                                    'rounded p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                    isDarkMode
                                      ? 'text-content-muted hover:bg-surface-muted hover:text-red-400'
                                      : 'text-content-muted hover:bg-surface-muted hover:text-red-600',
                                    contextLoading &&
                                      'cursor-not-allowed opacity-50',
                                  )}
                                >
                                  <TfTrash
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                </button>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <hr className="mx-4 mt-3 border-border-subtle" />

          {/* Chat History Header */}
          <section className="relative z-10 mt-2 flex min-h-48 flex-1 flex-col">
            <div className="relative z-10 mx-2 flex-none rounded-lg border border-border-subtle bg-surface-sidebar px-4 py-3">
              <h3 className="flex items-center gap-2 font-aeonik text-sm font-medium text-content-primary">
                <TfChat2Animated className="h-4 w-4" aria-hidden="true" />
                <span>Project Chats</span>
              </h3>
              {chatOrderOffered && (
                <ChatOrderMenu
                  order={chatOrder}
                  className="absolute right-2 top-1/2 -translate-y-1/2"
                />
              )}
            </div>
            <div
              className={cn(
                'relative z-0 -mt-3 flex min-h-0 flex-1 flex-col overflow-hidden rounded-t-lg pt-3',
                expandedPanelClass,
              )}
            >
              <p className="flex-none border-b border-border-subtle px-4 py-3 font-aeonik-fono text-xs text-content-muted">
                Chats in this project share context and documents.
              </p>

              {/* Scrollable Chat List */}
              <div
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes('application/x-chat-id')) {
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'move'
                    setIsDropTargetChatList(true)
                  }
                }}
                onDragEnter={(e) => {
                  if (e.dataTransfer.types.includes('application/x-chat-id')) {
                    e.preventDefault()
                    setIsDropTargetChatList(true)
                  }
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setIsDropTargetChatList(false)
                  }
                }}
                onDrop={async (e) => {
                  e.preventDefault()
                  setIsDropTargetChatList(false)
                  const chatId = e.dataTransfer.getData('application/x-chat-id')
                  const favoriteDropConsumed = chatId
                    ? consumeFavoriteDrop({
                        source: draggingChatSource,
                        chatId,
                        pinnedChatIds,
                        onRemoveFavorite,
                      })
                    : false
                  if (!favoriteDropConsumed && chatId && onAddChatToProject) {
                    await onAddChatToProject(chatId)
                  }
                  clearDragState()
                }}
                className={cn(
                  'relative z-10 min-h-0 flex-1 overflow-y-auto overscroll-contain',
                  isDropTargetChatList &&
                    (isDarkMode
                      ? 'border border-white/30 bg-white/10'
                      : 'border border-gray-400 bg-gray-200/30'),
                )}
              >
                <ChatList
                  chats={projectChats}
                  currentChatId={currentChatId}
                  currentChatIsBlank={!currentChatId}
                  isDarkMode={isDarkMode}
                  pixelateSidebarChatTitles={pixelateSidebarChatTitles}
                  isLoading={
                    (isLoading || isLoadingChats) && projectChats.length === 0
                  }
                  error={chatListError}
                  onRetry={onRetryChats}
                  emptyState={
                    <p className="text-sm text-content-muted">
                      No chats in this project yet.
                    </p>
                  }
                  enableTitleAnimation={true}
                  animatedDeleteConfirmation={false}
                  isDraggable={!!onRemoveChatFromProject}
                  showMoveToProject={
                    !!onMoveChatToProject && projects.length > 0
                  }
                  projects={projects.filter((p) => p.id !== project?.id)}
                  getChatHref={(chat) =>
                    chat.isBlankChat
                      ? newChatHref
                      : resolvedProjectId
                        ? getChatPath(chat.id, { projectId: resolvedProjectId })
                        : undefined
                  }
                  onSelectChat={(chatId) => {
                    if (chatId.startsWith('blank-') || chatId === '') {
                      handleNewChat()
                    } else {
                      handleChatSelect(chatId)
                    }
                  }}
                  onUpdateTitle={updateChatTitle}
                  onDeleteChat={handleDeleteChat}
                  onDragStart={(chatId) =>
                    setDraggingChat(chatId, project?.id ?? null)
                  }
                  onDragEnd={() => clearDragState()}
                  onMoveToProject={onMoveChatToProject}
                  onRemoveFromProject={onRemoveChatFromProject}
                  pinnedChatIds={pinnedChatIds}
                  onTogglePin={onToggleFavorite}
                />
                {hasMore && (
                  <button
                    type="button"
                    disabled={loadingMore}
                    className="w-full px-4 py-3 text-xs text-content-secondary hover:text-content-primary disabled:opacity-50"
                    onClick={() => {
                      setLoadingMore(true)
                      void onLoadMore?.()
                        .catch((error) => {
                          logError('Failed to load project chats', error)
                        })
                        .finally(() => setLoadingMore(false))
                    }}
                  >
                    {loadingMore ? 'Loading…' : 'Load older chats'}
                  </button>
                )}
              </div>
            </div>
          </section>
        </div>

        {/* Account menu: settings, sync, help. Pinned below the scroll area. */}
        <div className="relative z-10 flex-none border-t border-border-subtle p-2">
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
    </>
  )
})
