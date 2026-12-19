import {
  SESSION_KEY_FORMAT,
  SESSION_KEY_ID,
  sessionKey,
  type AssistantOptions,
} from 'tinfoil-voice'
import { VOICE_REALTIME_PATH, VOICE_SESSION_PARAMETER } from './protocol'
import type { HarnessAPI } from './runtime'
import type { VoiceSession } from './types'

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
