import { VOICE_CHOICE } from '@/constants/storage-keys'
import {
  SESSION_KEY_FORMAT,
  SESSION_KEY_ID,
  sessionKey,
  type AssistantOptions,
  type Session as RealtimeSession,
} from 'tinfoil-voice'
import {
  VOICE_FEATURE,
  VOICE_REALTIME_PATH,
  VOICE_SESSION_PARAMETER,
  VOICE_STORED_FEATURE,
} from './protocol'
import type { HarnessAPI } from './runtime'
import type { Session, VoiceCatalog, VoiceSession } from './types'

/**
 * Where the page serves the voice client's two worklets, which
 * scripts/copy-vendor.mjs copies from the pinned package: the page's content
 * security policy loads no script from a Blob URL.
 */
export const VOICE_WORKLETS = {
  capture: '/vendor/voice/capture-worklet.js',
  player: '/vendor/voice/player-worklet.js',
} as const

/**
 * The voice replies are spoken in: the speech model, one of its voices and
 * its pace.
 */
export type VoiceChoice = Pick<
  RealtimeSession['audio']['output'],
  'model' | 'voice' | 'speed'
>

/** The speech model's voice for each kind of voice a user may ask for. */
type VoicePreset = VoiceCatalog['voices'][number]

/** The voice and pace a conversation's replies are spoken with. */
export interface VoiceSelection {
  catalog: VoiceCatalog
  choice: VoiceChoice
  preset: VoicePreset
}

export function voiceSelection(
  catalog: VoiceCatalog | undefined,
  saved?: VoiceChoice,
): VoiceSelection | undefined {
  if (!catalog?.model || !catalog.voices?.length) return
  const {
    model,
    voices,
    defaultVoice,
    defaultSpeed,
    minSpeed,
    maxSpeed,
    speedStep,
  } = catalog
  if (!(
    speedStep > 0 &&
    minSpeed > 0 &&
    minSpeed <= defaultSpeed &&
    defaultSpeed <= maxSpeed
  ))
    return
  const preferred =
    saved?.model === model
      ? voices.find((item) => item.id === saved.voice)
      : undefined
  const preset = preferred ?? voices.find((item) => item.id === defaultVoice)
  if (!preset) return
  const speed =
    preferred && saved && saved.speed >= minSpeed && saved.speed <= maxSpeed
      ? saved.speed
      : defaultSpeed
  return { catalog, preset, choice: { model, voice: preset.id, speed } }
}

/** The voice and pace the user last asked for on this device, or the usual ones. */
export function voiceChoice(): VoiceChoice | undefined {
  try {
    const kept: unknown = JSON.parse(
      localStorage.getItem(VOICE_CHOICE) ?? 'null',
    )
    if (typeof kept !== 'object' || kept === null) return
    const { model, voice, speed } = kept as Record<string, unknown>
    if (
      typeof model === 'string' &&
      typeof voice === 'string' &&
      typeof speed === 'number'
    )
      return { model, voice, speed }
  } catch {
    return undefined
  }
}

/** Keeps the voice and pace the user asked for, for this device's next conversations. */
export function keepVoiceChoice(choice: VoiceChoice): void {
  try {
    localStorage.setItem(VOICE_CHOICE, JSON.stringify(choice))
  } catch {
    // A browser that keeps nothing still speaks with the choice until the
    // page goes.
  }
}

/**
 * When a spoken turn is answered: the patient setting of the voice harness,
 * for someone who thinks aloud. A turn that hands over is answered at once;
 * a finished sentence that does not, and one that breaks off, are given
 * time to go on, up to these silences when the harness is sure the speaker
 * has not finished. Words said over a reply stop it, and are given the same
 * time.
 */
export const VOICE_TURN_DETECTION = {
  type: 'semantic_vad',
  eagerness: 'low',
  max_hold_ms: 20_000,
  max_pause_ms: 8_000,
} as const

/**
 * The harness compares overlapping speech with the reply to distinguish
 * echoes from requests like "stop".
 */
export const VOICE_INTERRUPTION_MODE = 'intentional'

/**
 * The gain replies are played with, behind the voice client's limiter: a
 * phone's loudspeaker is quiet while its microphone is open.
 */
export const VOICE_LOUDNESS = 1.8

/**
 * How many times in a row the voice client opens the session again when the
 * network takes its connection, before the conversation ends. The chat
 * service keeps a session for fifteen seconds after its client's connection
 * closed, and three tries of the client end within fifteen seconds: at once,
 * then after one and two seconds, each with four seconds to open.
 */
export const VOICE_RETURNS = 3

/**
 * Whether the open chat can have a spoken conversation. The harness carries
 * one in a chat this device keeps, which the device sends as it opens, and
 * in a chat the harness stores where it says so, once the content key that
 * names the chat is unlocked.
 */
export function voiceOffered(
  session: Session | null | undefined,
  chat: { onDevice: boolean; keyReady: boolean },
): boolean {
  if (session?.features[VOICE_FEATURE] !== true) return false
  return (
    chat.onDevice ||
    (session.features[VOICE_STORED_FEATURE] === true && chat.keyReady)
  )
}

/**
 * How a voice session's client reaches the voice harness: through the chat
 * service's own host, sealed to the key its enclave's verified attestation
 * names, so that nothing of the conversation is readable outside the
 * enclave. The session's ticket goes inside the sealed channel.
 */
export async function voiceTransport(
  api: HarnessAPI,
  session: VoiceSession,
): Promise<Pick<AssistantOptions, 'url' | 'serverKey' | 'credential'>> {
  const { verifiedFacts } = await api.client.verify()
  const serverKey = sessionKey(
    verifiedFacts?.cryptoMaterialData(SESSION_KEY_ID, SESSION_KEY_FORMAT),
  )
  const url = new URL(VOICE_REALTIME_PATH, `wss://${api.client.enclave}`)
  url.searchParams.set(VOICE_SESSION_PARAMETER, session.sessionId)
  return { url: url.href, serverKey, credential: () => session.ticket }
}
