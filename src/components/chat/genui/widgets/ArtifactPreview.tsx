/**
 * ArtifactPreview widget.
 *
 * Renders a compact inline summary card in the chat. Clicking "Open preview"
 * dispatches `OPEN_ARTIFACT_PREVIEW_EVENT` on `window` with an
 * `ArtifactPreviewSidebarDetail`. `chat-interface.tsx` listens for the event
 * and shows the full artifact in a right-side slide-over via
 * `ArtifactPreviewPanel`.
 *
 * Supported source types: `url`, `html`, `markdown`, `svg`, `mermaid`,
 * `code`. The card of an `svg` or `mermaid` artifact shows its picture.
 */
import { CONSTANTS } from '@/components/chat/constants'
import { artifactMarkdownComponents } from '@/components/chat/renderers/components/markdown-components'
import { MessageContent } from '@/components/chat/renderers/components/MessageContent'
import { CodeBlock } from '@/components/code-block'
import CopyButton from '@/components/copy-button'
import { MermaidDiagram } from '@/components/preview/mermaid-diagram'
import { MermaidPreview } from '@/components/preview/mermaid-preview'
import {
  SandboxUnavailable,
  useSandboxRunner,
  type SandboxRun,
} from '@/components/preview/sandbox-frame'
import { SvgPreview } from '@/components/preview/svg-preview'
import { usePreviewInstanceId } from '@/components/preview/use-preview-messages'
import { useOptionalProject } from '@/components/project/project-context'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardTitle,
} from '@/components/ui/card'
import { cn } from '@/components/ui/utils'
import { DEFAULT_CHAT_TITLE } from '@/constants/chat'
import { getArtifact } from '@/services/harness/artifacts'
import { drawingKey } from '@/services/harness/followed-artifacts'
import type { PromoteProjectDocumentSource } from '@/services/harness/projects'
import { PROJECT_DOCUMENT_PROMOTE_FEATURE } from '@/services/harness/protocol'
import { useSessionFeature } from '@/services/harness/provider'
import type { HarnessAPI } from '@/services/harness/runtime'
import { HarnessError } from '@/services/harness/sse'
import { logError, logWarning } from '@/utils/error-handling'
import { sanitizeUrl } from '@braintree/sanitize-url'
import {
  TfBoxCheckmark,
  TfDocumentPlus,
  TfDownload,
  TfEye,
  type IconType,
} from '@tinfoilsh/tinfoil-icons'
import {
  TfCode2Animated,
  TfExternalLinkAnimated,
} from '@tinfoilsh/tinfoil-icons/animated'
import { FileText } from 'lucide-react'
import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { PiSpinner } from 'react-icons/pi'
import { ArtifactVersionsContext } from '../artifact-versions-context'
import { defineGenUIWidget } from '../types'
import type { RenderArtifactPreviewArgs } from '../widget-args'

export const OPEN_ARTIFACT_PREVIEW_EVENT = 'openArtifactPreviewSidebar'

export const LATEST_VERSION_FAILED = "Couldn't load the latest version."
// What a card whose artifact changed since it was drawn says of where.
const UPDATED_LATER_IN_CHAT = 'Updated later in this chat'
const editedIn = (chatTitle: string) => `Edited in “${chatTitle}”`

export type ArtifactSource = RenderArtifactPreviewArgs['source']

export interface ArtifactPreviewSidebarDetail {
  title?: string
  description?: string
  source: ArtifactSource
  footer?: string
}

// What a card or list opens in the sidebar: the version it drew, and, when
// the artifact changed since, the artifact whose latest version the sidebar
// shows in its place.
export interface OpenedArtifactPreview {
  artifact: ArtifactPreviewSidebarDetail
  latestArtifactId?: string
  promoteSource?: PromoteProjectDocumentSource
}

export interface ArtifactPreviewSidebarEventDetail extends OpenedArtifactPreview {
  action: 'open' | 'toggle'
  toolCallId?: string
}

