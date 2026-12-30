import {
  asSpoken,
  lettersOf,
} from '@/components/chat/hooks/use-spoken-messages'
import { DefaultMessageRenderer } from '@/components/chat/renderers/default/DefaultMessageRenderer'
import { SpeechProvider } from '@/components/chat/speech-context'
import type {
  Message,
  TimelineBlock,
  TimelineThinkingBlock,
} from '@/components/chat/types'
import type { BaseModel } from '@/config/models'
import { publish } from '@/services/harness/runtime'
import type {
  Annotation,
  ToolDisplay,
  TimelineBlock as WireBlock,
} from '@/services/harness/types'
import {
  messageView,
  type ShownMessage as WireMessage,
} from '@/services/harness/view-model'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { describe, expect, it, vi, type Mock } from 'vitest'
import { replyText } from './reply-text'

const model = {
  id: 'current-model',
  label: 'Current Model',
  shortLabel: 'Current',
  compactLabel: 'Current',
  icon: '',
  description: '',
  badges: [],
  reasoning: null,
  deprecated: false,
  multimodal: false,
} satisfies BaseModel

const Renderer = DefaultMessageRenderer.render

const openMoreActions = () =>
  fireEvent.click(screen.getByRole('button', { name: 'More actions' }))

const getDeleteConfirmation = (title: string) =>
  screen.getByRole('alertdialog', { name: title })

const confirmDelete = (title: string) =>
  fireEvent.click(
    within(getDeleteConfirmation(title)).getByRole('button', {
      name: 'Delete',
    }),
  )

const renderMessage = (message: Message, hideActions = false) =>
  render(
    <Renderer
      message={message}
      messageIndex={0}
      model={model}
      isDarkMode={false}
      hideActions={hideActions}
    />,
  )

describe('DefaultMessageRenderer words of a user message', () => {
  const wordElements = (message: Message) => {
    const view = render(
      <Renderer
        message={message}
        messageIndex={0}
        model={model}
        isDarkMode={false}
        isLastMessage
        isStreaming
      />,
    )
    const text = view.getByText((_, element) => {
      return (
        element?.tagName === 'DIV' &&
        element.textContent === message.content &&
        !element.querySelector('div')
      )
    })
    return [...text.querySelectorAll('span')].map((word) => word.textContent)
  }
  const typed: Message = {
    role: 'user',
    content: 'Which door is it?',
    timestamp: new Date('2026-12-19T09:00:00.000Z'),
  }

  it('gives each word of a message that is being heard an element of its own, to show as it is heard', () => {
    expect(wordElements({ ...typed, isBeingHeard: true })).toEqual([
      'Which ',
      'door ',
      'is ',
      'it?',
    ])
  })

  it('writes a typed message as one text, also while its reply streams', () => {
    expect(wordElements(typed)).toEqual([])
  })
})

describe('DefaultMessageRenderer spoken turn with speakers', () => {
  const typed = (content: string): Message => ({
    role: 'user',
    content,
    timestamp: new Date('2026-12-21T09:00:00.000Z'),
  })
  // A question as the chat keeps what was heard: the words, and beside them
  // who said each part.
  const spoken = (...parts: [speaker: number, text: string][]): Message => ({
    ...typed(parts.map(([, text]) => text).join('\n\n')),
    spoken: parts.map(([speaker, text]) => ({ speaker, text })),
  })
  // The bubble whose own words are these, and the shade it is given.
  const shadeOf = (words: string) =>
    screen.getByText(words).getAttribute('data-speaker-shade')

  it('shows the words of the one speaker as typed ones', () => {
    const view = renderMessage(spoken([1, 'Which door is it?']))

    expect(view.container.textContent).toContain('Which door is it?')
    expect(view.container.querySelector('[data-speaker-shade]')).toBeNull()
  })

  it('dims the words the voice session overheard, and no others', () => {
    const view = renderMessage({
      ...typed('Are you coming tonight?\n\nTin, how far is it?'),
      spoken: [
        { speaker: 1, text: 'Are you coming tonight?', overheard: true },
        { speaker: 1, text: 'Tin, how far is it?' },
      ],
    })

    const dimmed = view.container.querySelectorAll('[data-overheard]')
    expect(dimmed).toHaveLength(1)
    expect(dimmed[0].textContent).toContain('Are you coming tonight?')
    expect(dimmed[0].className).toContain('opacity-50')
    expect(screen.getByText('Tin, how far is it?').className).not.toContain(
      'opacity-50',
    )
  })

  it('dims a question that was overheard whole', () => {
    const view = renderMessage({
      ...typed('Are you coming tonight?'),
      spoken: [
        { speaker: 1, text: 'Are you coming tonight?', overheard: true },
      ],
    })

    expect(view.container.querySelectorAll('[data-overheard]')).toHaveLength(1)
  })

  it('shows, copies and edits a typed message that reads like a named line as it was typed', () => {
    const writeText = vi.fn()
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const words = 'Speaker 2: is how the note began.\nSpeaker 1: and so on.'
    const view = render(
      <Renderer
        message={typed(words)}
        messageIndex={0}
        model={model}
        isDarkMode={false}
        onEditMessage={vi.fn()}
      />,
    )

    expect(view.container.querySelector('[data-speaker-shade]')).toBeNull()
    expect(view.container.textContent).toContain('Speaker 2:')
    fireEvent.click(screen.getByRole('button', { name: 'Copy message' }))
    expect(writeText).toHaveBeenCalledExactlyOnceWith(words)
    fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
    expect(screen.getByRole('textbox', { name: 'Edit message' })).toHaveValue(
      words,
    )
  })

  it('draws the speakers the chat keeps beside the words, and copies the words as they are', () => {
    const writeText = vi.fn()
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const talk = spoken(
      [1, 'Speaker 2: is how the note began.'],
      [3, 'The blue one, I think.'],
    )
    renderMessage(talk)

    // The words are nobody's name even where they read like one.
    expect(shadeOf('Speaker 2: is how the note began.')).toBeNull()
    expect(shadeOf('The blue one, I think.')).toBe('green')
    fireEvent.click(screen.getByRole('button', { name: 'Copy message' }))
    expect(writeText).toHaveBeenCalledExactlyOnceWith(talk.content)
  })

  it('folds a stretch of talk only once it is taller than a typed message may be', () => {
    const talk = spoken([1, 'Which door is it?'], [2, 'The blue one, I think.'])
    const height = vi.spyOn(Element.prototype, 'scrollHeight', 'get')
    height.mockReturnValue(300)
    const plain = renderMessage(typed('Which door is it, do you think?'))
    expect(plain.getByRole('button', { name: 'Show more' })).toBeVisible()
    plain.unmount()
    const short = renderMessage(talk)
    expect(short.queryByRole('button', { name: 'Show more' })).toBeNull()
    short.unmount()

    height.mockReturnValue(600)
    renderMessage(talk)
    expect(screen.getByRole('button', { name: 'Show more' })).toBeVisible()
  })

  it('gives each speaker a bubble of their own words, and every one after the first a shade', () => {
    renderMessage(
      spoken(
        [1, 'Which door is it?'],
        [2, 'The blue one. It is on the left.'],
        [3, 'No, the red one is right.'],
      ),
    )

    expect(shadeOf('Which door is it?')).toBeNull()
    expect(shadeOf('The blue one. It is on the left.')).toBe('blue')
    expect(shadeOf('No, the red one is right.')).toBe('green')
  })

  it('sets another speaker apart when a turn is theirs alone, whatever the accent of the page', () => {
    act(() => publish({ profile: { accent: 'oak' } }))
    renderMessage(spoken([2, 'I can pick you up at eight.']))

    expect(shadeOf('I can pick you up at eight.')).toBe('blue')
  })
})

