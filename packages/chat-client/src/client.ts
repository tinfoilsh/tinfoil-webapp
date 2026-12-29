import {
  EnclaveHTTPClient,
  type OnVerificationAttempt,
  type VerificationAttempt,
  type VerificationReport,
} from 'tinfoil'
import { settleWithAbortSignal } from './abort-signal'
import { AnonymousCredentialCache } from './anonymous-credential'
import { ChatCredentialCache, type ChatCredits } from './chat-credential'
import { DEFAULT_CONTROLPLANE_URL } from './config'
import { logError } from './logging'
import {
  actionOf,
  APP_HEADER,
  ERROR_ACTIONS,
  ERROR_CODES,
  HARNESS_INSTANCE_HEADER,
  INFERENCE_KEY_HEADER,
  invalidResponse,
  LAST_EVENT_ID_HEADER,
  QUOTA_KINDS,
  RESPONSE_NONCE_HEADER,
  ROUTES,
  unanswered,
  unconfirmed,
  unsealedRefusal,
  unverified,
  WORKSPACE_HEADER,
  type HarnessRoute,
  type RunRoute,
} from './protocol'
import {
  REPLY_REPORT_TIMEOUT_MS,
  REPLY_REPORTS_PATH,
  type ReplyReport,
} from './reply-reports'
import { HarnessError, readEvents } from './sse'
import type {
  FollowInput,
  Frame,
  HarnessErrorBody,
  RateLimit,
  Session,
  SteerInput,
  SteerResponse,
  Turn,
} from './types'

// The chat service's enclave is accepted as a release of its repository or
// as a revision of its config registry project, whichever its attestation
// carries.
const harnessTrust = {
  kind: 'eitherPin',
  repo: 'tinfoilsh/confidential-tinfoil-harness',
  project: 'tinfoil/chat-harness',
} as const
// An attestation that has not finished by then is abandoned: the request
// fails, and the next one verifies the enclave again.
const ATTESTATION_TIMEOUT_MS = 20_000
// A request a chat route answers at once is abandoned when no answer has
// arrived by then, so a connection that stalled fails it rather than
// holding it. It also has the time its body takes to send at this many
// bytes a millisecond, as over a slow connection.
export const REQUEST_TIMEOUT_MS = 30_000
// Cleanup can wait for the Bunker to boot, attest and unlock its volume.
export const BUNKER_DELETE_TIMEOUT_MS = 120_000
const SLOW_UPLOAD_BYTES_PER_MS = 32
export type GetToken = (options?: {
  skipCache?: boolean
}) => Promise<string | null>
type Transport = Pick<EnclaveHTTPClient, 'fetch' | 'ensureVerified'>
// Verifies the chat service's enclave and connects to it, telling
// onVerificationAttempt the outcome of every attempt to verify it, this one
// and the ones the connection makes later. The signal ends a verification
// that was abandoned.
export type Connect = (
  signal: AbortSignal,
  onVerificationAttempt: OnVerificationAttempt,
) => Promise<Transport>
export type Verification = VerificationReport

// A follow as this client makes it: the body the protocol names, and the
// last event of the run it applied, which it sends as Last-Event-ID.
export type FollowRequest = FollowInput & { lastEventId?: number }

// What a request says in its headers beyond who is asking, and the chat
// whose run it starts or is about.
interface RouteHeaders {
  instance?: string
  lastEventId?: number
  threadId?: string
}

const threadOf = (input: unknown): string | undefined => {
  if (!input || typeof input !== 'object') return
  const { threadId } = input as { threadId?: unknown }
  return typeof threadId === 'string' ? threadId : undefined
}

// The ticket a request about a voice session names the session by.
const ticketOf = (input: unknown): string | undefined => {
  if (!input || typeof input !== 'object') return
  const { ticket } = input as { ticket?: unknown }
  return typeof ticket === 'string' ? ticket : undefined
}

