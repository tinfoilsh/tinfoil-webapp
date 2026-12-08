import { CONSTANTS } from './constants'

export type SidebarSectionBounds = {
  // Where the section begins in the scrolled content. A pinned header
  // reports where it is pinned rather than where it sits, so an element in
  // the flow just before it stands in for it.
  start: HTMLElement
  // The section's last element.
  end: HTMLElement
  // How much of the top of the view headers pinned above the section cover.
  coveredTop?: number
}

// Scrolls the sidebar the least it takes to show an opening section: its
// header first, then as much of what it holds as fits below the header.
export function revealSidebarSection(
  scroller: HTMLElement,
  { start, end, coveredTop = 0 }: SidebarSectionBounds,
  behavior?: ScrollBehavior,
): void {
  const scrolled = scroller.scrollTop
  const contentTop = scroller.getBoundingClientRect().top - scrolled
  const top = start.getBoundingClientRect().top - contentTop - coveredTop
  const bottom = end.getBoundingClientRect().bottom - contentTop
  const next =
    top < scrolled
      ? top
      : Math.min(top, Math.max(scrolled, bottom - scroller.clientHeight))
  if (Math.abs(next - scrolled) < CONSTANTS.CHAT_SCROLL_ROUNDING_PX) return
  scroller.scrollTo({ top: next, behavior })
}
