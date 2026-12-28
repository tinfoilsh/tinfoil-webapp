import {
  CHAT_ROW_ACTIONS_CLASS_NAME,
  CHAT_ROW_SELECT_CLASS_NAME,
  CHAT_ROW_TITLE_CLASS_NAME,
  chatRowActionClassName,
  chatRowClassName,
} from '@tinfoil/chat-ui/chat-row'
import { DeleteConfirmation } from '@tinfoil/chat-ui/delete-confirmation'
import { Modal, ModalTitle } from '@tinfoil/chat-ui/modal'
import { TfMagnifyingGlass, TfTrash, TfXmark } from '@tinfoilsh/tinfoil-icons'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  filterChats,
  useChatSearchText,
  type SearchableTaskStore,
} from '../chat-search'
import type { View } from '../messages'

const CHAT_SELECT_SELECTOR = 'button[data-chat-select]'

// The chats saved in this extension, to open or delete.
export function ChatsModal({
  isOpen,
  onClose,
  owner,
  store,
  chats,
  currentId,
  runningId,
  onSelect,
  onDelete,
  isDarkMode,
}: {
  isOpen: boolean
  onClose: () => void
  owner: string
  store: SearchableTaskStore
  chats: View['tasks']
  currentId?: string
  // The chat whose task is at work.
  runningId?: string
  onSelect: (id: string) => void
  onDelete: (id: string) => void
  isDarkMode: boolean
}) {
  const [deleting, setDeleting] = useState<string>()
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!isOpen) {
      setQuery('')
      setDeleting(undefined)
    }
  }, [isOpen])

  const trimmed = query.trim()
  const { texts, isSearching } = useChatSearchText(
    store,
    owner,
    chats,
    isOpen,
    trimmed.length > 0,
  )
  const visibleChats = useMemo(
    () => filterChats(chats, query, texts),
    [chats, query, texts],
  )

  const focusRow = (index: number) => {
    const rows =
      listRef.current?.querySelectorAll<HTMLButtonElement>(CHAT_SELECT_SELECTOR)
    rows?.[index]?.focus()
  }

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' && visibleChats.length > 0) {
      event.preventDefault()
      focusRow(0)
    } else if (event.key === 'Enter' && trimmed && visibleChats.length > 0) {
      event.preventDefault()
      onSelect(visibleChats[0].id)
    }
  }

  const handleRowKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    if (event.key === 'ArrowDown' && index + 1 < visibleChats.length) {
      event.preventDefault()
      focusRow(index + 1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (index === 0) searchRef.current?.focus()
      else focusRow(index - 1)
    }
  }

  const emptyMessage =
    visibleChats.length > 0
      ? null
      : !trimmed
        ? 'No saved chats yet.'
        : isSearching
          ? 'Searching…'
          : 'No matching chats.'

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      className="flex h-[calc(100dvh-2rem)] flex-col p-0"
    >
      <ModalTitle className="flex-none px-5 pb-2 pr-14 pt-6">
        Recent chats
      </ModalTitle>
      <div className="flex-none border-b border-border-subtle px-5 pb-3 pt-1">
        <div className="flex items-center gap-2 rounded-lg border border-border-subtle bg-surface-raised px-3 py-2 focus-within:ring-2 focus-within:ring-ring">
          <TfMagnifyingGlass
            className="h-4 w-4 flex-none text-content-muted"
            aria-hidden="true"
          />
          <input
            ref={searchRef}
            autoFocus
            data-autofocus
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setDeleting(undefined)
            }}
            onKeyDown={handleSearchKeyDown}
            placeholder="Search chats"
            aria-label="Search chats"
            className="min-w-0 flex-1 bg-surface-raised font-aeonik text-sm text-content-primary placeholder:text-content-muted focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('')
                setDeleting(undefined)
                searchRef.current?.focus()
              }}
              aria-label="Clear search"
              className="flex-none rounded bg-surface-raised p-0.5 text-content-muted transition-colors hover:text-content-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <TfXmark className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      {emptyMessage && (
        <p
          role={trimmed ? 'status' : undefined}
          className="px-5 py-4 text-sm text-content-muted"
        >
          {emptyMessage}
        </p>
      )}
      <div
        ref={listRef}
        role="list"
        className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2"
      >
        {visibleChats.map((chat, index) => (
          <div key={chat.id} role="listitem" className="relative">
            <div
              className={chatRowClassName(chat.id === currentId, isDarkMode)}
            >
              <button
                type="button"
                data-chat-select
                onClick={() => onSelect(chat.id)}
                onKeyDown={(event) => handleRowKeyDown(event, index)}
                aria-current={chat.id === currentId ? 'page' : undefined}
                className={CHAT_ROW_SELECT_CLASS_NAME}
              >
                <span className="flex items-center gap-1.5">
                  <span className={CHAT_ROW_TITLE_CLASS_NAME}>
                    {chat.title}
                  </span>
                  {chat.id === runningId && (
                    <span
                      className="mx-2 flex w-[18px] flex-shrink-0 items-center justify-center"
                      title="Generating response"
                    >
                      <span className="stream-loader" />
                      <span className="sr-only">Generating response</span>
                    </span>
                  )}
                </span>
              </button>
              <div className={CHAT_ROW_ACTIONS_CLASS_NAME}>
                <div className="pointer-events-none flex w-0 items-center overflow-hidden opacity-0 transition-opacity group-focus-within:pointer-events-auto group-focus-within:w-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:w-auto group-hover:opacity-100">
                  <button
                    type="button"
                    onClick={() => setDeleting(chat.id)}
                    aria-label={`Delete ${chat.title}`}
                    title="Delete"
                    className={chatRowActionClassName(isDarkMode)}
                  >
                    <TfTrash className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
            {deleting === chat.id && (
              <DeleteConfirmation
                onConfirm={() => {
                  setDeleting(undefined)
                  onDelete(chat.id)
                }}
                onCancel={() => setDeleting(undefined)}
                isDarkMode={isDarkMode}
              />
            )}
          </div>
        ))}
      </div>
    </Modal>
  )
}
