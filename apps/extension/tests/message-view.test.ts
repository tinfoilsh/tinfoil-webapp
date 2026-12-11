import '@testing-library/jest-dom/vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { initialChat, reduceEvent } from '@tinfoil/chat-client/reducer'
import type { Frame, Message } from '@tinfoil/chat-client/types'
import { createElement } from 'react'
import { afterEach, expect, test } from 'vitest'
import recorded from '../../../harness-protocol/fixtures/browser.json'
import { CapturesProvider, JPEG_SOURCE_PREFIX } from '../src/captures'
import { Conversation, MessageView } from '../src/message-view'

afterEach(cleanup)

test('a recorded browser run displays the streamed answer and its completed snapshot', () => {
  const frames = recorded.frames as Frame[]
  const textIndex = frames.findIndex(
    (frame) => frame.event.type === 'TEXT_MESSAGE_CHUNK',
  )
  expect(textIndex).toBeGreaterThan(-1)
  const answer = frames[textIndex].event
  if (answer.type !== 'TEXT_MESSAGE_CHUNK')
    throw new Error('Missing recorded answer')
  let state = frames
    .slice(0, textIndex)
    .reduce((current, frame) => reduceEvent(current, frame), initialChat())
  const reply = () => {
    const message = state.messages.find(
      (message) => message.id === answer.messageId,
    )
    if (!message) throw new Error('Missing assistant reply')
    return message
  }
  const view = render(
    createElement(MessageView, {
      message: reply(),
      streaming: true,
      isDarkMode: false,
    }),
  )
  expect(screen.queryByText(answer.delta)).not.toBeInTheDocument()
  state = reduceEvent(state, frames[textIndex])
  expect(reply().content).toBeUndefined()
  view.rerender(
    createElement(MessageView, {
      message: reply(),
      streaming: true,
      isDarkMode: false,
    }),
  )
  expect(screen.getByText(answer.delta)).toBeVisible()
  for (const frame of frames.slice(textIndex + 1))
    state = reduceEvent(state, frame)
  view.rerender(
    createElement(MessageView, {
      message: reply(),
      streaming: false,
      isDarkMode: false,
    }),
  )
  expect(screen.getAllByText(answer.delta)).toHaveLength(1)
})

const REPLY: Message = {
  id: 'reply',
  role: 'assistant',
  createdAt: '2026-11-13T00:00:00Z',
}
const show = (message: Message, streaming = false) =>
  createElement(MessageView, { message, streaming, isDarkMode: false })

test('an attachment-only message shows document names alongside image previews', () => {
  render(
    show({
      ...REPLY,
      role: 'user',
      attachments: [
        {
          id: 'doc',
          kind: 'document',
          fileName: 'notes.txt',
          mimeType: 'text/plain',
        },
        {
          id: 'photo',
          kind: 'image',
          fileName: 'page.png',
          mimeType: 'image/png',
          thumbnail: 'preview',
        },
      ],
    }),
  )
  expect(screen.getByText('notes.txt')).toBeVisible()
  expect(screen.getByRole('img', { name: 'page.png' })).toHaveAttribute(
    'src',
    JPEG_SOURCE_PREFIX + 'preview',
  )
})

test('timeline text is rendered once between its steps, with a fallback for older plain-text replies', () => {
  const view = render(show({ ...REPLY, content: 'Older plain-text reply' }))
  expect(screen.getByText('Older plain-text reply')).toBeVisible()
  view.rerender(
    show({
      ...REPLY,
      content: 'Duplicate summary',
      modelDisplayName: 'GPT-OSS 120B',
      timeline: [
        { id: 'thinking', type: 'thinking', content: 'Private working notes' },
        { id: 'before', type: 'content', content: 'I will read the page.' },
        {
          id: 'read',
          type: 'tool_call',
          name: 'browser_action',
          arguments: '{"action":"read"}',
          result: { text: 'Public page observation' },
        },
        {
          id: 'after',
          type: 'content',
          content: '**The page covers investigative journalism.**',
        },
      ],
    }),
  )
  expect(screen.queryByText('Older plain-text reply')).not.toBeInTheDocument()
  expect(screen.queryByText('Duplicate summary')).not.toBeInTheDocument()
  expect(screen.getByText('I will read the page.')).toBeVisible()
  expect(
    screen.getAllByText('The page covers investigative journalism.'),
  ).toHaveLength(1)
  expect(screen.getByText('GPT-OSS 120B')).toBeVisible()

  // Each lone step shows as its own row, closed until it is opened.
  expect(screen.queryByText('Private working notes')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Thought' }))
  expect(screen.getByText('Private working notes')).toBeVisible()
  const read = screen.getByRole('button', { name: 'Read the page' })
  expect(read).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(read)
  expect(read).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByText('Public page observation')).toBeInTheDocument()
})

