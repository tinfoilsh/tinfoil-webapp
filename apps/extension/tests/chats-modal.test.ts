import '@testing-library/jest-dom/vitest'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { initialChat } from '@tinfoil/chat-client/reducer'
import 'fake-indexeddb/auto'
import { createElement } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import type { SearchableTaskStore } from '../src/chat-search'
import { ChatsModal } from '../src/panel/chats-modal'
import { TaskStore, type Task } from '../src/storage'

const stores: TaskStore[] = []
const openStore = () => {
  const store = new TaskStore(crypto.randomUUID())
  stores.push(store)
  return store
}

afterEach(async () => {
  cleanup()
  vi.useRealTimers()
  await Promise.all(stores.splice(0).map((store) => store.close()))
})

const makeTask = (
  overrides: Partial<Task> & Pick<Task, 'id' | 'owner' | 'title' | 'updatedAt'>,
): Task => ({
  state: initialChat(),
  phase: 'completed',
  lastPrompt: '',
  model: 'gpt-oss-120b',
  effort: 'low',
  ...overrides,
})

const listedTitles = () =>
  within(screen.getByRole('list'))
    .getAllByRole('listitem')
    .map((item) => item.querySelector('button[data-chat-select]')?.textContent)

test('searches saved chats by title and visible message content, ranks title matches first, and ignores hidden or other-account text', async () => {
  const store = openStore()
  const readSpy = vi.spyOn(store, 'readTasks')
  const createdAt = '2026-12-21T00:00:00Z'

  const stripeTask = makeTask({
    id: 'stripe',
    owner: 'alice',
    title: 'Stripe Product Creation',
    updatedAt: 100,
    state: {
      ...initialChat(),
      messages: [
        { id: 'u1', role: 'user', content: 'Create a new plan', createdAt },
        {
          id: 'a1',
          role: 'assistant',
          createdAt,
          timeline: [
            {
              id: 't1',
              type: 'content',
              content: 'Configured the webhook endpoint.',
            },
          ],
        },
      ],
    },
  })

  const genericTask = makeTask({
    id: 'generic',
    owner: 'alice',
    title: 'Answer Questions',
    updatedAt: 300,
    resumes: ['hidden-resume'],
    state: {
      ...initialChat(),
      messages: [
        {
          id: 'u2',
          role: 'user',
          content: 'Check my stripe billing status',
          createdAt,
          attachments: [
            {
              id: 'att1',
              kind: 'document',
              fileName: 'invoice-q4.pdf',
              mimeType: 'application/pdf',
            },
          ],
        },
        {
          id: 'hidden-resume',
          role: 'user',
          content: 'secret-resume-only prompt',
          createdAt,
        },
        {
          id: 'compact',
          role: 'compaction',
          content: 'compaction-summary-only',
          createdAt,
        },
        {
          id: 'a2',
          role: 'assistant',
          createdAt,
          timeline: [
            {
              id: 'think',
              type: 'thinking',
              content: 'private-thinking-only',
            },
            {
              id: 'tool',
              type: 'tool_call',
              name: 'browser_action',
              arguments: '{"action":"read"}',
              result: { text: 'dom-button-noise' },
            },
            {
              id: 'reply',
              type: 'content',
              content: 'Your subscription is active.',
            },
          ],
        },
      ],
    },
  })

  const cubicTask = makeTask({
    id: 'cubic',
    owner: 'alice',
    title: 'Cubic AI Review Setup',
    updatedAt: 200,
    state: {
      ...initialChat(),
      messages: [
        {
          id: 'a3',
          role: 'assistant',
          content: 'Connected your repository successfully.',
          createdAt,
        },
        {
          id: 'u3',
          role: 'user',
          content: '',
          createdAt,
          answers: [
            {
              toolCallId: 'ask1',
              title: 'Deployment target',
              questions: [
                {
                  id: 'q1',
                  prompt: 'Which region?',
                  answered: true,
                  selected: [{ id: 'eu', label: 'Frankfurt' }],
                  written: 'canary-cluster',
                },
              ],
            },
          ],
        },
      ],
    },
    queue: [
      {
        id: 'queued1',
        content: 'queued-followup check',
        model: 'gpt-oss-120b',
        effort: 'low',
      },
    ],
  })

  const bobTask = makeTask({
    id: 'cubic',
    owner: 'bob',
    title: 'Bob Private Chat',
    updatedAt: 400,
    state: {
      ...initialChat(),
      messages: [
        {
          id: 'bu1',
          role: 'user',
          content: 'bobs-private-note',
          createdAt,
        },
      ],
    },
  })

  for (const task of [stripeTask, genericTask, cubicTask, bobTask])
    await store.put(task)

  const chats = [genericTask, cubicTask, stripeTask].map(
    ({ id, title, updatedAt }) => ({ id, title, updatedAt }),
  )

  render(
    createElement(ChatsModal, {
      isOpen: true,
      onClose: vi.fn(),
      owner: 'alice',
      store,
      chats,
      onSelect: vi.fn(),
      onDelete: vi.fn(),
      isDarkMode: true,
    }),
  )

  const search = screen.getByRole('textbox', { name: 'Search chats' })
  expect(listedTitles()).toEqual([
    'Answer Questions',
    'Cubic AI Review Setup',
    'Stripe Product Creation',
  ])
  expect(readSpy).not.toHaveBeenCalled()

  // Title match ranks above newer message-body match.
  fireEvent.change(search, { target: { value: 'stripe' } })
  await waitFor(() =>
    expect(listedTitles()).toEqual([
      'Stripe Product Creation',
      'Answer Questions',
    ]),
  )
  expect(readSpy).toHaveBeenCalledTimes(1)

  // Multi-word title match, cross-field match, attachment, fallback reply,
  // widget answer, and queued message all match without re-reading IndexedDB.
  fireEvent.change(search, { target: { value: 'cubic setup' } })
  expect(listedTitles()).toEqual(['Cubic AI Review Setup'])

  fireEvent.change(search, { target: { value: 'stripe webhook' } })
  expect(listedTitles()).toEqual(['Stripe Product Creation'])

  fireEvent.change(search, { target: { value: 'invoice-q4.pdf' } })
  expect(listedTitles()).toEqual(['Answer Questions'])

  fireEvent.change(search, { target: { value: 'repository' } })
  expect(listedTitles()).toEqual(['Cubic AI Review Setup'])

  fireEvent.change(search, { target: { value: 'canary-cluster' } })
  expect(listedTitles()).toEqual(['Cubic AI Review Setup'])

  fireEvent.change(search, { target: { value: 'queued-followup' } })
  expect(listedTitles()).toEqual(['Cubic AI Review Setup'])

  expect(readSpy).toHaveBeenCalledTimes(1)

  // Hidden resume messages, compaction summaries, thinking traces, browser DOM
  // output, and another account's chat never match; empty status stays outside
  // the list element.
  for (const excluded of [
    'secret-resume-only',
    'compaction-summary-only',
    'private-thinking-only',
    'dom-button-noise',
    'bobs-private-note',
  ]) {
    fireEvent.change(search, { target: { value: excluded } })
    expect(within(screen.getByRole('list')).queryAllByRole('listitem')).toEqual(
      [],
    )
    expect(screen.getByRole('status')).toHaveTextContent('No matching chats.')
    expect(
      within(screen.getByRole('list')).queryByText('No matching chats.'),
    ).toBeNull()
  }

  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
  expect(search).toHaveValue('')
  expect(search).toHaveFocus()
  expect(listedTitles()).toEqual([
    'Answer Questions',
    'Cubic AI Review Setup',
    'Stripe Product Creation',
  ])
})

