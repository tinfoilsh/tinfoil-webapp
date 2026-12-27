import {
  AUTH_ACTIVE_USER_ID,
  SECRET_PASSKEY_BACKED_UP,
  SETTINGS_CLOUD_SYNC_ENABLED,
  USER_PREFS_LOCAL_PROFILE,
  USER_PREFS_LOCAL_PROFILE_UPGRADED,
  USER_PREFS_PENDING_PROFILE_MERGE,
} from '@/constants/storage-keys'
import { encryptionService } from '@/services/encryption/encryption-service'
import { deriveTinfoilKeyIdHex } from '@/services/keys/tinfoil-key-id'
import { workspaceStorageKey } from '@/services/workspaces'
import {
  CLOUD_SYNC_SETTING_CHANGED_EVENT,
  isCloudSyncEnabled,
} from '@/utils/cloud-sync-settings'
import { logError } from '@/utils/error-handling'
import type { ChatCredits } from '@tinfoil/chat-client/chat-credential'
import type { ReplyReport } from '@tinfoil/chat-client/reply-reports'
import { usageWindows } from '@tinfoil/chat-client/usage-limit'
import { clearChatListCache } from './chat-list-cache'
import { HarnessClient } from './client'
import {
  clearCloudProfileCache,
  readCloudProfileCache,
  writeCloudProfileCache,
} from './cloud-profile-cache'
import { prepareUpload } from './composer'
import type { KeyCurrentResponse } from './keys'
import {
  clearLocalProfileChanges,
  loadLocalProfile,
  localProfileChanges,
  saveLocalProfile,
} from './local-profile'
import {
  isPromptCacheSecret,
  PROMPT_CACHE_SECRET_FIELD,
  promptCacheSecret,
} from './prompt-cache-secret'
import {
  BUNKER_FEATURE,
  BUNKER_MANAGED_KEYS_FEATURE,
  ERROR_ACTIONS,
  ERROR_CODES,
  PROMPT_CACHE_SECRET_FEATURE,
  ROUTES,
  type HarnessRoute,
} from './protocol'
import { HarnessError } from './sse'
import { createStore } from './store'
import type {
  Json,
  PresetUpdate,
  PromptEdits,
  RateLimit,
  Session,
  SteerInput,
  SteerResponse,
  TokenBudget,
} from './types'
import { UploadQueue } from './upload-queue'

export type Profile = Record<string, any>

// A saved prompt with the members an update names set, and a null setting
// cleared.
function updatedPreset(preset: Profile, update: PresetUpdate): Profile {
  const next: Profile = { ...preset }
  for (const [key, value] of Object.entries(update)) {
    if (value === null) delete next[key]
    else if (value !== undefined) next[key] = value
  }
  return next
}

// The fields prompt edits change, as the harness applies them to the profile
// it stores: a saved prompt replaces the one with its id where it stands, an
// update sets the members it names on a prompt still stored, and a deleted
// one is no longer a favorite or the default.
function applyPromptEdits(profile: Profile, edits: PromptEdits): Profile {
  const {
    savePromptPresets: saved = [],
    updatePromptPresets: updated = [],
    deletePromptPresetIds: deleted = [],
    addFavoritePromptPresetIds: favored = [],
    removeFavoritePromptPresetIds: unfavored = [],
  } = edits
  const patch: Profile = {}
  if (saved.length || updated.length || deleted.length) {
    const presets: Profile[] = [...(profile.customPromptPresets ?? [])]
    for (const preset of saved) {
      const index = presets.findIndex((kept) => kept.id === preset.id)
      if (index >= 0) presets[index] = preset
      else presets.push(preset)
    }
    for (const update of updated) {
      const index = presets.findIndex((kept) => kept.id === update.id)
      if (index >= 0) presets[index] = updatedPreset(presets[index], update)
    }
    patch.customPromptPresets = presets.filter(
      (preset) => !deleted.includes(preset.id),
    )
  }
  if (deleted.length || favored.length || unfavored.length) {
    const favorites = (
      (profile.favoritePromptPresetIds ?? []) as string[]
    ).filter((id) => !deleted.includes(id) && !unfavored.includes(id))
    for (const id of favored)
      if (!favorites.includes(id) && !deleted.includes(id)) favorites.push(id)
    patch.favoritePromptPresetIds = favorites
  }
  if (deleted.includes(profile.defaultPromptPresetId))
    patch.defaultPromptPresetId = ''
  return patch
}
type View = {
  chatRevision?: string
  projectRevision?: string
  // Absent while the harness keeps no connectors.
  connectorRevision?: string
  session?: Session
  profile: Profile
  error?: string
  // The content key is unlocked for the harness's stored chats. A signed-out
  // visitor needs no key.
  keyReady: boolean
  keyLocked: boolean
  // The harness stores this account's chats and settings. Without cloud
  // sync, and for a signed-out visitor, both stay in the browser.
  cloud: boolean
  // The settings of the current storage mode have loaded.
  profileReady: boolean
  // The account's quota as the session and its runs last reported it.
  rateLimit?: RateLimit
  // Paying for chat with API credits past the hourly limit, as the control
  // plane last reported it.
  credits?: ChatCredits
}