test('a run of thinking and browser steps shows as one row that names the action under way, then what the run did', () => {
  const timeline = [
    { id: 'plan', type: 'thinking', content: 'Find the page', complete: true },
    {
      id: 'go',
      type: 'tool_call',
      name: 'browser_action',
      arguments: '{"action":"navigate","url":"https://www.example.com/tech"}',
      result: { text: 'URL: https://www.example.com/tech' },
    },
    {
      id: 'click',
      type: 'tool_call',
      name: 'browser_action',
      arguments: '{"action":"click","ref":"e4"}',
    },
  ]
  const view = render(show({ ...REPLY, timeline }, true))
  // The row names the action still waiting for its result, and counts how
  // long the run has gone on.
  const [live] = screen.getAllByRole('button')
  expect(live).toHaveAccessibleName(/^Clicking/)
  expect(live).toHaveAttribute('aria-expanded', 'false')
  expect(within(live).getByText('0s')).toBeInTheDocument()

  fireEvent.click(live)
  expect(live).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByRole('button', { name: 'Thought' })).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Went to example.com' }),
  ).toBeVisible()

  view.rerender(
    show({
      ...REPLY,
      timeline: [
        ...timeline.slice(0, 2),
        {
          ...timeline[2],
          result: {
            text: '{"error":"STALE_ELEMENT","message":"Read the page again."}',
          },
        },
        { id: 'answer', type: 'content', content: 'The link moved.' },
      ],
    }),
  )
  const [done] = screen.getAllByRole('button')
  expect(done).toHaveAccessibleName('Thought and took 2 browser actions')
  expect(within(done).queryByText('0s')).not.toBeInTheDocument()
  // A step the extension refused says why instead of offering its result.
  const failed = screen.getByRole('button', {
    name: 'Clicked — Read the page again.',
  })
  expect(failed).toBeDisabled()
  expect(screen.getByText('The link moved.')).toBeVisible()
})

test('a step shows the picture it took of the page, and a run of steps its latest with how many more', () => {
  const look = (id: string) => ({
    id,
    type: 'tool_call',
    name: 'browser_action',
    arguments: '{"action":"screenshot","tabId":1}',
    result: { text: `{"screenshotId":"${id}"}` },
  })
  const captures = new Map([
    ['first', 'data:image/jpeg;base64,Zmlyc3Q='],
    ['second', 'data:image/jpeg;base64,c2Vjb25k'],
  ])
  const { container } = render(
    createElement(
      CapturesProvider,
      { value: captures },
      show({
        ...REPLY,
        timeline: [look('first'), look('second'), look('unkept')],
      }),
    ),
  )
  const sources = (within: Element) =>
    [...within.querySelectorAll(`img[src^="${JPEG_SOURCE_PREFIX}"]`)].map(
      (image) => image.getAttribute('src'),
    )
  const [run, ...steps] = screen.getAllByRole('button')
  expect(steps).toHaveLength(3)
  expect(sources(run)).toEqual([captures.get('second')])
  expect(within(run).getByText('+1')).toBeInTheDocument()
  // The pictures tell nothing the row's name does not.
  expect(run).toHaveAccessibleName('Took 3 browser actions')

  // Each step shows its own picture, small in its row and whole in its
  // details, and a step whose picture was not kept shows what the picture's
  // answer said instead.
  const details = (step: HTMLElement) =>
    container.ownerDocument.getElementById(step.getAttribute('aria-controls')!)!
  expect(steps.map(sources)).toEqual([
    [captures.get('first')],
    [captures.get('second')],
    [],
  ])
  expect(steps.map((step) => sources(details(step)))).toEqual([
    [captures.get('first')],
    [captures.get('second')],
    [],
  ])
  expect(steps.map((step) => details(step).textContent)).toEqual([
    '',
    '',
    '{"screenshotId":"unkept"}',
  ])
})