test('shows title matches immediately while history loads and drops in-flight results on account switch', async () => {
  const realStore = openStore()
  const createdAt = '2026-12-21T00:00:00Z'
  await realStore.put(
    makeTask({
      id: 'c2',
      owner: 'alice',
      title: 'Notes',
      updatedAt: 100,
      state: {
        ...initialChat(),
        messages: [
          {
            id: 'm1',
            role: 'user',
            content: 'alice-secret token',
            createdAt,
          },
        ],
      },
    }),
  )
  await realStore.put(
    makeTask({
      id: 'c2',
      owner: 'bob',
      title: 'Notes',
      updatedAt: 100,
      state: {
        ...initialChat(),
        messages: [{ id: 'm2', role: 'user', content: 'bob body', createdAt }],
      },
    }),
  )

  let releaseAlice!: () => void
  const aliceGate = new Promise<void>((resolve) => {
    releaseAlice = resolve
  })
  const store: SearchableTaskStore = {
    async readTasks(owner, ids, read) {
      if (owner === 'alice') await aliceGate
      return realStore.readTasks(owner, ids, read)
    },
  }

  const chats = [
    { id: 'c1', title: 'Roadmap Draft', updatedAt: 200 },
    { id: 'c2', title: 'Notes', updatedAt: 100 },
  ]
  const props = {
    isOpen: true,
    onClose: vi.fn(),
    owner: 'alice',
    store,
    chats,
    onSelect: vi.fn(),
    onDelete: vi.fn(),
    isDarkMode: false,
  }
  const view = render(createElement(ChatsModal, props))
  const search = screen.getByRole('textbox', { name: 'Search chats' })

  // Shows "Searching…" instead of "No matching chats." while waiting on store.
  fireEvent.change(search, { target: { value: 'alice-secret' } })
  expect(screen.getByRole('status')).toHaveTextContent('Searching…')

  // Title match is shown immediately even before store read resolves.
  fireEvent.change(search, { target: { value: 'roadmap' } })
  expect(listedTitles()).toEqual(['Roadmap Draft'])

  // Switching account before alice's read resolves prevents alice's text from
  // leaking into bob's search results.
  fireEvent.change(search, { target: { value: 'alice-secret' } })
  view.rerender(createElement(ChatsModal, { ...props, owner: 'bob' }))
  await act(async () => {
    releaseAlice()
    await Promise.resolve()
  })
  await waitFor(() =>
    expect(screen.getByRole('status')).toHaveTextContent('No matching chats.'),
  )
  expect(within(screen.getByRole('list')).queryAllByRole('listitem')).toEqual(
    [],
  )
})

