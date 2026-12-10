import { TfQuote } from '@tinfoilsh/tinfoil-icons'
import { TfChat2Animated } from '@tinfoilsh/tinfoil-icons/animated'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { ReadAloudButton } from './renderers/components/ReadAloudButton'

type PopoverPosition = {
  top: number
  left: number
}

type QuoteSelectionPopoverProps = {
  enabled?: boolean
  containerRef: React.RefObject<HTMLElement | null>
  onQuote: (text: string) => void
  onAsk?: (text: string) => void
}

// Minimum number of characters required for the popover to appear.
const MIN_SELECTION_LENGTH = 2

// Vertical offset (in pixels) above the selection for the popover.
const POPOVER_VERTICAL_OFFSET = 40
const POPOVER_VIEWPORT_PADDING = 8

export function QuoteSelectionPopover({
  enabled = true,
  containerRef,
  onQuote,
  onAsk,
}: QuoteSelectionPopoverProps) {
  const [position, setPosition] = useState<PopoverPosition | null>(null)
  const [selectedText, setSelectedText] = useState<string>('')
  const popoverRef = useRef<HTMLDivElement>(null)

  const hidePopover = useCallback(() => {
    setPosition(null)
    setSelectedText('')
  }, [])

  const updateFromSelection = useCallback(() => {
    const container = containerRef.current
    if (!container) {
      hidePopover()
      return
    }

    const selection = window.getSelection()
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      hidePopover()
      return
    }

    const range = selection.getRangeAt(0)
    const commonAncestor = range.commonAncestorContainer
    const ancestorElement =
      commonAncestor.nodeType === Node.ELEMENT_NODE
        ? (commonAncestor as Element)
        : commonAncestor.parentElement

    if (!ancestorElement || !container.contains(ancestorElement)) {
      hidePopover()
      return
    }

    // Only allow selection inside messages, not the input area itself.
    const isInsideInput = ancestorElement.closest(
      '#chat-input, textarea, input',
    )
    if (isInsideInput) {
      hidePopover()
      return
    }

    const getMessageElement = (node: Node) => {
      const element =
        node.nodeType === Node.ELEMENT_NODE
          ? (node as Element)
          : node.parentElement
      return (
        element?.closest(
          '[data-message-role="user"], [data-message-role="assistant"]',
        ) ?? null
      )
    }
    const startMessage = getMessageElement(range.startContainer)
    const endMessage = getMessageElement(range.endContainer)

    if (!startMessage || startMessage !== endMessage) {
      hidePopover()
      return
    }

    const text = selection.toString().trim()
    if (text.length < MIN_SELECTION_LENGTH) {
      hidePopover()
      return
    }

    const rect = range.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) {
      hidePopover()
      return
    }

    setSelectedText(text)
    setPosition({
      top: rect.top - POPOVER_VERTICAL_OFFSET,
      left: rect.left + rect.width / 2,
    })
  }, [containerRef, hidePopover])

  useEffect(() => {
    if (!enabled) {
      hidePopover()
      return
    }
    let selectionFrame: number | null = null
    const scheduleUpdate = () => {
      if (selectionFrame !== null) cancelAnimationFrame(selectionFrame)
      selectionFrame = requestAnimationFrame(() => {
        selectionFrame = null
        updateFromSelection()
      })
    }
    const handleSelectionChange = () => {
      // Defer to allow the selection to fully settle (important on mobile).
      scheduleUpdate()
    }

    const handleMouseUp = () => {
      scheduleUpdate()
    }

    const handleScrollOrResize = () => {
      if (selectionFrame !== null) cancelAnimationFrame(selectionFrame)
      selectionFrame = null
      hidePopover()
    }

    document.addEventListener('selectionchange', handleSelectionChange)
    document.addEventListener('mouseup', handleMouseUp)
    window.addEventListener('scroll', handleScrollOrResize, true)
    window.addEventListener('resize', handleScrollOrResize)

    return () => {
      if (selectionFrame !== null) cancelAnimationFrame(selectionFrame)
      document.removeEventListener('selectionchange', handleSelectionChange)
      document.removeEventListener('mouseup', handleMouseUp)
      window.removeEventListener('scroll', handleScrollOrResize, true)
      window.removeEventListener('resize', handleScrollOrResize)
    }
  }, [enabled, updateFromSelection, hidePopover])

  useLayoutEffect(() => {
    if (!position || !popoverRef.current) return
    const halfWidth = popoverRef.current.getBoundingClientRect().width / 2
    const left = Math.max(
      halfWidth + POPOVER_VIEWPORT_PADDING,
      Math.min(
        position.left,
        window.innerWidth - halfWidth - POPOVER_VIEWPORT_PADDING,
      ),
    )
    const top = Math.max(POPOVER_VIEWPORT_PADDING, position.top)
    if (left !== position.left || top !== position.top)
      setPosition({ left, top })
  }, [position, onAsk])

  const handleQuoteClick = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (!selectedText) return
      onQuote(selectedText)
      window.getSelection()?.removeAllRanges()
      hidePopover()
    },
    [selectedText, onQuote, hidePopover],
  )

  const handleAskClick = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (!selectedText || !onAsk) return
      onAsk(selectedText)
      window.getSelection()?.removeAllRanges()
      hidePopover()
    },
    [selectedText, onAsk, hidePopover],
  )

  if (!enabled || !position) return null

  // The position is relative to the window, but inside a transformed
  // ancestor such as an open sidebar a fixed element is placed relative to
  // that ancestor, so the toolbar renders on the body instead.
  return createPortal(
    <div
      ref={popoverRef}
      role="toolbar"
      aria-label="Selection actions"
      style={{
        position: 'fixed',
        top: position.top,
        left: position.left,
        transform: 'translateX(-50%)',
        zIndex: 50,
      }}
      onMouseDown={(e) => {
        // Prevent losing the selection when clicking the popover.
        e.preventDefault()
      }}
      className="hidden items-center gap-1 rounded-full border border-border-subtle bg-surface-chat p-0.5 shadow-md md:flex"
    >
      <button
        type="button"
        onClick={handleQuoteClick}
        className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium text-content-primary transition-colors hover:bg-surface-chat-background"
      >
        <TfQuote className="h-4 w-4" aria-hidden="true" />
        <span>Quote</span>
      </button>
      {onAsk && (
        <button
          type="button"
          onClick={handleAskClick}
          className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium text-content-primary transition-colors hover:bg-surface-chat-background"
        >
          <TfChat2Animated className="h-4 w-4" aria-hidden="true" />
          <span>Ask</span>
        </button>
      )}
      <ReadAloudButton content={selectedText} variant="menu" />
    </div>,
    document.body,
  )
}
