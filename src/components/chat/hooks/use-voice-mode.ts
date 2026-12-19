import type { VoiceChat } from '@/services/harness/chat-turns'
import { useHarness } from '@/services/harness/provider'
import { HarnessError } from '@/services/harness/sse'
import {
  changedVoice,
  keepVoiceChoice,
  VOICE_LOUDNESS,
  VOICE_OUTPUT,
  VOICE_TURN_DETECTION,
  VOICE_WORKLETS,
  voiceChoice,
  voiceTransport,
  type VoiceChange,
  type VoiceChoice,
} from '@/services/harness/voice'
import { useReloadHold } from '@/services/reload-when-updated'
import type { VoiceStatus } from '@tinfoil/chat-ui/voice-bar'
import type { VoiceSide } from '@tinfoil/chat-ui/voice-cords'
import { useEffect, useRef, useState } from 'react'
import { VoiceAssistant, type ServerEvent } from 'tinfoil-voice'
import { lettersOf, type SpokenReply } from './use-spoken-messages'
import { useStableHandlers } from './use-stable-handlers'

interface Conversation {
  assistant: VoiceAssistant | null
  /** The chat the conversation is in, once its session is open. */
  threadId: string | null
  /** The voice and pace its replies are spoken with. */
  voice: VoiceChoice
  end(error?: unknown): void
}

/** The errors of a browser that gives the page no microphone. */
const NO_MICROPHONE_ERRORS: readonly string[] = [
  'NotAllowedError',
  'NotFoundError',
]

/** The harness's last error of a session says no more than that it is over. */
const SESSION_ENDED = 'session_ended'

/**
 * How a reply ends that the voice spoke to its end, or of which it spoke
 * nothing the chat does not show: any other was cut short.
 */
const WHOLE_REPLY_STATUSES: readonly string[] = ['completed', 'failed']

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
 * it is. `hearing` and `spoken` tell how far each side is, for a chat that
 * prints the words as they are said.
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
  const [hearing, setHearing] = useState(false)
  const [spoken, setSpoken] = useState<SpokenReply | null>(null)
  const [choice, setChoice] = useState(voiceChoice)
  const conversationRef = useRef<Conversation | null>(null)

  const choose = (next: VoiceChoice) => {
    setChoice(next)
    keepVoiceChoice(next)
    const conversation = conversationRef.current
    if (!conversation) return
    conversation.voice = next
    conversation.assistant?.update({ audio: { output: next } })
  }

  const start = async (selected?: VoiceChoice) => {
    if (conversationRef.current) return
    if (selected) choose(selected)
    const over = new AbortController()
    const { signal } = over
    const conversation: Conversation = {
      assistant: null,
      threadId: null,
      voice: selected ?? choice,
      end(error) {
        if (signal.aborted) return
        over.abort()
        void conversation.assistant?.close()
        if (conversationRef.current === conversation)
          conversationRef.current = null
        setStatus('off')
        setHearing(false)
        setSpoken(null)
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
      const show = () => {
        const words = heard()
        chat.hear(words)
        setHearing(words !== '')
      }
      // The reply the voice speaks: its number in the conversation, its id,
      // and how much of each of its items playback has reached.
      let replies = 0
      let replying: string | null = null
      const reached = new Map<string, number>()
      const showSpoken = (cut: boolean) =>
        setSpoken({
          reply: replies,
          reached: [...reached.values()].reduce((sum, item) => sum + item, 0),
          cut,
        })
      const onEvent = (event: ServerEvent) => {
        if (signal.aborted) return
        switch (event.type) {
          case 'conversation.item.input_audio_transcription.delta':
            saying += event.delta
            show()
            break
          case 'conversation.item.input_audio_transcription.completed':
            saying = event.transcript ?? ''
            said = heard()
            saying = ''
            show()
            break
          case 'conversation.item.input_audio_transcription.failed':
            saying = ''
            show()
            break
          case 'response.created':
            // The reply's run shows the turns it answers.
            said = ''
            setHearing(false)
            replies++
            replying = event.response.id
            reached.clear()
            showSpoken(false)
            break
          case 'response.done':
            if (event.response.id === replying) {
              replying = null
              if (WHOLE_REPLY_STATUSES.includes(event.response.status))
                setSpoken(null)
              else showSpoken(true)
            }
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
      const transport = await voiceTransport(api, chat.session)
      if (signal.aborted) return
      const initialVoice = conversation.voice
      const assistant = await VoiceAssistant.create({
        ...transport,
        session: {
          audio: {
            input: { turn_detection: VOICE_TURN_DETECTION },
            output: { model: VOICE_OUTPUT.model, ...initialVoice },
          },
        },
        loudness: VOICE_LOUDNESS,
        onEvent,
        onActivity: (activity) => {
          if (!signal.aborted) setStatus(activity)
        },
        onSpoken: (words) => {
          if (signal.aborted || words.response_id !== replying) return
          reached.set(words.item_id, lettersOf(words.text))
          showSpoken(false)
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
      if (conversation.voice !== initialVoice)
        assistant.update({ audio: { output: conversation.voice } })
      await assistant.startMicrophone()
      // Once the replies are no longer followed, the chat would no longer
      // show what is said.
      void chat.follow(signal).then(
        () => conversation.end(),
        (error) => conversation.end(error),
      )
    } catch (error) {
      conversation.end(error)
    }
  }

  // The replies are spoken as asked from the next one on, in this
  // conversation and in the device's later ones.
  const adjust = (change: VoiceChange) => {
    const conversation = conversationRef.current
    if (!conversation) return
    choose(changedVoice(conversation.voice, change))
  }

  const controls = useStableHandlers({
    start,
    choose,
    adjust,
    stop: () => conversationRef.current?.end(),
    analyser: (of: VoiceSide) =>
      conversationRef.current?.assistant?.analyser(of),
  })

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

  return { status, active, choice, ...controls, hearing, spoken }
}
