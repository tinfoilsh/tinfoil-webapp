// No run that calls a Bunker tool has been recorded into
// harness-protocol/fixtures yet, so these replies are built from the
// protocol's tool events (TOOL_CALL_START, TOOL_CALL_ARGS, TOOL_CALL_END,
// TOOL_CALL_RESULT) and RemoteBashArguments and RemoteBashResult.
import { ChatMessages } from '@/components/chat/chat-messages'
import { PrintableChat } from '@/components/chat/PrintableChat'
import { initializeRenderers } from '@/components/chat/renderers/client'
import type { BaseModel } from '@/config/models'
import { BUNKER_TOOLS } from '@/services/harness/protocol'
import type { Frame } from '@/services/harness/types'
import { useThread } from '@/services/harness/use-thread'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { client } from '../../harness-fixture'

vi.mock('@/hooks/use-chat-print', () => ({ useChatPrint: () => undefined }))
vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}))

const models: BaseModel[] = [
  {
    id: 'test-model',
    label: 'Test model',
    shortLabel: 'Test',
    icon: '',
    description: '',
    badges: [],
    reasoning: null,
    deprecated: false,
    multimodal: false,
  },
]

let send: (() => Promise<unknown>) | undefined

// The chat as it shows, and as it prints.
function Conversation() {
  const thread = useThread()
  send = () => Promise.resolve(thread.send({ content: 'How many rows?' }))
  if (!thread.chat.messages.length) return null
  return (
    <>
      <ChatMessages
        chatId={thread.chat.id}
        messages={thread.chat.messages}
        compactions={thread.compactions}
        isStreamingResponse={thread.running}
        isWaitingForResponse={
          thread.running && thread.chat.messages.at(-1)?.role !== 'assistant'
        }
        isDarkMode={false}
        models={models}
        selectedModel="test-model"
        autoIntelligence="high"
        setAutoIntelligence={() => {}}
      />
      <div data-testid="print">
        <PrintableChat
          messages={thread.chat.messages}
          printRef={{ current: null }}
        />
      </div>
    </>
  )
}

// Sends a question whose reply streams these events, and finishes its run
// once `finish` settles.
function sendReply(
  events: Frame['event'][],
  finish: Promise<void> = Promise.resolve(),
) {
  client.events.mockImplementation(async function* (_path, input) {
    const threadId = input.threadId as string
    const frames: Frame['event'][] = [
      { type: 'RUN_STARTED', threadId, runId: 'run-1', instance: 'instance-1' },
      {
        type: 'MESSAGES_SNAPSHOT',
        messages: [
          {
            id: 'u1',
            role: 'user',
            createdAt: 't0',
            content: 'How many rows?',
          },
        ],
        hasOlder: false,
      },
      ...events,
    ]
    for (const [id, event] of frames.entries()) yield { id, event }
    await finish
    yield {
      id: frames.length,
      event: { type: 'RUN_FINISHED', threadId, runId: 'run-1', metadata: {} },
    }
  })
  render(<Conversation />)
  let sending!: Promise<unknown>
  act(() => {
    sending = send!()
  })
  return sending
}

async function streamReply(events: Frame['event'][]) {
  const sending = sendReply(events)
  await act(async () => {
    await sending
  })
}

// A reply that calls a tool with these arguments, then says `text`, with the
// call's result when one is given.
function toolCall(
  name: string,
  args: Record<string, unknown>,
  result?: unknown,
): Frame['event'][] {
  return [
    {
      type: 'TOOL_CALL_START',
      parentMessageId: 'm1',
      toolCallId: 'call-1',
      toolCallName: name,
    },
    {
      type: 'TOOL_CALL_ARGS',
      toolCallId: 'call-1',
      delta: JSON.stringify(args),
    },
    { type: 'TOOL_CALL_END', toolCallId: 'call-1' },
    ...(result === undefined
      ? []
      : [
          {
            type: 'TOOL_CALL_RESULT',
            messageId: 'tool-call-1',
            toolCallId: 'call-1',
            role: 'tool',
            content: result,
          } as Frame['event'],
        ]),
    {
      type: 'TEXT_MESSAGE_CHUNK',
      messageId: 'm1',
      role: 'assistant',
      delta: 'There are 41 rows.',
    },
  ]
}

