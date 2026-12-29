import { DEFAULT_CONTROLPLANE_URL } from './config'
import { ERROR_ACTIONS, ERROR_CODES } from './protocol'
import { HarnessError } from './sse'
import type { RateLimit, TokenBudget } from './types'
import { isUsageWindow, usageLimit, usageWindows } from './usage-limit'

// Chat access is minted again once it has less than this left, so no request
// carries access about to expire. The chat service keeps a running reply's
// access current itself.
const RENEW_BEFORE_EXPIRY_MS = 5 * 60_000
const MINT_TIMEOUT_MS = 15_000
// A busy, unavailable or suspended answer that names no time to ask again
// is kept this long, so requests do not ask with each one.
const REFUSAL_FALLBACK_MS = 60_000
// A free key the harness refused at the free daily limit is sent until this
// long after, when the control plane is asked again: one that has had the
// account subscribe meanwhile gives a subscriber's access instead.
const FREE_LIMIT_RECHECK_MS = 60_000
// The control plane's answers that decide what an account's access is.
const SUBSCRIPTION_REQUIRED_STATUS = 402
const FORBIDDEN_STATUS = 403
const TOO_MANY_REQUESTS_STATUS = 429
const UNAVAILABLE_STATUS = 503
const SERVER_ERROR_STATUS = 500
const HOURLY_LIMIT_CODE = 'HOURLY_LIMIT_REACHED'
const ACCOUNT_PROVISIONING_CODE = 'ACCOUNT_PROVISIONING'
// The organization whose workspace's chat access is minted.
const ORG_PARAM = 'org_id'
// Allows chat access paid with the workspace owner's API credits at the
// hourly limit. The control plane names the billing of the access it gives.
const BILLING_PARAM = 'billing'
const CREDITS_BILLING = 'credits'
const MS_PER_SECOND = 1000
// The longest wait a timer keeps; one set for longer fires at once.
const MAX_TIMER_MS = 2 ** 31 - 1

// Why the workspace's owner cannot pay for chat with API credits now.
export type CreditsReason =
  'insufficient_credits' | 'spend_limit' | 'inactive' | 'restricted'
const CREDITS_REASONS: ReadonlySet<string> = new Set<CreditsReason>([
  'insufficient_credits',
  'spend_limit',
  'inactive',
  'restricted',
])
// A reason this client does not know reads as API billing that is not active.
const UNKNOWN_CREDITS_REASON: CreditsReason = 'inactive'

// Paying for chat with the workspace owner's API credits past the hourly
// limit, as the control plane last reported it, with the time the limit
// resets in milliseconds. There is none while the workspace's access is
// included, or where the control plane offers no credits.
export type ChatCredits =
  // The owner can pay until the limit resets, once the user agrees to.
  | { mode: 'offered'; until: number; balanceDollars?: number }
  // The owner cannot pay now.
  | { mode: 'unavailable'; reason: CreditsReason }
  // The access held is paid with the owner's credits until the limit resets,
  // or until the time the user agreed to when that comes first.
  | { mode: 'credits'; until: number; balanceDollars?: number }
export type CreditsOffer = Extract<ChatCredits, { mode: 'offered' }>

interface Credential {
  key: string
  expiresAt: number
  kind: 'hourly' | 'free_daily'
  // Access paid with API credits goes with new requests only until the
  // hourly limit it was given at resets, or until the time the user agreed
  // to pay until when that comes first.
  creditsUntil?: number
  // A free key refused at the free daily limit, which lasts until the limit
  // resets, goes with new requests only until then.
  recheckAt?: number
}

type Value = Record<string, unknown>
const obj = (value: unknown): Value =>
  value && typeof value === 'object' ? (value as Value) : {}
const str = (value: unknown) => (typeof value === 'string' ? value : '')
const num = (value: unknown) => (typeof value === 'number' ? value : undefined)

function budget(
  max: unknown,
  used: unknown,
  remaining: unknown,
): TokenBudget | undefined {
  const [m, u, r] = [num(max), num(used), num(remaining)]
  return m && m > 0 && u !== undefined && r !== undefined
    ? { max: m, used: u, remaining: r }
    : undefined
}

