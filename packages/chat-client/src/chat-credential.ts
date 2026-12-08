import { DEFAULT_CONTROLPLANE_URL } from './config'
import { ERROR_ACTIONS, ERROR_CODES } from './protocol'
import { HarnessError } from './sse'
import type { RateLimit, TokenBudget } from './types'
import { USAGE_LIMIT_WINDOW } from './usage-limit'

// Chat access is minted again once it has less than this left, so no request
// carries access about to expire. The chat service keeps a running reply's
// access current itself.
const RENEW_BEFORE_EXPIRY_MS = 5 * 60_000
const MINT_TIMEOUT_MS = 15_000
// A busy, unavailable or suspended answer that names no time to ask again
// is kept this long, so requests do not ask with each one.
const REFUSAL_FALLBACK_MS = 60_000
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
const MS_PER_SECOND = 1000

interface Credential {
  key: string
  expiresAt: number
  kind: 'hourly' | 'free_daily'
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
function rateLimitOf(value: unknown, kind: 'hourly' | 'free_daily'): RateLimit {
  const raw = obj(value)
  const limit: RateLimit = { kind }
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
  if (str(raw.resets_at)) limit.resetsAt = str(raw.resets_at)
  return limit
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

  constructor(
    private readonly onRateLimit: (rateLimit: RateLimit) => void,
    private readonly controlplaneURL = DEFAULT_CONTROLPLANE_URL,
    // The organization whose workspace the access is for, or null for the
    // account's personal workspace.
    private readonly org: string | null = null,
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
      this.cached.expiresAt - RENEW_BEFORE_EXPIRY_MS > Date.now()
    )
      return this.cached.key
    if (this.refused && this.refused.until > Date.now()) {
      const held = this.usableAfterFailure(this.refused.error)
      if (held && !refresh) return held
      throw this.refused.error
    }
    if (!this.pending) {
      const pending = this.mint(session, this.generation).finally(() => {
        if (this.pending === pending) this.pending = undefined
      })
      this.pending = pending
    }
    const pending = this.pending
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
    return transient && this.cached && this.cached.expiresAt > Date.now()
      ? this.cached.key
      : undefined
  }

  private invalidatePending() {
    this.generation++
    this.pending = undefined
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

  private async mint(session: string, generation: number): Promise<Credential> {
    let response = await this.request(
      this.org
        ? `/api/chat/token?${new URLSearchParams({ [ORG_PARAM]: this.org })}`
        : '/api/chat/token',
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
      value.rate_limit ? rateLimitOf(value.rate_limit, kind) : { kind: null },
    )
    this.refused = undefined
    this.cached = { key: str(value.key), expiresAt, kind }
    if (kind === 'hourly') this.latest = this.cached.key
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
        ...rateLimitOf(value.rate_limit, 'hourly'),
        maxRequests: 0,
        remaining: 0,
        ...(resetsAt ? { resetsAt } : {}),
      }
      this.onRateLimit(rateLimit)
      error = new HarnessError(
        {
          code: ERROR_CODES.quotaExhausted,
          action: ERROR_ACTIONS.wait,
          message:
            str(value.error) ||
            `You have reached your ${USAGE_LIMIT_WINDOW} usage limit.`,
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