describe('DefaultMessageRenderer reply of a spoken conversation', () => {
  it('prints the reply as the voice reaches its words, after its run wrote it whole', async () => {
    const content = 'The second door, on the left. Mind the step.'
    const reply: Message = {
      id: 'reply-1',
      role: 'assistant',
      content,
      timestamp: new Date('2026-12-19T09:00:00.000Z'),
      timeline: [{ type: 'content', id: 'answer', content }],
    }
    const view = (message: Message, isStreaming: boolean) => (
      <Renderer
        message={message}
        messageIndex={1}
        model={model}
        isDarkMode={false}
        isLastMessage
        isStreaming={isStreaming}
      />
    )
    const page = render(view(asSpoken(reply, 0), true))
    expect(page.container).not.toHaveTextContent('The')

    for (const said of ['The second', 'The second door, on the left.']) {
      page.rerender(view(asSpoken(reply, lettersOf(said)), true))
      await waitFor(() =>
        expect(screen.getByText(replyText(said))).toBeInTheDocument(),
      )
      expect(page.container).not.toHaveTextContent('Mind')
    }

    // The voice said it all: the chat shows the reply as it holds it.
    page.rerender(view(reply, false))
    await waitFor(() =>
      expect(screen.getByText(replyText(content))).toBeInTheDocument(),
    )
  })
})

describe('DefaultMessageRenderer streaming completion', () => {
  it('preserves rendered content and table scroll position when a response finishes', () => {
    const content =
      '| First column | Second column |\n| --- | --- |\n| First value | Second value |\n\nThe response continues after the table.'
    const message: Message = {
      role: 'assistant',
      content,
      timestamp: new Date('2026-10-12T00:00:00.000Z'),
      timeline: [{ type: 'content', id: 'answer', content }],
    }
    const view = (isStreaming: boolean) => (
      <Renderer
        message={message}
        messageIndex={1}
        model={model}
        isDarkMode={false}
        isLastMessage
        isStreaming={isStreaming}
      />
    )
    const { rerender } = render(view(true))
    const table = screen.getByRole('group', { name: 'Table' })
    const tableScrollLeft = 120
    table.scrollLeft = tableScrollLeft
    const paragraph = screen.getByText(
      replyText('The response continues after the table.'),
    )

    rerender(view(false))

    expect(
      screen.getByText(replyText('The response continues after the table.')),
    ).toBe(paragraph)
    expect(screen.getByRole('group', { name: 'Table' })).toBe(table)
    expect(table.scrollLeft).toBe(tableScrollLeft)
    expect(screen.getByRole('button', { name: 'Copy message' })).toBeVisible()
  })
})

describe('DefaultMessageRenderer metadata', () => {
  it('does not show assistant metadata on user messages', () => {
    renderMessage({
      role: 'user',
      content: 'Hello',
      timestamp: new Date('2026-08-07T00:00:00.000Z'),
    })

    expect(screen.queryByText('Encrypted')).not.toBeInTheDocument()
    expect(screen.queryByText('Current Model')).not.toBeInTheDocument()
  })

  it('shows the persisted model name and encrypted under responses', () => {
    const message: Message = {
      role: 'assistant',
      content: 'Hello',
      modelDisplayName: 'Retired Model',
      timestamp: new Date('2026-08-07T00:00:01.000Z'),
    }
    const { rerender } = renderMessage(message)

    expect(screen.getByText('Retired Model')).toBeInTheDocument()
    expect(screen.getByText('Encrypted')).toBeInTheDocument()
    expect(screen.queryByText('Current Model')).not.toBeInTheDocument()

    rerender(
      <Renderer
        message={{ ...message, modelDisplayName: undefined }}
        messageIndex={0}
        model={model}
        isDarkMode={false}
      />,
    )
    expect(screen.queryByText('Retired Model')).not.toBeInTheDocument()
    expect(screen.getByText('Encrypted')).toBeInTheDocument()
    expect(screen.queryByText('Current Model')).not.toBeInTheDocument()
  })

  it('does not show metadata for an empty cancelled response', () => {
    renderMessage({
      role: 'assistant',
      content: '',
      modelDisplayName: 'Retired Model',
      timestamp: new Date('2026-08-07T00:00:01.000Z'),
    })

    expect(screen.queryByText('Retired Model')).not.toBeInTheDocument()
    expect(screen.queryByText('Encrypted')).not.toBeInTheDocument()
  })

  it('shows response metadata when actions are hidden', () => {
    renderMessage(
      {
        role: 'assistant',
        content: 'Hello',
        modelDisplayName: 'Retired Model',
        timestamp: new Date('2026-08-07T00:00:01.000Z'),
      },
      true,
    )

    expect(screen.getByText('Retired Model')).toBeInTheDocument()
    expect(screen.getByText('Encrypted')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Read aloud' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Copy message' }),
    ).not.toBeInTheDocument()
  })
})

