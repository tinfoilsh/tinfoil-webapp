import { CHAT_END } from '@/services/harness/protocol'
import type { Message } from '@/services/harness/types'
import {
  compactable,
  compactionViews,
  messageView,
  shownMessages,
  type ShownMessage,
} from '@/services/harness/view-model'
import { describe, expect, it } from 'vitest'

// A reply with the steps a later harness may store.
const reply = (timeline: ShownMessage['timeline']): ShownMessage => ({
  id: 'a1',
  role: 'assistant',
  createdAt: '2026-10-28T09:00:00Z',
  timeline,
})

describe('a message holding values a later harness may send', () => {
  it('leaves out a block of a type this client does not know', () => {
    const view = messageView(
      reply([
        {
          id: 'card',
          type: 'citation_card',
          name: 'web_search',
          display: { query: 'later', status: 'completed', sources: [] },
        },
        { id: 'c', type: 'content', content: 'Answer.' },
      ]),
    )

    expect(view.timeline).toEqual([
      { id: 'c', type: 'content', content: 'Answer.' },
    ])
  })

  it.each([
    ['while its reply streams', true],
    ['once its reply stopped', false],
  ])(
    'shows a tool status this client does not know as completed %s',
    (_, streaming) => {
      const view = messageView(
        reply([
          {
            id: 's',
            type: 'tool_call',
            toolCallId: 's',
            name: 'web_search',
            arguments: '{"query":"trip"}',
            display: { query: 'trip', status: 'paused', sources: [] },
          },
          {
            id: 'f',
            type: 'tool_call',
            toolCallId: 'f',
            name: 'web_fetch',
            arguments: '{"url":"https://tinfoil.sh/"}',
            display: {
              url: 'https://tinfoil.sh/',
              status: 'paused',
              sources: [],
            },
          },
        ]),
        streaming,
      )

      expect(view.timeline).toEqual([
        {
          type: 'web_search',
          id: 's',
          state: { query: 'trip', status: 'completed', sources: [] },
        },
        {
          type: 'url_fetches',
          id: 'f',
          fetches: [
            {
              id: 'f',
              url: 'https://tinfoil.sh/',
              status: 'completed',
              sources: [],
            },
          ],
        },
      ])
    },
  )

  it('shows an attachment of a kind this client does not know as a file', () => {
    const view = messageView({
      id: 'u1',
      role: 'user',
      createdAt: '2026-10-28T09:00:00Z',
      content: 'Watch this.',
      attachments: [
        {
          id: 'v1',
          kind: 'video',
          fileName: 'clip.mp4',
          mimeType: 'video/mp4',
          size: 2048,
        },
      ],
    })

    expect(view.attachments).toEqual([
      {
        id: 'v1',
        type: 'document',
        fileName: 'clip.mp4',
        mimeType: 'video/mp4',
        fileSize: 2048,
      },
    ])
  })

  it('maps prompt-injection check outcomes on searches and page reads, ignoring retired ones', () => {
    const view = messageView(
      reply([
        {
          id: 's',
          type: 'tool_call',
          toolCallId: 's',
          name: 'web_search',
          arguments: '{"query":"cats"}',
          display: {
            query: 'cats',
            status: 'completed',
            promptInjection: { status: 'passed', passed: 1 },
            sources: [
              {
                url: 'https://cats.test',
                title: 'Cats',
                injectionCheck: 'passed',
              },
            ],
          },
        },
        {
          id: 'f',
          type: 'tool_call',
          toolCallId: 'f',
          name: 'web_fetch',
          arguments:
            '{"urls":["https://a.test","https://u.test","https://b.test"]}',
          display: {
            status: 'completed',
            promptInjection: { status: 'passed', passed: 1, blocked: 1 },
            sources: [
              { url: 'https://a.test', title: 'A', injectionCheck: 'passed' },
              {
                url: 'https://u.test',
                title: 'U',
                injectionCheck: 'unchecked',
              },
            ],
            failed: [{ url: 'https://b.test', injectionCheck: 'blocked' }],
          },
        },
        {
          id: 'f2',
          type: 'tool_call',
          toolCallId: 'f2',
          name: 'web_fetch',
          arguments: '{"urls":["https://c.test"]}',
          display: {
            status: 'failed',
            promptInjection: { status: 'unavailable' },
            sources: [],
          },
        },
      ]),
    )

    expect(view.timeline).toEqual([
      {
        type: 'web_search',
        id: 's',
        state: {
          query: 'cats',
          status: 'completed',
          promptInjection: { status: 'passed', passed: 1 },
          sources: [
            {
              url: 'https://cats.test',
              title: 'Cats',
              injectionCheck: 'passed',
            },
          ],
        },
      },
      {
        type: 'url_fetches',
        id: 'f',
        fetches: [
          {
            id: 'f',
            url: 'https://a.test',
            status: 'completed',
            injectionCheck: 'passed',
            sources: [
              { url: 'https://a.test', title: 'A', injectionCheck: 'passed' },
            ],
          },
          {
            id: 'f-1',
            url: 'https://u.test',
            status: 'completed',
            sources: [{ url: 'https://u.test', title: 'U' }],
          },
          {
            id: 'f-2',
            url: 'https://b.test',
            status: 'blocked',
            injectionCheck: 'blocked',
            sources: [],
          },
          {
            id: 'f2',
            url: 'https://c.test',
            status: 'failed',
            injectionCheck: 'unavailable',
            sources: [],
          },
        ],
      },
    ])
  })
})

