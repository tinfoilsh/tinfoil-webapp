import { ChatHeader } from '@/components/chat/chat-header'
import type { Chat } from '@/components/chat/types'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const baseChat: Chat = {
  id: 'chat-1',
  title: 'Trip planning',
  messages: [],
  messageCount: 4,
  isMetadataOnly: true,
  createdAt: new Date('2026-08-11T10:00:00.000Z'),
  updatedAt: '2026-08-11T13:25:00.000Z',
}

function renderHeader(chat: Partial<Chat> = {}, isStreaming = false) {
  return render(
    <ChatHeader
      chat={{ ...baseChat, ...chat }}
      isStreaming={isStreaming}
      actions={<button type="button">Share</button>}
    />,
  )
}

// A header whose title can be renamed, the callback it saves titles with,
// and the header rendered again as its props change.
function renderEditableHeader() {
  const onRename = vi.fn()
  const header = (props: Partial<ComponentProps<typeof ChatHeader>> = {}) => (
    <ChatHeader
      chat={baseChat}
      isStreaming={false}
      actions={null}
      onRename={onRename}
      {...props}
    />
  )
  const { rerender } = render(header())
  return {
    onRename,
    rerenderHeader: (props: Partial<ComponentProps<typeof ChatHeader>>) =>
      rerender(header(props)),
  }
}

const titleButton = (title = baseChat.title) =>
  screen.getByRole('button', { name: title })

// Opens the title's field, which holds what the user types.
function editTitle(typed?: string) {
  fireEvent.click(titleButton())
  const field = screen.getByRole<HTMLInputElement>('textbox', {
    name: 'Chat title',
  })
  if (typed !== undefined) fireEvent.change(field, { target: { value: typed } })
  return field
}

const LEAVE_FIELD = {
  Enter: (field: HTMLElement) => fireEvent.keyDown(field, { key: 'Enter' }),
  blur: (field: HTMLElement) => fireEvent.blur(field),
}

