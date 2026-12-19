import { VOICE_CHOICE } from '@/constants/storage-keys'
import {
  SESSION_KEY_FORMAT,
  SESSION_KEY_ID,
  sessionKey,
  type AssistantOptions,
} from 'tinfoil-voice'
import {
  VOICE_FEATURE,
  VOICE_REALTIME_PATH,
  VOICE_SESSION_PARAMETER,
  VOICE_STORED_FEATURE,
} from './protocol'
import type { HarnessAPI } from './runtime'
import type { Session, VoiceSession } from './types'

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
 * The voice replies are spoken in unless the user asked for another: the
 * speech model, one of its voices and its pace.
 */
export const VOICE_OUTPUT = {
  model: 'voxtral-tts',
  voice: 'neutral_male',
  speed: 1.2,
} as const

interface VoicePreset {
  id: string
  language: string
  name: string
  gender: 'male' | 'female'
  style?: string
}

/** The speech model's voice for each kind of voice a user may ask for. */
export const VOICES: readonly VoicePreset[] = [
  {
    id: VOICE_OUTPUT.voice,
    language: 'English',
    name: 'Reed',
    style: 'Neutral',
    gender: 'male',
  },
  {
    id: 'neutral_female',
    language: 'English',
    name: 'Iris',
    style: 'Neutral',
    gender: 'female',
  },
  {
    id: 'casual_male',
    language: 'English',
    name: 'Miles',
    style: 'Casual',
    gender: 'male',
  },
  {
    id: 'casual_female',
    language: 'English',
    name: 'Cleo',
    style: 'Casual',
    gender: 'female',
  },
  {
    id: 'cheerful_female',
    language: 'English',
    name: 'Sunny',
    style: 'Cheerful',
    gender: 'female',
  },
  { id: 'ar_male', language: 'Arabic', name: 'Sami', gender: 'male' },
  { id: 'nl_female', language: 'Dutch', name: 'Lotte', gender: 'female' },
  { id: 'nl_male', language: 'Dutch', name: 'Bram', gender: 'male' },
  { id: 'fr_female', language: 'French', name: 'Lucie', gender: 'female' },
  { id: 'fr_male', language: 'French', name: 'Hugo', gender: 'male' },
  { id: 'de_female', language: 'German', name: 'Lena', gender: 'female' },
  { id: 'de_male', language: 'German', name: 'Felix', gender: 'male' },
  { id: 'hi_female', language: 'Hindi', name: 'Anya', gender: 'female' },
  { id: 'hi_male', language: 'Hindi', name: 'Arun', gender: 'male' },
  { id: 'it_female', language: 'Italian', name: 'Viola', gender: 'female' },
  { id: 'it_male', language: 'Italian', name: 'Luca', gender: 'male' },
  { id: 'pt_female', language: 'Portuguese', name: 'Clara', gender: 'female' },
  { id: 'pt_male', language: 'Portuguese', name: 'Rui', gender: 'male' },
  { id: 'es_female', language: 'Spanish', name: 'Inés', gender: 'female' },
  { id: 'es_male', language: 'Spanish', name: 'Mateo', gender: 'male' },
]

export function voicePreset(id: string) {
  return VOICES.find((preset) => preset.id === id) ?? VOICES[0]
}

/**
 * How much one "slower" or "faster" changes the pace, and how far the pace
 * may go either way.
 */
const PACE_STEP = 1.15
export const SLOWEST_PACE = 0.8
export const FASTEST_PACE = 1.6
const PACE_DECIMALS = 2

/** The voice and pace a conversation's replies are spoken with. */
export interface VoiceChoice {
  voice: string
  speed: number
}

/** What a reply asks of its own voice, as the arguments of the voice tool. */
export interface VoiceChange {
  pace?: 'slower' | 'faster' | 'usual'
  voice?: VoicePreset['gender']
}

const PACES: readonly unknown[] = ['slower', 'faster', 'usual']

/** Reads the arguments of a call of the voice tool, or null when they are not such. */
export function readVoiceChange(args: string): VoiceChange | null {
  let read: unknown
  try {
    read = JSON.parse(args)
  } catch {
    return null
  }
  if (typeof read !== 'object' || read === null) return null
  const { pace, voice } = read as Record<string, unknown>
  const change: VoiceChange = {}
  if (PACES.includes(pace)) change.pace = pace as VoiceChange['pace']
  if (voice === 'male' || voice === 'female') change.voice = voice
  return change.pace || change.voice ? change : null
}

/** The voice and pace after a change: a step slower or faster, the usual pace, the other voice. */
export function changedVoice(
  now: VoiceChoice,
  change: VoiceChange,
): VoiceChoice {
  const paces = {
    slower: now.speed / PACE_STEP,
    faster: now.speed * PACE_STEP,
    usual: VOICE_OUTPUT.speed,
  }
  const speed = change.pace ? paces[change.pace] : now.speed
  const current = voicePreset(now.voice)
  const matching = VOICES.filter(
    (voice) =>
      voice.language === current.language && voice.gender === change.voice,
  )
  const replacement = matching.find((voice) => voice.style === current.style)
  return {
    voice: (replacement ?? matching[0] ?? current).id,
    speed: Number(
      Math.min(FASTEST_PACE, Math.max(SLOWEST_PACE, speed)).toFixed(
        PACE_DECIMALS,
      ),
    ),
  }
}

/** The voice and pace the user last asked for on this device, or the usual ones. */
export function voiceChoice(): VoiceChoice {
  const usual = { voice: VOICE_OUTPUT.voice, speed: VOICE_OUTPUT.speed }
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(VOICE_CHOICE) ?? '')
    if (typeof kept !== 'object' || kept === null) return usual
    const { voice, speed } = kept as Record<string, unknown>
    return typeof voice === 'string' &&
      voicePreset(voice).id === voice &&
      typeof speed === 'number' &&
      speed >= SLOWEST_PACE &&
      speed <= FASTEST_PACE
      ? { voice, speed }
      : usual
  } catch {
    return usual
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
 * The gain replies are played with, behind the voice client's limiter: a
 * phone's loudspeaker is quiet while its microphone is open.
 */
export const VOICE_LOUDNESS = 1.8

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
