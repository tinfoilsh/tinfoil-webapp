import type { ChatCredits } from '@tinfoil/chat-client/chat-credential'
import { HarnessClient } from '@tinfoil/chat-client/client'
import { checkUpload } from '@tinfoil/chat-client/composer'
import {
  withAttachmentImages,
  withHeldImages,
  withoutBytes,
} from '@tinfoil/chat-client/held-images'
import { logError } from '@tinfoil/chat-client/logging'
import {
  ERROR_ACTIONS,
  ERROR_CODES,
  FREE_CHAT_KIND,
  invalidResponse,
  QUESTIONS_WIDGET,
  QUOTA_KINDS,
  ROUTES,
  STOCK_WIDGET,
  TIMERS_FEATURE,
  WRITTEN_ANSWERS_FEATURE,
} from '@tinfoil/chat-client/protocol'
import {
  AnswerSaves,
  type AnswerSaveStatus,
  type SaveAnswers,
} from '@tinfoil/chat-client/question-answers'
import {
  initialChat,
  isTerminal,
  reduceEvent,
} from '@tinfoil/chat-client/reducer'
import { HarnessError } from '@tinfoil/chat-client/sse'
import {
  extractLatestTimerDirective,
  nextTimerFireAt,
  timerWakeupPrompt,
} from '@tinfoil/chat-client/timers'
import type {
  AttachmentDescriptor,
  BrowserResult,
  BrowserToolRequest,
  Frame,
  HarnessErrorBody,
  Session,
  StoredThread,
  TerminalEvent,
  Turn,
} from '@tinfoil/chat-client/types'
import {
  verifyAndDocument,
  type VerificationDocument,
} from '@tinfoil/chat-client/verification-document'
import { CUT_OFF, type AccountChats } from './account-chats'
import type { BrowserDriver } from './browser/driver'
import {
  BrowserError,
  browserFailure,
  FRAME_UNAVAILABLE,
  OUTCOME_UNKNOWN,
  outcomeUnknown,
} from './browser/errors'
import { changesPage } from './browser/schema'
import {
  DEFAULT_SEARCH_ENGINE,
  SEARCH_DESTINATION,
  type SearchEngine,
} from './browser/search'
import { getSelectedTab, type StartTab } from './browser/selected-tab'
import { DEFAULT_MODEL, randomSecret, RECONNECT_DELAYS_MS } from './config'
import type { Command, View } from './messages'
import {
  callId,
  pendingAnswers,
  questionsOf,
  withRecordedAnswers,
} from './questions'
import type { PromptLibrary } from './settings'
import { TaskStore, type QueuedMessage, type Task } from './storage'
import { NOOP_TIMER_SCHEDULER, type TimerScheduler } from './timers'

const TITLE_CHARS = 80
const CANCEL_TIMEOUT_MS = 15_000
const MAX_ACTION_WAIT_MS = 5 * 60_000
const RESUME_PROMPT =
  'Continue my previous task. First observe the current browser state. Reconcile any action that may already have completed before taking another action.'
const MS_PER_SECOND = 1000
const OFFLINE_TIMER_RETRY_MS = 60 * MS_PER_SECOND
// An action the chat service stopped waiting for before it was carried out.
const ACTION_EXPIRED = 'ACTION_EXPIRED'
// What cuts a task short through nothing the user did or has to see to. The
// task takes itself up again from these.
const RESUMABLE_INTERRUPTIONS: ReadonlySet<string> = new Set([
  ACTION_EXPIRED,
  FRAME_UNAVAILABLE,
])
// How many times in a row a task takes itself up again without the browser
// having acted for it in between.
const MAX_FRUITLESS_RESUMES = 2
// How long a task waits to take itself up again after the chat service
// failed its run, and the longest the service may ask it to wait: past that,
// it is the user's to resume.
const RESUME_DELAY_MS = 2_000
const MAX_RESUME_DELAY_MS = 60_000
const STOPPED = 'Task stopped. Check the page before continuing.'
// What a task says of a setback it is getting over by itself.
const RECONNECTING = 'Connection interrupted. Reconnecting…'
const RESUMING = 'The task was interrupted. Picking it back up…'

const NO_LONGER_QUEUED = 'That message is no longer waiting to be sent.'
const OPEN_ELSEWHERE =
  'That chat is being opened in another panel. Open it again to join it there.'
const NOTHING_TO_SEND =
  'Write a message, attach a file, or answer a question to send.'
const NOT_ANSWERABLE = 'That question cannot be answered right now.'
const NO_WRITTEN_ANSWERS = 'That question takes no written answer.'
const NO_SAVES: Record<string, AnswerSaveStatus> = {}
// What the model is told of where the user is: a model told only that it
// may use the browser answers from what it knows, without looking at the
// page the question is about.
const PAGE_ACCESS_INSTRUCTIONS =
  'The user writes to you from a panel beside their active browser tab, and what they ask is often about the page they have open. When a request may refer to that page, look at it first with browser_action using action "text" (for what the page says) or "read" (for controls) and no tabId; do not answer from memory or ask the user to paste what you can read yourself. When a task needs a website or URL (including when the active tab is not controllable, such as a new tab or chrome:// page), open a new tab yourself with browser_action action "open" and the URL rather than asking the user to navigate first — "open" works even from internal Chrome pages where read, text, and navigate cannot run. Only if the user specifically asked about the current page itself and Chrome blocks reading it should you stop and report the reason the browser returned instead of guessing. Answer without calling the browser only when the request plainly needs no web page.'
const FORM_INSTRUCTIONS =
  'When filling a form, continue through the requested sections without pausing for progress reports. Check values with interactive read; never infer that an omitted field is empty. When asked to write, draft, or edit text on the open page, use interactive read to find the page editor or textbox and update it directly with fill instead of pasting the text into chat; only place the text in chat if the page has no editable field or the browser refuses the edit, and explain why. Refresh stale refs before acting. Use select with the dropdown ref and exact label in text even for custom comboboxes. List hidden choices with read using the dropdown ref as selector. For long reads, follow the continuation ref in the read or text header with the same options.'
// What the model is told of a task it cannot finish alone: a model not told
// to ask fills in what it does not know, or stops without saying what it
// needs.
const ASK_INSTRUCTIONS =
  'When a task cannot go on without something only the user knows or can decide, such as a detail a form requires or a choice between options, do not guess it, make it up, or leave the task unfinished without saying so. Stop and ask for it in your reply: say what the page needs, ask one short question for each thing you are missing, and name the options where the page offers some. The user answers in this chat, and you go on from the page as it is then.'
// What the model is told of such a task where the panel shows its questions
// as a card the user answers in. The answers reach the model only with the
// user's next message, so the harness ends the reply once the card is shown
// and drops any browser action called after it; the model is told to end
// its reply there so that it does not call actions that never run.
const ASK_IN_CARD_INSTRUCTIONS = `When a task cannot go on without something only the user knows or can decide, such as a detail a form requires or a choice between options, do not guess it, make it up, or leave the task unfinished without saying so. Say in a sentence what the page needs, then call ${QUESTIONS_WIDGET} once with every question you have: a short prompt for each thing you are missing, the options the page offers where it offers some and the likeliest answers where it offers none, and freeText set to true on every question whose options may not cover the answer, which is most of them here. Then end your reply without doing anything more in the browser: the answers arrive with the user's next message, and you go on from the page as it is then.`

