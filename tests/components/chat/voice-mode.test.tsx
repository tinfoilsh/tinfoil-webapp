import {
  useVoiceMode,
  voiceErrorMessage,
} from '@/components/chat/hooks/use-voice-mode'
import { VoiceSettings } from '@/components/chat/voice-setup'
import type { VoiceChat } from '@/services/harness/chat-turns'
import { ERROR_ACTIONS, ERROR_CODES } from '@/services/harness/protocol'
import { publish } from '@/services/harness/runtime'
import { HarnessError } from '@/services/harness/sse'
import {
  VOICE_DIARIZATION,
  VOICE_LOUDNESS,
  voiceChoice,
} from '@/services/harness/voice'
import {
  act,
  fireEvent,
  render,
  renderHook,
  waitFor,
} from '@testing-library/react'
import {
  INPUT_SAMPLE_RATE,
  OUTPUT_SAMPLE_RATE,
  VoiceAssistant,
  type AssistantOptions,
  type Response,
  type ServerEvent,
} from 'tinfoil-voice'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  client,
  fakeTimeouts,
  signIn,
  testSession,
  testVoiceCatalog,
  VOICE_KEY,
  VOICE_KEY_SPKI,
  voiceVerification,
} from '../../harness-fixture'

// The voice client opens a microphone and a WebSocket, which no test has:
// the hook is given an assistant that records how it was made and is told
// what the harness would send.
const assistant = {
  startMicrophone: vi.fn(async () => {}),
  close: vi.fn(async () => {}),
  analyser: vi.fn(),
  update: vi.fn(),
}
let made!: AssistantOptions
vi.mock('tinfoil-voice', async (original) => ({
  ...(await original<typeof import('tinfoil-voice')>()),
  VoiceAssistant: {
    create: vi.fn(async (options: AssistantOptions) => {
      made = options
      return assistant
    }),
  },
}))

const CHAT_ID = 'chat-1'
const TEN_SECONDS_MS = 10_000

// A chat's side of a spoken conversation. speakers says whether the chat
// keeps who said each part of a spoken question.
function voiceChat(speakers = false) {
  const left = new AbortController()
  const chat = {
    session: {
      ticket: 'ticket-1',
      sessionId: 'session-1',
      expiresAt: '2026-05-01T10:01:00Z',
      threadId: CHAT_ID,
      instance: 'instance-7',
    },
    speakers,
    hear: vi.fn<VoiceChat['hear']>(),
    follow: vi.fn<VoiceChat['follow']>(
      (signal) =>
        new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve()),
        ),
    ),
    left: left.signal,
  } satisfies VoiceChat
  return { chat, leave: () => left.abort() }
}

async function started(chat: VoiceChat | null = voiceChat().chat) {
  const onError = vi.fn()
  const converse = vi.fn(async (_signal: AbortSignal) => chat)
  const page = renderHook(
    ({ chatId }) => useVoiceMode({ chatId, converse, onError }),
    { initialProps: { chatId: CHAT_ID } },
  )
  await act(() => page.result.current.start())
  return { page, onError, converse }
}

const heard = (delta: string, itemId = 'item-1'): ServerEvent => ({
  type: 'conversation.item.input_audio_transcription.delta',
  item_id: itemId,
  delta,
})
const said = (transcript: string, itemId = 'item-1'): ServerEvent => ({
  type: 'conversation.item.input_audio_transcription.completed',
  item_id: itemId,
  transcript,
})
// A part of a turn that the harness heard one speaker say.
const part = (
  speaker: string,
  text: string,
  itemId = 'item-1',
): ServerEvent => ({
  type: 'conversation.item.input_audio_transcription.segment',
  item_id: itemId,
  content_index: 0,
  id: `${itemId}-${speaker}-${text}`,
  speaker,
  text,
  start: 0,
  end: 1,
})
const tell = (event: ServerEvent) => act(() => made.onEvent?.(event))
const transcriptionReady = {
  type: 'service.status',
  service: 'transcription',
  state: 'ready',
} as const satisfies ServerEvent
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  signIn({ userId: 'alice', locked: true })
  client.verify.mockResolvedValue(voiceVerification(VOICE_KEY_SPKI))
  assistant.startMicrophone.mockImplementation(async () => {
    made.onEvent?.(transcriptionReady)
    made.onActivity?.('listening')
  })
})