describe('DefaultMessageRenderer message actions', () => {
  const assistantMessage: Message = {
    role: 'assistant',
    content: 'Half of an answer',
    timestamp: new Date('2026-08-07T00:00:01.000Z'),
    timeline: [
      { type: 'content', id: 'content-0', content: 'Half of an answer' },
    ],
  }

  describe.each<{ name: string; attachmentFields: Partial<Message> }>([
    {
      name: 'document',
      attachmentFields: {
        attachments: [
          {
            id: 'document-1',
            type: 'document',
            fileName: 'notes.txt',
            textContent: 'Meeting notes',
          },
        ],
      },
    },
    {
      name: 'image',
      attachmentFields: {
        attachments: [
          {
            id: 'image-1',
            type: 'image',
            fileName: 'photo.png',
            mimeType: 'image/png',
            base64: 'aW1hZ2U=',
          },
        ],
      },
    },
  ])('$name-only messages', ({ attachmentFields }) => {
    const message: Message = {
      role: 'user',
      content: '',
      timestamp: new Date('2026-08-07T00:00:00.000Z'),
      ...attachmentFields,
    }

    it('offers message actions without a text bubble or copy button', () => {
      const messageIndex = 2
      const onDeleteMessage = vi.fn()
      const onForkMessage = vi.fn()
      const onRegenerateMessage = vi.fn()
      const onEditMessage = vi.fn()
      const props = {
        message,
        messageIndex,
        model,
        isDarkMode: false,
        onDeleteMessage,
        onForkMessage,
        onRegenerateMessage,
        onEditMessage,
      }
      const { container, rerender } = render(<Renderer {...props} />)

      expect(screen.getByRole('button', { name: 'Edit message' })).toBeVisible()
      expect(
        screen.queryByRole('button', { name: 'Copy message' }),
      ).not.toBeInTheDocument()
      expect(container.querySelector('.prose')).not.toBeInTheDocument()
      for (const [name, handler] of [
        ['Fork conversation from here', onForkMessage],
        ['Regenerate response', onRegenerateMessage],
      ] as const) {
        fireEvent.click(screen.getByRole('button', { name }))
        expect(handler).toHaveBeenCalledWith(messageIndex)
      }
      fireEvent.click(screen.getByRole('button', { name: 'Delete message' }))
      expect(onDeleteMessage).not.toHaveBeenCalled()
      confirmDelete('Delete message?')
      expect(onDeleteMessage).toHaveBeenCalledExactlyOnceWith(messageIndex)
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()

      rerender(<Renderer {...props} hideActions />)
      for (const name of [
        'Edit message',
        'Delete message',
        'Fork conversation from here',
        'Regenerate response',
        'Copy message',
      ]) {
        expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
      }
      expect(
        screen.getByText(
          message.timestamp.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
          }),
        ),
      ).toBeVisible()
    })

    it('lets the user cancel editing or add text to the prompt', () => {
      const messageIndex = 2
      const onEditMessage = vi.fn()
      render(
        <Renderer
          message={message}
          messageIndex={messageIndex}
          model={model}
          isDarkMode={false}
          onEditMessage={onEditMessage}
        />,
      )

      fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
      expect(screen.getByRole('textbox', { name: 'Edit message' })).toHaveValue(
        '',
      )
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(onEditMessage).not.toHaveBeenCalled()
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
      fireEvent.change(screen.getByRole('textbox', { name: 'Edit message' }), {
        target: { value: '  Summarize this attachment  ' },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      expect(onEditMessage).toHaveBeenCalledWith(
        messageIndex,
        'Summarize this attachment',
      )
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    })

    it('keeps the copy button when the attachment has accompanying text', () => {
      renderMessage({ ...message, content: 'Summarize this attachment' })
      expect(screen.getByRole('button', { name: 'Copy message' })).toBeVisible()
      expect(screen.getByText('Summarize this attachment')).toBeVisible()
    })
  })

  it('does not show actions for a message without text or attachments', () => {
    render(
      <Renderer
        message={{
          role: 'user',
          content: '',
          timestamp: new Date(),
          attachments: [],
        }}
        messageIndex={0}
        model={model}
        isDarkMode={false}
        onEditMessage={vi.fn()}
        onDeleteMessage={vi.fn()}
        onForkMessage={vi.fn()}
        onRegenerateMessage={vi.fn()}
      />,
    )

    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('does not delete a user message when the confirmation is cancelled', () => {
    const onDeleteMessage = vi.fn()
    render(
      <Renderer
        message={{
          role: 'user',
          content: 'Hello',
          timestamp: new Date('2026-08-07T00:00:00.000Z'),
        }}
        messageIndex={4}
        model={model}
        isDarkMode={false}
        onDeleteMessage={onDeleteMessage}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Delete message' }))
    fireEvent.click(
      within(getDeleteConfirmation('Delete message?')).getByRole('button', {
        name: 'Cancel',
      }),
    )
    expect(onDeleteMessage).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete message' })).toBeVisible()
  })

  it('closes a pending delete confirmation when the conversation becomes read-only', () => {
    const onDeleteMessage = vi.fn()
    const props = {
      message: {
        role: 'user' as const,
        content: 'Hello',
        timestamp: new Date('2026-08-07T00:00:00.000Z'),
      },
      messageIndex: 0,
      model,
      isDarkMode: false,
      onDeleteMessage,
    }
    const { rerender } = render(<Renderer {...props} />)

    fireEvent.click(screen.getByRole('button', { name: 'Delete message' }))
    expect(getDeleteConfirmation('Delete message?')).toBeInTheDocument()

    rerender(<Renderer {...props} hideActions />)

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(onDeleteMessage).not.toHaveBeenCalled()
  })

  it('closes an active edit when the conversation becomes read-only', () => {
    const message: Message = {
      role: 'user',
      content: 'Hello',
      timestamp: new Date('2026-08-07T00:00:00.000Z'),
    }
    const props = {
      message,
      messageIndex: 0,
      model,
      isDarkMode: false,
      onEditMessage: vi.fn(),
    }
    const { rerender } = render(<Renderer {...props} />)

    fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()

    rerender(<Renderer {...props} hideActions />)

    expect(
      screen.queryByRole('button', { name: 'Save' }),
    ).not.toBeInTheDocument()
  })

  it('deletes an assistant message with its own index', () => {
    const onDeleteMessage = vi.fn()
    render(
      <Renderer
        message={assistantMessage}
        messageIndex={3}
        model={model}
        isDarkMode={false}
        onDeleteMessage={onDeleteMessage}
      />,
    )

    openMoreActions()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete message' }))
    expect(onDeleteMessage).not.toHaveBeenCalled()
    confirmDelete('Delete response?')
    expect(onDeleteMessage).toHaveBeenCalledExactlyOnceWith(3)
  })

  // Continuing a reply drops the messages after it, so only the last
  // reply the service stopped offers it.
  it.each([
    [true, true],
    [false, false],
  ])(
    'offers to continue a reply the service stopped when it is the last: %s',
    (isLastMessage, offered) => {
      const onContinueAssistantMessage = vi.fn()
      render(
        <Renderer
          message={{ ...assistantMessage, isInterrupted: true }}
          messageIndex={3}
          model={model}
          isDarkMode={false}
          isLastMessage={isLastMessage}
          onContinueAssistantMessage={onContinueAssistantMessage}
        />,
      )

      expect(screen.getByText('Response stopped')).toBeInTheDocument()
      const continueButton = screen.queryByRole('button', {
        name: 'Continue response',
      })
      if (!offered) {
        expect(continueButton).not.toBeInTheDocument()
        return
      }
      fireEvent.click(continueButton!)
      expect(onContinueAssistantMessage).toHaveBeenCalledExactlyOnceWith(3)
    },
  )

  it('offers to continue a reply the model ran out of room for before it wrote any text', () => {
    const onContinueAssistantMessage = vi.fn()
    render(
      <Renderer
        message={{
          ...assistantMessage,
          content: '',
          thoughts: 'Working through the cases',
          isInterrupted: true,
          truncated: true,
        }}
        messageIndex={3}
        model={model}
        isDarkMode={false}
        isLastMessage
        onContinueAssistantMessage={onContinueAssistantMessage}
      />,
    )

    expect(
      screen.getByText('Response reached the length limit'),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Continue response' }))
    expect(onContinueAssistantMessage).toHaveBeenCalledExactlyOnceWith(3)
  })

  it('saves an assistant edit in place', () => {
    const onEditAssistantMessage = vi.fn()
    const onContinueAssistantMessage = vi.fn()
    render(
      <Renderer
        message={assistantMessage}
        messageIndex={3}
        model={model}
        isDarkMode={false}
        onEditAssistantMessage={onEditAssistantMessage}
        onContinueAssistantMessage={onContinueAssistantMessage}
      />,
    )

    openMoreActions()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit response' }))
    const textarea = screen.getByRole('textbox', { name: 'Edit response' })
    fireEvent.change(textarea, { target: { value: 'Cleaned up answer' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(onEditAssistantMessage).toHaveBeenCalledWith(3, 'Cleaned up answer')
    expect(onContinueAssistantMessage).not.toHaveBeenCalled()
    expect(
      screen.queryByRole('textbox', { name: 'Edit response' }),
    ).not.toBeInTheDocument()
  })

  it('returns focus to the more menu trigger after cancelling an edit', () => {
    vi.useFakeTimers()
    try {
      render(
        <Renderer
          message={assistantMessage}
          messageIndex={3}
          model={model}
          isDarkMode={false}
          onEditAssistantMessage={vi.fn()}
        />,
      )

      openMoreActions()
      fireEvent.click(screen.getByRole('menuitem', { name: 'Edit response' }))
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      act(() => {
        vi.runAllTimers()
      })

      expect(screen.getByRole('button', { name: 'More actions' })).toHaveFocus()
    } finally {
      vi.useRealTimers()
    }
  })

  it('supports arrow key navigation and tab dismissal in the more menu', () => {
    render(
      <Renderer
        message={assistantMessage}
        messageIndex={3}
        model={model}
        isDarkMode={false}
        onEditAssistantMessage={vi.fn()}
        onDeleteMessage={vi.fn()}
      />,
    )

    openMoreActions()
    const editItem = screen.getByRole('menuitem', { name: 'Edit response' })
    const deleteItem = screen.getByRole('menuitem', { name: 'Delete message' })
    editItem.focus()

    fireEvent.keyDown(document, { key: 'ArrowDown' })
    expect(deleteItem).toHaveFocus()
    fireEvent.keyDown(document, { key: 'ArrowDown' })
    expect(editItem).toHaveFocus()
    fireEvent.keyDown(document, { key: 'ArrowUp' })
    expect(deleteItem).toHaveFocus()

    fireEvent.keyDown(document, { key: 'Tab' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })
})

describe('DefaultMessageRenderer edit keyboard shortcuts', () => {
  const IPHONE_USER_AGENT =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'

  function mockPhone() {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE_USER_AGENT)
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false,
    } as MediaQueryList)
  }
  const messageIndex = 3

  describe.each<{
    name: string
    openEditor: (onSave: Mock) => HTMLElement
  }>([
    {
      name: 'user message',
      openEditor: (onSave) => {
        render(
          <Renderer
            message={{
              role: 'user',
              content: 'Original question',
              timestamp: new Date('2026-08-07T00:00:00.000Z'),
            }}
            messageIndex={messageIndex}
            model={model}
            isDarkMode={false}
            onEditMessage={onSave}
          />,
        )
        fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
        return screen.getByRole('textbox', { name: 'Edit message' })
      },
    },
    {
      name: 'assistant response',
      openEditor: (onSave) => {
        render(
          <Renderer
            message={{
              role: 'assistant',
              content: 'Original answer',
              timestamp: new Date('2026-08-07T00:00:01.000Z'),
              timeline: [
                {
                  type: 'content',
                  id: 'content-0',
                  content: 'Original answer',
                },
              ],
            }}
            messageIndex={messageIndex}
            model={model}
            isDarkMode={false}
            onEditAssistantMessage={onSave}
          />,
        )
        openMoreActions()
        fireEvent.click(screen.getByRole('menuitem', { name: 'Edit response' }))
        return screen.getByRole('textbox', { name: 'Edit response' })
      },
    },
  ])('$name editor', ({ openEditor }) => {
    const openEditorWithRevision = () => {
      const onSave = vi.fn()
      const textbox = openEditor(onSave)
      fireEvent.change(textbox, { target: { value: 'Revised text' } })
      return { onSave, textbox }
    }

    it('saves on plain Enter on desktop', () => {
      const { onSave, textbox } = openEditorWithRevision()

      fireEvent.keyDown(textbox, { key: 'Enter' })

      expect(onSave).toHaveBeenCalledExactlyOnceWith(
        messageIndex,
        'Revised text',
      )
      expect(textbox).not.toBeInTheDocument()
    })

    it('inserts a new line on plain Enter on phones', () => {
      mockPhone()
      const { onSave, textbox } = openEditorWithRevision()

      const notCancelled = fireEvent.keyDown(textbox, { key: 'Enter' })

      expect(notCancelled).toBe(true)
      expect(onSave).not.toHaveBeenCalled()
      expect(textbox).toBeInTheDocument()
      expect(textbox).toHaveValue('Revised text')
    })

    it('saves on Cmd+Enter on phones', () => {
      mockPhone()
      const { onSave, textbox } = openEditorWithRevision()

      fireEvent.keyDown(textbox, { key: 'Enter', metaKey: true })

      expect(onSave).toHaveBeenCalledExactlyOnceWith(
        messageIndex,
        'Revised text',
      )
      expect(textbox).not.toBeInTheDocument()
    })

    it.each(['*', '-', '+'])('formats a %s bullet while editing', (marker) => {
      const { onSave, textbox } = openEditorWithRevision()
      const textarea = textbox as HTMLTextAreaElement
      const prefix = `To a wide audience:\n${marker}`
      fireEvent.change(textarea, {
        target: { value: `${prefix}blog post\nKeep this line` },
      })
      textarea.setSelectionRange(prefix.length, prefix.length)

      fireEvent.keyDown(textarea, { key: ' ' })

      expect(textarea).toHaveValue(
        'To a wide audience:\n  •  blog post\nKeep this line',
      )
      expect(textarea.selectionStart).toBe('To a wide audience:\n  •  '.length)
      expect(textarea.selectionEnd).toBe(textarea.selectionStart)
      expect(onSave).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      expect(onSave).toHaveBeenCalledExactlyOnceWith(
        messageIndex,
        'To a wide audience:\n  •  blog post\nKeep this line',
      )
    })

    it.each(['Shift+Enter', 'Enter for new lines', 'phone'])(
      'continues and exits a bullet list with %s',
      (mode) => {
        if (mode === 'phone') {
          mockPhone()
        } else if (mode === 'Enter for new lines') {
          publish({ profile: { enterToNewlineEnabled: true } })
        }
        const { onSave, textbox } = openEditorWithRevision()
        const textarea = textbox as HTMLTextAreaElement
        const content = 'To a wide audience:\n  •  blog post'
        fireEvent.change(textarea, { target: { value: content } })
        textarea.setSelectionRange(content.length, content.length)

        const key = { key: 'Enter', shiftKey: mode === 'Shift+Enter' }
        fireEvent.keyDown(textarea, key)

        expect(textarea).toHaveValue(`${content}\n  •  `)
        expect(textarea.selectionStart).toBe(textarea.value.length)
        fireEvent.keyDown(textarea, key)
        expect(textarea).toHaveValue(`${content}\n  `)
        expect(textarea.selectionStart).toBe(textarea.value.length)
        expect(onSave).not.toHaveBeenCalled()
      },
    )

    it('continues, indents, and dedents numbered lists', () => {
      const { onSave, textbox } = openEditorWithRevision()
      const textarea = textbox as HTMLTextAreaElement
      const content = 'Plan:\n9. Draft'
      fireEvent.change(textarea, { target: { value: content } })
      textarea.setSelectionRange(content.length, content.length)

      fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true })
      expect(textarea).toHaveValue(`${content}\n10. `)
      fireEvent.change(textarea, {
        target: { value: `${textarea.value}Publish` },
      })
      textarea.setSelectionRange(textarea.value.length, textarea.value.length)
      fireEvent.keyDown(textarea, { key: 'Tab' })
      expect(textarea).toHaveValue(`${content}\n    10. Publish`)
      expect(textarea.selectionStart).toBe(textarea.value.length)

      fireEvent.keyDown(textarea, { key: 'Tab', shiftKey: true })
      expect(textarea).toHaveValue(`${content}\n10. Publish`)
      fireEvent.keyDown(textarea, { key: 'Tab', shiftKey: true })
      expect(textarea).toHaveValue(`${content}\nPublish`)
      expect(textarea.selectionStart).toBe(textarea.value.length)
      expect(onSave).not.toHaveBeenCalled()
    })

    it.each([
      { marker: '- ', nextMarker: '- ' },
      { marker: '9. ', nextMarker: '10. ' },
    ])(
      'keeps a $marker list when splitting immediately after its marker',
      ({ marker, nextMarker }) => {
        const { onSave, textbox } = openEditorWithRevision()
        const textarea = textbox as HTMLTextAreaElement
        const prefix = `Notes:\n${marker}`
        fireEvent.change(textarea, {
          target: { value: `${prefix}Item\nKeep this line` },
        })
        textarea.setSelectionRange(prefix.length, prefix.length)

        fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true })

        expect(textarea).toHaveValue(
          `${prefix}\n${nextMarker}Item\nKeep this line`,
        )
        expect(textarea.selectionStart).toBe(`${prefix}\n${nextMarker}`.length)
        expect(textarea.selectionEnd).toBe(textarea.selectionStart)

        textarea.setSelectionRange(prefix.length, prefix.length)
        fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true })
        expect(textarea).toHaveValue(
          `Notes:\n\n${nextMarker}Item\nKeep this line`,
        )
        expect(textarea.selectionStart).toBe('Notes:\n'.length)
        expect(onSave).not.toHaveBeenCalled()
      },
    )

    it('leaves a list alone while confirming an IME composition', () => {
      const { onSave, textbox } = openEditorWithRevision()
      const content = '* blog post'
      fireEvent.change(textbox, { target: { value: content } })

      fireEvent.keyDown(textbox, {
        key: 'Enter',
        shiftKey: true,
        isComposing: true,
      })

      expect(textbox).toHaveValue(content)
      expect(onSave).not.toHaveBeenCalled()
    })
  })
})