// The panel displays names and thumbnails. Extracted documents stay in the
// worker instead of crossing the Chrome port with every streamed update.
function withAttachmentPreviews<
  T extends { attachments?: AttachmentDescriptor[] },
>(message: T) {
  if (!message.attachments) return message
  return {
    ...message,
    attachments: message.attachments.map(
      ({ id, kind, fileName, mimeType, thumbnail }) => ({
        id,
        kind,
        fileName,
        mimeType,
        thumbnail,
      }),
    ),
  }
}

// A message as a turn sends it. The images of one the panel sent carry their
// bytes, and those of one that waited have them kept with the chat.
type Send = Omit<Extract<Command, { kind: 'send' }>, 'attachments'> & {
  attachments?: AttachmentDescriptor[]
}
type BrowserExecutor = Pick<
  BrowserDriver,
  'execute' | 'describe' | 'dispose' | 'tab'
>
type CreateBrowser = (
  signal: AbortSignal,
  interrupted: (cause: BrowserError) => void,
  engine: SearchEngine,
  // The chat the browser works for.
  chat: string,
  // The tab the task starts in, where one is known.
  tab: StartTab | undefined,
) => BrowserExecutor

// The user's settings, read as a task needs them.
export interface TaskSettings {
  // Whether the user let Tinfoil use their browser, and letting it.
  browserAllowed: () => Promise<boolean>
  allowBrowser: () => Promise<void>
  // Whether an action that changes a page waits for the user's approval.
  reviewActions: () => Promise<boolean>
  // The language replies are written in.
  replyLanguage: () => Promise<string>
  searchEngine: () => Promise<SearchEngine>
  promptLibrary: () => Promise<PromptLibrary>
  // Whether the account lets API credits pay past the hourly limit, and
  // letting them, which its Clerk metadata keeps.
  creditsAllowed: () => Promise<boolean>
  allowCredits: () => Promise<void>
  // The secret the account keeps, which scopes its prompt cache.
  cacheSecret: () => Promise<string>
}

// What the model is told of a browser action the user did not let Tinfoil
// take.
const BROWSER_REFUSED = {
  error: 'BROWSER_NOT_ALLOWED',
  message:
    'The user did not allow Tinfoil to use their browser. Continue without it.',
}

export class TaskController {
  private session?: Session
  private task?: Task
  private verified = false
  private verification?: VerificationDocument
  private error?: string
  private active?: {
    abort: AbortController
    done: Promise<void>
    // The user refused the browser to the run, which is not asked again.
    refused?: boolean
  }
  private review?: {
    request: BrowserToolRequest
    preview: string
    resolve: (allow: boolean) => void
  }
  // The task waits for the user to let Tinfoil use their browser, until the
  // first answer they give is kept.
  private consent?: { resolve: (allow: boolean) => void; answered?: boolean }
  private disposed = false
  private reconnecting = false
  // The task is being taken up again where it was cut short.
  private resuming = false
  private generation = 0
  private transitions: Promise<void> = Promise.resolve()
  private credits?: ChatCredits
  // The answers the user gave in questions cards that their chats' records
  // do not hold yet, which the chats show meanwhile.
  private readonly answers = new AnswerSaves()
  // The tab the open chat's task starts in when it next goes on: the one the
  // user was looking at as they sent its message, then the one it last
  // worked in. A task whose tab is not known starts in the tab its window
  // shows as it first acts.
  private tab?: StartTab

  constructor(
    private readonly client: HarnessClient,
    private readonly owner: string,
    private readonly store: TaskStore,
    // What the chat shares with the others the account has open.
    private readonly chats: AccountChats,
    private readonly publish: (view: View) => void,
    private readonly settings: TaskSettings,
    private readonly createBrowser: CreateBrowser,
    // The tab the user is looking at in the window the chat was last written
    // to from, where it shows one.
    private readonly lookedAt: () => Promise<number | undefined>,
    private readonly timers: TimerScheduler = NOOP_TIMER_SCHEDULER,
  ) {
    client.onCredits = (credits) => {
      this.credits = credits ?? undefined
      void this.emit()
    }
    chats.watch(this, () => void this.emit())
    this.answers.status.subscribe(() => void this.emit())
  }

  // Opens on a new chat, or on the chat a panel that lost its connection was
  // showing, for it to go on in.
  initialize(
    after: Promise<void> = Promise.resolve(),
    shown?: string,
    reconnecting = false,
  ): Promise<void> {
    // A task stopped while its chat opens is not taken up again.
    const generation = this.generation
    const pending = this.transitions
      .then(() => after)
      .then(() => this.load(generation, reconnecting, shown))
    this.transitions = pending.catch(() => undefined)
    return pending
  }

  private async load(
    generation: number,
    reconnecting: boolean,
    shown?: string,
  ) {
    await this.chats.read()
    // A chat closed while it opened has left the account's chats, and opens
    // none of them: one it opened now would stay open for no panel.
    if (this.disposed) return
    // The chat the panel was showing had its task under way when the worker
    // before this one stopped.
    const cutOff = !!shown && this.chats.cutOff(shown)
    this.task =
      shown && this.chats.open(shown, this)
        ? await this.store.get(this.owner, shown)
        : undefined
    if (this.task?.timer && !this.disposed) {
      // Only a surviving panel knows this timer belongs to the same browser
      // session. A stored chat can outlive its tab numbers.
      if (reconnecting) {
        this.tab = this.task.tab
        await this.restoreTaskTimer(this.task)
      } else await this.cancelLeavingTimer(this.task)
    }
    // The panel is still open on the task, so the task goes on in it.
    const left = cutOff ? this.task : undefined
    if (left) {
      left.phase = 'running'
      left.error = undefined
      this.resuming = true
      // The panel was open before the worker stopped, so the browser has
      // not started again since, and the tab the task worked in keeps its
      // number.
      this.tab = left.tab
    }
    await this.emit()
    try {
      this.session = await this.client.post<Session>(ROUTES.session, {})
      if (this.session.user.id !== this.owner || this.session.user.anonymous)
        throw new Error('Sign in again to open your chats.')
      await this.verify()
    } catch (cause) {
      this.session = undefined
      this.error = errorText(cause)
    }
    if (left) {
      const resumed =
        !!this.session &&
        (await this.handle({ kind: 'resume' }, generation).then(
          () => true,
          (cause) => {
            this.error = errorText(cause)
            return false
          },
        ))
      if (!resumed) {
        this.resuming = false
        left.phase = 'interrupted'
        left.error = CUT_OFF
      }
    }
    await this.emit()
  }

