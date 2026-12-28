/**
 * Right-side panel that shows what a reply did in the chat's Bunker: what
 * the Bunker is, and each step's command and output or saved file.
 *
 * State ownership sits in `chat-interface.tsx`, as for the artifact sidebar:
 * this component receives the reply's steps and files and renders them.
 */
import { CodeBlock } from '@/components/code-block'
import { cn } from '@/components/ui/utils'
import { HarnessError } from '@/services/harness/sse'
import { logError } from '@/utils/error-handling'
import { formatFileSize } from '@/utils/format-file-size'
import { saveDownload } from '@/utils/save-download'
import {
  TfBoxCheckmark,
  TfBoxX,
  TfBunker,
  TfDocument,
  TfDocumentPlus,
  TfDownload,
  TfGlobeX,
  TfShieldCheck,
  TfWarning,
} from '@tinfoilsh/tinfoil-icons'
import { TfExternalLinkAnimated } from '@tinfoilsh/tinfoil-icons/animated'
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { PiSpinner } from 'react-icons/pi'
import { LoadingDots } from '../loading-dots'
import { BUNKER_PANEL_ID } from './bunker-panel-context'
import { formatRelativeTime } from './chat-list-utils'
import { CONSTANTS } from './constants'
import type {
  LoadOriginalFile,
  PromoteAttachment,
} from './document-text-context'
import { bunkerStepTitle } from './renderers/components/BunkerStepProcess'
import { RightSidebarPanel } from './sidebar-layout'
import type { Attachment, Message, TimelineBunkerStepBlock } from './types'

// Where the panel's footnote sends people to read how Bunkers are secured.
export const BUNKER_SECURITY_URL = 'https://docs.tinfoil.sh/bunkers/security'

// A script or its output taller than this many lines scrolls within its
// block.
const MAX_BLOCK_LINES = 12

const FACTS = [
  { icon: TfBunker, text: 'Isolated from other users' },
  { icon: TfGlobeX, text: 'No internet access' },
  { icon: TfShieldCheck, text: 'Verified before every use' },
]

// Matches the code block above it, which is the card surface in light mode
// and the chat's background in dark mode.
const OUTPUT_BOX_CLASS_NAME =
  'overflow-hidden rounded-lg border border-border-subtle bg-surface-card font-mono text-xs leading-relaxed dark:bg-surface-chat-background'

// What a command printed: stdout, then stderr set apart and labelled, with
// a note of a non-zero exit and of output the Bunker shortened.
function CommandOutput({
  output,
}: {
  output: NonNullable<TimelineBunkerStepBlock['output']>
}) {
  const stdout = output.stdout.replace(/\n+$/, '')
  const stderr = output.stderr.replace(/\n+$/, '')
  const notes = [
    output.exitCode !== 0 && `exit ${output.exitCode}`,
    output.truncated && 'Output was shortened',
  ].filter((note): note is string => !!note)

  return (
    <div className={OUTPUT_BOX_CLASS_NAME}>
      <div
        tabIndex={0}
        role="region"
        aria-label="Output"
        className="overflow-auto overscroll-contain px-3 py-2.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        style={{ maxHeight: `calc(${MAX_BLOCK_LINES * 1.625}em + 1.25rem)` }}
      >
        {!stdout && !stderr ? (
          <p className="font-aeonik italic text-content-muted">No output</p>
        ) : (
          <>
            {stdout && (
              <pre className="whitespace-pre font-mono text-xs text-content-primary">
                {stdout}
              </pre>
            )}
            {stderr && (
              <div
                className={cn(
                  'w-max min-w-full border-l-2 border-content-muted/40 pl-2.5',
                  stdout && 'mt-2.5',
                )}
              >
                <span className="font-aeonik text-[11px] font-medium uppercase tracking-wide text-content-muted">
                  stderr
                </span>
                <pre className="whitespace-pre font-mono text-xs text-content-secondary">
                  {stderr}
                </pre>
              </div>
            )}
          </>
        )}
      </div>
      {notes.length > 0 && (
        <div className="flex items-center gap-3 border-t border-border-subtle px-3 py-1.5 font-aeonik text-xs text-content-muted">
          {notes.map((note) => (
            <span key={note}>{note}</span>
          ))}
        </div>
      )}
    </div>
  )
}