// The quota a control plane answer reports, in the form the harness reports
// a free key's. A missing or zero maximum leaves that dimension unlimited.
function rateLimitOf(
  value: unknown,
  kind: 'hourly' | 'free_daily',
  allowAgentPlans = true,
): RateLimit {
  const raw = obj(value)
  const limit: RateLimit = { kind }
  const parsed =
    kind === 'hourly' ? usageWindows(raw, { allowAgentPlans }) : undefined
  if (parsed) Object.assign(limit, parsed)
  const maxRequests = num(raw.max_requests)
  const remaining = num(raw.remaining)
  if (maxRequests && maxRequests > 0 && remaining !== undefined)
    Object.assign(limit, { maxRequests, remaining })
  const input = budget(
    raw.max_input_tokens,
    raw.input_tokens_used,
    raw.input_tokens_remaining,
  )
  const output = budget(
    raw.max_output_tokens,
    raw.output_tokens_used,
    raw.output_tokens_remaining,
  )
  if (input) limit.inputTokens = input
  if (output) limit.outputTokens = output
  if (isUsageWindow(raw.window_hours)) limit.windowHours = raw.window_hours
  if (str(raw.resets_at)) limit.resetsAt = str(raw.resets_at)
  return limit
}

// The owner's prepaid balance a control plane answer reports. An invoiced
// owner has none.
function balanceOf(credits: unknown): { balanceDollars?: number } {
  const balance = num(obj(credits).balance_dollars)
  return balance === undefined ? {} : { balanceDollars: balance }
}

// What a refusal at the hourly limit says of paying with API credits. One
// that says nothing of them comes from a control plane that offers none. An
// offer lasts until the limit resets, so one that names no later reset is
// none.
function creditsAtLimit(value: unknown, resetsAt: string): ChatCredits | null {
  if (!value || typeof value !== 'object') return null
  const credits = value as Value
  if (credits.available === true) {
    const until = Date.parse(resetsAt)
    return until > Date.now()
      ? { mode: 'offered', until, ...balanceOf(credits) }
      : null
  }
  const reason = str(credits.reason)
  return {
    mode: 'unavailable',
    reason: CREDITS_REASONS.has(reason)
      ? (reason as CreditsReason)
      : UNKNOWN_CREDITS_REASON,
  }
}

// The chat access a signed-in account's harness requests carry: a
// subscriber's chat token, or the account's free key. The browser mints it
// from the control plane, as each account's own client, and the harness
// verifies it. An organization's workspace has only the chat token its seat
// gives.
export class ChatCredentialCache {
  private cached?: Credential
  private pending?: Promise<Credential>
  private generation = 0
  // A refusal is kept until it says to ask again, or for a while when it
  // does not, so an account at its hourly cap does not ask with every
  // request.
  private refused?: { error: HarnessError; until: number }
  private readonly lifetime = new AbortController()
  // The chat token the workspace was last given in this page.
  private latest?: string
  // The user lets the owner's API credits pay past the hourly limit, as
  // their account keeps it.
  private creditsAllowed = false
  // The synced switch cannot authorize spending. Only a live offer that
  // this user confirmed can add billing=credits, and only until its reset.
  private confirmedUntil?: number
  // What the control plane last said of paying with API credits, which ends
  // once the hourly limit it was said of resets.
  private credits: ChatCredits | null = null
  private creditsTimer?: ReturnType<typeof setTimeout>

  constructor(
    private readonly onRateLimit: (rateLimit: RateLimit) => void,
    private readonly controlplaneURL = DEFAULT_CONTROLPLANE_URL,
    // The organization whose workspace the access is for, or null for the
    // account's personal workspace.
    private readonly org: string | null = null,
    private readonly onCredits: (
      credits: ChatCredits | null,
    ) => void = () => {},
  ) {}

  async get(
    session: string,
    signal?: AbortSignal,
    refresh = false,
  ): Promise<string> {
    this.lifetime.signal.throwIfAborted()
    signal?.throwIfAborted()
    if (
      !refresh &&
      this.cached &&
      !this.lapsed(this.cached) &&
      this.cached.expiresAt - RENEW_BEFORE_EXPIRY_MS > Date.now()
    )
      return this.cached.key
    if (this.refused && this.refused.until > Date.now()) {
      const held = this.usableAfterFailure(this.refused.error)
      if (held && !refresh) return held
      throw this.refused.error
    }
    const pending = this.pending ?? this.startMint(session)
    let onAbort: (() => void) | undefined
    try {
      if (!signal) return (await pending).key
      const credential = await Promise.race([
        pending,
        new Promise<never>((_, reject) => {
          onAbort = () => reject(signal.reason)
          signal.addEventListener('abort', onAbort, { once: true })
        }),
      ])
      signal.throwIfAborted()
      return credential.key
    } catch (cause) {
      this.lifetime.signal.throwIfAborted()
      signal?.throwIfAborted()
      const held = this.usableAfterFailure(cause)
      if (held && !refresh) return held
      throw cause
    } finally {
      if (onAbort) signal?.removeEventListener('abort', onAbort)
    }
  }

