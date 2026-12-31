import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { BYTES_PER_MB } from '@tinfoil/chat-client/format-file-size'
import { ERROR_ACTIONS, ERROR_CODES } from '@tinfoil/chat-client/protocol'
import { initialChat } from '@tinfoil/chat-client/reducer'
import { HarnessError } from '@tinfoil/chat-client/sse'
import 'fake-indexeddb/auto'
import { resolveObjectURL } from 'node:buffer'
import { createElement } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { testSession } from '../../../tests/harness-fixture'
import { PANEL_RECONNECT_DELAYS_MS, PANEL_SETTLED_MS } from '../src/config'
import { toWorkerSchema, type ToPanel, type View } from '../src/messages'
import { PanelConnection } from '../src/panel-connection'
import { TaskStore } from '../src/storage'
import { withTabStorage } from './tab-fixture'

const clerk = vi.hoisted(() => ({
  useUser: vi.fn<
    () => {
      user: null | {
        id: string
        unsafeMetadata: Record<string, boolean>
        updateMetadata: ReturnType<typeof vi.fn>
      }
    }
  >(),
}))
vi.mock('@clerk/chrome-extension', () => clerk)

// Every byte value, which a recording is free to hold.
const RECORDING = Uint8Array.from({ length: 256 }, (_, byte) => byte)
// The window the panel is in.
const WINDOW = 7

type Sent = {
  type: string
  id?: string
  windowId?: number
  audio?: string
  blobUrl?: string
  fileName?: string
  mimeType?: string
  token?: string | null
  failed?: boolean
}
// What the panel sent over its latest connection, and the worker's side of
// that connection.
let sent: Sent[]
let answer: (message: ToPanel) => void
let disconnect: () => void
// How many connections the panel has made.
let connections: number
// What a worker does with a connection as it is made.
let onConnect: () => void