// The file an export saved, with its download and optional project promotion.
function SavedFile({
  saved,
  attachment,
  loadOriginal,
  onPromoteToProject,
}: {
  saved: NonNullable<TimelineBunkerStepBlock['saved']>
  attachment?: Attachment
  loadOriginal?: LoadOriginalFile
  onPromoteToProject?: PromoteAttachment
}) {
  const [status, setStatus] = useState<'idle' | 'loading' | 'failed'>('idle')
  const [promoteState, setPromoteState] = useState<
    | { status: 'idle' | 'loading' | 'saved' }
    | { status: 'failed'; message: string }
  >({ status: 'idle' })
  const canDownload = !!attachment?.hasOriginal && !!loadOriginal
  const canPromote = !!attachment && !!onPromoteToProject
  const download = async () => {
    if (!attachment || !loadOriginal || status === 'loading') return
    setStatus('loading')
    try {
      const file = await loadOriginal(attachment)
      saveDownload(
        new Blob([file], {
          type: attachment.originalMimeType ?? attachment.mimeType,
        }),
        attachment.originalFileName ?? attachment.fileName,
      )
      setStatus('idle')
    } catch (error) {
      logError('Failed to download a Bunker file', error, {
        component: 'BunkerPanel',
        action: 'download',
      })
      setStatus('failed')
    }
  }
  const promote = async () => {
    if (
      !attachment ||
      !onPromoteToProject ||
      promoteState.status === 'loading' ||
      promoteState.status === 'saved'
    )
      return
    setPromoteState({ status: 'loading' })
    try {
      await onPromoteToProject(attachment)
      setPromoteState({ status: 'saved' })
    } catch (error) {
      logError('Failed to add a Bunker file to project files', error, {
        component: 'BunkerPanel',
        action: 'promote',
      })
      setPromoteState({
        status: 'failed',
        message:
          error instanceof HarnessError
            ? error.message
            : 'Could not add the file to project files.',
      })
    }
  }
  return (
    <div>
      <div className="flex items-center gap-3 rounded-lg border border-border-subtle bg-surface-chat-background px-3 py-2.5">
        <TfDocument
          className="h-4 w-4 shrink-0 text-content-muted"
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1 text-sm text-content-primary">
          <span className="block truncate">Saved {saved.fileName}</span>
          {saved.size !== undefined && (
            <span className="block text-xs text-content-muted">
              {formatFileSize(saved.size)}
            </span>
          )}
        </span>
        {canPromote && (
          <button
            type="button"
            onClick={() => void promote()}
            disabled={
              promoteState.status === 'loading' ||
              promoteState.status === 'saved'
            }
            aria-label={
              promoteState.status === 'saved'
                ? `Added ${saved.fileName} to project files`
                : `Add ${saved.fileName} to project files`
            }
            title={
              promoteState.status === 'saved'
                ? 'Added to project files'
                : 'Add to project files'
            }
            aria-busy={promoteState.status === 'loading' || undefined}
            className={cn(
              'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-surface-chat',
              promoteState.status === 'saved'
                ? 'text-highlight'
                : 'text-content-secondary hover:text-content-primary',
            )}
          >
            {promoteState.status === 'loading' ? (
              <PiSpinner className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : promoteState.status === 'saved' ? (
              <TfBoxCheckmark className="h-4 w-4" aria-hidden="true" />
            ) : (
              <TfDocumentPlus className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        )}
        {canDownload && (
          <button
            type="button"
            onClick={() => void download()}
            aria-label={`Download ${saved.fileName}`}
            aria-busy={status === 'loading' || undefined}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-content-secondary transition-colors hover:bg-surface-chat hover:text-content-primary"
          >
            {status === 'loading' ? (
              <PiSpinner className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <TfDownload className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        )}
      </div>
      {status === 'failed' && (
        <p role="alert" className="mt-1.5 text-xs text-content-muted">
          The file could not be downloaded.
        </p>
      )}
      {promoteState.status === 'failed' && (
        <p role="alert" className="mt-1.5 text-xs text-content-muted">
          {promoteState.message}
        </p>
      )}
    </div>
  )
}

function ViewedImageRow({
  viewed,
}: {
  viewed: NonNullable<TimelineBunkerStepBlock['viewed']>
}) {
  const details: string[] = []
  if (viewed.width !== undefined && viewed.height !== undefined)
    details.push(`${viewed.width}×${viewed.height}`)
  else if (viewed.tiles !== undefined && viewed.tiles > 1)
    details.push(`${viewed.tiles} tiles`)
  if (viewed.size !== undefined) details.push(formatFileSize(viewed.size))
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border-subtle bg-surface-chat-background px-3 py-2.5">
      <TfDocument
        className="h-4 w-4 shrink-0 text-content-muted"
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1 text-sm text-content-primary">
        <span className="block truncate">Inspected {viewed.fileName}</span>
        {details.length > 0 && (
          <span className="block text-xs text-content-muted">
            {details.join(' · ')}
          </span>
        )}
      </span>
    </div>
  )
}

function PublishedArtifactRow({
  published,
}: {
  published: NonNullable<TimelineBunkerStepBlock['published']>
}) {
  const details = [published.kind]
  if (published.size !== undefined) details.push(formatFileSize(published.size))
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border-subtle bg-surface-chat-background px-3 py-2.5">
      <TfDocument
        className="h-4 w-4 shrink-0 text-content-muted"
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1 text-sm text-content-primary">
        <span className="block truncate">Published {published.title}</span>
        <span className="block text-xs text-content-muted">
          {details.join(' · ')}
        </span>
      </span>
    </div>
  )
}

function StepOutcome({ children }: { children: ReactNode }) {
  return <div className="mt-3">{children}</div>
}

function PanelStep({
  step,
  index,
  isDarkMode,
  attachments,
  loadOriginal,
  onPromoteToProject,
}: {
  step: TimelineBunkerStepBlock
  index: number
  isDarkMode: boolean
  attachments?: Attachment[]
  loadOriginal?: LoadOriginalFile
  onPromoteToProject?: PromoteAttachment
}) {
  return (
    <li data-bunker-step={step.id} className="scroll-mt-2 px-5 py-5">
      <div className="flex items-baseline gap-2.5">
        <span
          className="w-4 shrink-0 text-right text-xs tabular-nums text-content-muted"
          aria-hidden="true"
        >
          {index + 1}
        </span>
        <h3
          tabIndex={-1}
          className="min-w-0 text-sm font-medium text-content-primary outline-none"
        >
          {step.summary ?? bunkerStepTitle(step)}
        </h3>
      </div>
      <div className="pl-[1.625rem]">
        {step.tool === 'remote_bash' && step.script !== undefined && (
          // The script reads at the size and in the font of its output.
          <div
            className="mt-3 [&>div]:my-0 [&_code]:!font-mono [&_pre]:!max-h-[var(--bunker-block-height)] [&_pre]:!overflow-auto [&_pre]:overscroll-contain [&_pre]:!font-mono"
            style={
              {
                '--chat-text-scale': 6 / 7,
                // The code block's lines are 1.5em tall, with 1rem padding.
                '--bunker-block-height': `calc(${MAX_BLOCK_LINES * 1.5}em + 2rem)`,
              } as CSSProperties
            }
          >
            <CodeBlock
              code={step.script}
              language="bash"
              isDarkMode={isDarkMode}
            />
          </div>
        )}
        {step.output && (
          <StepOutcome>
            <CommandOutput output={step.output} />
          </StepOutcome>
        )}
        {step.saved && (
          <StepOutcome>
            <SavedFile
              saved={step.saved}
              attachment={attachments?.find(
                ({ id }) => id === step.saved?.attachmentId,
              )}
              loadOriginal={loadOriginal}
              onPromoteToProject={onPromoteToProject}
            />
          </StepOutcome>
        )}
        {step.viewed && (
          <StepOutcome>
            <ViewedImageRow viewed={step.viewed} />
          </StepOutcome>
        )}
        {step.published && (
          <StepOutcome>
            <PublishedArtifactRow published={step.published} />
          </StepOutcome>
        )}
        {step.status === 'running' && (
          <StepOutcome>
            <div
              role="status"
              className={cn(
                OUTPUT_BOX_CLASS_NAME,
                'flex items-center px-3 py-2',
              )}
            >
              <LoadingDots size="small" />
              <span className="ml-2 font-aeonik text-content-muted">
                Running
              </span>
            </div>
          </StepOutcome>
        )}
        {step.status === 'failed' && (
          <StepOutcome>
            <p className="flex items-start gap-1.5 text-sm text-destructive/80">
              <TfWarning
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              {bunkerStepTitle(step)}
            </p>
          </StepOutcome>
        )}
        {step.status === 'stopped' && (
          <StepOutcome>
            <p className="text-sm text-content-muted">Stopped</p>
          </StepOutcome>
        )}
      </div>
    </li>
  )
}

type BunkerPanelProps = {
  isOpen: boolean
  onClose: () => void
  // The reply's Bunker steps, in order.
  steps: TimelineBunkerStepBlock[]
  // The reply's files, which the steps' exports saved.
  attachments?: Attachment[]
  // The step the panel was opened at, which it scrolls to and focuses each
  // time `focusRequest` changes.
  focusStepId: string | null
  focusRequest: number
  isDarkMode: boolean
  isMobile: boolean
  loadOriginal?: LoadOriginalFile
  onPromoteToProject?: PromoteAttachment
}

export function BunkerPanel({
  isOpen,
  onClose,
  steps,
  attachments,
  focusStepId,
  focusRequest,
  isDarkMode,
  isMobile,
  loadOriginal,
  onPromoteToProject,
}: BunkerPanelProps) {
  const titleId = useId()
  const scrollRef = useRef<HTMLDivElement>(null)
  // What had focus when the panel was opened, which gets it back on close.
  const openerRef = useRef<HTMLElement | null>(null)
  // When the harness last verified the Bunker, as any step reports it.
  const verifiedAt = steps.reduce<number | undefined>(
    (latest, { verifiedAt: at }) =>
      at !== undefined && (latest === undefined || at > latest) ? at : latest,
    undefined,
  )

  useEffect(() => {
    if (!isOpen || !focusStepId) return
    const step = scrollRef.current?.querySelector<HTMLElement>(
      `[data-bunker-step="${CSS.escape(focusStepId)}"]`,
    )
    if (!step) return
    // At the first step the panel opens at its top, where it says what the
    // Bunker is.
    if (step.previousElementSibling) step.scrollIntoView?.({ block: 'start' })
    else scrollRef.current?.scrollTo?.({ top: 0 })
    const active = document.activeElement
    if (
      active instanceof HTMLElement &&
      !scrollRef.current?.parentElement?.contains(active)
    )
      openerRef.current = active
    step.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true })
    // Only a new request moves to the step, not every streamed update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, focusRequest])

  // On close, focus left in the panel goes back to what opened it.
  useEffect(() => {
    if (isOpen) return
    const opener = openerRef.current
    openerRef.current = null
    const active = document.activeElement
    if (
      opener?.isConnected &&
      (!active ||
        active === document.body ||
        scrollRef.current?.parentElement?.contains(active))
    )
      opener.focus()
  }, [isOpen])

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    onClose()
  }

  return (
    <>
      <RightSidebarPanel
        id={BUNKER_PANEL_ID}
        role="region"
        aria-labelledby={titleId}
        isOpen={isOpen}
        onKeyDown={handleKeyDown}
        className="overflow-hidden font-aeonik"
        style={{
          width: isMobile
            ? CONSTANTS.MOBILE_SIDEBAR_WIDTH
            : CONSTANTS.BUNKER_PANEL_WIDTH_PX,
          maxWidth: `${CONSTANTS.BUNKER_PANEL_WIDTH_PX}px`,
        }}
      >
        <div className="flex flex-shrink-0 items-center justify-between border-b border-border-subtle px-4 py-2.5">
          <div className="flex items-center gap-2 text-content-primary">
            <TfBunker className="h-5 w-5" aria-hidden="true" />
            <h2 id={titleId} className="text-sm font-medium">
              Tinfoil Bunker
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-transparent p-2 text-content-secondary transition-colors hover:bg-surface-chat"
            aria-label="Close Tinfoil Bunker"
          >
            <TfBoxX className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
          <section className="px-5 pb-3 pt-4">
            <p className="text-sm text-content-primary">
              A private computer for this chat. Isolated, secure.
            </p>
            <ul className="mt-1.5 space-y-0.5">
              {FACTS.map(({ icon: Icon, text }) => (
                <li
                  key={text}
                  className="flex items-center gap-1.5 text-xs text-content-secondary"
                >
                  <Icon
                    className="h-3.5 w-3.5 shrink-0 text-content-muted"
                    aria-hidden="true"
                  />
                  {text}
                </li>
              ))}
            </ul>
            <p className="mt-2.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-content-muted">
              <a
                href={BUNKER_SECURITY_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 underline-offset-2 transition-colors hover:text-content-secondary hover:underline"
              >
                Read more about how Tinfoil Bunkers are secured
                <TfExternalLinkAnimated
                  className="h-3 w-3 shrink-0"
                  aria-hidden="true"
                />
              </a>
              {verifiedAt !== undefined && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    Verified{' '}
                    <time dateTime={new Date(verifiedAt).toISOString()}>
                      {formatRelativeTime(new Date(verifiedAt))}
                    </time>
                  </span>
                </>
              )}
            </p>
          </section>

          <ol className="divide-y divide-border-subtle border-t border-border-subtle">
            {steps.map((step, index) => (
              <PanelStep
                key={step.id}
                step={step}
                index={index}
                isDarkMode={isDarkMode}
                attachments={attachments}
                loadOriginal={loadOriginal}
                onPromoteToProject={onPromoteToProject}
              />
            ))}
          </ol>
        </div>
      </RightSidebarPanel>

      {isOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50 md:hidden"
          onClick={onClose}
        />
      )}
    </>
  )
}

type OpenedBunkerPanel = {
  chatId: string
  stepId: string
  // Counts each opening, so opening at the same step again moves to it.
  request: number
}

// The open chat's Bunker panel: which reply it shows, at which step, and
// the context its steps open it through. It shows a reply of the open chat
// only, so it closes when another chat opens.
export function useBunkerPanelState(
  chatId: string,
  messages: readonly Message[],
  onOpen: () => void,
) {
  const [opened, setOpened] = useState<OpenedBunkerPanel | null>(null)
  // Another chat closes the panel, so coming back does not reopen it.
  if (opened && opened.chatId !== chatId) setOpened(null)
  const shown = opened?.chatId === chatId ? opened : null
  const message = shown
    ? messages.find((candidate) =>
        candidate.timeline?.some((block) => block.id === shown.stepId),
      )
    : undefined
  const steps = useMemo(
    () =>
      (message?.timeline ?? []).filter(
        (block): block is TimelineBunkerStepBlock =>
          block.type === 'bunker_step',
      ),
    [message?.timeline],
  )
  const isOpen = steps.length > 0
  const onOpenRef = useRef(onOpen)
  onOpenRef.current = onOpen
  const close = useCallback(() => setOpened(null), [])
  const open = useCallback(
    (stepId: string) => {
      onOpenRef.current()
      setOpened((previous) => ({
        chatId,
        stepId,
        request: (previous?.request ?? 0) + 1,
      }))
    },
    [chatId],
  )
  const context = useMemo(
    () => ({
      open,
      shownStepIds: new Set(steps.map(({ id }) => id)),
    }),
    [open, steps],
  )
  return {
    isOpen,
    close,
    context,
    steps,
    attachments: message?.attachments,
    focusStepId: shown?.stepId ?? null,
    focusRequest: shown?.request ?? 0,
  }
}
