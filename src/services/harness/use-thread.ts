import { safeHttpsUrl } from '@/components/chat/own-bunker-link'
import {
  isPresetModelAvailable,
  isValidReasoningEffort,
} from '@/components/chat/prompts/preset-settings'
import {
  isInvisibleBlock,
  segmentTimeline,
  withoutRetriedWidgetCalls,
} from '@/components/chat/renderers/default/timeline-segments'
import type {
  Chat,
  Message,
  QueuedMessage,
  TimelineResearchSteerBlock,
  Attachment as UIAttachment,
} from '@/components/chat/types'
import type { ReasoningEffort } from '@/config/models'
import { DEFAULT_CHAT_TITLE, TEMPORARY_CHAT_TITLE } from '@/constants/chat'
import { useAutoLockActivityHold } from '@/services/auto-lock/coordinator'
import {
  ENCRYPTION_KEY_CHANGED_EVENT,
  encryptionService,
} from '@/services/encryption/encryption-service'
import { useReloadHold } from '@/services/reload-when-updated'
import { chatStorageScope } from '@/services/storage/indexed-db'
import { workspaceStorageKey } from '@/services/workspaces'
import { uint8ArrayToBase64 } from '@/utils/binary-codec'
import { logError } from '@/utils/error-handling'
import { pickedAsGif } from '@/utils/file-types'
import {
  extractLatestTimerDirective,
  timerWakeupPrompt,
  type ScheduledTimer,
} from '@tinfoil/chat-client/timers'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { chatActions } from './chat-actions'
import { useChatList } from './chat-list'
import { useChatOrder } from './chat-order'
import { chatTurns } from './chat-turns'
import { uploadsAsImage } from './composer'
import { deviceThreads, storeCutOff, storeRun } from './device-threads'
import {
  CHECKING_ARTIFACTS,
  drawsArtifact,
  FollowedArtifacts,
} from './followed-artifacts'
import { claimGuestChats, useGuestHistory } from './guest-history'
import {
  localDocumentText,
  localThreadStore,
  memoryThreadStore,
} from './local-threads'
import { OpenAttachments } from './open-attachments'
import {
  onDevice,
  presetIdOf,
  type OpenChat,
  type OpenChatResult,
  type PresetChoice,
} from './open-chat'
import {
  ARTIFACT_VERSIONS_FEATURE,
  BUNKER_STEER_FEATURE,
  ERROR_ACTIONS,
  ERROR_CODES,
  RESEARCH_STEER_FEATURE,
  ROUTES,
} from './protocol'
import { useHarness } from './provider'
import {
  AnswerSaves,
  sentAnswers,
  type AnswerSaveStatus,
} from './question-answers'
import {
  cutOffReplies,
  initialChat,
  isRunning,
  isStopping,
  withReplies,
  type ChatState,
} from './reducer'
import {
  RunController,
  type BunkerTimeoutDetail,
  type DeviceRun,
} from './run-controller'
import { getView, reportHarnessError } from './runtime'
import { HarnessError } from './sse'
import { createStore, useStore } from './store'
import { cloudThreads, type AskContext, type ThreadStore } from './thread-store'
import type {
  AttachmentDescriptor,
  GivenAnswers,
  QueueItem,
  Session,
  Thread,
  Turn,
  Message as WireMessage,
} from './types'
import {
  attachmentView,
  compactable,
  compactedView,
  compactionViews,
  lastActive,
  listedTime,
  messageView,
  queuedAttachmentViews,
  shownMessages,
  threadView,
  type ShownMessage,
} from './view-model'
import { WebTimerManager } from './web-timers'

// A chat none of whose answers are saving.
const NO_ANSWER_SAVES: Record<string, AnswerSaveStatus> = {}
const BROWSER_IMAGE = /^image\/(?:jpeg|png|gif|webp|bmp)$/i
const ARTIFACT_PREVIEW_WIDGET = 'render_artifact_preview'
const QUESTIONS_WIDGET = 'render_questions'

function answersResearchQuestions(list: ShownMessage[]): boolean {
  if (list.at(-1)?.role !== 'user') return false
  const prior = list.slice(0, -1)
  const questionIndex = prior.findLastIndex(
    (message) => message.role === 'user',
  )
  if (questionIndex < 0 || !prior[questionIndex].research) return false
  return prior
    .slice(questionIndex + 1)
    .some(
      (message) =>
        message.role === 'assistant' &&
        !message.research &&
        (message.timeline ?? []).some(
          (block) =>
            block.type === 'tool_call' && block.name === QUESTIONS_WIDGET,
        ),
    )
}

export interface ThreadRoute {
  // The route names a chat stored on this device (/chat/local/:id).
  local?: boolean
  // A new chat starts on this device, as from the sidebar's Local tab.
  newChatLocal?: boolean
}

