import {
  AUTH_ACTIVE_USER_ID,
  PROMPT_CACHE_SECRET_PREFIX,
  SETTINGS_CLOUD_SYNC_ENABLED,
} from '@/constants/storage-keys'
import type { HarnessClient } from '@/services/harness/client'
import { ROUTES } from '@/services/harness/protocol'
import { REJOIN_DELAYS_MS } from '@/services/harness/run-controller'
import { activateAPI, HarnessAPI, publish } from '@/services/harness/runtime'
import type { RateLimit, Session, VoiceCatalog } from '@/services/harness/types'
import { workspaceStorageKey } from '@/services/workspaces'
import { act } from '@testing-library/react'
import type { ChatCredits } from '@tinfoil/chat-client/chat-credential'
import type { VerificationReport, VerificationReportJSON } from 'tinfoil'
import { onTestFinished, vi, type Mock } from 'vitest'

// The enclave seals every answer the harness gives, refusals included.
export const SEALED = { 'Ehbp-Response-Nonce': '00'.repeat(32) }

export const KEY = 'Y29udGVudC1rZXk='
// The prompt cache secret this browser already holds for the signed-in
// account, or this tab for a visitor, so a turn's payload can be compared
// whole.
export const CACHE_SECRET = '0123456789abcdef'.repeat(4)

export const testVoiceCatalog: VoiceCatalog = {
  model: 'gpt-oss-120b',
  defaultVoice: 'brook',
  defaultSpeed: 1.1,
  minSpeed: 0.7,
  maxSpeed: 1.7,
  speedStep: 0.05,
  voices: [
    { id: 'lake', language: 'English', name: 'Lake', style: 'Relaxed' },
    { id: 'brook', language: 'English', name: 'Brook', style: 'Bright' },
    { id: 'ciel', language: 'French', name: 'Ciel' },
    { id: 'soleil', language: 'French', name: 'Soleil' },
  ],
}

export const testSession: Session = {
  protocol: { version: 1, minimum: 1 },
  user: { id: '', anonymous: true },
  defaultModel: 'test-model',
  models: [
    {
      id: 'auto',
      label: 'Auto',
      shortLabel: 'Auto',
      compactLabel: 'Auto',
      icon: '',
      description: '',
      badges: [],
      reasoning: null,
      deprecated: false,
      multimodal: true,
      auto: true,
    },
    {
      id: 'test-model',
      label: 'Test model',
      shortLabel: 'Test',
      compactLabel: 'Test',
      icon: '',
      description: '',
      badges: [],
      reasoning: null,
      deprecated: false,
      multimodal: false,
    },
  ],
  auto: {
    default: 'high',
    levels: ['instant', 'low', 'medium', 'high', 'extra', 'max'].map((id) => {
      const label = id[0].toUpperCase() + id.slice(1)
      return { id, label, displayLabel: `Auto · ${label}` }
    }),
  },
  presets: [],
  widgets: [],
  profileDefaults: {},
  rateLimit: { kind: null, maxRequests: 100, remaining: 100 },
  composer: {
    attachments: [
      { accept: ['.png'], maxBytes: 1000, imageMaxSide: 2048 },
      { accept: ['.pdf', '.txt'], maxBytes: 2000 },
    ],
    projectDocuments: [{ accept: ['.pdf', '.md', '.txt'], maxBytes: 500 }],
    pasteAsFileChars: 40,
    dictationMaxSeconds: 30,
    dictationSegmentSeconds: 10,
  },
  features: {
    webSearch: true,
    transcription: true,
    speech: true,
    genUI: true,
    sandbox: true,
    piiCheck: true,
    memory: true,
  },
}

// A verification report as the SDK gives it, for its JSON form and the keys
// its verified facts endorse. The SDK's reports come only from verifying a
// document, so a test stands in for one.
export function fakeReport(
  json: VerificationReportJSON,
  keys: {
    tlsPublicKeyFP?: string
    hpkePublicKey?: string
    hpkePQPublicKey?: string
    cryptoMaterialData?: (id: string, format: string) => string | undefined
  } = {},
): VerificationReport {
  return {
    steps: [],
    metadata: {} as VerificationReport['metadata'],
    verifiedFacts: json.verified_facts ? keys : undefined,
    toJSON: () => json,
  } as unknown as VerificationReport
}

// A verification that endorses `spki` as the enclave's key for voice
// sessions, or none.
export const VOICE_KEY = 'ab'.repeat(32)
export const VOICE_KEY_SPKI = '302a300506032b656e032100' + VOICE_KEY
export const voiceVerification = (spki?: string) =>
  fakeReport(VERIFICATION.toJSON(), {
    cryptoMaterialData: (id, format) =>
      id === 'voice-session' && format === 'https://tinfoil.sh/key/spki/v1'
        ? spki
        : undefined,
  })

// What verifying the fake harness's enclave proves, as the SDK reports it:
// an AMD enclave whose launch measurement is the one its release fixes.
const LAUNCH = 'ab'.repeat(48)
export const VERIFICATION = fakeReport(
  {
    schema_version: 1,
    steps: [
      { layer: 'envelope', status: 'passed' },
      { layer: 'provenance', status: 'passed' },
      { layer: 'quote', status: 'passed' },
      { layer: 'policy', status: 'passed' },
    ],
    verified_facts: {
      config_repo: 'tinfoilsh/confidential-tinfoil-harness',
      code_digest: '33'.repeat(32),
      code_tag: 'v1.0.0',
      code_measurement: { platform: 'sev-snp', launch: LAUNCH },
      enclave_measurement: { platform: 'sev-snp', launch: LAUNCH },
      crypto_material: [],
    },
    metadata: { verified_at: '2026-04-01T09:00:00Z', host: 'harness.example' },
  },
  { tlsPublicKeyFP: '11'.repeat(32), hpkePublicKey: '22'.repeat(32) },
)

