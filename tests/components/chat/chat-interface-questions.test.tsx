import { ChatInterface } from '@/components/chat/chat-interface'
import { authTokenManager } from '@/services/auth'
import { HarnessError } from '@/services/harness/sse'
import type {
  AnswerChanges,
  Frame,
  GivenAnswers,
  Message,
  SavedAnswers,
  Thread,
  Turn,
} from '@/services/harness/types'
import { resetSafeguards } from '@/services/safeguards'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { client, KEY, signIn, testSession } from '../../harness-fixture'
import { refuseFetch } from './chat-interface-fixture'

vi.mock('@clerk/react', async () => (await import('./chat-page-mocks')).clerk)
vi.mock('next/router', async () => (await import('./chat-page-mocks')).router)
vi.mock('next/head', async () => (await import('./chat-page-mocks')).head)
vi.mock('next/dynamic', async () => (await import('./chat-page-mocks')).dynamic)
vi.mock(
  '@/components/ui/logo-loading',
  async () => (await import('./chat-page-mocks')).logoLoading,
)
vi.mock(
  '@/hooks/use-projects',
  async () => (await import('./chat-page-mocks')).projects,
)
vi.mock(
  '@/hooks/use-subscription-status',
  async () => (await import('./chat-page-mocks')).subscription,
)
vi.mock(
  '@/hooks/use-passkey-backup',
  async () => (await import('./chat-page-mocks')).passkeyBackup,
)
vi.mock(
  '@/components/project',
  async () => (await import('./chat-page-mocks')).project,
)
vi.mock(
  '@/components/chat/chat-sidebar',
  async () => (await import('./chat-page-mocks')).chatSidebar,
)
vi.mock(
  '@/utils/error-handling',
  async () => (await import('./chat-page-mocks')).errorHandling,
)

const THREAD_ID = 'thread-1'
const QUIZ = JSON.stringify({
  title: 'Driving quiz',
  questions: [
    {
      id: 'q1',
      prompt: 'A red curb means',
      selection: 'single',
      options: [
        { id: 'a', label: 'No stopping' },
        { id: 'b', label: 'Buses only' },
      ],
    },
    {
      id: 'q2',
      prompt: 'Which lights are on at night?',
      selection: 'multiple',
      options: [
        { id: 'x', label: 'Headlights' },
        { id: 'y', label: 'Hazards' },
      ],
    },
  ],
})

// A single-choice question and a checklist that also take a written answer,
// and a question that takes none.
const SURVEY = JSON.stringify({
  title: 'Trip',
  questions: [
    {
      id: 'q1',
      prompt: 'How do you travel?',
      selection: 'single',
      freeText: true,
      options: [
        { id: 'a', label: 'By car' },
        { id: 'b', label: 'By plane' },
      ],
    },
    {
      id: 'q2',
      prompt: 'What do you pack?',
      selection: 'multiple',
      freeText: true,
      options: [
        { id: 'x', label: 'Maps' },
        { id: 'y', label: 'Snacks' },
      ],
    },
    {
      id: 'q3',
      prompt: 'Window or aisle?',
      selection: 'single',
      options: [
        { id: 'm', label: 'Window' },
        { id: 'n', label: 'Aisle' },
      ],
    },
  ],
})

const question: Message = {
  id: 'u1',
  role: 'user',
  createdAt: '2026-04-01T09:00:00Z',
  content: 'Quiz me',
}
// A reply that asks questions, answered as given.
const asking = (questions: string, given: GivenAnswers = {}): Message => ({
  id: 'a1',
  role: 'assistant',
  createdAt: '2026-04-01T09:00:01Z',
  timeline: [
    { id: 'c1', type: 'content', content: 'Here you go.' },
    {
      id: 'quiz',
      type: 'tool_call',
      toolCallId: 'quiz',
      name: 'render_questions',
      arguments: questions,
      complete: true,
      ...given,
    },
  ],
})
const reply = (answers?: SavedAnswers) =>
  asking(QUIZ, answers ? { answers } : {})
const survey = (given?: GivenAnswers) => chat([question, asking(SURVEY, given)])

