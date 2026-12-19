import type { Attachment as UIAttachment } from '@/components/chat/types'
import { speechSpeed } from '@/services/speech/speed'
import {
  imageBlob,
  originalOrCopy,
  type OpenAttachments,
} from './open-attachments'
import { ROUTES } from './protocol'
import type { DeviceRun } from './run-controller'
import type { HarnessAPI, Profile } from './runtime'
import type {
  AnswerChanges,
  FollowInput,
  Thread,
  ThreadMessage,
  ThreadSummary,
  Turn,
} from './types'

// A change to a chat's settings.
export interface ThreadPatch {
  title?: string
  model?: string
  presetId?: string | null
  webSearchEnabled?: boolean
  pinned?: boolean
  projectId?: string | null
}

// What a turn starts a chat with, as the open chat holds it.
export interface TurnSettings {
  // The chat has no turn the harness accepted, or no copy on this device.
  first: boolean
  presetId: string | null
  presetChosen: boolean
  projectId?: string | null
  profile: Profile
}

export interface PreparedTurn {
  input: Turn
  // The input the turn is sent again with to reconnect.
  resend: Turn
  run?: DeviceRun
  // Keeps the message the turn adds until its run returns the thread.
  keep?(message: ThreadMessage): Promise<void>
}

export type AskContext = Pick<
  Turn,
  'key' | 'threadId' | 'local' | 'thread' | 'profile'
>

// Where a chat is stored: the harness keeps a chat in the cloud and is
// named it by id and key; a chat on this device is kept by the browser and
// sent with each turn. Actions go through the open chat's store instead of
// asking where it lives.
export interface ThreadStore {
  // Turns carry the chat itself rather than the content key.
  readonly local: boolean
  get(threadId: string): Promise<Thread | null>
  // The messages before `before` that the view does not show yet.
  older(
    threadId: string,
    before: string | undefined,
  ): Promise<Pick<Thread, 'messages' | 'hasOlder'>>
  update(threadId: string, patch: ThreadPatch): Promise<ThreadSummary | null>
  remove(threadId: string): Promise<void>
  // Copies the chat through a message into a new chat, and names it.
  fork(threadId: string, messageId: string): Promise<string | null>
  deleteMessage(threadId: string, messageId: string): Promise<Thread | null>
  editReply(
    threadId: string,
    messageId: string,
    content: string,
  ): Promise<Thread | null>
  // Saves the options picked, and what was written, in a questions widget
  // of a reply.
  answerQuestions(
    threadId: string,
    messageId: string,
    toolCallId: string,
    changes: AnswerChanges,
  ): Promise<Thread | null>
  share(threadId: string): Promise<string>
  // The audio of a message read aloud, as one stream.
  speech(
    threadId: string,
    messageId: string,
    signal: AbortSignal,
  ): Promise<Response>
  // The key a turn and its run carry; reading it may refuse.
  runKey(): { key?: string }
  // The Bunker keys a turn carries, read for each send of it, as they change
  // when the account starts fresh.
  bunkerInput(): Promise<Pick<Turn, 'bunker' | 'bunkerKeys'>>
  // A turn of the chat: the fields every turn has, and the action's own.
  prepareTurn(
    threadId: string,
    turn: { defaults: Turn; fields: Partial<Turn>; key: { key?: string } },
    settings: TurnSettings,
  ): Promise<PreparedTurn | null>
  // A run of the chat that may still be live, and the instance holding it.
  liveRun(thread: Thread): { runId: string; instance: string } | undefined
  follow(
    threadId: string,
    runId: string,
  ): Promise<{ input: FollowInput; device?: DeviceRun }>
  askContext(threadId: string, profile: Profile): Promise<AskContext>
  documentText(
    threadId: string | null,
    attachment: UIAttachment,
  ): Promise<string>
  image(
    threadId: string | null,
    attachment: UIAttachment,
    signal?: AbortSignal,
  ): Promise<Blob>
  // The file an attachment was uploaded as, where the store keeps it.
  original(threadId: string | null, attachment: UIAttachment): Promise<Blob>
}

// The changes a store makes to the chat list it belongs to, shown before
// the list is next read.
export interface ListEdits {
  // A chat new to the list, as a fork or a chat moved here.
  add(summary: ThreadSummary): void
  replace(summary: ThreadSummary): void
  remove(threadId: string): void
}

const summaryOf = ({
  messages: _messages,
  hasOlder: _hasOlder,
  revision: _revision,
  presetId: _presetId,
  ...summary
}: Thread): ThreadSummary => summary

