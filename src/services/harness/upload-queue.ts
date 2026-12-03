import { ERROR_ACTIONS } from './protocol'
import { HarnessError } from './sse'

// The harness keeps a few upload slots for all of its callers, so a tab
// sends this many uploads at once and the rest wait their turn.
const UPLOADS_AT_ONCE = 2
// The attempts an upload gets, the first included, while each refusal names
// a wait before it is sent again.
const UPLOAD_ATTEMPTS = 3
// The longest wait the queue takes before sending a refused upload again.
// An upload the harness names a longer wait for fails at once, rather than
// being sent again while the harness would still refuse it.
const LONGEST_RETRY_WAIT_MS = 30_000
const MS_PER_SECOND = 1000

// The wait before sending an upload again, when the harness refused it as
// busy: it asks for a retry and names how long to wait. A failure that names
// no wait, as when the file's conversion failed or ran out of time or the
// connection dropped, is unlikely to succeed sent again, and is not.
function retryDelay(cause: unknown): number | undefined {
  if (
    !(cause instanceof HarnessError) ||
    cause.detail.action !== ERROR_ACTIONS.retry
  )
    return undefined
  const { retryAfter } = cause.detail
  if (typeof retryAfter !== 'number' || retryAfter <= 0) return undefined
  const delay = retryAfter * MS_PER_SECOND
  return delay <= LONGEST_RETRY_WAIT_MS ? delay : undefined
}

// Resolves after ms, or rejects with the signal's reason as soon as it
// aborts.
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const abort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, ms)
    signal.addEventListener('abort', abort, { once: true })
  })
}

interface Waiting {
  turn: number
  start: () => void
}

// Sends a tab's uploads UPLOADS_AT_ONCE at a time, in the order they were
// queued. An upload whose signal aborts while it waits leaves the queue
// without being sent.
export class UploadQueue {
  private sending = 0
  private turns = 0
  private readonly waiting: Waiting[] = []

  // Resolves once the upload may be sent, counting it among those being
  // sent. The uploads waiting go in the order they were first queued.
  private take(turn: number, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    if (this.sending < UPLOADS_AT_ONCE) {
      this.sending++
      return Promise.resolve()
    }
    return new Promise((resolve, reject) => {
      const waiting: Waiting = {
        turn,
        start: () => {
          signal.removeEventListener('abort', leave)
          this.sending++
          resolve()
        },
      }
      const leave = () => {
        this.waiting.splice(this.waiting.indexOf(waiting), 1)
        reject(signal.reason)
      }
      const later = this.waiting.findIndex((other) => other.turn > turn)
      this.waiting.splice(later < 0 ? this.waiting.length : later, 0, waiting)
      signal.addEventListener('abort', leave, { once: true })
    })
  }

  private release() {
    this.sending--
    this.waiting.shift()?.start()
  }

  // Sends an upload once its turn comes. One the harness refused as busy is
  // sent again after the wait it names, when that is no longer than
  // LONGEST_RETRY_WAIT_MS, up to UPLOAD_ATTEMPTS in all; any other failure
  // fails it at once. It gives up its place while it waits, so the uploads
  // behind it go on, and then takes the next one free ahead of the uploads
  // queued after it.
  async send<T>(upload: () => Promise<T>, signal: AbortSignal): Promise<T> {
    const turn = this.turns++
    for (let attempt = 1; ; attempt++) {
      await this.take(turn, signal)
      let delay: number | undefined
      try {
        return await upload()
      } catch (cause) {
        delay = retryDelay(cause)
        if (attempt === UPLOAD_ATTEMPTS || delay === undefined) throw cause
      } finally {
        this.release()
      }
      await wait(delay, signal)
    }
  }
}