beforeEach(() => {
  clerk.useUser.mockReturnValue({ user: null })
  fakeBrowser.reset()
  sent = []
  connections = 0
  onConnect = () => {}
  vi.stubGlobal('chrome', {
    runtime: {
      connect: () => {
        connections++
        sent = []
        const port = {
          postMessage: (message: Sent) => sent.push(message),
          disconnect: () => {},
          onMessage: {
            addListener: (listener: (message: ToPanel) => void) => {
              answer = listener
            },
          },
          onDisconnect: {
            addListener: (listener: () => void) => {
              disconnect = listener
            },
          },
        }
        queueMicrotask(() => onConnect())
        return port
      },
    },
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

test('the composer picks a prompt and a tab without sending either shortcut as text', async () => {
  const saved = {
    id: crypto.randomUUID(),
    name: 'Recap',
    instructions: 'Summarize.',
  }
  await fakeBrowser.storage.local.set({
    'prompts:alice': { prompts: [saved], defaultId: null },
  })
  const preset = {
    id: 'builtin:tutor',
    name: 'Tutor',
    systemPrompt: 'Explain.',
    icon: 'student',
    builtIn: true,
    description: '',
  }
  const { commands } = await panelShowing({
    session: { ...testSession, presets: [preset] },
    tasks: [],
    verified: true,
  })
  const query = vi.fn(async () => [
    {
      id: 12,
      title: 'Report / team@example.org',
      url: 'https://reports.example.com/private',
    },
    { id: 13, title: 'Restricted', url: 'chrome://settings' },
    { id: 14, title: 'Report', url: 'https://news.example.org/latest' },
    { id: 15, title: 'Private', url: 'https://example.org', incognito: true },
  ])
  vi.stubGlobal('chrome', {
    ...chrome,
    storage: withTabStorage(),
    tabs: { query },
  })
  const composer = screen.getByRole<HTMLTextAreaElement>('textbox', {
    name: 'Message',
  })
  const type = (value: string) =>
    fireEvent.change(composer, { target: { value } })
  const press = (key: string) => fireEvent.keyDown(composer, { key })
  type('https://example.org/a/b')
  expect(screen.queryByRole('listbox')).toBeNull()
  type('/')
  await screen.findByText(/Allow browser access/)
  expect(query).not.toHaveBeenCalled()
  press('Escape')
  await act(async () => fakeBrowser.storage.local.set({ browserAllowed: true }))
  type('Explain @')
  const prompts = within(
    screen.getByRole('listbox', { name: 'Prompt library' }),
  )
  const recap = await prompts.findByRole('option', { name: saved.name })
  expect(
    prompts.getAllByRole('option').map((item) => item.textContent),
  ).toEqual([preset.name, saved.name])
  fireEvent.click(recap)
  expect(composer.value).toBe('Explain ')
  expect(
    screen.getByRole('button', { name: `Remove prompt: ${saved.name}` }),
  ).toBeVisible()
  type('Explain /')
  const tabs = within(await screen.findByRole('listbox', { name: 'Open tabs' }))
  expect(query).toHaveBeenCalledWith({ windowId: WINDOW })
  expect(tabs.getAllByRole('option')).toHaveLength(2)
  type('Explain /Report / team@example')
  press('Enter')
  expect(composer.value).toBe('Explain ')
  fireEvent.click(
    screen.getByRole('button', {
      name: 'Remove tab: Report / team@example.org',
    }),
  )
  type('Explain /NEWS')
  const filtered = within(
    await screen.findByRole('listbox', { name: 'Open tabs' }),
  )
  expect(filtered.getByRole('option', { selected: true })).toHaveTextContent(
    'news.example.org',
  )
  press('Enter')
  expect(commands()).toEqual([])
  expect(composer.value).toBe('Explain ')
  expect(
    screen.getByRole('button', { name: 'Remove tab: Report' }),
  ).toBeVisible()
  press('Enter')
  expect(commands()).toEqual([
    {
      kind: 'send',
      content: 'Explain',
      model: 'auto',
      autoIntelligence: 'high',
      effort: 'medium',
      promptId: saved.id,
      tab: { id: 14, session: expect.any(String) },
    },
  ])
  const command = sent.find((entry) => entry.type === 'command')!
  await act(async () => answer({ type: 'result', id: command.id! }))
  expect(
    screen.queryByRole('button', { name: 'Remove tab: Report' }),
  ).toBeNull()
})

test('a new chat can skip its default prompt before sending a suggestion', async () => {
  const saved = {
    id: crypto.randomUUID(),
    name: 'Tutor',
    instructions: 'Explain each step.',
  }
  await fakeBrowser.storage.local.set({
    'prompts:alice': { prompts: [saved], defaultId: saved.id },
  })
  const { commands } = await panelShowing({
    session: testSession,
    tasks: [],
    verified: true,
  })
  const remove = await screen.findByRole('button', {
    name: `Remove prompt: ${saved.name}`,
  })
  expect(within(screen.getByRole('main')).queryByRole('combobox')).toBeNull()
  fireEvent.click(remove)
  expect(remove).not.toBeInTheDocument()
  const content = 'Summarize the current page'
  fireEvent.click(screen.getByRole('button', { name: content }))
  expect(commands()).toEqual([
    {
      kind: 'send',
      content,
      model: 'auto',
      autoIntelligence: 'high',
      effort: 'medium',
      promptId: null,
    },
  ])
})

test('the side panel sends picked, dropped and pasted files together without a typed message', async () => {
  vi.stubGlobal('browser', fakeBrowser)
  vi.stubGlobal('chrome', {
    runtime: { ...chrome.runtime, getURL: fakeBrowser.runtime.getURL },
  })
  const { ChatPanel } = await import('../src/panel/chat-panel')
  const { container } = render(
    createElement(ChatPanel, {
      owner: 'alice',
      windowId: WINDOW,
      getToken: async () => 'token',
      isDarkMode: false,
    }),
  )
  const session = {
    ...testSession,
    composer: {
      ...testSession.composer,
      attachments: [
        ...testSession.composer.attachments,
        { accept: ['.mp3'], maxBytes: 2000 },
      ],
    },
  }
  act(() =>
    answer({ type: 'state', view: { session, verified: true, tasks: [] } }),
  )
  const picker =
    container.querySelector<HTMLInputElement>('input[type="file"]')!
  expect(picker.accept.split(',')).toEqual(
    expect.arrayContaining(['.txt', '.pdf']),
  )
  const notes = new File(['router results'], 'notes.TXT', {
    type: 'text/plain',
  })
  const report = new File(['%PDF'], 'report.pdf', { type: 'application/pdf' })
  const clip = new File(['recording'], 'clip.mp3', { type: 'audio/mpeg' })
  fireEvent.change(picker, { target: { files: [notes] } })
  fireEvent.drop(screen.getByRole('main'), {
    dataTransfer: { types: ['Files'], files: [report] },
  })
  fireEvent.paste(screen.getByRole('textbox', { name: 'Message' }), {
    clipboardData: { files: [clip] },
  })
  const files = [
    {
      id: 'notes',
      kind: 'document',
      fileName: notes.name,
      mimeType: notes.type,
      textContent: 'router results',
    },
    {
      id: 'pdf',
      kind: 'document',
      fileName: report.name,
      mimeType: report.type,
      pages: [{ page: 1, text: 'PDF text', is_scanned: false, image: '' }],
    },
    {
      id: 'audio',
      kind: 'audio',
      fileName: clip.name,
      mimeType: clip.type,
      textContent: 'The transcript',
    },
  ]
  for (const attachment of files.toReversed()) {
    const id = await waitFor(() => {
      const upload = sent.find(
        (entry) =>
          entry.type === 'upload' && entry.fileName === attachment.fileName,
      )
      if (!upload?.id) throw new Error(`No upload for ${attachment.fileName}`)
      return upload.id
    })
    await act(async () => answer({ type: 'uploaded', id, attachment }))
  }
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  const command = sent.find((entry) => entry.type === 'command')
  expect(toWorkerSchema.parse(command)).toMatchObject({
    type: 'command',
    command: { kind: 'send', content: '', attachments: files },
  })
  await act(async () => answer({ type: 'result', id: command!.id! }))
  expect(screen.queryByText(notes.name)).toBeNull()
})

test('a task the hourly limit stopped counts down to the reset, and offers to go on only once it passes', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  vi.stubGlobal('browser', fakeBrowser)
  vi.stubGlobal('chrome', {
    runtime: { ...chrome.runtime, getURL: fakeBrowser.runtime.getURL },
  })
  const { ChatPanel } = await import('../src/panel/chat-panel')
  render(
    createElement(ChatPanel, {
      owner: 'alice',
      windowId: WINDOW,
      getToken: async () => 'token',
      isDarkMode: false,
    }),
  )
  const error = 'You have reached your 3-hour usage limit.'
  act(() =>
    answer({
      type: 'state',
      view: {
        tasks: [],
        verified: true,
        task: {
          id: 'task',
          title: 'Stopped',
          state: initialChat(),
          phase: 'interrupted',
          model: 'gpt-oss-120b',
          effort: 'low',
          captures: [],
          queue: [],
          resumes: [],
          answerable: [],
          answerSaves: {},
          error,
          quota: 'hourly',
          resetsAt: new Date(Date.now() + 90 * 60_000).toISOString(),
        },
      },
    }),
  )
  expect(screen.getByRole('alert')).toHaveTextContent(error)
  expect(screen.getByText('Resets in 1h 30m')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Resume task' })).toBeNull()

  act(() => vi.advanceTimersByTime(60 * 60_000))
  expect(screen.getByText('Resets in 30m')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Resume task' })).toBeNull()

  act(() => vi.advanceTimersByTime(30 * 60_000))
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Your usage limit has reset.',
  )
  expect(screen.queryByText(/^Resets in/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Resume task' }))
  expect(
    toWorkerSchema.parse(sent.find((entry) => entry.type === 'command')),
  ).toMatchObject({ type: 'command', command: { kind: 'resume' } })
})

test('the hourly limit gives way to the offer of API credits, and comes back only if the user declines it', async () => {
  const updateMetadata = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({
      id: 'alice',
      unsafeMetadata: { api_credits_enabled_personal: true },
    })
  clerk.useUser.mockReturnValue({
    user: {
      id: 'alice',
      unsafeMetadata: { api_credits_enabled_personal: false },
      updateMetadata,
    },
  })
  vi.stubGlobal('browser', fakeBrowser)
  vi.stubGlobal('chrome', {
    runtime: { ...chrome.runtime, getURL: fakeBrowser.runtime.getURL },
  })
  const { ChatPanel } = await import('../src/panel/chat-panel')
  render(
    createElement(ChatPanel, {
      owner: 'alice',
      windowId: WINDOW,
      getToken: async () => 'token',
      isDarkMode: false,
    }),
  )
  const error = 'You have reached your 3-hour usage limit.'
  const until = Date.now() + 90 * 60_000
  const limited = (credits: View['credits']): View => ({
    tasks: [],
    verified: true,
    credits,
    task: {
      id: 'task',
      title: 'Stopped',
      state: initialChat(),
      phase: 'interrupted',
      model: 'gpt-oss-120b',
      effort: 'low',
      captures: [],
      queue: [],
      resumes: [],
      answerable: [],
      answerSaves: {},
      error,
      quota: 'hourly',
      resetsAt: new Date(until).toISOString(),
    },
  })
  const offer = () =>
    screen.queryByRole('region', { name: /continue with API credits/i })
  act(() =>
    answer({ type: 'state', view: limited({ mode: 'offered', until }) }),
  )
  expect(offer()).toBeInTheDocument()
  expect(screen.queryByText(error)).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
  expect(updateMetadata).not.toHaveBeenCalled()
  expect(offer()).toBeNull()
  expect(screen.getByText(error)).toBeInTheDocument()

  act(() =>
    answer({
      type: 'state',
      view: { tasks: [], verified: true, credits: { mode: 'offered', until } },
    }),
  )
  expect(offer()).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Use API credits' }))
  expect(offer()).toBeInTheDocument()
  act(() =>
    answer({ type: 'state', view: limited({ mode: 'offered', until }) }),
  )
  const accept = () =>
    fireEvent.click(within(offer()!).getByRole('button', { name: 'Continue' }))
  const accepted = () => {
    const commands = sent.filter((entry) => entry.type === 'command')
    return commands.at(-1)!
  }
  accept()
  await screen.findByText(/Couldn’t save your API credit setting/)
  expect(accepted()).toBeUndefined()
  expect(updateMetadata).toHaveBeenCalledWith({
    unsafeMetadata: { api_credits_enabled_personal: true },
  })
  accept()
  await waitFor(() => expect(accepted()).toBeDefined())
  expect(toWorkerSchema.parse(accepted())).toMatchObject({
    command: { kind: 'acceptCredits', until },
  })
  // The offer stays answered while the worker takes it up.
  const declining = () =>
    within(offer()!).getByRole('button', { name: 'Not now' })
  expect(declining()).toBeDisabled()
  expect(screen.queryByText(error)).toBeNull()

  // An acceptance that fails leaves the offer to accept again.
  const failed = accepted()
  act(() => answer({ type: 'result', id: failed.id!, error }))
  await waitFor(() => expect(declining()).toBeEnabled())
  // The failure shows, and the limit still holds the task until its reset.
  expect(screen.getByText(error)).toBeInTheDocument()
  expect(screen.getByText(/^Resets in/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Resume task' })).toBeNull()
  accept()
  await waitFor(() => expect(accepted().id).not.toBe(failed.id))

  // The credits are in use before the task the limit stopped goes on.
  act(() =>
    answer({ type: 'state', view: limited({ mode: 'credits', until }) }),
  )
  act(() => answer({ type: 'result', id: accepted().id! }))
  await waitFor(() => expect(offer()).toBeNull())
  expect(screen.queryByText(error)).toBeNull()
})

test('a task the hourly limit stopped without saying when it resets can be resumed', async () => {
  vi.stubGlobal('browser', fakeBrowser)
  vi.stubGlobal('chrome', {
    runtime: { ...chrome.runtime, getURL: fakeBrowser.runtime.getURL },
  })
  const { ChatPanel } = await import('../src/panel/chat-panel')
  render(
    createElement(ChatPanel, {
      owner: 'alice',
      windowId: WINDOW,
      getToken: async () => 'token',
      isDarkMode: false,
    }),
  )
  act(() =>
    answer({
      type: 'state',
      view: {
        tasks: [],
        verified: true,
        task: {
          id: 'task',
          title: 'Stopped',
          state: initialChat(),
          phase: 'interrupted',
          model: 'gpt-oss-120b',
          effort: 'low',
          captures: [],
          queue: [],
          resumes: [],
          answerable: [],
          answerSaves: {},
          error: 'You have reached your 3-hour usage limit.',
          quota: 'hourly',
        },
      },
    }),
  )
  expect(screen.queryByText(/^Resets in/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Resume task' }))
  expect(
    toWorkerSchema.parse(sent.find((entry) => entry.type === 'command')),
  ).toMatchObject({ type: 'command', command: { kind: 'resume' } })
})

// A task the free daily limit stopped, as the worker shows it.
const freeLimited = (resetsAt?: string): View => ({
  tasks: [],
  verified: true,
  task: {
    id: 'task',
    title: 'Stopped',
    state: initialChat(),
    phase: 'interrupted',
    model: 'gpt-oss-120b',
    effort: 'low',
    captures: [],
    queue: [],
    resumes: [],
    answerable: [],
    answerSaves: {},
    error: 'The daily quota is exhausted',
    quota: 'free_daily',
    ...(resetsAt ? { resetsAt } : {}),
  },
})

test('a task the free daily limit stopped counts down to when free messages come back and offers Premium, then offers to go on once they do', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  vi.stubGlobal('browser', fakeBrowser)
  vi.stubGlobal('chrome', {
    runtime: { ...chrome.runtime, getURL: fakeBrowser.runtime.getURL },
  })
  const { ChatPanel } = await import('../src/panel/chat-panel')
  render(
    createElement(ChatPanel, {
      owner: 'alice',
      windowId: WINDOW,
      getToken: async () => 'token',
      isDarkMode: false,
    }),
  )
  const resetsAt = new Date(Date.now() + 90 * 60_000).toISOString()
  act(() => answer({ type: 'state', view: freeLimited(resetsAt) }))
  const reached = screen.getByRole('region', {
    name: 'Daily free limit reached',
  })
  expect(screen.queryByText('The daily quota is exhausted')).toBeNull()
  expect(
    within(reached).getByRole('link', { name: 'Upgrade to Premium' }),
  ).toHaveAttribute('href', 'https://chat.tinfoil.sh/chat?upgrade=premium')
  expect(within(reached).getByText('Resets in 1h 30m')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Resume task' })).toBeNull()

  act(() => vi.advanceTimersByTime(90 * 60_000))
  const lifted = screen.getByRole('region', {
    name: 'Your free messages are back',
  })
  expect(within(lifted).queryByRole('link')).toBeNull()
  expect(screen.queryByText(/^Resets in/)).toBeNull()
  // The task goes on only when the user asks it to.
  expect(sent.filter((entry) => entry.type === 'command')).toEqual([])
  fireEvent.click(within(lifted).getByRole('button', { name: 'Resume task' }))
  expect(
    toWorkerSchema.parse(sent.find((entry) => entry.type === 'command')),
  ).toMatchObject({ type: 'command', command: { kind: 'resume' } })
})

test.each([undefined, 'not-a-date'])(
  'a task the free daily limit stopped without a reset time it can read (%s) offers Premium and can be resumed',
  async (resetsAt) => {
    vi.stubGlobal('browser', fakeBrowser)
    vi.stubGlobal('chrome', {
      runtime: { ...chrome.runtime, getURL: fakeBrowser.runtime.getURL },
    })
    const { ChatPanel } = await import('../src/panel/chat-panel')
    render(
      createElement(ChatPanel, {
        owner: 'alice',
        windowId: WINDOW,
        getToken: async () => 'token',
        isDarkMode: false,
      }),
    )
    act(() => answer({ type: 'state', view: freeLimited(resetsAt) }))
    const reached = screen.getByRole('region', {
      name: 'Daily free limit reached',
    })
    expect(screen.queryByText(/^Resets in/)).toBeNull()
    expect(
      within(reached).getByRole('link', { name: 'Upgrade to Premium' }),
    ).toBeInTheDocument()
    fireEvent.click(
      within(reached).getByRole('button', { name: 'Resume task' }),
    )
    expect(
      toWorkerSchema.parse(sent.find((entry) => entry.type === 'command')),
    ).toMatchObject({ type: 'command', command: { kind: 'resume' } })
  },
)

const asked = (id: string) => ({
  id,
  role: 'user' as const,
  content: 'Compare these tabs',
  createdAt: '2026-12-21T00:00:00Z',
})

test.each([
  {
    held: 'the message alone',
    messages: [asked('question')],
    explained:
      'This message is too long for the free plan. Send a shorter message or a smaller file.',
  },
  {
    held: 'earlier messages outside the window shown',
    messages: [asked('question')],
    hasOlder: true,
    explained:
      'This chat is too long for the free plan. Start a new chat to keep going for free.',
  },
  {
    held: 'earlier messages',
    messages: [
      asked('earlier'),
      {
        id: 'reply',
        role: 'assistant' as const,
        content: 'Here is the table.',
        createdAt: '2026-12-21T00:00:01Z',
      },
      asked('question'),
    ],
    explained:
      'This chat is too long for the free plan. Start a new chat to keep going for free.',
  },
])(
  'a task too long for the free plan, with $held, says why in its own words and offers Premium, not to resume it',
  async ({ messages, hasOlder = false, explained }) => {
    vi.stubGlobal('browser', fakeBrowser)
    vi.stubGlobal('chrome', {
      runtime: { ...chrome.runtime, getURL: fakeBrowser.runtime.getURL },
    })
    const { ChatPanel } = await import('../src/panel/chat-panel')
    render(
      createElement(ChatPanel, {
        owner: 'alice',
        windowId: WINDOW,
        getToken: async () => 'token',
        isDarkMode: false,
      }),
    )
    const said = 'The chat service says CONTEXT_TOO_LARGE'
    act(() =>
      answer({
        type: 'state',
        view: {
          tasks: [],
          verified: true,
          task: {
            ...freeLimited().task!,
            state: { ...initialChat(), messages, hasOlder },
            error: said,
            quota: 'free_chat',
            code: ERROR_CODES.contextTooLarge,
          },
        },
      }),
    )
    const limited = screen.getByRole('region', { name: 'Free plan limit' })
    expect(within(limited).getByText(explained)).toBeInTheDocument()
    expect(screen.queryByText(said)).toBeNull()
    expect(
      within(limited).getByRole('link', { name: 'Upgrade to Premium' }),
    ).toHaveAttribute('href', 'https://chat.tinfoil.sh/chat?upgrade=premium')
    expect(screen.queryByRole('button', { name: 'Resume task' })).toBeNull()
  },
)

function connected(
  token: () => Promise<string | null> = async () => 'token',
  opens?: string,
) {
  const connection = new PanelConnection('alice', WINDOW, token, opens)
  const close = connection.connect()
  return { connection, close }
}

const STATE: View = { tasks: [], verified: true }

const recording = () =>
  new File([RECORDING], 'audio.webm', { type: 'audio/webm' })

// The request to transcribe, once the recording has been read to send it.
const requested = () =>
  vi.waitFor(() => {
    const request = sent.find((message) => message.type === 'transcribe')
    if (!request?.id) throw new Error('No recording was sent')
    return { ...request, id: request.id }
  })

test('a recording reaches the worker whole and is answered with its text', async () => {
  const { connection, close } = connected()
  const text = connection.transcribe(recording())
  const request = await requested()
  expect(request.mimeType).toBe('audio/webm')
  expect(
    Uint8Array.from(atob(request.audio!), (byte) => byte.charCodeAt(0)),
  ).toEqual(RECORDING)
  answer({ type: 'transcript', id: request.id, text: 'hello there' })
  await expect(text).resolves.toBe('hello there')
  close()
})

test('what the chat service refused is refused in its own terms, and anything else as a plain failure', async () => {
  const { connection, close } = connected()
  const refused = connection.transcribe(recording()).catch((cause) => cause)
  const first = await requested()
  const detail = {
    code: ERROR_CODES.badRequest,
    action: ERROR_ACTIONS.stop,
    message: 'The recording could not be read.',
  }
  answer({
    type: 'transcript',
    id: first.id,
    error: detail.message,
    refusal: { detail, status: 400 },
  })
  const refusal = await refused
  expect(refusal).toBeInstanceOf(HarnessError)
  expect(refusal).toMatchObject({ detail, status: 400 })

  sent = []
  const failed = connection.transcribe(recording()).catch((cause) => cause)
  const second = await requested()
  answer({ type: 'transcript', id: second.id, error: 'Sign in first.' })
  const failure = await failed
  expect(failure).not.toBeInstanceOf(HarnessError)
  expect(failure).toEqual(new Error('Sign in first.'))
  close()
})

test('a recording given up on or cut off by the worker is not left waiting', async () => {
  const { connection, close } = connected()
  const giveUp = new AbortController()
  const abandoned = connection
    .transcribe(recording(), giveUp.signal)
    .catch((cause) => cause)
  const first = await requested()
  const reason = new DOMException('Timed out', 'TimeoutError')
  giveUp.abort(reason)
  expect(await abandoned).toBe(reason)
  // The worker is told to give it up too, and its late answer is dropped.
  expect(sent).toContainEqual({ type: 'cancel', id: first.id })
  answer({ type: 'transcript', id: first.id, text: 'too late' })

  sent = []
  const cutOff = connection.transcribe(recording()).catch((cause) => cause)
  await requested()
  disconnect()
  expect(await cutOff).toEqual(
    new Error('The extension restarted before it answered. Try again.'),
  )
  close()
  await expect(connection.transcribe(recording())).rejects.toThrow(
    'Reopen the panel to reconnect.',
  )
})

test('a file reaches the worker whole and is answered with its attachment, or why it has none', async () => {
  const { connection, close } = connected()
  const uploadRequested = () =>
    vi.waitFor(() => {
      const request = sent.find((message) => message.type === 'upload')
      if (!request?.id) throw new Error('No file was sent')
      return { ...request, id: request.id }
    })
  const picture = new File([RECORDING], 'page.png', { type: 'image/png' })
  const uploaded = connection.upload(picture)
  const first = await uploadRequested()
  expect(first).toMatchObject({ fileName: 'page.png', mimeType: 'image/png' })
  expect(
    new Uint8Array(await resolveObjectURL(first.blobUrl!)!.arrayBuffer()),
  ).toEqual(RECORDING)
  const attachment = {
    id: 'picture',
    kind: 'image',
    fileName: 'page.png',
    mimeType: 'image/png',
    thumbnail: 'thumbnail',
    base64: 'copy',
  }
  answer({ type: 'uploaded', id: first.id, attachment })
  await expect(uploaded).resolves.toEqual(attachment)
  expect(resolveObjectURL(first.blobUrl!)).toBeUndefined()

  sent = []
  const refused = connection.upload(picture).catch((cause) => cause)
  const second = await uploadRequested()
  const detail = {
    code: ERROR_CODES.attachmentUnsupported,
    action: ERROR_ACTIONS.revise,
    message: 'The image could not be decoded',
  }
  answer({
    type: 'uploaded',
    id: second.id,
    error: detail.message,
    refusal: { detail, status: 415 },
  })
  expect(await refused).toMatchObject({ detail, status: 415 })

  sent = []
  const cutOff = connection.upload(picture).catch((cause) => cause)
  expect(resolveObjectURL(second.blobUrl!)).toBeUndefined()
  const last = await uploadRequested()
  disconnect()
  expect(await cutOff).toEqual(
    new Error('The extension restarted before it answered. Try again.'),
  )
  expect(resolveObjectURL(last.blobUrl!)).toBeUndefined()
  close()
})

test('a 50 MiB text attachment crosses the upload port by reference and its full text can be sent', async () => {
  const { connection, close } = connected()
  const textContent = 'a'.repeat(50 * BYTES_PER_MB)
  const file = new File([textContent], 'large.txt', { type: 'text/plain' })
  const uploading = connection.upload(file)
  const request = sent.find((entry) => entry.type === 'upload')!
  expect(resolveObjectURL(request.blobUrl!)?.size).toBe(file.size)
  const attachment = {
    id: 'large',
    kind: 'document',
    mimeType: file.type,
    fileName: file.name,
    textContent,
  }
  answer({ type: 'uploaded', id: request.id!, attachment })
  const ready = await uploading
  const command = {
    kind: 'send',
    content: '',
    model: 'gpt-oss-120b',
    effort: 'low',
    attachments: [ready],
  }
  expect(
    toWorkerSchema.parse({ type: 'command', id: 'send', command }),
  ).toMatchObject({ command })
  close()
})

test('a connection the worker closed is made again, and what waited on the old one is answered', async () => {
  const { connection, close } = connected()
  expect(sent).toEqual([{ type: 'hello', owner: 'alice', windowId: WINDOW }])
  answer({ type: 'state', view: STATE })
  const waiting = connection.command({ kind: 'new' }).catch((cause) => cause)
  // The browser stopped the worker.
  disconnect()
  expect(await waiting).toEqual(
    new Error('The extension restarted before it answered. Try again.'),
  )
  await vi.waitFor(() => expect(connections).toBe(2))
  expect(sent).toEqual([{ type: 'hello', owner: 'alice', windowId: WINDOW }])
  expect(connection.snapshot().error).toBeUndefined()

  // The worker it started is heard as the one before was.
  const view: View = {
    ...STATE,
    tasks: [{ id: 'task', title: 'Kept', updatedAt: 1 }],
    task: {
      id: 'task',
      title: 'Kept',
      state: initialChat(),
      phase: 'completed',
      model: 'gpt-oss-120b',
      effort: 'low',
      captures: [],
      queue: [],
      resumes: [],
      answerable: [],
      answerSaves: {},
    },
  }
  answer({ type: 'state', view })
  expect(connection.snapshot()).toEqual(view)

  // A panel showing a chat when its worker is stopped asks the next worker
  // for that chat, where one newly opened asks for none.
  disconnect()
  await vi.waitFor(() => expect(connections).toBe(3))
  expect(sent).toEqual([
    {
      type: 'hello',
      owner: 'alice',
      windowId: WINDOW,
      shown: 'task',
      reconnecting: true,
    },
  ])
  close()
})

test('a panel a task opened asks for the task’s chat, until the worker has told it what to show', async () => {
  const { close } = connected(undefined, 'task')
  const asked = { type: 'hello', owner: 'alice', windowId: WINDOW }
  expect(sent).toEqual([{ ...asked, shown: 'task' }])
  // The worker stopped before it answered.
  disconnect()
  await vi.waitFor(() => expect(connections).toBe(2))
  expect(sent).toEqual([{ ...asked, shown: 'task' }])

  // The chat has since given way to a new one, which the panel shows.
  answer({ type: 'state', view: STATE })
  disconnect()
  await vi.waitFor(() => expect(connections).toBe(3))
  expect(sent).toEqual([asked])
  close()
})

test('a worker that only ever closes the connection is given up on, and the panel says so', async () => {
  vi.useFakeTimers()
  onConnect = () => disconnect()
  const { connection, close } = connected()
  await vi.runAllTimersAsync()
  // The first connection, and one after each wait.
  expect(connections).toBe(PANEL_RECONNECT_DELAYS_MS.length + 1)
  expect(connection.snapshot().error).toContain('Reopen the panel')
  close()
})

test('a worker that says what it holds and then closes, again and again, is given up on too', async () => {
  vi.useFakeTimers()
  onConnect = () => {
    answer({ type: 'state', view: STATE })
    disconnect()
  }
  const { connection, close } = connected()
  await vi.runAllTimersAsync()
  expect(connections).toBe(PANEL_RECONNECT_DELAYS_MS.length + 1)
  expect(connection.snapshot().error).toContain('Reopen the panel')
  close()
})

test('a connection that lasted is made again at once, however often the worker is stopped', async () => {
  vi.useFakeTimers()
  const { connection, close } = connected()
  const stops = PANEL_RECONNECT_DELAYS_MS.length * 2
  for (let stop = 1; stop <= stops; stop++) {
    answer({ type: 'state', view: STATE })
    await vi.advanceTimersByTimeAsync(PANEL_SETTLED_MS)
    disconnect()
    await vi.advanceTimersByTimeAsync(0)
    expect(connections).toBe(stop + 1)
  }
  expect(connection.snapshot().error).toBeUndefined()
  close()
})

test('a draft survives panel handoff, early keystrokes before hello, and worker reconnects', async () => {
  vi.useFakeTimers()
  const { connection, close } = connected()
  // User starts typing in the newly opened panel before the worker answers hello.
  connection.setDraft('world')
  answer({ type: 'state', view: STATE })
  answer({ type: 'draft', text: 'hello ' })
  expect(connection.draftSnapshot()).toBe('hello world')
  expect(sent).toContainEqual({ type: 'draft', text: 'hello world' })

  // A worker restart with no in-memory draft (fresh: true) restores this
  // panel's draft without duplicating it.
  await vi.advanceTimersByTimeAsync(PANEL_SETTLED_MS)
  disconnect()
  await vi.advanceTimersByTimeAsync(0)
  expect(connections).toBe(2)
  answer({ type: 'state', view: STATE })
  answer({ type: 'draft', text: '', fresh: true })
  expect(connection.draftSnapshot()).toBe('hello world')
  expect(sent).toContainEqual({ type: 'draft', text: 'hello world' })

  // Reconnecting to a worker whose draft was updated by another panel adopts
  // the newer draft rather than clobbering it.
  await vi.advanceTimersByTimeAsync(PANEL_SETTLED_MS)
  disconnect()
  await vi.advanceTimersByTimeAsync(0)
  expect(connections).toBe(3)
  answer({ type: 'state', view: STATE })
  answer({ type: 'draft', text: 'from sibling panel' })
  expect(connection.draftSnapshot()).toBe('from sibling panel')

  // Clearing the composer while disconnected replays the empty draft on
  // reconnect so the old text does not reappear.
  await vi.advanceTimersByTimeAsync(PANEL_SETTLED_MS)
  disconnect()
  connection.setDraft('')
  await vi.advanceTimersByTimeAsync(0)
  expect(connections).toBe(4)
  expect(sent).toContainEqual({ type: 'draft', text: '' })
  answer({ type: 'state', view: STATE })
  answer({ type: 'draft', text: 'from sibling panel' })
  expect(connection.draftSnapshot()).toBe('')
  close()
})

test('a panel whose place another account took leaves it the worker, and says so', async () => {
  vi.useFakeTimers()
  const { connection, close } = connected()
  answer({ type: 'state', view: STATE })
  const waiting = connection.command({ kind: 'new' }).catch((cause) => cause)
  answer({ type: 'replaced' })
  disconnect()
  await vi.runAllTimersAsync()
  expect(connections).toBe(1)
  expect(connection.snapshot().error).toContain('open under another account')
  // What it was waiting on is answered with the same reason.
  expect(await waiting).toEqual(new Error(connection.snapshot().error))
  close()
})

test('a panel out of sight connects again only once it is looked at', async () => {
  vi.useFakeTimers()
  const { close } = connected()
  answer({ type: 'state', view: STATE })
  const visibility = vi
    .spyOn(document, 'visibilityState', 'get')
    .mockReturnValue('hidden')
  disconnect()
  await vi.runAllTimersAsync()
  expect(connections).toBe(1)
  visibility.mockReturnValue('visible')
  document.dispatchEvent(new Event('visibilitychange'))
  expect(connections).toBe(2)
  // Looking at it again later connects no second time.
  document.dispatchEvent(new Event('visibilitychange'))
  expect(connections).toBe(2)
  close()
})

test('a hidden panel reconnects for a recurring check without waiting for visibility', async () => {
  vi.useFakeTimers()
  const { close } = connected()
  const view = askedView({})
  view.task!.timer = {
    id: 'timer',
    reason: 'Check delivery',
    fireAt: new Date(Date.now() + 60_000).toISOString(),
    repeat: true,
    delaySeconds: 60,
  }
  answer({ type: 'state', view })
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  disconnect()
  await vi.advanceTimersByTimeAsync(0)
  expect(connections).toBe(2)
  expect(sent).toEqual([
    {
      type: 'hello',
      owner: 'alice',
      windowId: WINDOW,
      shown: view.task!.id,
      reconnecting: true,
    },
  ])
  close()
})

test('a sign-in that could not be asked about is told apart from one that has ended', async () => {
  let token: () => Promise<string | null> = async () => null
  const { close } = connected(() => token())
  const answered = () =>
    vi.waitFor(() => {
      const reply = sent.find((message) => message.type === 'token')
      if (!reply) throw new Error('No token was answered')
      return reply
    })
  answer({ type: 'token', id: 'ended' })
  expect(await answered()).toEqual({ type: 'token', id: 'ended', token: null })

  sent = []
  token = async () => {
    throw new TypeError('Failed to fetch')
  }
  answer({ type: 'token', id: 'unknown' })
  expect(await answered()).toEqual({
    type: 'token',
    id: 'unknown',
    token: null,
    failed: true,
  })
  close()
})

// The questions a reply asks the user in a card: which delivery, of which
// one option is the answer, and which extras, of which any number are.
const CARD = JSON.stringify({
  title: 'Shipping',
  questions: [
    {
      id: 'speed',
      prompt: 'Which delivery?',
      selection: 'single',
      freeText: true,
      options: [
        { id: 'standard', label: 'Standard' },
        { id: 'express', label: 'Express' },
      ],
    },
    {
      id: 'extras',
      prompt: 'Any extras?',
      selection: 'multiple',
      freeText: true,
      options: [
        { id: 'wrap', label: 'Gift wrap' },
        { id: 'note', label: 'Gift note' },
      ],
    },
  ],
})
// What the worker tells the panel of a chat whose reply asked the card: the
// answers the card holds, and what the chat lets the user do with it.
function askedView(
  given: {
    answers?: Record<string, string[]>
    written?: Record<string, string>
  } = {},
  {
    phase = 'completed',
    answerable = ['ask'],
    answerSaves = {},
    writtenAnswers = true,
    later = [],
  }: {
    phase?: NonNullable<View['task']>['phase']
    answerable?: string[]
    answerSaves?: NonNullable<View['task']>['answerSaves']
    writtenAnswers?: boolean
    later?: NonNullable<View['task']>['state']['messages']
  } = {},
): View {
  return {
    session: {
      ...testSession,
      features: { ...testSession.features, writtenAnswers },
    },
    verified: true,
    tasks: [],
    task: {
      id: 'task',
      title: 'Order',
      state: {
        ...initialChat(),
        messages: [
          {
            id: 'question',
            role: 'user',
            content: 'Order the book',
            createdAt: '2026-11-13T00:00:00Z',
          },
          {
            id: 'reply',
            role: 'assistant',
            createdAt: '2026-11-13T00:00:01Z',
            timeline: [
              {
                id: 'ask',
                toolCallId: 'ask',
                type: 'tool_call',
                name: 'render_questions',
                arguments: CARD,
                complete: true,
                ...given,
              },
            ],
          },
          ...later,
        ],
      },
      phase,
      model: 'gpt-oss-120b',
      effort: 'low',
      captures: [],
      queue: [],
      resumes: [],
      answerable,
      answerSaves,
    },
  }
}
// The panel, showing what the worker tells it, with what it asks of the
// worker.
async function panelShowing(view: View) {
  vi.stubGlobal('browser', fakeBrowser)
  vi.stubGlobal('chrome', {
    runtime: { ...chrome.runtime, getURL: fakeBrowser.runtime.getURL },
  })
  const { ChatPanel } = await import('../src/panel/chat-panel')
  render(
    createElement(ChatPanel, {
      owner: 'alice',
      windowId: WINDOW,
      getToken: async () => 'token',
      isDarkMode: false,
    }),
  )
  const show = (next: View) => act(() => answer({ type: 'state', view: next }))
  show(view)
  const commands = () =>
    sent.flatMap((entry) => {
      const message = toWorkerSchema.parse(entry)
      return message.type === 'command' ? [message.command] : []
    })
  const question = (name: RegExp) => within(screen.getByRole('group', { name }))
  return {
    show,
    commands,
    speed: () => question(/Which delivery/),
    extras: () => question(/Any extras/),
    submit: () => screen.getByRole('button', { name: 'Submit answers' }),
  }
}
const answerOf = (changes: object) => ({
  kind: 'answer',
  messageId: 'reply',
  toolCallId: 'ask',
  ...changes,
})

test('the card shows the answers and the save the chat holds, and has the worker keep what the user picks and writes', async () => {
  const { show, commands, speed, extras, submit } = await panelShowing(
    askedView({ answers: { extras: ['wrap'] } }),
  )
  expect(screen.getByText('Shipping')).toBeVisible()
  expect(screen.getByText('1 of 2 answered')).toBeVisible()
  expect(speed().getByRole('radio', { name: 'Standard' })).not.toBeChecked()
  expect(speed().getByRole('radio', { name: 'Express' })).not.toBeChecked()
  expect(extras().getByRole('checkbox', { name: 'Gift wrap' })).toBeChecked()
  expect(
    extras().getByRole('checkbox', { name: 'Gift note' }),
  ).not.toBeChecked()
  expect(
    screen.getByText('Saved. Your answers are sent with your next message.'),
  ).toBeVisible()
  expect(submit()).toBeEnabled()

  fireEvent.click(speed().getByRole('radio', { name: 'Express' }))
  fireEvent.click(extras().getByRole('checkbox', { name: 'Gift note' }))
  expect(commands()).toEqual([
    answerOf({ answers: { speed: ['express'] } }),
    answerOf({ answers: { extras: ['wrap', 'note'] } }),
  ])
  // The answers show at once, before the worker says it holds them.
  expect(speed().getByRole('radio', { name: 'Express' })).toBeChecked()
  expect(extras().getByRole('checkbox', { name: 'Gift note' })).toBeChecked()
  expect(screen.getByText('2 of 2 answered')).toBeVisible()
  // The worker shows the answers while it saves them.
  show(
    askedView(
      { answers: { speed: ['express'], extras: ['wrap', 'note'] } },
      { answerSaves: { ask: 'saving' } },
    ),
  )
  expect(speed().getByRole('radio', { name: 'Express' })).toBeChecked()
  expect(screen.getByText('2 of 2 answered')).toBeVisible()
  expect(screen.getByText('Saving…')).toBeVisible()

  // Writing an answer to a question of one choice takes its option back,
  // and the answer is saved as the field is left.
  const own = speed().getByRole('textbox', { name: 'Your own answer' })
  fireEvent.change(own, { target: { value: ' Overnight ' } })
  expect(speed().getByRole('radio', { name: 'Express' })).not.toBeChecked()
  expect(commands()).toHaveLength(2)
  fireEvent.blur(own)
  expect(commands().at(-1)).toEqual(
    answerOf({ answers: { speed: null }, written: { speed: 'Overnight' } }),
  )
  show(
    askedView(
      {
        answers: { extras: ['wrap', 'note'] },
        written: { speed: 'Overnight' },
      },
      { answerSaves: { ask: 'failed' } },
    ),
  )
  expect(speed().getByRole('textbox')).toHaveValue('Overnight')
  expect(screen.getByText(/could not be saved/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(commands().at(-1)).toEqual({ kind: 'retryAnswers' })

  // Picking an option in its place clears what was written.
  fireEvent.click(speed().getByRole('radio', { name: 'Standard' }))
  expect(commands().at(-1)).toEqual(
    answerOf({ answers: { speed: ['standard'] }, written: { speed: null } }),
  )
  // A checklist keeps its options beside what is written, which Enter
  // saves without sending the answers.
  const more = extras().getByRole('textbox', { name: 'Your own answer' })
  fireEvent.change(more, { target: { value: 'A ribbon' } })
  fireEvent.keyDown(more, { key: 'Enter' })
  expect(commands().at(-1)).toEqual(
    answerOf({ written: { extras: 'A ribbon' } }),
  )
  expect(commands().some(({ kind }) => kind === 'send')).toBe(false)
  expect(more).toHaveValue('A ribbon')
  expect(speed().getByRole('radio', { name: 'Standard' })).toBeChecked()

  // What the worker then says the chat holds takes the place of what the
  // panel showed meanwhile.
  show(
    askedView({
      answers: { extras: ['wrap', 'note'] },
      written: { speed: 'Overnight' },
    }),
  )
  expect(speed().getByRole('radio', { name: 'Standard' })).not.toBeChecked()
  expect(speed().getByRole('textbox')).toHaveValue('Overnight')
  expect(extras().getByRole('textbox')).toHaveValue('')
})

test("the card's button saves what its fields hold and sends the answers alone, until they are sent", async () => {
  const given = { answers: { extras: ['wrap'] } }
  const { show, commands, speed, extras, submit } = await panelShowing(
    askedView(given),
  )
  const draft = screen.getByRole('textbox', { name: 'Message' })
  fireEvent.change(draft, { target: { value: 'Also add a bookmark' } })
  fireEvent.change(speed().getByRole('textbox'), {
    target: { value: 'Overnight' },
  })
  fireEvent.change(extras().getByRole('textbox'), {
    target: { value: 'A ribbon' },
  })
  fireEvent.click(submit())
  expect(commands()).toEqual([
    answerOf({ written: { speed: 'Overnight' } }),
    answerOf({ written: { extras: 'A ribbon' } }),
    {
      kind: 'send',
      content: '',
      model: 'auto',
      autoIntelligence: testSession.auto.default,
      effort: 'medium',
    },
  ])
  // Each field goes on showing what it held.
  expect(speed().getByText('Overnight')).toBeVisible()
  expect(extras().getByText('A ribbon')).toBeVisible()
  // What was drafted in the composer waits for its own message.
  const sending = sent.findLast((entry) => entry.type === 'command')!
  await act(async () => answer({ type: 'result', id: sending.id! }))
  expect(draft).toHaveValue('Also add a bookmark')

  // The message that sent the answers holds them as they are.
  const answered = { ...given, written: { speed: 'Overnight' } }
  show(
    askedView(answered, {
      later: [
        {
          id: 'answers',
          role: 'user',
          content: '',
          createdAt: '2026-11-13T00:01:00Z',
          answers: [
            {
              toolCallId: 'ask',
              title: 'Shipping',
              questions: [
                {
                  id: 'speed',
                  prompt: 'Which delivery?',
                  answered: true,
                  selected: [],
                  written: 'Overnight',
                },
                {
                  id: 'extras',
                  prompt: 'Any extras?',
                  answered: true,
                  selected: [{ id: 'wrap', label: 'Gift wrap' }],
                },
              ],
            },
          ],
        },
      ],
    }),
  )
  expect(screen.getByText('Your answers were sent.')).toBeVisible()
  expect(submit()).toBeDisabled()
  expect(screen.getByText('Answered 2 of 2 questions')).toBeVisible()
  // An answer changed since is there to send again.
  show(
    askedView(
      { ...answered, answers: { extras: ['wrap', 'note'] } },
      { later: [] },
    ),
  )
  expect(submit()).toBeEnabled()
})

test('the card takes no answers while the task runs, and no written answer where the chat service takes none', async () => {
  const given = {
    answers: { extras: ['wrap'] },
    written: { speed: 'Overnight' },
  }
  const { show, commands, speed, extras, submit } = await panelShowing(
    askedView(given, {
      phase: 'running',
      answerable: [],
      later: [
        {
          id: 'next',
          role: 'user',
          content: 'Go on',
          createdAt: '2026-11-13T00:01:00Z',
        },
      ],
    }),
  )
  const note = () => extras().getByRole('checkbox', { name: 'Gift note' })
  expect(note()).toBeDisabled()
  expect(submit()).toBeDisabled()
  expect(screen.queryByRole('textbox', { name: 'Your own answer' })).toBeNull()
  // What the user wrote still shows.
  expect(speed().getByText('Overnight')).toBeVisible()
  fireEvent.click(note())
  fireEvent.click(submit())
  expect(commands()).toEqual([])

  // The chat rests, with a chat service that takes no written answers.
  show(askedView(given, { writtenAnswers: false }))
  expect(note()).toBeEnabled()
  expect(screen.queryByRole('textbox', { name: 'Your own answer' })).toBeNull()
  expect(speed().getByText('Overnight')).toBeVisible()
  fireEvent.click(note())
  expect(commands()).toEqual([
    answerOf({ answers: { extras: ['wrap', 'note'] } }),
  ])
  expect(note()).toBeChecked()
  // An answer the worker refuses is taken back, and the panel says why.
  const refused = sent.findLast((entry) => entry.type === 'command')!
  await act(async () =>
    answer({
      type: 'result',
      id: refused.id!,
      error: 'That question cannot be answered right now.',
    }),
  )
  expect(note()).not.toBeChecked()
  expect(screen.getByRole('alert')).toHaveTextContent(
    'That question cannot be answered right now.',
  )
})

test('the chats modal searches saved history by title and message content and opens a chosen chat', async () => {
  const store = new TaskStore()
  const createdAt = '2026-12-21T00:00:00Z'
  const tasks = [
    {
      id: 'chat-a',
      owner: 'alice',
      title: 'Answer Questions',
      updatedAt: 200,
      state: {
        ...initialChat(),
        messages: [
          {
            id: 'm1',
            role: 'user' as const,
            content: 'Find the renewal date for Acme Corp',
            createdAt,
          },
        ],
      },
      phase: 'completed' as const,
      lastPrompt: 'Find the renewal date for Acme Corp',
      model: 'gpt-oss-120b',
      effort: 'low' as const,
    },
    {
      id: 'chat-b',
      owner: 'alice',
      title: 'Portfolio Analysis Review',
      updatedAt: 100,
      state: initialChat(),
      phase: 'completed' as const,
      lastPrompt: 'Review my portfolio',
      model: 'gpt-oss-120b',
      effort: 'low' as const,
    },
  ]
  for (const task of tasks) await store.put(task)
  try {
    const { commands } = await panelShowing({
      session: testSession,
      verified: true,
      tasks: tasks.map(({ id, title, updatedAt }) => ({
        id,
        title,
        updatedAt,
      })),
    })
    fireEvent.click(screen.getByRole('button', { name: 'Chats' }))
    const dialog = await screen.findByRole('dialog', { name: 'Recent chats' })
    const search = within(dialog).getByRole('textbox', { name: 'Search chats' })
    fireEvent.change(search, { target: { value: 'acme corp' } })
    await waitFor(() =>
      expect(
        within(within(dialog).getByRole('list'))
          .getAllByRole('listitem')
          .map(
            (item) =>
              item.querySelector('button[data-chat-select]')?.textContent,
          ),
      ).toEqual(['Answer Questions']),
    )
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Answer Questions' }),
    )
    expect(commands()).toEqual([{ kind: 'select', id: 'chat-a' }])
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Recent chats' })).toBeNull(),
    )
  } finally {
    for (const task of tasks) await store.delete(task.owner, task.id)
    await store.close()
  }
})

test('a port that throws as disconnected before onDisconnect fires is replaced at once, keeping drafts and commands working', async () => {
  vi.useFakeTimers()
  let dead = false
  vi.stubGlobal('chrome', {
    runtime: {
      connect: () => {
        connections++
        const currentConnection = connections
        sent = []
        const port = {
          postMessage: (message: Sent) => {
            if (dead && currentConnection === 1) {
              throw new Error('Attempting to use a disconnected port object')
            }
            sent.push(message)
          },
          disconnect: () => {},
          onMessage: {
            addListener: (listener: (message: ToPanel) => void) => {
              answer = listener
            },
          },
          onDisconnect: {
            addListener: (listener: () => void) => {
              disconnect = listener
            },
          },
        }
        queueMicrotask(() => onConnect())
        return port
      },
    },
  })

  const { connection, close } = connected()
  answer({ type: 'state', view: STATE })
  answer({ type: 'draft', text: '' })
  await vi.advanceTimersByTimeAsync(PANEL_SETTLED_MS)

  // Chromium closes the first port's Mojo pipe without delivering onDisconnect yet.
  dead = true
  const result = connection.command({ kind: 'new' })
  expect(connections).toBe(2)
  const sentCommand = sent.find((entry) => entry.type === 'command')
  expect(sentCommand).toMatchObject({
    type: 'command',
    command: { kind: 'new' },
  })
  answer({ type: 'result', id: sentCommand!.id! })
  await expect(result).resolves.toBeUndefined()
  expect(connection.snapshot().error).toBeUndefined()
  close()
})

test('a command sent while a hidden panel waits to reconnect wakes the connection immediately', async () => {
  vi.useFakeTimers()
  const { connection, close } = connected()
  answer({ type: 'state', view: STATE })
  await vi.advanceTimersByTimeAsync(PANEL_SETTLED_MS)
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  disconnect()
  expect(connections).toBe(1)

  const result = connection.command({ kind: 'new' })
  expect(connections).toBe(2)
  const sentCommand = sent.find((entry) => entry.type === 'command')
  expect(sentCommand).toBeDefined()
  answer({ type: 'result', id: sentCommand!.id! })
  await expect(result).resolves.toBeUndefined()
  close()
})
