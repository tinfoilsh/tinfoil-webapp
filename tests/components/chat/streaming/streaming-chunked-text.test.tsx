import { StreamingChunkedText } from '@/components/chat/renderers/components/StreamingChunkedText'
import { StreamingContentWrapper } from '@/components/chat/renderers/components/StreamingContentWrapper'
import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { replyText } from '../reply-text'

// The animation frames the page asked for, which run when a test draws one.
let frames: Map<number, FrameRequestCallback>
let frameTime: number
beforeEach(() => {
  frames = new Map()
  frameTime = 0
  let requested = 0
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++requested, callback)
    return requested
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    frames.delete(id)
  })
})

const FRAME_MS = 16

// Draws the next animation frame, running the callbacks asked for before it.
function draw() {
  const due = [...frames.values()]
  frames.clear()
  frameTime += FRAME_MS
  act(() => {
    for (const callback of due) callback(frameTime)
  })
}

const view = (content: string, isStreaming: boolean) => (
  <StreamingContentWrapper isStreaming={isStreaming}>
    <StreamingChunkedText
      content={content}
      isDarkMode={false}
      isStreaming={isStreaming}
    />
  </StreamingContentWrapper>
)

describe('StreamingChunkedText', () => {
  it('renders and updates short live text next to a code block', () => {
    const content = '```js\nconst ready = true\n```\nHi'
    const { container, rerender } = render(view(content, true))

    expect(container).toHaveTextContent('const ready = true')
    expect(container).toHaveTextContent('Hi')
    expect(screen.getByText('Hi')).toBeVisible()
    rerender(view(`${content} there`, true))
    while (frames.size) draw()
    expect(screen.getByText(replyText('Hi there'))).toBeVisible()
    expect(container).toHaveTextContent('const ready = true')
  })

  it('shows text that arrives at once a word at a time, also once the reply ends', () => {
    const first = 'Hello'
    const reply = `${first} there, this reply arrived all at once and goes on.`
    const { container, rerender } = render(view(first, true))

    rerender(view(reply, false))
    expect(container.textContent).toBe(first)

    const shown = [first]
    while (frames.size) {
      draw()
      shown.push(container.textContent ?? '')
    }
    expect(shown.at(-1)).toBe(reply)
    for (const [index, text] of shown.entries()) {
      expect(reply.startsWith(text)).toBe(true)
      // Each frame shows more, and ends where a word does.
      if (index > 0)
        expect(text.length).toBeGreaterThan(shown[index - 1].length)
      expect(text.length === reply.length || reply[text.length] === ' ').toBe(
        true,
      )
    }
    // A burst shows over several frames, not at once.
    expect(shown.length).toBeGreaterThan(3)
    // Once all of it shows, its words no longer render an element each.
    expect(screen.getByText(reply).tagName).toBe('P')
  })

  it('shows a change to a reply that is not streaming at once, and paces only what streams after it', () => {
    const { container, rerender } = render(view('Hello', false))

    rerender(view('Hello there', false))
    expect(container.textContent).toBe('Hello there')
    expect(frames.size).toBe(0)

    rerender(view('Hello there, continued', true))
    expect(container.textContent).toBe('Hello there')
    while (frames.size) draw()
    expect(container.textContent).toBe('Hello there, continued')
  })

  it('shows an edit at once while the end of a stream still shows', () => {
    const { container, rerender } = render(view('Hello', true))

    rerender(view('Hello there, the rest of the reply.', false))
    draw()
    expect(container.textContent).not.toBe(
      'Hello there, the rest of the reply.',
    )

    rerender(view('Goodbye, an edited reply.', false))
    expect(container.textContent).toBe('Goodbye, an edited reply.')
    expect(frames.size).toBe(0)
  })

  it('fades in only the words new to an update, also once a code block splits the text', () => {
    const { rerender } = render(view('Hello there', true))
    const hello = screen.getByText('Hello')
    const there = screen.getByText('there')

    rerender(view('Hello there friend', true))
    while (frames.size) draw()
    expect(screen.getByText('Hello')).toBe(hello)
    expect(screen.getByText('there')).toBe(there)
    expect(screen.getByText('friend')).toBeInTheDocument()

    rerender(view('Hello there friend\n\n```js\nconst a = 1\n```', true))
    while (frames.size) draw()
    expect(screen.getByText('Hello')).toBe(hello)
    expect(screen.getByText('there')).toBe(there)

    rerender(view('Hello there friend\n\n```js\nconst a = 1\n```', false))
    expect(screen.getByText('Hello there friend').tagName).toBe('P')
  })
})
