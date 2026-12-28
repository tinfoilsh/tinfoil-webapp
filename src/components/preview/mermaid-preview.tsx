/**
 * Mermaid preview. Renders in `/preview/mermaid.html`, a verified page on
 * this origin framed with an opaque origin. The page has its own CSP that
 * allows the inline styles Mermaid writes while rendering (scripts stay
 * 'self'), so the diagram source never leaves the verified origin and the
 * strict app-wide policy stays intact. The frame reports its height or an
 * error.
 */
import { cn } from '@/components/ui/utils'
import { useEffect, useRef, useState } from 'react'
import {
  MERMAID_PREVIEW_URL,
  SandboxUnavailable,
  useSandboxRunner,
  type SandboxRun,
} from './sandbox-frame'
import {
  usePreviewInstanceId,
  usePreviewMessages,
} from './use-preview-messages'

interface MermaidPreviewProps {
  code: string
  isDarkMode: boolean
  className?: string
  onImage?: (image: string | null) => void
}

function diagramColors() {
  const styles = getComputedStyle(document.documentElement)
  const color = (token: string) =>
    `hsl(${styles.getPropertyValue(token).trim()})`
  return {
    background: color('--surface-canvas'),
    surface: color('--surface-muted'),
    accent: color('--highlight'),
    text: color('--content-primary'),
    line: color('--content-muted'),
    series: [
      '--chart-1',
      '--chart-2',
      '--chart-3',
      '--chart-4',
      '--chart-5',
    ].map(color),
  }
}

export function MermaidPreview({
  code,
  isDarkMode,
  className,
  onImage,
}: MermaidPreviewProps) {
  const [height, setHeight] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const instanceId = usePreviewInstanceId(code)
  const iframeRef = useRef<HTMLIFrameElement>(null)

  const [run, setRun] = useState<SandboxRun | null>(null)
  useEffect(() => {
    const update = () =>
      setRun({
        type: 'tinfoil-sandbox-run',
        kind: 'mermaid',
        instanceId,
        code,
        isDarkMode,
        colors: diagramColors(),
      })
    update()
    const observer = new MutationObserver(update)
    observer.observe(document.documentElement, {
      attributeFilter: ['data-accent'],
    })
    return () => observer.disconnect()
  }, [instanceId, code, isDarkMode])
  const { src, failed } = useSandboxRunner(iframeRef, run, MERMAID_PREVIEW_URL)

  usePreviewMessages(iframeRef, instanceId, (message) => {
    if (
      message.type === 'mermaid-preview-image' &&
      typeof message.svg === 'string'
    ) {
      // Keep the frame's output in an image context, even in the expanded view.
      onImage?.(
        `data:image/svg+xml;charset=utf-8,${encodeURIComponent(message.svg)}`,
      )
    }
    if (
      message.type === 'mermaid-preview-height' &&
      Number.isFinite(message.height)
    ) {
      setHeight(Math.min(2000, Math.max(50, message.height as number)))
      // A successful render (new code, or a theme re-render) clears a
      // previous error; a persistent error never flashes the frame.
      setError(null)
    }
    if (
      message.type === 'mermaid-preview-error' &&
      typeof message.message === 'string'
    ) {
      onImage?.(null)
      setError(message.message.slice(0, 500))
    }
  })

  return (
    <div className={className ?? 'w-full'}>
      {error && (
        <div className="text-sm text-red-500">Mermaid error: {error}</div>
      )}
      {failed && <SandboxUnavailable />}
      {/* Stays mounted through errors so the next diagram reuses the frame. */}
      <iframe
        ref={iframeRef}
        src={src}
        className={cn(
          'block w-full border-0',
          !height && 'invisible h-24',
          (error || failed) && 'hidden',
        )}
        style={{ height: height ?? undefined }}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        title="Mermaid preview"
      />
    </div>
  )
}