  // Verifies the chat service's enclave, keeping what the verification
  // established, or where the verifier rejected it, for the verification
  // center to show.
  private async verify() {
    this.verification = undefined
    const { document, rejection } = await verifyAndDocument(this.client)
    this.verification = document
    if (rejection) throw rejection
    this.verified = true
  }

  // Whether a chat is the one open here.
  shows(id: string): boolean {
    return this.task?.id === id
  }

  private async emit() {
    if (this.disposed) return
    const task = this.task
    this.publish({
      session: this.session,
      verified: this.verified,
      verification: this.verification,
      error: this.error,
      tasks: this.chats.listed(),
      task: task && {
        id: task.id,
        title: task.title,
        promptName: task.prompt?.name,
        state: {
          ...task.state,
          messages: this.answers
            .overlay(task.id, task.state.messages)
            .map(withAttachmentPreviews),
        },
        phase: task.phase,
        model: task.model,
        effort: task.effort,
        autoIntelligence: task.autoIntelligence,
        captures: task.captures ?? [],
        queue: task.queue?.map(withAttachmentPreviews) ?? [],
        resumes: task.resumes ?? [],
        answerable: [...this.answerable(task).keys()],
        answerSaves: this.answers.status.get()[task.id] ?? NO_SAVES,
        timer: task.timer,
        error: task.error,
        quota: this.quotaOf(task),
        resetsAt: this.stoppedBy(task)?.resetsAt,
        code: this.stoppedBy(task)?.code,
        notice: this.reconnecting
          ? RECONNECTING
          : this.resuming
            ? RESUMING
            : undefined,
      },
      pending: this.review && {
        ...this.review.request,
        preview: this.review.preview,
      },
      askingConsent: this.consent !== undefined,
      credits: this.credits,
    })
  }

  // Keeps which quota or free plan limit stopped a task's run, as the chat
  // service named it, for as long as the task shows the error it left.
  private noteQuota(
    task: Task,
    detail: Pick<HarnessErrorBody, 'code' | 'kind' | 'message' | 'resetsAt'>,
  ) {
    if (
      (detail.code === ERROR_CODES.quotaExhausted ||
        detail.kind === FREE_CHAT_KIND) &&
      detail.kind &&
      task.error === detail.message
    )
      task.stoppedBy = {
        error: detail.message,
        kind: detail.kind,
        code: detail.code,
        ...(detail.resetsAt ? { resetsAt: detail.resetsAt } : {}),
      }
  }

  private stoppedBy(task: Task): Task['stoppedBy'] {
    return task.stoppedBy && task.stoppedBy.error === task.error
      ? task.stoppedBy
      : undefined
  }

  private quotaOf(task: Task): string | undefined {
    return this.stoppedBy(task)?.kind
  }

  private async save(task: Task) {
    task.updatedAt = Date.now()
    await this.store.put(task)
    this.chats.saved(task, this)
    await this.emit()
  }

  command(command: Command): Promise<void> {
    if (command.kind === 'stop') return this.stop()
    const generation = this.generation
    if (command.kind === 'review' || command.kind === 'consent')
      return this.handle(command, generation)
    // A message is about the tab the user is looking at as they send it. By
    // the time its turn is made, and all the more by the time the model
    // first acts, they may have turned to another.
    const from =
      command.kind === 'send' && !command.tab ? this.shownTab() : undefined
    const pending = this.transitions.then(async () =>
      this.handle(command, generation, await from),
    )
    this.transitions = pending.catch(() => undefined)
    return pending
  }

  // Notes the tab a task works in, for it to go on there when it is taken
  // up again: by this worker, or by the one that starts if this one stops.
  private worksIn(task: Task, tab: StartTab | undefined) {
    if (tab === undefined) return
    this.tab = tab
    task.tab = tab
  }

  // The tab the user is looking at now, or none where it cannot be told.
  private shownTab(): Promise<number | undefined> {
    return this.lookedAt().catch((cause) => {
      logError('Unable to find the tab the user is looking at', cause)
      return undefined
    })
  }

  private checkGeneration(generation: number) {
    if (this.disposed) throw new Error('The panel was closed.')
    if (generation !== this.generation)
      throw new DOMException('The task was stopped.', 'AbortError')
  }

  private async handle(
    command: Command,
    generation: number,
    // The tab the user was looking at as they sent a message.
    from?: number,
  ): Promise<void> {
    this.checkGeneration(generation)
    switch (command.kind) {
      case 'send':
        if (this.active && this.task && this.replying(this.task)) {
          // Nothing waits for the reply but a message: the answers given
          // before it went with the message it answers.
          if (sendsNothing(command)) throw new Error(NOTHING_TO_SEND)
          await this.enqueue(this.task, command)
          return
        }
        await this.stopActive()
        // A message of answers alone goes on with the request they answer
        // for, which a task taken up again is told, and in the tab the task
        // last worked in.
        await this.begin(
          command,
          generation,
          sendsNothing(command)
            ? (this.task?.lastPrompt ?? '')
            : command.content,
          sendsNothing(command) ? {} : { from },
        )
        return
      case 'sendQueued': {
        const queued = this.queued(command.id)
        await this.stopActive()
        this.checkGeneration(generation)
        await this.begin(sendOf(queued), generation, queued.content, {
          queued: queued.id,
        })
        return
      }
      case 'removeQueued': {
        const { attachments = [] } = this.queued(command.id)
        const task = this.task!
        task.queue = task.queue?.filter(({ id }) => id !== command.id)
        await this.save(task)
        await this.store.deleteImages(
          this.owner,
          task.id,
          attachments.map(({ id }) => id),
        )
        return
      }
      case 'resume':
        if (this.active) {
          if (
            !this.task ||
            !['interrupted', 'completed'].includes(this.task.phase)
          )
            throw new Error('The task is already running.')
          await this.active.done
          this.checkGeneration(generation)
        }
        if (!this.task) return
        if (this.task.receipt) this.launch(this.task)
        else
          await this.begin(
            resumption(this.task),
            generation,
            this.task.lastPrompt,
            { resumes: true },
          )
        return
      case 'stop':
        await this.stopActive()
        return
      case 'review':
        if (this.review?.request.executionId !== command.executionId)
          throw new Error('That action is no longer awaiting review.')
        this.review.resolve(command.allow)
        this.review = undefined
        if (this.task) this.task.phase = 'running'
        await this.emit()
        return
      case 'consent': {
        const consent = this.consent
        if (!consent)
          throw new Error('Tinfoil is no longer asking to use your browser.')
        if (consent.answered) return
        consent.answered = true
        try {
          if (command.allow) await this.settings.allowBrowser()
        } catch (cause) {
          consent.answered = false
          throw cause
        }
        // The task may have been stopped while the answer was kept.
        if (this.consent !== consent) return
        this.consent = undefined
        consent.resolve(command.allow)
        if (this.task) this.task.phase = 'running'
        await this.emit()
        return
      }
      case 'acceptCredits': {
        // The offer accepted is kept before the task goes on, whose turn
        // reads it, so the choice holds before the account's metadata says
        // so.
        if (!(await this.client.acceptCredits(command.until)))
          throw new Error(
            'This API credit offer has expired. Check your usage limit again.',
          )
        this.checkGeneration(generation)
        await this.settings.allowCredits()
        this.checkGeneration(generation)
        // The task the hourly limit stopped goes on.
        const task = this.task
        if (
          task?.phase === 'interrupted' &&
          this.quotaOf(task) === QUOTA_KINDS.hourly
        )
          await this.handle({ kind: 'resume' }, generation)
        return
      }
      case 'answer': {
        const { kind: _kind, messageId, toolCallId, ...changes } = command
        const task = this.task
        if (!task || this.answerable(task).get(toolCallId) !== messageId)
          throw new Error(NOT_ANSWERABLE)
        if (
          changes.written &&
          this.session?.features[WRITTEN_ANSWERS_FEATURE] !== true
        )
          throw new Error(NO_WRITTEN_ANSWERS)
        this.keepAnswers(
          task,
          this.answers.pick(
            task.id,
            messageId,
            toolCallId,
            changes,
            this.answerSaver(task.id),
          ),
        )
        return
      }
      case 'retryAnswers':
        if (this.task)
          this.keepAnswers(this.task, this.answers.flush(this.task.id))
        return
      case 'cancelTimer':
        if (this.task?.timer) {
          this.task.timer = undefined
          await this.timers.clear(this.task.id)
          await this.save(this.task)
        }
        return
      case 'new':
      case 'select':
      case 'delete': {
        await this.stopActive()
        // A chat another takes the place of first saves the answers given
        // in it, as far as it can. One that is deleted keeps none.
        const left = this.task
        if (left && !(command.kind === 'delete' && command.id === left.id))
          await this.answersSaved(left, this.answers.flush(left.id)).catch(
            (cause) => logError('Unable to save answers to questions', cause),
          )
        this.checkGeneration(generation)
        // A chat open for other panels is joined where it is open, and not
        // opened twice.
        const opened = command.kind === 'new' ? undefined : command.id
        if (opened !== undefined && !this.chats.open(opened, this))
          throw new Error(OPEN_ELSEWHERE)
        if (this.task && this.task.id !== opened) {
          await this.cancelLeavingTimer(this.task)
          this.chats.close(this.task.id, this)
        }
        if (command.kind === 'delete') {
          await this.timers.clear(command.id)
          await this.store.delete(this.owner, command.id)
          this.chats.deleted(command.id, this)
        }
        this.task =
          command.kind === 'select'
            ? await this.store.get(this.owner, command.id)
            : undefined
        // The task of another chat starts in a tab of its own.
        if (this.task?.id !== left?.id) {
          this.tab = undefined
          if (this.task?.timer) await this.cancelLeavingTimer(this.task)
        }
        await this.emit()
      }
    }
  }

