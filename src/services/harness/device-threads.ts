import type { Attachment as UIAttachment } from '@/components/chat/types'
import { speechSpeed } from '@/services/speech/speed'
import { logError } from '@/utils/error-handling'
import {
  heldImages,
  holdImages,
  withHeldImages,
} from '@tinfoil/chat-client/held-images'
import {
  afterEarlier,
  fromLatestCompaction,
  isThread,
  localDocumentText,
  localSummary,
  localThreadView,
  newThread,
  shareThread,
  type LocalThreadStore,
} from './local-threads'
import {
  imageBlob,
  originalBlob,
  uploaded,
  type OpenAttachments,
} from './open-attachments'
import {
  ERROR_ACTIONS,
  ERROR_CODES,
  PARTIAL_THREAD_FEATURE,
  ROUTES,
} from './protocol'
import { cutOffReplies, withReplies, type ChatState } from './reducer'
import type { DeviceRun, RunController } from './run-controller'
import { getView, type HarnessAPI } from './runtime'
import { HarnessError } from './sse'
import type { ListEdits, ThreadStore } from './thread-store'
import type {
  StoredThread,
  TerminalEvent,
  Thread,
  ThreadMessage,
  Turn,
} from './types'

const notOnDevice = (what: string) =>
  new HarnessError({
    code: ERROR_CODES.threadNotFound,
    action: ERROR_ACTIONS.stop,
    message: `This ${what} is not stored on this device.`,
  })

// Why a change of a chat's messages was not kept: the chat this device
// stores changed while the harness made it.
const changedMeanwhile = () =>
  new HarnessError({
    code: ERROR_CODES.revisionConflict,
    action: ERROR_ACTIONS.reload,
    message:
      'The chat changed before your change was saved. It now shows as saved.',
  })

// The settings of a chat the user changes. A setting changed while a run
// goes keeps the user's value when the run's thread is stored.
const USER_SETTINGS = [
  'title',
  'titleState',
  'model',
  'presetId',
  'webSearchEnabled',
  'reasoningEffort',
  'thinkingEnabled',
  'pinned',
] as const
type UserSetting = (typeof USER_SETTINGS)[number]

const pick = (thread: StoredThread, settings: readonly string[]) =>
  Object.fromEntries(
    USER_SETTINGS.filter((setting) => settings.includes(setting)).map(
      (setting) => [setting, thread[setting]],
    ),
  ) as Partial<Pick<StoredThread, UserSetting>>

// The routes that change a chat on this device: the browser sends the chat,
// and the harness answers with it changed.
type ChangeRoute =
  | typeof ROUTES.update
  | typeof ROUTES.messageDelete
  | typeof ROUTES.messageUpdate
  | typeof ROUTES.messageAnswer
  | typeof ROUTES.fork

// A device run's final event carries the thread as its turn sent it, with
// what the run added: this device stores it after the messages it left out
// of the turn, with the images it holds where the harness left them out,
// and the originals of the images the turn sent. The settings the user
// changed after the run's turn read the chat keep the user's values. A
// thread a run of the chat that started later stored is kept, and holds
// this run's.
export async function storeRun(
  run: DeviceRun,
  event: TerminalEvent,
  controller: RunController,
): Promise<StoredThread | null> {
  const thread = event.metadata?.thread
  if (!isThread(thread)) return null
  const changedSince = controller.settingsChangedSince(run)
  let superseded = false
  const saved = await run.store.update(
    run.threadId,
    (stored) => {
      if (!controller.storesThread(run)) {
        superseded = true
        return null
      }
      return {
        ...thread,
        id: run.threadId,
        messages: withHeldImages(
          afterEarlier(stored?.messages ?? [], thread.messages),
          new Map([...heldImages(stored?.messages ?? []), ...run.images]),
        ),
        ...(stored ? pick(stored, changedSince) : {}),
      }
    },
    run.originals,
  )
  if (saved || superseded) run.threadStored = true
  return saved
}