const CHANGE_POLL_MS = 20_000
// How often an open page asks whether the account's key was replaced.
const KEY_CHECK_MS = 5 * 60_000
// What the key registry records of a key that a start fresh registered.
const START_FRESH_ORIGIN = 'start_fresh'
// The kinds of quota this client shows.
const RATE_LIMIT_KINDS: ReadonlySet<unknown> = new Set(['free_daily', 'hourly'])
export const showsRateLimit = (rateLimit: RateLimit | undefined) =>
  RATE_LIMIT_KINDS.has(rateLimit?.kind)
interface ChangeTokens {
  chats: string
  profile: string
  projects: string
  connectors?: string
}
// When this browser last read what the harness stores of the account's
// chats, and whether its latest attempt failed. Kept apart from the view,
// which most of the page renders from, so the regular checks redraw only what
// shows it.
export interface CloudSyncStatus {
  lastSyncedAt: number | null
  failing: boolean
}
const UNSYNCED: CloudSyncStatus = { lastSyncedAt: null, failing: false }
const empty: View = {
  profile: {},
  keyReady: false,
  keyLocked: false,
  profileReady: false,
  cloud: false,
}
let view: View = empty
const listeners = new Set<() => void>()
let active: HarnessAPI | undefined
export const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export const getView = () => view
export const getServerView = () => empty
export function publish(patch: Partial<View>) {
  view = { ...view, ...patch }
  for (const listener of listeners) listener()
}

export interface RequestOptions {
  signal?: AbortSignal
  // The route reads no content key, as for the session, the account's key
  // and chats on this device. It outlives a change of the content key.
  keyless?: boolean
}

// The uploads that take one of the harness's upload slots, which wait their
// turn in this tab's queue. Transcriptions go at once.
const QUEUED_UPLOADS: ReadonlySet<HarnessRoute> = new Set([
  ROUTES.attachmentUpload,
  ROUTES.projectDocumentUpload,
])

const BUNKER_DELETIONS: ReadonlySet<HarnessRoute> = new Set([
  ROUTES.delete,
  ROUTES.deleteAll,
])
// How many times a deletion is sent again while the Bunker starts, and the
// wait between, unless the harness names one.
const BUNKER_STARTING_RETRIES = 5
const BUNKER_STARTING_WAIT_MS = 1_000
const MS_PER_SECOND = 1_000

// Waits, or less if the signal ends first.
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done, { once: true })
  })
}

// A deletion the Bunker kept from happening, as the user is told of it: the
// chats are as they were, so it is a refusal, to be tried again later.
function notDeleted(path: HarnessRoute, cause: HarnessError): HarnessError {
  return new HarnessError({
    code: cause.code,
    action: ERROR_ACTIONS.retry,
    message:
      path === ROUTES.delete
        ? 'This chat could not be deleted right now. Try again in a moment.'
        : 'The chats could not be deleted right now. Try again in a moment.',
  })
}

const isBunkerRefusal = (cause: unknown): cause is HarnessError =>
  cause instanceof HarnessError &&
  (cause.code === ERROR_CODES.bunkerStarting ||
    cause.code === ERROR_CODES.bunkerUnavailable ||
    cause.code === ERROR_CODES.bunkerKeyMismatch)

