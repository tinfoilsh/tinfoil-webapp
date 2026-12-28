import { ChatInput } from '@/components/chat/chat-input'
import { ChatMessages } from '@/components/chat/chat-messages'
import {
  setChatTextSize,
  useChatTextSizeSync,
} from '@/components/chat/hooks/use-chat-text-size'
import { initializeRenderers } from '@/components/chat/renderers/client'
import type { Message } from '@/components/chat/types'
import type { BaseModel } from '@/config/models'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import postcss from 'postcss'
import { createRef } from 'react'
import tailwindcss from 'tailwindcss'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'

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
  toast: vi.fn(),
}))

const model: BaseModel = {
  id: 'gpt-oss-120b',
  label: 'GPT-OSS',
  shortLabel: 'GPT-OSS',
  compactLabel: 'GPT-OSS',
  icon: '',
  description: '',
  badges: [],
  reasoning: null,
  deprecated: false,
  multimodal: false,
}

const REPLY =
  'Run `npm test` before you push. [1](#cite-1~https://vitest.dev/guide~Guide)'
const THOUGHTS =
  'Use `vitest` here. [2](#cite-2~https://example.com/runner~Runner) [3](#cite-3~https://example.com/untitled)\n\n```\nnpm run lint\n```'
const messages: Message[] = [
  {
    role: 'user',
    content: 'How do I check my change?',
    timestamp: new Date('2026-11-02T10:00:00.000Z'),
  },
  {
    role: 'assistant',
    content: REPLY,
    timestamp: new Date('2026-11-02T10:00:01.000Z'),
    timeline: [
      {
        type: 'thinking',
        id: 'thoughts',
        content: THOUGHTS,
        isThinking: false,
        duration: 2,
      },
      { type: 'content', id: 'answer', content: REPLY },
    ],
  },
]

// The app's stylesheets, in the order the app loads them.
let stylesheet: HTMLStyleElement
beforeAll(async () => {
  initializeRenderers()
  const tailwindPath = resolve('src/styles/tailwind.css')
  stylesheet = document.createElement('style')
  stylesheet.textContent =
    (await readFile(resolve('src/styles/globals.css'), 'utf8')) +
    (
      await postcss([tailwindcss(resolve('tailwind.config.js'))]).process(
        await readFile(tailwindPath, 'utf8'),
        { from: tailwindPath },
      )
    ).css
})

beforeEach(() => {
  document.head.append(stylesheet)
})

afterEach(() => {
  stylesheet.remove()
  document.documentElement.removeAttribute('data-chat-text-size')
})

// A chat page's conversation and composer, inside the app, which applies the
// saved size to the page.
function ChatPage() {
  useChatTextSizeSync()
  return (
    <>
      <ChatMessages
        chatId="chat-1"
        messages={messages}
        isDarkMode={false}
        models={[model]}
        selectedModel={model.id}
        autoIntelligence="high"
        setAutoIntelligence={vi.fn()}
      />
      <ChatInput
        chatId="chat-1"
        input="And after that?"
        setInput={vi.fn()}
        handleSubmit={vi.fn()}
        loadingState="idle"
        cancelGeneration={vi.fn()}
        inputRef={createRef<HTMLTextAreaElement>()}
        handleInputFocus={vi.fn()}
        inputMinHeight="28px"
        isDarkMode={false}
        hasMessages
      />
    </>
  )
}

// The font sizes the stylesheets give the page. The test DOM resolves the
// scale factor and leaves the product unevaluated.
function fontSizes() {
  const fontSize = (element: Element) => getComputedStyle(element).fontSize
  const codeBlock = screen.getByText('npm run lint')
  return {
    question: fontSize(screen.getByText('How do I check my change?')),
    reply: fontSize(screen.getByText('before you push', { exact: false })),
    inlineCode: fontSize(screen.getByText('npm test')),
    citation: fontSize(screen.getByRole('link', { name: 'vitest' })),
    encryptedLabel: fontSize(screen.getByText('Encrypted')),
    thoughtCode: fontSize(screen.getByText('vitest', { selector: 'code' })),
    thoughtCodeBlock: fontSize(codeBlock.closest('pre')!),
    thoughtCodeBlockText: fontSize(codeBlock),
    thoughtCitation: fontSize(screen.getByRole('link', { name: '2' })),
    thoughtUntitledCitation: fontSize(screen.getByRole('link', { name: '3' })),
    composer: fontSize(screen.getByRole('textbox', { name: 'Message' })),
    composerNote: fontSize(
      screen.getByText('AI can make mistakes. Verify important information.'),
    ),
  }
}

it.each([
  ['small', '0.875'],
  ['large', '1.125'],
  ['x-large', '1.25'],
  ['xx-large', '1.5'],
] as const)(
  'scales the text of the conversation and the composer, and nothing around them (%s)',
  (size, factor) => {
    render(<ChatPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Thought for 2s' }))
    expect(fontSizes()).toEqual({
      question: 'calc(1rem * 1)',
      reply: 'calc(1rem * 1)',
      inlineCode: 'calc(14px * 1)',
      citation: 'calc(14px * 1)',
      encryptedLabel: 'calc(10px * 1)',
      thoughtCode: 'calc(11px * 1)',
      thoughtCodeBlock: 'calc(11px * 1)',
      thoughtCodeBlockText: 'calc(11px * 1)',
      thoughtCitation: 'calc(10px * 1)',
      thoughtUntitledCitation: 'calc(10px * 1)',
      composer: 'calc(16px * 1)',
      composerNote: 'calc(12px * 1)',
    })

    act(() => setChatTextSize(size))

    expect(fontSizes()).toEqual({
      question: `calc(1rem * ${factor})`,
      reply: `calc(1rem * ${factor})`,
      inlineCode: `calc(14px * ${factor})`,
      citation: `calc(14px * ${factor})`,
      encryptedLabel: `calc(10px * ${factor})`,
      thoughtCode: `calc(11px * ${factor})`,
      thoughtCodeBlock: `calc(11px * ${factor})`,
      thoughtCodeBlockText: `calc(11px * ${factor})`,
      thoughtCitation: `calc(10px * ${factor})`,
      thoughtUntitledCitation: `calc(10px * ${factor})`,
      composer: `calc(16px * ${factor})`,
      composerNote: 'calc(12px * 1)',
    })
  },
)
