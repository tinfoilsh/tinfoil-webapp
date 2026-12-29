import { useUser } from '@clerk/chrome-extension'
import {
  creditsAllowed,
  saveCreditsChoice,
} from '@tinfoil/chat-client/api-credits-consent'
import type { CreditsOffer } from '@tinfoil/chat-client/chat-credential'
import { acceptOf } from '@tinfoil/chat-client/composer'
import { Dictation } from '@tinfoil/chat-client/dictation'
import { logError } from '@tinfoil/chat-client/logging'
import { DEFAULT_EFFORT } from '@tinfoil/chat-client/models'
import {
  FREE_CHAT_KIND,
  QUOTA_KINDS,
  unanswered,
  WRITTEN_ANSWERS_FEATURE,
} from '@tinfoil/chat-client/protocol'
import { sentAnswers, withAnswers } from '@tinfoil/chat-client/question-answers'
import type { Message } from '@tinfoil/chat-client/types'
import {
  ADD_API_CREDITS,
  API_CREDITS_RAN_OUT,
  API_CREDITS_RAN_OUT_SUGGESTION,
  API_CREDITS_TITLE,
  API_CREDITS_URL,
  apiCreditsIndicator,
  apiCreditsTerms,
  CONTINUE_WITH_CREDITS,
  creditsUnavailableNote,
  DECLINE_API_CREDITS,
  USE_API_CREDITS,
} from '@tinfoil/chat-ui/api-credits'
import { Button } from '@tinfoil/chat-ui/button'
import { Composer, type ComposerHandle } from '@tinfoil/chat-ui/composer'
import { DictationButton } from '@tinfoil/chat-ui/dictation-button'
import { DictationNotice } from '@tinfoil/chat-ui/dictation-notice'
import {
  FREE_DAILY_LIMIT_TITLE,
  FREE_PLAN_LIMIT_TITLE,
  freeDailyLimitMessage,
  freePlanLimitMessage,
} from '@tinfoil/chat-ui/free-plan'
import { timeOfDayGreeting } from '@tinfoil/chat-ui/greeting'
import { MessageQueue } from '@tinfoil/chat-ui/message-queue'
import { RecordingWaveform } from '@tinfoil/chat-ui/recording-waveform'
import { useResetCountdown } from '@tinfoil/chat-ui/reset-countdown'
import { TimerBanner } from '@tinfoil/chat-ui/timer-banner'
import { useDictation } from '@tinfoil/chat-ui/use-dictation'
import { StepDetails, StepHeader } from '@tinfoil/chat-ui/WorkStep'
import { TfAttachment, TfClock } from '@tinfoilsh/tinfoil-icons'
import {
  TfHistoryAnimated,
  TfPlusAnimated,
  TfRefreshTwoArrowsAnimated,
} from '@tinfoilsh/tinfoil-icons/animated'
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { CapturesProvider, useStoredCaptures } from '../captures'
import { MAX_PROMPT_CHARS, WEB_UPGRADE_URL } from '../config'
import { Conversation } from '../message-view'
import type { Command, View } from '../messages'
import { browserModels, turnModel } from '../model-choice'
import { PanelConnection } from '../panel-connection'
import { AnsweringProvider, type Answering } from '../questions-view'
import {
  apiCreditsAllowed,
  catalog,
  chosenAutoLevel,
  chosenEffort,
  chosenModel,
  enterToNewline,
  usePromptLibrary,
  useSetting,
} from '../settings'
import { TaskStore } from '../storage'
import { ChromeLogo } from '../ui/chrome-logo'
import { Logo } from '../ui/logo'
import { MICROPHONE_SETTINGS_URL, microphonePermission } from '../ui/microphone'
import { ModelPicker } from '../ui/model-picker'
import { ChatsModal } from './chats-modal'
import {
  DraftAttachments,
  DropOverlay,
  useDraftAttachments,
  useFileDrop,
} from './draft-attachments'
import { MoreMenu } from './more-menu'
import { PrivacyStatus } from './privacy-status'
import { useTabPicker } from './use-tab-picker'
import { VerificationCenter } from './verification-center'

const SUGGESTIONS = [
  'Summarize the current page',
  'Compare these tabs and make a table',
  'Help me fill out this form',
]
// The chat a draft is dictated in before it has been sent as a task.
const NEW_CHAT_ID = 'new'
const MICROPHONE_NEEDED =
  'Allow microphone access in settings, then start recording again.'