describe('a stored reply that worked in the Bunker', () => {
  it("keeps each call's summary, outcome, command, file and output", () => {
    const view = messageView(
      reply([
        {
          id: 'run',
          type: 'tool_call',
          toolCallId: 'run',
          name: 'remote_bash',
          arguments: JSON.stringify({
            script: 'cat notes.txt',
            summary: '  Reading the notes  ',
          }),
          result: {
            exitCode: 2,
            stdout: 'the notes',
            stderr: 'cat: other.txt: No such file',
            truncated: true,
          },
          metadata: {
            bunker: {
              configDigest: 'sha256:abc',
              verifiedAt: '2026-10-28T09:00:00Z',
            },
          },
          startedAt: 1,
          endedAt: 2,
        },
        {
          id: 'in',
          type: 'tool_call',
          toolCallId: 'in',
          name: 'bunker_import',
          arguments: JSON.stringify({
            attachmentId: 'att_1',
            summary: 'Copying the notes in',
          }),
          result: JSON.stringify({ path: 'notes.txt' }),
          startedAt: 3,
          endedAt: 4,
        },
        {
          id: 'saved',
          type: 'tool_call',
          toolCallId: 'saved',
          name: 'bunker_export',
          arguments: JSON.stringify({ path: 'out.csv', summary: 'Saving it' }),
          result: JSON.stringify({
            attachmentId: 'att_out',
            fileName: 'out.csv',
            size: 4,
          }),
          // A verification that names no time it can read is left out.
          metadata: {
            bunker: { configDigest: 'sha256:abc', verifiedAt: 'soon' },
          },
          startedAt: 5,
          endedAt: 6,
        },
        {
          id: 'out',
          type: 'tool_call',
          toolCallId: 'out',
          name: 'bunker_export',
          arguments: '{"path": "out.csv"',
          startedAt: 7,
        },
      ]),
    )

    // A command's own non-zero exit is an answer, not a failure, and a call
    // with no result once its reply ended was cut off. A bunker_import call,
    // a tool the harness no longer offers, has no view.
    expect(view.timeline).toEqual([
      {
        id: 'run',
        type: 'bunker_step',
        tool: 'remote_bash',
        summary: 'Reading the notes',
        status: 'completed',
        script: 'cat notes.txt',
        output: {
          exitCode: 2,
          stdout: 'the notes',
          stderr: 'cat: other.txt: No such file',
          truncated: true,
        },
        verifiedAt: Date.parse('2026-10-28T09:00:00Z'),
        startedAt: 1,
        endedAt: 2,
      },
      {
        id: 'saved',
        type: 'bunker_step',
        tool: 'bunker_export',
        summary: 'Saving it',
        status: 'completed',
        path: 'out.csv',
        saved: { attachmentId: 'att_out', fileName: 'out.csv', size: 4 },
        startedAt: 5,
        endedAt: 6,
      },
      {
        id: 'out',
        type: 'bunker_step',
        tool: 'bunker_export',
        status: 'stopped',
        startedAt: 7,
        endedAt: undefined,
      },
    ])
  })

  it('maps bunker_view_image and bunker_publish_artifact steps with their details', () => {
    const view = messageView(
      reply([
        {
          id: 'view',
          type: 'tool_call',
          toolCallId: 'view',
          name: 'bunker_view_image',
          arguments: JSON.stringify({
            path: 'plots/chart.png',
            summary: 'Checking the revenue chart',
          }),
          result: JSON.stringify({
            path: 'plots/chart.png',
            fileName: 'chart.png',
            size: 2048,
            width: 800,
            height: 600,
            tiles: 1,
          }),
          startedAt: 10,
          endedAt: 11,
        },
        {
          id: 'pub',
          type: 'tool_call',
          toolCallId: 'pub',
          name: 'bunker_publish_artifact',
          arguments: JSON.stringify({
            path: 'dashboard.html',
            title: 'Q4 Dashboard',
            kind: 'html',
            summary: 'Publishing Q4 dashboard',
          }),
          result: JSON.stringify({
            artifactId: 'abcdef0123456789',
            title: 'Q4 Dashboard',
            kind: 'html',
            path: 'dashboard.html',
            size: 4096,
          }),
          startedAt: 12,
          endedAt: 13,
        },
      ]),
    )
    expect(view.timeline).toEqual([
      {
        id: 'view',
        type: 'bunker_step',
        tool: 'bunker_view_image',
        summary: 'Checking the revenue chart',
        status: 'completed',
        path: 'plots/chart.png',
        viewed: {
          fileName: 'chart.png',
          size: 2048,
          width: 800,
          height: 600,
          tiles: 1,
        },
        startedAt: 10,
        endedAt: 11,
      },
      {
        id: 'pub',
        type: 'bunker_step',
        tool: 'bunker_publish_artifact',
        summary: 'Publishing Q4 dashboard',
        status: 'completed',
        path: 'dashboard.html',
        published: {
          artifactId: 'abcdef0123456789',
          title: 'Q4 Dashboard',
          kind: 'html',
          size: 4096,
        },
        startedAt: 12,
        endedAt: 13,
      },
    ])
  })

  const call = (
    id: string,
    result: unknown,
  ): NonNullable<ShownMessage['timeline']>[number] => ({
    id,
    type: 'tool_call',
    toolCallId: id,
    name: 'remote_bash',
    arguments: JSON.stringify({ script: 'make', summary: id }),
    result,
  })
  const statuses = (message: ShownMessage) =>
    messageView(message).timeline?.map((block) =>
      block.type === 'bunker_step' ? [block.summary, block.status] : block.type,
    )
  const ran = (exitCode: number) =>
    JSON.stringify({ exitCode, stdout: '', stderr: '', truncated: false })
  // What the harness answers a call the reply's stop cut off.
  const stopped = {
    error: 'The call was stopped because the reply was stopped.',
  }
  const unreachable = { error: 'Unreachable.', code: 'BUNKER_UNAVAILABLE' }

  it('failed only when the call did not run or the Bunker cut the command off', () => {
    expect(
      statuses(
        reply([
          call('no match', ran(1)),
          call('timed out', ran(124)),
          call('printed too much', ran(137)),
          call('missing file', JSON.stringify({ error: 'No such file.' })),
          call('unreachable', unreachable),
        ]),
      ),
    ).toEqual([
      ['no match', 'completed'],
      ['timed out', 'failed'],
      ['printed too much', 'failed'],
      ['missing file', 'failed'],
      ['unreachable', 'failed'],
    ])
  })

  it('stopped, not failed, for the calls that end a stopped reply with a failure naming no cause', () => {
    const blocks = [
      call('earlier', stopped),
      { id: 'text', type: 'content', content: 'Trying again.' },
      call('unreachable', unreachable),
      call('cut', JSON.stringify(stopped)),
      call('after', stopped),
    ] satisfies ShownMessage['timeline']

    expect(statuses({ ...reply(blocks), isInterrupted: true })).toEqual([
      ['earlier', 'failed'],
      'content',
      ['unreachable', 'failed'],
      ['cut', 'stopped'],
      ['after', 'stopped'],
    ])
    // A reply that was not stopped failed its calls.
    expect(statuses(reply(blocks))).toEqual([
      ['earlier', 'failed'],
      'content',
      ['unreachable', 'failed'],
      ['cut', 'failed'],
      ['after', 'failed'],
    ])
  })

  it('names why a call failed by its code, and is stopped when its code says the stop cut it off', () => {
    const view = messageView(
      reply([
        call('starting', { error: 'Starting.', code: 'BUNKER_STARTING' }),
        call('lost', { error: 'Lost.', code: 'BUNKER_CALL_INTERRUPTED' }),
        call('stopped', { error: 'Stopped.', code: 'BUNKER_CALL_STOPPED' }),
        call('unexplained', { error: 'No such file.' }),
      ]),
    )

    expect(
      view.timeline?.map((block) =>
        block.type === 'bunker_step'
          ? [block.summary, block.status, block.failureCode]
          : block.type,
      ),
    ).toEqual([
      ['starting', 'failed', 'BUNKER_STARTING'],
      ['lost', 'failed', 'BUNKER_CALL_INTERRUPTED'],
      ['stopped', 'stopped', undefined],
      ['unexplained', 'failed', undefined],
    ])
  })

  it('starts the Bunker in its first call until any call has a result', () => {
    const starting = (blocks: ShownMessage['timeline']) =>
      messageView(reply(blocks ?? []), true).timeline?.map(
        (block) => block.type === 'bunker_step' && !!block.starting,
      )

    expect(
      starting([call('first', undefined), call('second', undefined)]),
    ).toEqual([true, false])
    expect(
      starting([call('first', undefined), call('second', ran(0))]),
    ).toEqual([false, false])
  })
})