test('the first step a reply takes in a page says it connects to the page, for as long as it runs', () => {
  const step = (id: string, action: object, result?: string) => ({
    id,
    type: 'tool_call',
    name: 'browser_action',
    arguments: JSON.stringify(action),
    ...(result === undefined ? {} : { result: { text: result } }),
  })
  const tabs = step('tabs', { action: 'tabs' }, '[]')
  const view = render(
    show(
      { ...REPLY, timeline: [tabs, step('read', { action: 'read' })] },
      true,
    ),
  )
  const live = () => screen.getAllByRole('button')[0]
  expect(live()).toHaveAccessibleName(/^Connecting to the page/)

  // Once connected, the step says what it did, and the next what it does.
  view.rerender(
    show(
      {
        ...REPLY,
        timeline: [
          tabs,
          step('read', { action: 'read' }, 'Page'),
          step('click', { action: 'click', ref: 'e4' }),
        ],
      },
      true,
    ),
  )
  expect(live()).toHaveAccessibleName(/^Clicking/)
  fireEvent.click(live())
  expect(screen.getByRole('button', { name: 'Read the page' })).toBeVisible()

  // A reply that first goes to a page says where it goes instead, and what
  // it then does there.
  view.rerender(
    show(
      {
        ...REPLY,
        timeline: [
          step(
            'go',
            { action: 'navigate', url: 'https://example.com/' },
            'URL: https://example.com/',
          ),
          step('read', { action: 'read' }),
        ],
      },
      true,
    ),
  )
  expect(live()).toHaveAccessibleName(/^Reading the page/)
})

test('a question shows as the user wrote it', () => {
  render(
    show({
      id: 'question',
      role: 'user',
      createdAt: '2026-11-13T00:00:00Z',
      content: 'Open **the** page\nthen read it',
    }),
  )
  expect(screen.getByText(/Open \*\*the\*\* page/)).toHaveTextContent(
    'Open **the** page then read it',
  )
  expect(screen.queryByText('Encrypted')).not.toBeInTheDocument()
})

test('a chat waits visibly for its reply until the first of it arrives', () => {
  const question: Message = {
    id: 'question',
    role: 'user',
    content: 'Open the news and summarize it',
    createdAt: '2026-11-13T00:00:00Z',
  }
  const conversation = (messages: Message[], busy: boolean) =>
    createElement(Conversation, {
      messages,
      hidden: [],
      busy,
      isDarkMode: false,
    })
  const waiting = () =>
    screen.queryByRole('status', { name: 'Waiting for response' })
  // A question that has not been sent to a run, or whose run was stopped,
  // waits for nothing.
  const view = render(conversation([question], false))
  expect(waiting()).not.toBeInTheDocument()
  view.rerender(conversation([question], true))
  expect(waiting()).toBeVisible()

  // The reply shows its own progress from its first block on.
  view.rerender(conversation([question, { ...REPLY, timeline: [] }], true))
  expect(waiting()).not.toBeInTheDocument()
  expect(
    screen.getByRole('status', { name: 'Streaming response' }),
  ).toBeVisible()
})

test('a hidden message does not show, and its reply is still waited for', () => {
  const question: Message = {
    id: 'question',
    role: 'user',
    content: 'Sign up for the newsletter',
    createdAt: '2026-11-13T00:00:00Z',
  }
  const stopped: Message = {
    ...REPLY,
    content: 'I opened the signup page.',
    isInterrupted: true,
  }
  const resume: Message = {
    id: 'resume',
    role: 'user',
    content: 'Continue my previous task.',
    createdAt: '2026-11-13T00:01:00Z',
  }
  render(
    createElement(Conversation, {
      messages: [question, stopped, resume],
      hidden: [resume.id],
      busy: true,
      isDarkMode: false,
    }),
  )
  expect(screen.getByText(question.content!)).toBeVisible()
  expect(screen.queryByText(resume.content!)).not.toBeInTheDocument()
  // The reply before it stays as it ended, while the run answers the
  // hidden message.
  expect(screen.getByText('Response stopped')).toBeVisible()
  expect(
    screen.getByRole('status', { name: 'Waiting for response' }),
  ).toBeVisible()
})

// The questions a reply asks the user in a card.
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
      options: [
        { id: 'wrap', label: 'Gift wrap' },
        { id: 'note', label: 'Gift note' },
      ],
    },
  ],
})
const ask = (fields: object) => ({
  id: 'ask',
  toolCallId: 'ask',
  type: 'tool_call',
  name: 'render_questions',
  ...fields,
})