describe('ChatHeader', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-11T13:30:00.000Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('uses one clock reference for identical created and updated timestamps', () => {
    const timestamp = new Date('2026-08-11T13:00:00.000Z')
    vi.spyOn(Date, 'now')
      .mockReturnValueOnce(timestamp.getTime() + 59_999)
      .mockReturnValue(timestamp.getTime() + 60_000)
    renderHeader({
      createdAt: timestamp,
      updatedAt: timestamp.toISOString(),
      messageCount: 4,
    })
    expect(screen.queryByText(/Updated/)).not.toBeInTheDocument()
  })

  it('shows the title, creation time, and updated time for later turns', () => {
    renderHeader()

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Trip planning',
    )
    expect(screen.getByText('3h ago')).toBeInTheDocument()
    expect(screen.getByText('Updated 5m ago')).toBeInTheDocument()
    expect(screen.queryByText('Only saved locally')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Share' })).toBeInTheDocument()
  })

  it('dates the update by the latest message, not a later rename', () => {
    renderHeader({
      activityAt: '2026-08-11T13:00:00.000Z',
      updatedAt: '2026-08-11T13:25:00.000Z',
    })

    expect(screen.getByText('Updated 30m ago')).toBeInTheDocument()
    expect(screen.queryByText('Updated 5m ago')).not.toBeInTheDocument()
  })

  it('hides the updated time for the initial turn and while streaming', () => {
    const { rerender } = renderHeader({ messageCount: 2 })
    expect(screen.queryByText(/Updated/)).not.toBeInTheDocument()

    rerender(
      <ChatHeader
        chat={{ ...baseChat, messageCount: 4 }}
        isStreaming
        actions={null}
      />,
    )
    expect(screen.queryByText(/Updated/)).not.toBeInTheDocument()
  })

  it('labels chats that are only saved on this device', () => {
    renderHeader({ isLocalOnly: true })

    expect(screen.getByText('Only saved locally')).toBeInTheDocument()
    expect(screen.queryByText('Temporary chat')).not.toBeInTheDocument()
  })

  it('marks temporary chats instead of the local storage label', () => {
    renderHeader({ isTemporary: true, isLocalOnly: true })

    expect(screen.getByText('Temporary chat')).toBeInTheDocument()
    expect(screen.queryByText('Only saved locally')).not.toBeInTheDocument()
  })

  it('opens the title as a focused field holding it, selected', () => {
    renderEditableHeader()
    const heading = screen.getByRole('heading', { level: 1 })
    expect(titleButton()).toBeInstanceOf(HTMLButtonElement)
    expect(heading).toContainElement(titleButton())
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()

    const field = editTitle()

    expect(heading).toContainElement(field)
    expect(field).toHaveValue('Trip planning')
    expect(field).toHaveFocus()
    expect([field.selectionStart, field.selectionEnd]).toEqual([
      0,
      'Trip planning'.length,
    ])
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('saves the trimmed title once on Enter and returns to the title', () => {
    const { onRename } = renderEditableHeader()
    const field = editTitle('  Summer trip  ')

    // The key is marked handled, so it does not go on to press the title.
    expect(fireEvent.keyDown(field, { key: 'Enter' })).toBe(false)

    expect(onRename.mock.calls).toEqual([['Summer trip']])
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(titleButton()).toHaveFocus()
  })

  it('saves the trimmed title once on blur', () => {
    const { onRename } = renderEditableHeader()
    const field = editTitle('  Summer trip  ')

    fireEvent.blur(field)

    expect(onRename.mock.calls).toEqual([['Summer trip']])
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(titleButton()).toBeInTheDocument()
  })

  it('waits for an IME composition its Enter confirms', () => {
    const { onRename } = renderEditableHeader()
    const field = editTitle('Summer trip')

    fireEvent.keyDown(field, { key: 'Enter', isComposing: true })
    expect(onRename).not.toHaveBeenCalled()
    expect(field).toBeInTheDocument()

    fireEvent.keyDown(field, { key: 'Enter' })
    expect(onRename.mock.calls).toEqual([['Summer trip']])
  })

  it('restores the title on Escape and saves nothing', () => {
    const { onRename } = renderEditableHeader()
    const field = editTitle('Summer trip')

    // The key is marked handled, so nothing else acts on it.
    expect(fireEvent.keyDown(field, { key: 'Escape' })).toBe(false)

    expect(onRename).not.toHaveBeenCalled()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(titleButton()).toHaveFocus()
    expect(editTitle()).toHaveValue('Trip planning')
  })

  it.each([
    ['emptied', '   ', 'Enter'],
    ['emptied', '   ', 'blur'],
    ['unchanged', ' Trip planning ', 'Enter'],
    ['unchanged', ' Trip planning ', 'blur'],
  ] as const)('saves nothing for an %s title on %s', (_case, typed, leave) => {
    const { onRename } = renderEditableHeader()
    const field = editTitle(typed)
    expect(field).toHaveValue(typed)

    LEAVE_FIELD[leave](field)

    expect(onRename).not.toHaveBeenCalled()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(titleButton()).toBeInTheDocument()
  })

  it('keeps a title the chat was given while its field was open untouched', () => {
    const { onRename, rerenderHeader } = renderEditableHeader()
    const field = editTitle()

    rerenderHeader({ chat: { ...baseChat, title: 'Summer trip' } })
    expect(field).toBeInTheDocument()
    expect(field).toHaveValue('Trip planning')
    fireEvent.blur(field)

    expect(onRename).not.toHaveBeenCalled()
    expect(titleButton('Summer trip')).toBeInTheDocument()
  })

  it('cancels the edit when another chat opens', () => {
    const { onRename, rerenderHeader } = renderEditableHeader()
    editTitle('Summer trip')

    rerenderHeader({ chat: { ...baseChat, id: 'chat-2', title: 'Budget' } })

    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(onRename).not.toHaveBeenCalled()
    fireEvent.click(titleButton('Budget'))
    expect(screen.getByRole('textbox', { name: 'Chat title' })).toHaveValue(
      'Budget',
    )
  })

  it.each([
    ['without a rename callback', { onRename: undefined }],
    ['while loading', { isLoading: true }],
    ['for a chat that is unavailable', { isUnavailable: true }],
  ])('offers no title to rename %s', (_case, props) => {
    const { rerenderHeader } = renderEditableHeader()
    expect(titleButton()).toBeInTheDocument()

    rerenderHeader(props)

    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })
})
