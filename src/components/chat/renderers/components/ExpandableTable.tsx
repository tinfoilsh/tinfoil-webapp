'use client'

import { CONSTANTS } from '@/components/chat/constants'
import {
  TfChevronLeftAnimated,
  TfChevronRightAnimated,
} from '@tinfoilsh/tinfoil-icons/animated'
import { useEffect, useRef, useState } from 'react'

interface ExpandableTableProps {
  children: React.ReactNode
}

export function ExpandableTable({ children }: ExpandableTableProps) {
  const [isExpanded, setIsExpanded] = useState(false)
  const [overflows, setOverflows] = useState(false)
  const [isMobile, setIsMobile] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const tableRef = useRef<HTMLTableElement>(null)

  useEffect(() => {
    const checkMobile = () =>
      setIsMobile(window.innerWidth < CONSTANTS.MOBILE_BREAKPOINT)
    checkMobile()
    window.addEventListener('resize', checkMobile)
    return () => window.removeEventListener('resize', checkMobile)
  }, [])

  useEffect(() => {
    const container = containerRef.current
    const table = tableRef.current
    if (!container || !table) return
    const observer = new ResizeObserver(() => {
      setOverflows(container.scrollWidth > container.clientWidth)
    })
    observer.observe(container)
    observer.observe(table)
    return () => observer.disconnect()
  }, [])

  const toggle = () => setIsExpanded((prev) => !prev)

  const chevronBase =
    'pointer-events-auto flex h-7 w-7 items-center justify-center rounded-full border border-border-subtle bg-white text-content-secondary shadow hover:text-content-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-strong dark:bg-zinc-800'

  const collapsed = overflows && !isExpanded
  const expanded = isExpanded && !isMobile

  // On mobile, tables stay within bounds and scroll horizontally inside their container
  const showExpandControls = (overflows || isExpanded) && !isMobile

  return (
    <div
      className={`table-breakout group/table relative my-4 ${collapsed && !isMobile ? 'rounded-lg border border-border-subtle' : ''}`}
      style={expanded ? { width: 'calc(100cqw - 2rem)' } : undefined}
    >
      <div
        ref={containerRef}
        tabIndex={overflows ? 0 : undefined}
        role="group"
        aria-label={
          overflows ? 'Table, scroll horizontally to see more' : 'Table'
        }
        className="relative z-0 overflow-x-auto"
      >
        <table
          ref={tableRef}
          className="my-0 w-full divide-y divide-border-subtle [overflow-wrap:anywhere]"
        >
          {children}
        </table>
      </div>

      {showExpandControls && (
        <div className="pointer-events-none absolute inset-0 z-10">
          <button
            type="button"
            onClick={toggle}
            aria-expanded={isExpanded}
            className={`${chevronBase} absolute left-1.5 top-1/2 -translate-y-1/2 ${expanded ? 'opacity-0 transition-opacity focus:opacity-100 group-focus-within/table:opacity-100 group-hover/table:opacity-100' : ''}`}
            aria-label={collapsed ? 'Expand table' : 'Collapse table'}
          >
            {collapsed ? (
              <TfChevronLeftAnimated className="h-4 w-4" aria-hidden="true" />
            ) : (
              <TfChevronRightAnimated className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={toggle}
            aria-expanded={isExpanded}
            className={`${chevronBase} absolute right-1.5 top-1/2 -translate-y-1/2 ${expanded ? 'opacity-0 transition-opacity focus:opacity-100 group-focus-within/table:opacity-100 group-hover/table:opacity-100' : ''}`}
            aria-label={collapsed ? 'Expand table' : 'Collapse table'}
          >
            {collapsed ? (
              <TfChevronRightAnimated className="h-4 w-4" aria-hidden="true" />
            ) : (
              <TfChevronLeftAnimated className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      )}
    </div>
  )
}
