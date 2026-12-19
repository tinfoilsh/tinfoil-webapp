import { ChatInput, type ComposerVoice } from '@/components/chat/chat-input'
import type { LoadingState } from '@/components/chat/types'
import { fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { signIn } from '../../harness-fixture'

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
}))
vi.mock('@/components/chat/hooks/use-chat-font', () => ({
  CHAT_FONT_CLASSES: { default: '' },
  useChatFont: () => 'default',
}))

describe('ChatInput voice mode', () => {
  const voiceWith = (fields: Partial<ComposerVoice> = {}): ComposerVoice => ({
    status: 'off',
    analyser: () => undefined,
    onStart: vi.fn(),
    onEnd: vi.fn(),
    ...fields,
  })
  const renderComposer = (
    voice: ComposerVoice | undefined,
    isPremium = true,
    loadingState: LoadingState = 'idle',
  ) =>
    render(
      <ChatInput
        chatId=""
        input=""
        setInput={vi.fn()}
        handleSubmit={vi.fn()}
        loadingState={loadingState}
        cancelGeneration={vi.fn()}
        inputRef={createRef<HTMLTextAreaElement>()}
        handleInputFocus={vi.fn()}
        inputMinHeight="40px"
        isDarkMode
        isPremium={isPremium}
        voice={voice}
      />,
    )

  it.each([
    { voice: undefined, isPremium: true },
    { voice: voiceWith(), isPremium: false },
  ])(
    'offers no conversation where the chat can have none or without premium access: %o',
    ({ voice, isPremium }) => {
      signIn()
      renderComposer(voice, isPremium)

      expect(
        screen.queryByRole('button', { name: 'Start voice conversation' }),
      ).not.toBeInTheDocument()
    },
  )

  it('starts a conversation from its button', () => {
    signIn()
    const voice = voiceWith()
    renderComposer(voice)

    fireEvent.click(
      screen.getByRole('button', { name: 'Start voice conversation' }),
    )

    expect(voice.onStart).toHaveBeenCalledOnce()
    expect(
      screen.queryByRole('button', { name: 'End voice conversation' }),
    ).not.toBeInTheDocument()
  })

  it('starts none while a reply runs, which the chat would refuse', () => {
    signIn()
    const voice = voiceWith()
    renderComposer(voice, true, 'streaming')

    fireEvent.click(
      screen.getByRole('button', { name: 'Start voice conversation' }),
    )

    expect(voice.onStart).not.toHaveBeenCalled()
  })

  it('says the connection is being verified, then shows the cords, and ends from its button', () => {
    signIn()
    const voice = voiceWith({ status: 'connecting' })
    const { rerender, container } = renderComposer(voice)

    expect(
      screen.getByText('Verifying secure connection...'),
    ).toBeInTheDocument()
    expect(container.querySelector('canvas')).toBeNull()

    const listening = { ...voice, status: 'listening' as const }
    rerender(
      <ChatInput
        chatId=""
        input=""
        setInput={vi.fn()}
        handleSubmit={vi.fn()}
        loadingState="idle"
        cancelGeneration={vi.fn()}
        inputRef={createRef<HTMLTextAreaElement>()}
        handleInputFocus={vi.fn()}
        inputMinHeight="40px"
        isDarkMode
        isPremium
        voice={listening}
      />,
    )

    expect(container.querySelector('canvas')).not.toBeNull()
    fireEvent.click(
      screen.getByRole('button', { name: 'End voice conversation' }),
    )
    expect(voice.onEnd).toHaveBeenCalledOnce()
  })
})