  // The chat access a workspace keeps sending while a new one is refused
  // for anything but its seat, its subscription or its account, as at the
  // hourly cap: the harness takes the workspace's last token, even expired,
  // for all but model work, which the refusal then fails. The personal
  // workspace needs none to be read, so it sends its last token only to
  // show the account subscribes, where the harness asks that.
  heldAfter(cause: unknown, subscriber: boolean): string | undefined {
    if (!this.latest || (!this.org && !subscriber)) return undefined
    if (
      cause instanceof HarnessError &&
      (cause.status === SUBSCRIPTION_REQUIRED_STATUS ||
        cause.status === FORBIDDEN_STATUS)
    )
      return undefined
    return this.latest
  }

  private usableAfterFailure(cause: unknown): string | undefined {
    const transient =
      cause instanceof TypeError ||
      (cause instanceof DOMException && cause.name === 'TimeoutError') ||
      (cause instanceof HarnessError &&
        (cause.status === undefined ||
          cause.status >= SERVER_ERROR_STATUS ||
          cause.code === ERROR_CODES.rateLimited))
    return transient &&
      this.cached &&
      !this.lapsed(this.cached) &&
      this.cached.expiresAt > Date.now()
      ? this.cached.key
      : undefined
  }

  // Access paid with API credits is not sent with new requests once the
  // hourly limit it was given at resets: they go back to included access.
  // A free key refused at its daily limit is not sent once it is due to be
  // checked again.
  private lapsed(credential: Credential) {
    const now = Date.now()
    return (
      (credential.creditsUntil !== undefined &&
        credential.creditsUntil <= now) ||
      (credential.recheckAt !== undefined && credential.recheckAt <= now)
    )
  }

  // Records that the user accepted the control plane's offer of the owner's
  // API credits. Returns whether the offer was still live to accept.
  async consent(
    until: number,
    session: string,
    signal?: AbortSignal,
  ): Promise<boolean> {
    this.lifetime.signal.throwIfAborted()
    signal?.throwIfAborted()
    if (
      this.credits?.mode !== 'offered' ||
      this.credits.until !== until ||
      until <= Date.now()
    )
      return false
    this.allowCredits(true)
    this.invalidatePending()
    this.startMint(session, until)
    await this.get(session, signal, true)
    return true
  }

  // Whether the user lets the owner's API credits pay past the hourly limit.
  // While they do, access is minted with them whenever the limit is reached,
  // without asking; under the limit the control plane gives included access
  // either way.
  allowCredits(allowed: boolean) {
    if (allowed === this.creditsAllowed) return
    this.creditsAllowed = allowed
    if (!allowed) this.confirmedUntil = undefined
    if (!allowed && this.cached?.creditsUntil !== undefined) {
      this.cached = undefined
      this.report(null)
    }
    this.invalidatePending()
  }

  // The owner's API credits can no longer pay, which ends the access they
  // paid for. Access is asked for again with them, which the control plane
  // refuses, saying why, until they can pay again.
  creditsRanOut() {
    this.confirmedUntil = undefined
    if (this.cached?.creditsUntil !== undefined) this.cached = undefined
    this.supersedePending()
    this.report(null)
  }

  // The harness refused the free key at its daily limit. The key lasts until
  // the limit resets, so it is kept, but the control plane is asked again a
  // while later, as an account that subscribes is given a subscriber's access.
  freeLimitReached() {
    if (this.cached?.kind === 'free_daily' && !this.cached.recheckAt)
      this.cached = {
        ...this.cached,
        recheckAt: Date.now() + FREE_LIMIT_RECHECK_MS,
      }
  }

  // Forgets access the harness stopped at the hourly limit, which the
  // control plane no longer renews. A refusal is kept.
  expire() {
    this.cached = undefined
    this.supersedePending()
  }