describe('a reply whose Bunker export ended', () => {
  const exported = {
    id: 'att_out',
    kind: 'document',
    fileName: 'out.csv',
    mimeType: 'text/csv',
    size: 4,
    hasOriginal: true,
  }
  const exportCall = (id: string, attachment?: object) => ({
    id,
    type: 'tool_call' as const,
    toolCallId: id,
    name: 'bunker_export',
    arguments: JSON.stringify({ path: 'out.csv', summary: 'Saving it' }),
    result: JSON.stringify({ attachmentId: 'att_out' }),
    ...(attachment ? { metadata: { attachment } } : {}),
  })

  it('shows the file the result names before the reply lists it', () => {
    const view = messageView(
      reply([exportCall('out', exported), exportCall('again', exported)]),
      true,
    )

    expect(view.attachments).toEqual([
      {
        id: 'att_out',
        type: 'document',
        fileName: 'out.csv',
        mimeType: 'text/csv',
        fileSize: 4,
        textContent: undefined,
        thumbnailBase64: undefined,
        hasOriginal: true,
      },
    ])
  })

  it('shows the file once the reply lists it too', () => {
    const view = messageView({
      ...reply([exportCall('out', exported)]),
      attachments: [exported],
    } as ShownMessage)

    expect(view.attachments?.map(({ id }) => id)).toEqual(['att_out'])
  })

  it('shows nothing more when the result names no file', () => {
    expect(messageView(reply([exportCall('out')])).attachments).toBeUndefined()
  })
})

