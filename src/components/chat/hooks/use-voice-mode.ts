import { useAutoLockActivityHold } from '@/services/auto-lock/coordinator'
import type { VoiceChat } from '@/services/harness/chat-turns'
import { useHarness } from '@/services/harness/provider'
import { HarnessError } from '@/services/harness/sse'
import type { HeardPart } from '@/services/harness/types'
import {
  keepVoiceChoice,
  VOICE_DIARIZATION,
  VOICE_LOUDNESS,
  VOICE_RETURNS,
  VOICE_WORKLETS,
  voiceChoice,
  voiceSelection,
  voiceTransport,
  type VoiceChoice,
} from '@/services/harness/voice'
import { heardPart } from '@/services/harness/voice-speakers'
import { useReloadHold } from '@/services/reload-when-updated'
import type { VoiceStatus } from '@tinfoil/chat-ui/voice-bar'
import type { VoiceSide } from '@tinfoil/chat-ui/voice-cords'
import { useEffect, useMemo, useRef, useState } from 'react'
import { VoiceAssistant, type Activity, type ServerEvent } from 'tinfoil-voice'
import { CONSTANTS } from '../constants'
import { lettersOf, type SpokenReply } from './use-spoken-messages'
import { useStableHandlers } from './use-stable-handlers'

interface Conversation {
  assistant: VoiceAssistant | null
  /** The chat the conversation is in, once its session is open. */
  threadId: string | null
  /** The voice and pace its replies are spoken with. */
  voice: VoiceChoice | undefined
  end(error?: unknown): void
}

/** The errors of a browser that gives the page no microphone. */
const NO_MICROPHONE_ERRORS: readonly string[] = [
  'NotAllowedError',
  'NotFoundError',
]

const IPHONE_USER_AGENT = /\biPhone\b/i
const CALL_AUDIO_TYPE = 'play-and-record'

// Browsers with the Audio Session API can route the microphone and replies
// together as a call. The browser still controls background capture.
function configureCallAudio(signal: AbortSignal) {
  const { audioSession } = navigator as Navigator & {
    audioSession?: { type: string }
  }
  if (!audioSession) return
  const previous = audioSession.type
  if (previous === CALL_AUDIO_TYPE) return
  try {
    audioSession.type = CALL_AUDIO_TYPE
  } catch {
    return
  }
  signal.addEventListener(
    'abort',
    () => {
      if (audioSession.type !== CALL_AUDIO_TYPE) return
      try {
        audioSession.type = previous
      } catch {
        // The browser may no longer allow the page to change audio routes.
      }
    },
    { once: true },
  )
}

/** The harness's last error of a session says no more than that it is over. */
const SESSION_ENDED = 'session_ended'

const NOT_AN_INTERRUPTION = 'not_an_interruption'
const NOT_ADDRESSED = 'not_addressed'

/**
 * How a reply ends that the voice spoke to its end, or of which it spoke
 * nothing the chat does not show: any other was cut short.
 */
const WHOLE_REPLY_STATUSES: readonly string[] = ['completed', 'failed']

