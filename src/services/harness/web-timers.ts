import { createStore, type Store } from '@tinfoil/chat-client/store'
import {
  nextTimerFireAt,
  type ScheduledTimer,
} from '@tinfoil/chat-client/timers'

// Cap any single setTimeout below the 32-bit signed int limit.
const MAX_TIMEOUT_MS = 2_147_483_647

export type TimerFireHandler = (
  threadId: string,
  timer: ScheduledTimer,
) => boolean | void

export class WebTimerManager {
  readonly active: Store<Readonly<Record<string, ScheduledTimer>>> =
    createStore({})
  private readonly handles = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly onFire: TimerFireHandler
  private readonly onOffline: () => void
  private readonly onVisible: () => void
  private disposed = false

  constructor(onFire: TimerFireHandler) {
    this.onFire = onFire
    this.onOffline = () => {
      this.clearAll()
    }
    this.onVisible = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        this.flushDue()
      }
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('offline', this.onOffline)
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisible)
    }
  }

  get(threadId: string): ScheduledTimer | undefined {
    return this.active.get()[threadId]
  }

  set(threadId: string, timer: ScheduledTimer): void {
    if (this.disposed) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.cancel(threadId)
      return
    }
    this.clearHandle(threadId)
    this.active.set({ ...this.active.get(), [threadId]: timer })
    this.arm(threadId, timer)
  }

  cancel(threadId: string): void {
    this.clearHandle(threadId)
    const current = this.active.get()
    if (!(threadId in current)) return
    const next = { ...current }
    delete next[threadId]
    this.active.set(next)
  }

  clearAll(): void {
    for (const handle of this.handles.values()) clearTimeout(handle)
    this.handles.clear()
    if (Object.keys(this.active.get()).length > 0) {
      this.active.set({})
    }
  }

  dispose(): void {
    this.disposed = true
    this.clearAll()
    if (typeof window !== 'undefined') {
      window.removeEventListener('offline', this.onOffline)
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisible)
    }
  }

  private clearHandle(threadId: string): void {
    const existing = this.handles.get(threadId)
    if (existing !== undefined) {
      clearTimeout(existing)
      this.handles.delete(threadId)
    }
  }

  private arm(threadId: string, timer: ScheduledTimer): void {
    const delayMs = Math.max(0, Date.parse(timer.fireAt) - Date.now())
    const waitMs = Math.min(delayMs, MAX_TIMEOUT_MS)
    const handle = setTimeout(() => {
      this.handles.delete(threadId)
      if (this.disposed) return
      const current = this.active.get()[threadId]
      if (!current || current.id !== timer.id) return
      if (Date.parse(current.fireAt) - Date.now() > 0) {
        this.arm(threadId, current)
        return
      }
      this.fire(threadId, current)
    }, waitMs)
    this.handles.set(threadId, handle)
  }

  flushDue(): void {
    if (this.disposed) return
    const now = Date.now()
    for (const [threadId, timer] of Object.entries(this.active.get())) {
      if (Date.parse(timer.fireAt) <= now) {
        this.clearHandle(threadId)
        this.fire(threadId, timer)
      }
    }
  }

  private fire(threadId: string, timer: ScheduledTimer): void {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.clearAll()
      return
    }
    const dispatched = this.onFire(threadId, timer)
    if (dispatched === false) return
    const current = this.active.get()[threadId]
    if (!current || current.id !== timer.id) return
    if (timer.repeat) {
      const next: ScheduledTimer = {
        ...timer,
        fireAt: nextTimerFireAt(timer, Date.now()),
      }
      this.active.set({ ...this.active.get(), [threadId]: next })
      this.arm(threadId, next)
    } else {
      this.cancel(threadId)
    }
  }
}
