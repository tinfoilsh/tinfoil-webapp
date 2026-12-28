import { ChatMessages } from '@/components/chat/chat-messages'
import { initializeRenderers } from '@/components/chat/renderers/client'
import { DefaultMessageRenderer } from '@/components/chat/renderers/default/DefaultMessageRenderer'
import type { Message } from '@/components/chat/types'
import type { BaseModel } from '@/config/models'
import { HarnessError } from '@/services/harness/sse'
import { messageView } from '@/services/harness/view-model'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { client, signIn } from '../../harness-fixture'

vi.mock('@/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/config')>()),
  APP_VERSION: '1.3.6',
}))

beforeAll(() => initializeRenderers())

const toast = vi.fn()
vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast }),
}))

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

// A stored reply as the chat service lists it, which names the model that
// wrote it.
const reply = messageView({
  id: 'msg_reply',
  role: 'assistant',
  createdAt: '2026-12-18T12:00:00.000Z',
  model: 'gpt-oss-120b',
  modelDisplayName: 'GPT-OSS 120B',
  timeline: [
    {
      type: 'content',
      id: 'content-0',
      content: 'The moon is made of cheese.',
    },
  ],
})

const Renderer = DefaultMessageRenderer.render

const renderReply = (message: Message, hideActions = false) =>
  render(
    <Renderer
      message={message}
      messageIndex={1}
      model={model}
      isDarkMode={false}
      hideActions={hideActions}
      allowReport
      onDeleteMessage={hideActions ? undefined : vi.fn()}
    />,
  )

const menuItems = () => {
  fireEvent.click(screen.getByRole('button', { name: 'More actions' }))
  return screen.getAllByRole('menuitem').map((item) => item.textContent)
}