describe('the compaction markers of a chat', () => {
  const question = (id: string): Message => ({
    id,
    role: 'user',
    createdAt: '2026-10-28T09:00:00Z',
    content: id,
  })
  const answer = (id: string): Message => ({
    id,
    role: 'assistant',
    createdAt: '2026-10-28T09:00:01Z',
    timeline: [{ id: `${id}-text`, type: 'content', content: id }],
  })
  const messages: Message[] = [
    question('u1'),
    answer('a1'),
    {
      id: 'c1',
      role: 'compaction',
      createdAt: '2026-10-28T09:01:00Z',
      content: '## Goals and context\nA first question.',
      compaction: {
        messages: 2,
        startedAt: 1,
        endedAt: 2,
        model: 'long-summary',
        version: 1,
      },
    },
    question('u2'),
    answer('a2'),
    // A summary a run is still writing, which shows before the next message
    // shown, past one of a role this client does not know.
    { id: 'c2', role: 'compaction', createdAt: '2026-10-28T09:02:00Z' },
    { id: 'n1', role: 'narrator', createdAt: '2026-10-28T09:02:00Z' },
    question('u3'),
  ]
  const summarized = {
    id: 'c1',
    isRunning: false,
    summary: '## Goals and context\nA first question.',
    messageCount: 2,
  }

  it('shows each before the message after it, and leaves them out of the messages the actions name', () => {
    expect(compactionViews(messages, true)).toEqual({
      u2: summarized,
      u3: {
        id: 'c2',
        isRunning: true,
        summary: '',
        messageCount: 0,
        startedAt: Date.parse('2026-10-28T09:02:00Z'),
      },
    })
    expect(shownMessages(messages).map(({ id }) => id)).toEqual([
      'u1',
      'a1',
      'u2',
      'a2',
      'u3',
    ])
  })

  it('shows no summary being written once the run writing it is over', () => {
    expect(compactionViews(messages, false)).toEqual({ u2: summarized })
  })

  // A compaction of the latest exchange too leaves its marker after the last
  // reply, until a question follows it.
  const endsChat: Message[] = [
    question('u1'),
    answer('a1'),
    { ...messages[2], id: 'c3' },
  ]

  it('shows one that ends the chat after its last message', () => {
    expect(compactionViews(endsChat, false)).toEqual({
      [CHAT_END]: { ...summarized, id: 'c3' },
    })
  })

  it('offers to compact a chat only while a reply follows its latest marker', () => {
    expect(compactable(endsChat.slice(0, 2), true)).toBe(true)
    expect(compactable(endsChat, true)).toBe(false)
    expect(compactable([...endsChat, question('u2')], true)).toBe(false)
    expect(compactable([...endsChat, question('u2'), answer('a2')], true)).toBe(
      true,
    )
  })

  it('offers a harness that keeps the latest exchange only what comes before it', () => {
    const exchange = endsChat.slice(0, 2)
    const kept = [question('u2'), answer('a2')]
    expect(compactable(exchange, false)).toBe(false)
    expect(compactable([...exchange, ...kept], false)).toBe(true)
    expect(compactable([...endsChat, ...kept], false)).toBe(false)
    expect(compactable([...endsChat, ...kept, question('u3')], false)).toBe(
      true,
    )
  })
})