const pageText = () => document.body.textContent ?? ''

// None of these may show anywhere on the page, the print view included.
function expectHidden(secrets: string[]) {
  const print = screen.getByTestId('print')
  // The print view printed the reply, so its absence of the secrets counts.
  expect(print).toHaveTextContent('There are 41 rows.')
  for (const secret of secrets) expect(pageText()).not.toContain(secret)
}

const SCRIPT = 'wc -l /workspace/chats/c1/sales.csv | cut -d" " -f1'
const SUMMARY = 'Counting rows in sales.csv'
const STDOUT = '41 sales.csv rows counted'
const STDERR = 'cut: sales.csv: permission denied'
const ATTACHMENT_ID = 'att_0123456789abcdef'
const PATH = 'reports/q3-summary.xlsx'

const WORKING = 'Working within a Tinfoil Bunker'

const step = (name: string | RegExp) => screen.getByRole('button', { name })

beforeAll(() => initializeRenderers())

describe('a remote_bash call', () => {
  const args = { script: SCRIPT, summary: SUMMARY }

  it('runs as a step named by its summary until its result arrives', async () => {
    let finish!: () => void
    const sending = sendReply(
      toolCall(BUNKER_TOOLS.remoteBash, args),
      new Promise((resolve) => {
        finish = resolve
      }),
    )

    expect(await screen.findByText('There are 41 rows.')).toBeInTheDocument()
    // The reply's first step starts the Bunker, and a running step counts
    // how long it has run after its label.
    expect(
      step(/^Starting a Tinfoil Bunker… \d+s Counting rows in sales\.csv$/),
    ).toBeInTheDocument()
    expect(pageText()).not.toContain('did not finish')
    expectHidden([SCRIPT, 'wc -l'])

    await act(async () => {
      finish()
      await sending
    })
    // Cut off: the run ended without the call's result, which is no failure.
    expect(step(`${WORKING} — stopped ${SUMMARY}`)).toBeInTheDocument()
    expect(pageText()).not.toContain('did not finish')
    expectHidden([SCRIPT, 'wc -l'])
  })

  it('is finished once the command exits with 0, and shows none of its output in the reply', async () => {
    await streamReply(
      toolCall(BUNKER_TOOLS.remoteBash, args, {
        exitCode: 0,
        stdout: STDOUT,
        stderr: '',
        truncated: false,
      }),
    )

    expect(step(`Worked in a Tinfoil Bunker ${SUMMARY}`)).toBeInTheDocument()
    expect(pageText()).not.toContain('did not finish')
    expectHidden([SCRIPT, STDOUT, 'exitCode'])
  })

  it('is finished when the command exits with another code of its own, as grep finding nothing', async () => {
    await streamReply(
      toolCall(BUNKER_TOOLS.remoteBash, args, {
        exitCode: 1,
        stdout: STDOUT,
        stderr: STDERR,
        truncated: false,
      }),
    )

    expect(step(`Worked in a Tinfoil Bunker ${SUMMARY}`)).toBeInTheDocument()
    expect(pageText()).not.toContain('did not finish')
    expectHidden([SCRIPT, STDOUT, STDERR])
  })

  it.each([124, 137])(
    'failed when the Bunker cut the command off with exit code %i',
    async (exitCode) => {
      await streamReply(
        toolCall(BUNKER_TOOLS.remoteBash, args, {
          exitCode,
          stdout: STDOUT,
          stderr: STDERR,
          truncated: false,
        }),
      )

      expect(step(`This step did not finish ${SUMMARY}`)).toBeInTheDocument()
      expectHidden([SCRIPT, STDOUT, STDERR])
    },
  )

  it.each([
    ['BUNKER_STARTING', 'The Tinfoil Bunker is still starting'],
    ['BUNKER_UNAVAILABLE', 'The Tinfoil Bunker could not be reached'],
    [
      'BUNKER_KEY_MISMATCH',
      'The Tinfoil Bunker could not be opened from this device',
    ],
    ['BUNKER_CALL_INTERRUPTED', 'The connection was lost while this ran'],
    [undefined, 'This step did not finish'],
  ])('failed with code %s says why', async (code, title) => {
    await streamReply(
      toolCall(BUNKER_TOOLS.remoteBash, args, {
        error: 'The harness explains this to the model.',
        ...(code ? { code } : {}),
      }),
    )

    expect(step(`${title} ${SUMMARY}`)).toBeInTheDocument()
    expect(pageText()).not.toContain('stopped')
    expectHidden([SCRIPT, 'explains this to the model'])
  })

  it('is stopped when its failure says the stop cut it off', async () => {
    await streamReply(
      toolCall(BUNKER_TOOLS.remoteBash, args, {
        error: 'The reply was stopped.',
        code: 'BUNKER_CALL_STOPPED',
      }),
    )

    expect(step(`${WORKING} — stopped ${SUMMARY}`)).toBeInTheDocument()
    expect(pageText()).not.toContain('did not finish')
  })

  it('shows what it does until its arguments name a summary', async () => {
    let finish!: () => void
    const sending = sendReply(
      [
        {
          type: 'TOOL_CALL_START',
          parentMessageId: 'm1',
          toolCallId: 'call-1',
          toolCallName: BUNKER_TOOLS.remoteBash,
        },
        {
          type: 'TOOL_CALL_ARGS',
          toolCallId: 'call-1',
          delta: '{"script": "wc -l sales',
        },
        {
          type: 'TEXT_MESSAGE_CHUNK',
          messageId: 'm1',
          role: 'assistant',
          delta: 'There are 41 rows.',
        },
      ],
      new Promise((resolve) => {
        finish = resolve
      }),
    )

    expect(await screen.findByText('There are 41 rows.')).toBeInTheDocument()
    expect(step(/^Starting a Tinfoil Bunker… \d+s$/)).toBeInTheDocument()
    expectHidden(['wc -l sales'])

    await act(async () => {
      finish()
      await sending
    })
  })

  it('is one of the steps a reply groups, and its details show no more', async () => {
    await streamReply([
      {
        type: 'REASONING_MESSAGE_CHUNK',
        messageId: 'm1-reasoning',
        delta: 'Count the rows.',
      },
      ...toolCall(BUNKER_TOOLS.remoteBash, args, {
        exitCode: 0,
        stdout: STDOUT,
        stderr: '',
        truncated: false,
      }),
    ])

    const group = step('Thought and worked in a Tinfoil Bunker')
    fireEvent.click(group)
    expect(group).toHaveAttribute('aria-expanded', 'true')
    expect(step(`Worked in a Tinfoil Bunker ${SUMMARY}`)).toBeInTheDocument()
    expectHidden([SCRIPT, STDOUT])
  })
})