export function cloudThreads(
  api: HarnessAPI,
  list: ListEdits,
  attachments: OpenAttachments,
): ThreadStore {
  // An attachment's content as the harness stores it, or with `original` the
  // file it was uploaded as.
  const download = (
    threadId: string | null,
    attachment: UIAttachment,
    signal?: AbortSignal,
    original = false,
  ) =>
    api.download(
      ROUTES.attachmentGet,
      {
        id: attachment.id,
        ...(threadId ? { threadId } : {}),
        ...(original ? { original } : {}),
      },
      { signal },
    )
  // The chats deleted here, which a change answered after the deletion
  // does not list again.
  const deleted = new Set<string>()
  // While the session offers Bunkers, a stored chat's turns carry the
  // Bunker keys the harness accepted, which lets the reply work in the
  // account's Bunker.
  const bunkerInput = async (): Promise<
    Pick<Turn, 'bunker' | 'bunkerKeys'>
  > => {
    if (api.managedBunker) return { bunker: true }
    const keys = await api.bunkerKeys()
    return keys ? { bunkerKeys: keys } : {}
  }
  // The harness changes a stored chat's message and answers with its
  // latest window.
  const changeMessage = async (
    path:
      | typeof ROUTES.messageDelete
      | typeof ROUTES.messageUpdate
      | typeof ROUTES.messageAnswer,
    input: {
      threadId: string
      messageId: string
      content?: string
      toolCallId?: string
    } & AnswerChanges,
  ) => {
    const thread = await api.post<Thread>(path, input)
    if (!deleted.has(input.threadId)) list.replace(summaryOf(thread))
    return thread
  }
  // The changes of each chat still saving, and the latest of them the
  // harness saved, so an earlier change answered after a later one does not
  // list the chat as it was before the later one.
  const saving = new Map<string, { unanswered: number; saved: number }>()
  let updates = 0
  return {
    local: false,
    get: (threadId) => api.post<Thread>(ROUTES.get, { id: threadId }),
    older: (threadId, before) =>
      api.post<Thread>(ROUTES.get, { id: threadId, before }),
    async update(threadId, patch) {
      const update = ++updates
      const chat = saving.get(threadId) ?? { unanswered: 0, saved: 0 }
      chat.unanswered++
      saving.set(threadId, chat)
      try {
        const summary = await api.post<ThreadSummary>(ROUTES.update, {
          id: threadId,
          ...patch,
        })
        if (update > chat.saved && !deleted.has(threadId)) {
          chat.saved = update
          list.replace(summary)
        }
        return summary
      } finally {
        if (--chat.unanswered === 0) saving.delete(threadId)
      }
    },
    async remove(threadId) {
      await api.post(ROUTES.delete, { id: threadId })
      deleted.add(threadId)
      list.remove(threadId)
    },
    async fork(threadId, messageId) {
      const forked = await api.post<ThreadSummary>(ROUTES.fork, {
        threadId,
        messageId,
      })
      list.add(forked)
      return forked.id
    },
    deleteMessage: (threadId, messageId) =>
      changeMessage(ROUTES.messageDelete, { threadId, messageId }),
    editReply: (threadId, messageId, content) =>
      changeMessage(ROUTES.messageUpdate, { threadId, messageId, content }),
    answerQuestions: (threadId, messageId, toolCallId, changes) =>
      changeMessage(ROUTES.messageAnswer, {
        threadId,
        messageId,
        toolCallId,
        ...changes,
      }),
    async share(threadId) {
      const { url } = await api.post<{ url: string }>(ROUTES.share, {
        threadId,
      })
      return url
    },
    speech: (threadId, messageId, signal) =>
      api.stream(
        ROUTES.speech,
        { threadId, messageId, ...speechSpeed() },
        { signal },
      ),
    runKey: () => ({ key: api.key() }),
    bunkerInput,
    async prepareTurn(threadId, { defaults, fields, key }, settings) {
      const { first, presetChosen, presetId, projectId } = settings
      const input: Turn = {
        ...defaults,
        ...key,
        ...(await bunkerInput()),
        threadId,
        projectId: first ? projectId : undefined,
        // The harness starts a stored chat with the default prompt when its
        // first turn names none, and keeps a first turn's choice, null too.
        presetId: first && presetChosen ? presetId : undefined,
        ...fields,
      }
      // The turn is sent again as it was, but for the content key and the
      // Bunker keys, which reconnecting reads again.
      const { bunkerKeys: _sent, bunker: _bunker, ...resend } = input
      return { input, resend: { ...resend, key: undefined } }
    },
    liveRun: (thread) => thread.activeRun ?? undefined,
    async follow(threadId, runId) {
      return { input: { key: api.key(), threadId, runId } }
    },
    async askContext(threadId) {
      return { key: api.key(), threadId }
    },
    documentText: (threadId, attachment) =>
      attachments.text(attachment.id, async () =>
        (await download(threadId, attachment)).text(),
      ),
    // The file the user picked while this page holds it, or else the copy
    // the harness stored.
    async image(threadId, attachment, signal) {
      const original = attachments.originals.get(attachment.id)
      if (original) return imageBlob(original)
      const copy = () => download(threadId, attachment, signal)
      return attachment.hasOriginal && attachment.animated
        ? originalOrCopy(
            () => download(threadId, attachment, signal, true),
            copy,
            signal,
          )
        : copy()
    },
    original: (threadId, attachment) =>
      download(threadId, attachment, undefined, true),
  }
}