describe('DefaultMessageRenderer read aloud', () => {
  // A message of a chat the harness can read aloud.
  const renderSpoken = (
    message: Message,
    props: { isLastMessage?: boolean; isStreaming?: boolean } = {},
  ) =>
    render(
      <SpeechProvider speak={vi.fn()}>
        <Renderer
          message={{ id: 'reply-1', ...message }}
          messageIndex={0}
          model={model}
          isDarkMode={false}
          {...props}
        />
      </SpeechProvider>,
    )

  it('offers read aloud only on completed assistant responses', () => {
    renderSpoken({
      role: 'assistant',
      content: 'Hello.',
      timestamp: new Date(),
    })
    expect(
      screen.getByRole('button', { name: 'Read aloud' }),
    ).toBeInTheDocument()
  })

  it.each([
    { role: 'user' as const, content: 'Hello.' },
    { role: 'assistant' as const, content: '' },
    { role: 'assistant' as const, content: 'Error.', isError: true },
    { role: 'assistant' as const, content: 'Thinking.', isThinking: true },
  ])('does not offer read aloud for $role / $content', (message) => {
    renderSpoken({ ...message, timestamp: new Date() })
    expect(
      screen.queryByRole('button', { name: 'Read aloud' }),
    ).not.toBeInTheDocument()
  })

  it.each([true, false])(
    'does not offer speech while a response is streaming (last=%s)',
    (isLastMessage) => {
      renderSpoken(
        { role: 'assistant', content: 'Partial.', timestamp: new Date() },
        { isLastMessage, isStreaming: true },
      )
      expect(
        screen.queryByRole('button', { name: 'Read aloud' }),
      ).not.toBeInTheDocument()
    },
  )
})