const LIMIT_RESET = 'Your usage limit has reset.'
const FREE_LIMIT_LIFTED = 'Your free messages are back'
const INPUT_MIN_HEIGHT = '28px'
const WELCOME_INPUT_MIN_HEIGHT = '36px'
// How close to its end the conversation is scrolled for it to follow a reply
// as it grows.
const FOLLOW_THRESHOLD_PX = 80
const HEADER_BUTTON_CLASS_NAME =
  'flex items-center justify-center rounded-lg border border-transparent bg-surface-chat-background p-2.5 text-content-secondary transition-all duration-200 hover:border-border-subtle hover:bg-surface-chat hover:text-content-primary'
const NO_CAPTURES: string[] = []
const NO_RESUMES: string[] = []
const NO_ANSWERABLE: string[] = []
const NO_ANSWER_SAVES: Answering['saves'] = {}
// The panel reads the pictures a chat keeps of its browser actions where the
// worker put them, on this device.
let kept: TaskStore | undefined
const keptStore = () => (kept ??= new TaskStore())
const CONSENT_BUTTON_CLASS_NAME = 'h-10 w-full rounded-full'
const NOTICE_BUTTON_CLASS_NAME =
  'flex h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-site-control border border-red-300 px-3 text-xs font-medium transition-colors hover:bg-red-500/10 dark:border-red-500/40 dark:hover:bg-red-500/20'

// What stopped the chat, above the composer, and how to go on from it.
function ProblemNotice({
  message,
  action,
}: {
  message: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="mb-2 overflow-hidden rounded-2xl border border-red-300 bg-red-50 text-red-700 shadow-sm transition-colors dark:border-red-500/40 dark:bg-red-950/60 dark:text-red-200">
      <div className="flex flex-col gap-2 px-3 py-2.5">
        <p role="alert" className="min-w-0 flex-1 text-sm">
          {message}
        </p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 empty:hidden">
          {action}
        </div>
      </div>
    </div>
  )
}

// How long until a limit that stopped the task resets.
function ResetsIn({ countdown }: { countdown: string }) {
  return (
    <p className="flex items-center gap-1.5 text-xs font-medium tabular-nums">
      <TfClock className="h-3.5 w-3.5" aria-hidden="true" />
      Resets in {countdown}
    </p>
  )
}

