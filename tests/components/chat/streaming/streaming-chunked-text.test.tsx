import { StreamingChunkedText } from '@/components/chat/renderers/components/StreamingChunkedText'
import { StreamingContentWrapper } from '@/components/chat/renderers/components/StreamingContentWrapper'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { replyText } from '../reply-text'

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
    expect(screen.getByText(replyText('Hi there'))).toBeVisible()
    expect(container).toHaveTextContent('const ready = true')
  })

  it('fades in only the words new to an update, also once a code block splits the text', () => {
    const { rerender } = render(view('Hello there', true))
    const hello = screen.getByText('Hello')
    const there = screen.getByText('there')

    rerender(view('Hello there friend', true))
    expect(screen.getByText('Hello')).toBe(hello)
    expect(screen.getByText('there')).toBe(there)
    expect(screen.getByText('friend')).toBeInTheDocument()

    rerender(view('Hello there friend\n\n```js\nconst a = 1\n```', true))
    expect(screen.getByText('Hello')).toBe(hello)
    expect(screen.getByText('there')).toBe(there)

    rerender(view('Hello there friend\n\n```js\nconst a = 1\n```', false))
    expect(screen.getByText('Hello there friend').tagName).toBe('P')
  })
})
