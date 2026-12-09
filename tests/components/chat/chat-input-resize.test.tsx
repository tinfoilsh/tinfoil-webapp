import { ChatInput } from '@/components/chat/chat-input'
import { setChatTextSize } from '@/components/chat/hooks/use-chat-text-size'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createRef, useState, type ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/components/project', () => ({
  ProjectModeBanner: () => null,
  useProject: () => ({
    isProjectMode: false,
    activeProject: null,
    loadingProject: false,
  }),
}))

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}))

// Visual viewport height with the on-screen keyboard open.
const VIEWPORT_HEIGHT_PX = 400
const TEXT_CONTENT_HEIGHT_PX = 1000
const MESSAGE = 'A long message that fills the text box'
// Simulated height of the text box's content, which a test changes as a
// layout change would.
let textContentHeight = TEXT_CONTENT_HEIGHT_PX

type ResizeEntry = { callback: () => void; targets: Set<Element> }
const resizeObservers = new Set<ResizeEntry>()

class FakeResizeObserver {
  private readonly entry: ResizeEntry

  constructor(callback: () => void) {
    this.entry = { callback, targets: new Set() }
    resizeObservers.add(this.entry)
  }

  observe(target: Element) {
    this.entry.targets.add(target)
  }

  unobserve(target: Element) {
    this.entry.targets.delete(target)
  }

  disconnect() {
    resizeObservers.delete(this.entry)
  }
}

function notifyResize(target: Element) {
  for (const { callback, targets } of [...resizeObservers]) {
    if (targets.has(target)) callback()
  }
}

const pendingFrames = new Map<number, FrameRequestCallback>()
let nextFrameId = 1

function flushFrames() {
  const callbacks = [...pendingFrames.values()]
  pendingFrames.clear()
  for (const callback of callbacks) callback(performance.now())
}

// Simulated layout of the input area outside the textarea: a fixed toolbar
// and padding, plus a row for attachment previews while one is rendered.
const BASE_CHROME_HEIGHT_PX = 150
const ATTACHMENT_ROW_HEIGHT_PX = 100
const ATTACHMENT_NAME = 'photo.png'

const textareaHeight = (textarea: HTMLTextAreaElement | null) =>
  Number.parseFloat(textarea?.style.height ?? '') || 0

const chromeHeight = (inputArea: Element) =>
  BASE_CHROME_HEIGHT_PX +
  (inputArea.querySelector(`[aria-label="Remove ${ATTACHMENT_NAME}"]`)
    ? ATTACHMENT_ROW_HEIGHT_PX
    : 0)

beforeEach(() => {
  textContentHeight = TEXT_CONTENT_HEIGHT_PX
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = nextFrameId++
    pendingFrames.set(id, callback)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    pendingFrames.delete(id)
  })
  Object.defineProperty(window, 'visualViewport', {
    configurable: true,
    value: Object.assign(new EventTarget(), {
      height: VIEWPORT_HEIGHT_PX,
      scale: 1,
    }),
  })
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: Element) {
      const height =
        this instanceof HTMLTextAreaElement
          ? textareaHeight(this)
          : this.hasAttribute('data-chat-input-area')
            ? chromeHeight(this) +
              textareaHeight(this.querySelector('textarea'))
            : 0
      return {
        height,
        width: 0,
        top: 0,
        left: 0,
        bottom: height,
        right: 0,
      } as DOMRect
    },
  )
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(
    function (this: Element) {
      return this instanceof HTMLTextAreaElement ? textContentHeight : 0
    },
  )
})

afterEach(() => {
  pendingFrames.clear()
  resizeObservers.clear()
  delete (window as { visualViewport?: VisualViewport }).visualViewport
})

function ChatInputInArea(
  overrides: Partial<ComponentProps<typeof ChatInput>> = {},
) {
  return (
    <div data-chat-input-area>
      <ChatInput
        chatId=""
        input={MESSAGE}
        setInput={vi.fn()}
        handleSubmit={vi.fn()}
        loadingState="idle"
        cancelGeneration={vi.fn()}
        inputRef={createRef<HTMLTextAreaElement>()}
        handleInputFocus={vi.fn()}
        inputMinHeight="40px"
        isDarkMode
        hasMessages
        {...overrides}
      />
    </div>
  )
}

describe('ChatInput height cap', () => {
  it('keeps a long draft the same height when the user pinches to zoom', () => {
    render(<ChatInputInArea />)
    flushFrames()
    const textarea = screen.getByRole('textbox')
    expect(textarea.style.height).toBe('226px')

    const viewport = window.visualViewport!
    Object.assign(viewport, { height: VIEWPORT_HEIGHT_PX / 2, scale: 2 })
    viewport.dispatchEvent(new Event('resize'))
    flushFrames()

    expect(textarea.style.height).toBe('226px')
  })

  it('shrinks the text box when an attachment grows the input area', () => {
    const { container, rerender } = render(<ChatInputInArea />)
    flushFrames()
    const textarea = screen.getByRole('textbox')
    expect(textarea.style.height).toBe('226px')

    rerender(
      <ChatInputInArea
        processedDocuments={[
          { id: 'photo-1', name: ATTACHMENT_NAME, time: new Date() },
        ]}
        removeDocument={vi.fn()}
      />,
    )
    expect(
      screen.getByRole('button', { name: `Remove ${ATTACHMENT_NAME}` }),
    ).toBeInTheDocument()
    notifyResize(container.querySelector('[data-chat-input-area]')!)
    flushFrames()

    expect(textarea.style.height).toBe('126px')
  })
})

describe('ChatInput text size', () => {
  it('re-measures the text box when the conversation text size changes', () => {
    const shortTextHeight = 60
    const sameTextLargerHeight = 90
    textContentHeight = shortTextHeight
    render(<ChatInputInArea />)
    flushFrames()
    const textarea = screen.getByRole('textbox')
    expect(textarea.style.height).toBe(`${shortTextHeight}px`)

    textContentHeight = sameTextLargerHeight
    act(() => setChatTextSize('xx-large'))
    flushFrames()

    expect(textarea.style.height).toBe(`${sameTextLargerHeight}px`)
  })
})

function TypedChatInput() {
  const [input, setInput] = useState(MESSAGE)
  return <ChatInputInArea input={input} setInput={setInput} />
}

describe('ChatInput caret visibility', () => {
  it('scrolls a capped text box to the line typed at its end', () => {
    render(<TypedChatInput />)
    flushFrames()
    const textarea = screen.getByRole<HTMLTextAreaElement>('textbox')
    expect(textarea).toHaveFocus()
    textarea.scrollTop = 0

    fireEvent.change(textarea, { target: { value: `${MESSAGE} and more` } })

    expect(textarea.style.overflowY).toBe('auto')
    expect(textarea.scrollTop).toBe(TEXT_CONTENT_HEIGHT_PX)
  })

  it('keeps the scroll position while typing earlier in the message', () => {
    const scrollTop = 40
    const prefix = 'Also '
    render(<TypedChatInput />)
    flushFrames()
    const textarea = screen.getByRole<HTMLTextAreaElement>('textbox')
    expect(textarea).toHaveFocus()
    textarea.scrollTop = scrollTop
    textarea.style.overflowY = ''

    fireEvent.change(textarea, {
      target: {
        value: `${prefix}${MESSAGE}`,
        selectionStart: prefix.length,
        selectionEnd: prefix.length,
      },
    })
    flushFrames()

    expect(textarea.style.overflowY).toBe('auto')
    expect(textarea.selectionEnd).toBe(prefix.length)
    expect(textarea.scrollTop).toBe(scrollTop)
  })
})
