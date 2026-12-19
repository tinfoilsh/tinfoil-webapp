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
 * The voice replies are spoken in: the speech model, one of its voices and
 * its pace.
 */
export const VOICE_OUTPUT = {
  model: 'voxtral-tts',
  voice: 'neutral_male',
  speed: 1.2,
} as const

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