// What a limit of the free plan leaves the user: what it means and Premium
// to keep going now, and for the daily limit, how long until their free
// messages come back and the task to pick up once they can.
function FreeLimitCard({
  title,
  message,
  countdown = null,
  lifted = false,
  onResume,
}: {
  title: string
  message?: string
  countdown?: string | null
  // The limit has reset since it stopped the task.
  lifted?: boolean
  // Picks the task up, where it can be.
  onResume?: () => void
}) {
  return (
    <section
      aria-label={title}
      className="mb-2 rounded-2xl border border-border-subtle bg-surface-chat p-4 shadow-sm"
    >
      <p
        role="alert"
        className="font-aeonik text-base font-medium text-content-primary"
      >
        {title}
      </p>
      {message && (
        <p className="mt-1 text-sm text-content-secondary">{message}</p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-content-secondary empty:hidden">
        {!lifted && (
          <Button asChild variant="solid" size="sm">
            <a href={WEB_UPGRADE_URL} target="_blank" rel="noopener noreferrer">
              Upgrade to Premium
            </a>
          </Button>
        )}
        {onResume && (
          <Button variant="outline" size="sm" onClick={onResume}>
            <TfRefreshTwoArrowsAnimated aria-hidden="true" />
            Resume task
          </Button>
        )}
        {countdown && <ResetsIn countdown={countdown} />}
      </div>
    </section>
  )
}

// A question Tinfoil asks before it acts in the browser, under Chrome's name.
function BrowserCard({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <section
      aria-label={label}
      className="mb-2 rounded-2xl border border-border-subtle bg-surface-chat p-4 shadow-sm"
    >
      <div className="flex items-center gap-2 text-sm text-content-secondary">
        <ChromeLogo />
        Chrome
      </div>
      {children}
    </section>
  )
}

// Asks the user to let Tinfoil use their browser, which it then does until
// they take that back in settings.
function ConsentCard({ onAnswer }: { onAnswer: (allow: boolean) => void }) {
  return (
    <BrowserCard label="Allow browser access">
      <p
        role="alert"
        className="mt-3 font-aeonik text-base font-medium text-content-primary"
      >
        Allow Tinfoil to use your Chrome?
      </p>
      <p className="mt-1 text-sm leading-relaxed text-content-secondary">
        Tinfoil can read your open tabs and take actions in them to help
        complete your tasks.
      </p>
      <div className="mt-4 flex flex-col gap-2">
        <Button
          variant="outline"
          className={CONSENT_BUTTON_CLASS_NAME}
          onClick={() => onAnswer(false)}
        >
          Deny
        </Button>
        <Button
          variant="solid"
          className={CONSENT_BUTTON_CLASS_NAME}
          onClick={() => onAnswer(true)}
        >
          Allow
        </Button>
      </div>
    </BrowserCard>
  )
}

// Asks the user to keep chatting with the API credits offered at the hourly
// limit, which their own API account pays.
function CreditsCard({
  offer,
  accepting,
  onAnswer,
}: {
  offer: CreditsOffer
  // The user accepted, and the panel waits for the credits to be in use.
  accepting: boolean
  onAnswer: (accept: boolean) => void
}) {
  return (
    <section
      aria-label={API_CREDITS_TITLE}
      className="mb-2 rounded-2xl border border-border-subtle bg-surface-chat p-4 shadow-sm"
    >
      <p
        role="alert"
        className="font-aeonik text-base font-medium text-content-primary"
      >
        {API_CREDITS_TITLE}
      </p>
      <p className="mt-1 text-sm leading-relaxed text-content-secondary">
        {apiCreditsTerms(offer, null)}
      </p>
      <div className="mt-4 flex flex-col gap-2">
        <Button
          variant="outline"
          className={CONSENT_BUTTON_CLASS_NAME}
          disabled={accepting}
          onClick={() => onAnswer(false)}
        >
          {DECLINE_API_CREDITS}
        </Button>
        <Button
          variant="solid"
          className={CONSENT_BUTTON_CLASS_NAME}
          disabled={accepting}
          onClick={() => onAnswer(true)}
        >
          {CONTINUE_WITH_CREDITS}
        </Button>
      </div>
    </section>
  )
}

// A browser action waiting for the user to allow it.
function ReviewCard({
  pending,
  onReview,
}: {
  pending: NonNullable<View['pending']>
  onReview: (allow: boolean) => void
}) {
  const [isExpanded, setIsExpanded] = useState(false)
  const detailsId = useId()
  return (
    <BrowserCard label="Review browser action">
      <p role="alert" className="mt-3 text-sm font-medium text-content-primary">
        {pending.preview}
      </p>
      <StepHeader
        label={<span className="font-medium">Details</span>}
        isRunning={false}
        isExpanded={isExpanded}
        onToggle={() => setIsExpanded((value) => !value)}
        detailsId={detailsId}
      />
      <StepDetails id={detailsId} isExpanded={isExpanded}>
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-content-primary/70">
          {JSON.stringify(pending.operation, null, 2)}
        </pre>
      </StepDetails>
      <div className="mt-2 flex items-center gap-2">
        <Button variant="solid" size="sm" onClick={() => onReview(true)}>
          Allow
        </Button>
        <Button variant="outline" size="sm" onClick={() => onReview(false)}>
          Decline
        </Button>
      </div>
    </BrowserCard>
  )
}

export function ChatPanel({
  owner,
  windowId,
  opens,
  getToken,
  isDarkMode,
}: {
  owner: string
  // The window the panel is in.
  windowId: number
  // The chat the panel opens on, where a task opened it.
  opens?: string
  getToken: (options?: { skipCache?: boolean }) => Promise<string | null>
  isDarkMode: boolean
}) {
  const connection = useMemo(
    () => new PanelConnection(owner, windowId, getToken, opens),
    [owner, windowId, getToken, opens],
  )
  const view = useSyncExternalStore(connection.subscribe, connection.snapshot)
  const input = useSyncExternalStore(
    connection.subscribe,
    connection.draftSnapshot,
  )
  const setInput = useCallback(
    (value: string) => connection.setDraft(value),
    [connection],
  )
  const { user } = useUser()
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [model, setModel] = useSetting(chosenModel)
  const [effort, setEffort] = useSetting(chosenEffort)
  const [autoLevel, setAutoLevel] = useSetting(chosenAutoLevel)
  const [newline] = useSetting(enterToNewline)
  const [lastOffered] = useSetting(catalog)
  const library = usePromptLibrary(owner)
  const tabs = useTabPicker(windowId)
  const [promptChoice, setPromptChoice] = useState<string | null>()
  const prompts = [
    ...(view.session?.presets ?? []),
    ...(library?.prompts ?? []),
  ]
  const promptId =
    promptChoice === undefined && !view.task ? library?.defaultId : promptChoice
  const chosenPrompt = prompts.find(({ id }) => id === promptId)
  const missingPrompt = promptId && !chosenPrompt
  const promptName =
    promptId === undefined ? view.task?.promptName : chosenPrompt?.name
  const [chatsOpen, setChatsOpen] = useState(false)
  const [verificationOpen, setVerificationOpen] = useState(false)
  // The user is asked to accept the offer of API credits until this reset,
  // as long as the control plane still makes it.
  const [dismissedCredits, setDismissedCredits] = useState<number | null>(null)
  const [acceptingCredits, setAcceptingCredits] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const composerRef = useRef<ComposerHandle>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  // The chat with the answers the user just gave in a questions card, which
  // show at once, until the worker next says what the chat holds.
  const [answered, setAnswered] = useState<{
    view: View
    messages: Message[]
  }>()
  const task = view.task
  const shown = (held: typeof answered) =>
    (held?.view === view ? held.messages : task?.state.messages) ?? []
  const messages = shown(answered)
  const hasMessages = messages.length > 0
  const busy = !!task && ['running', 'review'].includes(task.phase)
  const problem = error || view.error || task?.error
  // The quota whose end left the task the error shown, and what the control
  // plane says of paying with API credits past the hourly limit.
  const quota = problem === task?.error ? task?.quota : undefined
  // When the hourly or free daily limit that stopped the task resets, even
  // while the panel shows a problem of its own.
  const resetsAt =
    task?.quota === QUOTA_KINDS.hourly || task?.quota === QUOTA_KINDS.freeDaily
      ? task.resetsAt
      : undefined
  const resetCountdown = useResetCountdown(resetsAt ?? '')
  // The task can go on once the limit's known reset time has passed.
  const limitLifted =
    (quota === QUOTA_KINDS.hourly || quota === QUOTA_KINDS.freeDaily) &&
    !!resetsAt &&
    !resetCountdown &&
    !Number.isNaN(Date.parse(resetsAt))
  const hourlyLimit = quota === QUOTA_KINDS.hourly && !limitLifted
  // The free daily limit has a notice of its own, which offers Premium.
  const freeLimit = quota === QUOTA_KINDS.freeDaily
  // So does any other limit of the free plan, which taking the task up again
  // cannot get past.
  const freePlanLimit = quota === FREE_CHAT_KIND
  // Whether the chat held more than the message the limit stopped, which
  // tells a chat too long for the free plan from a message too long for it.
  const hasEarlierMessages =
    !!task?.state.hasOlder ||
    messages.map(({ role }) => role).lastIndexOf('user') > 0
  // The task waits out a limit whose reset is known to be ahead. One that
  // names no reset may be resumed to try again.
  const waitingForReset = !!resetCountdown
  const credits = view.credits
  const creditsRanOut = quota === QUOTA_KINDS.credits
  const offer = hourlyLimit && credits?.mode === 'offered' ? credits : undefined
  const creditsNote =
    hourlyLimit && credits?.mode === 'unavailable'
      ? creditsUnavailableNote(credits.reason)
      : undefined
  const creditsOffer =
    credits?.mode === 'offered' && credits.until !== dismissedCredits
      ? credits
      : undefined
  // The hourly limit gives way to the question of paying past it with API
  // credits, and stays away once the user pays with them.
  const limitAnswered =
    hourlyLimit && (!!creditsOffer || credits?.mode === 'credits')
  // Before the session is known, the models are those the service last
  // offered, which a turn is checked against again.
  const offered = view.session ?? lastOffered
  const turn = turnModel(offered, { model, autoLevel })
  const captures = useStoredCaptures(
    keptStore(),
    owner,
    task?.id,
    task?.captures ?? NO_CAPTURES,
  )

  useEffect(() => connection.connect(), [connection])

  // The worker reads whether the account lets API credits pay past the
  // hourly limit from the extension's storage, as Clerk keeps it.
  const paysWithCredits =
    user && user.id === owner
      ? creditsAllowed(user.unsafeMetadata, null)
      : undefined
  useEffect(() => {
    if (paysWithCredits === undefined) return
    apiCreditsAllowed
      .setValue({ owner, allowed: paysWithCredits })
      .catch((cause) =>
        logError('Unable to keep the choice to use API credits', cause),
      )
  }, [owner, paysWithCredits])

  // Dictation is transcribed by the worker, over the connection it verified,
  // and ends with the panel.
  // Why a recording was last not transcribed, which is said once one is
  // given up on, so that the user can put it right.
  const transcriptionFailure = useRef('')
  const dictation = useMemo(
    () =>
      new Dictation(async (audio, signal) => {
        try {
          return await connection.transcribe(audio, signal)
        } catch (cause) {
          if (cause instanceof DOMException && cause.name === 'TimeoutError')
            transcriptionFailure.current = unanswered().message
          else if (
            cause instanceof Error &&
            !(cause instanceof DOMException && cause.name === 'AbortError')
          )
            transcriptionFailure.current = cause.message
          throw cause
        }
      }),
    [connection],
  )
  useEffect(() => () => dictation.reset(), [dictation])
  // Chrome asks for the microphone in a tab, never in a side panel, so a
  // panel that was not given it sends the user to settings to give it.
  const needMicrophone = useCallback(() => {
    setError(MICROPHONE_NEEDED)
    chrome.tabs
      .create({ url: MICROPHONE_SETTINGS_URL })
      .catch((cause) => logError('Unable to open settings', cause))
  }, [])
  const recordingFailed = useCallback(
    (cause: unknown) => {
      if (cause instanceof DOMException && cause.name === 'NotAllowedError')
        needMicrophone()
      else
        setError(
          cause instanceof Error ? cause.message : 'Could not start recording.',
        )
    },
    [needMicrophone],
  )
  const speech = useDictation({
    dictation,
    chatId: task?.id ?? NEW_CHAT_ID,
    input,
    setInput,
    composer: composerRef,
    segmentSeconds: view.session?.composer.dictationSegmentSeconds,
    persist: false,
    onError: recordingFailed,
  })
  const startRecording = async () => {
    setError('')
    let permission: PermissionState
    try {
      permission = await microphonePermission()
    } catch (cause) {
      logError('Unable to read microphone permission', cause)
      // The microphone itself says whether it may be opened.
      permission = 'granted'
    }
    if (permission === 'granted') await speech.start()
    else needMicrophone()
  }
  const fileGroups = view.session?.composer.attachments ?? []
  const drafted = useDraftAttachments(
    (file) => connection.upload(file),
    fileGroups,
    setError,
  )
  const drop = useFileDrop(drafted.add)
  const picker = useRef<HTMLInputElement>(null)
  const recordingStream = speech.isRecording ? speech.state.stream : null
  const abandonedRecordings = speech.state.failed
  useEffect(() => {
    if (abandonedRecordings > 0 && transcriptionFailure.current)
      setError(transcriptionFailure.current)
  }, [abandonedRecordings])
  useEffect(() => {
    const element = scroll.current
    if (following.current && element) element.scrollTop = element.scrollHeight
  }, [
    task?.state.messages,
    task?.phase,
    view.pending,
    view.askingConsent,
    problem,
  ])

  // Returns whether the worker carried the command out.
  const command = async (value: Command) => {
    setError('')
    try {
      await connection.command(value)
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The command failed.')
      return false
    }
  }
  // The account keeps the choice of an offer the worker took up, which it
  // keeps itself, so no device or client asks again.
  const rememberCredits = async () => {
    try {
      const kept = await apiCreditsAllowed.getValue()
      if (user?.id !== owner || kept?.owner !== owner || !kept.allowed) return
      await saveCreditsChoice(user, null, true)
    } catch (cause) {
      logError('Unable to remember the choice to use API credits', cause)
      setError('Couldn’t save your API credit setting. Try again in Settings.')
    }
  }
  // Returns whether the worker took the offer up.
  const acceptCredits = async () => {
    if (
      !creditsOffer ||
      !(await command({ kind: 'acceptCredits', until: creditsOffer.until }))
    )
      return false
    void rememberCredits()
    return true
  }
  // Has the worker send a message as the chat's next turn. Returns whether
  // it took the message.
  const send = async (
    message: Pick<
      Extract<Command, { kind: 'send' }>,
      'content' | 'promptId' | 'attachments' | 'tab'
    >,
  ) => {
    setSending(true)
    setError('')
    try {
      await connection.command({
        kind: 'send',
        ...message,
        effort: effort ?? DEFAULT_EFFORT,
        ...turn,
      })
      following.current = true
      return true
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not send the message.',
      )
      return false
    } finally {
      setSending(false)
    }
  }
  const submit = async (draft = input) => {
    const content = draft.trim()
    const attached = drafted.attachments.filter(({ attachment }) => attachment)
    if ((!content && !attached.length) || sending) return
    if (content.length > MAX_PROMPT_CHARS) {
      setError(
        `Shorten the message to ${MAX_PROMPT_CHARS.toLocaleString()} characters to send it.`,
      )
      return
    }
    const taken = await send({
      content,
      ...(promptChoice !== undefined ? { promptId: promptChoice } : {}),
      ...(tabs.selected ? { tab: tabs.selected.tab } : {}),
      ...(attached.length
        ? {
            attachments: attached.flatMap(({ attachment }) => attachment ?? []),
          }
        : {}),
    })
    if (!taken) return
    if (connection.draftSnapshot() === draft) setInput('')
    setPromptChoice(undefined)
    tabs.clear()
    drafted.take(attached)
  }
  // The chat's questions cards take answers while the worker says so and no
  // message is on its way. A card's button sends the model the answers
  // alone, in a message of neither text nor files, which only a card whose
  // answers are not sent yet offers: what is drafted in the composer stays
  // there for its own message.
  const answering: Answering = {
    canAnswer: !sending,
    canSubmit: !sending,
    canWrite: view.session?.features[WRITTEN_ANSWERS_FEATURE] === true,
    saves: task?.answerSaves ?? NO_ANSWER_SAVES,
    sent: sentAnswers(messages),
    answerable: task?.answerable ?? NO_ANSWERABLE,
    answer: (messageId, toolCallId, changes) => {
      setAnswered((held) => ({
        view,
        messages: withAnswers(shown(held), messageId, toolCallId, changes),
      }))
      void command({ kind: 'answer', messageId, toolCallId, ...changes }).then(
        (kept) => {
          if (!kept) setAnswered(undefined)
        },
      )
    },
    retry: () => void command({ kind: 'retryAnswers' }),
    submit: () => {
      if (!sending) void send({ content: '' })
    },
  }

  return (
    <div
      className="flex h-dvh flex-col bg-surface-chat-background text-content-primary"
      {...drop.handlers}
    >
      {drop.dragging && fileGroups.length > 0 && <DropOverlay />}
      <header className="flex flex-none items-center justify-between gap-2 border-b border-border-subtle bg-surface-chat-background px-4 py-2.5">
        <Logo className="h-6 w-auto" dark={isDarkMode} />
        <div className="flex flex-none items-center gap-2">
          <button
            type="button"
            className={HEADER_BUTTON_CLASS_NAME}
            aria-label="Chats"
            title="Chats"
            aria-haspopup="dialog"
            onClick={() => setChatsOpen(true)}
          >
            <TfHistoryAnimated className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            className={HEADER_BUTTON_CLASS_NAME}
            aria-label="New chat"
            title="New chat"
            onClick={() => {
              setPromptChoice(undefined)
              tabs.clear()
              void command({ kind: 'new' })
            }}
          >
            <TfPlusAnimated className="h-4 w-4" aria-hidden="true" />
          </button>
          <MoreMenu buttonClassName={HEADER_BUTTON_CLASS_NAME} />
        </div>
      </header>

      <VerificationCenter
        isOpen={verificationOpen}
        onClose={() => setVerificationOpen(false)}
        verification={view.verification}
        isDarkMode={isDarkMode}
      />

      <ChatsModal
        isOpen={chatsOpen}
        onClose={() => setChatsOpen(false)}
        owner={owner}
        store={keptStore()}
        chats={view.tasks}
        currentId={task?.id}
        runningId={task?.phase === 'running' ? task.id : undefined}
        onSelect={(id) => {
          setPromptChoice(undefined)
          tabs.clear()
          void command({ kind: 'select', id })
          setChatsOpen(false)
        }}
        onDelete={(id) => void command({ kind: 'delete', id })}
        isDarkMode={isDarkMode}
      />

      <div
        ref={scroll}
        data-scroll-container="main"
        role="main"
        aria-label="Conversation"
        className="relative z-0 min-h-0 flex-1 overflow-y-auto bg-surface-chat-background"
        onScroll={() => {
          const element = scroll.current
          if (element)
            following.current =
              element.scrollHeight - element.scrollTop - element.clientHeight <
              FOLLOW_THRESHOLD_PX
        }}
      >
        {hasMessages ? (
          <CapturesProvider value={captures}>
            <AnsweringProvider value={answering}>
              <Conversation
                messages={messages}
                hidden={task?.resumes ?? NO_RESUMES}
                busy={busy}
                isDarkMode={isDarkMode}
              />
            </AnsweringProvider>
          </CapturesProvider>
        ) : (
          <div className="flex min-h-full w-full flex-col items-center justify-center px-8 py-10">
            <h1 className="text-center font-aeonik text-2xl font-medium tracking-tight text-content-primary">
              {user?.firstName ? timeOfDayGreeting(user.firstName) : 'Tinfoil'}
            </h1>
            <p className="mt-2 text-balance text-center text-sm text-content-secondary">
              Type / for tabs or @ for saved prompts.
            </p>
            <div className="mt-6 flex w-full max-w-sm flex-col gap-2">
              {SUGGESTIONS.map((text) => (
                <button
                  type="button"
                  key={text}
                  onClick={() => void submit(text)}
                  className="inline-flex w-full items-center justify-center rounded-lg border border-border-subtle bg-surface-chat-background px-3 py-2.5 text-sm text-content-secondary transition-colors hover:bg-surface-chat hover:text-content-primary"
                >
                  {text}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div
        data-chat-input-area
        className="relative z-10 min-w-0 flex-none px-4 pb-4"
      >
        {/* The conversation fades out where it scrolls under the composer. */}
        {hasMessages && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-full h-8 bg-gradient-to-t from-surface-chat-background to-transparent"
          />
        )}
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
          className="mx-auto max-w-3xl px-1"
        >
          {problem && freeLimit && (
            <FreeLimitCard
              title={limitLifted ? FREE_LIMIT_LIFTED : FREE_DAILY_LIMIT_TITLE}
              message={limitLifted ? undefined : freeDailyLimitMessage(null)}
              countdown={resetCountdown}
              lifted={limitLifted}
              onResume={
                task?.phase === 'interrupted' && !waitingForReset
                  ? () => void command({ kind: 'resume' })
                  : undefined
              }
            />
          )}
          {problem && freePlanLimit && (
            <FreeLimitCard
              title={FREE_PLAN_LIMIT_TITLE}
              message={freePlanLimitMessage(
                task?.code ?? '',
                hasEarlierMessages,
              )}
            />
          )}
          {problem && !freeLimit && !freePlanLimit && !limitAnswered && (
            <ProblemNotice
              message={
                creditsRanOut ? (
                  `${API_CREDITS_RAN_OUT}. ${API_CREDITS_RAN_OUT_SUGGESTION}`
                ) : limitLifted ? (
                  LIMIT_RESET
                ) : creditsNote ? (
                  <>
                    {problem}{' '}
                    {creditsNote.href ? (
                      <a
                        href={creditsNote.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-link underline underline-offset-2"
                      >
                        {creditsNote.text}
                      </a>
                    ) : (
                      creditsNote.text
                    )}
                  </>
                ) : (
                  problem
                )
              }
              action={
                <>
                  {task?.phase === 'interrupted' && !waitingForReset && (
                    <button
                      type="button"
                      className={NOTICE_BUTTON_CLASS_NAME}
                      onClick={() => void command({ kind: 'resume' })}
                    >
                      <TfRefreshTwoArrowsAnimated
                        className="h-3.5 w-3.5"
                        aria-hidden="true"
                      />
                      Resume task
                    </button>
                  )}
                  {offer && (
                    <button
                      type="button"
                      className={NOTICE_BUTTON_CLASS_NAME}
                      onClick={() => setDismissedCredits(null)}
                    >
                      {USE_API_CREDITS}
                    </button>
                  )}
                  {creditsRanOut && (
                    <a
                      href={API_CREDITS_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={NOTICE_BUTTON_CLASS_NAME}
                    >
                      {ADD_API_CREDITS}
                    </a>
                  )}
                  {resetCountdown && <ResetsIn countdown={resetCountdown} />}
                </>
              }
            />
          )}
          {!problem && task?.notice && (
            <p
              role="status"
              className="mb-2 px-3 text-sm text-content-secondary"
            >
              {task.notice}
            </p>
          )}
          {credits?.mode === 'credits' && (
            <p
              role="status"
              className="mb-2 px-3 text-sm text-content-secondary"
            >
              {apiCreditsIndicator(credits.until)}
            </p>
          )}
          {view.askingConsent && (
            <ConsentCard
              onAnswer={(allow) => void command({ kind: 'consent', allow })}
            />
          )}
          {creditsOffer && (
            <CreditsCard
              offer={creditsOffer}
              accepting={acceptingCredits}
              onAnswer={(accept) => {
                if (!accept) {
                  setDismissedCredits(creditsOffer.until)
                  return
                }
                setAcceptingCredits(true)
                // An offer that could not be taken up stays, to try again.
                void acceptCredits().then((accepted) => {
                  setAcceptingCredits(false)
                  if (accepted) setDismissedCredits(creditsOffer.until)
                })
              }}
            />
          )}
          {view.pending && (
            <ReviewCard
              pending={view.pending}
              onReview={(allow) =>
                void command({
                  kind: 'review',
                  executionId: view.pending!.executionId,
                  allow,
                })
              }
            />
          )}
          {task?.timer && (
            <div className="px-3">
              <TimerBanner
                timer={task.timer}
                onCancel={() => void command({ kind: 'cancelTimer' })}
              />
            </div>
          )}
          <MessageQueue
            queue={(task?.queue ?? []).map(({ id, content, attachments }) => ({
              id,
              text: content,
              // The chat service draws an image's thumbnail as a JPEG, which
              // the queue shows when no type is named.
              attachments: attachments?.map((attachment) => ({
                id: attachment.id,
                type: attachment.kind,
                fileName: attachment.fileName,
                thumbnailBase64: attachment.thumbnail,
              })),
            }))}
            onSend={(id) => void command({ kind: 'sendQueued', id })}
            onRemove={(id) => void command({ kind: 'removeQueued', id })}
          />
          {(promptName || missingPrompt) && (
            <button
              type="button"
              disabled={sending}
              aria-label={
                promptName
                  ? `Remove prompt: ${promptName}`
                  : 'Remove unavailable prompt'
              }
              className="max-w-full truncate px-3 text-xs text-content-muted hover:text-content-primary"
              onClick={() => setPromptChoice(null)}
            >
              {promptName ? `Prompt: ${promptName}` : 'Prompt unavailable'} ×
            </button>
          )}
          <div className="mb-2 flex items-center justify-between gap-2 px-3">
            <PrivacyStatus
              view={view}
              onOpen={() => setVerificationOpen(true)}
            />
            {offered && (
              <ModelPicker
                subtle
                models={browserModels(offered)}
                autoLevels={offered.auto.levels}
                selectedModel={turn.model}
                onSelect={setModel}
                reasoningEffort={effort ?? DEFAULT_EFFORT}
                onEffortChange={setEffort}
                autoIntelligence={turn.autoIntelligence ?? offered.auto.default}
                onAutoIntelligenceChange={setAutoLevel}
                isDarkMode={isDarkMode}
              />
            )}
          </div>
          <Composer
            ref={composerRef}
            input={input}
            setInput={setInput}
            onSubmit={() => void submit()}
            enterToNewline={newline ?? false}
            promptPicker={{ items: prompts, onSelect: setPromptChoice }}
            tabPicker={tabs.picker}
            busy={busy}
            onCancel={() => void command({ kind: 'stop' })}
            cancelOnEscape={busy}
            inputRef={inputRef}
            inputMinHeight={
              hasMessages ? INPUT_MIN_HEIGHT : WELCOME_INPUT_MIN_HEIGHT
            }
            hasMessages={hasMessages}
            stacked
            onPaste={(event) => {
              const files = [...event.clipboardData.files]
              if (!files.length) return
              event.preventDefault()
              drafted.add(files)
            }}
            hasAttachedContent={drafted.attachments.some(
              ({ attachment }) => attachment,
            )}
            locked={sending || speech.isRecording || speech.isTranscribing}
            // While recording an empty draft, the textarea is hidden behind
            // the live waveform. Nonempty drafts stay visible above it.
            textareaHidden={Boolean(recordingStream && !input.trim())}
            belowTextarea={
              recordingStream && (
                <RecordingWaveform
                  stream={recordingStream}
                  className="w-full"
                  style={{
                    minHeight: hasMessages
                      ? INPUT_MIN_HEIGHT
                      : WELCOME_INPUT_MIN_HEIGHT,
                  }}
                />
              )
            }
            attachments={
              <>
                {tabs.selected && (
                  <button
                    type="button"
                    className="mb-2 flex max-w-full items-center gap-2 rounded-lg bg-surface-muted px-2 py-1 text-sm text-content-secondary hover:text-content-primary"
                    disabled={sending}
                    onClick={tabs.clear}
                    aria-label={`Remove tab: ${tabs.selected.name}`}
                    title={tabs.selected.detail}
                  >
                    <span className="truncate">Tab: {tabs.selected.name}</span>
                    <span aria-hidden="true">×</span>
                  </button>
                )}
                <DraftAttachments
                  attachments={drafted.attachments}
                  onRemove={drafted.remove}
                />
                <DictationNotice
                  retrying={speech.state.retrying}
                  failed={speech.state.failed}
                  onRetry={() => {
                    setError('')
                    dictation.retry()
                  }}
                  onDiscard={() => {
                    setError('')
                    dictation.discard()
                  }}
                  className="mb-3"
                />
              </>
            }
            status={speech.announcement}
            leadingControls={
              fileGroups.length > 0 && (
                <>
                  <input
                    ref={picker}
                    type="file"
                    accept={acceptOf(fileGroups)}
                    multiple
                    hidden
                    onChange={(event) => {
                      const files = [...(event.target.files ?? [])]
                      event.target.value = ''
                      drafted.add(files)
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => picker.current?.click()}
                    aria-label="Add files"
                    title="Add files"
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-content-secondary transition-colors hover:bg-surface-chat-background hover:text-content-primary"
                  >
                    <TfAttachment className="h-5 w-5" aria-hidden="true" />
                  </button>
                </>
              )
            }
            trailingControls={
              view.session?.features.transcription && (
                <DictationButton
                  status={speech.state.status}
                  onStart={() => void startRecording()}
                  onStop={speech.stop}
                />
              )
            }
          />
        </form>
      </div>
    </div>
  )
}