export class HarnessAPI {
  readonly lifetime = new AbortController()
  private contentLifetime = new AbortController()
  private readonly uploads = new UploadQueue()
  private profileVersion = 0
  private profileWrites: Promise<unknown> = Promise.resolve()
  private profileSource: 'cloud' | 'local' | null = null
  // The profile as last stored, and the changes still being saved, which the
  // view shows over it in the order they were made.
  private storedProfile: Profile = {}
  private unsavedProfile: Profile[] = []
  private changeTokens: ChangeTokens | undefined
  private keyCheckedAt = 0
  private keyCheck: Promise<boolean> | undefined
  readonly syncStatus = createStore<CloudSyncStatus>(UNSYNCED)

  reportSynced() {
    if (this.lifetime.signal.aborted) return
    this.syncStatus.set({ lastSyncedAt: Date.now(), failing: false })
  }
  // The harness could not be reached. The last time it was stays shown.
  reportSyncFailed() {
    if (this.lifetime.signal.aborted) return
    this.syncStatus.update((status) =>
      status.failing ? status : { ...status, failing: true },
    )
  }

  private showProfile(stored: Profile, fields: Partial<View> = {}) {
    this.storedProfile = stored
    publish({
      ...fields,
      profile: Object.assign({}, stored, ...this.unsavedProfile),
    })
  }

