import { ChatInput } from '@/components/chat/chat-input'
import { fireEvent, render, screen } from '@testing-library/react'
import { createRef, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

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

const IPHONE_USER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const ANDROID_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Mobile Safari/537.36'

function mockMatchMedia(matches: boolean | ((query: string) => boolean)) {
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    matches: typeof matches === 'function' ? matches(query) : matches,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
}

function mockPhone() {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE_USER_AGENT)
  mockMatchMedia(false)
}

function renderChatInput(handleSubmit = vi.fn(), initialInput = 'hello') {
  function Input() {
    const [input, setInput] = useState(initialInput)
    return (
      <ChatInput
        chatId=""
        input={input}
        setInput={setInput}
        handleSubmit={handleSubmit}
        loadingState="idle"
        cancelGeneration={vi.fn()}
        inputRef={createRef<HTMLTextAreaElement>()}
        handleInputFocus={vi.fn()}
        inputMinHeight="40px"
        isDarkMode
      />
    )
  }
  render(<Input />)
  return {
    handleSubmit,
    textarea: screen.getByRole('textbox') as HTMLTextAreaElement,
  }
}

describe('ChatInput Enter key handling', () => {
  it('submits on plain Enter', () => {
    const { handleSubmit, textarea } = renderChatInput()

    fireEvent.keyDown(textarea, { key: 'Enter' })

    expect(handleSubmit).toHaveBeenCalledOnce()
  })

  it('does not submit while an IME composition is active', () => {
    const { handleSubmit, textarea } = renderChatInput()

    fireEvent.keyDown(textarea, { key: 'Enter', isComposing: true })

    expect(handleSubmit).not.toHaveBeenCalled()
  })

  it('does not submit on the IME process keyCode 229', () => {
    const { handleSubmit, textarea } = renderChatInput()

    fireEvent.keyDown(textarea, { key: 'Enter', keyCode: 229 })

    expect(handleSubmit).not.toHaveBeenCalled()
  })

  it('does not submit on Shift+Enter', () => {
    const { handleSubmit, textarea } = renderChatInput()

    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true })

    expect(handleSubmit).not.toHaveBeenCalled()
  })

  it('inserts a new line on plain Enter on phones', () => {
    mockPhone()
    const { handleSubmit, textarea } = renderChatInput()

    const notCancelled = fireEvent.keyDown(textarea, { key: 'Enter' })

    expect(notCancelled).toBe(true)
    expect(handleSubmit).not.toHaveBeenCalled()
  })

  it('submits on Cmd+Enter on phones', () => {
    mockPhone()
    const { handleSubmit, textarea } = renderChatInput()

    fireEvent.keyDown(textarea, { key: 'Enter', metaKey: true })

    expect(handleSubmit).toHaveBeenCalledOnce()
  })

  it('submits on plain Enter when a desktop panel spoofs a mobile user agent', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ANDROID_USER_AGENT)
    mockMatchMedia((query) => query === '(hover: hover) and (pointer: fine)')
    const { handleSubmit, textarea } = renderChatInput()

    const notCancelled = fireEvent.keyDown(textarea, { key: 'Enter' })

    expect(notCancelled).toBe(false)
    expect(handleSubmit).toHaveBeenCalledOnce()
  })

  it('keeps the text box focused after sending with the button on phones', () => {
    mockPhone()
    const { handleSubmit, textarea } = renderChatInput()
    expect(textarea).toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    expect(handleSubmit).toHaveBeenCalledOnce()
    expect(textarea).toHaveFocus()
  })

  it('blurs the text box after sending with the button on desktop', () => {
    const { handleSubmit, textarea } = renderChatInput()
    expect(textarea).toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    expect(handleSubmit).toHaveBeenCalledOnce()
    expect(textarea).not.toHaveFocus()
  })

  it('formats and continues bullets while preserving text after the caret', () => {
    const { handleSubmit, textarea } = renderChatInput(
      vi.fn(),
      'Notes:\n*First item\nLast line',
    )
    const markerEnd = 'Notes:\n*'.length
    textarea.setSelectionRange(markerEnd, markerEnd)

    fireEvent.keyDown(textarea, { key: ' ' })

    expect(textarea).toHaveValue('Notes:\n  •  First item\nLast line')
    expect(textarea.selectionStart).toBe('Notes:\n  •  '.length)
    const split = 'Notes:\n  •  First'.length
    textarea.setSelectionRange(split, split)
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true })

    expect(textarea).toHaveValue('Notes:\n  •  First\n  •   item\nLast line')
    expect(textarea.selectionStart).toBe('Notes:\n  •  First\n  •  '.length)
    expect(textarea.selectionEnd).toBe(textarea.selectionStart)
    expect(handleSubmit).not.toHaveBeenCalled()
  })

  it('continues numbered lists on Enter on phones', () => {
    mockPhone()
    const { handleSubmit, textarea } = renderChatInput(vi.fn(), '9. Draft')
    textarea.setSelectionRange(textarea.value.length, textarea.value.length)

    fireEvent.keyDown(textarea, { key: 'Enter' })

    expect(textarea).toHaveValue('9. Draft\n10. ')
    expect(textarea.selectionStart).toBe(textarea.value.length)
    expect(handleSubmit).not.toHaveBeenCalled()
  })

  it('lets native editing replace a selection instead of inserting a list marker', () => {
    const { textarea } = renderChatInput(vi.fn(), '* draft')
    textarea.setSelectionRange(1, textarea.value.length)

    const notCancelled = fireEvent.keyDown(textarea, { key: ' ' })

    expect(notCancelled).toBe(true)
    expect(textarea).toHaveValue('* draft')
    expect(textarea.selectionStart).toBe(1)
    expect(textarea.selectionEnd).toBe(textarea.value.length)
  })
})
