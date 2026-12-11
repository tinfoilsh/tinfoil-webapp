import { BYTES_PER_MB } from '@tinfoil/chat-client/format-file-size'

export const HARNESS_URL =
  import.meta.env.WXT_HARNESS_URL || 'https://chat-api.tinfoil.sh'
export const CONTROLPLANE_URL =
  import.meta.env.WXT_CONTROLPLANE_URL || 'https://api.tinfoil.sh'
export const CLERK_PUBLISHABLE_KEY =
  import.meta.env.WXT_CLERK_PUBLISHABLE_KEY || ''
export const CLERK_FRONTEND_API = import.meta.env.WXT_CLERK_FRONTEND_API || ''
const WEBAPP_URL = import.meta.env.WXT_WEBAPP_URL || 'https://chat.tinfoil.sh'
export const WEB_SIGN_IN_URL = new URL('/signin', WEBAPP_URL).href
// The website's offer of Premium, which lifts the free daily limit.
export const WEB_UPGRADE_URL = new URL('/chat?upgrade=premium', WEBAPP_URL).href
export const PANEL_PORT = 'tinfoil-panel'
export const PANEL_PATH = 'sidepanel.html'
// Names, in the address of a panel a task opens beside a tab it brings
// forward, the chat the panel opens on: the task's.
export const PANEL_CHAT_PARAM = 'chat'
export const VERIFICATION_CENTER_URL = 'https://verification-center.tinfoil.sh'
export const TOKEN_TIMEOUT_MS = 30_000
export const PANEL_HEARTBEAT_MS = 20_000
// The waits before the panel connects again to a worker whose connections
// keep closing soon after they are made.
export const PANEL_RECONNECT_DELAYS_MS = [0, 500, 2_000, 5_000]
// How long a connection lasts for the worker behind it to count as running.
export const PANEL_SETTLED_MS = 10_000
export const DEFAULT_MODEL = 'auto'
// The waits before a task connects again to a run it lost its connection
// to. They last about as long as the chat service waits for the browser: a
// run left longer than that has ended.
export const RECONNECT_DELAYS_MS = [
  0, 1_000, 2_000, 4_000, 8_000, 15_000, 30_000, 60_000, 60_000, 60_000,
]
export const MAX_PROMPT_CHARS = 30_000
// The longest recording the panel hands the worker to transcribe, in the
// base64 it travels as: several times what a stretch of dictation comes to.
export const MAX_RECORDING_CHARS = 12_000_000
// The largest file the panel hands the worker to upload, in the base64 it
// travels as: that of the largest file the chat service takes, 33 MiB, with
// room to spare.
export const MAX_UPLOAD_CHARS = 48_000_000
export const MAX_DOCUMENT_CHARS = 50 * BYTES_PER_MB
export const MAX_FILE_NAME_CHARS = 255
export const MAX_MESSAGE_ATTACHMENTS = 10
// The longest id of a message or a tool call the panel names to the worker.
export const MAX_IDENTIFIER_CHARS = 200
// The most questions a questions card asks and options one of them offers,
// and the longest id of either, as the chat service declares the card.
export const MAX_QUESTIONS = 50
export const MAX_QUESTION_OPTIONS = 20
export const MAX_QUESTION_ID_CHARS = 64

export function randomSecret(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}