  watchChanges() {
    let pending = false
    const check = async () => {
      if (
        pending ||
        !this.cloud ||
        !view.keyReady ||
        document.visibilityState === 'hidden'
      )
        return
      pending = true
      try {
        const tokens = await this.post<ChangeTokens>(
          ROUTES.changes,
          {},
          { keyless: true },
        )
        if (!this.cloud) return
        if (Date.now() - this.keyCheckedAt >= KEY_CHECK_MS) {
          if (await this.retireReplacedKey()) return
          this.keyCheckedAt = Date.now()
          if (!this.cloud) return
        }
        if (tokens.profile !== this.changeTokens?.profile) {
          await this.profileWrites.catch(() => {})
          await this.refreshProfile({ background: true })
        }
        this.lifetime.signal.throwIfAborted()
        if (!this.cloud) return
        this.changeTokens = tokens
        if (
          tokens.chats !== view.chatRevision ||
          tokens.projects !== view.projectRevision ||
          tokens.connectors !== view.connectorRevision
        ) {
          publish({
            chatRevision: tokens.chats,
            projectRevision: tokens.projects,
            connectorRevision: tokens.connectors,
          })
        }
        this.reportSynced()
      } catch (cause) {
        if (!this.lifetime.signal.aborted) {
          logError('Failed to refresh remote changes', cause, {
            component: 'HarnessAPI',
            action: 'watchChanges',
          })
          this.reportSyncFailed()
        }
      } finally {
        pending = false
      }
    }
    const refresh = () => {
      void check()
    }
    const timer = window.setInterval(refresh, CHANGE_POLL_MS)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }
  // Whether a start fresh on another device replaced the key held here, which
  // is then retired, with what was cached of the chats and settings it opened.
  // The harness serves an account with nothing stored to any key, so the key
  // is asked about rather than waiting for a refusal. Chats kept only on this
  // device stay.
  retireReplacedKey(): Promise<boolean> {
    this.keyCheck ??= this.checkReplacedKey().finally(() => {
      this.keyCheck = undefined
    })
    return this.keyCheck
  }
  private async checkReplacedKey(): Promise<boolean> {
    const held = encryptionService.getKey()
    const bytes = encryptionService.getCurrentKeyBytes()
    if (!this.userId || !held || !bytes) return false
    const keyId = await deriveTinfoilKeyIdHex(bytes)
    bytes.fill(0)
    const current = await this.post<KeyCurrentResponse>(
      ROUTES.keysCurrent,
      {},
      { keyless: true },
    )
    if (
      !current.key_id ||
      current.key_id === keyId ||
      current.created_via !== START_FRESH_ORIGIN ||
      localStorage.getItem(AUTH_ACTIVE_USER_ID) !== this.userId ||
      encryptionService.getKey() !== held
    )
      return false
    // Retiring the key shows the settings kept on this device again, so the
    // cached ones go first.
    clearCloudProfileCache(this.userId)
    clearChatListCache(this.userId)
    if (!encryptionService.retireHeldKeys(held)) return false
    localStorage.removeItem(workspaceStorageKey(SECRET_PASSKEY_BACKED_UP))
    return true
  }
  invalidateKey() {
    this.changeTokens = undefined
    this.syncStatus.set(UNSYNCED)
    this.contentLifetime.abort()
    this.contentLifetime = new AbortController()
    this.profileVersion++
    this.showProfile(this.keptProfile(), {
      keyReady: false,
      keyLocked: false,
      profileReady: false,
    })
  }
  // The storage mode, which only a change of the cloud sync setting moves.
  private cloudSync = isCloudSyncEnabled()
  get cloud() {
    return !!this.userId && this.cloudSync
  }
  // The cloud profile this device kept, shown until the harness's loads and
  // while the key is refused.
  keptProfile(): Profile {
    return this.cloud ? readCloudProfileCache(this.userId) : {}
  }
  constructor(
    readonly client: HarnessClient,
    readonly userId: string | null,
  ) {
    // A successful mint can explicitly clear the previous quota. A keyless
    // harness report carries no such authority.
    client.onRateLimit = (rateLimit) => {
      if (active === this && !this.lifetime.signal.aborted)
        publish({ rateLimit })
    }
    client.onCredits = (credits) => {
      if (active === this && !this.lifetime.signal.aborted)
        publish({ credits: credits ?? undefined })
    }
  }
  key() {
    this.lifetime.signal.throwIfAborted()
    if (!this.userId) return undefined
    if (localStorage.getItem(AUTH_ACTIVE_USER_ID) !== this.userId)
      throw new HarnessError({
        code: ERROR_CODES.keyRequired,
        action: ERROR_ACTIONS.retry,
        message: 'Wait for your account to finish unlocking.',
      })
    const bytes = encryptionService.getCurrentKeyBytes()
    if (!bytes)
      throw new HarnessError({
        code: ERROR_CODES.keyRequired,
        action: ERROR_ACTIONS.unlock,
        message: 'Unlock your encryption key in Settings to continue.',
      })
    try {
      return btoa(String.fromCharCode(...bytes))
    } finally {
      bytes.fill(0)
    }
  }
  // The content key a request carries, unless the route reads none.
  private keyed(keyless: boolean): Record<string, string> {
    const key = keyless ? undefined : this.key()
    return key ? { key } : {}
  }
  // Whether this account's stored chats may work in its Bunker: only with
  // cloud sync, and while the session offers it. Otherwise nothing of the
  // Bunker is made, kept or sent.
  get bunkerEnabled(): boolean {
    return (
      this.cloud &&
      view.session?.features[BUNKER_FEATURE] === true &&
      view.session?.features[BUNKER_MANAGED_KEYS_FEATURE] === true
    )
  }
  // The secret a turn scopes its prompt cache with: the one in the profile
  // the harness stores for the account, which its other devices send too,
  // while that profile is the one shown, and otherwise this browser's own.
  cacheSecret(): string | undefined {
    const shared =
      this.profileSource === 'cloud' && view.profileReady
        ? view.profile[PROMPT_CACHE_SECRET_FIELD]
        : undefined
    return isPromptCacheSecret(shared) ? shared : promptCacheSecret(this.userId)
  }
  async post<T>(
    path: HarnessRoute,
    input: object = {},
    { signal, keyless = false }: RequestOptions = {},
  ): Promise<T> {
    const requestSignal = this.signal({ signal, keyless })
    const key = this.keyed(keyless)
    const call =
      key.key && BUNKER_DELETIONS.has(path) && this.bunkerEnabled
        ? this.deleteWithBunker<T>(path, { ...key, ...input }, requestSignal)
        : this.client.post<T>(path, { ...key, ...input }, requestSignal)
    const result = await call.catch(async (cause) => {
      if (
        !keyless &&
        cause instanceof HarnessError &&
        cause.code === ERROR_CODES.keyMismatch
      )
        await this.retireReplacedKey().catch((failure) =>
          logError('Failed to check for a replaced key', failure, {
            component: 'HarnessAPI',
            action: 'retireReplacedKey',
          }),
        )
      throw cause
    })
    requestSignal.throwIfAborted()
    return result
  }
  private async deleteWithBunker<T>(
    path: HarnessRoute,
    input: object,
    signal: AbortSignal,
  ): Promise<T> {
    const body = { ...input, bunker: true }
    let starting = 0
    for (;;) {
      signal.throwIfAborted()
      try {
        const result = await this.client.post<T>(path, body, signal)
        signal.throwIfAborted()
        return result
      } catch (cause) {
        if (!isBunkerRefusal(cause)) throw cause
        if (
          cause.code === ERROR_CODES.bunkerStarting &&
          starting < BUNKER_STARTING_RETRIES
        ) {
          starting++
          await wait(
            cause.detail.retryAfter !== undefined
              ? cause.detail.retryAfter * MS_PER_SECOND
              : BUNKER_STARTING_WAIT_MS,
            signal,
          )
          continue
        }
        throw notDeleted(path, cause)
      }
    }
  }
  // Ends with this API, and with the content key unless the request reads
  // none.
  signal({ signal, keyless = false }: RequestOptions = {}) {
    return AbortSignal.any([
      this.lifetime.signal,
      ...(keyless ? [] : [this.contentLifetime.signal]),
      ...(signal ? [signal] : []),
    ])
  }
  async upload<T>(
    path: HarnessRoute,
    file: File,
    fields: Record<string, string> = {},
    { signal, keyless = false }: RequestOptions = {},
  ): Promise<T> {
    const key = this.keyed(keyless)
    const requestSignal = this.signal({ signal, keyless })
    const groups =
      path === ROUTES.attachmentUpload
        ? view.session?.composer.attachments
        : path === ROUTES.projectDocumentUpload
          ? view.session?.composer.projectDocuments
          : undefined
    const picked = file
    if (groups) file = await prepareUpload(file, groups)
    const original =
      key.key && view.session?.features.imageOriginals && file !== picked
        ? picked
        : undefined
    requestSignal.throwIfAborted()
    const send = () =>
      this.client.upload<T>(
        path,
        file,
        { ...key, ...fields },
        requestSignal,
        ...(original ? [original] : []),
      )
    const result = await (QUEUED_UPLOADS.has(path)
      ? this.uploads.send(send, requestSignal)
      : send())
    requestSignal.throwIfAborted()
    return result
  }
  // A request whose response body streams, such as speech.
  async stream(
    path: HarnessRoute,
    input: object,
    { signal, keyless = false }: RequestOptions = {},
  ): Promise<Response> {
    const requestSignal = this.signal({ signal, keyless })
    const response = await this.client.stream(
      path,
      { ...this.keyed(keyless), ...input },
      requestSignal,
    )
    requestSignal.throwIfAborted()
    return response
  }
  // A multipart request whose response body streams. Its parts carry the
  // content key themselves when the route reads one.
  async multipart(
    path: HarnessRoute,
    form: FormData,
    { signal, keyless = false }: RequestOptions = {},
  ): Promise<Response> {
    const requestSignal = this.signal({ signal, keyless })
    const response = await this.client.multipart(path, form, requestSignal)
    requestSignal.throwIfAborted()
    return response
  }
  async download(
    path: HarnessRoute,
    input: object = {},
    { signal, keyless = false }: RequestOptions = {},
  ) {
    const requestSignal = this.signal({ signal, keyless })
    const result = await this.client.download(
      path,
      { ...this.keyed(keyless), ...input },
      requestSignal,
    )
    requestSignal.throwIfAborted()
    return result
  }