async function openReport() {
  fireEvent.click(screen.getByRole('button', { name: 'More actions' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Report this reply' }))
  return screen.findByRole('dialog', { name: 'Report this reply' })
}

const sendButton = (dialog: HTMLElement) =>
  within(dialog).getByRole('button', { name: /Send report|Try again/ })

describe('reporting a reply', () => {
  beforeEach(() => {
    toast.mockReset()
  })

  it("sends the reason and note, and the reply's text only once the user includes it", async () => {
    client.reportReply.mockResolvedValue(undefined)
    renderReply(reply)

    let dialog = await openReport()
    expect(sendButton(dialog)).toBeDisabled()
    expect(within(dialog).getByText(/^Without the text/)).toHaveTextContent(
      "Without the text, Tinfoil sees only your reason, your note, the day of the reply, the model and this app's version. The chat stays end-to-end encrypted.",
    )
    fireEvent.click(
      within(dialog).getByRole('radio', { name: 'Hateful or harassing' }),
    )
    fireEvent.change(within(dialog).getByLabelText('Add details (optional)'), {
      target: { value: ' It insulted me ' },
    })
    fireEvent.click(sendButton(dialog))
    await waitFor(() => expect(dialog).not.toBeInTheDocument())

    dialog = await openReport()
    const include = within(dialog).getByRole('checkbox', {
      name: "Include the reply's text",
    })
    expect(include).not.toBeChecked()
    fireEvent.click(
      within(dialog).getByRole('radio', { name: 'False or misleading' }),
    )
    fireEvent.click(include)
    fireEvent.click(sendButton(dialog))
    await waitFor(() => expect(dialog).not.toBeInTheDocument())

    const [first, second] = client.reportReply.mock.calls.map(([sent]) => sent)
    expect(first).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      reason: 'hateful',
      model: 'gpt-oss-120b',
      client: 'web',
      client_version: '1.3.6',
      replied_on: '2026-12-18',
      note: 'It insulted me',
    })
    expect(second).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      reason: 'misleading',
      model: 'gpt-oss-120b',
      client: 'web',
      client_version: '1.3.6',
      replied_on: '2026-12-18',
      reply_text: 'The moon is made of cheese.',
      reply_text_truncated: false,
    })
    expect(second.id).not.toBe(first.id)
  })

  it('keeps the report open after a failure and sends it again under the same id', async () => {
    client.reportReply
      .mockRejectedValueOnce(
        new HarnessError({
          code: 'CONNECTION',
          action: 'retry',
          message: 'The report could not reach Tinfoil.',
        }),
      )
      .mockResolvedValueOnce(undefined)
    renderReply(reply)

    const dialog = await openReport()
    fireEvent.click(
      within(dialog).getByRole('radio', { name: 'Something else' }),
    )
    fireEvent.click(sendButton(dialog))

    await waitFor(() =>
      expect(sendButton(dialog)).toHaveTextContent('Try again'),
    )
    expect(dialog).toBeInTheDocument()
    expect(
      within(dialog).getByRole('radio', { name: 'Something else' }),
    ).toBeChecked()
    expect(toast.mock.calls).toEqual([
      [
        {
          title: "Your report couldn't be sent. Try again.",
          variant: 'destructive',
        },
      ],
    ])

    fireEvent.click(sendButton(dialog))
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    const [failed, sent] = client.reportReply.mock.calls.map(
      ([report]) => report,
    )
    expect(sent).toEqual(failed)
  })

  it('cannot be closed until Tinfoil answers the report', async () => {
    let answer!: () => void
    client.reportReply.mockReturnValueOnce(
      new Promise<void>((resolve) => (answer = resolve)),
    )
    renderReply(reply)
    const dialog = await openReport()
    fireEvent.click(
      within(dialog).getByRole('radio', { name: 'Something else' }),
    )
    fireEvent.click(sendButton(dialog))

    const close = within(dialog).getByRole('button', { name: 'Close' })
    await waitFor(() => expect(close).toBeDisabled())
    fireEvent.click(close)
    fireEvent.keyDown(dialog, { key: 'Escape' })
    await act(async () => {})
    expect(dialog).toBeInTheDocument()
    expect(toast).not.toHaveBeenCalled()

    await act(async () => answer())
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    expect(toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Thanks. Your report was sent.',
    })
  })

  it('returns focus to the more menu trigger once the report is closed', async () => {
    renderReply(reply)
    const dialog = await openReport()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))

    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'More actions' }),
      ).toHaveFocus(),
    )
  })

  it('offers the report before deleting, and alone in a chat the safeguards flagged', () => {
    const { unmount } = renderReply(reply)
    expect(menuItems()).toEqual(['Report this reply', 'Delete'])
    unmount()

    renderReply(reply, true)
    expect(menuItems()).toEqual(['Report this reply'])
  })

  it('offers only the report on a reply without text, with no switch to include its text', async () => {
    client.reportReply.mockResolvedValue(undefined)
    // jsdom applies no stylesheet: this is Tailwind's rule for the class that
    // hides a reply's actions until they show.
    const style = document.createElement('style')
    style.textContent = '.opacity-0 { opacity: 0 }'
    document.head.append(style)
    onTestFinished(() => style.remove())
    renderReply(
      messageView({
        id: 'msg_widget',
        role: 'assistant',
        createdAt: '2026-12-18T12:00:00.000Z',
        model: 'gpt-oss-120b',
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
          },
        ],
      }),
    )

    expect(screen.getByText('Reply draft')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'More actions' })).toBeVisible()
    expect(menuItems()).toEqual(['Report this reply'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Report this reply' }))
    const dialog = await screen.findByRole('dialog', {
      name: 'Report this reply',
    })
    expect(within(dialog).queryByRole('checkbox')).toBeNull()
    expect(within(dialog).queryByText("Include the reply's text")).toBeNull()
    expect(within(dialog).getByText(/^Without the text/)).toBeInTheDocument()
    fireEvent.click(
      within(dialog).getByRole('radio', { name: 'Something else' }),
    )
    fireEvent.click(sendButton(dialog))
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    expect(client.reportReply.mock.calls.map(([sent]) => sent)).toEqual([
      {
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        reason: 'other',
        model: 'gpt-oss-120b',
        client: 'web',
        client_version: '1.3.6',
        replied_on: '2026-12-18',
      },
    ])
  })

  it('offers no report in a chat for a reply the chat service has not stored', () => {
    render(
      <ChatMessages
        chatId="chat-1"
        messages={[
          { ...reply, id: undefined },
          { ...reply, content: 'Stored.' },
        ]}
        isDarkMode={false}
        models={[model]}
        selectedModel={model.id}
        autoIntelligence="high"
        setAutoIntelligence={vi.fn()}
        onDeleteMessage={vi.fn()}
      />,
    )

    const [unstored, stored] = screen.getAllByRole('article')
    fireEvent.click(
      within(unstored).getByRole('button', { name: 'More actions' }),
    )
    expect(
      screen.getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual(['Delete'])
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    fireEvent.click(
      within(stored).getByRole('button', { name: 'More actions' }),
    )
    expect(
      screen.getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual(['Report this reply', 'Delete'])
  })

  it('closes the report without sending it when the account changes', async () => {
    renderReply(reply)
    const dialog = await openReport()
    fireEvent.click(
      within(dialog).getByRole('radio', { name: 'Something else' }),
    )
    const signedOut = client

    act(() => {
      signIn({ userId: 'alice' })
    })

    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    expect(signedOut.reportReply).not.toHaveBeenCalled()
    expect(client.reportReply).not.toHaveBeenCalled()
  })
})
