import { ChatInput, type ComposerVoice } from '@/components/chat/chat-input'
import type { LoadingState } from '@/components/chat/types'
import { API_BASE_URL } from '@/config'
import { authTokenManager } from '@/services/auth'
import { voiceChoice } from '@/services/harness/voice'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { signIn } from '../../harness-fixture'

const user = vi.hoisted(() => ({
  id: 'alice',
  publicMetadata: { has_completed_voice_onboarding: true },
  reload: vi.fn(),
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
    user.publicMetadata.has_completed_voice_onboarding = true
    user.reload.mockReset()
    authTokenManager.initialize(async () => 'voice-session-jwt')
  })
  afterEach(() => authTokenManager.reset())

  const voiceWith = (fields: Partial<ComposerVoice> = {}): ComposerVoice => ({
    status: 'off',
    choice: voiceChoice(),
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
    expect(
      screen.queryByRole('button', { name: 'Stop voice conversation' }),
    ).not.toBeInTheDocument()
  })

  it('waits for confirmation before opening the microphone or syncing the introduction', async () => {
    signIn()
    user.publicMetadata.has_completed_voice_onboarding = false
    const post = vi.fn(async () => new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', post)
    const voice = voiceWith()
    renderComposer(voice)
    const start = () =>
      fireEvent.click(
        screen.getByRole('button', { name: 'Start voice conversation' }),
      )
    start()
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    fireEvent.click(screen.getByRole('radio', { name: /Cheerful/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(voice.onStart).not.toHaveBeenCalled()
    expect(post).not.toHaveBeenCalled()
    start()
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('radio', { name: /Neutral · Male/ })).toBeChecked()
    fireEvent.click(screen.getByRole('radio', { name: /Casual · Female/ }))
    fireEvent.change(screen.getByRole('slider'), { target: { value: '1.04' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start voice' }))
    expect(voice.onStart).toHaveBeenCalledWith({
      voice: 'casual_female',
      speed: 1.04,
    })
    await waitFor(() => expect(user.reload).toHaveBeenCalledOnce())
    expect(post.mock.calls).toEqual([
      [
        `${API_BASE_URL}/api/app/voice-onboarding`,
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer voice-session-jwt',
            'Content-Type': 'application/json',
          },
        },
      ],
    ])
  })

  it('previews one voice at a time at the selected speed and stops before opening the microphone', async () => {
    signIn()
    user.publicMetadata.has_completed_voice_onboarding = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 204 })),
    )
    const events: string[] = []
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(
      async function (this: HTMLAudioElement) {
        events.push(`play ${new URL(this.src).pathname} ${this.playbackRate}`)
      },
    )
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (
      this: HTMLAudioElement,
    ) {
      events.push(`stop ${new URL(this.src).pathname}`)
    })
    renderComposer(voiceWith({ onStart: () => events.push('start') }))
    fireEvent.click(
      screen.getByRole('button', { name: 'Start voice conversation' }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    fireEvent.change(screen.getByRole('slider'), { target: { value: '1.3' } })
    const iris = screen.getByRole('radio', { name: /Iris/ })
    fireEvent.click(iris)
    fireEvent.click(iris)
    fireEvent.click(screen.getByRole('radio', { name: /Cleo/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Start voice' }))
    expect(events).toEqual([
      'play /voice-samples/neutral_female.mp3 1.3',
      'stop /voice-samples/neutral_female.mp3',
      'play /voice-samples/neutral_female.mp3 1.3',
      'stop /voice-samples/neutral_female.mp3',
      'play /voice-samples/casual_female.mp3 1.3',
      'stop /voice-samples/casual_female.mp3',
      'start',
    ])
    await waitFor(() => expect(user.reload).toHaveBeenCalledOnce())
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

    rerender(composer({ ...voice, status: 'listening' }))

    expect(container.querySelector('canvas')).not.toBeNull()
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