test('supports keyboard navigation, opens the first match on Enter, and resets state on close', () => {
  const store = openStore()
  const onSelect = vi.fn()
  const chats = [
    { id: 'c1', title: 'Alpha Plan', updatedAt: 300 },
    { id: 'c2', title: 'Alpha Notes', updatedAt: 200 },
    { id: 'c3', title: 'Beta Review', updatedAt: 100 },
  ]
  const props = {
    isOpen: true,
    onClose: vi.fn(),
    owner: 'alice',
    store,
    chats,
    onSelect,
    onDelete: vi.fn(),
    isDarkMode: false,
  }
  const view = render(createElement(ChatsModal, props))
  const search = screen.getByRole('textbox', { name: 'Search chats' })

  // Pressing Enter with an empty query does not accidentally open a chat.
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(onSelect).not.toHaveBeenCalled()

  // Typing in search cancels an open delete confirmation.
  fireEvent.click(screen.getByRole('button', { name: 'Delete Alpha Plan' }))
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
  fireEvent.change(search, { target: { value: 'alpha' } })
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()

  // ArrowDown / ArrowUp move focus between the search input and matching rows.
  fireEvent.keyDown(search, { key: 'ArrowDown' })
  const firstRow = screen.getByRole('button', { name: 'Alpha Plan' })
  const secondRow = screen.getByRole('button', { name: 'Alpha Notes' })
  expect(firstRow).toHaveFocus()

  fireEvent.keyDown(firstRow, { key: 'ArrowDown' })
  expect(secondRow).toHaveFocus()

  fireEvent.keyDown(secondRow, { key: 'ArrowUp' })
  expect(firstRow).toHaveFocus()

  fireEvent.keyDown(firstRow, { key: 'ArrowUp' })
  expect(search).toHaveFocus()

  // Pressing Enter with an active query selects the first matching chat.
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(onSelect).toHaveBeenCalledWith('c1')

  // Closing and reopening clears the search query.
  view.rerender(createElement(ChatsModal, { ...props, isOpen: false }))
  view.rerender(createElement(ChatsModal, { ...props, isOpen: true }))
  expect(screen.getByRole('textbox', { name: 'Search chats' })).toHaveValue('')
  expect(listedTitles()).toEqual(['Alpha Plan', 'Alpha Notes', 'Beta Review'])
})

