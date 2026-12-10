import { revealSidebarSection } from '@/components/chat/sidebar-scroll'
import { expect, it } from 'vitest'

const VIEW_HEIGHT_PX = 500
const CONTENT_HEIGHT_PX = 2000
// Where the sidebar's scroll area starts in the window, below its logo.
const SCROLL_AREA_TOP_PX = 64
const PINNED_HEADER_PX = 52
const SECTION_HEADER_PX = 52

// A sidebar laid out as a browser lays it out: the view is as tall as the
// test makes it, everything in it moves as it scrolls, and it never scrolls
// past either end.
function sidebar(scrolled: number) {
  let scrollTop = scrolled
  const scroller = document.createElement('div')
  Object.defineProperties(scroller, {
    clientHeight: { get: () => VIEW_HEIGHT_PX },
    scrollTop: {
      get: () => scrollTop,
      set: (top: number) => {
        scrollTop = Math.max(
          0,
          Math.min(top, CONTENT_HEIGHT_PX - VIEW_HEIGHT_PX),
        )
      },
    },
  })
  scroller.getBoundingClientRect = () =>
    new DOMRect(0, SCROLL_AREA_TOP_PX, 0, VIEW_HEIGHT_PX)
  // An element that takes the content from `top` to `bottom`.
  const element = (top: number, bottom: number) => {
    const placed = document.createElement('div')
    placed.getBoundingClientRect = () =>
      new DOMRect(0, SCROLL_AREA_TOP_PX + top - scrollTop, 0, bottom - top)
    return placed
  }
  return {
    scroller,
    // Opens a section from `top` to `bottom` as Projects is laid out: a
    // marker where the section begins, then its header, then its panel.
    reveal(top: number, bottom: number, coveredTop?: number) {
      revealSidebarSection(scroller, {
        start: element(top, top),
        end: element(top + SECTION_HEADER_PX, bottom),
        coveredTop,
      })
      return scrollTop
    },
  }
}

it('brings the header of a section opened after scrolling past it to the top of the view', () => {
  // Taller than the view, so lining up its end would hide the header.
  expect(sidebar(1200).reveal(400, 1400)).toBe(400)
})

it('scrolls just far enough to show a section that opens out of view below', () => {
  expect(sidebar(0).reveal(400, 700)).toBe(700 - VIEW_HEIGHT_PX)
})

it('stops at the header of a section too tall to show whole', () => {
  expect(sidebar(0).reveal(400, 1500)).toBe(400)
})

it('leaves the view where it is when the opened section already shows', () => {
  expect(sidebar(100).reveal(200, 450)).toBe(100)
})

it('keeps a section clear of the headers pinned over the top of the view', () => {
  expect(sidebar(1200).reveal(1000, 1400, PINNED_HEADER_PX)).toBe(
    1000 - PINNED_HEADER_PX,
  )
  expect(sidebar(0).reveal(600, 1600, PINNED_HEADER_PX)).toBe(
    600 - PINNED_HEADER_PX,
  )
})