// The routes about a chat's run or a voice session's runs, which go to the
// instance holding it.
const RUN_ROUTES: ReadonlySet<HarnessRoute> = new Set([
  ROUTES.voiceRuns,
  ROUTES.follow,
  ROUTES.cancel,
  ROUTES.approve,
  ROUTES.steer,
  ROUTES.notify,
  ROUTES.queueSend,
  ROUTES.queueRemove,
  ROUTES.browserResult,
])

// The routes only a subscriber may use. The harness knows one by the chat
// token a request carries, which may have expired.
const SUBSCRIBER_ROUTES: ReadonlySet<HarnessRoute> = new Set([ROUTES.import])

// Non-streaming routes that must answer by a deadline. A search whose index
// is not ready answers so; the harness rebuilds it in the background. The
// Bunker's `ensure` starts it without waiting for it to be ready.
const PROMPT_ROUTES: ReadonlySet<HarnessRoute> = new Set([
  ROUTES.voiceSession,
  ROUTES.voiceRuns,
  ROUTES.remoteImage,
  ROUTES.changes,
  ROUTES.list,
  ROUTES.search,
  ROUTES.get,
  ROUTES.update,
  ROUTES.delete,
  ROUTES.messageDelete,
  ROUTES.messageUpdate,
  ROUTES.messageAnswer,
  ROUTES.steer,
  ROUTES.browserResult,
])

// Sends a request that must be answered by a deadline. One that is not
// fails as unanswered, unless the caller ended it first, even while a step
// that takes no signal, such as reading the account's token, holds it.
async function withDeadline<T>(
  ms: number,
  signal: AbortSignal | undefined,
  send: (signal: AbortSignal) => Promise<T>,
  failure: () => HarnessErrorBody = unanswered,
): Promise<T> {
  const deadline = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      deadline.abort()
      reject(new HarnessError(failure()))
    }, ms)
  })
  try {
    return await Promise.race([
      send(
        signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal,
      ),
      expired,
    ])
  } catch (cause) {
    if (deadline.signal.aborted && !signal?.aborted)
      throw new HarnessError(failure())
    throw cause
  } finally {
    clearTimeout(timer)
  }
}

export class HarnessClient {
  private readonly origin: string
  // The host of the chat service's enclave.
  readonly enclave: string
  private readonly anonymous: AnonymousCredentialCache
  private readonly chat: ChatCredentialCache
  private secure?: Promise<Transport>
  private readonly lifetime = new AbortController()
  // Told the quota the control plane reports as this account's chat access
  // is minted or refused.
  onRateLimit?: (rateLimit: RateLimit) => void
  // Told what the control plane says of paying for chat with the workspace
  // owner's API credits as this account's chat access is minted or refused.
  onCredits?: (credits: ChatCredits | null) => void
  // Told when the organization no longer gives the user a seat in the
  // workspace this client acts in.
  onSeatLost?: () => void
  // The app this client runs in and its version, as name/version
  // (web/1.3.6), which it names to the chat service as it opens a session.
  // Null names nothing.
  app: string | null = null
  // Settles once the chat service's session names the organization workspace
  // this client acts in, which its other requests wait for: a service that
  // did not know the workspace would serve the personal one.
  private confirmation?: Promise<void>
  // The instance holding each chat's latest run, by chat, which requests
  // about the chat's runs are routed to.
  private readonly instances = new Map<string, string>()
  // Who is told the outcome of each attempt to verify the chat service's
  // enclave. The SDK tells the connection's callback, the only way to hear
  // of a first attempt that failed: that connection is never made.
  private readonly watchers = new Set<(attempt: VerificationAttempt) => void>()
  private readonly attempted: OnVerificationAttempt = (_host, attempt) => {
    for (const watcher of this.watchers) watcher(attempt)
  }
  // The free key each signed-out chat's latest turn was sent with, by chat.
  // The harness keeps a signed-out caller's runs under the key, so requests
  // about the chat's runs present it even once another key replaced it, as
  // at the end of the key's day.
  private readonly runKeys = new Map<string, string>()

  dispose() {
    this.lifetime.abort()
    this.anonymous.dispose()
    this.chat.dispose()
  }