describe('voice mode', () => {
  it('keeps call audio and transcription active while hidden and restores the previous route on stop', async () => {
    const audioSession = { type: 'playback' }
    vi.stubGlobal('navigator', { audioSession })
    const { chat } = voiceChat()
    const { page } = await started(chat)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    fireEvent(document, new Event('visibilitychange'))
    tell(said('Still here'))
    expect(chat.hear).toHaveBeenLastCalledWith([{ text: 'Still here' }], 0)
    expect(audioSession.type).toBe('play-and-record')
    expect(assistant.close).not.toHaveBeenCalled()
    act(() => page.result.current.stop())
    expect(audioSession.type).toBe('playback')
  })

  it.each(['connecting', 'microphone'])('stops during %s', async (phase) => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const frames = new Map<number, FrameRequestCallback>()
    const scheduled = Promise.withResolvers<void>()
    let next = 0
    vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => {
      frames.set(++next, frame)
      scheduled.resolve()
      return next
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
    const { chat } = voiceChat()
    const page = renderHook(() =>
      useVoiceMode({
        chatId: CHAT_ID,
        converse: async () => chat,
        onError: vi.fn(),
      }),
    )
    let opening!: Promise<void>
    await act(async () => {
      opening = page.result.current.start()
      await scheduled.promise
    })
    expect(page.result.current.status).toBe('connecting')
    expect(client.verify).toHaveBeenCalledOnce()
    const paint = async () => {
      const [id, frame] = [...frames][0]
      frames.delete(id)
      await act(async () => frame(performance.now()))
    }
    await paint()
    expect(VoiceAssistant.create).not.toHaveBeenCalled()
    if (phase === 'microphone') {
      await paint()
      expect(page.result.current.status).toBe('microphone')
      await paint()
      expect(assistant.startMicrophone).not.toHaveBeenCalled()
    }
    await act(async () => {
      page.result.current.stop()
      await opening
    })
    expect(frames.size).toBe(0)
    expect(page.result.current.status).toBe('off')
    expect(assistant.close).toHaveBeenCalledTimes(
      phase === 'microphone' ? 1 : 0,
    )
    expect(assistant.startMicrophone).not.toHaveBeenCalled()
  })

  it('waits for the microphone even when transcription and activity arrive first', async () => {
    const requested = Promise.withResolvers<void>()
    const granted = Promise.withResolvers<void>()
    assistant.startMicrophone.mockImplementationOnce(() => {
      made.onEvent?.(transcriptionReady)
      made.onActivity?.('listening')
      requested.resolve()
      return granted.promise
    })
    const { chat } = voiceChat()
    const page = renderHook(() =>
      useVoiceMode({
        chatId: CHAT_ID,
        converse: async () => chat,
        onError: vi.fn(),
      }),
    )
    let opening!: Promise<void>
    await act(async () => {
      opening = page.result.current.start()
      await requested.promise
    })
    expect(page.result.current.status).toBe('microphone')
    await act(async () => {
      granted.resolve()
      await opening
    })
    expect(page.result.current.status).toBe('listening')
  })

  it('waits for transcription after the microphone opens and keeps the latest activity', async () => {
    assistant.startMicrophone.mockImplementationOnce(async () => {
      made.onActivity?.('listening')
    })
    const { page } = await started()
    expect(page.result.current.status).toBe('transcription')
    tell({ ...transcriptionReady, service: 'diarization' })
    tell({ ...transcriptionReady, state: 'error' })
    act(() => made.onActivity?.('hearing'))
    expect(page.result.current.status).toBe('transcription')
    tell(transcriptionReady)
    expect(page.result.current.status).toBe('hearing')
    tell({ ...transcriptionReady, state: 'connecting' })
    expect(page.result.current.status).toBe('hearing')
    act(() => page.result.current.stop())
    tell(transcriptionReady)
    expect(page.result.current.status).toBe('off')
  })

  it('counts silence from microphone startup through recognition and reconnects', async () => {
    fakeTimeouts()
    assistant.startMicrophone.mockImplementationOnce(async () => {
      made.onActivity?.('listening')
    })
    const { page } = await started()
    expect(page.result.current.status).toBe('transcription')
    await advance(TEN_SECONDS_MS / 2)
    tell(transcriptionReady)
    await advance(TEN_SECONDS_MS / 2 - 1)
    tell({ ...transcriptionReady, state: 'connecting' })
    tell(transcriptionReady)
    expect(page.result.current.status).toBe('listening')
    await advance(1)
    expect(page.result.current.status).toBe('off')
    expect(assistant.close).toHaveBeenCalledOnce()
  })

  it('allows time for microphone permission, then closes a silent call after ten seconds', async () => {
    fakeTimeouts()
    const requested = Promise.withResolvers<void>()
    const granted = Promise.withResolvers<void>()
    assistant.startMicrophone.mockImplementationOnce(() => {
      requested.resolve()
      return granted.promise
    })
    const { chat } = voiceChat()
    const opening = started(chat)
    await requested.promise
    await vi.advanceTimersByTimeAsync(TEN_SECONDS_MS)
    expect(assistant.close).not.toHaveBeenCalled()

    granted.resolve()
    const { page, onError } = await opening
    await advance(TEN_SECONDS_MS - 1)
    expect(page.result.current.active).toBe(true)
    expect(chat.follow).toHaveBeenCalledOnce()
    const [signal] = chat.follow.mock.calls[0]
    expect(signal.aborted).toBe(false)

    await advance(1)
    expect(page.result.current.status).toBe('off')
    expect(signal.aborted).toBe(true)
    expect(assistant.close).toHaveBeenCalledOnce()
    expect(onError).not.toHaveBeenCalled()
  })

  it('starts a fresh ten seconds only after both sides finish speaking', async () => {
    fakeTimeouts()
    const { page } = await started()
    await advance(TEN_SECONDS_MS - 1)
    act(() => made.onActivity?.('speaking'))
    await advance(TEN_SECONDS_MS + 1)
    expect(page.result.current.status).toBe('speaking')
    tell({
      type: 'input_audio_buffer.speech_started',
      item_id: 'item-1',
      audio_start_ms: TEN_SECONDS_MS * 2,
    })
    act(() => made.onActivity?.('hearing'))
    await advance(TEN_SECONDS_MS)
    expect(page.result.current.status).toBe('hearing')
    act(() => made.onActivity?.('listening'))
    tell({
      type: 'input_audio_buffer.speech_stopped',
      item_id: 'item-1',
      audio_end_ms: TEN_SECONDS_MS * 3,
    })
    await advance(TEN_SECONDS_MS - 1)
    expect(page.result.current.active).toBe(true)
    await advance(1)
    expect(page.result.current.active).toBe(false)
    expect(assistant.close).toHaveBeenCalledOnce()
  })

  it('counts silence through an empty transcript', async () => {
    fakeTimeouts()
    const { page } = await started()
    act(() => made.onActivity?.('listening'))
    await advance(TEN_SECONDS_MS / 2)
    tell(said(''))
    await advance(TEN_SECONDS_MS / 2)
    expect(page.result.current.status).toBe('off')
    expect(assistant.close).toHaveBeenCalledOnce()
  })

  it('waits for every committed turn before counting idle time', async () => {
    fakeTimeouts()
    const { page } = await started()
    await advance(TEN_SECONDS_MS - 1)
    tell({ type: 'input_audio_buffer.committed', item_id: 'first' })
    tell({ type: 'input_audio_buffer.committed', item_id: 'second' })
    tell({
      type: 'conversation.item.input_audio_transcription.failed',
      item_id: 'first',
      error: {
        type: 'server_error',
        code: 'transcription_failed',
        message: 'No words recognized',
      },
    })
    await advance(TEN_SECONDS_MS)
    expect(page.result.current.active).toBe(true)
    tell(said('  ', 'second'))
    await advance(TEN_SECONDS_MS - 1)
    expect(page.result.current.active).toBe(true)
    await advance(1)
    expect(page.result.current.active).toBe(false)
    expect(assistant.close).toHaveBeenCalledOnce()
  })

  it('waits for a reply that is slow to begin playing, then for ten seconds after it', async () => {
    fakeTimeouts()
    const { page } = await started()
    await advance(TEN_SECONDS_MS - 1)
    act(() => made.onActivity?.('thinking'))
    await advance(TEN_SECONDS_MS * 3)
    expect(page.result.current.status).toBe('thinking')
    act(() => made.onActivity?.('speaking'))
    await advance(TEN_SECONDS_MS)
    act(() => made.onActivity?.('listening'))
    await advance(TEN_SECONDS_MS - 1)
    expect(page.result.current.active).toBe(true)
    await advance(1)
    expect(page.result.current.active).toBe(false)
    expect(assistant.close).toHaveBeenCalledOnce()
  })

  it('waits for the reply to a turn that was heard, then for ten seconds after it', async () => {
    fakeTimeouts()
    const { page } = await started()
    tell({ type: 'input_audio_buffer.committed', item_id: 'item-1' })
    await advance(TEN_SECONDS_MS + 1)
    expect(page.result.current.active).toBe(true)
    // The harness holds the reply back while the caller may go on.
    tell(said('Let me think'))
    await advance(TEN_SECONDS_MS * 2)
    expect(page.result.current.active).toBe(true)
    act(() => made.onActivity?.('thinking'))
    tell({
      type: 'response.created',
      response: {
        id: 'response-1',
        object: 'realtime.response',
        status: 'in_progress',
        output: [],
        output_modalities: ['audio'],
      },
    })
    act(() => made.onActivity?.('listening'))
    await advance(TEN_SECONDS_MS - 1)
    expect(page.result.current.active).toBe(true)
    await advance(1)
    expect(page.result.current.active).toBe(false)
  })

  it('waits for no reply to words the harness takes for no turn', async () => {
    fakeTimeouts()
    const { page } = await started()
    tell(said('uh huh'))
    await advance(TEN_SECONDS_MS)
    expect(page.result.current.active).toBe(true)
    tell({
      type: 'response.skipped',
      item_id: 'item-1',
      reason: 'not_an_interruption',
    })
    await advance(TEN_SECONDS_MS - 1)
    expect(page.result.current.active).toBe(true)
    await advance(1)
    expect(page.result.current.active).toBe(false)
  })

  it('hears the caller even while the assistant is thinking', async () => {
    fakeTimeouts()
    const { page } = await started()
    act(() => made.onActivity?.('thinking'))
    await advance(TEN_SECONDS_MS - 1)
    tell({
      type: 'input_audio_buffer.speech_started',
      item_id: 'item-1',
      audio_start_ms: TEN_SECONDS_MS - 1,
    })
    // The caller's words end the reply and go on after it.
    act(() => made.onActivity?.('listening'))
    await advance(TEN_SECONDS_MS + 1)
    expect(page.result.current.active).toBe(true)
    tell({
      type: 'input_audio_buffer.speech_stopped',
      item_id: 'item-1',
      audio_end_ms: TEN_SECONDS_MS * 2,
    })
    await advance(TEN_SECONDS_MS - 1)
    expect(page.result.current.active).toBe(true)
    await advance(1)
    expect(page.result.current.active).toBe(false)
  })

  it('does not carry a silence deadline over to the next call', async () => {
    fakeTimeouts()
    const { page } = await started()
    await advance(TEN_SECONDS_MS / 2)
    act(() => page.result.current.stop())
    expect(vi.getTimerCount()).toBe(0)
    await act(() => page.result.current.start())
    await advance(TEN_SECONDS_MS / 2)
    expect(page.result.current.active).toBe(true)
    expect(assistant.close).toHaveBeenCalledOnce()
    await advance(TEN_SECONDS_MS / 2)
    expect(page.result.current.active).toBe(false)
    expect(assistant.close).toHaveBeenCalledTimes(2)
  })

  it('opens the session through the chat service, sealed to its attested key, and follows its replies', async () => {
    vi.stubGlobal('navigator', {
      mediaDevices: { getSupportedConstraints: () => ({}) },
    })
    const { chat } = voiceChat()
    const { page } = await started(chat)

    expect(made.url).toBe(
      'wss://harness.example/v1/voice/realtime?session=session-1',
    )
    expect(Buffer.from(made.serverKey).toString('hex')).toBe(VOICE_KEY)
    expect(await made.credential?.()).toBe('ticket-1')
    expect(made.worklets).toEqual({
      capture: '/vendor/voice/capture-worklet.js',
      player: '/vendor/voice/player-worklet.js',
    })
    // The microphone as it is, and the replies in the chat's voice, louder.
    expect(made.echoCancellation).toBe('own')
    // The page sets neither how turns are taken nor what stops a reply:
    // the chat harness starts its sessions with both. No speakers are asked
    // for where the chat keeps none.
    expect(made.session).toEqual({ audio: {} })
    expect(made.session).not.toHaveProperty('interruptions')
    expect(made.session).not.toHaveProperty('audio.input')
    expect(made.loudness).toBe(VOICE_LOUDNESS)
    expect(made.ducking).toBe(false)
    expect(assistant.startMicrophone).toHaveBeenCalledOnce()
    expect(chat.follow).toHaveBeenCalledOnce()
    expect(page.result.current.active).toBe(true)

    act(() => made.onActivity?.('speaking'))
    expect(page.result.current.status).toBe('speaking')
  })

  it('shows a turn as it is heard, and the turns no reply answers yet as one', async () => {
    const { chat } = voiceChat()
    await started(chat)

    tell(heard('What '))
    tell(heard('is it'))
    expect(chat.hear).toHaveBeenLastCalledWith([{ text: 'What is it' }], 0)
    tell(said('What is it?'))
    expect(chat.hear).toHaveBeenLastCalledWith([{ text: 'What is it?' }], 0)

    // The caller goes on before the reply.
    tell({
      type: 'response.skipped',
      item_id: 'item-1',
      reason: 'turn_continued',
    })
    tell(heard('And why', 'item-2'))
    expect(chat.hear).toHaveBeenLastCalledWith(
      [{ text: 'What is it?' }, { text: 'And why' }],
      0,
    )
    tell(said('And why?', 'item-2'))
    expect(chat.hear).toHaveBeenLastCalledWith(
      [{ text: 'What is it?' }, { text: 'And why?' }],
      0,
    )

    // Once a reply starts, the next turn is a message of its own.
    tell({
      type: 'response.created',
      response: {
        id: 'response-1',
        object: 'realtime.response',
        status: 'in_progress',
        output: [],
        output_modalities: ['audio'],
      },
    })
    tell(heard('Thanks', 'item-3'))
    expect(chat.hear).toHaveBeenLastCalledWith([{ text: 'Thanks' }], 1)
  })

  it('shows who said each part of a turn', async () => {
    const { chat } = voiceChat()
    await started(chat)

    tell(heard('What is'))
    expect(chat.hear).toHaveBeenLastCalledWith([{ text: 'What is' }], 0)
    tell(part('Speaker 1', 'What is it?'))
    tell(said('What is it?'))
    expect(chat.hear).toHaveBeenLastCalledWith(
      [{ speaker: 1, text: 'What is it?' }],
      0,
    )

    // Two people in one turn, then words nobody is named for yet.
    tell(part('Speaker 2', 'I do not know.', 'item-2'))
    tell(part('Speaker 1', 'Then ask.', 'item-2'))
    tell(said('I do not know. Then ask.', 'item-2'))
    tell(heard('Hello', 'item-3'))
    expect(chat.hear).toHaveBeenLastCalledWith(
      [
        { speaker: 1, text: 'What is it?' },
        { speaker: 2, text: 'I do not know.' },
        { speaker: 1, text: 'Then ask.' },
        { text: 'Hello' },
      ],
      0,
    )
  })

  it('asks for speakers where the chat keeps them, and leaves it to the harness whom to answer', async () => {
    await started(voiceChat(true).chat)

    expect(made.session).toEqual({
      audio: { input: { diarization: VOICE_DIARIZATION } },
    })
    // A second person speaks: the harness itself answers a group only when
    // addressed, and the page changes nothing of the session.
    tell(part('Speaker 1', 'What is the capital of Australia?'))
    tell(said('What is the capital of Australia?'))
    tell(
      part('Speaker 2', 'Are you still coming for dinner tonight?', 'item-2'),
    )
    tell(said('Are you still coming for dinner tonight?', 'item-2'))
    expect(assistant.update).not.toHaveBeenCalled()
  })

  it('keeps in view what people said to each other, and waits for no reply to it', async () => {
    fakeTimeouts()
    const { chat } = voiceChat()
    const { page } = await started(chat)

    tell(part('Speaker 2', 'Are you still coming for dinner tonight?'))
    tell(said('Are you still coming for dinner tonight?'))
    await advance(TEN_SECONDS_MS * 2)
    expect(page.result.current.active).toBe(true)

    tell({
      type: 'response.skipped',
      item_id: 'item-1',
      reason: 'not_addressed',
    })
    expect(chat.hear).toHaveBeenLastCalledWith(
      [{ speaker: 2, text: 'Are you still coming for dinner tonight?' }],
      0,
    )
    await advance(TEN_SECONDS_MS - 1)
    expect(page.result.current.active).toBe(true)
    await advance(1)
    expect(page.result.current.active).toBe(false)
  })

  it('marks the words the harness takes as not said to the assistant, as soon as it says so', async () => {
    const { chat } = voiceChat()
    await started(chat)

    tell(part('Speaker 2', 'Are you still coming for dinner tonight?'))
    tell(said('Are you still coming for dinner tonight?'))
    tell({ type: 'conversation.item.overheard', item_id: 'item-1' })
    expect(chat.hear).toHaveBeenLastCalledWith(
      [
        {
          speaker: 2,
          text: 'Are you still coming for dinner tonight?',
          overheard: true,
        },
      ],
      0,
    )

    // What is said next is not marked with it.
    tell(part('Speaker 1', 'Tinfoil, how far is Sydney?', 'item-2'))
    tell(said('Tinfoil, how far is Sydney?', 'item-2'))
    expect(chat.hear).toHaveBeenLastCalledWith(
      [
        {
          speaker: 2,
          text: 'Are you still coming for dinner tonight?',
          overheard: true,
        },
        { speaker: 1, text: 'Tinfoil, how far is Sydney?' },
      ],
      0,
    )
  })

  it('waits again for the reply to what is said after words meant for nobody', async () => {
    fakeTimeouts()
    const { page } = await started()

    tell(part('Speaker 2', 'Are you still coming for dinner tonight?'))
    tell(said('Are you still coming for dinner tonight?'))
    tell({
      type: 'response.skipped',
      item_id: 'item-1',
      reason: 'not_addressed',
    })
    tell(part('Speaker 1', 'Tinfoil, how far is Sydney?', 'item-2'))
    tell(said('Tinfoil, how far is Sydney?', 'item-2'))
    await advance(TEN_SECONDS_MS * 2)
    expect(page.result.current.active).toBe(true)
  })

  it('withdraws a rejected echo without losing a short interruption that follows it', async () => {
    const { chat } = voiceChat()
    const { page } = await started(chat)
    act(() => made.onActivity?.('speaking'))
    tell(said('The second door.'))
    expect(page.result.current.hearing).toBe(true)
    tell({
      type: 'response.skipped',
      item_id: 'item-1',
      reason: 'not_an_interruption',
    })
    expect(chat.hear).toHaveBeenLastCalledWith([], 0)
    expect(page.result.current.hearing).toBe(false)
    expect(page.result.current.status).toBe('speaking')

    tell(heard('Down the hall', 'item-2'))
    tell(heard('Stop', 'item-3'))
    tell(said('Down the hall.', 'item-2'))
    tell({
      type: 'response.skipped',
      item_id: 'item-2',
      reason: 'not_an_interruption',
    })
    expect(chat.hear).toHaveBeenLastCalledWith([{ text: 'Stop' }], 0)
    expect(page.result.current.hearing).toBe(true)
    tell(said('Stop!', 'item-3'))
    expect(chat.hear).toHaveBeenLastCalledWith([{ text: 'Stop!' }], 0)
  })

  it('uses client echo cancellation on iPhone even when the browser offers it', async () => {
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS like Mac OS X)',
      mediaDevices: {
        getSupportedConstraints: () => ({ echoCancellation: true }),
      },
    })
    const { page } = await started()
    expect(VoiceAssistant.create).toHaveBeenCalledOnce()
    expect(made.echoCancellation).toBe('own')
    act(() => page.result.current.stop())
  })

  it('tells how far the voice is with the reply it speaks, and that a turn is being heard', async () => {
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)',
      mediaDevices: {
        getSupportedConstraints: () => ({ echoCancellation: true }),
      },
    })
    const { chat } = voiceChat()
    const { page } = await started(chat)
    expect(made.echoCancellation).toBe('browser')
    const reply = (id: string, status: Response['status']): Response => ({
      id,
      object: 'realtime.response',
      status,
      output: [],
      output_modalities: ['audio'],
    })
    const speak = (response: string, item: string, text: string) =>
      act(() => made.onSpoken?.({ response_id: response, item_id: item, text }))

    tell(heard('Which '))
    expect(page.result.current.hearing).toBe(true)
    expect(page.result.current.spoken).toBeNull()
    tell(said('Which door?'))

    tell({
      type: 'response.created',
      response: reply('reply-1', 'in_progress'),
    })
    expect(page.result.current.hearing).toBe(false)
    expect(page.result.current.spoken).toEqual({
      reply: 1,
      reached: 0,
      cut: false,
    })

    // Playback reaches the words of each of the reply's items.
    speak('reply-1', 'item-1', 'The second')
    speak('reply-1', 'item-2', 'door.')
    speak('reply-1', 'item-1', 'The second one,')
    speak('another reply', 'item-9', 'Not this conversation')
    expect(page.result.current.spoken).toEqual({
      reply: 1,
      reached: 'Thesecondone,door.'.length,
      transcript: {
        content: 'The second one, door.',
        timestamp: expect.any(Date),
      },
      cut: false,
    })

    // A reply said to its end shows whole.
    tell({ type: 'response.done', response: reply('reply-1', 'completed') })
    expect(page.result.current.spoken).toBeNull()

    // One the caller talks over stays at what was heard of it.
    tell({
      type: 'response.created',
      response: reply('reply-2', 'in_progress'),
    })
    act(() => made.onActivity?.('speaking'))
    speak('reply-2', 'item-1', 'Wait')
    tell(heard('Actually, stop'))
    expect(chat.hear).toHaveBeenLastCalledWith([{ text: 'Actually, stop' }], 2)
    tell({ type: 'response.done', response: reply('reply-2', 'cancelled') })
    expect(page.result.current.hearing).toBe(true)
    expect(page.result.current.active).toBe(true)
    expect(page.result.current.spoken).toEqual({
      reply: 2,
      reached: 4,
      transcript: { content: 'Wait', timestamp: expect.any(Date) },
      cut: true,
    })

    act(() => page.result.current.stop())
    expect(page.result.current.spoken).toBeNull()
  })

  it.each(['speed', 'voice'])(
    'edits only the manual %s after a spoken change',
    async (field) => {
      publish({ session: { ...testSession, voiceCatalog: testVoiceCatalog } })
      const { page } = await started()
      const { model, defaultVoice, defaultSpeed } = testVoiceCatalog
      const active = { model, voice: 'lake', speed: 1.35 }
      const update: ServerEvent = {
        type: 'session.updated',
        session: {
          type: 'realtime',
          instructions: '',
          model,
          reasoning: { effort: 'low' },
          tools: [],
          output_modalities: ['audio'],
          max_output_tokens: 1024,
          include: [],
          assistant_name: 'Tinfoil',
          respond: 'always',
          interruptions: 'intentional',
          audio: {
            input: {
              format: { type: 'audio/pcm', rate: INPUT_SAMPLE_RATE },
              transcription: { model },
              turn_detection: { type: 'semantic_vad', eagerness: 'low' },
              gain_control: null,
              diarization: null,
            },
            output: {
              ...active,
              format: { type: 'audio/pcm', rate: OUTPUT_SAMPLE_RATE },
            },
          },
        },
      }
      tell(update)
      expect(page.result.current.selection?.choice).toEqual(active)
      expect(voiceChoice()).toBeUndefined()
      expect(assistant.update).not.toHaveBeenCalled()
      const settings = render(
        <VoiceSettings
          selection={page.result.current.selection!}
          onChange={page.result.current.choose}
        />,
      )
      const edit = field === 'speed' ? { speed: 1.25 } : { voice: 'ciel' }
      if (field === 'speed') {
        fireEvent.change(settings.getByRole('slider'), {
          target: { value: '1.25' },
        })
      } else {
        fireEvent.change(settings.getByRole('combobox'), {
          target: { value: 'French' },
        })
      }
      expect(assistant.update).toHaveBeenLastCalledWith({
        audio: { output: { ...active, ...edit } },
      })
      const preferred = {
        model,
        voice: defaultVoice,
        speed: defaultSpeed,
        ...edit,
      }
      expect(voiceChoice()).toEqual(preferred)
      act(() => page.result.current.stop())
      tell(update)
      expect(page.result.current.selection?.choice).toEqual(preferred)
      await act(() => page.result.current.start())
      expect(made.session?.audio?.output).toEqual(preferred)
    },
  )

  it('uses the selected preset immediately, including a settings change during a conversation', async () => {
    publish({ session: { ...testSession, voiceCatalog: testVoiceCatalog } })
    const { chat } = voiceChat()
    const page = renderHook(() =>
      useVoiceMode({
        chatId: CHAT_ID,
        converse: async () => chat,
        onError: vi.fn(),
      }),
    )
    const selected = {
      model: testVoiceCatalog.model,
      voice: 'lake',
      speed: 1.1,
    }
    await act(() => page.result.current.start(selected))
    expect(made.session?.audio?.output).toEqual(selected)
    const saved = {
      model: testVoiceCatalog.model,
      voice: 'soleil',
      speed: 1.25,
    }
    act(() => page.result.current.choose(saved))
    expect(assistant.update).toHaveBeenLastCalledWith({
      audio: { output: saved },
    })
    act(() => page.result.current.stop())
    const next = await started()
    expect(made.session?.audio?.output).toEqual(saved)
    act(() => next.page.result.current.stop())
    const refreshed = {
      ...testVoiceCatalog,
      voices: [{ id: 'new', language: 'Italian', name: 'Luna' }],
      defaultVoice: 'new',
      defaultSpeed: 1.45,
    }
    act(() => publish({ session: { ...testSession, voiceCatalog: refreshed } }))
    expect(next.page.result.current.selection?.preset.name).toBe('Luna')
    await act(() => next.page.result.current.start())
    expect(made.session?.audio?.output).toEqual({
      model: refreshed.model,
      voice: 'new',
      speed: 1.45,
    })
  })

  it('drops an unavailable pace and does not carry a voice id across models', async () => {
    publish({ session: { ...testSession, voiceCatalog: testVoiceCatalog } })
    const { page } = await started()
    act(() =>
      page.result.current.choose({
        model: testVoiceCatalog.model,
        voice: 'lake',
        speed: 1.65,
      }),
    )
    act(() => page.result.current.stop())
    const limited = { ...testVoiceCatalog, maxSpeed: 1.4 }
    act(() => publish({ session: { ...testSession, voiceCatalog: limited } }))
    await act(() => page.result.current.start())
    expect(made.session?.audio?.output).toEqual({
      model: limited.model,
      voice: 'lake',
      speed: limited.defaultSpeed,
    })
    act(() => page.result.current.stop())
    const replacement = { ...testVoiceCatalog, model: testSession.defaultModel }
    act(() =>
      publish({ session: { ...testSession, voiceCatalog: replacement } }),
    )
    await act(() => page.result.current.start())
    expect(made.session?.audio?.output).toEqual({
      model: replacement.model,
      voice: replacement.defaultVoice,
      speed: replacement.defaultSpeed,
    })
  })

  it('takes back a turn of which nothing was recognized', async () => {
    const { chat } = voiceChat()
    const { page } = await started(chat)

    tell(heard('uh'))
    tell({
      type: 'conversation.item.input_audio_transcription.failed',
      item_id: 'item-1',
      error: { code: 'transcription_failed', message: 'no words' },
    } as ServerEvent)

    expect(chat.hear).toHaveBeenLastCalledWith([], 0)
    expect(page.result.current.hearing).toBe(false)
  })

  it.each([
    {
      name: 'the user ends it',
      end: (page: Awaited<ReturnType<typeof started>>['page']) =>
        act(() => page.result.current.stop()),
    },
    {
      name: 'the view moves to another chat',
      end: (page: Awaited<ReturnType<typeof started>>['page']) =>
        page.rerender({ chatId: 'chat-2' }),
    },
    {
      name: 'the page leaves',
      end: (page: Awaited<ReturnType<typeof started>>['page']) =>
        page.unmount(),
    },
  ])('closes the session when $name', async ({ end }) => {
    const { chat } = voiceChat()
    const { page, onError, converse } = await started(chat)

    end(page)

    expect(assistant.close).toHaveBeenCalledOnce()
    // The signal that ends the opening ends the following too.
    expect(converse.mock.calls[0][0].aborted).toBe(true)
    expect(chat.follow.mock.calls[0][0].aborted).toBe(true)
    expect(onError).not.toHaveBeenCalled()
  })

  it('closes the session once its replies are no longer followed', async () => {
    const { chat } = voiceChat()
    let unfollow!: () => void
    chat.follow.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          unfollow = resolve
        }),
    )
    const { page, onError } = await started(chat)
    expect(page.result.current.active).toBe(true)

    await act(async () => unfollow())

    expect(assistant.close).toHaveBeenCalledOnce()
    expect(page.result.current.status).toBe('off')
    expect(onError).not.toHaveBeenCalled()
  })

  it('closes the session and reports why when its replies can no longer be followed', async () => {
    const { chat } = voiceChat()
    const refused = new Error('the chat could not be read')
    chat.follow.mockRejectedValue(refused)

    const { page, onError } = await started(chat)

    expect(assistant.close).toHaveBeenCalledOnce()
    expect(page.result.current.status).toBe('off')
    expect(onError).toHaveBeenCalledExactlyOnceWith(refused)
  })

  it('closes the session at once when it ends while the browser is asked for the microphone', async () => {
    const { chat } = voiceChat()
    let refuse!: (error: Error) => void
    assistant.startMicrophone.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          refuse = reject
        }),
    )
    const onError = vi.fn()
    const page = renderHook(() =>
      useVoiceMode({ chatId: CHAT_ID, converse: async () => chat, onError }),
    )
    let starting!: Promise<void>
    act(() => {
      starting = page.result.current.start()
    })
    await waitFor(() => expect(assistant.startMicrophone).toHaveBeenCalled())
    expect(page.result.current.status).toBe('microphone')

    act(() => page.result.current.stop())
    expect(assistant.close).toHaveBeenCalledOnce()
    expect(page.result.current.status).toBe('off')

    // The closed assistant gives the microphone back and says so.
    await act(async () => {
      refuse(new Error('the session is over'))
      await starting
    })
    expect(chat.follow).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
  })

  it('starts nothing in a chat that took a typed turn while the session opened', async () => {
    const { chat, leave } = voiceChat()
    leave()

    const { page } = await started(chat)

    expect(VoiceAssistant.create).not.toHaveBeenCalled()
    expect(page.result.current.status).toBe('off')
  })

  it('closes the session when the chat takes a typed turn', async () => {
    const { chat, leave } = voiceChat()
    const { page } = await started(chat)

    act(() => leave())

    expect(assistant.close).toHaveBeenCalledOnce()
    expect(page.result.current.status).toBe('off')
  })

  it('reports a session the harness closed, and one that could not start', async () => {
    const first = await started()
    const lost = new Error('the connection was lost')
    act(() => made.onClose?.(lost))
    expect(first.onError).toHaveBeenCalledExactlyOnceWith(lost)
    expect(first.page.result.current.status).toBe('off')

    const denied = new DOMException('denied', 'NotAllowedError')
    assistant.startMicrophone.mockRejectedValueOnce(denied)
    const second = await started()
    await waitFor(() =>
      expect(second.onError).toHaveBeenCalledExactlyOnceWith(denied),
    )
    expect(second.page.result.current.status).toBe('off')
    expect(assistant.close).toHaveBeenCalledTimes(2)
  })

  it('stays in the conversation while the voice client opens its session again', async () => {
    fakeTimeouts()
    const { chat } = voiceChat()
    const { page, onError } = await started(chat)
    expect(made.returns).toBeGreaterThan(0)
    tell(said('What is it?'))
    tell({
      type: 'response.created',
      response: {
        id: 'response-1',
        object: 'realtime.response',
        status: 'in_progress',
        output: [],
        output_modalities: ['audio'],
      },
    })
    act(() =>
      made.onSpoken?.({
        response_id: 'response-1',
        item_id: 'reply-item',
        text: 'It is',
      }),
    )
    tell(heard('And why', 'item-2'))
    expect(chat.hear).toHaveBeenLastCalledWith([{ text: 'And why' }], 1)

    // The network takes the connection: the words under way and the reply
    // went with the session, and the call waits for it to come back.
    act(() => made.onReturning?.(true))
    expect(page.result.current.status).toBe('connecting')
    expect(chat.hear).toHaveBeenLastCalledWith([], 1)
    expect(page.result.current.hearing).toBe(false)
    expect(page.result.current.spoken?.cut).toBe(true)
    await advance(2 * TEN_SECONDS_MS)
    expect(page.result.current.active).toBe(true)

    // Back, the call listens again, and ends after ten silent seconds.
    act(() => made.onActivity?.('listening'))
    act(() => made.onReturning?.(false))
    expect(page.result.current.status).toBe('listening')
    await advance(TEN_SECONDS_MS - 1)
    expect(page.result.current.active).toBe(true)
    await advance(1)
    expect(page.result.current.status).toBe('off')
    expect(onError).not.toHaveBeenCalled()
  })

  it('opens nothing where the chat can have no conversation', async () => {
    const { page, onError } = await started(null)

    expect(page.result.current.status).toBe('off')
    expect(VoiceAssistant.create).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
  })
})

describe('what the user is told of a voice error', () => {
  it('names the microphone, passes on what the harness says, and otherwise says why it stopped', () => {
    expect(
      voiceErrorMessage(new DOMException('denied', 'NotAllowedError')),
    ).toBe('Could not access the microphone. Please check its permissions.')
    expect(
      voiceErrorMessage(
        new HarnessError(
          {
            code: ERROR_CODES.modelUnavailable,
            action: ERROR_ACTIONS.retry,
            message: 'The model is not available',
          },
          503,
        ),
      ),
    ).toBe('The model is not available')
    expect(voiceErrorMessage(new Error('the microphone stopped.'))).toBe(
      'The voice conversation stopped: the microphone stopped.',
    )
  })
})