test('a reply shows the questions it asks once their call is whole, with the answers the call holds', () => {
  const questions = () => screen.queryAllByRole('group')
  // The call's arguments are still on their way.
  const view = render(
    show({ ...REPLY, timeline: [ask({ arguments: '' })] }, true),
  )
  expect(questions()).toEqual([])
  view.rerender(
    show({ ...REPLY, timeline: [ask({ arguments: CARD.slice(0, 40) })] }, true),
  )
  expect(questions()).toEqual([])
  expect(screen.queryByText(/could not be shown/)).not.toBeInTheDocument()

  view.rerender(
    show({
      ...REPLY,
      timeline: [
        ask({
          arguments: CARD,
          answers: { extras: ['note'] },
          written: { speed: 'Overnight' },
        }),
      ],
    }),
  )
  expect(questions().map((group) => group.textContent)).toEqual([
    expect.stringContaining('Which delivery?'),
    expect.stringContaining('Any extras?'),
  ])
  expect(screen.getByText('Shipping')).toBeVisible()
  expect(screen.getByText('2 of 2 answered')).toBeVisible()
  const [speed, extras] = questions()
  expect(
    within(speed)
      .getAllByRole('radio')
      .map((option) => (option as HTMLInputElement).checked),
  ).toEqual([false, false])
  expect(within(speed).getByText('Overnight')).toBeVisible()
  expect(
    within(extras).getByRole('checkbox', { name: 'Gift wrap' }),
  ).not.toBeChecked()
  expect(
    within(extras).getByRole('checkbox', { name: 'Gift note' }),
  ).toBeChecked()
  // A chat that is not open to answers shows them, and takes none.
  expect(
    within(extras).getByRole('checkbox', { name: 'Gift wrap' }),
  ).toBeDisabled()
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Submit answers' }),
  ).not.toBeInTheDocument()
})

test('questions that cannot be shown say so once their reply has ended, unless the reply asked them again', () => {
  const refused = ask({ arguments: CARD, invalidArguments: true })
  const unshown = () => screen.queryByText(/could not be shown/)
  // The model may yet ask again.
  const view = render(show({ ...REPLY, timeline: [refused] }, true))
  expect(unshown()).not.toBeInTheDocument()
  expect(screen.queryAllByRole('group')).toEqual([])

  view.rerender(show({ ...REPLY, timeline: [refused] }))
  expect(unshown()).toBeVisible()
  expect(screen.queryAllByRole('group')).toEqual([])
  // Arguments that are not a card's are not shown as one either.
  view.rerender(
    show({ ...REPLY, timeline: [ask({ arguments: '{"questions":[]}' })] }),
  )
  expect(unshown()).toBeVisible()
  expect(screen.queryAllByRole('group')).toEqual([])

  view.rerender(
    show({
      ...REPLY,
      timeline: [
        refused,
        { ...ask({ arguments: CARD }), id: 'again', toolCallId: 'again' },
      ],
    }),
  )
  expect(unshown()).not.toBeInTheDocument()
  expect(screen.getAllByRole('group')).toHaveLength(2)
})

test('a message shows the answers it sent, and one that sent answers alone shows nothing else', () => {
  const answers = [
    {
      toolCallId: 'ask',
      title: 'Shipping',
      questions: [
        {
          id: 'speed',
          prompt: 'Which delivery?',
          answered: true,
          selected: [{ id: 'express', label: 'Express' }],
          written: 'Before noon',
        },
        { id: 'extras', prompt: 'Any extras?', answered: false, selected: [] },
      ],
    },
  ]
  const sent: Message = {
    id: 'answers',
    role: 'user',
    createdAt: '2026-11-13T00:00:00Z',
    content: '',
    answers,
  }
  const view = render(show(sent))
  const message = view.container.firstElementChild!
  expect(message.children).toHaveLength(1)
  const shown = screen.getByRole('group')
  expect(shown).toHaveTextContent('Answered 1 of 2 questions')
  expect(
    [...shown.querySelectorAll('li')].map((question) => question.textContent),
  ).toEqual([
    'Which delivery?Express, “Before noon”',
    'Any extras?Not answered',
  ])

  // A message of text that sent answers shows both.
  view.rerender(show({ ...sent, content: 'And wrap it' }))
  expect(view.container.firstElementChild!.children).toHaveLength(2)
  expect(screen.getByText('And wrap it')).toBeVisible()
  expect(screen.getByRole('group')).toHaveTextContent(
    'Answered 1 of 2 questions',
  )
})
