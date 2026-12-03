/**
 * ArtifactPreview widget.
 *
 * Renders a compact inline summary card in the chat. Clicking "Open preview"
 * dispatches `OPEN_ARTIFACT_PREVIEW_EVENT` on `window` with an
 * `ArtifactPreviewSidebarDetail`. `chat-interface.tsx` listens for the event
 * and shows the full artifact in a right-side slide-over via
 * `ArtifactPreviewPanel`.
 *
 * Supported model source types: `url`, `html`, `markdown`. The sidebar also
 * shows `latex` sources produced by the LatexDocument widget.
 */
import { CONSTANTS } from '@/components/chat/constants'
import { artifactMarkdownComponents } from '@/components/chat/renderers/components/markdown-components'
import { MessageContent } from '@/components/chat/renderers/components/MessageContent'
import CopyButton from '@/components/copy-button'
import { PdfPreview } from '@/components/preview/pdf-preview'
import {
  SandboxUnavailable,
  useSandboxRunner,
  type SandboxRun,
} from '@/components/preview/sandbox-frame'
import { usePreviewInstanceId } from '@/components/preview/use-preview-messages'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardTitle,
} from '@/components/ui/card'
import { cn } from '@/components/ui/utils'
import { sanitizeUrl } from '@braintree/sanitize-url'
import { TfDownload, TfEye, type IconType } from '@tinfoilsh/tinfoil-icons'
import {
  TfCode2Animated,
  TfExternalLinkAnimated,
} from '@tinfoilsh/tinfoil-icons/animated'
import { FileText } from 'lucide-react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { PiSpinner } from 'react-icons/pi'
import { defineGenUIWidget } from '../types'
import type { RenderArtifactPreviewArgs } from '../widget-args'

export const OPEN_ARTIFACT_PREVIEW_EVENT = 'openArtifactPreviewSidebar'

export type ArtifactSource = RenderArtifactPreviewArgs['source']

/** A LaTeX document compiled in the browser; not a model-facing source. */
export type LatexSidebarSource = { type: 'latex'; latex: string } & (
  | { status: 'compiling' }
  | { status: 'ready'; pdf: Uint8Array }
  | { status: 'error'; error: string }
)

export type ArtifactSidebarSource = ArtifactSource | LatexSidebarSource

export interface ArtifactPreviewSidebarDetail {
  title?: string
  description?: string
  source: ArtifactSidebarSource
  footer?: string
}

export interface ArtifactPreviewSidebarEventDetail {
  artifact: ArtifactPreviewSidebarDetail
  action: 'open' | 'toggle'
  toolCallId?: string
}

export function openArtifactPreviewSidebar(
  detail: ArtifactPreviewSidebarDetail,
  action: ArtifactPreviewSidebarEventDetail['action'] = 'toggle',
  toolCallId?: string,
): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(
    new CustomEvent<ArtifactPreviewSidebarEventDetail>(
      OPEN_ARTIFACT_PREVIEW_EVENT,
      {
        detail: { artifact: detail, action, toolCallId },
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

export function artifactPreviewTargetsEqual(
  currentArtifact: ArtifactPreviewSidebarDetail,
  currentToolCallId: string | null,
  incomingArtifact: ArtifactPreviewSidebarDetail,
  incomingToolCallId?: string,
): boolean {
  if (currentToolCallId && incomingToolCallId) {
    return (
      currentToolCallId === incomingToolCallId &&
      artifactDetailsEqual(currentArtifact, incomingArtifact)
    )
  }
  return artifactDetailsEqual(currentArtifact, incomingArtifact)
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
    case 'latex':
      return 'PDF document'
    default:
      return 'Artifact'
  }
}

function getSourceLabel(source: ArtifactSidebarSource): string {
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
  const { type } = parsed.source
  if (
    (type !== 'url' && type !== 'html' && type !== 'markdown') ||
    typeof parsed.source[type] !== 'string'
  )
    return null
  const { title, description, source, footer } =
    parsed as unknown as RenderArtifactPreviewArgs
  return { title, description, source, footer }
}

function sourceToCopyString(source: ArtifactSidebarSource): string {
  switch (source.type) {
    case 'url':
      return source.url
    case 'html':
      return source.html
    case 'markdown':
      return source.markdown
    case 'latex':
      return source.latex
  }
}

function sourceToDownload(
  source: ArtifactSidebarSource,
  title: string | undefined,
): { content: string | Uint8Array; mimeType: string; filename: string } {
  const base =
    (title ?? 'artifact').trim().replace(/[^\w.-]+/g, '-') || 'artifact'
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
    case 'latex':
      return source.status === 'ready'
        ? {
            content: source.pdf,
            mimeType: 'application/pdf',
            filename: `${base}.pdf`,
          }
        : {
            content: source.latex,
            mimeType: 'text/x-tex;charset=utf-8',
            filename: `${base}.tex`,
          }
  }
}

function downloadArtifact(
  source: ArtifactSidebarSource,
  title: string | undefined,
): void {
  if (typeof window === 'undefined') return
  const { content, mimeType, filename } = sourceToDownload(source, title)
  const blob = new Blob([content as BlobPart], { type: mimeType })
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
  source: ArtifactSidebarSource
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
    case 'latex':
      switch (source.status) {
        case 'compiling':
          return (
            <div className="flex flex-1 items-center justify-center gap-2 p-6 text-xs text-content-muted">
              <PiSpinner className="h-4 w-4 animate-spin" aria-hidden />
              Compiling PDF…
            </div>
          )
        case 'error':
          return (
            <pre className="overflow-auto whitespace-pre-wrap p-4 text-xs text-red-600 dark:text-red-400">
              {source.error}
            </pre>
          )
        case 'ready':
          return <PdfPreview data={source.pdf} className={className} />
      }
  }
}