  private report(credits: ChatCredits | null) {
    clearTimeout(this.creditsTimer)
    this.credits = credits
    this.onCredits(credits)
    if (!credits || credits.mode === 'unavailable') return
    const wait = credits.until - Date.now()
    if (wait <= MAX_TIMER_MS)
      this.creditsTimer = setTimeout(
        () => {
          if (this.credits === credits) this.report(null)
        },
        Math.max(0, wait),
      )
  }

  // A mint in flight was asked before what ended the access, so its answer
  // is not kept, and the next request asks again.
  private supersedePending() {
    this.generation++
    this.pending = undefined
  }

  private invalidatePending() {
    this.supersedePending()
    this.refused = undefined
  }

  renew(session: string, signal?: AbortSignal) {
    this.invalidatePending()
    return this.get(session, signal, true)
  }

  // Forgets the access and any refusal, as when the harness refused the
  // access or the account's subscription changed.
  reset() {
    this.cached = undefined
    this.latest = undefined
    this.invalidatePending()
  }

  dispose() {
    this.lifetime.abort()
    clearTimeout(this.creditsTimer)
    this.reset()
  }

  private request(path: string, session: string) {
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
    return fetch(new URL(path, base), {
      method: 'GET',
      headers: { Authorization: `Bearer ${session}` },
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.any([
        this.lifetime.signal,
        AbortSignal.timeout(MINT_TIMEOUT_MS),
      ]),
    })
  }

  private checkGeneration(generation: number) {
    this.lifetime.signal.throwIfAborted()
    if (generation !== this.generation)
      throw new DOMException('Chat access was superseded', 'AbortError')
  }

  private startMint(session: string, until = this.confirmedUntil) {
    const pending = this.mint(session, this.generation, until).finally(() => {
      if (this.pending === pending) this.pending = undefined
    })
    this.pending = pending
    return pending
  }

  private async mint(
    session: string,
    generation: number,
    until: number | undefined,
  ): Promise<Credential> {
    const params = new URLSearchParams()
    if (this.org) params.set(ORG_PARAM, this.org)
    const confirmed =
      this.creditsAllowed && until !== undefined && until > Date.now()
        ? until
        : undefined
    if (confirmed !== undefined) params.set(BILLING_PARAM, CREDITS_BILLING)
    const query = params.toString()
    let response = await this.request(
      query ? `/api/chat/token?${query}` : '/api/chat/token',
      session,
    )
    this.checkGeneration(generation)
    let kind: 'hourly' | 'free_daily' = 'hourly'
    // A workspace whose seat is gone has no chat access: the free key is the
    // personal workspace's.
    if (this.org && response.status === SUBSCRIPTION_REQUIRED_STATUS) {
      this.cached = this.latest = undefined
      await response.body?.cancel()
      throw new HarnessError(
        {
          code: ERROR_CODES.seatRequired,
          action: ERROR_ACTIONS.stop,
          message: 'Your seat in this organization is no longer active.',
        },
        response.status,
      )
    }
    // Only a missing subscription falls back to the free key: a capped or
    // suspended subscriber must not be downgraded around its limit.
    if (response.status === SUBSCRIPTION_REQUIRED_STATUS) {
      if (this.cached?.kind === 'hourly') this.cached = undefined
      this.latest = undefined
      await response.body?.cancel()
      response = await this.request('/api/keys/chat', session)
      kind = 'free_daily'
    }
    const value = obj(await response.json().catch(() => null))
    this.checkGeneration(generation)
    if (!response.ok) throw this.refuse(response, value)
    const expiresAt = Date.parse(str(value.expires_at))
    if (
      !str(value.key) ||
      !Number.isFinite(expiresAt) ||
      expiresAt <= Date.now()
    )
      throw new HarnessError({
        code: ERROR_CODES.upstreamRefused,
        action: ERROR_ACTIONS.retry,
        message: 'Tinfoil returned invalid chat access. Please try again.',
      })
    this.onRateLimit(
      value.rate_limit
        ? rateLimitOf(value.rate_limit, kind, !this.org)
        : { kind: null },
    )
    // Access billed to the owner's API credits lasts until the hourly limit
    // resets, or the access expires where the control plane names no reset.
    // Any other is included access.
    let creditsUntil: number | undefined
    if (kind === 'hourly' && str(value.billing) === CREDITS_BILLING) {
      const reset = Date.parse(str(obj(value.rate_limit).resets_at))
      if (
        confirmed === undefined ||
        confirmed <= Date.now() ||
        reset <= Date.now()
      ) {
        throw new HarnessError({
          code: ERROR_CODES.upstreamRefused,
          action: ERROR_ACTIONS.retry,
          message:
            'API credit approval is missing or has expired. Check your usage limit again.',
        })
      }
      creditsUntil = Number.isFinite(reset)
        ? Math.min(confirmed, reset)
        : confirmed
    }
    this.confirmedUntil = creditsUntil
    this.refused = undefined
    this.cached = {
      key: str(value.key),
      expiresAt,
      kind,
      ...(creditsUntil === undefined ? {} : { creditsUntil }),
    }
    // Access paid with API credits is never sent in place of access the
    // control plane refuses later: it could pay for work past the reset or
    // once the credits ran out.
    if (kind === 'hourly' && creditsUntil === undefined)
      this.latest = this.cached.key
    this.report(
      creditsUntil === undefined
        ? null
        : { mode: 'credits', until: creditsUntil, ...balanceOf(value.credits) },
    )
    return this.cached
  }

