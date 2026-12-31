'use client'

import { canRequestChatPin } from '@/components/chat/favorite-view'
import { DEFAULT_CHAT_TITLE } from '@/constants/chat'
import { MAX_TITLE_LENGTH } from '@/services/harness/protocol'
import { isPlainPrimaryClick } from '@/utils/navigation'
import {
  autoUpdate,
  flip,
  offset,
  shift,
  size,
  useFloating,
  type Placement,
  type ReferenceType,
} from '@floating-ui/react-dom'
import {
  CHAT_ROW_ACTIONS_CLASS_NAME,
  CHAT_ROW_SELECT_CLASS_NAME,
  CHAT_ROW_TITLE_CLASS_NAME,
  chatRowActionClassName,
  chatRowClassName,
} from '@tinfoil/chat-ui/chat-row'
import {
  TfBoxCheckmark,
  TfBoxX,
  TfCloudPlain,
  TfFlagFilled,
  TfHardDrive,
  TfThumbtackSlash,
  TfTrash,
  TfVerticalEllipsis,
} from '@tinfoilsh/tinfoil-icons'
import {
  TfChevronLeftAnimated,
  TfChevronRightAnimated,
  TfDetachAnimated,
  TfFolderAnimated,
  TfThumbtackAnimated,
  TfWritingAnimated,
} from '@tinfoilsh/tinfoil-icons/animated'
import Link from 'next/link'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { PiSpinner } from 'react-icons/pi'
import { RedactedText } from '../ui/redacted-text'
import { cn } from '../ui/utils'
import { getBlankQueueId } from './message-queue-identity'
import { TypingAnimation } from './typing-animation'

const MENU_GAP_PX = 4
// The least room the actions menu leaves between itself and the screen's
// edges.
const MENU_VIEWPORT_MARGIN_PX = 8

export interface ChatItemData {
  activeRun?: { runId: string } | null
  flagged?: boolean
  id: string
  title: string
  isBlankChat?: boolean
  messageCount?: number
  messages?: { length: number }
  isMetadataOnly?: boolean
  isLocalOnly?: boolean
  isTemporary?: boolean
  projectId?: string
  /** True while the chat's first save (e.g. a fork) is still landing. */
  pendingSave?: boolean
}

export function canPinChat(
  chat: ChatItemData,
  canPinLocalChats = false,
): boolean {
  return canRequestChatPin(chat, canPinLocalChats)
}

/**
 * Generates a unique key for a chat item, handling blank chats specially
 */
export function getChatKey(chat: ChatItemData): string {
  if (chat.isBlankChat) {
    return `blank-${chat.isLocalOnly ? 'local' : 'cloud'}`
  }
  return chat.id
}

/**
 * Generates the ID to pass to onSelectChat for blank chats
 */
export function getBlankChatSelectId(chat: ChatItemData): string {
  return getBlankQueueId(chat.isLocalOnly === true)
}

export interface ProjectOption {
  id: string
  name: string
}

interface ChatListItemProps {
  chat: ChatItemData
  isSelected: boolean
  isEditing: boolean
  editingTitle: string
  isDarkMode: boolean
  pixelateSidebarChatTitles: boolean
  /**
   * True while this chat's assistant response is actively streaming.
   * Drives the live "streaming" indicator.
   */
  isStreaming?: boolean
  /**
   * True when the safeguards service flagged this chat for review. Shows a
   * red flag so the user can find the chat from the Safeguards settings
   * page.
   */
  isFlagged?: boolean
  enableTitleAnimation?: boolean
  isDraggable?: boolean
  showMoveToProject?: boolean
  projects?: ProjectOption[]
  href?: string
  onSelect: () => void
  onStartEdit: () => void
  onTitleChange: (title: string) => void
  onSaveTitle: () => void
  onCancelEdit: () => void
  onRequestDelete: () => void
  onDragStart?: (chatId: string) => void
  onDragEnd?: () => void
  onMoveToProject?: (projectId: string) => void
  onConvertToCloud?: () => void
  onConvertToLocal?: () => void
  onRemoveFromProject?: () => void
  isPinned?: boolean
  showPinnedIndicator?: boolean
  showDesktopPinAction?: boolean
  onTogglePin?: () => void | Promise<void>
  canPinLocalChats?: boolean
}