  // Shows the quota a session, a run, a refusal or the account's chat access
  // reported, for this account only. The harness reports none for a
  // subscriber, whose quota came with its chat access. A quota of a kind this
  // client does not know replaces the one shown with none, except the hourly
  // budget the chat access reported, which the account's runs still spend.
  reportRateLimit(rateLimit: RateLimit | undefined) {
    if (active !== this || this.lifetime.signal.aborted || !rateLimit?.kind)
      return
    if (usageWindows(view.rateLimit)) return
    const known = showsRateLimit(rateLimit)
    if (!known && view.rateLimit?.kind === 'hourly') return
    const shown = known ? rateLimit : undefined
    if (JSON.stringify(shown) !== JSON.stringify(view.rateLimit))
      publish({ rateLimit: shown })
  }

  // A run's spend comes off the hourly budget the account's chat access
  // reported, until the access is minted again with the control plane's
  // count.
  reportUsage(usage: Json | undefined) {
    const limit = view.rateLimit
    if (active !== this || limit?.kind !== 'hourly' || !usage) return
    if (usageWindows(limit)) return
    const spend = (budget: TokenBudget | undefined, tokens: unknown) =>
      budget && typeof tokens === 'number' && tokens > 0
        ? {
            max: budget.max,
            used: budget.used + tokens,
            remaining: Math.max(0, budget.remaining - tokens),
          }
        : budget
    const tokens = usage as Record<string, unknown>
    publish({
      rateLimit: {
        ...limit,
        inputTokens: spend(limit.inputTokens, tokens.prompt_tokens),
        outputTokens: spend(limit.outputTokens, tokens.completion_tokens),
      },
    })
  }