// Opening the first audio device can block the main thread. Give the
// connection status a paint while the session request is in flight.
function connectionPaint(signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (document.hidden) return resolve()
    const done = () => {
      cancelAnimationFrame(frame)
      signal.removeEventListener('abort', done)
      document.removeEventListener('visibilitychange', done)
      resolve()
    }
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(done)
    })
    signal.addEventListener('abort', done, { once: true })
    document.addEventListener('visibilitychange', done, { once: true })
  })
}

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
  const { api, session } = useHarness()
  const [status, setStatus] = useState<VoiceStatus>('off')
  const [hearing, setHearing] = useState(false)
  const [spoken, setSpoken] = useState<SpokenReply | null>(null)
  const [saved, setSaved] = useState(voiceChoice)
  const [sessionVoice, setSessionVoice] = useState<VoiceChoice>()
  const catalog = session?.voiceCatalog
  const preferred = useMemo(
    () => voiceSelection(catalog, saved),
    [catalog, saved],
  )
  const selection = useMemo(
    () => (sessionVoice ? voiceSelection(catalog, sessionVoice) : preferred),
    [catalog, sessionVoice, preferred],
  )
  const conversationRef = useRef<Conversation | null>(null)

  const choose = (choice: VoiceChoice) => {
    const next = voiceSelection(catalog, choice)?.choice
    if (!next) return
    const conversation = conversationRef.current
    const current = conversation?.voice
    // A manual edit saves only the field the user changed. A spoken
    // choice for the other field belongs to this conversation alone.
    const preference =
      current && preferred && current.model === next.model
        ? {
            model: next.model,
            voice:
              next.voice === current.voice
                ? preferred.choice.voice
                : next.voice,
            speed:
              next.speed === current.speed
                ? preferred.choice.speed
                : next.speed,
          }
        : next
    setSaved(preference)
    keepVoiceChoice(preference)
    if (conversation) {
      conversation.voice = next
      setSessionVoice(next)
      conversation.assistant?.update({ audio: { output: next } })
    }
    return next
  }

  const start = async (selected?: VoiceChoice) => {
    if (conversationRef.current) return
    const over = new AbortController()
    const { signal } = over
    let silenceTimer: ReturnType<typeof setTimeout> | undefined
    const conversation: Conversation = {
      assistant: null,
      threadId: null,
      voice: selected ? choose(selected) : preferred?.choice,
      end(error) {
        if (signal.aborted) return
        clearTimeout(silenceTimer)
        over.abort()
        void conversation.assistant?.close()
        if (conversationRef.current === conversation)
          conversationRef.current = null
        setStatus('off')
        setSessionVoice(undefined)
        setHearing(false)
        setSpoken(null)
        if (error !== undefined) onError(error)
      },
    }
    conversationRef.current = conversation
    setStatus('connecting')
    try {
      const painted = connectionPaint(signal)
      const chat = await converse(signal)
      if (!chat || signal.aborted || chat.left.aborted)
        return conversation.end()
      conversation.threadId = chat.session.threadId
      chat.left.addEventListener('abort', () => conversation.end(), {
        once: true,
      })
      // The assistant's activity can mask an interruption, so follow the
      // microphone's speech detector independently of playback.
      let microphoneReady = false
      let transcriptionReady = false
      let activity: Activity = 'listening'
      const showActivity = () => {
        if (microphoneReady)
          setStatus(transcriptionReady ? activity : 'transcription')
      }
      let callerSpeaking = false
      // A reply the assistant is still working on is not silence: one that
      // searches the web can take longer than the timeout to begin playing.
      const assistantReplying = () =>
        activity === 'thinking' || activity === 'speaking'
      // Nor is the wait for the reply to a turn that was heard: the harness
      // holds one back for a while when the caller may go on.
      let replyOwed = false
      // The caller can finish another turn before the previous transcript arrives.
      const transcribing = new Set<string>()
      // Nor is the time the voice client takes to open the session again
      // after the network took its connection.
      let away = false
      const watchSilence = () => {
        if (!microphoneReady) return
        if (
          away ||
          callerSpeaking ||
          assistantReplying() ||
          replyOwed ||
          transcribing.size > 0
        ) {
          clearTimeout(silenceTimer)
          silenceTimer = undefined
        } else {
          silenceTimer ??= setTimeout(
            () => conversation.end(),
            CONSTANTS.VOICE_SILENCE_TIMEOUT_MS,
          )
        }
      }
      // The turns heard that no reply answers yet, and the words heard so
      // far of the one under way: a caller who goes on before the reply is
      // still saying one message. A turn is kept as the parts its speakers
      // said.
      const said = new Map<string, HeardPart[]>()
      const saying = new Map<string, string>()
      const told = new Map<string, HeardPart[]>()
      // The turns the harness leaves unanswered: people talking to each
      // other, whose words stay in view and wait for no reply.
      const passed = new Set<string>()
      const show = () => {
        const parts = [
          ...[...said.values()].flat(),
          ...[...saying.values()].map((text) => ({ text })),
        ]
        chat.hear(parts, replies)
        setHearing(parts.some(({ text }) => text.trim() !== ''))
        replyOwed = [...said.keys()].some((item) => !passed.has(item))
        watchSilence()
      }
      // The reply the voice speaks: its number in the conversation, its id,
      // and how much of each of its items playback has reached.
      let replies = 0
      let replying: string | null = null
      const reached = new Map<string, string>()
      const showSpoken = (cut: boolean) => {
        const text = [...reached.values()].join(' ')
        setSpoken({
          reply: replies,
          reached: lettersOf(text),
          transcript: text
            ? { content: text, timestamp: new Date() }
            : undefined,
          cut,
        })
      }
      const onEvent = (event: ServerEvent) => {
        if (signal.aborted) return
        switch (event.type) {
          case 'service.status':
            if (event.service !== 'transcription') break
            // A reconnect during a call must not replace the draft or take focus.
            if (microphoneReady && transcriptionReady) break
            transcriptionReady = event.state === 'ready'
            showActivity()
            break
          case 'session.updated': {
            const { model, voice, speed } = event.session.audio.output
            conversation.voice = { model, voice, speed }
            setSessionVoice(conversation.voice)
            break
          }
          case 'input_audio_buffer.speech_started':
          case 'input_audio_buffer.speech_stopped':
            callerSpeaking = event.type === 'input_audio_buffer.speech_started'
            watchSilence()
            break
          case 'input_audio_buffer.committed':
            transcribing.add(event.item_id)
            watchSilence()
            break
          case 'conversation.item.input_audio_transcription.delta':
            saying.set(
              event.item_id,
              (saying.get(event.item_id) ?? '') + event.delta,
            )
            show()
            break
          case 'conversation.item.input_audio_transcription.segment':
            told.set(event.item_id, [
              ...(told.get(event.item_id) ?? []),
              heardPart(event.speaker, event.text),
            ])
            break
          case 'conversation.item.input_audio_transcription.completed':
          case 'conversation.item.input_audio_transcription.failed': {
            transcribing.delete(event.item_id)
            saying.delete(event.item_id)
            const parts = told.get(event.item_id)
            told.delete(event.item_id)
            if ('transcript' in event && event.transcript?.trim())
              said.set(event.item_id, parts ?? [{ text: event.transcript }])
            show()
            break
          }
          case 'conversation.item.overheard': {
            // The harness takes the turn as not said to the assistant: its
            // words stay in view, set apart from the ones it answers.
            const parts = said.get(event.item_id)
            if (!parts) break
            said.set(
              event.item_id,
              parts.map((part) => ({ ...part, overheard: true })),
            )
            show()
            break
          }
          case 'response.skipped':
            if (event.reason === NOT_ADDRESSED) {
              // The verdict is on everything heard since the last reply.
              for (const item of said.keys()) passed.add(item)
              show()
              break
            }
            // The caller may already be saying the next turn when the
            // harness rules out an interruption.
            if (event.reason !== NOT_AN_INTERRUPTION) break
            if (said.delete(event.item_id)) show()
            break
          case 'response.created':
            // The reply's run shows the turns it answers.
            said.clear()
            passed.clear()
            replyOwed = false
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
      await painted
      if (signal.aborted) return
      const initialVoice = conversation.voice
      // The client filter can silence the caller during playback if it
      // cannot learn the echo path. Prefer the browser's filter when available.
      const nativeEchoCancellation =
        !IPHONE_USER_AGENT.test(navigator.userAgent) &&
        navigator.mediaDevices?.getSupportedConstraints?.().echoCancellation
      configureCallAudio(signal)
      const assistant = await VoiceAssistant.create({
        ...transport,
        // How turns are taken, what stops a reply and whom a group's
        // talk is answered for are the chat harness's settings.
        session: {
          audio: {
            ...(chat.speakers && { input: { diarization: VOICE_DIARIZATION } }),
            ...(initialVoice && { output: initialVoice }),
          },
        },
        loudness: VOICE_LOUDNESS,
        ducking: false,
        onEvent,
        onActivity: (next) => {
          if (signal.aborted) return
          activity = next
          watchSilence()
          showActivity()
        },
        onSpoken: (words) => {
          if (signal.aborted || words.response_id !== replying) return
          reached.set(words.item_id, words.text)
          showSpoken(false)
        },
        // The microphone as it is: with the browser's echo cancellation a
        // phone plays the replies through its call audio. The voice client
        // takes the assistant's own voice out of what the microphone hears
        // instead.
        echoCancellation: nativeEchoCancellation ? 'browser' : 'own',
        worklets: VOICE_WORKLETS,
        returns: VOICE_RETURNS,
        onReturning: (returning) => {
          if (signal.aborted) return
          away = returning
          if (returning) {
            // The session that comes back hears and speaks from its own
            // start: what the lost one had under way went with it.
            callerSpeaking = false
            transcribing.clear()
            said.clear()
            saying.clear()
            told.clear()
            passed.clear()
            show()
            if (replying) {
              replying = null
              showSpoken(true)
            }
            setStatus('connecting')
          } else {
            showActivity()
            watchSilence()
          }
        },
        onClose: (error) => conversation.end(error),
        onMicrophoneEnded: () =>
          conversation.end(new Error('the microphone stopped.')),
      })
      conversation.assistant = assistant
      if (signal.aborted) return void assistant.close()
      if (conversation.voice !== initialVoice)
        assistant.update({ audio: { output: conversation.voice } })
      setStatus('microphone')
      await connectionPaint(signal)
      if (signal.aborted) return
      await assistant.startMicrophone()
      if (signal.aborted) return
      microphoneReady = true
      showActivity()
      watchSilence()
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

  const controls = useStableHandlers({
    start,
    choose,
    stop: () => conversationRef.current?.end(),
    analyser: (of: VoiceSide) =>
      conversationRef.current?.assistant?.analyser(of),
  })

  const active = status !== 'off'
  // A reload would cut the conversation off.
  useReloadHold(active)
  useAutoLockActivityHold(active)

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

  return { status, active, selection, ...controls, hearing, spoken }
}