// The harness's answer to /v1/keys/migrate-all: the sync service's newly
// started migration job.
export const MIGRATION_STARTED = {
  job_id: 'job-1',
  status: 'running',
  started_at: '2026-04-01T09:00:00Z',
  updated_at: '2026-04-01T09:00:00Z',
  migrated: 0,
  retryable_remaining: 0,
  blocked_unmigrated: 0,
  partial: true,
  scopes: [],
}

export interface FakeClient {
  enclave: string
  verify: Mock
  // Takes a watcher of later verifications, which a test tells of one
  // through `verificationWatchers`.
  watchVerification: Mock
  workspace: string | null
  events: Mock
  post: Mock
  steerResearch: Mock
  upload: Mock
  download: Mock
  stream: Mock
  multipart: Mock
  // Mints the account's chat access again; a test reports the quota the
  // control plane answers with through onRateLimit.
  renewCredential: Mock
  refreshUsage: Mock
  // Accepts the API credits offered and mints the account's chat access
  // again; a test reports what the control plane answers through onCredits.
  acceptCredits: Mock
  // Whether the account lets API credits pay past the hourly limit.
  allowCredits: Mock
  locate: Mock
  // A client of another workspace, which a test scripts.
  forWorkspace: Mock
  // Sends a report of a reply to the control plane, which a test scripts.
  reportReply: Mock
  onRateLimit?: (rateLimit: RateLimit) => void
  onCredits?: (credits: ChatCredits | null) => void
}

// Answers a signed-in client's mint of its chat access as the control plane
// does for a subscriber, so a real HarnessClient never reaches the network.
export function stubChatAccess(key = 'chat-token') {
  const controlplane = vi.fn<typeof fetch>(async () =>
    Response.json({
      key,
      expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
      is_free_tier: false,
    }),
  )
  vi.stubGlobal('fetch', controlplane)
  return controlplane
}

// Fakes timeouts until the test ends, so a run's waits between attempts to
// rejoin it pass when the test says. waitFor settles on a timeout, so the
// test reads the state once the timeouts it awaits have passed.
export function fakeTimeouts() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
}

// Passes every wait a dropped run takes before its attempts to rejoin.
export function passRejoinWaits() {
  const total = REJOIN_DELAYS_MS.reduce((sum, ms) => sum + ms, 0)
  return act(() => vi.advanceTimersByTimeAsync(total))
}

function unexpected(path: string): never {
  throw new Error(`Unexpected harness request: ${path}`)
}

// The client of the harness the last sign-in activated. It answers the
// session, which a finished run refreshes, and rejects every other request
// until the test scripts it.
export let client: FakeClient

type VerificationWatcher = Parameters<HarnessClient['watchVerification']>[0]
// The watchers of later verifications that the page holds.
export const verificationWatchers = new Set<VerificationWatcher>()

// Signs an account in to a fake harness, as HarnessProvider does. The
// account's content key is unlocked unless `locked`; a signed-out visitor
// has none.
export function signIn({
  userId = 'alice',
  cloud = false,
  locked = false,
  session = testSession,
  profile = {},
}: {
  userId?: string | null
  cloud?: boolean
  locked?: boolean
  session?: Session
  profile?: Record<string, unknown>
} = {}) {
  if (userId) {
    localStorage.setItem(AUTH_ACTIVE_USER_ID, userId)
    localStorage.setItem(
      workspaceStorageKey(SETTINGS_CLOUD_SYNC_ENABLED),
      String(cloud),
    )
  }
  ;(userId ? localStorage : sessionStorage).setItem(
    `${workspaceStorageKey(PROMPT_CACHE_SECRET_PREFIX)}:${encodeURIComponent(userId ?? 'anonymous')}`,
    CACHE_SECRET,
  )
  verificationWatchers.clear()
  const fakeClient: FakeClient = {
    enclave: 'harness.example',
    workspace: null,
    verify: vi.fn(async () => VERIFICATION),
    watchVerification: vi.fn((watcher: VerificationWatcher) => {
      verificationWatchers.add(watcher)
      return () => verificationWatchers.delete(watcher)
    }),
    events: vi.fn(async function* (path: string): AsyncGenerator<never> {
      unexpected(path)
    }),
    post: vi.fn(async (path: string) =>
      path === '/v1/session' ? structuredClone(session) : unexpected(path),
    ),
    steerResearch: vi.fn((input: unknown, signal?: AbortSignal) =>
      fakeClient.post(ROUTES.steer, input, signal),
    ),
    upload: vi.fn(async (path: string) => unexpected(path)),
    download: vi.fn(async (path: string) => unexpected(path)),
    stream: vi.fn(async (path: string) => unexpected(path)),
    multipart: vi.fn(async (path: string) => unexpected(path)),
    renewCredential: vi.fn(async () => {}),
    refreshUsage: vi.fn(async () => {}),
    acceptCredits: vi.fn(async () => {}),
    allowCredits: vi.fn(),
    locate: vi.fn(),
    forWorkspace: vi.fn((workspace: string | null) =>
      unexpected(`client of workspace ${workspace}`),
    ),
    reportReply: vi.fn(async () => unexpected('reply report')),
  }
  client = fakeClient
  const api = new HarnessAPI(fakeClient as unknown as HarnessClient, userId)
  const unlocked = !!userId && !locked
  if (unlocked) vi.spyOn(api, 'key').mockReturnValue(KEY)
  activateAPI(api)
  publish({
    session,
    profile,
    keyReady: unlocked || !userId,
    keyLocked: cloud && !unlocked,
    profileReady: true,
  })
  return api
}