  // Pays for chat with the workspace owner's API credits past the hourly
  // limit from now on, as the user accepted the control plane's offer.
  acceptCredits() {
    return this.client.acceptCredits(this.lifetime.signal)
  }

  // Sends a report of a reply as this API's account, or signed out. It ends
  // with this API, so it is never sent once the account has changed.
  reportReply(report: ReplyReport) {
    return this.client.reportReply(report, this.lifetime.signal)
  }

  async steerResearch(
    input: SteerInput,
    { signal, keyless = false }: RequestOptions = {},
  ): Promise<SteerResponse> {
    const requestSignal = this.signal({ signal, keyless })
    const result = await this.client.steerResearch(
      { ...this.keyed(keyless), ...input },
      requestSignal,
    )
    requestSignal.throwIfAborted()
    return result
  }

  async refresh({ credentials = false }: { credentials?: boolean } = {}) {
    // A refusal reaches the view as the quota it reports, and the requests
    // that need chat access.
    if (credentials)
      await this.client.renewCredential(this.lifetime.signal).catch((cause) => {
        this.lifetime.signal.throwIfAborted()
        logError('Failed to renew chat access', cause, {
          component: 'HarnessAPI',
          action: 'refresh',
        })
      })
    const session = await this.post<Session>(
      ROUTES.session,
      {},
      {
        keyless: true,
      },
    )
    publish({ session, error: undefined })
    this.reportRateLimit(session.rateLimit)
    await this.refreshProfile()
    return session
  }
  // The harness upgrades a local profile from what older clients stored,
  // once. A profile changed while it was upgraded is upgraded on a later
  // load.
  private async upgradeLocalProfile(profile: Profile, version: number) {
    if (
      localStorage.getItem(
        workspaceStorageKey(USER_PREFS_LOCAL_PROFILE_UPGRADED),
      ) === 'true'
    )
      return
    if (Object.keys(profile).length) {
      const sent = JSON.stringify(profile)
      const upgraded = await this.post<{ profile: Profile }>(
        ROUTES.profileUpgrade,
        { profile },
        { keyless: true },
      )
      if (JSON.stringify(loadLocalProfile()) !== sent) return
      const saved = saveLocalProfile(upgraded.profile, true)
      if (version === this.profileVersion) this.showProfile(saved)
    }
    localStorage.setItem(
      workspaceStorageKey(USER_PREFS_LOCAL_PROFILE_UPGRADED),
      'true',
    )
  }
  // An account whose stored profile holds no prompt cache secret is given
  // this browser's, where the harness keeps one, for its other devices to
  // read. Turns send that secret meanwhile, so nothing waits for the save,
  // and one that fails shows nothing: the next read of the profile saves it
  // again.
  private sharePromptCacheSecret(stored: Profile) {
    if (
      view.session?.features[PROMPT_CACHE_SECRET_FEATURE] !== true ||
      isPromptCacheSecret(stored[PROMPT_CACHE_SECRET_FIELD])
    )
      return
    const secret = promptCacheSecret(this.userId)
    if (!secret) return
    void this.saveProfile({ [PROMPT_CACHE_SECRET_FIELD]: secret }).catch(
      (cause) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        logError('Failed to save the prompt cache secret', cause, {
          component: 'HarnessAPI',
          action: 'sharePromptCacheSecret',
        })
      },
    )
  }
  async refreshProfile({ background = false }: { background?: boolean } = {}) {
    const version = ++this.profileVersion
    if (!this.cloud) {
      this.profileSource = 'local'
      const profile = loadLocalProfile()
      this.showProfile(profile, {
        keyReady: !this.userId,
        keyLocked: false,
        profileReady: true,
        error: undefined,
      })
      await this.upgradeLocalProfile(profile, version).catch(reportHarnessError)
      return
    }
    if (!background) publish({ keyLocked: false, error: undefined })
    try {
      const local =
        localStorage.getItem(
          workspaceStorageKey(USER_PREFS_PENDING_PROFILE_MERGE),
        ) === this.userId
          ? loadLocalProfile()
          : undefined
      const profile = local
        ? await this.post<Profile>(ROUTES.profileMerge, {
            profile: local,
            changedFields: localProfileChanges(),
          })
        : await this.post<Profile>(ROUTES.profileGet)
      if (version === this.profileVersion) {
        if (local) {
          clearLocalProfileChanges()
          localStorage.removeItem(
            workspaceStorageKey(USER_PREFS_PENDING_PROFILE_MERGE),
          )
        }
        this.profileSource = 'cloud'
        this.showProfile(profile, {
          keyReady: true,
          keyLocked: false,
          profileReady: true,
          error: undefined,
        })
        writeCloudProfileCache(this.userId, profile)
        this.sharePromptCacheSecret(profile)
      }
    } catch (cause) {
      this.lifetime.signal.throwIfAborted()
      if (version !== this.profileVersion) return
      if (background) throw cause
      this.showProfile(this.keptProfile(), {
        keyReady: false,
        keyLocked:
          cause instanceof HarnessError &&
          (cause.code === ERROR_CODES.keyRequired ||
            cause.code === ERROR_CODES.keyMismatch),
        profileReady: false,
        error:
          cause instanceof Error
            ? cause.message
            : 'Unable to unlock your chats.',
      })
    }
  }
  // Cloud sync was turned on or off. Turning it off keeps the settings the
  // harness held, as the previous client kept synced settings on the device.
  async storageModeChanged() {
    for (;;) {
      const writes = this.profileWrites
      await writes.catch(() => {})
      if (writes === this.profileWrites) break
    }
    this.lifetime.signal.throwIfAborted()
    this.changeTokens = undefined
    if (!this.cloud && this.userId && isCloudSyncEnabled()) {
      try {
        localStorage.setItem(
          workspaceStorageKey(USER_PREFS_PENDING_PROFILE_MERGE),
          this.userId,
        )
      } catch (cause) {
        localStorage.setItem(
          workspaceStorageKey(SETTINGS_CLOUD_SYNC_ENABLED),
          'false',
        )
        throw cause
      }
    }
    this.cloudSync = isCloudSyncEnabled()
    publish({ cloud: this.cloud })
    if (!this.cloud && this.profileSource === 'cloud' && view.profileReady) {
      saveLocalProfile(view.profile, true)
      clearLocalProfileChanges()
      localStorage.setItem(
        workspaceStorageKey(USER_PREFS_LOCAL_PROFILE_UPGRADED),
        'true',
      )
    }
    if (!this.cloud) {
      localStorage.removeItem(
        workspaceStorageKey(USER_PREFS_PENDING_PROFILE_MERGE),
      )
      clearCloudProfileCache(this.userId)
    }
    this.invalidateKey()
    return this.refreshProfile()
  }
  updateProfile(
    change: Profile | ((current: Profile) => Profile),
  ): Promise<Profile> {
    return this.saveProfile(change)
  }
  // Saved prompts and favorites change by id on the profile as the harness
  // stores it, so a list this device read before another changed it, or
  // before the profile loaded, never replaces the stored one.
  editPrompts(edits: PromptEdits): Promise<Profile> {
    const change = (current: Profile) => applyPromptEdits(current, edits)
    if (!this.cloud) return this.saveProfile(change)
    const features = view.session?.features
    const { updatePromptPresets: updated = [], ...rest } = edits
    if (
      features?.promptPresetEdits === true &&
      (features.promptPresetUpdates || !updated.length)
    )
      return this.saveProfile(change, edits)
    // A harness without updates takes each changed prompt whole, which only
    // the loaded profile holds.
    if (features?.promptPresetEdits === true && view.profileReady) {
      const presets: Profile[] = change(view.profile).customPromptPresets ?? []
      return this.saveProfile(change, {
        ...rest,
        savePromptPresets: [
          ...(rest.savePromptPresets ?? []),
          ...presets.filter((preset) =>
            updated.some((update) => update.id === preset.id),
          ),
        ] as PromptEdits['savePromptPresets'],
      })
    }
    // A harness without edits takes whole lists, which only the loaded
    // profile holds.
    if (!view.profileReady)
      return Promise.reject(
        new HarnessError({
          code: ERROR_CODES.profileLoading,
          action: ERROR_ACTIONS.wait,
          message: 'Wait for your settings to load, then try again.',
        }),
      )
    return this.saveProfile(change)
  }
  // A change shows at once. Once saved the view shows the profile the
  // harness stored under any later changes still being saved; a refused
  // change is taken back. The harness is sent the change's fields, or the
  // prompt edits that make it.
  private saveProfile(
    change: Profile | ((current: Profile) => Profile),
    edits?: PromptEdits,
  ): Promise<Profile> {
    const cloud = this.cloud
    const signal = this.signal({ keyless: !cloud })
    const shown = typeof change === 'function' ? change(view.profile) : change
    if (!signal.aborted) {
      if (!this.unsavedProfile.length) this.storedProfile = view.profile
      this.unsavedProfile.push(shown)
      this.showProfile(this.storedProfile)
    }
    const settle = () => {
      this.unsavedProfile = this.unsavedProfile.filter(
        (unsaved) => unsaved !== shown,
      )
    }
    const update = this.profileWrites
      .catch(() => {})
      .then(async () => {
        signal.throwIfAborted()
        const version = ++this.profileVersion
        const patch =
          typeof change === 'function' ? change(this.storedProfile) : change
        const profile = cloud
          ? await this.post<Profile>(ROUTES.profileUpdate, edits ?? { patch }, {
              signal,
            })
          : saveLocalProfile(patch)
        signal.throwIfAborted()
        settle()
        // A profile read since this change began answers for it later.
        this.showProfile(
          version === this.profileVersion
            ? profile
            : { ...this.storedProfile, ...patch },
        )
        if (cloud) writeCloudProfileCache(this.userId, this.storedProfile)
        return profile
      })
      .catch((cause) => {
        settle()
        if (!this.lifetime.signal.aborted) this.showProfile(this.storedProfile)
        throw cause
      })
    this.profileWrites = update
    return update
  }
}
// The active API follows the cloud sync setting, in this tab and others,
// and the settings another tab saves on the device.
function followStorage(api: HarnessAPI) {
  const modeChanged = () => {
    void api.storageModeChanged().catch(reportHarnessError)
  }
  const storageChanged = (event: StorageEvent) => {
    if (event.key === workspaceStorageKey(SETTINGS_CLOUD_SYNC_ENABLED))
      modeChanged()
    else if (
      event.key === workspaceStorageKey(USER_PREFS_LOCAL_PROFILE) &&
      !api.cloud
    )
      void api.refreshProfile().catch(reportHarnessError)
  }
  window.addEventListener(CLOUD_SYNC_SETTING_CHANGED_EVENT, modeChanged)
  window.addEventListener('storage', storageChanged)
  return () => {
    window.removeEventListener(CLOUD_SYNC_SETTING_CHANGED_EVENT, modeChanged)
    window.removeEventListener('storage', storageChanged)
  }
}
let unfollow: (() => void) | undefined

function deactivate() {
  active?.lifetime.abort()
  active?.client.dispose?.()
  unfollow?.()
  unfollow = undefined
  active = undefined
  view = empty
}

export function activateAPI(api: HarnessAPI) {
  deactivate()
  active = api
  unfollow = followStorage(api)
  publish({ cloud: api.cloud, profile: api.keptProfile() })
  return () => {
    api.lifetime.abort()
    api.client.dispose?.()
    if (active === api) {
      deactivate()
      publish({})
    }
  }
}
export function activeHarnessAPI(): HarnessAPI | undefined {
  return active
}
export function harnessAPI(): HarnessAPI {
  if (!active)
    throw new HarnessError({
      code: ERROR_CODES.unauthenticated,
      action: ERROR_ACTIONS.retry,
      message: 'Wait for your session to load.',
    })
  return active
}
export function reportHarnessError(error: unknown) {
  if (error instanceof DOMException && error.name === 'AbortError') return
  publish({
    error:
      error instanceof Error
        ? error.message
        : 'The chat service could not complete the request.',
  })
}

export function resetHarnessAPI() {
  deactivate()
  publish({})
}