  constructor(
    url: string,
    private readonly getToken: GetToken,
    private readonly connect: Connect = (signal, onVerificationAttempt) =>
      EnclaveHTTPClient.create(new URL(url).host, harnessTrust, {
        signal,
        onVerificationAttempt,
      }),
    private readonly controlplaneURL = DEFAULT_CONTROLPLANE_URL,
    // The organization whose workspace the requests act in, or null for the
    // account's personal workspace.
    readonly workspace: string | null = null,
  ) {
    this.anonymous = new AnonymousCredentialCache(controlplaneURL)
    this.chat = new ChatCredentialCache(
      (limit) => this.onRateLimit?.(limit),
      controlplaneURL,
      workspace,
      (credits) => this.onCredits?.(credits),
    )
    const parsed = new URL(url)
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      parsed.pathname !== '/' ||
      parsed.search ||
      parsed.hash
    ) {
      throw new HarnessError({
        code: ERROR_CODES.configuration,
        action: ERROR_ACTIONS.stop,
        message: 'Configure an HTTPS origin for the chat service.',
      })
    }
    this.origin = parsed.origin
    this.enclave = parsed.host
  }

  // The attested connection to the chat service, which exists once its
  // enclave is verified. One that could not be made is forgotten, so the
  // next request verifies the enclave again.
  private connection(): Promise<Transport> {
    this.lifetime.signal.throwIfAborted()
    if (this.secure) return this.secure
    const secure = withDeadline(
      ATTESTATION_TIMEOUT_MS,
      this.lifetime.signal,
      (signal) => this.connect(signal, this.attempted),
      unverified,
    )
    this.secure = secure
    secure.catch(() => {
      if (this.secure === secure) this.secure = undefined
    })
    return secure
  }

  // The connection once the verification of its enclave is valid, and what
  // that verification proved. One that has expired is made again.
  private async attested() {
    const secure = await this.connection()
    const verification = await withDeadline(
      ATTESTATION_TIMEOUT_MS,
      this.lifetime.signal,
      (signal) => secure.ensureVerified({ signal }),
      unverified,
    )
    return { secure, verification }
  }

  async verify(): Promise<Verification> {
    return (await this.attested()).verification
  }

  // A client of the same chat service acting in another of the account's
  // workspaces, as to read that workspace's key registry. It shares this
  // client's verified connection, which is the enclave's, not a
  // workspace's. The caller disposes of it.
  forWorkspace(workspace: string | null): HarnessClient {
    const client = new HarnessClient(
      this.origin,
      this.getToken,
      () => this.connection(),
      this.controlplaneURL,
      workspace,
    )
    client.app = this.app
    return client
  }

  // Tells the watcher the outcome of every later attempt to verify the chat
  // service's enclave, as when a request verifies it again and it fails.
  // Returns a function that stops telling it.
  watchVerification(watcher: (attempt: VerificationAttempt) => void) {
    this.watchers.add(watcher)
    return () => {
      this.watchers.delete(watcher)
    }
  }

  // Mints the account's chat access again, as when its subscription changed
  // or its hourly cap may have lifted.
  async renewCredential(signal?: AbortSignal) {
    const token = await this.getToken()
    if (!token) return
    await this.chat.renew(token, signal).catch((cause) => {
      this.noticeSeatLoss(cause)
      throw cause
    })
  }

  // Pays for chat with the workspace owner's API credits past the hourly
  // limit from now on, as the user accepted the control plane's offer, and
  // mints the account's chat access again. Returns whether the offer was
  // still live, which only then is accepted.
  async acceptCredits(until: number, signal?: AbortSignal): Promise<boolean> {
    const token = await this.getToken()
    signal?.throwIfAborted()
    if (!token) return false
    try {
      if (await this.chat.consent(until, token, signal)) return true
      await this.chat.renew(token, signal)
      return false
    } catch (cause) {
      this.noticeSeatLoss(cause)
      throw cause
    }
  }

  // Whether the user lets the workspace owner's API credits pay past the
  // hourly limit, as their account keeps it.
  allowCredits(allowed: boolean) {
    this.chat.allowCredits(allowed)
  }

  // Sends a report of a reply to the control plane, as the account or,
  // signed out, with the free key its chats use. A refused session is
  // renewed and a refused key replaced once; the report keeps its id, so the
  // control plane stores it once. Only a 204 means the report was stored:
  // any other answer, a 404 from a control plane without the route too,
  // fails it.
  async reportReply(report: ReplyReport, signal?: AbortSignal) {
    signal = signal
      ? AbortSignal.any([signal, this.lifetime.signal])
      : this.lifetime.signal
    const base = new URL(this.controlplaneURL)
    if (
      base.protocol !== 'https:' ||
      base.username ||
      base.password ||
      base.pathname !== '/' ||
      base.search ||
      base.hash
    )
      throw new HarnessError({
        code: ERROR_CODES.configuration,
        action: ERROR_ACTIONS.stop,
        message: 'Configure an HTTPS origin for the controlplane.',
      })
    let token = await this.getToken()
    const anonymous = !token
    const freeKey = async () => {
      const key = await this.anonymous.get(signal)
      // The provider's getter rejects calls after an account change.
      if (await this.getToken())
        throw new DOMException('Account changed', 'AbortError')
      return key
    }
    if (anonymous) token = await freeKey()
    const body = JSON.stringify(report)
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted()
      let response: Response
      try {
        response = await fetch(new URL(REPLY_REPORTS_PATH, base), {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body,
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'error',
          signal: AbortSignal.any([
            signal,
            AbortSignal.timeout(REPLY_REPORT_TIMEOUT_MS),
          ]),
        })
      } catch (cause) {
        if (signal.aborted) throw cause
        throw new HarnessError({
          code: ERROR_CODES.connection,
          action: ERROR_ACTIONS.retry,
          message: 'The report could not reach Tinfoil.',
        })
      }
      if (response.status === 204) return
      if (response.status === 401 && attempt === 0) {
        if (anonymous) {
          this.anonymous.reject(token!)
          token = await freeKey()
          continue
        }
        token = await this.getToken({ skipCache: true })
        if (token) continue
      }
      throw new HarnessError(
        response.status === 429
          ? {
              code: ERROR_CODES.rateLimited,
              action: ERROR_ACTIONS.wait,
              message: 'Too many reports were sent recently.',
            }
          : response.status === 401
            ? {
                code: ERROR_CODES.unauthenticated,
                action: ERROR_ACTIONS.reauthenticate,
                message: 'Sign in again to continue.',
              }
            : {
                code: ERROR_CODES.upstreamRefused,
                action: ERROR_ACTIONS.retry,
                message: 'Tinfoil refused the report.',
              },
        response.status,
      )
    }
  }

  // A quota the harness stopped at leaves access the control plane no longer
  // renews, so the control plane is asked what it gives now: at the hourly
  // limit, it may offer API credits. Credits that ran out end the access
  // they paid for. A free key refused at its daily limit is checked again a
  // while later, which gives an account that has subscribed meanwhile a
  // subscriber's access.
  private noticeQuota({ code, kind }: Pick<HarnessErrorBody, 'code' | 'kind'>) {
    if (code !== ERROR_CODES.quotaExhausted) return
    if (kind === QUOTA_KINDS.freeDaily) {
      this.chat.freeLimitReached()
      return
    }
    if (kind === QUOTA_KINDS.credits) this.chat.creditsRanOut()
    else if (kind === QUOTA_KINDS.hourly) this.chat.expire()
    else return
    void this.refreshUsage()
  }

  // A refill needs a fresh count even if the token still works. Join a
  // mint already in flight so opening the menu cannot interrupt a send.
  async refreshUsage() {
    await this.getToken()
      .then(
        (token) => token && this.chat.get(token, this.lifetime.signal, true),
      )
      .catch((cause) => {
        this.noticeSeatLoss(cause)
        // A refusal reaches the caller as the quota and credits it reports.
        if (
          cause instanceof HarnessError ||
          (cause instanceof DOMException && cause.name === 'AbortError')
        )
          return
        logError('Unable to refresh chat usage', cause)
      })
  }

  private noticeSeatLoss(cause: unknown) {
    if (
      this.workspace &&
      cause instanceof HarnessError &&
      cause.code === ERROR_CODES.seatRequired
    )
      this.onSeatLost?.()
  }

  private confirmWorkspace(): Promise<void> {
    if (!this.confirmation) {
      const confirmation = this.post(
        ROUTES.session,
        {},
        this.lifetime.signal,
      ).then(() => {})
      this.confirmation = confirmation
      confirmation.catch(() => {
        if (this.confirmation === confirmation) this.confirmation = undefined
      })
    }
    return this.confirmation
  }

  // Confirms the session the chat service answered serves this client's
  // workspace: its organization's, or for the personal workspace none. In
  // an organization's workspace, one that names another fails every later
  // request.
  private confirm(session: Session) {
    const org = session?.user?.org ?? null
    if (org === this.workspace) {
      if (this.workspace) this.confirmation = Promise.resolve()
      return
    }
    const refusal = new HarnessError({
      code: ERROR_CODES.workspaceUnconfirmed,
      action: ERROR_ACTIONS.stop,
      message: this.workspace
        ? "The chat service did not open your organization's workspace."
        : 'The chat service did not open your personal workspace.',
    })
    if (this.workspace) {
      this.confirmation = Promise.reject(refusal)
      this.confirmation.catch(() => {})
    }
    throw refusal
  }

  private async request(
    path: HarnessRoute,
    body: string | FormData,
    signal?: AbortSignal,
    { instance, lastEventId, threadId }: RouteHeaders = {},
  ): Promise<Response> {
    signal = signal
      ? AbortSignal.any([signal, this.lifetime.signal])
      : this.lifetime.signal
    if (!/^\/v1\/(?:[a-z-]+\/)*[a-z-]+$/.test(path)) {
      throw new HarnessError({
        code: ERROR_CODES.badRequest,
        action: ERROR_ACTIONS.stop,
        message: 'Invalid chat service path.',
      })
    }
    signal?.throwIfAborted()
    if (this.workspace && path !== ROUTES.session)
      await settleWithAbortSignal(this.confirmWorkspace(), signal)
    const { secure } = await this.attested()
    signal.throwIfAborted()
    let token = await this.getToken()
    const anonymous = !token
    // An organization's workspace serves only its signed-in member.
    if (anonymous && this.workspace)
      throw new HarnessError(
        {
          code: ERROR_CODES.unauthenticated,
          action: ERROR_ACTIONS.reauthenticate,
          message: 'Sign in again to continue.',
        },
        401,
      )
    if (anonymous) {
      token =
        (threadId && RUN_ROUTES.has(path) && this.runKeys.get(threadId)) ||
        (await this.anonymous.get(signal))
      // The provider's getter rejects calls after an account change.
      if (await this.getToken())
        throw new DOMException('Account changed', 'AbortError')
    }
    // A signed-in request carries the account's chat access. A request that
    // needs none still goes when the control plane refused it, as at an
    // hourly cap; one that needs it fails with that refusal.
    let credential: string | undefined
    let refusal: unknown
    const mint = async () => {
      credential = refusal = undefined
      try {
        credential = await this.chat.get(token!, signal)
      } catch (cause) {
        if (signal?.aborted) throw cause
        refusal = cause
        credential = this.chat.heldAfter(cause, SUBSCRIBER_ROUTES.has(path))
      }
    }
    if (!anonymous) await mint()
    for (let attempt = 0; attempt < 2; attempt++) {
      signal?.throwIfAborted()
      // A request in an organization's workspace is not sent without the
      // workspace's chat access.
      if (this.workspace && !credential) {
        this.noticeSeatLoss(refusal)
        throw refusal
      }
      const headers = new Headers()
      if (typeof navigator !== 'undefined') {
        const locales = navigator.languages?.length
          ? navigator.languages
          : [navigator.language]
        headers.set('Accept-Language', locales.join(','))
      }
      if (typeof body === 'string')
        headers.set('Content-Type', 'application/json')
      if (token) headers.set('Authorization', `Bearer ${token}`)
      if (credential) headers.set(INFERENCE_KEY_HEADER, credential)
      if (this.workspace) headers.set(WORKSPACE_HEADER, this.workspace)
      if (instance) headers.set(HARNESS_INSTANCE_HEADER, instance)
      if (this.app && path === ROUTES.session) headers.set(APP_HEADER, this.app)
      if (lastEventId !== undefined)
        headers.set(LAST_EVENT_ID_HEADER, String(lastEventId))
      const response = await secure.fetch(this.origin + path, {
        method: 'POST',
        headers,
        body,
        signal,
        redirect: 'error',
        cache: 'no-store',
        credentials: 'omit',
      })
      if (response.ok) {
        if (anonymous && threadId && path === ROUTES.turn)
          this.runKeys.set(threadId, token!)
        return response
      }
      if (!response.headers.has(RESPONSE_NONCE_HEADER))
        throw new HarnessError(unsealedRefusal())
      // A refusal without the harness's error envelope, or one that names
      // no action, is not one the protocol allows.
      let detail = invalidResponse()
      const value: unknown = await response.json().catch(() => null)
      if (
        value &&
        typeof value === 'object' &&
        'error' in value &&
        value.error &&
        typeof value.error === 'object' &&
        'code' in value.error &&
        typeof value.error.code === 'string' &&
        'message' in value.error &&
        typeof value.error.message === 'string' &&
        'action' in value.error &&
        typeof value.error.action === 'string'
      )
        detail = {
          ...(value.error as HarnessErrorBody),
          action: actionOf(value.error.action),
        }
      if (detail.code === ERROR_CODES.seatRequired && this.workspace)
        this.onSeatLost?.()
      if (!anonymous) this.noticeQuota(detail)
      const needsCredential = detail.code === ERROR_CODES.credentialRequired
      if (
        detail.action === ERROR_ACTIONS.reauthenticate &&
        token &&
        attempt === 0
      ) {
        if (anonymous) {
          this.anonymous.reject(token)
          token = await this.anonymous.get(signal)
          if (await this.getToken())
            throw new DOMException('Account changed', 'AbortError')
        } else {
          token = await this.getToken({ skipCache: true })
          // Access the harness refused is minted again; a refusal the
          // control plane gave is kept until it says to retry.
          if (token) {
            if (credential && needsCredential && !refusal) this.chat.reset()
            await mint()
          }
        }
        if (!token)
          throw new HarnessError(
            {
              code: ERROR_CODES.unauthenticated,
              action: ERROR_ACTIONS.reauthenticate,
              message: 'Sign in again to continue.',
            },
            401,
          )
        continue
      }
      // A request the harness refused for want of chat access, or of the
      // subscription a chat token shows, fails with the control plane's
      // refusal of that access.
      if (
        (needsCredential || detail.code === ERROR_CODES.subscriptionRequired) &&
        refusal
      )
        throw refusal
      // Refused again with what the account just renewed: it is signed in.
      if (detail.action === ERROR_ACTIONS.reauthenticate && !anonymous)
        throw new HarnessError(unconfirmed())
      throw new HarnessError(detail, response.status)
    }
    throw new HarnessError(
      {
        code: ERROR_CODES.unauthenticated,
        action: ERROR_ACTIONS.reauthenticate,
        message: 'Sign in again to continue.',
      },
      401,
    )
  }

  async post<T>(
    path: HarnessRoute,
    input: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const body = JSON.stringify(input)
    const send = async (signal?: AbortSignal) => {
      const response = await this.request(path, body, signal, {
        instance: this.instanceFor(path, input),
        threadId: threadOf(input),
      })
      try {
        const result = (await response.json()) as T
        if (path === ROUTES.session) this.confirm(result as Session)
        return result
      } catch (cause) {
        // An answer that is not JSON is not one the protocol allows. One that
        // stopped arriving is a lost connection, and fails as it is.
        if (cause instanceof SyntaxError)
          throw new HarnessError(invalidResponse(), response.status)
        throw cause
      }
    }
    // The harness cleans up every stored chat, even before the session
    // advertises Bunker support. Unflagged bulk requests have no deadline.
    const bunkerDelete =
      typeof input === 'object' &&
      input !== null &&
      ((path === ROUTES.delete &&
        !('local' in input && input.local === true)) ||
        (path === ROUTES.deleteAll &&
          'bunker' in input &&
          input.bunker === true))
    return bunkerDelete || PROMPT_ROUTES.has(path)
      ? withDeadline(
          (bunkerDelete ? BUNKER_DELETE_TIMEOUT_MS : REQUEST_TIMEOUT_MS) +
            Math.floor(
              new TextEncoder().encode(body).byteLength /
                SLOW_UPLOAD_BYTES_PER_MS,
            ),
          signal,
          send,
        )
      : send(signal)
  }
  // Sends a live steering instruction to an active deep research run on the
  // instance holding it.
  steerResearch(
    input: SteerInput,
    signal?: AbortSignal,
  ): Promise<SteerResponse> {
    return this.post<SteerResponse>(ROUTES.steer, input, signal)
  }
  // Routes requests about a chat's run to the instance a hint names, for a
  // run this client did not see start, and requests about a voice session,
  // which name it by its ticket, to the instance that holds the session.
  locate(named: string, instance: string) {
    this.instances.set(named, instance)
  }
  // The instance a request about a chat's run goes to, once the chat's run
  // named it, or a request about a voice session's runs.
  private instanceFor(path: HarnessRoute, input: unknown): string | undefined {
    const named = threadOf(input) ?? ticketOf(input)
    return RUN_ROUTES.has(path) && named ? this.instances.get(named) : undefined
  }
  async upload<T>(
    path: HarnessRoute,
    file: File,
    fields: Record<string, string>,
    signal?: AbortSignal,
    original?: File,
  ): Promise<T> {
    const form = new FormData()
    for (const [name, value] of Object.entries(fields)) form.set(name, value)
    form.set('file', file)
    if (original) form.set('original', original)
    return (await this.request(path, form, signal)).json() as Promise<T>
  }
  async download(
    path: HarnessRoute,
    input: unknown,
    signal?: AbortSignal,
  ): Promise<Blob> {
    return (await this.request(path, JSON.stringify(input), signal)).blob()
  }
  // A multipart request whose response body the caller reads as it arrives,
  // such as an archive.
  async multipart(
    path: HarnessRoute,
    form: FormData,
    signal?: AbortSignal,
  ): Promise<Response> {
    return this.request(path, form, signal)
  }
  // A response whose body the caller reads as it arrives, such as read-aloud
  // audio. Aborting the signal ends the body; the caller cancels it when it
  // stops reading early.
  async stream(
    path: HarnessRoute,
    input: unknown,
    signal?: AbortSignal,
  ): Promise<Response> {
    return this.request(path, JSON.stringify(input), signal)
  }
  // A run's events. Following a run replays it from its first frame.
  async *events(
    path: RunRoute,
    input: Turn | FollowRequest,
    signal?: AbortSignal,
  ): AsyncGenerator<Frame> {
    let body: Turn | FollowInput = input
    let lastEventId: number | undefined
    if ('lastEventId' in input) ({ lastEventId, ...body } = input)
    const response = await this.request(path, JSON.stringify(body), signal, {
      instance: this.instanceFor(path, input),
      lastEventId,
      threadId: threadOf(input),
    })
    if (
      !response.headers
        .get('Content-Type')
        ?.toLowerCase()
        .startsWith('text/event-stream') ||
      !response.body
    ) {
      throw new HarnessError({
        code: ERROR_CODES.invalidStream,
        action: ERROR_ACTIONS.stop,
        message: 'The chat service did not return an event stream.',
      })
    }
    for await (const frame of readEvents(response.body)) {
      if (frame.event.type === 'RUN_STARTED')
        this.instances.set(frame.event.threadId, frame.event.instance)
      if (
        frame.event.type === 'RUN_ERROR' &&
        frame.event.code === ERROR_CODES.seatRequired &&
        this.workspace
      )
        this.onSeatLost?.()
      if (frame.event.type === 'RUN_ERROR') this.noticeQuota(frame.event)
      yield frame
    }
  }
}