const chat = (messages: Message[], fields: Partial<Thread> = {}): Thread => ({
  id: THREAD_ID,
  title: 'Quiz',
  titleState: 'generated',
  createdAt: '2026-04-01T09:00:00Z',
  updatedAt: '2026-04-01T09:00:01Z',
  activityAt: '2026-04-01T09:00:01Z',
  model: 'test-model',
  projectId: null,
  presetId: null,
  pinned: false,
  webSearchEnabled: true,
  contextUsage: null,
  messageCount: messages.length,
  activeRun: null,
  hasOlder: false,
  messages,
  ...fields,
})

const saveOf = (changes: AnswerChanges) => ({
  key: KEY,
  threadId: THREAD_ID,
  messageId: 'a1',
  toolCallId: 'quiz',
  ...changes,
})
const saves = () =>
  client.post.mock.calls
    .filter(([path]) => path === '/v1/threads/messages/answer')
    .map(([, input]) => input)

beforeEach(() => {
  authTokenManager.initialize(async () => 'clerk-jwt')
  refuseFetch()
})

afterEach(() => {
  resetSafeguards()
  authTokenManager.reset()
})

// Opens the quiz. The harness answers each save of answers with `answer`,
// or with the quiz as the saves so far leave it.
async function openQuiz(
  opened: Thread = chat([question, reply()]),
  answer?: () => Promise<Thread>,
) {
  signIn({ cloud: true })
  let saved: SavedAnswers = {}
  client.post.mockImplementation(async (path: string, input: unknown) => {
    if (path === '/v1/threads/get') return structuredClone(opened)
    if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
    if (path === '/v1/threads/messages/answer') {
      if (answer) return answer()
      for (const [id, picked] of Object.entries(
        (input as AnswerChanges).answers ?? {},
      )) {
        if (picked) saved = { ...saved, [id]: picked }
        else delete saved[id]
      }
      return chat([question, reply(saved)])
    }
    throw new Error(`Unexpected ${path}`)
  })
  render(<ChatInterface initialChatId={THREAD_ID} />)
  await screen.findByText('Driving quiz')
}

const click = (role: 'radio' | 'checkbox' | 'button', name: string) =>
  act(async () => fireEvent.click(screen.getByRole(role, { name })))

