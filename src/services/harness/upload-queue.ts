import { ERROR_ACTIONS } from './protocol'
import { HarnessError } from './sse'

// The harness keeps a few upload slots for all of its callers, so a tab
// sends this many uploads at once and the rest wait their turn.
const UPLOADS_AT_ONCE = 2
// The attempts an upload gets, the first included, while each failure asks
// for it to be sent again.
const UPLOAD_ATTEMPTS = 3
// The wait before sending a failed upload again when the harness names
// none, and the longest wait taken whatever it names.
const UPLOAD_RETRY_MS = 2_000
const UPLOAD_RETRY_MAX_MS = 30_000
const MS_PER_SECOND = 1000

const retryDelay = ({ detail: { retryAfter } }: HarnessError) =>
  retryAfter && retryAfter > 0
    ? Math.min(retryAfter * MS_PER_SECOND, UPLOAD_RETRY_MAX_MS)
    : UPLOAD_RETRY_MS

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

  // Sends an upload once its turn comes. One the harness refused and asks
  // to send again is sent again after the wait it names, up to
  // UPLOAD_ATTEMPTS in all. It gives up its place while it waits, so the
  // uploads behind it go on, and then takes the next one free ahead of the
  // uploads queued after it.
  async send<T>(upload: () => Promise<T>, signal: AbortSignal): Promise<T> {
    const turn = this.turns++
    for (let attempt = 1; ; attempt++) {
      await this.take(turn, signal)
      let delay: number
      try {
        return await upload()
      } catch (cause) {
        if (
          attempt === UPLOAD_ATTEMPTS ||
          !(cause instanceof HarnessError) ||
          cause.detail.action !== ERROR_ACTIONS.retry
        )
          throw cause
        delay = retryDelay(cause)
      } finally {
        this.release()
      }
      await wait(delay, signal)
    }
  }
}