export function openArtifactPreviewSidebar(
  detail: ArtifactPreviewSidebarDetail,
  action: ArtifactPreviewSidebarEventDetail['action'] = 'toggle',
  toolCallId?: string,
  latestArtifactId?: string,
  promoteSource?: PromoteProjectDocumentSource,
): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(
    new CustomEvent<ArtifactPreviewSidebarEventDetail>(
      OPEN_ARTIFACT_PREVIEW_EVENT,
      {
        detail: {
          artifact: detail,
          action,
          toolCallId,
          ...(latestArtifactId ? { latestArtifactId } : {}),
          ...(promoteSource ? { promoteSource } : {}),
        },
      },
    ),
  )
}

/**
 * Structural equality check used by the sidebar listener to decide whether
 * an incoming `OPEN_ARTIFACT_PREVIEW_EVENT` is for the artifact that is
 * already showing (in which case the sidebar toggles closed).
 */
export function artifactDetailsEqual(
  a: ArtifactPreviewSidebarDetail,
  b: ArtifactPreviewSidebarDetail,
): boolean {
  if (a.title !== b.title) return false
  if (a.description !== b.description) return false
  if (a.footer !== b.footer) return false
  if (a.source.type !== b.source.type) return false
  return sourceToCopyString(a.source) === sourceToCopyString(b.source)
}

// Whether what a card or list opens is what the sidebar shows: the same
// call's version, followed to the same artifact's latest version or not. A
// card that follows its artifact is told from one that shows its own
// version, so the toggle closes only the card the sidebar highlights.
export function artifactPreviewTargetsEqual(
  current: OpenedArtifactPreview,
  currentToolCallId: string | null,
  incoming: OpenedArtifactPreview,
  incomingToolCallId?: string,
): boolean {
  if (current.latestArtifactId !== incoming.latestArtifactId) return false
  if (currentToolCallId && incomingToolCallId) {
    return (
      currentToolCallId === incomingToolCallId &&
      artifactDetailsEqual(current.artifact, incoming.artifact)
    )
  }
  return artifactDetailsEqual(current.artifact, incoming.artifact)
}

/**
 * Restrict URL artifacts to HTTPS so a model-supplied `http://` link can't
 * downgrade an otherwise-secure preview pane (mixed content would also be
 * blocked by the browser, but failing fast in code is cleaner than relying
 * on that behavior). `sanitizeUrl` already strips `javascript:` and other
 * dangerous schemes; this layer adds the transport requirement.
 */
function safeArtifactUrl(rawUrl: string): string {
  const sanitized = sanitizeUrl(rawUrl)
  try {
    const parsed = new URL(sanitized)
    if (parsed.protocol === 'https:') return sanitized
  } catch {
    // Not parseable — fall through to about:blank
  }
  return 'about:blank'
}

// What an artifact with a source of a type is called. One of a type this
// client does not know is an artifact like any other.
export function artifactSourceLabel(type: string): string {
  switch (type) {
    case 'url':
      return 'Hosted preview'
    case 'html':
      return 'HTML artifact'
    case 'markdown':
      return 'Markdown artifact'
    case 'svg':
      return 'SVG image'
    case 'mermaid':
      return 'Mermaid diagram'
    case 'code':
      return 'Code file'
    default:
      return 'Artifact'
  }
}

const SOURCE_TYPES: ReadonlySet<string> = new Set<ArtifactSource['type']>([
  'url',
  'html',
  'markdown',
  'svg',
  'mermaid',
  'code',
])

// Whether the card in the chat shows the artifact's picture.
function isPicture(
  source: ArtifactSource,
): source is Extract<ArtifactSource, { type: 'svg' }> {
  return source.type === 'svg'
}