  // The questions cards of a chat that take answers now, each widget call
  // with the reply it is in: those the chat's record holds, as the chat
  // service changes the record, once the service is verified and while no
  // reply of the chat is under way or left to join again, whose end
  // replaces the record.
  private answerable(task: Task): Map<string, string> {
    const calls = new Map<string, string>()
    if (!this.verified || this.active || task.receipt) return calls
    for (const message of task.thread?.messages ?? [])
      if (message.role === 'assistant')
        for (const block of message.timeline ?? [])
          if (questionsOf(block)) calls.set(callId(block), message.id)
    return calls
  }

  // Saves answers given in a chat while it is the one open: the chat
  // service applies them to the record this device sends it, and answers
  // with the record changed, which the chat keeps, and shows the answers of.
  // A chat deleted or closed meanwhile keeps nothing.
  private answerSaver(id: string): SaveAnswers {
    return async (messageId, toolCallId, changes) => {
      const task = this.task
      if (task?.id !== id) return
      const { thread } = await this.client.post<{ thread?: StoredThread }>(
        ROUTES.messageAnswer,
        {
          threadId: id,
          messageId,
          toolCallId,
          ...changes,
          local: true,
          thread: task.thread,
        },
      )
      if (!thread) throw new HarnessError(invalidResponse())
      if (this.disposed || this.task !== task) return
      task.thread = thread
      task.state = {
        ...task.state,
        messages: withRecordedAnswers(
          task.state.messages,
          thread.messages,
          messageId,
          toolCallId,
        ),
      }
      await this.save(task)
    }
  }

  // Waits for a save of a chat's answers, and for the saves of what it then
  // still holds unsaved. Answers the chat service refuses because the chat
  // no longer holds their card or its options are forgotten, and the chat
  // shows the card as its record holds it. Any other failure leaves the
  // answers shown and their card saying so, to save again, and is thrown.
  private async answersSaved(task: Task, saving: Promise<void> | undefined) {
    for (; saving; saving = this.answers.flush(task.id)) {
      try {
        await saving
      } catch (cause) {
        if (
          !(cause instanceof HarnessError) ||
          cause.detail.action !== ERROR_ACTIONS.reload
        )
          throw cause
        this.answers.forgetFailed(task.id)
      }
    }
  }

  // Has a chat's answers saved without waiting for it.
  private keepAnswers(task: Task, saving: Promise<void> | undefined) {
    void this.answersSaved(task, saving).catch((cause) =>
      logError('Unable to save answers to questions', cause),
    )
  }

  // Whether the chat's reply is under way, which a message sent meanwhile
  // waits for.
  private replying(task: Task) {
    return task.phase === 'running' || task.phase === 'review'
  }

  // A message sent while the chat's reply runs waits for the reply to
  // complete.
  private async enqueue(task: Task, input: Send) {
    this.autoLevel(input)
    const { kind: _kind, attachments, ...message } = input
    await this.store.putImages(this.owner, task.id, attachments ?? [])
    task.queue = [
      ...(task.queue ?? []),
      {
        ...message,
        ...(attachments?.length
          ? { attachments: attachments.map(withoutBytes) }
          : {}),
        id: crypto.randomUUID(),
      },
    ]
    await this.save(task)
  }

  private queued(id: string): QueuedMessage {
    const queued = this.task?.queue?.find((message) => message.id === id)
    if (!queued) throw new Error(NO_LONGER_QUEUED)
    return queued
  }

  // A reply that completed hands its chat to the first message that waited
  // for it. One stopped or failed leaves the messages waiting, for the user
  // to send or remove.
  private sendNext(task: Task) {
    if (!task.queue?.length || task.phase !== 'completed') return
    const generation = this.generation
    const pending = this.transitions.then(async () => {
      const [next] = task.queue ?? []
      if (
        !next ||
        this.task !== task ||
        this.active ||
        task.phase !== 'completed'
      )
        return
      await this.begin(sendOf(next), generation, next.content, {
        queued: next.id,
      })
    })
    this.transitions = pending.catch(() => undefined)
    void pending.catch((cause) => {
      if (cause instanceof DOMException && cause.name === 'AbortError') return
      this.error = errorText(cause)
      void this.emit()
    })
  }