describe.each([
  {
    tool: BUNKER_TOOLS.export,
    args: { path: PATH, summary: 'Saving the Q3 summary' },
    summary: 'Saving the Q3 summary',
    secrets: [PATH],
    done: { attachmentId: ATTACHMENT_ID, fileName: 'q3-summary.xlsx' },
  },
])('a $tool call', ({ tool, args, summary, secrets, done }) => {
  const hidden = [...secrets, PATH, ATTACHMENT_ID, 'q3-summary.xlsx']

  it('runs as a step named by its summary until its result arrives', async () => {
    let finish!: () => void
    const sending = sendReply(
      toolCall(tool, args),
      new Promise((resolve) => {
        finish = resolve
      }),
    )

    expect(await screen.findByText('There are 41 rows.')).toBeInTheDocument()
    expect(
      step(new RegExp(`^Starting a Tinfoil Bunker… \\d+s ${summary}$`)),
    ).toBeInTheDocument()
    expectHidden(hidden)

    await act(async () => {
      finish()
      await sending
    })
  })

  it('is done once its result arrives', async () => {
    await streamReply(toolCall(tool, args, done))

    expect(step(`Worked in a Tinfoil Bunker ${summary}`)).toBeInTheDocument()
    expect(pageText()).not.toContain('did not finish')
    expectHidden(hidden)
  })

  it('failed when its result is an error', async () => {
    await streamReply(toolCall(tool, args, { error: `No such file: ${PATH}` }))

    expect(step(`This step did not finish ${summary}`)).toBeInTheDocument()
    expectHidden([...hidden, 'No such file'])
  })
})
