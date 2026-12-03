/**
 * LatexDocument widget.
 *
 * The model picks one of the LaTeX templates, fills its personalization
 * macros and (optionally) the document body; the card compiles the result
 * in the browser with tstex and shows the PDF in the artifact sidebar via
 * the same `OPEN_ARTIFACT_PREVIEW_EVENT` the artifact preview widget uses.
 * A compile that TeX fails, in a reply that just ran, asks the model once to
 * repair its arguments with the TeX error excerpt, then leaves a manual retry.
 */
import { CONSTANTS } from '@/components/chat/constants'
import { cn } from '@/components/ui/utils'
import { compileLatex, summarizeLatexLog } from '@/services/latex/compile'
import {
  LATEX_BASE_STYLE,
  LATEX_TEMPLATES,
  fillTemplate,
  loadTemplateSources,
} from '@/services/latex/templates'
import { TfDownload, TfRefreshTwoArrows } from '@tinfoilsh/tinfoil-icons'
import { FileText, ImagePlus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { PiSpinner } from 'react-icons/pi'
import { defineGenUIWidget } from '../types'
import type { RenderLatexDocumentArgs } from '../widget-args'
import {
  openArtifactPreviewSidebar,
  type ArtifactPreviewSidebarDetail,
  type LatexSidebarSource,
} from './ArtifactPreview'

const LOGO_STORAGE_KEY = 'tinfoil:latex-logo'
const LOGO_CHANGED_EVENT = 'tinfoil:latex-logo-changed'
const LOGO_MAX_BYTES = 1_000_000

type Args = RenderLatexDocumentArgs

// A repairable error is one TeX reported, which new arguments can fix; any
// other failure happened in the browser.
type CompileState =
  | { status: 'compiling' }
  | { status: 'ready'; pdf: Uint8Array; pages: number }
  | { status: 'error'; error: string; repairable: boolean }

function readLogo(): Uint8Array | null {
  if (typeof window === 'undefined') return null
  const dataUrl = localStorage.getItem(LOGO_STORAGE_KEY)
  const base64 = dataUrl?.split(',')[1]
  if (!base64) return null
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
}

/** pdfTeX ends its log with "Output written on main.pdf (N pages, ...)". */
function countPages(log: string): number {
  return Number(log.match(/Output written on .*\((\d+) pages?/)?.[1] ?? 0)
}

function useLatexSource(args: Args, attempt: number): string | null {
  const [source, setSource] = useState<string | null>(null)
  const { template, fields, body, latex } = args
  const fieldsKey = JSON.stringify(fields ?? {})
  useEffect(() => {
    if (latex) {
      setSource(latex)
      return
    }
    let cancelled = false
    setSource(null)
    loadTemplateSources(template)
      .then(({ main }) => {
        if (!cancelled) setSource(fillTemplate(main, fields, body))
      })
      .catch(() => {
        if (!cancelled) setSource('')
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template, fieldsKey, body, latex, attempt])
  return source
}

function useLogoVersion(): number {
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const bump = () => setVersion((v) => v + 1)
    window.addEventListener(LOGO_CHANGED_EVENT, bump)
    return () => window.removeEventListener(LOGO_CHANGED_EVENT, bump)
  }, [])
  return version
}

function useCompile(source: string | null, attempt: number): CompileState {
  const [state, setState] = useState<CompileState>({ status: 'compiling' })
  const logoVersion = useLogoVersion()
  useEffect(() => {
    if (source === null) {
      setState({ status: 'compiling' })
      return
    }
    if (source === '') {
      setState({
        status: 'error',
        error: 'The template could not be loaded.',
        repairable: false,
      })
      return
    }
    const controller = new AbortController()
    setState({ status: 'compiling' })
    ;(async () => {
      const { base } = await loadTemplateSources('letter')
      const files: Record<string, string | Uint8Array> = {
        'main.tex': source,
        [LATEX_BASE_STYLE]: base,
      }
      const logo = readLogo()
      if (logo) files['logo.png'] = logo
      const result = await compileLatex(files, controller.signal)
      if (controller.signal.aborted) return
      if (result.ok && result.pdf) {
        setState({
          status: 'ready',
          pdf: result.pdf,
          pages: countPages(result.log),
        })
      } else {
        setState({
          status: 'error',
          error: summarizeLatexLog(result.log),
          repairable: true,
        })
      }
    })().catch((cause: unknown) => {
      if (controller.signal.aborted) return
      setState({
        status: 'error',
        error: cause instanceof Error ? cause.message : String(cause),
        repairable: false,
      })
    })
    return () => controller.abort()
  }, [source, logoVersion, attempt])
  return state
}

function storeLogo(event: ChangeEvent<HTMLInputElement>): void {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file || file.type !== 'image/png' || file.size > LOGO_MAX_BYTES) return
  const reader = new FileReader()
  reader.onload = () => {
    localStorage.setItem(LOGO_STORAGE_KEY, String(reader.result))
    window.dispatchEvent(new Event(LOGO_CHANGED_EVENT))
  }
  reader.readAsDataURL(file)
}

function downloadPdf(pdf: Uint8Array, title: string | undefined): void {
  const base =
    (title ?? 'document').trim().replace(/[^\w.-]+/g, '-') || 'document'
  const url = URL.createObjectURL(
    new Blob([pdf as BlobPart], { type: 'application/pdf' }),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = `${base}.pdf`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

function statusText(state: CompileState, repairing: boolean): string {
  if (repairing) return 'Asking the model to fix the LaTeX…'
  switch (state.status) {
    case 'compiling':
      return 'Compiling PDF…'
    case 'ready':
      return `PDF ready, ${state.pages} page${state.pages === 1 ? '' : 's'}`
    case 'error':
      return 'Compile failed'
  }
}

function LatexDocumentCard({
  args,
  isActive,
  isStreaming,
  toolCallId,
  retryToolCall,
}: {
  args: Args
  isActive: boolean
  isStreaming: boolean
  toolCallId?: string
  retryToolCall?: (reason: string) => Promise<boolean>
}) {
  const [attempt, setAttempt] = useState(0)
  const source = useLatexSource(args, attempt)
  const state = useCompile(source, attempt)
  const [repairing, setRepairing] = useState(false)
  // Only a card drawn while its reply ran repairs itself, so opening a chat
  // never asks the model anything or changes a saved reply.
  const drawnLiveRef = useRef(isStreaming)
  const hasAutoRepairedRef = useRef(false)
  const hasAutoOpenedRef = useRef(false)
  const title = args.title ?? LATEX_TEMPLATES[args.template].label

  const detail = useMemo<ArtifactPreviewSidebarDetail | null>(() => {
    if (source === null) return null
    const latexSource: LatexSidebarSource = {
      type: 'latex',
      latex: source,
      ...(state.status === 'ready'
        ? { status: 'ready', pdf: state.pdf }
        : state.status === 'error'
          ? { status: 'error', error: state.error }
          : { status: 'compiling' }),
    }
    return { title, source: latexSource }
  }, [source, state, title])

  const repair = (error: string) => {
    if (!retryToolCall) return
    setRepairing(true)
    retryToolCall(`The LaTeX failed to compile:\n${error}`)
      .catch(() => false)
      .finally(() => setRepairing(false))
  }

  // One automatic repair per card, once the reply has finished: the chat
  // service takes no retry while a reply runs.
  useEffect(() => {
    if (
      state.status !== 'error' ||
      !state.repairable ||
      !retryToolCall ||
      !drawnLiveRef.current ||
      isStreaming ||
      hasAutoRepairedRef.current
    ) {
      return
    }
    hasAutoRepairedRef.current = true
    repair(state.error)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, retryToolCall, isStreaming])

  // Keep the sidebar in step with compilation while it shows this card.
  useEffect(() => {
    if (!detail) return
    const shouldOpen =
      isActive ||
      (isStreaming &&
        !hasAutoOpenedRef.current &&
        window.innerWidth >= CONSTANTS.MOBILE_BREAKPOINT)
    if (!shouldOpen) return
    hasAutoOpenedRef.current = true
    openArtifactPreviewSidebar(detail, 'open', toolCallId)
  }, [detail, isActive, isStreaming, toolCallId])

  return (
    <div
      className={cn(
        'my-3 flex w-full items-center rounded-lg border bg-surface-card text-left transition-colors',
        isActive
          ? 'border-brand-accent-dark bg-brand-accent-dark/10 dark:border-brand-accent-light dark:bg-brand-accent-light/10'
          : 'border-border-subtle hover:bg-surface-chat-background',
      )}
    >
      <button
        type="button"
        onClick={() =>
          detail && openArtifactPreviewSidebar(detail, 'toggle', toolCallId)
        }
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-4 self-stretch px-4 py-4 text-left"
        aria-pressed={isActive}
      >
        {state.status === 'compiling' || repairing ? (
          <PiSpinner
            className="h-6 w-6 flex-shrink-0 animate-spin text-content-muted"
            aria-hidden
          />
        ) : (
          <FileText
            className={cn(
              'h-6 w-6 flex-shrink-0',
              state.status === 'error'
                ? 'text-red-500'
                : isActive
                  ? 'text-brand-accent-dark dark:text-brand-accent-light'
                  : 'text-content-muted',
            )}
            aria-hidden
          />
        )}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium text-content-primary">
            {title}
          </span>
          <span className="text-xs leading-relaxed text-content-muted">
            {statusText(state, repairing)}
          </span>
        </span>
      </button>
      <div className="mr-4 flex flex-shrink-0 items-center gap-2">
        <label
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border-subtle bg-surface-chat-background px-3 py-1.5 text-xs font-medium text-content-primary transition-colors hover:bg-surface-card"
          title="Use a PNG logo in letterheads, CV and invoices"
        >
          <ImagePlus className="h-3.5 w-3.5" aria-hidden />
          Logo
          <input
            type="file"
            accept="image/png"
            className="sr-only"
            onChange={storeLogo}
          />
        </label>
        {state.status === 'error' &&
          (state.repairable ? retryToolCall && !isStreaming : true) &&
          !repairing && (
            <button
              type="button"
              onClick={() =>
                state.repairable
                  ? repair(state.error)
                  : setAttempt((n) => n + 1)
              }
              className="inline-flex items-center gap-1.5 rounded-md border border-border-subtle bg-surface-chat-background px-3 py-1.5 text-xs font-medium text-content-primary transition-colors hover:bg-surface-card"
            >
              <TfRefreshTwoArrows className="h-3.5 w-3.5" aria-hidden />
              {state.repairable ? 'Fix' : 'Try again'}
            </button>
          )}
        {state.status === 'ready' && (
          <button
            type="button"
            onClick={() => downloadPdf(state.pdf, args.title)}
            className="inline-flex items-center gap-1.5 rounded-md border border-border-subtle bg-surface-chat-background px-3 py-1.5 text-xs font-medium text-content-primary transition-colors hover:bg-surface-card"
            aria-label="Download PDF"
          >
            <TfDownload className="h-3.5 w-3.5" aria-hidden />
            PDF
          </button>
        )}
      </div>
    </div>
  )
}

export const widget = defineGenUIWidget({
  name: 'render_latex_document',
  render: (args, { isActive, isStreaming, toolCallId, retryToolCall }) => (
    <LatexDocumentCard
      args={args}
      isActive={Boolean(isActive)}
      isStreaming={Boolean(isStreaming)}
      toolCallId={toolCallId}
      retryToolCall={retryToolCall}
    />
  ),
})