function getSourceLabel(source: ArtifactSource): string {
  return artifactSourceLabel(source.type)
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The artifact a `render_artifact_preview` call drew, read from the call's
 * arguments as a chat's timeline holds them, which is what the inline card
 * opens in the sidebar. Arguments the sidebar cannot draw, as those of a
 * source type a later chat service adds, give none.
 */
export function artifactPreviewFromArguments(
  args: string,
): ArtifactPreviewSidebarDetail | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(args)
  } catch {
    return null
  }
  if (!isRecord(parsed) || !isRecord(parsed.source)) return null
  if (
    [parsed.title, parsed.description, parsed.footer].some(
      (value) => value !== undefined && typeof value !== 'string',
    )
  )
    return null
  const { type, language, filename } = parsed.source
  if (
    typeof type !== 'string' ||
    !SOURCE_TYPES.has(type) ||
    typeof parsed.source[type] !== 'string'
  )
    return null
  if (
    type === 'code' &&
    (typeof language !== 'string' ||
      (filename !== undefined && typeof filename !== 'string'))
  )
    return null
  const { title, description, source, footer } =
    parsed as unknown as RenderArtifactPreviewArgs
  return { title, description, source, footer }
}

// An artifact's latest version, as the sidebar draws it, or nothing when
// the sidebar cannot draw it.
export async function loadLatestArtifact(
  api: HarnessAPI,
  artifactId: string,
  signal?: AbortSignal,
): Promise<ArtifactPreviewSidebarDetail | null> {
  const opened = await getArtifact(api, { artifactId }, signal)
  return artifactPreviewFromArguments(opened.arguments)
}

function sourceToCopyString(source: ArtifactSource): string {
  switch (source.type) {
    case 'url':
      return source.url
    case 'html':
      return source.html
    case 'markdown':
      return source.markdown
    case 'svg':
      return source.svg
    case 'mermaid':
      return source.mermaid
    case 'code':
      return source.code
  }
}

const safeFilename = (name: string) =>
  name.trim().replace(/[^\w.-]+/g, '-') || 'artifact'

function sourceToDownload(
  source: ArtifactSource,
  title: string | undefined,
): { content: string; mimeType: string; filename: string } {
  const base = safeFilename(title ?? 'artifact')
  switch (source.type) {
    case 'url':
      return {
        content: source.url,
        mimeType: 'text/plain;charset=utf-8',
        filename: `${base}.url.txt`,
      }
    case 'html':
      return {
        content: source.html,
        mimeType: 'text/html;charset=utf-8',
        filename: `${base}.html`,
      }
    case 'markdown':
      return {
        content: source.markdown,
        mimeType: 'text/markdown;charset=utf-8',
        filename: `${base}.md`,
      }
    case 'svg':
      return {
        content: source.svg,
        mimeType: 'image/svg+xml;charset=utf-8',
        filename: `${base}.svg`,
      }
    case 'mermaid':
      return {
        content: source.mermaid,
        mimeType: 'text/plain;charset=utf-8',
        filename: `${base}.mmd`,
      }
    case 'code':
      return {
        content: source.code,
        mimeType: 'text/plain;charset=utf-8',
        filename: source.filename
          ? safeFilename(source.filename)
          : `${base}.txt`,
      }
  }
}