// The colors a chat reply's markdown takes, in light and dark mode alike.
const MARKDOWN_PREVIEW_CLASS_NAME =
  'prose prose-sm max-w-none text-content-primary prose-headings:text-content-primary prose-strong:text-content-primary prose-code:text-content-primary prose-a:text-blue-500 hover:prose-a:text-blue-600 prose-pre:bg-transparent prose-pre:p-0'

function getSidebarPreviewClassName(source: ArtifactSidebarSource): string {
  switch (source.type) {
    case 'url':
    case 'html':
      return 'h-full w-full border-0 bg-white'
    case 'latex':
      return 'h-full w-full bg-surface-chat-background p-3'
    case 'markdown':
      return cn(MARKDOWN_PREVIEW_CLASS_NAME, 'h-full overflow-auto px-4 py-3')
  }
}

const VIEW_TABS: { mode: ViewMode; label: string; icon: IconType }[] = [
  { mode: 'preview', label: 'Preview', icon: TfEye },
  { mode: 'source', label: 'Source', icon: TfCode2Animated },
]

interface ArtifactView {
  source: ArtifactSidebarSource
  mode: ViewMode
}

function initialView(source: ArtifactSidebarSource): ArtifactView {
  return { source, mode: 'preview' }
}

// The same artifact, even as a LaTeX document's compile status changes.
function sameSource(
  a: ArtifactSidebarSource,
  b: ArtifactSidebarSource,
): boolean {
  return a.type === b.type && sourceToCopyString(a) === sourceToCopyString(b)
}

interface ArtifactPreviewPanelProps extends ArtifactPreviewSidebarDetail {
  isDarkMode?: boolean
  className?: string
  layout?: ArtifactPreviewPanelLayout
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
}: ArtifactPreviewPanelProps) {
  // The view is tied to the artifact it was chosen for and derived during
  // render, so a new artifact never renders a frame with the previous view.
  const [view, setView] = useState<ArtifactView>(() => initialView(source))
  const currentView = sameSource(view.source, source)
    ? view
    : initialView(source)
  const { mode } = currentView
  const isSidebarLayout = layout === 'sidebar'
  const copyText = sourceToCopyString(source)
  const tabsId = useId()
  const panelId = `${tabsId}-panel`
  const tabId = (tabMode: ViewMode) => `${tabsId}-${tabMode}-tab`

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
            <CopyButton text={copyText} />
          </div>
        </div>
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
  toolCallId,
}: RenderArtifactPreviewArgs & {
  isSelected?: boolean
  shouldAutoOpen?: boolean
  toolCallId?: string
}) {
  const hasAutoOpenedRef = useRef(false)
  const detail = useMemo<ArtifactPreviewSidebarDetail>(
    () => ({ title, description, source, footer }),
    [description, footer, source, title],
  )
  const displayTitle = title ?? getSourceLabel(source)
  const subtitle = description ?? getSourceLabel(source)

  useEffect(() => {
    if (
      !shouldAutoOpen ||
      hasAutoOpenedRef.current ||
      window.innerWidth < CONSTANTS.MOBILE_BREAKPOINT
    ) {
      return
    }
    hasAutoOpenedRef.current = true
    openArtifactPreviewSidebar(detail, 'open', toolCallId)
  }, [detail, shouldAutoOpen, toolCallId])

  return (
    <div
      className={cn(
        'my-3 flex w-full items-center rounded-lg border bg-surface-card text-left transition-colors',
        isSelected
          ? 'border-yellow-700 bg-primary/20 dark:border-primary'
          : 'border-border-subtle hover:bg-surface-chat-background',
      )}
    >
      <button
        type="button"
        onClick={() => openArtifactPreviewSidebar(detail, 'toggle', toolCallId)}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-4 self-stretch px-4 py-4 text-left"
        aria-pressed={isSelected}
      >
        <FileText
          className={cn(
            'h-6 w-6 flex-shrink-0',
            isSelected
              ? 'text-yellow-700 dark:text-primary'
              : 'text-content-muted',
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
      <button
        type="button"
        onClick={() => downloadArtifact(source, title)}
        className="mr-4 inline-flex flex-shrink-0 items-center gap-1.5 rounded-md border border-border-subtle bg-surface-chat-background px-3 py-1.5 text-xs font-medium text-content-primary transition-colors hover:bg-surface-card"
        aria-label="Download artifact"
      >
        <TfDownload className="h-3.5 w-3.5" />
        Download
      </button>
    </div>
  )
}

export const widget = defineGenUIWidget({
  name: 'render_artifact_preview',
  render: (args, { isActive, isStreaming, toolCallId }) => (
    <ArtifactPreviewInlineCard
      {...args}
      isSelected={isActive}
      shouldAutoOpen={isStreaming}
      toolCallId={toolCallId}
    />
  ),
})