function ChatSelectionControl({
  href,
  isSelected,
  onSelect,
  children,
}: {
  href?: string
  isSelected: boolean
  onSelect: () => void
  children: React.ReactNode
}) {
  const className = CHAT_ROW_SELECT_CLASS_NAME
  const ariaCurrent = isSelected ? 'page' : undefined

  if (href) {
    return (
      <Link
        href={href}
        prefetch={false}
        draggable={false}
        aria-current={ariaCurrent}
        className={className}
        onClick={(event) => {
          if (event.defaultPrevented || !isPlainPrimaryClick(event)) return
          event.preventDefault()
          onSelect()
        }}
      >
        {children}
      </Link>
    )
  }

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={ariaCurrent}
      className={className}
    >
      {children}
    </button>
  )
}

export function ChatListItem({
  chat,
  isSelected,
  isEditing,
  editingTitle,
  isDarkMode,
  pixelateSidebarChatTitles,
  isStreaming = false,
  isFlagged = false,
  enableTitleAnimation = false,
  isDraggable = false,
  showMoveToProject = false,
  projects = [],
  href,
  onSelect,
  onStartEdit,
  onTitleChange,
  onSaveTitle,
  onCancelEdit,
  onRequestDelete,
  onDragStart,
  onDragEnd,
  onMoveToProject,
  onConvertToCloud,
  onConvertToLocal,
  onRemoveFromProject,
  isPinned = false,
  showPinnedIndicator = true,
  showDesktopPinAction = true,
  onTogglePin,
  canPinLocalChats = false,
}: ChatListItemProps) {
  const canTogglePin = isPinned || canPinChat(chat, canPinLocalChats)
  const [displayTitle, setDisplayTitle] = useState(chat.title)
  const [isAnimating, setIsAnimating] = useState(false)
  const [animationFromTitle, setAnimationFromTitle] = useState('')
  const [animationToTitle, setAnimationToTitle] = useState('')
  const [isDragging, setIsDragging] = useState(false)
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const [menuView, setMenuView] = useState<'main' | 'projects'>('main')
  const [menuPlacement, setMenuPlacement] = useState<Placement>('bottom-end')
  const menuId = useId()
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const lastPointerTypeRef = useRef('')
  // The menu opens below its button or the point right-clicked, or above it
  // when there is more room there, and scrolls when neither side has room
  // for all of it.
  const { refs: menuRefs, floatingStyles: menuStyles } = useFloating({
    placement: menuPlacement,
    strategy: 'fixed',
    middleware: [
      offset(MENU_GAP_PX),
      flip({ padding: MENU_VIEWPORT_MARGIN_PX }),
      shift({ padding: MENU_VIEWPORT_MARGIN_PX }),
      size({
        padding: MENU_VIEWPORT_MARGIN_PX,
        apply({ availableHeight, elements }) {
          elements.floating.style.maxHeight = `${availableHeight}px`
        },
      }),
    ],
    whileElementsMounted: autoUpdate,
  })
  const openMenu = (anchor: ReferenceType, placement: Placement) => {
    menuRefs.setReference(anchor)
    setMenuPlacement(placement)
    setMenuView('main')
    setIsMenuOpen(true)
  }
  const closeMenu = () => {
    setIsMenuOpen(false)
    setMenuView('main')
  }
  const prevTitleRef = useRef(chat.title)

  // Metadata-only summaries carry an empty messages array as a
  // placeholder, so the stored count is the truthful one for them.
  const messageCount = chat.isMetadataOnly
    ? (chat.messageCount ?? 0)
    : (chat.messages?.length ?? chat.messageCount ?? 0)
  const isNewChat = messageCount === 0
  const hasRealTitle = !chat.isBlankChat
  const shouldRedactTitle =
    pixelateSidebarChatTitles && hasRealTitle && !isNewChat && !isSelected

  useEffect(() => {
    if (shouldRedactTitle) {
      setDisplayTitle(chat.title)
      setIsAnimating(false)
      prevTitleRef.current = chat.title
      return
    }

    if (
      enableTitleAnimation &&
      prevTitleRef.current !== chat.title &&
      chat.title !== DEFAULT_CHAT_TITLE &&
      prevTitleRef.current !== ''
    ) {
      setAnimationFromTitle(prevTitleRef.current)
      setAnimationToTitle(chat.title)
      setIsAnimating(true)
    } else {
      setDisplayTitle(chat.title)
      prevTitleRef.current = chat.title
    }
  }, [chat.title, enableTitleAnimation, shouldRedactTitle])

  const handleAnimationComplete = () => {
    setDisplayTitle(chat.title)
    setIsAnimating(false)
    prevTitleRef.current = chat.title
  }

  // Close the menu when clicking outside
  useEffect(() => {
    if (!isMenuOpen) return

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node
      const isInsideButton = menuButtonRef.current?.contains(target)
      const isInsideMenu = menuRefs.floating.current?.contains(target)

      if (!isInsideButton && !isInsideMenu) {
        setIsMenuOpen(false)
        setMenuView('main')
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setIsMenuOpen(false)
      setMenuView('main')
      menuButtonRef.current?.focus()
    }

    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    const frame = requestAnimationFrame(() => {
      menuRefs.floating.current?.querySelector('button')?.focus()
    })
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
      cancelAnimationFrame(frame)
    }
  }, [isMenuOpen, menuRefs, menuView])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (editingTitle.trim()) {
      onSaveTitle()
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onCancelEdit()
    }
  }

  const handleStartEdit = (e: React.MouseEvent) => {
    e.stopPropagation()
    onStartEdit()
  }

  const handleRequestDelete = (e: React.MouseEvent) => {
    e.stopPropagation()
    onRequestDelete()
  }

  const handleDragStart = (e: React.DragEvent) => {
    if (!isDraggable) {
      e.preventDefault()
      return
    }
    // The mousedown that initiates a drag focuses the row's link, and since
    // the drag suppresses the click, focus would stay parked inside the
    // privacy region and keep protected titles revealed after the drop.
    // Scoped to this row so dragging never steals focus from unrelated
    // controls (e.g. a rename input on another row or the search field).
    if (
      document.activeElement instanceof HTMLElement &&
      e.currentTarget.contains(document.activeElement)
    ) {
      document.activeElement.blur()
    }
    setIsDragging(true)
    e.dataTransfer.effectAllowed = 'copyMove'
    e.dataTransfer.setData('text/plain', chat.id)
    e.dataTransfer.setData('application/x-chat-id', chat.id)
    onDragStart?.(chat.id)
  }

  const handleDragEnd = () => {
    setIsDragging(false)
    onDragEnd?.()
  }

  // A right-click opens the row's actions where it was made. A long press on
  // a touch screen keeps the browser's own menu, since the row's menu button
  // is always shown there.
  const handleContextMenu = (e: React.MouseEvent) => {
    if (isEditing || chat.isBlankChat || lastPointerTypeRef.current === 'touch')
      return
    if (menuRefs.floating.current?.contains(e.target as Node)) return
    e.preventDefault()
    // A menu asked for from the keyboard has no point to open at, so it
    // opens below the row.
    if (!e.clientX && !e.clientY) {
      openMenu(e.currentTarget, 'bottom-start')
      return
    }
    const { clientX: x, clientY: y } = e
    openMenu(
      {
        getBoundingClientRect: () => ({
          x,
          y,
          top: y,
          left: x,
          right: x,
          bottom: y,
          width: 0,
          height: 0,
        }),
      },
      'bottom-start',
    )
  }

  return (
    <div
      draggable={isDraggable}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onPointerDown={(e) => {
        lastPointerTypeRef.current = e.pointerType
      }}
      onContextMenu={handleContextMenu}
      className={cn(
        chatRowClassName(isSelected, isDarkMode),
        isDraggable && 'cursor-grab',
        isDragging && 'opacity-50',
      )}
    >
      {isEditing ? (
        <div className="min-w-0 flex-1 pr-2">
          <form
            onSubmit={handleSubmit}
            className="flex w-full items-center gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            <input
              aria-label="Chat title"
              className="min-w-0 flex-1 rounded bg-surface-sidebar px-2 py-1 text-sm text-content-primary focus:outline-none focus:ring-2 focus:ring-ring"
              value={editingTitle}
              maxLength={MAX_TITLE_LENGTH}
              onChange={(e) => onTitleChange(e.target.value)}
              onKeyDown={handleKeyDown}
              autoFocus
              onClick={(e) => e.stopPropagation()}
            />
            <button
              type="submit"
              className="ml-auto flex-shrink-0 rounded p-1 text-link transition-colors hover:bg-primary/10"
              title="Save"
              aria-label="Save chat title"
            >
              <TfBoxCheckmark className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onCancelEdit()
              }}
              className="flex-shrink-0 rounded p-1 text-content-muted transition-colors hover:bg-surface-chat hover:text-content-secondary"
              title="Cancel"
              aria-label="Cancel rename"
            >
              <TfBoxX className="h-4 w-4" aria-hidden="true" />
            </button>
          </form>
        </div>
      ) : (
        <ChatSelectionControl
          href={href}
          isSelected={isSelected}
          onSelect={onSelect}
        >
          <>
            <span className="flex items-center gap-1.5">
              <RedactedText
                active={shouldRedactTitle}
                className={CHAT_ROW_TITLE_CLASS_NAME}
              >
                {isAnimating ? (
                  <TypingAnimation
                    fromText={animationFromTitle}
                    toText={animationToTitle}
                    onComplete={handleAnimationComplete}
                  />
                ) : (
                  displayTitle
                )}
              </RedactedText>
              {isStreaming ? (
                <span
                  className="mx-2 flex w-[18px] flex-shrink-0 items-center justify-center"
                  title="Generating response"
                >
                  <span className="stream-loader" />
                  <span className="sr-only">Generating response</span>
                </span>
              ) : chat.pendingSave ? (
                <span
                  className="mx-2 flex w-[18px] flex-shrink-0 items-center justify-center text-content-muted"
                  title="Saving conversation"
                >
                  <PiSpinner className="h-3.5 w-3.5 animate-spin" />
                  <span className="sr-only">Saving conversation</span>
                </span>
              ) : (
                isNewChat && (
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-blue-500"
                    title="New chat"
                    aria-hidden="true"
                  />
                )
              )}
              {isPinned && showPinnedIndicator && !isStreaming && (
                <TfThumbtackAnimated
                  className="h-3.5 w-3.5 flex-shrink-0 text-content-muted"
                  title="Pinned to Favorites"
                  aria-label="Pinned to Favorites"
                />
              )}
              {isFlagged && (
                <TfFlagFilled
                  className="h-3.5 w-3.5 flex-shrink-0 -translate-y-px text-red-600"
                  title="Flagged by safeguards"
                  aria-label="Flagged by safeguards"
                />
              )}
            </span>
          </>
        </ChatSelectionControl>
      )}

      {!isEditing && (
        <div className={CHAT_ROW_ACTIONS_CLASS_NAME}>
          <div className="pointer-events-none hidden items-center opacity-0 transition-opacity md:flex md:w-0 md:overflow-hidden md:group-focus-within:pointer-events-auto md:group-focus-within:w-auto md:group-focus-within:opacity-100 md:group-hover:pointer-events-auto md:group-hover:w-auto md:group-hover:opacity-100">
            {showDesktopPinAction && canTogglePin && onTogglePin && (
              <button
                type="button"
                className={cn(
                  'mr-1 rounded p-1 transition-colors',
                  isPinned
                    ? 'text-content-primary'
                    : 'text-content-muted hover:text-content-secondary',
                  isDarkMode
                    ? 'hover:bg-surface-chat hover:text-white'
                    : 'hover:bg-surface-sidebar',
                )}
                onClick={(event) => {
                  event.stopPropagation()
                  void onTogglePin()
                }}
                aria-label={
                  isPinned ? 'Remove from Favorites' : 'Pin to Favorites'
                }
                aria-pressed={isPinned}
                title={isPinned ? 'Remove from Favorites' : 'Pin to Favorites'}
              >
                {isPinned ? (
                  <TfThumbtackSlash className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <TfThumbtackAnimated className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            )}
            {hasRealTitle && (
              <button
                type="button"
                className={cn('mr-1', chatRowActionClassName(isDarkMode))}
                onClick={handleStartEdit}
                aria-label="Rename chat"
                title="Rename"
              >
                <TfWritingAnimated className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
            {!chat.isBlankChat && (
              <button
                type="button"
                className={chatRowActionClassName(isDarkMode)}
                onClick={handleRequestDelete}
                aria-label="Delete chat"
                title="Delete"
              >
                <TfTrash className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
          {/* Three-dot menu: always shown on mobile, and on hover or while
              open on desktop */}
          {!chat.isBlankChat && (
            <div
              className={cn(
                'flex items-center',
                !isMenuOpen &&
                  'md:hidden md:group-focus-within:flex md:group-hover:flex',
              )}
            >
              <button
                ref={menuButtonRef}
                type="button"
                className={cn(
                  'rounded p-1 transition-colors',
                  isDarkMode
                    ? 'text-content-muted hover:bg-surface-chat hover:text-white'
                    : 'text-content-muted hover:bg-surface-sidebar hover:text-content-secondary',
                )}
                onClick={(e) => {
                  e.stopPropagation()
                  if (isMenuOpen) {
                    closeMenu()
                  } else {
                    openMenu(e.currentTarget, 'bottom-end')
                  }
                }}
                title="More options"
                aria-label="More chat options"
                aria-haspopup="menu"
                aria-expanded={isMenuOpen}
                aria-controls={isMenuOpen ? menuId : undefined}
              >
                <TfVerticalEllipsis
                  className="h-5 w-5 md:h-4 md:w-4"
                  aria-hidden="true"
                />
              </button>

              {/* Dropdown menu - rendered via portal to escape overflow constraints */}
              {isMenuOpen &&
                createPortal(
                  <div
                    id={menuId}
                    ref={menuRefs.setFloating}
                    role="menu"
                    aria-label={`Actions for ${displayTitle}`}
                    className={cn(
                      'z-[9999] min-w-[200px] overflow-y-auto rounded-lg border py-1 shadow-lg',
                      isDarkMode
                        ? 'border-border-subtle bg-surface-chat'
                        : 'border-border-subtle bg-white',
                    )}
                    style={menuStyles}
                  >
                    {menuView === 'main' ? (
                      <>
                        {/* Rename */}
                        <button
                          type="button"
                          role="menuitem"
                          className={cn(
                            'flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm transition-colors',
                            isDarkMode
                              ? 'text-content-secondary hover:bg-surface-sidebar'
                              : 'text-content-secondary hover:bg-gray-100',
                          )}
                          onClick={(e) => {
                            e.stopPropagation()
                            closeMenu()
                            onStartEdit()
                          }}
                        >
                          <TfWritingAnimated
                            className="h-4 w-4"
                            aria-hidden="true"
                          />
                          Rename
                        </button>

                        {canTogglePin && onTogglePin && (
                          <button
                            type="button"
                            role="menuitem"
                            className={cn(
                              'flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm transition-colors',
                              isDarkMode
                                ? 'text-content-secondary hover:bg-surface-sidebar'
                                : 'text-content-secondary hover:bg-gray-100',
                            )}
                            onClick={(event) => {
                              event.stopPropagation()
                              closeMenu()
                              void onTogglePin()
                            }}
                          >
                            {isPinned ? (
                              <TfThumbtackSlash
                                className="h-4 w-4"
                                aria-hidden="true"
                              />
                            ) : (
                              <TfThumbtackAnimated
                                className="h-4 w-4"
                                aria-hidden="true"
                              />
                            )}
                            {isPinned
                              ? 'Remove from Favorites'
                              : 'Pin to Favorites'}
                          </button>
                        )}

                        {/* Move to project - opens submenu */}
                        {showMoveToProject &&
                          onMoveToProject &&
                          projects.length > 0 && (
                            <button
                              type="button"
                              role="menuitem"
                              aria-haspopup="menu"
                              className={cn(
                                'flex w-full items-center justify-between px-3 py-2.5 text-left text-sm transition-colors',
                                isDarkMode
                                  ? 'text-content-secondary hover:bg-surface-sidebar'
                                  : 'text-content-secondary hover:bg-gray-100',
                              )}
                              onClick={(e) => {
                                e.stopPropagation()
                                setMenuView('projects')
                              }}
                            >
                              <span className="flex items-center gap-3">
                                <TfFolderAnimated
                                  className="h-4 w-4"
                                  aria-hidden="true"
                                />
                                Move to project
                              </span>
                              <TfChevronRightAnimated
                                className="h-4 w-4 text-content-muted"
                                aria-hidden="true"
                              />
                            </button>
                          )}

                        {/* Move out of project */}
                        {onRemoveFromProject && (
                          <button
                            type="button"
                            role="menuitem"
                            className={cn(
                              'flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm transition-colors',
                              isDarkMode
                                ? 'text-content-secondary hover:bg-surface-sidebar'
                                : 'text-content-secondary hover:bg-gray-100',
                            )}
                            onClick={(e) => {
                              e.stopPropagation()
                              closeMenu()
                              onRemoveFromProject()
                            }}
                          >
                            <TfDetachAnimated
                              className="h-4 w-4"
                              aria-hidden="true"
                            />
                            Move out of project
                          </button>
                        )}

                        {/* Move to cloud (if local) */}
                        {chat.isLocalOnly && onConvertToCloud && (
                          <button
                            type="button"
                            role="menuitem"
                            className={cn(
                              'flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm transition-colors',
                              isDarkMode
                                ? 'text-content-secondary hover:bg-surface-sidebar'
                                : 'text-content-secondary hover:bg-gray-100',
                            )}
                            onClick={(e) => {
                              e.stopPropagation()
                              closeMenu()
                              onConvertToCloud()
                            }}
                          >
                            <TfCloudPlain
                              className="h-4 w-4"
                              aria-hidden="true"
                            />
                            Move to cloud
                          </button>
                        )}

                        {/* Move to local (if cloud) */}
                        {!chat.isLocalOnly && onConvertToLocal && (
                          <button
                            type="button"
                            role="menuitem"
                            className={cn(
                              'flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm transition-colors',
                              isDarkMode
                                ? 'text-content-secondary hover:bg-surface-sidebar'
                                : 'text-content-secondary hover:bg-gray-100',
                            )}
                            onClick={(e) => {
                              e.stopPropagation()
                              closeMenu()
                              onConvertToLocal()
                            }}
                          >
                            <TfHardDrive
                              className="h-4 w-4"
                              aria-hidden="true"
                            />
                            Move to local
                          </button>
                        )}

                        {/* Delete */}
                        <button
                          type="button"
                          role="menuitem"
                          className={cn(
                            'flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm transition-colors',
                            'text-red-500 hover:bg-red-500/10',
                          )}
                          onClick={(e) => {
                            e.stopPropagation()
                            closeMenu()
                            onRequestDelete()
                          }}
                        >
                          <TfTrash className="h-4 w-4" aria-hidden="true" />
                          Delete
                        </button>
                      </>
                    ) : (
                      <>
                        {/* Projects submenu */}
                        {/* Back button */}
                        <button
                          type="button"
                          role="menuitem"
                          className={cn(
                            'flex w-full items-center gap-2 border-b px-3 py-2.5 text-left text-sm font-medium transition-colors',
                            isDarkMode
                              ? 'border-border-subtle text-content-primary hover:bg-surface-sidebar'
                              : 'border-border-subtle text-content-primary hover:bg-gray-100',
                          )}
                          onClick={(e) => {
                            e.stopPropagation()
                            setMenuView('main')
                          }}
                        >
                          <TfChevronLeftAnimated
                            className="h-4 w-4"
                            aria-hidden="true"
                          />
                          Back
                        </button>

                        {/* Project list */}
                        <div className="max-h-[200px] overflow-y-auto">
                          {projects.map((project) => (
                            <button
                              type="button"
                              role="menuitem"
                              key={project.id}
                              className={cn(
                                'flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm transition-colors',
                                isDarkMode
                                  ? 'text-content-secondary hover:bg-surface-sidebar'
                                  : 'text-content-secondary hover:bg-gray-100',
                              )}
                              onClick={(e) => {
                                e.stopPropagation()
                                closeMenu()
                                onMoveToProject?.(project.id)
                              }}
                            >
                              <TfFolderAnimated
                                className="h-4 w-4 !text-content-muted"
                                aria-hidden="true"
                              />
                              <span className="truncate">{project.name}</span>
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>,
                  document.body,
                )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