function downloadArtifact(
  source: ArtifactSource,
  title: string | undefined,
): void {
  if (typeof window === 'undefined') return
  const { content, mimeType, filename } = sourceToDownload(source, title)
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

type ViewMode = 'preview' | 'source'
type ArtifactPreviewPanelLayout = 'card' | 'sidebar'

// Whether focus is in a field the user types in, such as the composer.
function isTypingIn(element: Element | null): boolean {
  return (
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLInputElement ||
    (element instanceof HTMLElement && element.isContentEditable)
  )
}

function FocusableIframe({
  title,
  src,
  run = null,
  className,
  shouldAutoFocus,
}: {
  title: string
  src: string
  /** When set, the frame is the sandbox runner and receives this run. */
  run?: SandboxRun | null
  className: string
  shouldAutoFocus: boolean
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const sandbox = useSandboxRunner(iframeRef, run)

  // A preview that opens on its own as a reply streams, or that the pointer
  // passes over, leaves focus in the field the user types in.
  const focusIframe = useCallback(() => {
    if (isTypingIn(document.activeElement)) return
    iframeRef.current?.contentWindow?.focus()
  }, [])

  useEffect(() => {
    if (!shouldAutoFocus) return
    focusIframe()
  }, [focusIframe, shouldAutoFocus, src, run])

  if (run && sandbox.failed) return <SandboxUnavailable />

  return (
    <iframe
      ref={iframeRef}
      title={title}
      src={run ? sandbox.src : src}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      className={className}
      onLoad={shouldAutoFocus ? focusIframe : undefined}
      onMouseEnter={shouldAutoFocus ? focusIframe : undefined}
    />
  )
}

function HtmlArtifactFrame({
  title,
  html,
  className,
  shouldAutoFocus,
}: {
  title: string
  html: string
  className: string
  shouldAutoFocus: boolean
}) {
  const instanceId = usePreviewInstanceId(html)
  const run = useMemo<SandboxRun>(
    () => ({ type: 'tinfoil-sandbox-run', kind: 'artifact', instanceId, html }),
    [html, instanceId],
  )
  return (
    <FocusableIframe
      title={title}
      src=""
      run={run}
      className={className}
      shouldAutoFocus={shouldAutoFocus}
    />
  )
}

function Preview({
  source,
  title,
  className,
  isDarkMode,
  shouldAutoFocusIframe = false,
}: {
  source: ArtifactSource
  title?: string
  className?: string
  isDarkMode: boolean
  shouldAutoFocusIframe?: boolean
}) {
  switch (source.type) {
    case 'url':
      return (
        <FocusableIframe
          title={title ?? 'Artifact preview'}
          src={safeArtifactUrl(source.url)}
          className={
            className ?? 'h-[420px] w-full rounded-md border-0 bg-white'
          }
          shouldAutoFocus={shouldAutoFocusIframe}
        />
      )
    case 'html':
      // Model-authored HTML runs on the unverified sandbox origin.
      return (
        <HtmlArtifactFrame
          title={title ?? 'Artifact preview'}
          html={source.html}
          className={
            className ?? 'h-[420px] w-full rounded-md border-0 bg-white'
          }
          shouldAutoFocus={shouldAutoFocusIframe}
        />
      )
    case 'markdown':
      // Rendered like a chat reply, with the same plugins and elements.
      return (
        <div className={className ?? MARKDOWN_PREVIEW_CLASS_NAME}>
          <MessageContent
            content={source.markdown}
            isDarkMode={isDarkMode}
            components={artifactMarkdownComponents}
          />
        </div>
      )
    case 'svg':
      // Drawn as an image, which runs no script and loads nothing.
      return (
        <SvgPreview
          code={source.svg}
          className={className ?? SVG_PREVIEW_CLASS_NAME}
          imageClassName="h-auto w-full"
        />
      )
    case 'mermaid':
      return (
        <MermaidPreview
          code={source.mermaid}
          isDarkMode={isDarkMode}
          className={className}
        />
      )
    case 'code':
      return (
        <div className={className}>
          <CodeBlock
            code={source.code}
            language={source.language}
            isDarkMode={isDarkMode}
          />
        </div>
      )
  }
}

// The colors a chat reply's markdown takes, in light and dark mode alike.
const MARKDOWN_PREVIEW_CLASS_NAME =
  'prose prose-sm max-w-none text-content-primary prose-headings:text-content-primary prose-strong:text-content-primary prose-code:text-content-primary prose-a:text-link prose-pre:bg-transparent prose-pre:p-0'

// Pictures are drawn on white, as most are drawn to be seen.
const SVG_PREVIEW_CLASS_NAME =
  'flex w-full items-center justify-center rounded-md bg-white p-3'

function getSidebarPreviewClassName(source: ArtifactSource): string {
  switch (source.type) {
    case 'url':
    case 'html':
      return 'h-full w-full border-0 bg-white'
    case 'markdown':
      return cn(MARKDOWN_PREVIEW_CLASS_NAME, 'h-full overflow-auto px-4 py-3')
    case 'svg':
      return 'flex h-full w-full items-start justify-center overflow-auto bg-white p-4'
    case 'mermaid':
      return 'h-full w-full overflow-auto p-4'
    case 'code':
      return 'h-full w-full overflow-auto px-4'
  }
}

const VIEW_TABS: { mode: ViewMode; label: string; icon: IconType }[] = [
  { mode: 'preview', label: 'Preview', icon: TfEye },
  { mode: 'source', label: 'Source', icon: TfCode2Animated },
]

interface ArtifactView {
  source: ArtifactSource
  mode: ViewMode
}

function initialView(source: ArtifactSource): ArtifactView {
  return { source, mode: 'preview' }
}

interface ArtifactPreviewPanelProps extends ArtifactPreviewSidebarDetail {
  isDarkMode?: boolean
  className?: string
  layout?: ArtifactPreviewPanelLayout
  onPromoteToProject?: () => Promise<void>
}

/**
 * Full artifact panel. Shared between the sidebar body (`layout="sidebar"`)
 * and any future inline full-height embedding (`layout="card"`).
 */
export function ArtifactPreviewPanel({
  title,
  description,
  source,
  footer,
  isDarkMode = true,
  className,
  layout = 'card',
  onPromoteToProject,
}: ArtifactPreviewPanelProps) {
  // The view is tied to the artifact it was chosen for and derived during
  // render, so a new artifact never renders a frame with the previous view.
  const [view, setView] = useState<ArtifactView>(() => initialView(source))
  const currentView = view.source === source ? view : initialView(source)
  const { mode } = currentView
  const [promoteState, setPromoteState] = useState<{
    source: ArtifactSource
    status: 'idle' | 'loading' | 'saved' | 'failed'
    message?: string
  }>({ source, status: 'idle' })
  const currentPromote =
    promoteState.source === source
      ? promoteState
      : { source, status: 'idle' as const }
  const isSidebarLayout = layout === 'sidebar'
  const copyText = sourceToCopyString(source)
  const tabsId = useId()
  const panelId = `${tabsId}-panel`
  const tabId = (tabMode: ViewMode) => `${tabsId}-${tabMode}-tab`
  const canPromote = Boolean(onPromoteToProject) && source.type !== 'url'

  const handlePromote = async () => {
    if (!onPromoteToProject || currentPromote.status === 'loading') return
    setPromoteState({ source, status: 'loading' })
    try {
      await onPromoteToProject()
      setPromoteState({ source, status: 'saved' })
    } catch (cause) {
      logError('Failed to add artifact to project files', cause, {
        component: 'ArtifactPreviewPanel',
        action: 'promote',
      })
      setPromoteState({
        source,
        status: 'failed',
        message:
          cause instanceof HarnessError
            ? cause.message
            : 'Could not add artifact to project files.',
      })
    }
  }

  return (
    <Card
      className={cn(
        'overflow-hidden',
        isSidebarLayout
          ? 'flex h-full min-h-0 flex-col rounded-none border-0 shadow-none'
          : 'my-3',
        className,
      )}
    >
      <div className="border-b border-border-subtle bg-surface-chat-background px-4 py-3">
        <p className="text-xs font-medium uppercase tracking-wide text-content-muted">
          {getSourceLabel(source)}
        </p>
        {title && <CardTitle className="mt-1 text-base">{title}</CardTitle>}
        {description && (
          <CardDescription className="mt-1">{description}</CardDescription>
        )}
        <div className="mt-3 flex items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Artifact view"
            className="flex rounded-lg border border-border-subtle p-0.5"
          >
            {VIEW_TABS.map((tab) => (
              <button
                key={tab.mode}
                id={tabId(tab.mode)}
                type="button"
                role="tab"
                aria-selected={mode === tab.mode}
                aria-controls={panelId}
                onClick={() => setView({ ...currentView, mode: tab.mode })}
                className={cn(
                  'flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  mode === tab.mode
                    ? 'bg-surface-chat text-content-primary'
                    : 'text-content-muted hover:text-content-primary',
                )}
              >
                <tab.icon className="h-3.5 w-3.5" aria-hidden="true" />
                {tab.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            {source.type === 'url' && (
              <a
                href={safeArtifactUrl(source.url)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex h-6 items-center gap-1 rounded px-2 text-xs text-content-muted hover:bg-surface-card hover:text-content-primary"
              >
                <TfExternalLinkAnimated className="h-3.5 w-3.5" />
                <span>Open</span>
              </a>
            )}
            {canPromote && (
              <button
                type="button"
                onClick={() => void handlePromote()}
                disabled={currentPromote.status === 'loading'}
                aria-busy={currentPromote.status === 'loading' || undefined}
                title={
                  currentPromote.status === 'saved'
                    ? 'Added to project files'
                    : 'Add to project files'
                }
                aria-label={
                  currentPromote.status === 'saved'
                    ? 'Added to project files'
                    : 'Add to project files'
                }
                className={cn(
                  'flex h-6 items-center gap-1 rounded px-2 text-xs transition-colors hover:bg-surface-card disabled:opacity-60',
                  currentPromote.status === 'saved'
                    ? 'text-highlight'
                    : 'text-content-muted hover:text-content-primary',
                )}
              >
                {currentPromote.status === 'loading' ? (
                  <PiSpinner
                    className="h-3.5 w-3.5 animate-spin"
                    aria-hidden="true"
                  />
                ) : currentPromote.status === 'saved' ? (
                  <TfBoxCheckmark className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <TfDocumentPlus className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {currentPromote.status === 'saved'
                    ? 'Added'
                    : 'Add to project'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => downloadArtifact(source, title)}
              title="Download"
              className="flex h-6 items-center gap-1 rounded px-2 text-xs text-content-muted hover:bg-surface-card hover:text-content-primary"
            >
              <TfDownload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Download</span>
            </button>
            <CopyButton text={copyText} />
          </div>
        </div>
        {currentPromote.status === 'failed' && currentPromote.message && (
          <p role="alert" className="mt-2 text-xs text-content-muted">
            {currentPromote.message}
          </p>
        )}
      </div>
      <CardContent
        id={panelId}
        role="tabpanel"
        aria-labelledby={tabId(mode)}
        className={cn(isSidebarLayout ? 'flex min-h-0 flex-1 p-0' : 'p-4')}
      >
        {mode === 'preview' ? (
          <Preview
            source={source}
            title={title}
            className={
              isSidebarLayout ? getSidebarPreviewClassName(source) : undefined
            }
            isDarkMode={isDarkMode}
            shouldAutoFocusIframe={isSidebarLayout}
          />
        ) : (
          <pre
            className={cn(
              'overflow-auto bg-surface-chat-background text-xs text-content-primary',
              isSidebarLayout
                ? 'h-full flex-1 rounded-none p-4'
                : 'max-h-[420px] rounded-md p-3',
            )}
          >
            <code>{copyText}</code>
          </pre>
        )}
      </CardContent>
      {footer && (
        <CardFooter className="border-t border-border-subtle bg-surface-chat-background px-4 py-3">
          <p className="text-xs text-content-muted">{footer}</p>
        </CardFooter>
      )}
    </Card>
  )
}

// The picture a card shows of an image or diagram artifact. The card shows
// it inert, under a button that opens the artifact.
function CardPicture({ svg }: { svg: string }) {
  return (
    <SvgPreview
      code={svg}
      className="w-full border-b border-border-subtle bg-white @container"
      imageClassName="h-auto max-h-[100cqw] w-full object-contain"
    />
  )
}

/**
 * Full-width inline card shown in the chat scroll. The row itself is a
 * single click target that toggles the artifact sidebar, with a separate
 * download action beside it.
 */
function ArtifactPreviewInlineCard({
  title,
  description,
  source,
  footer,
  isSelected = false,
  shouldAutoOpen,
  isStreaming,
  isDarkMode = true,
  toolCallId,
  messageId,
}: RenderArtifactPreviewArgs & {
  isSelected?: boolean
  shouldAutoOpen?: boolean
  isStreaming?: boolean
  isDarkMode?: boolean
  toolCallId?: string
  messageId?: string
}) {
  const hasAutoOpenedRef = useRef(false)
  const detail = useMemo<ArtifactPreviewSidebarDetail>(
    () => ({ title, description, source, footer }),
    [description, footer, source, title],
  )
  const versions = useContext(ArtifactVersionsContext)
  const project = useOptionalProject()
  const promoteOffered = useSessionFeature(PROJECT_DOCUMENT_PROMOTE_FEATURE)
  // A card drawn before its artifact changed shows the artifact's latest
  // version. A card of a reply that streams shows what it draws.
  const drawing =
    !isStreaming && versions && messageId && toolCallId
      ? versions.drawings[drawingKey(messageId, toolCallId)]
      : undefined
  const latest = drawing?.latest
  const followedArtifactId = latest && drawing.artifactId
  const promoteSource: PromoteProjectDocumentSource | undefined =
    drawing?.artifactId
      ? { artifactId: drawing.artifactId }
      : versions?.threadId && messageId && toolCallId
        ? { threadId: versions.threadId, messageId, toolCallId }
        : undefined
  const canPromote =
    !isStreaming &&
    source.type !== 'url' &&
    Boolean(project?.isProjectMode && project.activeProject) &&
    promoteOffered &&
    Boolean(promoteSource)
  const displayTitle = latest
    ? latest.title || artifactSourceLabel(latest.sourceType)
    : (title ?? getSourceLabel(source))
  const subtitle = latest
    ? latest.threadId === versions?.threadId
      ? UPDATED_LATER_IN_CHAT
      : editedIn(latest.threadTitle || DEFAULT_CHAT_TITLE)
    : (description ?? getSourceLabel(source))
  const [downloading, setDownloading] = useState(false)
  const [latestFailed, setLatestFailed] = useState(false)
  const [promoteState, setPromoteState] = useState<
    | { status: 'idle' | 'loading' | 'saved' }
    | { status: 'failed'; message: string }
  >({ status: 'idle' })

  const promote = async () => {
    if (
      !promoteSource ||
      !project?.promoteDocument ||
      promoteState.status === 'loading'
    )
      return
    setPromoteState({ status: 'loading' })
    try {
      await project.promoteDocument(promoteSource)
      setPromoteState({ status: 'saved' })
    } catch (cause) {
      logError('Failed to add artifact to project files', cause, {
        component: 'ArtifactPreviewInlineCard',
        action: 'promote',
      })
      setPromoteState({
        status: 'failed',
        message:
          cause instanceof HarnessError
            ? cause.message
            : 'Could not add artifact to project files.',
      })
    }
  }

  const download = async () => {
    if (!followedArtifactId || !versions) {
      downloadArtifact(source, title)
      return
    }
    setDownloading(true)
    setLatestFailed(false)
    try {
      const shown = await versions.loadLatest(followedArtifactId)
      if (shown) downloadArtifact(shown.source, shown.title)
      else {
        logWarning('The latest version of an artifact cannot be drawn', {
          component: 'ArtifactPreviewInlineCard',
          action: 'download',
        })
        setLatestFailed(true)
      }
    } catch (cause) {
      logError('Failed to load the latest version of an artifact', cause, {
        component: 'ArtifactPreviewInlineCard',
        action: 'download',
      })
      setLatestFailed(true)
    } finally {
      setDownloading(false)
    }
  }

  useEffect(() => {
    if (
      !shouldAutoOpen ||
      isPicture(detail.source) ||
      detail.source.type === 'mermaid' ||
      hasAutoOpenedRef.current ||
      window.innerWidth < CONSTANTS.MOBILE_BREAKPOINT
    ) {
      return
    }
    hasAutoOpenedRef.current = true
    openArtifactPreviewSidebar(detail, 'open', toolCallId)
  }, [detail, shouldAutoOpen, toolCallId])

  const toggle = () =>
    openArtifactPreviewSidebar(
      detail,
      'toggle',
      toolCallId,
      followedArtifactId,
      promoteSource,
    )

  if (!latest && source.type === 'mermaid') {
    return (
      <MermaidDiagram
        key={source.mermaid}
        code={source.mermaid}
        title={displayTitle}
        filename={safeFilename(displayTitle)}
        isDarkMode={isDarkMode}
        isSelected={isSelected}
        onToggleSidebar={toggle}
      />
    )
  }

  return (
    <>
      <div
        className={cn(
          'my-3 flex w-full flex-wrap items-center overflow-hidden rounded-lg border bg-surface-card text-left transition-colors',
          isSelected
            ? 'border-highlight bg-primary/20'
            : 'border-border-subtle hover:bg-surface-chat-background',
        )}
      >
        {/* A card that follows its artifact to a later version shows no
            picture, which would be of the version it drew. */}
        {!latest && isPicture(source) && (
          <div className="relative w-full basis-full">
            <div inert>
              <CardPicture svg={source.svg} />
            </div>
            <button
              type="button"
              onClick={toggle}
              className="absolute inset-0 cursor-pointer"
              aria-label={`Open ${displayTitle}`}
            />
          </div>
        )}
        <button
          type="button"
          onClick={toggle}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-4 self-stretch px-4 py-4 text-left"
          aria-pressed={isSelected}
        >
          <FileText
            className={cn(
              'h-6 w-6 flex-shrink-0',
              isSelected ? 'text-highlight' : 'text-content-muted',
            )}
            aria-hidden
          />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-medium text-content-primary">
              {displayTitle}
            </span>
            <span className="whitespace-pre-wrap break-words text-xs leading-relaxed text-content-muted">
              {subtitle}
            </span>
          </span>
        </button>
        <div className="mr-4 flex flex-shrink-0 items-center gap-1.5">
          {canPromote && (
            <button
              type="button"
              onClick={() => void promote()}
              disabled={promoteState.status === 'loading'}
              aria-busy={promoteState.status === 'loading' || undefined}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md border border-border-subtle bg-surface-chat-background px-3 py-1.5 text-xs font-medium transition-colors hover:bg-surface-card disabled:opacity-60',
                promoteState.status === 'saved'
                  ? 'text-highlight'
                  : 'text-content-primary',
              )}
              aria-label={
                promoteState.status === 'saved'
                  ? 'Added to project files'
                  : 'Add to project files'
              }
            >
              {promoteState.status === 'loading' ? (
                <PiSpinner
                  className="h-3.5 w-3.5 animate-spin"
                  aria-hidden="true"
                />
              ) : promoteState.status === 'saved' ? (
                <TfBoxCheckmark className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <TfDocumentPlus className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {promoteState.status === 'saved' ? 'Added' : 'Add to project'}
            </button>
          )}
          <button
            type="button"
            onClick={() => void download()}
            disabled={downloading}
            aria-busy={downloading || undefined}
            className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-md border border-border-subtle bg-surface-chat-background px-3 py-1.5 text-xs font-medium text-content-primary transition-colors hover:bg-surface-card disabled:opacity-60"
            aria-label="Download artifact"
          >
            <TfDownload className="h-3.5 w-3.5" />
            Download
          </button>
        </div>
      </div>
      {latestFailed && (
        <p role="alert" className="-mt-2 mb-3 px-1 text-xs text-content-muted">
          {LATEST_VERSION_FAILED}
        </p>
      )}
      {promoteState.status === 'failed' && (
        <p role="alert" className="-mt-2 mb-3 px-1 text-xs text-content-muted">
          {promoteState.message}
        </p>
      )}
    </>
  )
}

export const widget = defineGenUIWidget({
  name: 'render_artifact_preview',
  render: (
    args,
    { isActive, isStreaming, isDarkMode, toolCallId, messageId },
  ) => (
    <ArtifactPreviewInlineCard
      {...args}
      isSelected={isActive}
      shouldAutoOpen={isStreaming}
      isStreaming={isStreaming}
      isDarkMode={isDarkMode}
      toolCallId={toolCallId}
      messageId={messageId}
    />
  ),
})