export function useThread(
  initialId?: string | null,
  projectId?: string | null,
  route: ThreadRoute = {},
) {
  const {
    api,
    session,
    profile,
    profileReady,
    keyReady,
    keyLocked,
    error: sessionError,
    cloud,
    chatRevision,
  } = useHarness()
  const [{ open, controller, attachments, moving, temporaryChats }] = useState(
    () => ({
      open: createStore<OpenChat>({
        id: null,
        temporary: false,
        local: !cloud || !!route.local || !!route.newChatLocal,
        unsaved: null,
        loadingId: null,
        failedId: null,
        notFound: false,
        model: '',
        failure: null,
        presetChosen: false,
        chosenPresetId: null,
        modelChosen: false,
        reasoningEffortChosen: false,
        thinkingChosen: false,
        research: false,
      }),
      controller: new RunController(
        api,
        {},
        workspaceStorageKey(`harness-run:${api.userId ?? 'anonymous'}`),
      ),
      attachments: new OpenAttachments(),
      moving: new Map<string, Promise<unknown>>(),
      // A temporary chat, kept in page memory; each new chat starts another.
      temporaryChats: { store: memoryThreadStore() },
    }),
  )
  // The answers picked in questions widgets that are not saved yet.
  const [answers] = useState(() => new AnswerSaves())
  // The latest versions of the artifacts each stored chat drew.
  const [followed] = useState(() => new FollowedArtifacts(api))
  // How many times the open chat was read again as its revision changed.
  const [rereads, setRereads] = useState(0)
  const SECONDS_PER_MINUTE = 60
  const SECONDS_PER_HOUR = 3600

  function bunkerTimeoutTitle(runTimeoutSeconds?: number): string {
    if (!runTimeoutSeconds || runTimeoutSeconds <= 0)
      return 'This job reached the time limit'
    if (runTimeoutSeconds % SECONDS_PER_HOUR === 0)
      return `This job reached the ${runTimeoutSeconds / SECONDS_PER_HOUR}-hour limit`
    if (runTimeoutSeconds % SECONDS_PER_MINUTE === 0)
      return `This job reached the ${runTimeoutSeconds / SECONDS_PER_MINUTE}-minute limit`
    return `This job reached the ${runTimeoutSeconds}-second limit`
  }

  // The view of each message, kept until the message, whether it streams,
  // the reasoning summaries, why its reply stopped or whether it researches
  // change, so a message that did not change keeps its view.
  const [views] = useState(
    () =>
      new WeakMap<
        WireMessage,
        {
          streaming: boolean
          summaries: ChatState['summaries']
          canceled: boolean
          truncated: boolean
          bunkerTimeout: BunkerTimeoutDetail | undefined
          bunkerConfig: Session['bunker']
          research: boolean
          view: Message
        }
      >(),
  )
  // A device chat's message with the image bytes the chat holds, kept until
  // its view or those bytes change, so it too keeps its identity.
  const [withHeldImages] = useState(
    () =>
      new WeakMap<
        Message,
        {
          held: ({ base64: string } | undefined)[]
          shown: Message
        }
      >(),
  )
  const patch = useCallback(
    (fields: Partial<OpenChat>) => open.update((o) => ({ ...o, ...fields })),
    [open],
  )
  const report = useCallback(
    (cause: unknown) => {
      if (
        api.lifetime.signal.aborted ||
        (cause instanceof DOMException && cause.name === 'AbortError')
      )
        return
      controller.errorAt = Date.now()
      if (cause instanceof HarnessError)
        api.reportRateLimit(cause.detail.rateLimit)
      patch({
        failure: {
          message:
            cause instanceof Error
              ? cause.message
              : 'The connection failed. Reconnect to continue.',
          ...(cause instanceof HarnessError ? { detail: cause.detail } : {}),
        },
      })
    },
    [api, controller, patch],
  )
  const markSaved = useCallback(
    (threadId: string) =>
      open.update((o) =>
        o.unsaved === threadId ? { ...o, unsaved: null } : o,
      ),
    [open],
  )
  const device = useMemo(
    () => localThreadStore(chatStorageScope(api.userId)),
    [api.userId],
  )
  const { order } = useChatOrder()
  const list = useChatList({
    api,
    cloud,
    keyReady,
    projectId,
    order,
    device,
    revision: chatRevision,
  })
  const { clearCloud } = list
  const cloudStore = useMemo(
    () => cloudThreads(api, list.cloud, attachments),
    [api, list.cloud, attachments],
  )
  const deviceStore = useMemo(
    () =>
      deviceThreads({
        api,
        store: device,
        controller,
        attachments,
        list: list.device,
        saved: markSaved,
      }),
    [api, device, controller, attachments, list.device, markSaved],
  )
  // The open chat's store. A temporary chat runs as a chat on this device
  // whose thread lives only in page memory, with or without cloud sync.
  const openStore = (): ThreadStore => {
    const { local, temporary } = open.get()
    if (!temporary) return local ? deviceStore : cloudStore
    return deviceThreads({
      api,
      store: temporaryChats.store,
      controller,
      attachments,
      list: { add() {}, replace() {}, remove() {} },
      saved: markSaved,
    })
  }
  const storeOf = (threadId: string): ThreadStore =>
    open.get().id === threadId
      ? openStore()
      : !api.cloud || list.isOnDevice(threadId)
        ? deviceStore
        : cloudStore
  const reset = useCallback(() => {
    controller.reset()
    attachments.clear()
    open.update((o) => ({
      ...o,
      id: null,
      loadingId: null,
      failedId: null,
      failure: null,
      notFound: false,
      unsaved: null,
      model: '',
      presetChosen: false,
      chosenPresetId: null,
      modelChosen: false,
      webSearch: undefined,
      reasoningEffort: undefined,
      reasoningEffortChosen: false,
      thinkingEnabled: undefined,
      thinkingChosen: false,
      research: false,
    }))
  }, [controller, attachments, open])
  // What a new chat's saved prompt chooses and the user did not change,
  // which the composer shows until the first turn, when the harness applies
  // it. A model the catalog no longer offers is not shown.
  const presetChoice = (): PresetChoice => {
    const current = open.get()
    if (current.id) return {}
    const { customPromptPresets } = profile
    const saved: Record<string, unknown>[] = Array.isArray(customPromptPresets)
      ? customPromptPresets
      : []
    const preset = saved.find(
      (candidate) => candidate?.id === presetIdOf(current, profile),
    )
    if (!preset) return {}
    const canOverrideReasoning =
      !cloud || session?.features.promptPresetReasoning === true
    return {
      ...(!current.modelChosen &&
      typeof preset.model === 'string' &&
      isPresetModelAvailable(preset.model, session?.models ?? [])
        ? { model: preset.model }
        : {}),
      ...(current.webSearch === undefined &&
      typeof preset.webSearchEnabled === 'boolean'
        ? { webSearchEnabled: preset.webSearchEnabled }
        : {}),
      ...(canOverrideReasoning &&
      !current.thinkingChosen &&
      typeof preset.thinkingEnabled === 'boolean'
        ? { thinkingEnabled: preset.thinkingEnabled }
        : {}),
      ...(canOverrideReasoning &&
      !current.reasoningEffortChosen &&
      isValidReasoningEffort(preset.reasoningEffort)
        ? { reasoningEffort: preset.reasoningEffort }
        : {}),
    }
  }
  // A chat as its store holds it, under the answers picked in it that are
  // not saved yet.
  const storedChat = useCallback(
    (thread: Thread) => {
      const loaded = initialChat(thread)
      return {
        ...loaded,
        messages: answers.overlay(thread.id, loaded.messages),
      }
    },
    [answers],
  )
  // Shows the open chat as it is stored once its run is over, as when the
  // harness no longer has the run or had applied a turn sent again. A chat
  // never saved keeps what it shows. A chat on this device keeps the
  // replies its run streamed that its stored copy lacks, as interrupted, and
  // stores them, since only the run's final event returns them; the harness
  // stores a cloud chat's replies itself, and its copy is shown as it is.
  async function showStored(threadId: string, run?: DeviceRun) {
    if (open.get().id !== threadId) return
    const shown = controller.track()
    const thread = await openStore().get(threadId)
    if (!shown()) return
    if (thread) markSaved(threadId)
    const streamed = controller.view.get()
    const replies = run
      ? cutOffReplies(streamed, thread?.messages ?? [], !run.threadStored)
      : []
    controller.view.set(
      thread
        ? storedChat({
            ...thread,
            messages: withReplies(thread.messages, replies, streamed.messages),
          })
        : {
            ...streamed,
            messages: withReplies(
              streamed.messages,
              replies,
              streamed.messages,
            ),
            status: 'idle',
            error: undefined,
            stopping: undefined,
          },
    )
    if (run && replies.length) await storeCutOff(run, streamed)
  }
  controller.hooks = {
    accepted: markSaved,
    // The chat list shows a stored chat as its run reports it.
    summary(thread) {
      const current = open.get()
      if (!onDevice(current) && current.id === thread.id)
        list.cloud.reported(thread)
    },
    async saved(run, event, attached) {
      try {
        const saved = await storeRun(run, event, controller)
        if (!saved) return
        markSaved(saved.id)
        if (open.get().id !== saved.id) return
        attachments.rememberThread(saved)
        controller.view.update((state) => {
          const shown = state.snapshot.thread
          return shown?.id === saved.id && shown.title !== saved.title
            ? {
                ...state,
                snapshot: {
                  ...state.snapshot,
                  thread: {
                    ...shown,
                    title: saved.title,
                    titleState: saved.titleState,
                  },
                },
              }
            : state
        })
      } catch (cause) {
        logError('Failed to save a local chat', cause, {
          component: 'useThread',
          action: 'saveRun',
        })
        if (attached) {
          const message = 'This chat could not be saved on this device.'
          patch({
            failure: {
              message,
              detail: {
                code: ERROR_CODES.localSaveFailed,
                action: ERROR_ACTIONS.stop,
                message,
              },
            },
          })
        }
      }
    },
    ended: list.reload,
    gone: (threadId, run) => showStored(threadId, run).catch(report),
    async cutOff(run, state) {
      try {
        await storeCutOff(run, state)
      } catch (cause) {
        logError('Failed to save a cut-off reply on this device', cause, {
          component: 'useThread',
          action: 'saveCutOff',
        })
      }
    },
  }
  async function openChat(
    threadId: string,
    options: { local?: boolean } = {},
  ): Promise<OpenChatResult> {
    const local = options.local ?? (!api.cloud || list.isOnDevice(threadId))
    reset()
    const shown = controller.track()
    patch({ loadingId: threadId, temporary: false, local })
    try {
      const store = local ? deviceStore : cloudStore
      let thread = await store.get(threadId)
      if (!thread && local && api.userId && shown()) {
        // Signing in returns to the guest chat's local URL.
        await claimGuestChats(api)
        thread = await store.get(threadId)
      }
      if (!shown()) return { status: 'superseded' }
      if (!thread) {
        patch({ temporary: false, local, notFound: true, failedId: threadId })
        return { status: 'not-found' }
      }
      controller.view.set(storedChat(thread))
      patch({
        id: thread.id,
        temporary: false,
        local,
        model: thread.model ?? '',
        presetChosen: true,
        chosenPresetId: thread.presetId ?? null,
        webSearch: undefined,
        reasoningEffort: isValidReasoningEffort(thread.reasoningEffort)
          ? thread.reasoningEffort
          : undefined,
        reasoningEffortChosen: false,
        thinkingEnabled:
          typeof thread.thinkingEnabled === 'boolean'
            ? thread.thinkingEnabled
            : undefined,
        thinkingChosen: false,
      })
      // A run of the chat may still be live: one this page started, one a
      // reloaded page left behind, or one the harness names.
      const live = store.liveRun(thread)
      if (!live) return { status: 'opened', thread }
      if (controller.isFinishedRun(live.runId)) {
        const refreshed = !local ? await store.get(threadId) : null
        if (!shown()) return { status: 'superseded' }
        if (refreshed) {
          controller.view.set(storedChat(refreshed))
          return { status: 'opened', thread: refreshed }
        }
        return { status: 'opened', thread }
      }
      api.client.locate(threadId, live.instance)
      const { input, device: run } = await store.follow(threadId, live.runId)
      if (!shown()) return { status: 'superseded' }
      if (controller.isFinishedRun(live.runId)) {
        const refreshed = await store.get(threadId)
        if (!shown()) return { status: 'superseded' }
        if (refreshed) {
          controller.view.set(storedChat(refreshed))
          return { status: 'opened', thread: refreshed }
        }
        return { status: 'opened', thread }
      }
      void controller.run(ROUTES.follow, input, { device: run, quiet: !!run })
      return { status: 'opened', thread }
    } catch (cause) {
      if (!shown()) return { status: 'superseded' }
      patch({ failedId: threadId })
      if (
        cause instanceof HarnessError &&
        cause.code === ERROR_CODES.threadNotFound
      ) {
        patch({ notFound: true })
        return { status: 'not-found' }
      }
      throw cause
    } finally {
      if (shown()) patch({ loadingId: null })
    }
  }
  const actions = chatActions({
    api,
    controller,
    open,
    list,
    device,
    temporary: () => temporaryChats.store,
    storeOf,
    moving,
    answers,
    reset,
    openChat,
  })
  // The route opened last, so updates of the open chat do not reopen it.
  const opened = useRef<string | null>(null)
  const turns = chatTurns({
    api,
    controller,
    open,
    attachments,
    session: session ?? undefined,
    profile,
    projectId,
    moving,
    answers,
    openStore,
    patch,
    report,
    presetChoice,
    claim: (threadId) => {
      opened.current = threadId
    },
    reopen: () =>
      initialId ? openChat(initialId, { local: !!route.local }) : undefined,
  })
  const openState = useStore(open)
  const state = useStore(controller.view)
  const [steering, setSteering] = useState<{
    runId: string
    notes: TimelineResearchSteerBlock[]
  } | null>(null)
  if (
    steering &&
    (steering.runId !== state.runId || state.status !== 'streaming')
  )
    setSteering(null)
  const deviceRuns = useStore(controller.deviceRuns)
  const fireTimerRef = useRef<
    (threadId: string, timer: ScheduledTimer) => boolean
  >(() => false)
  const timers = useMemo(
    () =>
      new WebTimerManager((threadId, timer) =>
        fireTimerRef.current(threadId, timer),
      ),
    [],
  )
  useEffect(() => () => timers.dispose(), [timers])
  const activeTimers = useStore(timers.active)
  const appliedTimerMessage = useRef<string | null>(null)
  const wasRunning = useRef(false)
  fireTimerRef.current = (threadId, timer) => {
    const current = open.get()
    if (current.id !== threadId || current.loadingId) return false
    const pendingMove = moving.get(threadId)
    if (pendingMove) {
      void pendingMove.then(
        () => timers.flushDue(),
        () => timers.flushDue(),
      )
      return false
    }
    const view = controller.view.get()
    if (view.flagged) {
      timers.cancel(threadId)
      return false
    }
    if (isRunning(view)) return false
    const sent = turns.send({ content: timerWakeupPrompt(timer.reason) })
    if (!sent) return false
    void sent.catch(report)
    return true
  }
  useGuestHistory(
    api,
    cloud &&
      keyReady &&
      profileReady &&
      !openState.loadingId &&
      !deviceRuns.size,
    actions.moveToCloud,
  )
  const canceledMessages = useStore(controller.canceled)
  const truncatedMessages = useStore(controller.truncated)
  const bunkerTimeouts = useStore(controller.bunkerTimeouts)
  const answerSaves = useStore(answers.status)
  // What the open chat's questions last sent the model of each widget's
  // answers, the same while that does not change.
  const sentKey = JSON.stringify(sentAnswers(state.messages))
  const sent = useMemo(
    (): Record<string, GivenAnswers> => JSON.parse(sentKey),
    [sentKey],
  )
  const refreshedChat = useRef<{ id: string; revision: string } | null>(null)
  // The open chat has changes its store has not answered. A copy read
  // meanwhile would take them back, so the chat is read again once they are.
  const changes = useStore(controller.changes)
  const changingOpen = changes.has(openState.id ?? '')
  useEffect(() => {
    if (
      !chatRevision ||
      !keyReady ||
      onDevice(open.get()) ||
      !open.get().id ||
      open.get().loadingId ||
      open.get().unsaved === open.get().id ||
      state.status !== 'idle' ||
      changingOpen
    )
      return
    const id = open.get().id!
    if (
      refreshedChat.current?.id === id &&
      refreshedChat.current.revision === chatRevision
    )
      return
    const shown = controller.track()
    let cancelled = false
    void (async () => {
      const thread = await cloudStore.get(id)
      if (!thread) return
      const wanted = controller.view.get().messages.length
      while (thread.hasOlder && thread.messages.length < wanted) {
        const older = await cloudStore.older(id, thread.messages[0]?.id)
        if (!older.messages.length) break
        thread.messages.unshift(...older.messages)
        thread.hasOlder = older.hasOlder
      }
      if (cancelled || !shown() || controller.view.get().status !== 'idle')
        return
      // The compaction the chat points out outlives the chat read again,
      // as the compaction itself changes the chat's revision.
      const { compacted, cursors } = controller.view.get()
      controller.view.set({
        ...storedChat(thread),
        cursors,
        ...(compacted ? { compacted } : {}),
      })
      refreshedChat.current = { id, revision: chatRevision }
      setRereads((count) => count + 1)
      patch({
        model: thread.model,
        chosenPresetId: thread.presetId ?? null,
        presetChosen: true,
        webSearch: undefined,
        reasoningEffort: isValidReasoningEffort(thread.reasoningEffort)
          ? thread.reasoningEffort
          : undefined,
        reasoningEffortChosen: false,
        thinkingEnabled:
          typeof thread.thinkingEnabled === 'boolean'
            ? thread.thinkingEnabled
            : undefined,
        thinkingChosen: false,
      })
    })().catch((cause) => {
      if (cancelled || !shown()) return
      if (
        cause instanceof HarnessError &&
        cause.code === ERROR_CODES.threadNotFound
      ) {
        reset()
        patch({ notFound: true })
      } else report(cause)
    })
    return () => {
      cancelled = true
    }
  }, [
    chatRevision,
    keyReady,
    cloudStore,
    controller,
    open,
    patch,
    report,
    reset,
    state.status,
    storedChat,
    changingOpen,
  ])
  // A new chat follows the model the user picked last, as the profile
  // loads, until the user chooses one in it or sends its first message. A
  // chat stored without a model continues on that pick.
  const pickedModel = profile.selectedModel || session?.defaultModel || ''
  useEffect(() => {
    if (pickedModel && openState.id && !openState.model)
      patch({ model: pickedModel })
  }, [pickedModel, openState.id, openState.model, patch])
  const previousCloud = useRef(cloud)
  useEffect(() => {
    if (previousCloud.current === cloud) return
    previousCloud.current = cloud
    if (!cloud) clearCloud()
    // A blank chat follows the storage mode; a stored chat of the harness
    // cannot stay open once cloud sync is off.
    const current = open.get()
    const nextLocal = !cloud || !!route.newChatLocal
    if (!current.id)
      patch({ local: nextLocal, ...(nextLocal ? { research: false } : {}) })
    else if (!cloud && !onDevice(current)) {
      reset()
      patch({ local: true })
    }
  }, [cloud, reset, route.newChatLocal, clearCloud, open, patch])
  const previousRoute = useRef(initialId)
  const previousNewChatLocal = useRef(!!route.newChatLocal)
  const previousProject = useRef(projectId)
  const leavingChat = !!previousRoute.current && !initialId
  useEffect(() => {
    previousRoute.current = initialId
    const changedStorage = previousNewChatLocal.current !== !!route.newChatLocal
    previousNewChatLocal.current = !!route.newChatLocal
    const changedProject = previousProject.current !== projectId
    previousProject.current = projectId
    if (leavingChat || (!initialId && (changedStorage || changedProject))) {
      newChat({ local: !!route.newChatLocal })
      return
    }
    if (!initialId) return
    // A route that names the open chat, as once a selection's address
    // lands, is the one opened last; a later route back to the chat
    // opened before it opens that chat again.
    if (open.get().id === initialId) {
      opened.current = initialId
      return
    }
    if (opened.current === initialId) return
    if (!route.local && !keyReady) return
    opened.current = initialId
    void openChat(initialId, { local: !!route.local }).catch(report)
    // Opening a route must not run again when its stream updates the view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialId, keyReady, route.local, route.newChatLocal, projectId])
  useEffect(() => {
    let currentKey = encryptionService.getKey()
    const clear = () => {
      const nextKey = encryptionService.getKey()
      if (nextKey === currentKey) return
      currentKey = nextKey
      clearCloud()
      followed.clear()
      timers.clearAll()
      if (onDevice(open.get())) return
      reset()
      opened.current = null
      controller.clearReceipt()
    }
    window.addEventListener(ENCRYPTION_KEY_CHANGED_EVENT, clear)
    return () => {
      window.removeEventListener(ENCRYPTION_KEY_CHANGED_EVENT, clear)
      reset()
    }
  }, [reset, clearCloud, followed, timers, open, controller])
  // Converts a file into the descriptor the turn that uses it sends. An
  // image's descriptor carries the copy the harness gives models; the file
  // itself is kept apart, to show and download. The harness keeps the file a
  // stored chat attaches as it was uploaded, which the unlocked content key
  // lets it, and the descriptor names where.
  async function upload(
    file: File,
    signal?: AbortSignal,
  ): Promise<AttachmentDescriptor> {
    if (
      cloud &&
      !onDevice(open.get()) &&
      !keyReady &&
      session?.features.imageOriginals
    ) {
      throw new HarnessError({
        code: ERROR_CODES.keyRequired,
        action: ERROR_ACTIONS.unlock,
        message:
          'Unlock cloud sync before attaching a file so its original can be kept.',
      })
    }
    const keepsOriginal =
      !onDevice(open.get()) &&
      keyReady &&
      (session?.features.imageOriginals === true ||
        !uploadsAsImage(file, session?.composer.attachments))
    const { attachment } = await api.upload<{
      attachment: AttachmentDescriptor
    }>(ROUTES.attachmentUpload, file, {}, { keyless: !keepsOriginal, signal })
    if (attachment.kind === 'image')
      attachments.originals.set(attachment.id, {
        base64: uint8ArrayToBase64(new Uint8Array(await file.arrayBuffer())),
        mimeType: file.type || attachment.mimeType,
      })
    return attachment
  }
  // Chooses the open chat's prompt. A new chat shows what the prompt chooses
  // until its first turn; the harness applies the prompt's settings to a
  // chat it is named for, and the chat then shows them.
  async function selectPreset(next: string | null) {
    const threadId = open.get().id
    if (!threadId) {
      patch({
        presetChosen: true,
        chosenPresetId: next,
        modelChosen: false,
        webSearch: undefined,
        reasoningEffort: undefined,
        reasoningEffortChosen: false,
        thinkingEnabled: undefined,
        thinkingChosen: false,
      })
      return
    }
    patch({ presetChosen: true, chosenPresetId: next })
    const summary = await actions.update(threadId, { presetId: next })
    if (summary && open.get().id === threadId)
      patch({
        model: summary.model,
        webSearch: undefined,
        reasoningEffort: isValidReasoningEffort(summary.reasoningEffort)
          ? summary.reasoningEffort
          : undefined,
        reasoningEffortChosen: false,
        thinkingEnabled:
          typeof summary.thinkingEnabled === 'boolean'
            ? summary.thinkingEnabled
            : undefined,
        thinkingChosen: false,
      })
  }
  function newChat(options: { local?: boolean } = {}) {
    opened.current = null
    reset()
    patch({ local: !api.cloud || !!options.local, temporary: false })
    temporaryChats.store = memoryThreadStore()
    controller.clearReceipt()
  }
  // The open chat's view.
  const { id, temporary, local, unsaved, failure } = openState
  const choice = presetChoice()
  const model = choice.model ?? (openState.model || pickedModel)
  const webSearch = openState.webSearch ?? choice.webSearchEnabled
  const reasoningEffort = openState.reasoningEffort ?? choice.reasoningEffort
  const thinkingEnabled = openState.thinkingEnabled ?? choice.thinkingEnabled
  const presetId = presetIdOf(openState, profile)
  const running =
    state.status === 'submitting' ||
    state.status === 'streaming' ||
    state.status === 'queued'
  useEffect(() => {
    const justFinished = wasRunning.current && !running
    wasRunning.current = running
    if (!justFinished || state.status !== 'idle' || state.stopping) return
    const threadId = open.get().id
    if (!threadId) return
    const latestAssistant = [...state.messages]
      .reverse()
      .find((m) => m.role === 'assistant')
    if (!latestAssistant || appliedTimerMessage.current === latestAssistant.id)
      return
    appliedTimerMessage.current = latestAssistant.id
    const directive = extractLatestTimerDirective(state.messages)
    if (!directive) return
    if (directive.kind === 'set') {
      timers.set(threadId, directive.timer)
    } else {
      timers.cancel(threadId)
    }
  }, [running, state.status, state.stopping, state.messages, open, timers])
  useEffect(() => {
    if (state.flagged && id) {
      timers.cancel(id)
    }
  }, [state.flagged, id, timers])
  useEffect(() => {
    if (!running && !openState.loadingId && id && !state.flagged) {
      timers.flushDue()
    }
  }, [id, openState.loadingId, running, state.flagged, timers])
  // A compaction the user asked for runs without a reply of its own.
  const compacting = running && !!state.compactTurn
  const isLocalChat = local && !temporary
  // The open stored chat follows the artifacts its replies drew to their
  // latest versions, which the harness reads as the chat shows, once a run
  // of it ends, and once the chat is read again.
  const followedChat =
    session?.features[ARTIFACT_VERSIONS_FEATURE] === true &&
    !!id &&
    !onDevice(openState) &&
    keyReady
      ? id
      : null
  const drawn = useMemo(() => drawsArtifact(state.messages), [state.messages])
  useEffect(() => {
    if (followedChat && drawn && !running) void followed.read(followedChat)
  }, [followed, followedChat, drawn, running, rereads])
  const followedChats = useStore(followed.chats)
  const shownList = shownMessages(state.messages)
  // A reply the user stopped shows as stopped at once, before the harness
  // ends it: the reply, or the message it had not begun answering.
  const stopped =
    isStopping(state) && !compacting ? shownList.at(-1) : undefined
  // The reply a research streams is one before its run commits it as one:
  // while a turn runs, the chat's last message is a reply to a question that
  // asks for deep research.
  const [question, reply] = shownList.slice(-2)
  const researching =
    running &&
    !compacting &&
    question?.role === 'user' &&
    !!question.research &&
    reply?.role === 'assistant'
      ? reply
      : undefined
  const viewOf = (message: ShownMessage, streaming: boolean) => {
    // A stopped reply continued since is no longer one.
    const canceled =
      message === stopped ||
      (canceledMessages.has(message.id) &&
        (message.role === 'user' || !!message.isInterrupted))
    const truncated =
      !canceled && truncatedMessages.has(message.id) && !!message.isInterrupted
    const bunkerTimeout = !canceled ? bunkerTimeouts.get(message.id) : undefined
    const bunkerConfig = session?.bunker
    const research = message === researching
    const kept = views.get(message)
    if (
      kept?.streaming === streaming &&
      kept.summaries === state.summaries &&
      kept.canceled === canceled &&
      kept.truncated === truncated &&
      kept.bunkerTimeout === bunkerTimeout &&
      kept.bunkerConfig === bunkerConfig &&
      kept.research === research
    )
      return kept.view
    const viewed = messageView(message, streaming, state.summaries)
    const shown = research ? { ...viewed, research: true } : viewed
    const view = canceled
      ? { ...shown, canceledByUser: true }
      : bunkerTimeout
        ? {
            ...shown,
            bunkerTimeout: {
              title:
                bunkerTimeout.title ||
                bunkerTimeoutTitle(bunkerConfig?.runTimeoutSeconds),
              suggestion:
                bunkerTimeout.suggestion ||
                'Files made so far are still in this chat, so you can ask Chat to continue.',
              ...(safeHttpsUrl(bunkerConfig?.dedicatedUrl)
                ? { dedicatedUrl: safeHttpsUrl(bunkerConfig?.dedicatedUrl) }
                : {}),
            },
          }
        : truncated
          ? { ...shown, truncated: true }
          : shown
    views.set(message, {
      streaming,
      summaries: state.summaries,
      canceled,
      truncated,
      bunkerTimeout,
      bunkerConfig,
      research,
      view,
    })
    return view
  }
  const messages = shownList.map((m) => {
    const view = viewOf(
      m,
      running && !compacting && !stopped && m === state.messages.at(-1),
    )
    if (!onDevice(openState) || !view.attachments?.length) return view
    // The device holds the GIF a resized image was picked as.
    const gifs = view.attachments.map(
      (attachment) => attachment.animated || pickedAsGif(attachment),
    )
    // An image stored without a thumbnail shows the bytes the chat holds, or
    // loads them as it shows; others load them when opened in the gallery.
    const held = view.attachments.map((attachment, index) =>
      attachment.thumbnailBase64 || gifs[index]
        ? undefined
        : attachments.images.get(attachment.id),
    )
    const kept = withHeldImages.get(view)
    if (kept && kept.held.every((image, index) => image === held[index]))
      return kept.shown
    const shown = {
      ...view,
      attachments: view.attachments.map((attachment, index) => {
        const image = held[index]
        if (image) return { ...attachment, base64: image.base64 }
        return gifs[index] ? { ...attachment, animated: true } : attachment
      }),
    }
    withHeldImages.set(view, { held, shown })
    return shown
  })
  const lastShown = shownList.at(-1)
  const steerableReply =
    researching && !researching.research && !researching.isInterrupted
      ? researching
      : undefined
  const activeStreamingRun =
    !!id &&
    !!state.runId &&
    state.status === 'streaming' &&
    !state.stopping &&
    !compacting
  const activeResearchRun =
    activeStreamingRun &&
    ((lastShown?.role === 'user' &&
      (!!lastShown.research || answersResearchQuestions(shownList))) ||
      !!steerableReply)
  const streamingReplyView =
    activeStreamingRun && messages.at(-1)?.role === 'assistant'
      ? messages.at(-1)
      : undefined
  const streamingTimeline = streamingReplyView
    ? withoutRetriedWidgetCalls(streamingReplyView.timeline ?? [])
    : []
  const activeBunkerRun =
    activeStreamingRun &&
    !activeResearchRun &&
    streamingTimeline.some((block) => block.type === 'bunker_step')
  const reportShowing =
    activeResearchRun && streamingReplyView
      ? segmentTimeline(streamingTimeline, true).some(
          (segment) =>
            segment.kind === 'block' &&
            (segment.block.type === 'content' ||
              (segment.block.type === 'tool_call' &&
                (segment.block.name === ARTIFACT_PREVIEW_WIDGET ||
                  segment.block.name === QUESTIONS_WIDGET))),
        )
      : false
  const lastVisibleBlock = activeBunkerRun
    ? streamingTimeline.findLast((block) => !isInvisibleBlock(block))
    : undefined
  const bunkerAnswering =
    lastVisibleBlock?.type === 'content' ||
    (lastVisibleBlock?.type === 'tool_call' &&
      lastVisibleBlock.name === QUESTIONS_WIDGET)
  const steerKind: 'research' | 'bunker' | null =
    cloud && !onDevice(openState)
      ? activeResearchRun &&
        !reportShowing &&
        session?.features[RESEARCH_STEER_FEATURE] === true
        ? 'research'
        : activeBunkerRun &&
            !bunkerAnswering &&
            session?.features[BUNKER_STEER_FEATURE] === true
          ? 'bunker'
          : null
      : null
  const canSteerResearch = steerKind === 'research'
  // The server records each accepted note at the next tool boundary. Until
  // then show it on the same reply, without changing the stream or its cursor.
  if (streamingReplyView && steering && steering.runId === state.runId) {
    const applied = new Set(
      streamingTimeline.flatMap((block) =>
        block.type === 'research_steer' ? [block.id] : [],
      ),
    )
    const waiting = steering.notes.filter((note) => !applied.has(note.id))
    if (waiting.length) {
      messages[messages.length - 1] = {
        ...streamingReplyView,
        timeline: [...(streamingReplyView.timeline ?? []), ...waiting],
      }
    }
  }
  async function steer(content: string, explicitRequestId?: string) {
    const runId = state.runId
    const shown = controller.track()
    const receipt = await turns.steer(content, explicitRequestId)
    if (!receipt?.accepted) return false
    const id = receipt.toolCallId
    if (
      id &&
      steerKind === 'bunker' &&
      runId &&
      shown() &&
      controller.view.get().runId === runId &&
      controller.view.get().status === 'streaming'
    ) {
      setSteering((current) => {
        const notes = current?.runId === runId ? current.notes : []
        if (notes.some((note) => note.id === id)) return current
        return {
          runId,
          notes: [
            ...notes,
            {
              type: 'research_steer',
              id,
              content: content.trim(),
              awaitingStep: true,
            },
          ],
        }
      })
    }
    return true
  }
  // The open chat is as recent as the latest message it shows, as one just
  // sent, before the list reports it.
  let shownActivity = 0
  for (const message of state.messages) {
    const at = Date.parse(message.createdAt)
    if (at > shownActivity) shownActivity = at
  }
  const shownRun = running ? state.runId : undefined
  const { cloudListed, pinnedListed, deviceListed } = list
  // Stored chats a refused key cannot open are left out, cached or not.
  const listsCloud = cloud && !keyLocked
  const firstMessageAt = state.snapshot.thread
    ? undefined
    : state.messages[0]?.createdAt
  const messageCount = state.messages.length
  // A reload would cut off a reply this page streams, in this chat or one it
  // left, lose a change the chat's store has not answered, and lose a
  // temporary chat, which only page memory keeps.
  useReloadHold(
    running ||
      deviceRuns.size > 0 ||
      changes.size > 0 ||
      Object.keys(activeTimers).length > 0 ||
      (temporary && messageCount > 0),
  )
  useAutoLockActivityHold(running || deviceRuns.size > 0)
  // The same list while nothing it shows changes, so a title the user just
  // typed is not animated in again.
  const chats = useMemo(() => {
    // A run this tab streams is active in the chat list before the list
    // next reports it, which it never does for a chat kept on the device.
    const liveRun = (listed: Chat): Chat => {
      if (listed.activeRun) return listed
      const runId =
        deviceRuns.get(listed.id)?.run?.runId ??
        (listed.id === id ? shownRun : undefined)
      return runId ? { ...listed, activeRun: { runId } } : listed
    }
    const recent = (listed: Chat): Chat =>
      listed.id === id && shownActivity > lastActive(listed)
        ? { ...listed, activityAt: new Date(shownActivity).toISOString() }
        : listed
    const listed: Chat[] = [
      ...(listsCloud
        ? [
            ...cloudListed,
            ...pinnedListed.filter(
              (pin) => !cloudListed.some((chat) => chat.id === pin.id),
            ),
          ].map((t) => threadView(t))
        : []),
      ...deviceListed.map((t) => ({
        ...threadView(t),
        isLocalOnly: true,
      })),
    ]
    // The first message lists its chat before either store reports it.
    if (
      id &&
      firstMessageAt &&
      !temporary &&
      (isLocalChat || listsCloud) &&
      !listed.some((chat) => chat.id === id)
    )
      listed.push({
        id,
        title: DEFAULT_CHAT_TITLE,
        titleState: 'placeholder',
        messages: [],
        messageCount,
        isMetadataOnly: true,
        createdAt: new Date(firstMessageAt),
        isLocalOnly: isLocalChat,
        pendingSave: unsaved === id,
        projectId: isLocalChat ? undefined : (projectId ?? undefined),
      })
    const listedAt = listedTime(order)
    return listed
      .map((chat) => recent(liveRun(chat)))
      .sort((a, b) => listedAt(b) - listedAt(a))
  }, [
    order,
    listsCloud,
    cloudListed,
    pinnedListed,
    deviceListed,
    deviceRuns,
    id,
    shownRun,
    shownActivity,
    firstMessageAt,
    messageCount,
    temporary,
    isLocalChat,
    unsaved,
    projectId,
  ])
  // The favorites the harness stores, the most recently pinned first, then
  // those this device keeps, as it lists them.
  const favoriteIds = useMemo(
    () => [
      ...(listsCloud ? pinnedListed.map((thread) => thread.id).reverse() : []),
      ...deviceListed
        .filter((thread) => thread.pinned)
        .map((thread) => thread.id),
    ],
    [listsCloud, pinnedListed, deviceListed],
  )
  const summary =
    state.snapshot.thread ??
    (openState.loadingId
      ? (isLocalChat
          ? list.deviceListed
          : [...list.cloudListed, ...list.pinnedListed]
        ).find((thread) => thread.id === openState.loadingId)
      : undefined)
  const loading =
    leavingChat ||
    openState.loadingId !== null ||
    (!!initialId && opened.current !== initialId && id !== initialId)
  const selectedId =
    openState.loadingId ??
    openState.failedId ??
    id ??
    (loading ? initialId : null)
  // A temporary chat is titled as one, whatever the harness names it, and a
  // new chat is untitled until its run reports it.
  const chat: Chat = summary
    ? {
        ...threadView(summary, messages),
        ...(temporary ? { title: TEMPORARY_CHAT_TITLE } : {}),
        ...(state.flagged ? { flagged: true } : {}),
        ...(webSearch !== undefined ? { webSearchEnabled: webSearch } : {}),
        isTemporary: temporary,
        isLocalOnly: isLocalChat,
        pendingSave: unsaved === summary.id,
        presetId: presetId ?? undefined,
      }
    : {
        id: selectedId ?? '',
        title: temporary
          ? TEMPORARY_CHAT_TITLE
          : loading
            ? 'Loading chat…'
            : DEFAULT_CHAT_TITLE,
        titleState: 'placeholder',
        messages,
        createdAt: new Date(),
        isBlankChat: !selectedId,
        isTemporary: temporary,
        isLocalOnly: isLocalChat,
        pendingSave: !!id && unsaved === id,
        model,
        projectId: onDevice(openState) ? undefined : (projectId ?? undefined),
        presetId: presetId ?? undefined,
        webSearchEnabled: webSearch,
        ...(state.flagged ? { flagged: true } : {}),
      }
  const profileFailed = cloud && !profileReady && !keyLocked && !!sessionError
  const queuedView = (item: QueueItem, sending: boolean): QueuedMessage => ({
    id: item.queueId,
    text: item.content ?? '',
    ...(item.quote ? { quote: item.quote } : {}),
    ...(item.attachments?.length
      ? {
          attachments: queuedAttachmentViews(item.attachments).map(
            (attachment) => {
              const pickedGif = attachments.pickedGif(attachment.id)
              return pickedGif ? { ...attachment, pickedGif } : attachment
            },
          ),
        }
      : {}),
    ...(sending ? { sending } : {}),
  })
  const queue: QueuedMessage[] = [
    ...state.snapshot.queue.map((item) => queuedView(item, false)),
    ...(state.sending ?? []).map((item) => queuedView(item, true)),
  ]
  return {
    chat,
    // The compaction markers the open chat shows, by the message each shows
    // before.
    compactions: compactionViews(state.messages, running),
    chats,
    favoriteIds,
    model,
    setModel: (next: string) => patch({ model: next, modelChosen: true }),
    reasoningEffort,
    setReasoningEffort: (next: ReasoningEffort) =>
      patch({ reasoningEffort: next, reasoningEffortChosen: true }),
    thinkingEnabled,
    setThinkingEnabled: (next: boolean) =>
      patch({ thinkingEnabled: next, thinkingChosen: true }),
    presetId,
    selectPreset,
    // Deep research searches the web, so turning web search off turns it off.
    setWebSearch: (next: boolean) =>
      patch({ webSearch: next, ...(next ? {} : { research: false }) }),
    research: cloud && !onDevice(openState) && openState.research,
    setResearch: (next: boolean) =>
      patch({ research: next && cloud && !onDevice(open.get()) }),
    temporary,
    setTemporary: (next: boolean) =>
      patch({ temporary: next, ...(next ? { research: false } : {}) }),
    local: isLocalChat,
    cloud,
    loading,
    notFound: openState.notFound,
    loadFailed: !!openState.failedId,
    retryOpen: () =>
      openState.failedId
        ? openChat(openState.failedId, { local: openState.local })
        : undefined,
    status: state.status,
    running,
    // The user stopped the reply, which has not ended yet.
    stopping: isStopping(state),
    // Whether a message sent while the reply stopped still waits to go,
    // which it does until a moment after the reply shows as stopped.
    waitsForStop: () => controller.holding,
    // The run streaming the open chat's reply, once it started and until it
    // ends or the user stops it. A compaction streams no reply.
    replyRun:
      id &&
      state.runId &&
      state.status === 'streaming' &&
      !state.stopping &&
      !compacting
        ? { threadId: id, runId: state.runId }
        : null,
    canSteerResearch,
    steerKind,
    // The harness stores the open chat as it shows: it opened from the
    // harness, or its last run ended once the harness saved it.
    synced:
      !onDevice(openState) &&
      !loading &&
      !openState.failedId &&
      !!state.snapshot.thread &&
      state.status === 'idle',
    // The open chat takes turns once its settings load and, for a chat the
    // harness stores, once the content key is unlocked.
    canSend:
      !loading &&
      !openState.failedId &&
      profileReady &&
      (onDevice(openState) || keyReady),
    canChangeMessages: !loading && !openState.failedId && !!chat.id,
    // The open chat can be compacted while no reply runs and it holds
    // messages for the harness to summarize.
    canCompact:
      !loading &&
      !openState.failedId &&
      !!id &&
      !running &&
      compactable(state.messages, !!session?.features.compactLatest),
    compacting,
    // The chat's latest turn compacted it on request, which an error reports.
    compactTurn: !!state.compactTurn,
    // The compaction the chat's run just completed, which the chat points
    // out until the user sends again or dismisses it.
    compacted: compactedView(state),
    dismissCompacted: () =>
      controller.view.update((current) => ({
        ...current,
        compacted: undefined,
      })),
    // The saves of the open chat's questions widgets, by widget call, and
    // what its questions last sent the model of each widget's answers.
    answerSaves: (id && answerSaves[id]) || NO_ANSWER_SAVES,
    sentAnswers: sent,
    // The versions the open stored chat's replies drew, by drawing, as the
    // harness last followed them to their latest versions.
    artifactLookup:
      followedChat && drawn
        ? (followedChats[followedChat] ??
          (running ? undefined : CHECKING_ARTIFACTS))
        : undefined,
    activeTimer: id ? activeTimers[id] : undefined,
    cancelTimer: () => {
      if (id) timers.cancel(id)
    },
    queue,
    contextUsage: summary?.contextUsage ?? undefined,
    error: failure?.message || state.error?.message || '',
    errorDetail: failure ? failure.detail : state.error,
    errorAt: controller.errorAt,
    hasOlder: state.hasOlder,
    hasMoreChats: !!list.nextCursor,
    // The synced chats wait for the content key: a locked one for the user
    // to unlock it, and a profile that failed to load for another try.
    loadingChats: list.loading && !keyLocked && !profileFailed,
    chatListError: profileFailed ? sessionError : list.error,
    retryChatList: profileFailed
      ? () => void api.refresh().catch(reportHarnessError)
      : list.retry,
    localChatListError: list.deviceError,
    retryLocalChatList: list.retryDevice,
    report,
    open: openChat,
    // Tells later whether the chat open now is still open, or opening again:
    // a new chat stays open through its first turn, and any other chat
    // opening, or a new one, closes it.
    track: () => {
      const shown = controller.track()
      const { id } = open.get()
      return () => {
        const current = open.get()
        return (
          shown() || (!!id && (current.id === id || current.loadingId === id))
        )
      }
    },
    ...turns,
    steer,
    send(fields?: Partial<Turn>) {
      const current = open.get()
      if (!current.id && !current.model) patch({ model: pickedModel })
      return turns.send(fields)
    },
    converse(fields: Pick<Turn, 'options'>, signal: AbortSignal) {
      const current = open.get()
      if (!current.id && !current.model) patch({ model: pickedModel })
      return turns.converse(fields, signal)
    },
    ...actions,
    async remove(threadId: string) {
      await actions.remove(threadId)
      timers.cancel(threadId)
    },
    async removeAll(options?: Parameters<typeof actions.removeAll>[0]) {
      const result = await actions.removeAll(options)
      if (options?.keepFavorites) {
        const keep = new Set(favoriteIds)
        for (const tid of Object.keys(timers.active.get())) {
          if (!keep.has(tid)) timers.cancel(tid)
        }
      } else {
        timers.clearAll()
      }
      return result
    },
    // A temporary chat saved while its reply streams is kept once no run of
    // it is left, so the reply is stored with it, unless it was left first.
    async saveTemporary() {
      const { id: threadId, temporary: isTemporary } = open.get()
      if (!threadId || !isTemporary) return
      await new Promise<void>((resolve) => {
        const check = () => {
          const { status } = controller.view.get()
          if (
            controller.deviceRuns.get().has(threadId) ||
            (open.get().id === threadId &&
              (status === 'submitting' ||
                status === 'streaming' ||
                status === 'queued'))
          )
            return
          stops.forEach((stop) => stop())
          resolve()
        }
        const stops = [
          open.subscribe(check),
          controller.view.subscribe(check),
          controller.deviceRuns.subscribe(check),
        ]
        check()
      })
      if (open.get().id === threadId) return actions.saveTemporary()
    },
    upload,
    previewUpload(descriptor: AttachmentDescriptor): UIAttachment {
      const view = attachmentView(descriptor)
      if (view.type === 'document')
        return {
          ...view,
          textContent: localDocumentText(descriptor),
          pages: descriptor.pages,
        }
      const pickedGif = attachments.pickedGif(descriptor.id)
      if (pickedGif) return { ...view, base64: descriptor.base64, pickedGif }
      const original = attachments.originals.get(descriptor.id)
      if (original && BROWSER_IMAGE.test(original.mimeType))
        return {
          ...view,
          base64: original.base64,
          mimeType: original.mimeType,
        }
      return { ...view, base64: descriptor.base64 }
    },
    loadImage: (attachment: UIAttachment, signal?: AbortSignal) =>
      openStore().image(open.get().id, attachment, signal),
    // The file an attachment of the open chat was uploaded as, which the
    // harness keeps for the chats it stores.
    originalFile: (attachment: UIAttachment): Promise<Blob> =>
      openStore().original(open.get().id, attachment),
    // The audio of a message of the open chat, read aloud by the harness.
    async speak(messageId: string, signal: AbortSignal): Promise<Response> {
      const threadId = open.get().id
      if (!threadId)
        throw new HarnessError({
          code: ERROR_CODES.threadNotFound,
          action: ERROR_ACTIONS.stop,
          message: 'This chat is not saved yet.',
        })
      return openStore().speech(threadId, messageId, signal)
    },
    // A document's text: a stored chat's messages leave it out, and the
    // harness reads it from the chat; a chat on this device keeps it.
    documentText: (attachment: UIAttachment): Promise<string> =>
      attachment.textContent !== undefined
        ? Promise.resolve(attachment.textContent)
        : openStore().documentText(open.get().id, attachment),
    // The thread an ask reads: a chat on this device sends its transcript.
    async askContext(): Promise<AskContext> {
      const threadId = open.get().id
      if (!threadId)
        throw new HarnessError({
          code: ERROR_CODES.threadNotFound,
          action: ERROR_ACTIONS.stop,
          message: 'This chat is not saved yet.',
        })
      return openStore().askContext(threadId, getView().profile)
    },
    refresh: () => list.refresh(),
    loadMoreChats: () => list.refresh(list.nextCursor ?? undefined),
    newChat,
    // Deletes the chats of a project the harness stores.
    async removeProjectChats(projectId: string) {
      const projectThreadIds = new Set(
        [...list.cloudListed, ...list.pinnedListed]
          .filter((thread) => thread.projectId === projectId)
          .map((thread) => thread.id),
      )
      await api.post(ROUTES.deleteAll, { projectId })
      for (const tid of projectThreadIds) timers.cancel(tid)
      newChat()
      await list.refresh()
    },
    dismissError: () => {
      patch({ failure: null })
      controller.view.update((previous) => ({ ...previous, error: undefined }))
    },
  }
}
