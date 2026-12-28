import { logError } from '@tinfoil/chat-client/logging'
import type { Message, ThreadMessage } from '@tinfoil/chat-client/types'
import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react'
import type { View } from './messages'
import { questionsOf } from './questions'
import type { Task, TaskStore } from './storage'

const COMPACTION_ROLE = 'compaction'
// How long a chat that already had its text read waits before being read again
// after an update, so streaming replies coalesce into one refresh.
const REFRESH_DEBOUNCE_MS = 500
const NO_TEXTS: ReadonlyMap<string, string> = new Map()
const NO_ATTEMPTED: ReadonlyMap<string, number> = new Map()

interface TaskText {
  updatedAt: number
  text: string
}

interface LoadedSearchText {
  owner: string
  texts: ReadonlyMap<string, string>
  attempted: ReadonlyMap<string, number>
}

export type SearchableTaskStore = Pick<TaskStore, 'readTasks'>

// Visible text of a saved chat on this device, for local history search.
// Hidden resume messages, compaction summaries, reasoning traces, and browser
// tool payloads are left out so search matches what the user wrote and read.
export function taskSearchText(task: Task): string {
  const hidden = new Set(task.resumes ?? [])
  const byId = new Map<string, Message | ThreadMessage>()
  for (const message of task.thread?.messages ?? [])
    byId.set(message.id, message)
  for (const message of task.state.messages) byId.set(message.id, message)

  const parts: string[] = []
  const add = (value?: string) => {
    const trimmed = value?.trim()
    if (trimmed) parts.push(trimmed)
  }

  for (const message of byId.values()) {
    if (hidden.has(message.id) || message.role === COMPACTION_ROLE) continue
    if (message.role === 'user') {
      add(message.content)
      for (const attachment of message.attachments ?? [])
        add(attachment.fileName)
      for (const card of message.answers ?? []) {
        add(card.title)
        for (const question of card.questions) {
          add(question.prompt)
          add(question.written)
          for (const option of question.selected) add(option.label)
        }
      }
      continue
    }
    if (message.role !== 'assistant') continue
    for (const attachment of message.attachments ?? []) add(attachment.fileName)
    let hasContentBlock = false
    for (const block of message.timeline ?? []) {
      if (block.type === 'content') {
        if (block.content?.trim()) {
          hasContentBlock = true
          add(block.content)
        }
        continue
      }
      const asked = questionsOf(block)
      if (!asked) continue
      add(asked.title)
      for (const question of asked.questions) {
        add(question.prompt)
        for (const option of question.options) add(option.label)
      }
      for (const written of Object.values(block.written ?? {})) add(written)
    }
    if (!hasContentBlock) add(message.content)
  }

  for (const queued of task.queue ?? []) {
    add(queued.content)
    for (const attachment of queued.attachments ?? []) add(attachment.fileName)
  }

  return parts.join('\n').toLowerCase()
}

// Filters chats by query against their titles and cached body text. Title phrase
// matches come first, then multi-term title matches, then matches that rely on
// message content, preserving recency order within each group.
export function filterChats<T extends { id: string; title: string }>(
  chats: readonly T[],
  query: string,
  bodyTexts: ReadonlyMap<string, string>,
): T[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return [...chats]
  const phrase = terms.join(' ')
  const phraseInTitle: T[] = []
  const termsInTitle: T[] = []
  const inBody: T[] = []

  for (const chat of chats) {
    const title = chat.title.toLowerCase()
    if (title.includes(phrase)) {
      phraseInTitle.push(chat)
      continue
    }
    if (terms.length > 1 && terms.every((term) => title.includes(term))) {
      termsInTitle.push(chat)
      continue
    }
    const body = bodyTexts.get(chat.id)
    if (!body) continue
    const combined = `${title}\n${body}`
    if (terms.every((term) => combined.includes(term))) inBody.push(chat)
  }

  return [...phraseInTitle, ...termsInTitle, ...inBody]
}

const projectTask = (task: Task): TaskText => ({
  updatedAt: task.updatedAt,
  text: taskSearchText(task),
})

function loadBatch(
  store: SearchableTaskStore,
  owner: string,
  ids: readonly string[],
  requestedAt: ReadonlyMap<string, number>,
  isCurrent: () => boolean,
  setLoaded: Dispatch<SetStateAction<LoadedSearchText | undefined>>,
) {
  const apply = (found?: ReadonlyMap<string, TaskText>) => {
    if (!isCurrent()) return
    setLoaded((previous) => {
      const texts = new Map(previous?.owner === owner ? previous.texts : [])
      const attempted = new Map(
        previous?.owner === owner ? previous.attempted : [],
      )
      for (const id of ids) {
        const entry = found?.get(id)
        const requested = requestedAt.get(id) ?? -Infinity
        const recorded = Math.max(
          attempted.get(id) ?? -Infinity,
          entry ? Math.max(entry.updatedAt, requested) : requested,
        )
        attempted.set(id, recorded)
        if (entry) texts.set(id, entry.text)
      }
      return { owner, texts, attempted }
    })
  }

  void store
    .readTasks(owner, ids, projectTask)
    .then(apply)
    .catch((cause) => {
      logError('Unable to read saved chats for search', cause)
      apply()
    })
}

// Reads the searchable text of an account's chats on demand once the user types
// a query, caching it while the modal stays open and refreshing updated chats.
export function useChatSearchText(
  store: SearchableTaskStore,
  owner: string,
  chats: View['tasks'],
  isOpen: boolean,
  active: boolean,
): { texts: ReadonlyMap<string, string>; isSearching: boolean } {
  const [loaded, setLoaded] = useState<LoadedSearchText>()
  const chatsRef = useRef(chats)
  chatsRef.current = chats

  useEffect(() => {
    if (!isOpen) setLoaded(undefined)
  }, [isOpen])

  const texts = isOpen && loaded?.owner === owner ? loaded.texts : NO_TEXTS
  const attempted =
    isOpen && loaded?.owner === owner ? loaded.attempted : NO_ATTEMPTED

  const unread =
    isOpen && active ? chats.filter((chat) => !attempted.has(chat.id)) : []
  const stale =
    isOpen && active
      ? chats.filter(
          (chat) =>
            attempted.has(chat.id) && attempted.get(chat.id)! < chat.updatedAt,
        )
      : []

  const unreadKey = JSON.stringify(unread.map((chat) => chat.id))
  const staleKey = JSON.stringify(
    stale.map((chat) => [chat.id, chat.updatedAt]),
  )

  useEffect(() => {
    const ids: string[] = JSON.parse(unreadKey)
    if (!isOpen || !active || ids.length === 0) return
    let current = true
    const requestedAt = new Map(
      chatsRef.current.map((chat) => [chat.id, chat.updatedAt]),
    )
    loadBatch(store, owner, ids, requestedAt, () => current, setLoaded)
    return () => {
      current = false
    }
  }, [store, owner, isOpen, active, unreadKey])

  useEffect(() => {
    const pairs: [string, number][] = JSON.parse(staleKey)
    if (!isOpen || !active || pairs.length === 0) return
    let current = true
    const timer = setTimeout(() => {
      const ids = pairs.map(([id]) => id)
      const requestedAt = new Map(pairs)
      loadBatch(store, owner, ids, requestedAt, () => current, setLoaded)
    }, REFRESH_DEBOUNCE_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [store, owner, isOpen, active, staleKey])

  return { texts, isSearching: unread.length > 0 }
}
