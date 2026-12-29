/**
 * Right-side slide-over that renders an artifact in full size.
 *
 * State ownership sits in `chat-interface.tsx`. This component is pure UI:
 * it receives the artifact payload, current width, and callbacks. The width
 * is clamped between `ARTIFACT_SIDEBAR_MIN_WIDTH_PX` and
 * `ARTIFACT_SIDEBAR_MAX_WIDTH_PX` and can be dragged via a pointer-captured
 * resize handle on the left edge, or stepped via keyboard arrows.
 */
import {
  ArtifactLookupError,
  ArtifactPreviewPanel,
  LATEST_VERSION_FAILED,
  type ArtifactPreviewSidebarDetail,
} from '@/components/chat/genui/widgets/ArtifactPreview'
import type { ProjectFileSave } from '@/components/project/project-context'
import { cn } from '@/components/ui/utils'
import { TfBoxX, TfEye } from '@tinfoilsh/tinfoil-icons'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'
import { PiSpinner } from 'react-icons/pi'
import { CONSTANTS } from './constants'
import { RightSidebarPanel } from './sidebar-layout'

const LOADING_LATEST_VERSION = 'Loading the latest version…'

type ArtifactSidebarProps = {
  isOpen: boolean
  onClose: () => void
  artifact: ArtifactPreviewSidebarDetail | null
  // The artifact's latest version is loading, in place of the one shown.
  loading?: boolean
  // Failure case to prevent:
  // The latest version could not load, so the version a card drew shows.
  latestFailed?: boolean
  retryLookup?: () => void
  isDarkMode: boolean
  width: number
  onWidthChange: (width: number) => void
  isResizable: boolean
  fileSave?: ProjectFileSave
}

export function ArtifactSidebar({
  isOpen,
  onClose,
  artifact,
  loading = false,
  latestFailed = false,
  retryLookup,
  isDarkMode,
  width,
  onWidthChange,
  isResizable,
  fileSave,
}: ArtifactSidebarProps) {
  const startXRef = useRef(0)
  const startWidthRef = useRef(width)
  const [isResizing, setIsResizing] = useState(false)

  const clampWidth = useCallback((nextWidth: number) => {
    return Math.min(
      CONSTANTS.ARTIFACT_SIDEBAR_MAX_WIDTH_PX,
      Math.max(CONSTANTS.ARTIFACT_SIDEBAR_MIN_WIDTH_PX, nextWidth),
    )
  }, [])

  useEffect(() => {
    if (!isResizing) return

    const handlePointerMove = (event: globalThis.PointerEvent) => {
      const delta = startXRef.current - event.clientX
      onWidthChange(clampWidth(startWidthRef.current + delta))
    }

    const handlePointerUp = () => {
      setIsResizing(false)
    }

    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerUp)
    window.addEventListener('pointercancel', handlePointerUp)

    return () => {
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('pointercancel', handlePointerUp)
    }
  }, [clampWidth, isResizing, onWidthChange])

  const handleResizeStart = (event: PointerEvent<HTMLDivElement>) => {
    if (!isResizable || event.button !== 0) return
    startXRef.current = event.clientX
    startWidthRef.current = width
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    setIsResizing(true)
  }

  const handleResizeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!isResizable) return
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      onWidthChange(
        clampWidth(width + CONSTANTS.ARTIFACT_SIDEBAR_RESIZE_STEP_PX),
      )
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      onWidthChange(
        clampWidth(width - CONSTANTS.ARTIFACT_SIDEBAR_RESIZE_STEP_PX),
      )
    }
  }

  return (
    <>
      <RightSidebarPanel
        isOpen={isOpen}
        className="font-aeonik"
        style={
          isResizable
            ? { width: `${width}px` }
            : {
                width: CONSTANTS.MOBILE_SIDEBAR_WIDTH,
                maxWidth: `${CONSTANTS.ARTIFACT_SIDEBAR_WIDTH_PX}px`,
              }
        }
      >
        {isResizable && isOpen && (
          <div
            role="separator"
            tabIndex={0}
            aria-label="Resize artifact sidebar"
            aria-orientation="vertical"
            aria-valuemin={CONSTANTS.ARTIFACT_SIDEBAR_MIN_WIDTH_PX}
            aria-valuemax={CONSTANTS.ARTIFACT_SIDEBAR_MAX_WIDTH_PX}
            aria-valuenow={width}
            onPointerDown={handleResizeStart}
            onKeyDown={handleResizeKeyDown}
            className="absolute left-0 top-1/2 z-10 hidden -translate-x-1/2 -translate-y-1/2 cursor-col-resize outline-none md:block"
          >
            <div
              className={cn(
                'flex h-14 w-6 items-center justify-center rounded-full border border-border-subtle bg-surface-chat shadow-sm transition-colors',
                isResizing
                  ? 'bg-surface-chat-background'
                  : 'hover:bg-surface-chat-background',
              )}
            >
              <div className="h-8 w-1 rounded-full bg-content-muted" />
            </div>
          </div>
        )}

        {/* Same padding and button box as the chat header so the two match. */}
        <div className="flex flex-shrink-0 items-center justify-between border-b border-border-subtle px-4 py-2.5">
          <div className="flex items-center gap-2 text-content-primary">
            <TfEye className="h-5 w-5" aria-hidden="true" />
            <span className="text-sm font-medium">Preview</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-transparent p-2 text-content-secondary transition-colors hover:bg-surface-chat"
            aria-label="Close artifact sidebar"
          >
            <TfBoxX className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* The body clips to the card's rounded corners itself, since the
            card cannot clip without cutting off the resize handle. */}
        <div className="flex min-h-0 flex-1 overflow-hidden rounded-b-[inherit]">
          {loading ? (
            <p
              role="status"
              className="flex flex-1 items-center justify-center gap-2 px-6 text-sm text-content-muted"
            >
              <PiSpinner className="h-4 w-4 animate-spin" aria-hidden="true" />
              {LOADING_LATEST_VERSION}
            </p>
          ) : retryLookup ? (
            <ArtifactLookupError retry={retryLookup} />
          ) : latestFailed ? (
            <p
              role="alert"
              className="flex flex-1 items-center justify-center px-6 text-sm text-content-muted"
            >
              {LATEST_VERSION_FAILED}
            </p>
          ) : artifact ? (
            <div className="flex min-h-0 w-full flex-col">
              <ArtifactPreviewPanel
                title={artifact.title}
                description={artifact.description}
                source={artifact.source}
                footer={artifact.footer}
                isDarkMode={isDarkMode}
                className="min-h-0 w-full flex-1"
                layout="sidebar"
                fileSave={fileSave}
              />
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center px-6 text-center">
              <p className="text-sm text-content-secondary">
                Open an artifact preview from the chat to inspect it here.
              </p>
            </div>
          )}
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
