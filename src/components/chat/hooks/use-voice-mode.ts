import type { VoiceChat } from '@/services/harness/chat-turns'
import { useHarness } from '@/services/harness/provider'
import { HarnessError } from '@/services/harness/sse'
import { VOICE_WORKLETS, voiceTransport } from '@/services/harness/voice'
import { useReloadHold } from '@/services/reload-when-updated'
import type { VoiceStatus } from '@tinfoil/chat-ui/voice-bar'
import type { VoiceSide } from '@tinfoil/chat-ui/voice-cords'
import { useCallback, useEffect, useRef, useState } from 'react'
import { VoiceAssistant, type ServerEvent } from 'tinfoil-voice'

interface Conversation {
  assistant: VoiceAssistant | null
  /**
   * Settles once the assistant's microphone has opened or failed to, while
   * the browser is still asked for it.
   */
  opening: Promise<unknown> | null
  /** The chat the conversation is in, once its session is open. */
  threadId: string | null
  end(error?: unknown): void
}

/** The errors of a browser that gives the page no microphone. */
const NO_MICROPHONE_ERRORS: readonly string[] = [
  'NotAllowedError',
  'NotFoundError',
]

/** The harness's last error of a session says no more than that it is over. */
const SESSION_ENDED = 'session_ended'

/** What the user is told of an error that ended or troubled a conversation. */
export function voiceErrorMessage(error: unknown): string {
  if (error instanceof HarnessError) return error.message
  if (error instanceof Error && NO_MICROPHONE_ERRORS.includes(error.name))
    return 'Could not access the microphone. Please check its permissions.'
  return error instanceof Error
    ? `The voice conversation stopped: ${error.message}`
    : 'The voice conversation stopped.'
}

/**
 * A spoken conversation in the open chat. The voice harness hears the
 * microphone, finds the turns and speaks the replies; the chat shows the
 * caller's words as they are heard, and each reply as the run of the chat
 * it is.
 */
export function useVoiceMode({
  chatId,
  converse,
  onError,
}: {
  /** The open chat, or an empty string for a new one. */
  chatId: string
  /**
   * Opens the conversation in the open chat, when the chat can take one.
   * The signal ends the opening.
   */
  converse: (signal: AbortSignal) => Promise<VoiceChat | null>
  onError: (error: unknown) => void
}) {
  const { api } = useHarness()
  const [status, setStatus] = useState<VoiceStatus>('off')
  const conversationRef = useRef<Conversation | null>(null)

  const start = useCallback(async () => {
    if (conversationRef.current) return
    const over = new AbortController()
    const { signal } = over
    const conversation: Conversation = {
      assistant: null,
      opening: null,
      threadId: null,
      end(error) {
        if (signal.aborted) return
        over.abort()
        // An assistant closed while the browser is still asked for the
        // microphone would leave the microphone open once it is given: it
        // is closed after that.
        if (conversation.opening)
          void conversation.opening.then(() => conversation.assistant?.close())
        else void conversation.assistant?.close()
        if (conversationRef.current === conversation)
          conversationRef.current = null
        setStatus('off')
        if (error !== undefined) onError(error)
      },
    }
    conversationRef.current = conversation
    setStatus('connecting')
    try {
      const chat = await converse(signal)
      if (!chat || signal.aborted || chat.left.aborted)
        return conversation.end()
      conversation.threadId = chat.session.threadId
      chat.left.addEventListener('abort', () => conversation.end(), {
        once: true,
      })
      // The turns heard that no reply answers yet, and the words heard so
      // far of the one under way: a caller who goes on before the reply is
      // still saying one message.
      let said = ''
      let saying = ''
      const heard = () => [said, saying.trim()].filter(Boolean).join(' ')
      const onEvent = (event: ServerEvent) => {
        if (signal.aborted) return
        switch (event.type) {
          case 'conversation.item.input_audio_transcription.delta':
            saying += event.delta
            chat.hear(heard())
            break
          case 'conversation.item.input_audio_transcription.completed':
            saying = event.transcript ?? ''
            said = heard()
            saying = ''
            chat.hear(said)
            break
          case 'conversation.item.input_audio_transcription.failed':
            saying = ''
            chat.hear(said)
            break
          case 'response.created':
            // The reply's run shows the turns it answers.
            said = ''
            break
          case 'response.done':
            if (event.response.status === 'failed')
              onError(
                new Error(
                  event.response.status_details?.error?.message ??
                    'the reply failed.',
                ),
              )
            break
          case 'error':
            if (event.error.code !== SESSION_ENDED)
              onError(new Error(event.error.message))
            break
        }
      }
      const assistant = await VoiceAssistant.create({
        ...(await voiceTransport(api, chat.session)),
        onEvent,
        onActivity: (activity) => {
          if (!signal.aborted) setStatus(activity)
        },
        // The microphone as it is: with the browser's echo cancellation a
        // phone plays the replies through its call audio. The voice client
        // takes the assistant's own voice out of what the microphone hears
        // instead.
        echoCancellation: 'own',
        worklets: VOICE_WORKLETS,
        onClose: (error) => conversation.end(error),
        onMicrophoneEnded: () =>
          conversation.end(new Error('the microphone stopped.')),
      })
      conversation.assistant = assistant
      if (signal.aborted) return void assistant.close()
      const opening = assistant.startMicrophone()
      conversation.opening = opening.catch(() => {})
      try {
        await opening
      } finally {
        conversation.opening = null
      }
      // Once the replies are no longer followed, the chat would no longer
      // show what is said.
      void chat.follow(signal).then(
        () => conversation.end(),
        (error) => conversation.end(error),
      )
    } catch (error) {
      conversation.end(error)
    }
  }, [api, converse, onError])

  const stop = useCallback(() => conversationRef.current?.end(), [])

  const analyser = useCallback(
    (of: VoiceSide) => conversationRef.current?.assistant?.analyser(of),
    [],
  )

  const active = status !== 'off'
  // A reload would cut the conversation off.
  useReloadHold(active)

  // The screen stays on during a conversation: a phone that locks itself
  // takes the page's microphone away. The browser lets go of the hold
  // whenever the page is hidden, so it is taken again when the page shows.
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return
    let hold: WakeLockSentinel | null = null
    let over = false
    const keepOn = async () => {
      try {
        const taken = await navigator.wakeLock.request('screen')
        if (over) void taken.release()
        else hold = taken
      } catch {
        // Refused, as on low battery: the conversation goes on.
      }
    }
    const onShown = () => {
      if (document.visibilityState === 'visible') void keepOn()
    }
    void keepOn()
    document.addEventListener('visibilitychange', onShown)
    return () => {
      over = true
      document.removeEventListener('visibilitychange', onShown)
      void hold?.release()
    }
  }, [active])

  // A conversation belongs to the chat it started in.
  useEffect(() => {
    const conversation = conversationRef.current
    if (conversation?.threadId && conversation.threadId !== chatId)
      conversation.end()
  }, [chatId])

  useEffect(() => () => conversationRef.current?.end(), [])

  return { status, active, start, stop, analyser }
}