test('falls back to title search when reading saved chats fails without retrying in a loop', async () => {
  const readTasks = vi
    .fn()
    .mockRejectedValue(new Error('IndexedDB unavailable'))
  const chats = [{ id: 'c1', title: 'Quarterly Budget', updatedAt: 100 }]

  render(
    createElement(ChatsModal, {
      isOpen: true,
      onClose: vi.fn(),
      owner: 'alice',
      store: { readTasks },
      chats,
      onSelect: vi.fn(),
      onDelete: vi.fn(),
      isDarkMode: false,
    }),
  )

  const search = screen.getByRole('textbox', { name: 'Search chats' })
  fireEvent.change(search, { target: { value: 'missing' } })
  await waitFor(() =>
    expect(screen.getByRole('status')).toHaveTextContent('No matching chats.'),
  )
  expect(readTasks).toHaveBeenCalledTimes(1)

  fireEvent.change(search, { target: { value: 'budget' } })
  expect(listedTitles()).toEqual(['Quarterly Budget'])
  expect(readTasks).toHaveBeenCalledTimes(1)
})

test('refreshes only an updated chat after the refresh debounce', async () => {
  const store = openStore()
  const createdAt = '2026-12-21T00:00:00Z'
  const first = makeTask({
    id: 'c1',
    owner: 'alice',
    title: 'Active Task',
    updatedAt: 100,
    state: {
      ...initialChat(),
      messages: [
        { id: 'm1', role: 'user', content: 'initial note', createdAt },
      ],
    },
  })
  const second = makeTask({
    id: 'c2',
    owner: 'alice',
    title: 'Older Task',
    updatedAt: 50,
    state: {
      ...initialChat(),
      messages: [{ id: 'm2', role: 'user', content: 'old note', createdAt }],
    },
  })
  await store.put(first)
  await store.put(second)
  const readSpy = vi.spyOn(store, 'readTasks')

  const baseProps = {
    isOpen: true,
    onClose: vi.fn(),
    owner: 'alice',
    store,
    chats: [
      { id: 'c1', title: first.title, updatedAt: 100 },
      { id: 'c2', title: second.title, updatedAt: 50 },
    ],
    onSelect: vi.fn(),
    onDelete: vi.fn(),
    isDarkMode: false,
  }
  const view = render(createElement(ChatsModal, baseProps))
  const search = screen.getByRole('textbox', { name: 'Search chats' })

  fireEvent.change(search, { target: { value: 'fresh-answer' } })
  await waitFor(() =>
    expect(screen.getByRole('status')).toHaveTextContent('No matching chats.'),
  )
  expect(readSpy).toHaveBeenCalledTimes(1)

  // Save a newer reply into c1 before switching to fake timers for the
  // refresh debounce, leaving IndexedDB operations on real async ticks.
  await store.put({
    ...first,
    updatedAt: 200,
    state: {
      ...initialChat(),
      messages: [
        { id: 'm1', role: 'user', content: 'initial note', createdAt },
        {
          id: 'm3',
          role: 'assistant',
          content: 'fresh-answer ready',
          createdAt,
        },
      ],
    },
  })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

  view.rerender(
    createElement(ChatsModal, {
      ...baseProps,
      chats: [
        { id: 'c1', title: first.title, updatedAt: 200 },
        { id: 'c2', title: second.title, updatedAt: 50 },
      ],
    }),
  )
  expect(readSpy).toHaveBeenCalledTimes(1)

  await act(async () => {
    vi.advanceTimersByTime(500)
  })
  vi.useRealTimers()
  await waitFor(() => expect(listedTitles()).toEqual(['Active Task']))
  expect(readSpy).toHaveBeenCalledTimes(2)
  expect(readSpy.mock.calls[1][1]).toEqual(['c1'])
})