describe('answering questions on the chat page', () => {
  it('saves a pick, says when it could not, saves it again, and sends the answers alone', async () => {
    let attempt = 0
    await openQuiz(undefined, async () => {
      if (attempt++ === 0)
        throw new HarnessError(
          {
            code: 'UPSTREAM_REFUSED',
            message: 'A downstream service refused the request',
            action: 'retry',
          },
          502,
        )
      return chat([question, reply({ q1: ['b'] })])
    })

    await click('radio', 'Buses only')
    expect(
      await screen.findByText('Your answers could not be saved.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Buses only' })).toBeChecked()
    await click('button', 'Try again')
    expect(
      await screen.findByText(
        'Saved. Your answers are sent with your next message.',
      ),
    ).toBeInTheDocument()
    expect(saves()).toEqual([
      saveOf({ answers: { q1: ['b'] } }),
      saveOf({ answers: { q1: ['b'] } }),
    ])

    const sent: Message = {
      id: 'u2',
      role: 'user',
      createdAt: '2026-04-01T09:01:00Z',
      content: '',
      answers: [
        {
          toolCallId: 'quiz',
          title: 'Driving quiz',
          questions: [
            {
              id: 'q1',
              prompt: 'A red curb means',
              answered: true,
              selected: [{ id: 'b', label: 'Buses only' }],
            },
            {
              id: 'q2',
              prompt: 'Which lights are on at night?',
              answered: false,
              selected: [],
            },
          ],
        },
      ],
    }
    client.events.mockImplementationOnce(async function* () {
      const events: Frame['event'][] = [
        {
          type: 'RUN_STARTED',
          threadId: THREAD_ID,
          runId: 'run-1',
          instance: 'instance-1',
        },
        {
          type: 'MESSAGES_SNAPSHOT',
          messages: [question, reply({ q1: ['b'] }), sent],
          hasOlder: false,
        },
        {
          type: 'TEXT_MESSAGE_CHUNK',
          messageId: 'a2',
          role: 'assistant',
          delta: 'The first one is wrong.',
        },
        {
          type: 'RUN_FINISHED',
          threadId: THREAD_ID,
          runId: 'run-1',
          metadata: {},
        },
      ]
      for (const [id, event] of events.entries()) yield { id, event }
    })
    await click('button', 'Submit answers')

    // The reply shows, and the chat announces it.
    expect(
      await screen.findAllByText('The first one is wrong.'),
    ).not.toHaveLength(0)
    expect(client.events.mock.calls[0][1] as Turn).toMatchObject({
      kind: 'send',
      content: '',
      threadId: THREAD_ID,
    })
    expect(screen.getByText('Answered 1 of 2 questions')).toBeInTheDocument()
    expect(screen.getByText('Your answers were sent.')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Submit answers' }),
    ).toBeDisabled()
  })

  it('leaves a question unanswered when its pick is clicked again, and keeps a checklist in order', async () => {
    await openQuiz()

    await click('radio', 'Buses only')
    await waitFor(() => expect(saves()).toHaveLength(1))
    await click('radio', 'Buses only')
    await waitFor(() => expect(saves()).toHaveLength(2))
    await click('checkbox', 'Hazards')
    await waitFor(() => expect(saves()).toHaveLength(3))
    await click('checkbox', 'Headlights')
    await waitFor(() => expect(saves()).toHaveLength(4))

    expect(saves()).toEqual([
      saveOf({ answers: { q1: ['b'] } }),
      saveOf({ answers: { q1: null } }),
      saveOf({ answers: { q2: ['y'] } }),
      saveOf({ answers: { q2: ['x', 'y'] } }),
    ])
    expect(screen.getByRole('radio', { name: 'Buses only' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Headlights' })).toBeChecked()
    expect(screen.getByText('1 of 2 answered')).toBeInTheDocument()
  })

  it('takes no answers in a chat the safeguards flagged', async () => {
    await openQuiz(chat([question, reply({ q1: ['a'] })], { flagged: true }))

    expect(screen.getByRole('radio', { name: 'No stopping' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Buses only' })).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'Submit answers' }),
    ).toBeDisabled()
  })
})

const WRITTEN_SAVED = 'Saved. Your answers are sent with your next message.'

// A save of answers the harness has not answered yet.
function heldSave() {
  let resolve!: (thread: Thread) => void
  let reject!: (cause: unknown) => void
  const answer = new Promise<Thread>((settle, refuse) => {
    resolve = settle
    reject = refuse
  })
  return { answer, resolve, reject }
}

const refusal = (
  code: 'UPSTREAM_REFUSED' | 'REVISION_CONFLICT',
  action: 'retry' | 'reload',
  status: number,
) => new HarnessError({ code, message: 'The save was refused', action }, status)

// Opens the survey in a session whose harness takes written answers, unless
// `written` is false. The harness answers each save of answers with the next
// of `answers`, or refuses it with the error there, and each read of the
// chat with the survey as it was opened.
async function openSurvey({
  given,
  written = true,
  answers = [],
}: {
  given?: GivenAnswers
  written?: boolean
  answers?: (Thread | Promise<Thread> | HarnessError)[]
} = {}) {
  const session = {
    ...testSession,
    features: { ...testSession.features, writtenAnswers: written },
  }
  signIn({ cloud: true, session })
  client.post.mockImplementation(async (path: string) => {
    if (path === '/v1/session') return structuredClone(session)
    if (path === '/v1/threads/get') return survey(given)
    if (path === '/v1/threads/list') return { threads: [], nextCursor: null }
    if (path === '/v1/threads/messages/answer') {
      const answer = answers.shift()
      if (!answer) throw new Error('Unexpected save of answers')
      if (answer instanceof HarnessError) throw answer
      return answer
    }
    throw new Error(`Unexpected ${path}`)
  })
  render(<ChatInterface initialChatId={THREAD_ID} />)
  await screen.findByText('Trip')
}

// The field a question takes a written answer in.
const fieldOf = (prompt: string) =>
  within(
    screen.getByRole('group', { name: (name) => name.includes(prompt) }),
  ).getByRole('textbox', { name: 'Your own answer' })
const type = (prompt: string, text: string) =>
  fireEvent.change(fieldOf(prompt), { target: { value: text } })
// Types an answer and leaves the field.
const write = (prompt: string, text: string) => {
  type(prompt, text)
  fireEvent.blur(fieldOf(prompt))
}

// A run that answers the question `sent`, which carried the survey's answers.
function gradedRun(given: GivenAnswers, sent: Message) {
  return async function* (): AsyncGenerator<Frame> {
    const events: Frame['event'][] = [
      {
        type: 'RUN_STARTED',
        threadId: THREAD_ID,
        runId: 'run-1',
        instance: 'instance-1',
      },
      {
        type: 'MESSAGES_SNAPSHOT',
        messages: [question, asking(SURVEY, given), sent],
        hasOlder: false,
      },
      {
        type: 'TEXT_MESSAGE_CHUNK',
        messageId: 'a2',
        role: 'assistant',
        delta: 'Have a good trip.',
      },
      {
        type: 'RUN_FINISHED',
        threadId: THREAD_ID,
        runId: 'run-1',
        metadata: {},
      },
    ]
    for (const [id, event] of events.entries()) yield { id, event }
  }
}

// The question that sent the survey's answers once the user wrote how they
// travel.
const sentByTrain: Message = {
  id: 'u2',
  role: 'user',
  createdAt: '2026-04-01T09:01:00Z',
  content: '',
  answers: [
    {
      toolCallId: 'quiz',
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
          answered: false,
          selected: [],
        },
        {
          id: 'q3',
          prompt: 'Window or aisle?',
          answered: false,
          selected: [],
        },
      ],
    },
  ],
}

describe('writing an answer to a question on the chat page', () => {
  it('saves what the user wrote once they leave the field, and shows it saved and unsent', async () => {
    await openSurvey({
      answers: [survey({ written: { q2: 'and a tent' } })],
    })
    expect(screen.getByText('0 of 3 answered')).toBeInTheDocument()
    // Only a question that asks for a written answer takes one.
    expect(screen.getAllByRole('textbox', { name: 'Your own answer' })).toEqual(
      [fieldOf('How do you travel?'), fieldOf('What do you pack?')],
    )

    type('What do you pack?', 'and a tent')
    // Typing saves nothing.
    expect(saves()).toEqual([])
    await act(async () => fireEvent.blur(fieldOf('What do you pack?')))

    expect(saves()).toStrictEqual([saveOf({ written: { q2: 'and a tent' } })])
    expect(await screen.findByText(WRITTEN_SAVED)).toBeInTheDocument()
    expect(fieldOf('What do you pack?')).toHaveValue('and a tent')
    expect(screen.getByText('1 of 3 answered')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Submit answers' })).toBeEnabled()
  })

  it('saves on Enter without sending the answers, and saves nothing that changes nothing', async () => {
    await openSurvey({
      given: { written: { q2: 'and a tent' } },
      answers: [survey({ written: { q1: 'By train', q2: 'and a tent' } })],
    })

    type('How do you travel?', '  By train ')
    // An Enter that ends an input method's composition saves nothing.
    fireEvent.keyDown(fieldOf('How do you travel?'), {
      key: 'Enter',
      isComposing: true,
    })
    expect(saves()).toEqual([])
    await act(async () =>
      fireEvent.keyDown(fieldOf('How do you travel?'), { key: 'Enter' }),
    )
    expect(saves()).toStrictEqual([saveOf({ written: { q1: 'By train' } })])
    expect(fieldOf('How do you travel?')).toHaveValue('By train')
    // What is saved already is not saved again, with white space or not.
    await act(async () =>
      fireEvent.keyDown(fieldOf('How do you travel?'), { key: 'Enter' }),
    )
    write('How do you travel?', 'By train  ')
    write('What do you pack?', ' and a tent')
    await act(async () => {})

    expect(saves()).toHaveLength(1)
    expect(client.events).not.toHaveBeenCalled()
  })

  it('takes a written answer back when its field is cleared, and saves no blank answer', async () => {
    const save = heldSave()
    await openSurvey({
      given: { written: { q2: 'and a tent' } },
      answers: [save.answer],
    })
    expect(fieldOf('What do you pack?')).toHaveValue('and a tent')
    expect(screen.getByText('1 of 3 answered')).toBeInTheDocument()

    // Nothing is written to take back here.
    write('How do you travel?', ' \t ')
    await act(async () => {})
    expect(saves()).toEqual([])
    write('What do you pack?', '  ')

    // The answer goes before the harness answers.
    expect(saves()).toStrictEqual([saveOf({ written: { q2: null } })])
    expect(fieldOf('What do you pack?')).toHaveValue('')
    expect(screen.getByText('0 of 3 answered')).toBeInTheDocument()
    await act(async () => save.resolve(survey()))
    expect(fieldOf('What do you pack?')).toHaveValue('')
    expect(screen.getByText('0 of 3 answered')).toBeInTheDocument()
  })

  it('saves what a field holds before its button sends the answers alone', async () => {
    const save = heldSave()
    await openSurvey({
      answers: [save.answer, survey({ written: { q1: 'By boat' } })],
    })
    const field = fieldOf('How do you travel?')
    const submit = screen.getByRole('button', { name: 'Submit answers' })
    expect(submit).toBeDisabled()

    act(() => field.focus())
    type('How do you travel?', 'By train')
    // The user has typed only: nothing is saved, or said to be, and the
    // button takes a click.
    expect(saves()).toEqual([])
    expect(screen.queryByText(WRITTEN_SAVED)).not.toBeInTheDocument()
    expect(
      screen.queryByText('Your answers were sent.'),
    ).not.toBeInTheDocument()
    expect(submit).toBeEnabled()
    expect(screen.getByText('1 of 3 answered')).toBeInTheDocument()
    client.events.mockImplementationOnce(
      gradedRun({ written: { q1: 'By train' } }, sentByTrain),
    )
    // A click moves the focus to the button first, which the field loses.
    act(() => submit.focus())
    expect(document.activeElement).toBe(submit)
    expect(saves()).toStrictEqual([saveOf({ written: { q1: 'By train' } })])
    await act(async () => fireEvent.click(submit))

    // The question waits for the save.
    expect(client.events).not.toHaveBeenCalled()
    await act(async () => save.resolve(survey({ written: { q1: 'By train' } })))
    expect(await screen.findAllByText('Have a good trip.')).not.toHaveLength(0)
    expect(saves()).toHaveLength(1)
    expect(client.events).toHaveBeenCalledOnce()
    expect(client.events.mock.calls[0][1] as Turn).toMatchObject({
      kind: 'send',
      content: '',
      threadId: THREAD_ID,
    })
    // The question shows what it sent, and counts the written answer.
    expect(screen.getByText('Answered 1 of 3 questions')).toBeInTheDocument()
    expect(screen.getByText('“By train”')).toBeInTheDocument()
    expect(screen.getByText('Your answers were sent.')).toBeInTheDocument()
    expect(submit).toBeDisabled()

    // Another written answer is unsent again.
    type('How do you travel?', 'By boat')
    expect(submit).toBeEnabled()
    await act(async () => fireEvent.blur(fieldOf('How do you travel?')))
    expect(await screen.findByText(WRITTEN_SAVED)).toBeInTheDocument()
    expect(saves()[1]).toStrictEqual(saveOf({ written: { q1: 'By boat' } }))
  })

  it('saves what a field holds when its button is clicked with the focus still in the field', async () => {
    const save = heldSave()
    await openSurvey({ answers: [save.answer] })
    act(() => fieldOf('How do you travel?').focus())
    type('How do you travel?', 'By train')
    client.events.mockImplementationOnce(
      gradedRun({ written: { q1: 'By train' } }, sentByTrain),
    )

    await click('button', 'Submit answers')

    expect(saves()).toStrictEqual([saveOf({ written: { q1: 'By train' } })])
    expect(client.events).not.toHaveBeenCalled()
    await act(async () => save.resolve(survey({ written: { q1: 'By train' } })))
    expect(await screen.findAllByText('Have a good trip.')).not.toHaveLength(0)
    expect(saves()).toHaveLength(1)
    expect(client.events.mock.calls[0][1] as Turn).toMatchObject({
      kind: 'send',
      content: '',
      threadId: THREAD_ID,
    })
  })

  it('saves what a field holds before a message from the composer is sent', async () => {
    const save = heldSave()
    await openSurvey({ answers: [save.answer] })
    act(() => fieldOf('How do you travel?').focus())
    type('How do you travel?', 'By train')
    client.events.mockImplementationOnce(
      gradedRun(
        { written: { q1: 'By train' } },
        { ...sentByTrain, content: 'Plan it' },
      ),
    )

    // The field loses the focus to the composer.
    const composer = screen.getByRole('textbox', { name: /message/i })
    act(() => composer.focus())
    fireEvent.change(composer, { target: { value: 'Plan it' } })
    await act(async () => fireEvent.keyDown(composer, { key: 'Enter' }))

    expect(saves()).toStrictEqual([saveOf({ written: { q1: 'By train' } })])
    expect(client.events).not.toHaveBeenCalled()
    await act(async () => save.resolve(survey({ written: { q1: 'By train' } })))
    expect(await screen.findAllByText('Have a good trip.')).not.toHaveLength(0)
    expect(client.events.mock.calls[0][1] as Turn).toMatchObject({
      kind: 'send',
      content: 'Plan it',
      threadId: THREAD_ID,
    })
  })

  it('gives a single-choice question an option or a written answer, and a checklist both', async () => {
    const first = heldSave()
    await openSurvey({
      given: { answers: { q1: ['a'], q2: ['x'] } },
      answers: [
        first.answer,
        survey({
          answers: { q2: ['x'] },
          written: { q1: 'By train', q2: 'and a tent' },
        }),
        survey({
          answers: { q2: ['x', 'y'] },
          written: { q1: 'By train', q2: 'and a tent' },
        }),
        survey({
          answers: { q1: ['b'], q2: ['x', 'y'] },
          written: { q2: 'and a tent' },
        }),
      ],
    })
    expect(screen.getByRole('radio', { name: 'By car' })).toBeChecked()

    write('How do you travel?', 'By train')
    // The option is unpicked before the harness answers.
    expect(screen.getByRole('radio', { name: 'By car' })).not.toBeChecked()
    expect(screen.getByText('2 of 3 answered')).toBeInTheDocument()
    await act(async () =>
      first.resolve(
        survey({ answers: { q2: ['x'] }, written: { q1: 'By train' } }),
      ),
    )
    write('What do you pack?', 'and a tent')
    await waitFor(() => expect(saves()).toHaveLength(2))
    expect(screen.getByRole('checkbox', { name: 'Maps' })).toBeChecked()
    await click('checkbox', 'Snacks')
    await waitFor(() => expect(saves()).toHaveLength(3))
    // An option takes the place of the written answer, and of what the
    // field holds unsaved.
    type('How do you travel?', 'By boat')
    await click('radio', 'By plane')
    await waitFor(() => expect(saves()).toHaveLength(4))

    expect(saves()).toStrictEqual([
      saveOf({ answers: { q1: null }, written: { q1: 'By train' } }),
      saveOf({ written: { q2: 'and a tent' } }),
      saveOf({ answers: { q2: ['x', 'y'] } }),
      saveOf({ answers: { q1: ['b'] }, written: { q1: null } }),
    ])
    expect(fieldOf('How do you travel?')).toHaveValue('')
    expect(screen.getByRole('radio', { name: 'By plane' })).toBeChecked()
    expect(fieldOf('What do you pack?')).toHaveValue('and a tent')
    expect(screen.getByRole('checkbox', { name: 'Maps' })).toBeChecked()
    expect(screen.getByText('2 of 3 answered')).toBeInTheDocument()
  })

  it('picks an option that the answer its field holds unsaved shows unpicked', async () => {
    await openSurvey({
      given: { answers: { q1: ['a'] } },
      answers: [survey({ answers: { q1: ['a'] } })],
    })

    type('How do you travel?', 'By train')
    expect(screen.getByRole('radio', { name: 'By car' })).not.toBeChecked()
    await click('radio', 'By car')
    await waitFor(() => expect(saves()).toHaveLength(1))

    expect(saves()).toStrictEqual([saveOf({ answers: { q1: ['a'] } })])
    expect(screen.getByRole('radio', { name: 'By car' })).toBeChecked()
    expect(fieldOf('How do you travel?')).toHaveValue('')
  })

  it('saves the picks and written answers made during a save together, with the later of an option and a written answer', async () => {
    const first = heldSave()
    const second = heldSave()
    await openSurvey({
      answers: [
        first.answer,
        second.answer,
        survey({
          answers: { q1: ['b'], q2: ['x'], q3: ['m'] },
          written: { q2: 'and a tent' },
        }),
      ],
    })

    await click('checkbox', 'Maps')
    await click('radio', 'By car')
    write('How do you travel?', 'By train')
    await click('radio', 'Window')
    write('What do you pack?', 'and a tent')
    expect(saves()).toHaveLength(1)
    await act(async () => first.resolve(survey({ answers: { q2: ['x'] } })))
    await waitFor(() => expect(saves()).toHaveLength(2))
    write('How do you travel?', 'By boat')
    await click('radio', 'By plane')
    expect(saves()).toHaveLength(2)
    await act(async () =>
      second.resolve(
        survey({
          answers: { q2: ['x'], q3: ['m'] },
          written: { q1: 'By train', q2: 'and a tent' },
        }),
      ),
    )
    await waitFor(() => expect(saves()).toHaveLength(3))

    expect(saves()).toStrictEqual([
      saveOf({ answers: { q2: ['x'] } }),
      saveOf({
        answers: { q1: null, q3: ['m'] },
        written: { q1: 'By train', q2: 'and a tent' },
      }),
      saveOf({ answers: { q1: ['b'] }, written: { q1: null } }),
    ])
    await waitFor(() =>
      expect(screen.getByText(WRITTEN_SAVED)).toBeInTheDocument(),
    )
    expect(screen.getByRole('radio', { name: 'By plane' })).toBeChecked()
    expect(fieldOf('How do you travel?')).toHaveValue('')
    expect(fieldOf('What do you pack?')).toHaveValue('and a tent')
  })

  it('says when a written answer could not be saved, and saves it again', async () => {
    await openSurvey({
      answers: [
        refusal('UPSTREAM_REFUSED', 'retry', 502),
        survey({ written: { q1: 'By train' } }),
      ],
    })

    write('How do you travel?', 'By train')
    expect(
      await screen.findByText('Your answers could not be saved.'),
    ).toBeInTheDocument()
    expect(fieldOf('How do you travel?')).toHaveValue('By train')
    await click('button', 'Try again')

    expect(await screen.findByText(WRITTEN_SAVED)).toBeInTheDocument()
    expect(saves()).toStrictEqual([
      saveOf({ written: { q1: 'By train' } }),
      saveOf({ written: { q1: 'By train' } }),
    ])
    expect(fieldOf('How do you travel?')).toHaveValue('By train')
  })

  it('forgets a written answer the chat no longer takes', async () => {
    const save = heldSave()
    await openSurvey({
      answers: [save.answer, survey({ answers: { q2: ['x'] } })],
    })

    write('How do you travel?', 'By train')
    expect(fieldOf('How do you travel?')).toHaveValue('By train')
    expect(screen.getByText('1 of 3 answered')).toBeInTheDocument()
    await act(async () =>
      save.reject(refusal('REVISION_CONFLICT', 'reload', 409)),
    )

    await waitFor(() => expect(fieldOf('How do you travel?')).toHaveValue(''))
    expect(screen.getByText('0 of 3 answered')).toBeInTheDocument()
    expect(
      screen.queryByText('Your answers could not be saved.'),
    ).not.toBeInTheDocument()
    // The next save carries nothing of it.
    await click('checkbox', 'Maps')
    await waitFor(() => expect(saves()).toHaveLength(2))
    expect(saves()[1]).toStrictEqual(saveOf({ answers: { q2: ['x'] } }))
  })

  it('draws no field, and sends nothing written, for a harness that takes no written answers', async () => {
    await openSurvey({
      given: { written: { q1: 'By train' } },
      written: false,
      answers: [
        survey({ answers: { q1: ['a'] }, written: { q1: 'By train' } }),
      ],
    })

    expect(
      screen.queryByRole('textbox', { name: 'Your own answer' }),
    ).not.toBeInTheDocument()
    // What the chat holds written still shows.
    expect(screen.getByText('By train')).toBeInTheDocument()
    expect(screen.getByText('1 of 3 answered')).toBeInTheDocument()
    await click('radio', 'By car')
    await waitFor(() => expect(saves()).toHaveLength(1))

    expect(saves()).toStrictEqual([saveOf({ answers: { q1: ['a'] } })])
  })
})
