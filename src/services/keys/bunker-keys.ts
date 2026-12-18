import { base64ToUint8Array, uint8ArrayToBase64 } from '@/utils/binary-codec'
import {
  ERROR_CODES,
  invalidResponse,
  ROUTES,
  type HarnessRoute,
} from '../harness/protocol'
import type { RequestOptions } from '../harness/runtime'
import { HarnessError } from '../harness/sse'
import type { BunkerKeys, BunkerStatus } from '../harness/types'

// A chat account's Bunker keys are two random values its client makes once:
// owner seeds the key the harness signs in to the Bunker with, and workspace
// unlocks the Bunker's volume. The harness keeps them sealed on the
// Bunker's record, so every device of the account uses the same ones for as
// long as the Bunker lives. A new Bunker, as after starting fresh, gets new
// ones. This client holds them in memory only, and reads them again from
// the harness each time the content key is unlocked.

const KEY_BYTES = 32

function isKey(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    const bytes = base64ToUint8Array(value)
    const valid = bytes.length === KEY_BYTES
    bytes.fill(0)
    return valid
  } catch {
    return false
  }
}

function isBunkerKeys(value: unknown): value is BunkerKeys {
  if (!value || typeof value !== 'object') return false
  const { owner, workspace } = value as Record<string, unknown>
  return isKey(owner) && isKey(workspace)
}

function randomKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(KEY_BYTES))
  try {
    return uint8ArrayToBase64(bytes)
  } finally {
    bytes.fill(0)
  }
}

export function generateBunkerKeys(): BunkerKeys {
  return { owner: randomKey(), workspace: randomKey() }
}

interface KeyedPoster {
  post<T>(
    path: HarnessRoute,
    input?: object,
    options?: RequestOptions,
  ): Promise<T>
}

interface CurrentResponse {
  bunkerKeys: BunkerKeys | null
}

const isKeyMismatch = (cause: unknown) =>
  cause instanceof HarnessError && cause.code === ERROR_CODES.bunkerKeyMismatch

// How long a turn waits for a check still in flight before it goes without
// the keys: longer for the first check after unlock, as the first `ensure`
// of a new account creates its Bunker. And how long after a failed check the
// next one may run.
export const BUNKER_FIRST_WAIT_MS = 8_000
export const BUNKER_TURN_WAIT_MS = 3_000
export const BUNKER_RETRY_MS = 60_000

// The account's Bunker keys, once the harness has created or started the
// Bunker with them. After the content key is unlocked: the keys the harness
// stores, or else new ones, as no stored keys means no Bunker, are sent to
// `ensure`, which the Bunker's first owner wins. Keys it refuses as not the
// stored ones are dropped for the stored ones, once. Keys the harness has
// not accepted are never used, and a turn is never held up for long by the
// check: it goes without the keys instead.
export class BunkerKeyring {
  private accepted: BunkerKeys | undefined
  private checking: Promise<void> | undefined
  private failedAt: number | undefined
  // Counts resets, so a check begun under another content key keeps nothing.
  private generation = 0

  constructor(
    private readonly api: KeyedPoster,
    private readonly onError: (cause: unknown) => void = () => {},
  ) {}

  private async current(): Promise<BunkerKeys | null> {
    const { bunkerKeys } = await this.api.post<CurrentResponse>(
      ROUTES.bunkerKeysCurrent,
    )
    if (bunkerKeys !== null && !isBunkerKeys(bunkerKeys))
      throw new HarnessError(invalidResponse())
    return bunkerKeys
  }

  private async ensure(keys: BunkerKeys): Promise<BunkerStatus> {
    const { status } = await this.api.post<{ status: BunkerStatus }>(
      ROUTES.bunkerEnsure,
      { bunkerKeys: keys },
    )
    return status
  }

  private async confirm(): Promise<BunkerKeys> {
    // No stored keys means no Bunker: a new one gets new keys.
    let keys = (await this.current()) ?? generateBunkerKeys()
    try {
      await this.ensure(keys)
    } catch (cause) {
      // Another device's keys own the Bunker: adopt the stored ones and ask
      // once more.
      if (!isKeyMismatch(cause)) throw cause
      const stored = await this.current()
      if (!stored) throw cause
      keys = stored
      await this.ensure(keys)
    }
    return { owner: keys.owner, workspace: keys.workspace }
  }

  // Checks the keys with the harness in the background, unless they are
  // accepted, a check is in flight, or one failed less than
  // `BUNKER_RETRY_MS` ago.
  start(): void {
    if (this.accepted || this.checking) return
    if (
      this.failedAt !== undefined &&
      Date.now() - this.failedAt < BUNKER_RETRY_MS
    )
      return
    const generation = this.generation
    const checking = this.confirm().then(
      (keys) => {
        if (generation !== this.generation) return
        this.accepted = keys
        this.failedAt = undefined
      },
      (cause) => {
        if (generation !== this.generation) return
        this.failedAt = Date.now()
        this.onError(cause)
      },
    )
    this.checking = checking
    void checking.finally(() => {
      if (this.checking === checking) this.checking = undefined
    })
  }

  private held(): BunkerKeys | undefined {
    return this.accepted ? { ...this.accepted } : undefined
  }

  // The keys a turn carries: the accepted ones, or those of the check in
  // flight if it ends in time, or none. The first check after unlock may
  // take up to `BUNKER_FIRST_WAIT_MS`, as it may create the Bunker; any
  // other, as the retry a turn starts after a failed check, up to
  // `BUNKER_TURN_WAIT_MS`. Within `BUNKER_RETRY_MS` of a failed check, a turn
  // goes without the keys at once. `cap` shortens any of these waits.
  async keys(cap = Infinity): Promise<BunkerKeys | undefined> {
    const held = this.held()
    if (held) return held
    const first = this.failedAt === undefined
    this.start()
    const checking = this.checking
    if (!checking) return undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      checking,
      new Promise<void>((resolve) => {
        timer = setTimeout(
          resolve,
          Math.min(first ? BUNKER_FIRST_WAIT_MS : BUNKER_TURN_WAIT_MS, cap),
        )
      }),
    ])
    clearTimeout(timer)
    return this.held()
  }

  // The keys the harness stores now, adopted in place of those held, as
  // after it refused the held ones as not the stored ones. None when it
  // stores none, as when the Bunker is gone.
  async refresh(): Promise<BunkerKeys | undefined> {
    const generation = this.generation
    const keys = await this.current()
    if (generation !== this.generation)
      throw new DOMException('The content key changed', 'AbortError')
    this.accepted = keys ?? undefined
    this.failedAt = undefined
    return this.held()
  }

  // The content key changed, as when the account starts fresh: the keys are
  // forgotten and checked again under it.
  reset() {
    this.generation++
    this.accepted = undefined
    this.checking = undefined
    this.failedAt = undefined
  }
}