// A device run the harness no longer has, whose final event never returned
// the thread, leaves the chat with the replies it streamed as interrupted.
// A reply is stored with its text, as the harness stores one.
export function storeCutOff(
  run: DeviceRun,
  state: ChatState,
): Promise<StoredThread | null> {
  return run.store.update(run.threadId, (stored) => {
    if (!stored) return null
    const replies = cutOffReplies(state, stored.messages, !run.threadStored)
    if (!replies.length) return null
    const records = replies.map((reply): ThreadMessage => ({
      ...stored.messages.find(({ id }) => id === reply.id),
      ...reply,
      content: (reply.timeline ?? [])
        .filter(({ type }) => type === 'content')
        .map(({ content }) => content ?? '')
        .join(''),
    }))
    return {
      ...stored,
      messages: withReplies(stored.messages, records, state.messages),
    }
  })
}

// The chat a request sends: from its latest compaction marker on while the
// harness takes it so and reads no more of it for the message the request
// is about, or the question a turn answers, and otherwise whole.
const sendable = (
  thread: StoredThread,
  about?: string,
  answering?: boolean,
): StoredThread =>
  getView().session?.features[PARTIAL_THREAD_FEATURE]
    ? fromLatestCompaction(thread, about, answering)
    : thread

// The chats a browser keeps: in IndexedDB for an account, in the tab for a
// signed-out visitor, or in memory for a temporary chat. Each turn carries
// the chat, and a run's final event returns it.
export function deviceThreads({
  api,
  store,
  controller,
  attachments,
  list,
  saved,
}: {
  api: HarnessAPI
  store: LocalThreadStore
  controller: RunController
  attachments: OpenAttachments
  list: ListEdits
  // The store holds a new chat now, so its route can open it.
  saved(threadId: string): void
}): ThreadStore {
  // The chat as this device stores it, or an empty one.
  const transcript = async (threadId: string): Promise<StoredThread> =>
    (await store.get(threadId)) ?? newThread(threadId)
  const viewOf = async (thread: StoredThread) =>
    localThreadView(
      thread,
      thread.messages.some((message) => message.attachments?.length)
        ? await store.originalIds(thread.id)
        : undefined,
    )
  // The harness applies an operation to the chat this device sends it,
  // whole unless the operation says what it sends. The chat it answers with
  // follows the messages this device left out, and keeps the images this
  // device holds where the harness left them out.
  const request = async (
    path: ChangeRoute,
    stored: StoredThread,
    fields: Record<string, unknown>,
    sent: StoredThread = stored,
  ): Promise<StoredThread> => {
    const { thread } = await api.post<{ thread?: unknown }>(
      path,
      { ...fields, local: true, thread: sent },
      { keyless: true },
    )
    if (!isThread(thread))
      throw new HarnessError({
        code: ERROR_CODES.upstreamRefused,
        action: ERROR_ACTIONS.retry,
        message: 'The chat service returned an invalid chat.',
      })
    return {
      ...thread,
      messages: withHeldImages(
        afterEarlier(stored.messages, thread.messages),
        heldImages(stored.messages),
      ),
    }
  }
  // Stores the changed chat in place of the copy it was made from. When a
  // run stored its thread meanwhile, the run's thread keeps its messages and
  // takes the settings the change made; a change of messages fails. A change
  // sends the chat whole unless it says what it sends of it.
  const change = async (
    threadId: string,
    path: ChangeRoute,
    fields: Record<string, unknown>,
    sending: (thread: StoredThread) => StoredThread = (thread) => thread,
  ): Promise<StoredThread | null> => {
    const sent = await store.get(threadId)
    if (!sent) return null
    const changed = await request(path, sent, fields, sending(sent))
    const settings = USER_SETTINGS.filter(
      (setting) => changed[setting] !== sent[setting],
    )
    if (settings.length) controller.settingsChanged(threadId, settings)
    const before = JSON.stringify(sent)
    return store.update(threadId, (current) => {
      if (!current) return null
      if (JSON.stringify(current) === before)
        return { ...changed, id: threadId }
      if (path !== ROUTES.update) throw changedMeanwhile()
      return { ...current, ...pick(changed, settings) }
    })
  }
  return {
    local: true,
    async get(threadId) {
      await controller.waitForSave(threadId)
      const thread = await store.get(threadId)
      if (!thread) return null
      attachments.rememberThread(thread)
      return viewOf(thread)
    },
    // A run's window of a chat on this device starts later than the
    // device's copy, which holds the rest.
    async older(threadId, before) {
      const stored = await store.get(threadId)
      const messages = stored ? (await viewOf(stored)).messages : []
      const index = messages.findIndex((message) => message.id === before)
      return {
        messages: messages.slice(0, Math.max(index, 0)),
        hasOlder: false,
      }
    },
    // An update may apply a saved prompt, which the profile holds. Whether
    // the chat is a favorite is kept here alone: the harness refuses to pin
    // a chat it does not store, and takes the pin from the chat it is sent,
    // as when the chat moves to the cloud.
    async update(threadId, { pinned, projectId: _project, ...patch }) {
      let changed: StoredThread | null = null
      if (pinned !== undefined) {
        controller.settingsChanged(threadId, ['pinned'])
        changed = await store.update(
          threadId,
          (current) => current && { ...current, pinned },
        )
        if (!changed) return null
      }
      if (Object.keys(patch).length)
        changed = await change(
          threadId,
          ROUTES.update,
          { id: threadId, ...patch, profile: getView().profile },
          (thread) => sendable(thread),
        )
      if (!changed) return null
      const summary = localSummary(changed)
      list.replace(summary)
      return summary
    },
    async remove(threadId) {
      await store.delete(threadId)
      list.remove(threadId)
      // The harness keeps a chat's last reply for a while for this device to
      // collect. The chat is deleted here whether or not it hears.
      void api
        .post(ROUTES.delete, { id: threadId, local: true }, { keyless: true })
        .catch((error) =>
          logError(
            'Failed to tell the chat service a chat was deleted',
            error,
            {
              component: 'deviceThreads',
              action: 'remove',
              metadata: { chatId: threadId },
            },
          ),
        )
    },
    // The harness makes the fork, a new chat under an id it chooses, which
    // this device stores beside the chat it came from.
    async fork(threadId, messageId) {
      const source = await store.get(threadId)
      if (!source) return null
      const forked = await request(ROUTES.fork, source, {
        threadId,
        messageId,
      })
      const originals = await store.originals(
        threadId,
        forked.messages.flatMap((message) =>
          (message.attachments ?? []).map((attachment) => attachment.id),
        ),
      )
      return (await store.add(forked, originals)) && forked.id
    },
    async deleteMessage(threadId, messageId) {
      const changed = await change(threadId, ROUTES.messageDelete, {
        threadId,
        messageId,
      })
      return changed && viewOf(changed)
    },
    async editReply(threadId, messageId, content) {
      const changed = await change(threadId, ROUTES.messageUpdate, {
        threadId,
        messageId,
        content,
      })
      return changed && viewOf(changed)
    },
    async answerQuestions(threadId, messageId, toolCallId, changes) {
      const changed = await change(
        threadId,
        ROUTES.messageAnswer,
        { threadId, messageId, toolCallId, ...changes },
        (thread) => sendable(thread, messageId),
      )
      return changed && viewOf(changed)
    },
    // A chat kept on this device is shared from its own copy, which the
    // harness seals without storing it.
    async share(threadId) {
      const input = {
        local: true,
        threadId,
        thread: shareThread(await transcript(threadId)),
      }
      const { url } = await api.post<{ url: string }>(ROUTES.share, input, {
        keyless: true,
      })
      return url
    },
    // The harness reads a message of the chat this device sends it.
    async speech(threadId, messageId, signal) {
      const thread = await store.get(threadId)
      if (!thread) throw notOnDevice('chat')
      return api.stream(
        ROUTES.speech,
        {
          local: true,
          threadId,
          thread: sendable(thread, messageId),
          messageId,
          ...speechSpeed(),
        },
        { signal, keyless: true },
      )
    },
    runKey: () => ({}),
    // A device chat never works in the Bunker.
    bunkerInput: () => ({}),
    // A turn carries the thread and the profile instead of the content key,
    // which it never uses. The harness makes a new chat from its first turn,
    // as it does a stored one.
    async prepareTurn(threadId, { defaults, fields }, settings) {
      const run: DeviceRun = {
        threadId,
        store,
        images: new Map(),
        // A turn queued behind a reply goes on from the reply's thread, so
        // it holds no more of the user's changes than the reply's turn read.
        since:
          controller.deviceRuns.get().get(threadId)?.since ?? controller.tick(),
      }
      controller.begin(run)
      const shown = controller.track()
      let stored: StoredThread | null
      try {
        stored = await store.get(threadId)
      } catch (cause) {
        controller.settle(run)
        throw cause
      }
      if (!shown()) return null
      const { first, presetChosen, presetId, profile } = settings
      const {
        bunker: _bunker,
        key: _key,
        projectId: _projectId,
        ...deviceFields
      } = fields
      const mergedOptions = deviceFields.options ?? defaults.options
      let localOptions = mergedOptions
      if (
        mergedOptions &&
        (mergedOptions.research !== undefined ||
          mergedOptions.connectors !== undefined)
      ) {
        const {
          research: _research,
          connectors: _connectors,
          ...rest
        } = mergedOptions
        localOptions = rest
      }
      const input: Turn = {
        ...defaults,
        ...(stored
          ? {
              // A retry answers the chat's last question again.
              thread: sendable(
                stored,
                deviceFields.messageId ??
                  (deviceFields.kind === 'retry'
                    ? stored.messages.at(-1)?.id
                    : undefined),
                true,
              ),
            }
          : {}),
        presetId: first && presetChosen ? presetId : undefined,
        ...deviceFields,
        ...(localOptions !== undefined ? { options: localOptions } : {}),
        threadId,
        local: true,
        profile,
      }
      const base = stored ?? newThread(threadId)
      const sent = uploaded(fields.attachments)
      run.images = holdImages(sent, heldImages(base.messages))
      run.originals = attachments.originalsOf(sent)
      return {
        input,
        resend: input,
        run,
        // The chat keeps the message until the run returns the thread, so a
        // new chat is listed from its first message.
        keep: (message) =>
          store
            .update(
              threadId,
              (current) => ({
                ...(current ?? base),
                messages: [...(current ?? base).messages, message],
                updatedAt: message.createdAt,
              }),
              run.originals,
            )
            .then((kept) => {
              if (kept) saved(threadId)
            })
            .catch((cause) =>
              logError('Failed to keep a sent message on this device', cause, {
                component: 'deviceThreads',
                action: 'keep',
              }),
            ),
      }
    },
    // A run this page started, or one a reloaded page left behind.
    liveRun(thread: Thread) {
      const receipt = controller.receipt()
      const candidate =
        controller.deviceRuns.get().get(thread.id)?.run ??
        (receipt?.threadId === thread.id ? receipt : undefined)
      return candidate && !controller.isFinishedRun(candidate.runId)
        ? candidate
        : undefined
    },
    async follow(threadId, runId) {
      return {
        input: { threadId, runId },
        device: controller.deviceRuns.get().get(threadId) ?? {
          threadId,
          store,
          images: holdImages(
            [...attachments.uploads.values()],
            heldImages((await transcript(threadId)).messages),
          ),
          // A run this page did not start read the chat before any change
          // the page made to it.
          since: 0,
        },
      }
    },
    async askContext(threadId, profile) {
      const thread = await store.get(threadId)
      return {
        threadId,
        local: true,
        ...(thread ? { thread: sendable(thread) } : {}),
        profile,
      }
    },
    // A chat on this device keeps a document's text in its descriptor.
    documentText: (threadId, attachment) =>
      attachments.text(attachment.id, async () => {
        const descriptor =
          attachments.uploads.get(attachment.id) ??
          (threadId ? await store.get(threadId) : null)?.messages
            .flatMap((message) => message.attachments ?? [])
            .find((candidate) => candidate.id === attachment.id)
        if (!descriptor) throw notOnDevice('document')
        return localDocumentText(descriptor)
      }),
    // The file the user picked when this device keeps it, or else the copy
    // the chat sends models.
    async image(threadId, attachment: UIAttachment) {
      const image =
        attachments.originals.get(attachment.id) ??
        (threadId
          ? (await store.originals(threadId, [attachment.id])).get(
              attachment.id,
            )
          : undefined) ??
        attachments.images.get(attachment.id)
      if (!image) throw notOnDevice('image')
      return imageBlob(image)
    },
    // A chat on this device keeps no file as it was uploaded.
    // An imported archive can supply the original separately in the file store.
    async original(threadId, attachment) {
      if (threadId) {
        const original = (await store.originals(threadId, [attachment.id])).get(
          attachment.id,
        )
        if (original) return originalBlob(original)
      }
      throw notOnDevice('file')
    },
  }
}