describe('DefaultMessageRenderer reply indicator', () => {
  const settledThought: TimelineBlock = {
    type: 'thinking',
    id: 'thought',
    content: 'Plan it.',
    isThinking: false,
    duration: 2,
  }
  const searched: TimelineBlock = {
    type: 'web_search',
    id: 'search',
    state: { query: 'plan', status: 'completed', sources: [] },
  }

  it.each<{ name: string; timeline: TimelineBlock[]; shown: boolean }>([
    { name: 'shows before anything arrives', timeline: [], shown: true },
    {
      name: 'shows while the answer streams',
      timeline: [settledThought, { type: 'content', id: 'c', content: 'Go' }],
      shown: true,
    },
    {
      name: 'shows after a widget',
      timeline: [
        {
          type: 'tool_call',
          id: 'w',
          toolCallId: 'w',
          name: 'render_message_compose',
          arguments: '',
        },
      ],
      shown: true,
    },
    {
      name: 'shows once a lone step settled',
      timeline: [searched],
      shown: true,
    },
    {
      name: 'hides while it thinks',
      timeline: [{ ...settledThought, isThinking: true }],
      shown: false,
    },
    {
      name: 'hides while it searches',
      timeline: [
        { ...searched, state: { query: 'plan', status: 'searching' } },
      ],
      shown: false,
    },
    {
      name: 'hides while it reads a page',
      timeline: [
        {
          type: 'url_fetches',
          id: 'read',
          fetches: [
            { id: 'f', url: 'https://plan.example/', status: 'fetching' },
          ],
        },
      ],
      shown: false,
    },
    {
      name: 'hides while its steps work, up to the first answer text',
      timeline: [
        settledThought,
        searched,
        { type: 'content', id: 'c', content: '\n\n' },
      ],
      shown: false,
    },
  ])('$name', ({ timeline, shown }) => {
    render(
      <Renderer
        message={{
          role: 'assistant',
          content: '',
          timestamp: new Date('2026-08-07T00:00:01.000Z'),
          timeline,
        }}
        messageIndex={0}
        model={model}
        isDarkMode={false}
        isLastMessage
        isStreaming
      />,
    )
    const indicator = screen.queryByRole('status', {
      name: 'Streaming response',
    })
    if (shown) expect(indicator).toBeInTheDocument()
    else expect(indicator).not.toBeInTheDocument()
  })
})