describe('Bunker deep research timeline steps', () => {
  it('folds consecutive web_download calls with redirect URLs, sources and prompt-injection checks', () => {
    const view = messageView(
      reply([
        {
          id: 'd1',
          type: 'tool_call',
          toolCallId: 'd1',
          name: 'web_download',
          arguments: '{"url":"https://uscg.test/redirect-pdf"}',
          result: {
            url: 'https://uscg.test/redirect-pdf',
            finalUrl: 'https://uscg.test/lighthouses-2025.pdf',
            contentType: 'application/pdf',
            sizeBytes: 18432,
          },
          display: {
            url: 'https://uscg.test/redirect-pdf',
            status: 'completed',
            promptInjection: { status: 'passed', passed: 1 },
            sources: [
              {
                url: 'https://uscg.test/lighthouses-2025.pdf',
                title: 'Downloaded file',
                injectionCheck: 'passed',
              },
            ],
          },
          startedAt: 100,
          endedAt: 250,
        },
        {
          id: 'd2',
          type: 'tool_call',
          toolCallId: 'd2',
          name: 'web_download',
          arguments: '{"url":"https://evil.test/injected.pdf"}',
          display: {
            url: 'https://evil.test/injected.pdf',
            status: 'completed',
            promptInjection: { status: 'blocked', blocked: 1 },
            sources: [],
            failed: [
              {
                url: 'https://evil.test/injected.pdf',
                injectionCheck: 'blocked',
              },
            ],
          },
          startedAt: 150,
          endedAt: 400,
        },
        {
          id: 'd3',
          type: 'tool_call',
          toolCallId: 'd3',
          name: 'web_download',
          arguments: '{"url":"https://sec.test/10k.pdf"}',
          display: {
            url: 'https://sec.test/10k.pdf',
            status: 'failed',
            promptInjection: { status: 'unavailable' },
            sources: [],
          },
          startedAt: 410,
          endedAt: 500,
        },
        {
          id: 'd4',
          type: 'tool_call',
          toolCallId: 'd4',
          name: 'web_download',
          arguments: '{"url":"https://evil.test/source-blocked.pdf"}',
          display: {
            url: 'https://evil.test/source-blocked.pdf',
            status: 'failed',
            sources: [
              {
                url: 'https://evil.test/source-blocked.pdf',
                title: 'Blocked source',
                injectionCheck: 'blocked',
              },
            ],
          },
          startedAt: 510,
          endedAt: 550,
        },
        {
          id: 'd5',
          type: 'tool_call',
          toolCallId: 'd5',
          name: 'web_download',
          arguments: '{"url":"https://sec.test/source-unavail.pdf"}',
          display: {
            url: 'https://sec.test/source-unavail.pdf',
            status: 'failed',
            sources: [
              {
                url: 'https://sec.test/source-unavail.pdf',
                title: 'Unscreened source',
                injectionCheck: 'unavailable',
              },
            ],
          },
          startedAt: 560,
          endedAt: 600,
        },
      ]),
    )

    expect(view.timeline).toEqual([
      {
        type: 'web_download',
        id: 'd1',
        startedAt: 100,
        endedAt: 600,
        downloads: [
          {
            id: 'd1',
            url: 'https://uscg.test/lighthouses-2025.pdf',
            status: 'completed',
            injectionCheck: 'passed',
            contentType: 'application/pdf',
            sizeBytes: 18432,
            sources: [
              {
                url: 'https://uscg.test/lighthouses-2025.pdf',
                title: 'Downloaded file',
                injectionCheck: 'passed',
              },
            ],
          },
          {
            id: 'd2',
            url: 'https://evil.test/injected.pdf',
            status: 'blocked',
            injectionCheck: 'blocked',
            sources: [],
          },
          {
            id: 'd3',
            url: 'https://sec.test/10k.pdf',
            status: 'failed',
            injectionCheck: 'unavailable',
            sources: [],
          },
          {
            id: 'd4',
            url: 'https://evil.test/source-blocked.pdf',
            status: 'blocked',
            injectionCheck: 'blocked',
            sources: [
              {
                url: 'https://evil.test/source-blocked.pdf',
                title: 'Blocked source',
                injectionCheck: 'blocked',
              },
            ],
          },
          {
            id: 'd5',
            url: 'https://sec.test/source-unavail.pdf',
            status: 'failed',
            injectionCheck: 'unavailable',
            sources: [
              {
                url: 'https://sec.test/source-unavail.pdf',
                title: 'Unscreened source',
                injectionCheck: 'unavailable',
              },
            ],
          },
        ],
      },
    ])

    const fallbackView = messageView(
      reply([
        {
          id: 'd_fallback',
          type: 'tool_call',
          toolCallId: 'd_fallback',
          name: 'web_download',
          arguments: '{"url":"https://uscg.test/chart.pdf"}',
          display: {
            url: 'https://uscg.test/chart.pdf',
            status: 'completed',
            sources: [],
          },
          result: {
            pages: [
              {
                url: 'https://uscg.test/chart.pdf',
                title: 'USCG Chart',
                injectionCheck: 'passed',
              },
            ],
          },
        },
      ]),
    )
    expect(fallbackView.timeline).toEqual([
      {
        type: 'web_download',
        id: 'd_fallback',
        downloads: [
          {
            id: 'd_fallback',
            url: 'https://uscg.test/chart.pdf',
            status: 'completed',
            injectionCheck: 'passed',
            sources: [
              {
                url: 'https://uscg.test/chart.pdf',
                title: 'USCG Chart',
                injectionCheck: 'passed',
              },
            ],
          },
        ],
      },
    ])
  })

  it('tracks research_subtopics live progress notes while streaming and final task outcomes once completed', () => {
    const runningBlock = {
      id: 'sub1',
      type: 'tool_call' as const,
      toolCallId: 'sub1',
      name: 'research_subtopics',
      arguments: JSON.stringify({
        tasks: [
          {
            id: 'eu-filings',
            title: 'EU filings',
            question: 'Check EU filings.',
          },
          {
            id: 'us-filings',
            title: 'US filings',
            question: 'Check US SEC filings.',
          },
        ],
      }),
      progress: [
        '[EU filings] Starting investigation',
        '[EU filings] completed (3 searches, 4 pages)',
        '[US filings] Searching: SEC 10-K 2025',
      ],
      startedAt: 1_000,
    }

    const streamingView = messageView(reply([runningBlock]), true)
    expect(streamingView.timeline).toEqual([
      {
        type: 'research_subtopics',
        id: 'sub1',
        status: 'running',
        startedAt: 1_000,
        endedAt: undefined,
        progressNotes: [
          '[EU filings] Starting investigation',
          '[EU filings] completed (3 searches, 4 pages)',
          '[US filings] Searching: SEC 10-K 2025',
        ],
        tasks: [
          {
            id: 'eu-filings',
            title: 'EU filings',
            status: 'completed',
            latestNote: 'completed (3 searches, 4 pages)',
          },
          {
            id: 'us-filings',
            title: 'US filings',
            status: 'running',
            latestNote: 'Searching: SEC 10-K 2025',
          },
        ],
      },
    ])

    const stoppedView = messageView(reply([runningBlock]), false)
    expect(stoppedView.timeline).toEqual([
      expect.objectContaining({
        type: 'research_subtopics',
        status: 'stopped',
        tasks: [
          expect.objectContaining({ id: 'eu-filings', status: 'completed' }),
          expect.objectContaining({ id: 'us-filings', status: 'stopped' }),
        ],
      }),
    ])

    const completedView = messageView(
      reply([
        {
          ...runningBlock,
          endedAt: 8_000,
          result: {
            tasks: [
              {
                id: 'eu-filings',
                title: 'EU filings',
                status: 'completed',
                searches: 3,
                pagesRead: 4,
                commandsRun: 1,
              },
              {
                id: 'us-filings',
                title: 'US filings',
                status: 'completed',
                searches: 2,
                pagesRead: 5,
              },
            ],
          },
        },
      ]),
      false,
    )
    expect(completedView.timeline).toEqual([
      {
        type: 'research_subtopics',
        id: 'sub1',
        status: 'completed',
        startedAt: 1_000,
        endedAt: 8_000,
        progressNotes: runningBlock.progress,
        tasks: [
          {
            id: 'eu-filings',
            title: 'EU filings',
            status: 'completed',
            searches: 3,
            pagesRead: 4,
            commandsRun: 1,
            latestNote: 'completed (3 searches, 4 pages)',
          },
          {
            id: 'us-filings',
            title: 'US filings',
            status: 'completed',
            searches: 2,
            pagesRead: 5,
            latestNote: 'Searching: SEC 10-K 2025',
          },
        ],
      },
    ])

    const longExplicitTitle = 'T'.repeat(140)
    const truncatedTitle = 'T'.repeat(120)
    const longTitleView = messageView(
      reply([
        {
          id: 'sub_long',
          type: 'tool_call',
          toolCallId: 'sub_long',
          name: 'research_subtopics',
          arguments: JSON.stringify({
            tasks: [
              {
                id: 'long-1',
                title: longExplicitTitle,
                question: 'Investigate beacons.',
              },
            ],
          }),
          progress: [`[${truncatedTitle}] completed (2 searches, 3 pages)`],
        },
      ]),
      true,
    )
    expect(longTitleView.timeline).toEqual([
      expect.objectContaining({
        type: 'research_subtopics',
        tasks: [
          {
            id: 'long-1',
            title: truncatedTitle,
            status: 'completed',
            latestNote: 'completed (2 searches, 3 pages)',
          },
        ],
      }),
    ])
  })

  it('maps research_steer notes once their content arrives', () => {
    const view = messageView(
      reply([
        {
          id: 'steer_empty',
          type: 'tool_call',
          toolCallId: 'steer_empty',
          name: 'research_steer',
          arguments: '{"content":"',
        },
        {
          id: 'steer_1',
          type: 'tool_call',
          toolCallId: 'steer_1',
          name: 'research_steer',
          arguments: JSON.stringify({
            content: '  Include post-2024 decommissioning records  ',
          }),
          result: { status: 'applied' },
          startedAt: 2_000,
          endedAt: 2_001,
        },
      ]),
      true,
    )

    expect(view.timeline).toEqual([
      {
        type: 'research_steer',
        id: 'steer_1',
        content: 'Include post-2024 decommissioning records',
        startedAt: 2_000,
        endedAt: 2_001,
      },
    ])
  })

  it('recognizes completed and failed web_download steps from result when display is absent', () => {
    const view = messageView(
      reply([
        {
          id: 'dl_pages',
          type: 'tool_call',
          toolCallId: 'dl_pages',
          name: 'web_download',
          arguments: '{"url":"https://uscg.test/redirect"}',
          result: {
            url: 'https://uscg.test/redirect',
            finalUrl: 'https://uscg.test/beacons.pdf',
            contentType: 'application/pdf',
            sizeBytes: 8192,
            pages: [
              {
                url: 'https://uscg.test/beacons.pdf',
                title: 'Downloaded file',
                injectionCheck: 'passed',
              },
            ],
            failed: [],
            promptInjection: { status: 'passed', passed: 1 },
          },
          startedAt: 10,
          endedAt: 20,
        },
        {
          id: 'dl_minimal',
          type: 'tool_call',
          toolCallId: 'dl_minimal',
          name: 'web_download',
          arguments: '{"url":"https://sec.test/data.csv"}',
          result: {
            url: 'https://sec.test/data.csv',
            contentType: 'text/csv',
            sizeBytes: 512,
          },
          startedAt: 25,
          endedAt: 35,
        },
        {
          id: 'dl_err',
          type: 'tool_call',
          toolCallId: 'dl_err',
          name: 'web_download',
          arguments: '{"url":"https://sec.test/missing.pdf"}',
          result: { error: '404 Not Found' },
          startedAt: 40,
          endedAt: 50,
        },
      ]),
    )

    expect(view.timeline).toEqual([
      {
        type: 'web_download',
        id: 'dl_pages',
        startedAt: 10,
        endedAt: 50,
        downloads: [
          {
            id: 'dl_pages',
            url: 'https://uscg.test/beacons.pdf',
            status: 'completed',
            injectionCheck: 'passed',
            contentType: 'application/pdf',
            sizeBytes: 8192,
            sources: [
              {
                url: 'https://uscg.test/beacons.pdf',
                title: 'Downloaded file',
                injectionCheck: 'passed',
              },
            ],
          },
          {
            id: 'dl_minimal',
            url: 'https://sec.test/data.csv',
            status: 'completed',
            contentType: 'text/csv',
            sizeBytes: 512,
            sources: [],
          },
          {
            id: 'dl_err',
            url: 'https://sec.test/missing.pdf',
            status: 'failed',
            sources: [],
          },
        ],
      },
    ])
  })
})