  // The level of Auto a turn works at, when its model is Auto.
  private autoLevel(input: Send): string | undefined {
    const session = this.session
    if (!session) throw new Error('Sign in again to continue.')
    const model = session.models.find(
      (entry) => entry.id === input.model && !entry.deprecated,
    )
    if (!model) throw new Error('Select an available model.')
    // Auto always works at a level the session offers, its default when the
    // turn names none.
    const autoIntelligence = model.auto
      ? (input.autoIntelligence ?? session.auto.default)
      : undefined
    if (
      autoIntelligence !== undefined &&
      !session.auto.levels.some((level) => level.id === autoIntelligence)
    )
      throw new Error('Select an available intelligence level.')
    return autoIntelligence
  }

  // Sends a message as the chat's next turn. One that waited for the reply
  // before it, under its id in the queue, leaves the queue as it is sent.
  private async begin(
    input: Send,
    generation: number,
    lastPrompt: string,
    options: { queued?: string; resumes?: boolean; from?: number } = {},
  ) {
    const { task, turn } = await this.compose(
      this.task,
      input,
      () => this.checkGeneration(generation),
      lastPrompt,
      options,
    )
    this.task = task
    this.chats.open(task.id, this)
    this.launch(task, turn)
  }

  // Makes a message the next turn of a chat, or the first of a new one, and
  // shows it in the chat. The check stops the making once the task has been
  // stopped.
  private async compose(
    chat: Task | undefined,
    input: Send,
    check: () => void,
    lastPrompt: string,
    {
      queued,
      resumes = false,
      from,
    }: { queued?: string; resumes?: boolean; from?: number } = {},
  ): Promise<{ task: Task; turn: Turn }> {
    check()
    // A message starts its task in the tab it was sent from. One that waited
    // for a reply, one of answers alone and one that takes the task up again
    // go on in the tab the task last worked in, or, where it has worked in
    // none, in the one the user is looking at now.
    const tab = input.tab ?? from ?? this.tab ?? (await this.shownTab())
    if (typeof tab === 'object') {
      if (!(await this.settings.browserAllowed()))
        throw new Error(
          'Allow browser access in Settings to use a selected tab.',
        )
      await getSelectedTab(tab)
    }
    if (!this.session || !this.verified) {
      this.session = await this.client.post<Session>(ROUTES.session, {})
      if (this.session.user.id !== this.owner || this.session.user.anonymous)
        throw new Error('Sign in again to continue.')
      await this.verify()
    }
    check()
    this.error = undefined
    if (!this.session.features.browserTools)
      throw new Error(
        'This harness does not support browser tools yet. Configure a harness release with browserTools.',
      )
    const autoIntelligence = this.autoLevel(input)
    const sent = input.attachments ?? []
    // The model is offered the card it asks the user in where the chat
    // service offers it and takes what the user writes in it: what a task
    // needs is rarely among options a model can list.
    const asksInCard =
      this.session.widgets.includes(QUESTIONS_WIDGET) &&
      this.session.features[WRITTEN_ANSWERS_FEATURE] === true
    // The chat service sends the model the answers the chat's record holds
    // with the turn's message, so the turn waits for those still being
    // saved.
    if (chat) await this.answersSaved(chat, this.answers.flush(chat.id))
    const answered = pendingAnswers(chat?.thread?.messages ?? [])
    if (sendsNothing(input) && !answered.length)
      throw new Error(NOTHING_TO_SEND)
    const task: Task =
      chat ??
      ({
        id: `${Date.now()}_${crypto.randomUUID()}`,
        owner: this.owner,
        title: (input.content || sent[0]?.fileName || '').slice(0, TITLE_CHARS),
        updatedAt: Date.now(),
        state: initialChat(),
        phase: 'idle',
        lastPrompt: '',
        model: DEFAULT_MODEL,
        effort: 'medium',
      } satisfies Task)
    let prompt = task.prompt
    if (input.promptId === null) {
      prompt = undefined
    } else if (!chat || input.promptId !== undefined) {
      const library = await this.settings.promptLibrary()
      const id = input.promptId ?? library.defaultId
      if (id) {
        const preset = this.session.presets.find((entry) => entry.id === id)
        prompt = preset
          ? { id, name: preset.name, instructions: preset.systemPrompt }
          : library.prompts.find((entry) => entry.id === id)
        if (!prompt)
          throw new Error(
            'That saved prompt is no longer available. Choose another prompt.',
          )
      }
    }
    const held = await this.store.images(this.owner, task.id)
    const language = await this.settings.replyLanguage()
    const engine = await this.settings.searchEngine()
    // A turn past the hourly limit is paid with API credits where the
    // account lets them pay, without asking.
    this.client.allowCredits(await this.settings.creditsAllowed())
    // A turn sent without the account's secret shares a cache with the other
    // turns of its chat only, and is sent all the same.
    const cacheSecret = await this.settings.cacheSecret().catch((cause) => {
      logError('Unable to read the prompt cache secret', cause)
      return undefined
    })
    check()
    this.worksIn(task, tab)
    task.prompt = prompt
    task.lastPrompt = lastPrompt
    task.model = input.model
    task.searchEngine = engine
    task.effort = input.effort
    task.autoIntelligence = autoIntelligence
    task.error = undefined
    task.receipt = undefined
    const turn: Turn = {
      clientRequestId: crypto.randomUUID(),
      threadId: task.id,
      local: true,
      kind: 'send',
      content: input.content,
      ...(sent.length
        ? {
            attachments: sent.map((attachment) =>
              withAttachmentImages(attachment, held),
            ),
          }
        : {}),
      ...(task.thread
        ? {
            thread: {
              ...task.thread,
              messages: withHeldImages(task.thread.messages, held),
            },
          }
        : {}),
      profile: {
        language,
        additionalContext: [
          task.prompt?.instructions,
          PAGE_ACCESS_INSTRUCTIONS,
          FORM_INSTRUCTIONS,
          asksInCard ? ASK_IN_CARD_INSTRUCTIONS : ASK_INSTRUCTIONS,
          `For web searches, use browser_action with action "open", url "${SEARCH_DESTINATION}", and text containing the plain search terms. The extension opens the results in ${engine}, the user's chosen engine. Open websites and links by URL with action "open".`,
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
      widgets: [
        ...(asksInCard ? [QUESTIONS_WIDGET] : []),
        ...(this.session?.widgets.includes(STOCK_WIDGET) ? [STOCK_WIDGET] : []),
      ],
      options: {
        model: input.model,
        reasoningEffort: input.effort,
        ...(autoIntelligence ? { autoIntelligence } : {}),
        webSearch: false,
        genUI: asksInCard || !!this.session?.widgets.includes(STOCK_WIDGET),
        locale: navigator.language,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(this.session?.features?.[TIMERS_FEATURE] ? { timers: true } : {}),
        ...(cacheSecret ? { cacheSecret } : {}),
      },
      browser: { executorId: crypto.randomUUID(), token: randomSecret() },
    }
    // The message shows at once, with the answers it sends, until the run's
    // first window of the chat replaces its messages.
    task.state = {
      ...task.state,
      messages: [
        ...task.state.messages,
        {
          id: turn.clientRequestId,
          role: 'user',
          content: input.content,
          createdAt: new Date().toISOString(),
          ...(sent.length ? { attachments: sent.map(withoutBytes) } : {}),
          ...(answered.length ? { answers: answered } : {}),
        },
      ],
    }
    if (queued) task.queue = task.queue?.filter(({ id }) => id !== queued)
    // The chat service keeps the message under the turn's id.
    if (resumes) task.resumes = [...(task.resumes ?? []), turn.clientRequestId]
    return { task, turn }
  }

  private launch(task: Task, turn?: Turn) {
    if (this.active) throw new Error('Another task is running.')
    const abort = new AbortController()
    task.phase = 'running'
    task.error = undefined
    const active = { abort, done: Promise.resolve() }
    this.active = active
    active.done = this.run(task, abort.signal, turn).finally(async () => {
      this.review = undefined
      this.consent = undefined
      if (this.active === active) this.active = undefined
      await this.syncTaskTimer(task)
      await this.save(task)
    })
    void active.done.then(
      () => this.sendNext(task),
      (cause) => {
        this.error = errorText(cause)
        void this.emit()
      },
    )
  }

  // Runs a task's turn to its end. A task cut short by nothing the user did
  // or has to see to is taken up again where it was, until that has been
  // done twice in a row without the browser acting for it in between.
  private async run(task: Task, signal: AbortSignal, turn?: Turn) {
    let next = turn
    let after: number | undefined
    for (let fruitless = 0; ; fruitless++) {
      const setback = await this.attempt(task, signal, next, after)
      if (!setback) return
      if (setback.acted) fruitless = 0
      if (fruitless >= MAX_FRUITLESS_RESUMES) return
      next = undefined
      after = setback.after
      task.phase = 'running'
      task.error = undefined
      this.resuming = true
    }
  }

  // One go at a task's turn: from the turn itself, from the run it started,
  // or, after a setback, from the message that takes the task up again once
  // the wait the setback asks for is over. Where the go is cut short by
  // something the task can take itself up again from, says how soon it can,
  // and whether the browser acted for it meanwhile.
  private async attempt(
    task: Task,
    signal: AbortSignal,
    turn: Turn | undefined,
    resumeAfter: number | undefined,
  ): Promise<{ after: number; acted: boolean } | undefined> {
    // What cuts the go short without the user having stopped the task.
    const cut = new AbortController()
    const going = AbortSignal.any([signal, cut.signal])
    let driver: BrowserExecutor | undefined
    let acted = false
    let ending: TerminalEvent | undefined
    let failure: unknown
    try {
      if (resumeAfter !== undefined) {
        await this.save(task)
        await wait(resumeAfter, going)
        if (!task.receipt)
          ({ turn } = await this.compose(
            task,
            resumption(task),
            () => going.throwIfAborted(),
            task.lastPrompt,
            { resumes: true },
          ))
      }
      // The chat keeps the images a turn sends, which the chat service
      // leaves out of the chat it returns, to send them with each turn after.
      await this.store.putImages(this.owner, task.id, turn?.attachments ?? [])
      await this.save(task)
      going.throwIfAborted()
      const access = turn?.browser ?? task.receipt?.browser
      driver = this.createBrowser(
        going,
        (cause) => cut.abort(cause),
        task.searchEngine ?? DEFAULT_SEARCH_ENGINE,
        task.id,
        this.tab,
      )
      if (task.receipt) this.client.locate(task.id, task.receipt.instance)
      let next = turn
      for (let lost = 0; ;) {
        try {
          const receipt = task.receipt
          const stream = next
            ? this.client.events(ROUTES.turn, next, going)
            : this.client.events(
                ROUTES.follow,
                {
                  threadId: task.id,
                  runId: receipt!.runId,
                  lastEventId: receipt!.cursor,
                },
                going,
              )
          for await (const frame of stream) {
            going.throwIfAborted()
            this.reconnecting = false
            this.resuming = false
            lost = 0
            const event = frame.event
            if (event.type === 'RUN_STARTED') {
              next = undefined
              task.receipt = {
                runId: event.runId,
                instance: event.instance,
                browser: access,
              }
            }
            if (event.type === 'BROWSER_TOOL_REQUEST')
              try {
                acted =
                  (await this.browserAction(task, event, driver, going, cut)) ||
                  acted
              } finally {
                const worked = driver.tab
                if (typeof this.tab !== 'object' || this.tab.id !== worked)
                  this.worksIn(task, worked)
              }
            ending = this.apply(task, frame) ?? ending
            if (task.receipt && frame.id !== undefined)
              task.receipt.cursor = frame.id
            // How a run ended shows once it is known whether the task goes
            // on by itself.
            if (!ending) await this.save(task)
            else break
          }
          await this.store.clearActions(this.owner, task.id)
          break
        } catch (cause) {
          going.throwIfAborted()
          if (ending) {
            await this.store.clearActions(this.owner, task.id)
            break
          }
          if (
            cause instanceof BrowserError ||
            (cause instanceof HarnessError &&
              cause.detail.action !== ERROR_ACTIONS.retry)
          )
            throw cause
          if (lost >= RECONNECT_DELAYS_MS.length) throw cause
          this.reconnecting = true
          await this.save(task)
          await wait(RECONNECT_DELAYS_MS[lost++], going)
          if (task.receipt) next = undefined
        }
      }
    } catch (cause) {
      failure = going.aborted ? going.reason : cause
      this.reconnecting = false
      task.phase = 'interrupted'
      task.error ||=
        failure instanceof BrowserError
          ? failure.message
          : going.aborted
            ? STOPPED
            : errorText(cause)
      if (cause instanceof HarnessError) this.noteQuota(task, cause.detail)
      await driver?.dispose()
      if (task.receipt) {
        ending = (await this.cancelAndCollect(task)) ?? ending
        // What stopped the task here tells the user more than how the chat
        // service then ended the run.
        if (failure instanceof BrowserError) task.error = failure.message
      }
    } finally {
      this.resuming = false
      await driver?.dispose()
      if (!task.receipt) await this.store.clearActions(this.owner, task.id)
    }
    if (task.phase !== 'interrupted' || signal.aborted) return undefined
    const after = resumableAfter(failure, ending)
    return after === undefined ? undefined : { after, acted }
  }

  // Applies a run's event to its task. Returns the event that ends the run.
  private apply(task: Task, frame: Frame): TerminalEvent | undefined {
    task.state = reduceEvent(task.state, frame)
    const event = frame.event
    if (task.state.snapshot.thread?.title)
      task.title = task.state.snapshot.thread.title
    if (isTerminal(event)) {
      if (event.metadata?.thread) task.thread = event.metadata.thread
      task.phase =
        event.type === 'RUN_ERROR' || event.metadata?.cancelled
          ? 'interrupted'
          : 'completed'
      if (event.type === 'RUN_ERROR') {
        task.error = event.message
        this.noteQuota(task, event)
      } else if (!event.metadata?.cancelled) task.error = undefined
      task.receipt = undefined
      return event
    }
    return undefined
  }

  // Answers a browser action the model asks for. Returns whether the browser
  // carried it out.
  private async browserAction(
    task: Task,
    request: BrowserToolRequest,
    driver: BrowserExecutor,
    signal: AbortSignal,
    cut: AbortController,
  ): Promise<boolean> {
    const expires = Date.parse(request.expiresAt)
    const remaining = Math.min(expires - Date.now(), MAX_ACTION_WAIT_MS)
    const expired = new BrowserError(
      ACTION_EXPIRED,
      'This browser action expired. Check the page and send a new instruction.',
    )
    if (!Number.isFinite(remaining) || remaining <= 0) throw expired
    const timer = setTimeout(
      () =>
        cut.abort(
          // An action that waited on the user until its time ran out is
          // theirs to come back to.
          this.review || this.consent
            ? new BrowserError(
                'ACTION_UNANSWERED',
                'This action waited too long for your answer. Resume the task to be asked again.',
              )
            : expired,
        ),
      remaining,
    )
    try {
      return await this.executeBrowserAction(task, request, driver, signal)
    } finally {
      clearTimeout(timer)
    }
  }

  private async executeBrowserAction(
    task: Task,
    request: BrowserToolRequest,
    driver: BrowserExecutor,
    signal: AbortSignal,
  ): Promise<boolean> {
    const receipt = task.receipt
    const access = receipt?.browser
    if (!receipt || !access || request.executorId !== access.executorId)
      throw new BrowserError(
        'WRONG_EXECUTOR',
        'The browser action belongs to a different executor.',
      )
    signal.throwIfAborted()
    const previous = await this.store.action(
      this.owner,
      receipt.runId,
      request.executionId,
    )
    const allowed = !!previous || (await this.browserAllowed(task, signal))
    const unseen =
      !previous &&
      allowed &&
      changesPage(request.operation) &&
      (await this.reviewRequired())
        ? await this.reviewed(task, request, driver, signal)
        : undefined
    let acted = false
    const result = await this.store
      .executeOnce(
        this.owner,
        task.id,
        receipt.runId,
        request.executionId,
        async (): Promise<BrowserResult> => {
          signal.throwIfAborted()
          if (!allowed) return { text: JSON.stringify(BROWSER_REFUSED) }
          if (unseen) return unseen
          try {
            const carried = await driver.execute(request.operation)
            acted = true
            return carried
          } catch (cause) {
            signal.throwIfAborted()
            // The model is told of every failure, and acts on it. One the
            // browser does not name, of an action that changes a page, may
            // have come after the action's input reached the page.
            return failed(
              changesPage(request.operation) && !(cause instanceof BrowserError)
                ? outcomeUnknown(cause)
                : cause,
            )
          }
        },
      )
      .catch((cause) => {
        // An action begun before the worker stopped is not carried out
        // again, and the model is told that it may have been.
        if (cause instanceof BrowserError && cause.code === OUTCOME_UNKNOWN)
          return failed(cause)
        throw cause
      })
    signal.throwIfAborted()
    if (result.image) {
      await this.keepCapture(task, request.toolCallId, result.image)
      signal.throwIfAborted()
    }
    await this.client.post(
      ROUTES.browserResult,
      {
        threadId: task.id,
        runId: receipt.runId,
        ...access,
        executionId: request.executionId,
        result,
      },
      signal,
    )
    return acted
  }

  // Has the user review an action that changes a page before it runs. One
  // that cannot be shown to them does not run: returns what the model is told
  // of it instead.
  private async reviewed(
    task: Task,
    request: BrowserToolRequest,
    driver: BrowserExecutor,
    signal: AbortSignal,
  ): Promise<BrowserResult | undefined> {
    let preview: string
    try {
      preview = await driver.describe(request.operation)
    } catch (cause) {
      signal.throwIfAborted()
      return failed(cause)
    }
    signal.throwIfAborted()
    const allow = await this.untilAnswered(
      task,
      signal,
      (resolve) => {
        this.review = { request, preview, resolve }
      },
      () => {
        this.review = undefined
      },
    )
    if (!allow)
      throw new BrowserError(
        'USER_REFUSED',
        'You declined the action. The task was stopped.',
      )
    return undefined
  }

  // Keeps the picture an action took of the page with its chat, for the user
  // to see what the task saw. The task goes on without a picture that could
  // not be kept.
  private async keepCapture(task: Task, toolCallId: string, image: string) {
    if (task.captures?.includes(toolCallId)) return
    try {
      await this.store.putCapture(this.owner, task.id, toolCallId, image)
      task.captures = [...(task.captures ?? []), toolCallId]
      await this.save(task)
    } catch (cause) {
      logError('Unable to keep a capture', cause)
    }
  }

  // Whether the user lets Tinfoil use their browser, asked of them until they
  // allow it. A run they refuse it to is not asked again, and nothing runs
  // in the browser because the answer could not be read.
  private async browserAllowed(
    task: Task,
    signal: AbortSignal,
  ): Promise<boolean> {
    const active = this.active
    if (active?.refused) return false
    let allowed: boolean
    try {
      allowed = await this.settings.browserAllowed()
    } catch (cause) {
      throw new BrowserError(
        'SETTINGS_UNAVAILABLE',
        'Whether Tinfoil may use your browser could not be read, so the task was stopped before acting.',
        { cause },
      )
    }
    if (allowed) return true
    signal.throwIfAborted()
    const allow = await this.untilAnswered(
      task,
      signal,
      (resolve) => {
        this.consent = { resolve }
      },
      () => {
        this.consent = undefined
      },
    )
    if (!allow && active) active.refused = true
    return allow
  }

  // Holds the task until the user answers what it asks them, which the
  // panel shows meanwhile. Stopping the task withdraws the question.
  private untilAnswered(
    task: Task,
    signal: AbortSignal,
    ask: (answer: (allow: boolean) => void) => void,
    withdraw: () => void,
  ): Promise<boolean> {
    return new Promise<boolean>((resolve, reject) => {
      const aborted = () => {
        withdraw()
        reject(signal.reason)
      }
      signal.addEventListener('abort', aborted, { once: true })
      ask((allow) => {
        signal.removeEventListener('abort', aborted)
        resolve(allow)
      })
      task.phase = 'review'
      void this.emit()
    })
  }

  // Whether the user asked to approve actions. An action does not run
  // unreviewed because the answer could not be read.
  private async reviewRequired(): Promise<boolean> {
    try {
      return await this.settings.reviewActions()
    } catch (cause) {
      throw new BrowserError(
        'SETTINGS_UNAVAILABLE',
        'The review setting could not be read, so the task was stopped before acting.',
        { cause },
      )
    }
  }

  // Cancels a task's run and applies what the run went on to send. Returns
  // the event the run ended with.
  private async cancelAndCollect(
    task: Task,
  ): Promise<TerminalEvent | undefined> {
    const receipt = task.receipt
    if (!receipt) return undefined
    const signal = AbortSignal.timeout(CANCEL_TIMEOUT_MS)
    let ending: TerminalEvent | undefined
    try {
      try {
        await this.client.post(
          ROUTES.cancel,
          { threadId: task.id, runId: receipt.runId },
          signal,
        )
      } catch (cause) {
        if (!(cause instanceof HarnessError) || cause.code !== 'RUN_NOT_FOUND')
          throw cause
      }
      for await (const frame of this.client.events(
        ROUTES.follow,
        {
          threadId: task.id,
          runId: receipt.runId,
          lastEventId: receipt.cursor,
        },
        signal,
      ))
        ending = this.apply(task, frame) ?? ending
    } catch (cause) {
      if (cause instanceof HarnessError && cause.code === 'RUN_NOT_FOUND')
        task.receipt = undefined
      task.error =
        'Browser control stopped. The final chat could not be recovered; an in-flight action may have completed. Check the page before continuing.'
    }
    return ending
  }

  // Turns a recording into its text, which belongs to no task.
  async transcribe(audio: File, signal?: AbortSignal): Promise<string> {
    const { text } = await this.client.upload<{ text: string }>(
      ROUTES.transcriptions,
      audio,
      {},
      signal,
    )
    return text
  }

  // Converts a file into the attachment a message sends, which belongs to
  // no task until the message is sent.
  async upload(
    file: File,
    signal?: AbortSignal,
  ): Promise<AttachmentDescriptor> {
    checkUpload(file, this.session?.composer.attachments ?? [])
    const { attachment } = await this.client.upload<{
      attachment: AttachmentDescriptor
    }>(ROUTES.attachmentUpload, file, {}, signal)
    return attachment
  }

  async stop() {
    this.generation++
    await this.stopActive()
  }

  private async stopActive() {
    const active = this.active
    if (!active) return
    if (
      this.task?.receipt ||
      !this.task ||
      !['interrupted', 'completed'].includes(this.task.phase)
    )
      active.abort.abort()
    await active.done
  }
  private async syncTaskTimer(task: Task) {
    if (task.phase !== 'completed') return
    const directive = extractLatestTimerDirective(task.state.messages)
    if (!directive) return
    task.timer = directive.kind === 'set' ? directive.timer : undefined
    await this.scheduleTaskTimer(task)
  }

  private async scheduleTaskTimer(task: Task) {
    const offline = navigator.onLine === false
    if (offline && !task.timer?.repeat) task.timer = undefined
    if (!task.timer) return this.timers.clear(task.id)
    const due = Date.parse(task.timer.fireAt)
    // Chrome may miss the worker's online event. Keep an alarm without
    // moving the saved deadline, so reconnecting can still catch up.
    const wake = offline
      ? Math.max(due, Date.now() + OFFLINE_TIMER_RETRY_MS)
      : due
    await this.timers.schedule(task.id, wake)
  }

  private async restoreTaskTimer(task: Task) {
    if (!task.timer) return
    await this.scheduleTaskTimer(task)
    if (!task.timer) await this.save(task)
  }

  private async cancelLeavingTimer(task: Task) {
    if (!task.timer) return
    task.timer = undefined
    await this.timers.clear(task.id)
    await this.store.put(task)
  }

  fireTimer(taskId: string): Promise<void> {
    const generation = this.generation
    const pending = this.transitions.then(async () => {
      if (this.disposed || this.task?.id !== taskId) return
      const task = this.task
      const timer = task.timer
      if (!timer) return
      // A Chrome alarm and the restored timer can both arrive for the same
      // tick. The first advances fireAt before the second checks it.
      const now = Date.now()
      if (navigator.onLine === false || Date.parse(timer.fireAt) > now)
        return this.restoreTaskTimer(task)
      const busy = !!this.active
      task.timer = timer.repeat
        ? { ...timer, fireAt: nextTimerFireAt(timer, now) }
        : undefined
      await this.scheduleTaskTimer(task)
      await this.save(task)
      if (
        busy ||
        this.disposed ||
        generation !== this.generation ||
        this.task?.id !== taskId
      )
        return
      await this.handle(
        {
          kind: 'send',
          content: timerWakeupPrompt(timer.reason),
          model: task.model,
          effort: task.effort,
          ...(task.autoIntelligence
            ? { autoIntelligence: task.autoIntelligence }
            : {}),
        },
        generation,
      )
    })
    this.transitions = pending.catch(() => undefined)
    return pending
  }

  refreshTimer(): Promise<void> {
    const pending = this.transitions.then(async () => {
      if (!this.disposed && this.task) await this.restoreTaskTimer(this.task)
    })
    this.transitions = pending.catch(() => undefined)
    return pending
  }

  async dispose() {
    this.disposed = true
    try {
      await this.stop()
      if (this.task) await this.cancelLeavingTimer(this.task)
    } finally {
      this.chats.leave(this)
    }
    this.client.dispose()
  }
}

// The message that takes a task up again where it was cut short. It tells
// the model how to go on, and the chat does not show it.
const resumption = (task: Task): Send => ({
  kind: 'send',
  content: `${RESUME_PROMPT}\n\nOriginal request: ${task.lastPrompt}`,
  model: task.model,
  effort: task.effort,
  autoIntelligence: task.autoIntelligence,
})

// What the model is told of a browser action that failed.
const failed = (cause: unknown): BrowserResult => ({
  text: JSON.stringify(browserFailure(cause)),
})

// How soon a task that was cut short takes itself up again, where it does:
// at once from an interruption that is nothing the user has to see to, from a
// run its service no longer has, and from one that ended waiting on a browser
// that had not left; and after a wait from a failure the chat service says
// may not happen again.
function resumableAfter(
  failure: unknown,
  ending: TerminalEvent | undefined,
): number | undefined {
  if (failure instanceof BrowserError)
    return RESUMABLE_INTERRUPTIONS.has(failure.code) ? 0 : undefined
  if (
    failure instanceof HarnessError &&
    failure.code === ERROR_CODES.runNotFound
  )
    return 0
  if (ending?.type !== 'RUN_ERROR') return undefined
  if (ending.code === ERROR_CODES.browserTimeout) return 0
  if (ending.action !== ERROR_ACTIONS.retry) return undefined
  const asked = (ending.retryAfter ?? 0) * MS_PER_SECOND
  return asked > MAX_RESUME_DELAY_MS
    ? undefined
    : Math.max(asked, RESUME_DELAY_MS)
}

// Whether a message holds neither text nor a file, and so sends only the
// answers the user gave in the chat's questions cards.
const sendsNothing = (input: Send) =>
  !input.content && !input.attachments?.length

// A message that waited for the reply, as it is sent.
const sendOf = ({ id: _id, ...message }: QueuedMessage): Send => ({
  kind: 'send',
  ...message,
})

export function errorText(cause: unknown): string {
  return cause instanceof Error
    ? cause.message
    : 'The task could not finish. Please try again.'
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', aborted)
      resolve()
    }, ms)
    const aborted = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', aborted, { once: true })
  })
}