  // The refusal a control plane answer means, kept until it says to retry.
  private refuse(response: Response, value: Value): HarnessError {
    const seconds = Number(response.headers.get('Retry-After'))
    const retryAfter =
      Number.isFinite(seconds) && seconds > 0 ? seconds : undefined
    let error: HarnessError
    let until = retryAfter
      ? Date.now() + retryAfter * MS_PER_SECOND
      : response.status === TOO_MANY_REQUESTS_STATUS ||
          response.status === FORBIDDEN_STATUS ||
          response.status === UNAVAILABLE_STATUS
        ? Date.now() + REFUSAL_FALLBACK_MS
        : 0
    if (
      response.status === TOO_MANY_REQUESTS_STATUS &&
      str(value.code) === HOURLY_LIMIT_CODE
    ) {
      const resetsAt =
        str(value.resets_at) || str(obj(value.rate_limit).resets_at)
      const rateLimit: RateLimit = {
        ...rateLimitOf(value.rate_limit, 'hourly', !this.org),
        maxRequests: 0,
        remaining: 0,
        ...(resetsAt ? { resetsAt } : {}),
      }
      this.onRateLimit(rateLimit)
      this.confirmedUntil = undefined
      this.report(creditsAtLimit(value.credits, resetsAt))
      error = new HarnessError(
        {
          code: ERROR_CODES.quotaExhausted,
          action: ERROR_ACTIONS.wait,
          message: `You have reached your ${usageLimit(rateLimit.windowHours)}.`,
          kind: 'hourly',
          resetsAt,
          retryAfter,
          rateLimit,
        },
        response.status,
      )
      until = Date.parse(resetsAt) || until
    } else if (response.status === TOO_MANY_REQUESTS_STATUS) {
      error = new HarnessError(
        {
          code: ERROR_CODES.rateLimited,
          action: ERROR_ACTIONS.retry,
          message: 'Chat access is busy. Please try again shortly.',
          retryAfter,
        },
        response.status,
      )
    } else if (response.status === FORBIDDEN_STATUS) {
      error = new HarnessError(
        {
          code: ERROR_CODES.upstreamRefused,
          action: ERROR_ACTIONS.stop,
          message: 'This account is suspended.',
        },
        response.status,
      )
    } else if (response.status === UNAVAILABLE_STATUS) {
      error = new HarnessError(
        {
          code: ERROR_CODES.upstreamRefused,
          action: ERROR_ACTIONS.retry,
          message:
            str(value.code) === ACCOUNT_PROVISIONING_CODE
              ? 'Your account is still being set up. Please try again shortly.'
              : 'Chat access is temporarily unavailable. Please try again shortly.',
          retryAfter,
        },
        response.status,
      )
    } else {
      error = new HarnessError(
        {
          code: ERROR_CODES.upstreamRefused,
          action: ERROR_ACTIONS.retry,
          message: 'Unable to obtain chat access. Please try again.',
          status: response.status,
        },
        response.status,
      )
    }
    if (
      response.status === FORBIDDEN_STATUS ||
      error.code === ERROR_CODES.quotaExhausted
    )
      this.cached = undefined
    if (response.status === FORBIDDEN_STATUS) this.latest = undefined
    if (until > Date.now()) this.refused = { error, until }
    return error
  }
}
