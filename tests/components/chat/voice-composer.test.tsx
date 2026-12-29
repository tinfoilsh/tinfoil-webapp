import { ChatInput, type ComposerVoice } from '@/components/chat/chat-input'
import type { LoadingState } from '@/components/chat/types'
import { voiceSelection } from '@/services/harness/voice'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { signIn, testVoiceCatalog } from '../../harness-fixture'

const user = vi.hoisted(() => ({
  id: 'alice',
  unsafeMetadata: {
    has_completed_voice_onboarding: true,
    has_completed_onboarding: true,
  },
  updateMetadata: vi.fn(),
}))
vi.mock('@clerk/react', () => ({ useUser: () => ({ user }) }))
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
  beforeEach(() => {
    user.id = 'alice'
    user.unsafeMetadata.has_completed_voice_onboarding = true
    user.updateMetadata.mockReset().mockResolvedValue(undefined)
  })

  const voiceWith = (fields: Partial<ComposerVoice> = {}): ComposerVoice => ({
    status: 'off',
    selection: voiceSelection(testVoiceCatalog),
    analyser: () => undefined,
    onStart: vi.fn(),
    onEnd: vi.fn(),
    ...fields,
  })
  const composer = (
    voice: ComposerVoice | undefined,
    isPremium = true,
    loadingState: LoadingState = 'idle',
  ) => (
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
    />
  )
  const renderComposer = (...given: Parameters<typeof composer>) =>
    render(composer(...given))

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
    expect(user.updateMetadata).not.toHaveBeenCalled()
    expect(
      screen.queryByRole('button', { name: 'Stop voice conversation' }),
    ).not.toBeInTheDocument()
  })

  it('waits for confirmation and keeps other Clerk preferences when saving the introduction', () => {
    signIn()
    user.unsafeMetadata.has_completed_voice_onboarding = false
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play')
    const post = vi.fn()
    vi.stubGlobal('fetch', post)
    const voice = voiceWith()
    renderComposer(voice)
    const start = () =>
      fireEvent.click(
        screen.getByRole('button', { name: 'Start voice conversation' }),
      )
    start()
    expect(screen.getByRole('dialog').querySelector('canvas')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('dialog').querySelector('canvas')).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: /Lake/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(voice.onStart).not.toHaveBeenCalled()
    expect(user.updateMetadata).not.toHaveBeenCalled()
    expect(post).not.toHaveBeenCalled()
    start()
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('radio', { name: /Brook Bright/ })).toBeChecked()
    fireEvent.click(screen.getByRole('radio', { name: /Lake Relaxed/ }))
    const speed = screen.getByRole('slider')
    expect(speed).toHaveAttribute('min', '0.7')
    expect(speed).toHaveAttribute('max', '1.7')
    expect(speed).toHaveAttribute('step', '0.05')
    fireEvent.change(speed, { target: { value: '1.05' } })
    expect(play).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Start voice' }))
    expect(voice.onStart).toHaveBeenCalledWith({
      model: testVoiceCatalog.model,
      voice: 'lake',
      speed: 1.05,
    })
    expect(user.updateMetadata).toHaveBeenCalledExactlyOnceWith({
      unsafeMetadata: {
        has_completed_voice_onboarding: true,
      },
    })
    expect(post).not.toHaveBeenCalled()
  })

  it('keeps setup local to the caller after a failed Clerk update and retries next time', async () => {
    signIn()
    user.unsafeMetadata.has_completed_voice_onboarding = false
    const sync = Promise.withResolvers<void>()
    user.updateMetadata.mockReturnValueOnce(sync.promise)
    const voice = voiceWith({ selection: undefined })
    const first = renderComposer(voice)
    const start = () =>
      fireEvent.click(
        screen.getByRole('button', { name: 'Start voice conversation' }),
      )
    start()
    fireEvent.click(screen.getByRole('button', { name: 'Start voice' }))
    expect(voice.onStart).toHaveBeenCalledWith(undefined)
    first.unmount()
    user.id = 'bob'
    signIn({ userId: user.id })
    const second = renderComposer(voice)
    start()
    expect(
      screen.getByRole('dialog', { name: 'Talk with Tinfoil' }),
    ).toBeVisible()
    expect(voice.onStart).toHaveBeenCalledOnce()
    await act(async () => sync.reject(new Error('Offline')))
    second.unmount()

    user.id = 'alice'
    signIn({ userId: user.id })
    renderComposer(voice)
    start()
    expect(voice.onStart).toHaveBeenCalledTimes(2)
    expect(user.updateMetadata).toHaveBeenCalledTimes(2)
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

  it('keeps Stop available during startup and shows the cords only when ready', () => {
    signIn()
    const voice = voiceWith()
    const { rerender, container } = renderComposer(voice)

    rerender(composer({ ...voice, status: 'connecting' }))

    expect(
      screen.getByText('Verifying secure connection...'),
    ).toBeInTheDocument()
    expect(container.querySelector('canvas')).toBeNull()
    // The bar took the place of the button that had the focus.
    expect(
      screen.getByRole('button', { name: 'Stop voice conversation' }),
    ).toHaveFocus()

    rerender(composer({ ...voice, status: 'microphone' }))
    expect(
      screen.getByRole('button', { name: 'Stop voice conversation' }),
    ).toHaveFocus()
    expect(container.querySelector('canvas')).toBeNull()

    rerender(composer({ ...voice, status: 'transcription' }))
    expect(container.querySelector('canvas')).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Stop voice conversation' }),
    ).toHaveFocus()

    rerender(composer({ ...voice, status: 'listening' }))

    const canvas = container.querySelector('canvas')
    expect(canvas).not.toBeNull()
    rerender(composer({ ...voice, status: 'speaking' }))
    expect(container.querySelector('canvas')).toBe(canvas)
    expect(
      screen.queryByRole('button', { name: 'Start recording' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Start voice conversation' }),
    ).not.toBeInTheDocument()
    fireEvent.focus(screen.getByRole('textbox', { name: 'Message' }))
    expect(voice.onEnd).not.toHaveBeenCalled()
    fireEvent.click(
      screen.getByRole('button', { name: 'Stop voice conversation' }),
    )
    expect(voice.onEnd).toHaveBeenCalledOnce()
  })
})