describe('DefaultMessageRenderer work traces', () => {
  const traceTimeline: TimelineBlock[] = [
    {
      type: 'thinking',
      id: 'thinking-0',
      content: 'Plan the searches.',
      isThinking: false,
      duration: 4.7,
      startedAt: 0,
      endedAt: 4_700,
    },
    {
      type: 'web_search',
      id: 'web-search-1',
      state: { query: 'first', status: 'completed', sources: [] },
      startedAt: 4_700,
      endedAt: 20_000,
    },
    // Stray newline the model emitted between tool calls.
    { type: 'content', id: 'content-2', content: '\n\n' },
    {
      type: 'web_search',
      id: 'web-search-3',
      state: { query: 'second', status: 'completed', sources: [] },
      startedAt: 20_000,
      endedAt: 42_000,
    },
    { type: 'content', id: 'content-4', content: 'Final answer.' },
  ]

  it('shows the live action in the header while the last run is streaming', () => {
    render(
      <Renderer
        message={{
          role: 'assistant',
          content: '',
          timestamp: new Date('2026-08-07T00:00:01.000Z'),
          timeline: [
            traceTimeline[0],
            traceTimeline[1],
            {
              type: 'web_search',
              id: 'web-search-2',
              state: { query: 'second', status: 'searching' },
              startedAt: 20_000,
            },
          ],
        }}
        messageIndex={0}
        model={model}
        isDarkMode={false}
        isLastMessage
        isStreaming
      />,
    )
    // The steps keep their own (inert) buttons in the DOM, so the group's
    // header is the first button.
    const header = screen.getAllByRole('button')[0]
    expect(header).toHaveTextContent('Searching the web for "second"')
    expect(header).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText(/Worked/)).not.toBeInTheDocument()
  })

  // A reply that searched the web, as the harness streams and stores it.
  const searchReply = (
    display?: ToolDisplay,
    annotations?: Annotation[],
  ): WireMessage => ({
    id: 'a1',
    role: 'assistant',
    createdAt: '2026-08-07T00:00:01.000Z',
    timeline: [
      {
        id: 'call-1',
        type: 'tool_call',
        toolCallId: 'call-1',
        name: 'web_search',
        arguments: '{"query":"ignored"}',
        ...(display ? { display } : {}),
      },
      {
        id: 'c',
        type: 'content',
        content: 'See [Tinfoil](https://tinfoil.sh).',
      },
    ],
    ...(annotations ? { annotations } : {}),
  })
  const renderReply = (message: WireMessage, isStreaming: boolean) =>
    render(
      <Renderer
        message={messageView(message, isStreaming)}
        messageIndex={0}
        model={model}
        isDarkMode={false}
        isLastMessage
        isStreaming={isStreaming}
      />,
    )
  const source = { url: 'https://tinfoil.sh', title: 'Tinfoil' }

  it.each<{
    display?: ToolDisplay
    isStreaming: boolean
    label: string
  }>([
    {
      display: { query: 'tinfoil', status: 'completed', sources: [source] },
      isStreaming: false,
      label: 'Searched the web for "tinfoil"',
    },
    {
      display: { query: 'tinfoil', status: 'running', sources: [] },
      isStreaming: true,
      label: 'Searching the web for "tinfoil"',
    },
    {
      display: { query: 'tinfoil', status: 'running', sources: [] },
      isStreaming: false,
      label: 'Search failed for "tinfoil"',
    },
    {
      display: { query: 'tinfoil', status: 'failed', sources: [] },
      isStreaming: false,
      label: 'Search failed for "tinfoil"',
    },
    { isStreaming: true, label: 'Searching the web' },
    { isStreaming: false, label: 'Search failed' },
  ])(
    'shows a search as the harness reports it: $label',
    ({ display, isStreaming, label }) => {
      const { container } = renderReply(searchReply(display), isStreaming)
      expect(container).toHaveTextContent(label)
      expect(container).not.toHaveTextContent('ignored')
    },
  )

  it('offers to retry a widget whose stored arguments no longer match it', async () => {
    const onRetryToolCall = vi.fn(async () => true)
    const widgetReply = (invalidArguments?: boolean): WireMessage => ({
      id: 'a1',
      role: 'assistant',
      createdAt: '2026-08-07T00:00:01.000Z',
      timeline: [
        {
          id: 'call-1',
          type: 'tool_call',
          toolCallId: 'call-1',
          name: 'render_message_compose',
          arguments: JSON.stringify({
            channel: 'message',
            title: 'Reply draft',
            variants: [{ label: 'Concise', body: 'Thanks.' }],
          }),
          complete: true,
          ...(invalidArguments ? { invalidArguments } : {}),
        },
      ],
    })
    const view = (message: WireMessage) => (
      <Renderer
        message={messageView(message)}
        messageIndex={1}
        model={model}
        isDarkMode={false}
        isLastMessage
        onRetryToolCall={onRetryToolCall}
      />
    )
    const { rerender } = render(view(widgetReply()))
    expect(screen.getByText('Reply draft')).toBeInTheDocument()

    rerender(view(widgetReply(true)))

    expect(screen.queryByText('Reply draft')).not.toBeInTheDocument()
    expect(
      screen.getByText("Couldn't display message compose"),
    ).toBeInTheDocument()
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Retry widget' })),
    )
    expect(onRetryToolCall).toHaveBeenCalledExactlyOnceWith(1, 'call-1')
  })

  it('drops a refused widget call once the reply draws that widget again', () => {
    const failure = "Couldn't display artifact preview"
    const accepted = '[rendered for the user]'
    // The harness answers an artifact a stored chat draws with the artifact
    // it is a version of.
    const drawn = { artifactId: '0000000000000001' }
    const artifactCall = (
      id: string,
      args: unknown,
      result?: unknown,
      invalidArguments?: boolean,
    ): WireBlock => ({
      id,
      type: 'tool_call',
      toolCallId: id,
      name: 'render_artifact_preview',
      arguments: typeof args === 'string' ? args : JSON.stringify(args),
      complete: true,
      ...(result !== undefined ? { result } : {}),
      ...(invalidArguments ? { invalidArguments } : {}),
    })
    const refused = artifactCall(
      'call-1',
      { source: { type: 'markdown' } },
      { status: 'error', error: 'The arguments did not match.' },
      true,
    )
    const playbook = {
      title: 'Playbook',
      source: { type: 'markdown', markdown: '# Playbook' },
    }
    const compose: WireBlock = {
      id: 'call-2',
      type: 'tool_call',
      toolCallId: 'call-2',
      name: 'render_message_compose',
      arguments: JSON.stringify({
        channel: 'message',
        title: 'Reply draft',
        variants: [{ label: 'Concise', body: 'Thanks.' }],
      }),
      complete: true,
      result: accepted,
    }
    const reply = (...timeline: WireBlock[]): WireMessage => ({
      id: 'a1',
      role: 'assistant',
      createdAt: '2026-08-07T00:00:01.000Z',
      timeline,
    })
    const view = (message: WireMessage, isStreaming = true) => (
      <Renderer
        message={messageView(message, isStreaming)}
        messageIndex={1}
        model={model}
        isDarkMode={false}
        isLastMessage
        isStreaming={isStreaming}
      />
    )

    // An artifact drawn before the refused call is not its retry.
    const { rerender } = render(
      view(reply(artifactCall('call-0', playbook, drawn), refused), false),
    )
    expect(screen.getByText(failure)).toBeInTheDocument()

    rerender(view(reply(refused)))
    expect(screen.getByText(failure)).toBeInTheDocument()

    // Another widget is not its retry either.
    rerender(view(reply(refused, compose)))
    expect(screen.getByText('Reply draft')).toBeInTheDocument()
    expect(screen.getByText(failure)).toBeInTheDocument()

    rerender(
      view(reply(refused, compose, artifactCall('call-3', '{"title":"Play'))),
    )
    expect(screen.getByText(failure)).toBeInTheDocument()

    // The harness has yet to accept the retry.
    rerender(view(reply(refused, compose, artifactCall('call-3', playbook))))
    expect(
      screen.getByRole('button', { name: /^Playbook/ }),
    ).toBeInTheDocument()
    expect(screen.getByText(failure)).toBeInTheDocument()

    rerender(
      view(
        reply(refused, compose, artifactCall('call-3', playbook, drawn)),
        false,
      ),
    )
    expect(screen.queryByText(failure)).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /^Playbook/ }),
    ).toBeInTheDocument()
    expect(screen.getByText('Reply draft')).toBeInTheDocument()
  })

  it('shows a link the reply cites as a citation', () => {
    renderReply(
      searchReply(
        { query: 'tinfoil', status: 'completed', sources: [source] },
        [
          {
            type: 'url_citation',
            url_citation: { ...source, start_index: 4, end_index: 33 },
          },
        ],
      ),
      false,
    )

    const citation = screen.getByRole('link', { name: 'Tinfoil' })
    expect(citation).toHaveAttribute('href', 'https://tinfoil.sh/')
    expect(citation).toHaveClass('align-middle', 'rounded-full')
  })

  it('does not treat an earlier run as active when answer text follows it', () => {
    render(
      <Renderer
        message={{
          role: 'assistant',
          content: 'Partial',
          timestamp: new Date('2026-08-07T00:00:01.000Z'),
          timeline: [
            ...traceTimeline.slice(0, 4),
            {
              type: 'content',
              id: 'content-4',
              content: 'Partial',
            },
          ],
        }}
        messageIndex={0}
        model={model}
        isDarkMode={false}
        isLastMessage
        isStreaming
      />,
    )
    expect(
      screen.getByRole('button', { name: 'Thought and searched the web' }),
    ).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Working')).not.toBeInTheDocument()
  })

  it('says how long a stored reply thought, and names its steps', () => {
    const thinking: WireBlock = {
      id: 't',
      type: 'thinking',
      content: 'Plan the trip.',
      startedAt: 1_000,
      endedAt: 3_500,
      duration: 2.5,
    }
    const answer: WireBlock = { id: 'c', type: 'content', content: 'Go.' }
    const stored = (timeline: WireBlock[]): WireMessage => ({
      id: 'a1',
      role: 'assistant',
      createdAt: '2026-08-07T00:00:01.000Z',
      content: 'Go.',
      timeline,
    })
    const { unmount } = renderReply(stored([thinking, answer]), false)
    expect(screen.getByText('Thought').closest('button')).toHaveTextContent(
      'Thought for 2s',
    )
    unmount()

    renderReply(
      stored([
        thinking,
        {
          id: 's',
          type: 'tool_call',
          toolCallId: 's',
          name: 'web_search',
          arguments: '{"query":"trip"}',
          complete: true,
          display: { query: 'trip', status: 'completed', sources: [] },
          startedAt: 4_000,
          endedAt: 11_000,
        },
        answer,
      ]),
      false,
    )
    expect(
      screen.getByRole('button', { name: 'Thought and searched the web' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Thought for 2s' }),
    ).toBeInTheDocument()
  })

  it("lists the last search's results and the citations as the reply's sources, and every page a research found", () => {
    const page = (name: string) => ({
      url: `https://${name}.example/`,
      title: `Page ${name}`,
    })
    const call = (
      id: string,
      name: string,
      display: ToolDisplay,
    ): WireBlock => ({
      id,
      type: 'tool_call',
      toolCallId: id,
      name,
      arguments: '{}',
      complete: true,
      display,
    })
    const reply = (timeline: WireBlock[]): WireMessage => ({
      id: 'a1',
      role: 'assistant',
      createdAt: '2026-08-07T00:00:01.000Z',
      content: 'Answer.',
      timeline: [...timeline, { id: 'c', type: 'content', content: 'Answer.' }],
      annotations: [
        {
          type: 'url_citation',
          url_citation: { ...page('first'), start_index: 0, end_index: 7 },
        },
      ],
    })
    const read = call('f', 'web_fetch', {
      url: page('read').url,
      status: 'completed',
      sources: [page('read')],
    })
    const searched = reply([
      call('s1', 'web_search', {
        query: 'one',
        status: 'completed',
        sources: [page('first')],
      }),
      call('s2', 'web_search', {
        query: 'two',
        status: 'completed',
        sources: [page('second')],
      }),
      read,
    ])
    const listed = () =>
      within(screen.getByRole('dialog'))
        .getAllByRole('link')
        .map((link) => link.getAttribute('href'))
    const { unmount } = renderReply(searched, false)

    fireEvent.click(screen.getByRole('button', { name: 'Show 2 sources' }))
    expect(listed()).toEqual([
      'https://second.example/',
      'https://first.example/',
    ])
    unmount()

    const { unmount: unmountResearch } = renderReply(
      { ...searched, research: { version: 1 } },
      false,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Show 3 sources' }))
    expect(listed()).toEqual([
      'https://first.example/',
      'https://second.example/',
      'https://read.example/',
    ])
    unmountResearch()

    renderReply(reply([read]), false)
    expect(
      screen.queryByRole('button', { name: /^Show \d+ sources?$/ }),
    ).not.toBeInTheDocument()
  })

  it('labels a question that asks for deep research', () => {
    const question = (
      research?: { version: number },
      fields: Partial<WireMessage> = {
        content: 'Compare the enforcement timelines.',
      },
    ): WireMessage => ({
      id: 'u1',
      role: 'user',
      createdAt: '2026-08-07T00:00:00.000Z',
      ...fields,
      ...(research ? { research } : {}),
    })
    const { unmount } = renderReply(question({ version: 1 }), false)
    expect(screen.getByText('Deep research')).toBeInTheDocument()
    unmount()

    // Answering the questions a research asks first starts it, with no text
    // of its own to show.
    const answered = renderReply(
      question(
        { version: 1 },
        {
          answers: [
            {
              toolCallId: 'call_questions',
              questions: [
                {
                  id: 'scope',
                  prompt: 'Which regions?',
                  answered: true,
                  selected: [{ id: 'eu', label: 'The EU' }],
                },
              ],
            },
          ],
        },
      ),
      false,
    )
    expect(screen.getByText('Answered 1 of 1 question')).toBeInTheDocument()
    expect(screen.getByText('Deep research')).toBeInTheDocument()
    answered.unmount()

    renderReply(question(), false)
    expect(screen.queryByText('Deep research')).not.toBeInTheDocument()
  })

  it('shows what the user wrote in answer to the questions a message sent', () => {
    const { container } = renderReply(
      {
        id: 'u1',
        role: 'user',
        createdAt: '2026-08-07T00:00:00.000Z',
        content: '',
        answers: [
          {
            toolCallId: 'call_questions',
            title: 'Trip',
            questions: [
              {
                id: 'q1',
                prompt: 'How do you travel?',
                answered: true,
                selected: [],
                written: 'By train',
              },
              {
                id: 'q2',
                prompt: 'What do you pack?',
                answered: true,
                selected: [
                  { id: 'x', label: 'Maps' },
                  { id: 'y', label: 'Snacks' },
                ],
                written: 'and a tent',
              },
              {
                id: 'q3',
                prompt: 'Which stops?',
                answered: true,
                selected: [],
              },
              {
                id: 'q4',
                prompt: 'Window or aisle?',
                answered: false,
                selected: [],
              },
            ],
          },
        ],
      },
      false,
    )

    expect(screen.getByText('Answered 3 of 4 questions')).toBeInTheDocument()
    expect(
      [...container.querySelectorAll('li')].map((item) => item.textContent),
    ).toEqual([
      'How do you travel?“By train”',
      'What do you pack?Maps, Snacks, “and a tent”',
      'Which stops?None selected',
      'Window or aisle?Not answered',
    ])
  })

  it('shows each page back-to-back reads asked for, and which failed', () => {
    const fetch = (
      id: string,
      urls: string[],
      result: WireBlock['result'],
    ): WireBlock => ({
      id,
      type: 'tool_call',
      toolCallId: id,
      name: 'web_fetch',
      arguments: JSON.stringify({ urls }),
      complete: true,
      result,
      display: { url: urls[0], status: 'completed', sources: [] },
    })
    const { container } = renderReply(
      {
        id: 'a1',
        role: 'assistant',
        createdAt: '2026-08-07T00:00:01.000Z',
        content: 'Read them.',
        timeline: [
          fetch('f1', ['https://a.example/one', 'https://b.example/two'], {
            pages: [{ url: 'https://a.example/one', text: 'One' }],
            failed: [{ url: 'https://b.example/two', error: 'timeout' }],
          }),
          fetch('f2', ['https://c.example/three'], {
            pages: [{ url: 'https://c.example/three', text: 'Three' }],
            failed: [],
          }),
          { id: 'c', type: 'content', content: 'Read them.' },
        ],
      },
      false,
    )

    // One step lists every page; only the pages read count as read.
    expect(screen.getByRole('button', { name: 'Read 2 links' })).toBeVisible()
    expect(container).not.toHaveTextContent('Read 1 link')
    expect(container).not.toHaveTextContent('Read 2 pages')
    for (const page of ['a.example/one', 'b.example/two', 'c.example/three'])
      expect(screen.getByText(page)).toBeInTheDocument()
  })

  it('shows nothing of the code an older chat ran, unlike a retired widget', () => {
    renderReply(
      {
        id: 'a1',
        role: 'assistant',
        createdAt: '2026-08-07T00:00:01.000Z',
        content: 'It is Monday.',
        timeline: [
          {
            id: 'x1',
            type: 'tool_call',
            toolCallId: 'x1',
            name: 'bash',
            arguments: '{"command":"date"}',
            result: { output: 'Mon Aug 7' },
            complete: true,
          },
          {
            id: 'w1',
            type: 'tool_call',
            toolCallId: 'w1',
            name: 'render_retired',
            arguments: '{}',
            complete: true,
          },
          { id: 'c', type: 'content', content: 'It is Monday.' },
        ],
      },
      false,
    )

    expect(screen.getAllByText('Component unavailable')).toHaveLength(1)
    expect(screen.queryByText(/Mon Aug 7|command/)).not.toBeInTheDocument()
    expect(screen.getByText('It is Monday.')).toBeInTheDocument()
  })

  it('times a thought while it thinks, then says how long it thought', () => {
    vi.useFakeTimers({ now: 20_000 })
    try {
      const view = (
        thought: Partial<TimelineThinkingBlock>,
        isStreaming: boolean,
      ) => (
        <Renderer
          message={{
            role: 'assistant',
            content: '',
            timestamp: new Date('2026-08-07T00:00:01.000Z'),
            timeline: [
              {
                type: 'thinking',
                id: 't',
                content: 'Weighing it.',
                isThinking: true,
                startedAt: 8_000,
                ...thought,
              },
            ],
          }}
          messageIndex={0}
          model={model}
          isDarkMode={false}
          isLastMessage
          isStreaming={isStreaming}
        />
      )
      const { rerender } = render(view({}, true))
      const header = screen.getByRole('button', { name: 'Thinking 12s' })
      expect(header).toHaveAttribute('aria-expanded', 'false')

      act(() => vi.advanceTimersByTime(2_000))
      expect(header).toHaveAccessibleName('Thinking 14s')

      rerender(view({ isThinking: false, duration: 14.6 }, false))
      expect(header).toHaveAccessibleName('Thought for 14s')
      rerender(view({ isThinking: false, duration: 0.4 }, false))
      expect(header).toHaveAccessibleName('Thought')
    } finally {
      vi.useRealTimers()
    }
  })

  it("times back-to-back reads from the first one's start", () => {
    vi.useFakeTimers({ now: 9_000 })
    try {
      const fetch = (id: string, startedAt: number): WireBlock => ({
        id,
        type: 'tool_call',
        toolCallId: id,
        name: 'web_fetch',
        arguments: JSON.stringify({ urls: [`https://${id}.example/`] }),
        startedAt,
      })
      renderReply(
        {
          id: 'a1',
          role: 'assistant',
          createdAt: '2026-08-07T00:00:01.000Z',
          timeline: [fetch('first', 1_000), fetch('second', 4_000)],
        },
        true,
      )

      expect(
        screen.getByRole('button', { name: 'Reading 2 links 8s' }),
      ).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('leaves a lone trace block rendered as itself', () => {
    renderMessage({
      role: 'assistant',
      content: 'Answer',
      timestamp: new Date('2026-08-07T00:00:01.000Z'),
      timeline: [
        traceTimeline[0],
        { type: 'content', id: 'c', content: 'Answer' },
      ],
    })
    expect(screen.getByText('Thought')).toBeInTheDocument()
    expect(screen.getByText('for 4s')).toBeInTheDocument()
    expect(screen.queryByText(/Worked/)).not.toBeInTheDocument()
  })

  it('folds mid-work Bunker narration into one work chevron and copies only final output', () => {
    const writeText = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockResolvedValue()
    renderReply(
      {
        id: 'a1',
        role: 'assistant',
        createdAt: '2026-08-07T00:00:01.000Z',
        timeline: [
          {
            id: 't0',
            type: 'thinking',
            content: 'Plan the charts.',
            complete: true,
            duration: 2,
          },
          {
            id: 'b1',
            type: 'tool_call',
            toolCallId: 'b1',
            name: 'remote_bash',
            arguments: JSON.stringify({
              script: 'python3 plot.py',
              summary: 'Rendering charts',
            }),
            result: { exitCode: 0, stdout: '', stderr: '', truncated: false },
            complete: true,
          },
          {
            id: 'c2',
            type: 'content',
            content: 'All six files are written. Now verifying the renders.',
          },
          {
            id: 'b3',
            type: 'tool_call',
            toolCallId: 'b3',
            name: 'bunker_view_image',
            arguments: JSON.stringify({
              path: 'chart.png',
              summary: 'Checking chart render',
            }),
            result: {
              path: 'chart.png',
              fileName: 'chart.png',
              size: 1024,
              width: 800,
              height: 600,
              tiles: 1,
            },
            complete: true,
          },
          {
            id: 'c4',
            type: 'content',
            content: 'Here are your six charts.',
          },
        ],
      },
      false,
    )

    const workButtons = screen.getAllByRole('button', {
      name: 'Thought and worked in a Tinfoil Bunker',
    })
    expect(workButtons).toHaveLength(1)
    const header = workButtons[0]
    const details = document.getElementById(
      header.getAttribute('aria-controls') ?? '',
    ) as HTMLElement
    expect(header).toHaveAttribute('aria-expanded', 'false')
    expect(details).toHaveAttribute('inert')
    expect(
      within(details).getByText(
        'All six files are written. Now verifying the renders.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('Here are your six charts.')).toBeVisible()
    expect(details).not.toContainElement(
      screen.getByText('Here are your six charts.'),
    )

    fireEvent.click(header)
    expect(header).toHaveAttribute('aria-expanded', 'true')
    expect(details).not.toHaveAttribute('inert')

    fireEvent.click(screen.getByRole('button', { name: 'Copy message' }))
    expect(writeText).toHaveBeenCalledExactlyOnceWith(
      'Here are your six charts.',
    )
  })
})
