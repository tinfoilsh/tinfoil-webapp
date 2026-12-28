export const TIMER_ALARM_PREFIX = 'tinfoil-timer:'
// Chrome MV3 chrome.alarms clamps alarms shorter than 30 seconds; use an
// in-worker timeout for shorter delays while the service worker stays active.
export const CHROME_ALARM_MIN_MS = 30_000

export interface TimerScheduler {
  schedule(taskId: string, fireAtMs: number): Promise<void>
  clear(taskId: string): Promise<void>
}

export const NOOP_TIMER_SCHEDULER: TimerScheduler = {
  schedule: async () => {},
  clear: async () => {},
}

export function timerAlarmName(owner: string, taskId: string): string {
  return `${TIMER_ALARM_PREFIX}${encodeURIComponent(owner)}:${encodeURIComponent(taskId)}`
}

export function parseTimerAlarmName(
  name: string,
): { owner: string; taskId: string } | undefined {
  if (!name.startsWith(TIMER_ALARM_PREFIX)) return undefined
  const body = name.slice(TIMER_ALARM_PREFIX.length)
  const sep = body.indexOf(':')
  if (sep <= 0 || sep === body.length - 1) return undefined
  try {
    return {
      owner: decodeURIComponent(body.slice(0, sep)),
      taskId: decodeURIComponent(body.slice(sep + 1)),
    }
  } catch {
    return undefined
  }
}

const shortTimers = new Map<string, ReturnType<typeof setTimeout>>()
const shortTokens = new Map<string, number>()
let nextToken = 0

function clearShortTimer(name: string): number {
  const token = ++nextToken
  shortTokens.set(name, token)
  const existing = shortTimers.get(name)
  if (existing !== undefined) {
    clearTimeout(existing)
    shortTimers.delete(name)
  }
  return token
}

export function chromeTimerScheduler(
  owner: string,
  onShortFire: (taskId: string) => void,
): TimerScheduler {
  return {
    async schedule(taskId: string, fireAtMs: number) {
      const name = timerAlarmName(owner, taskId)
      const token = clearShortTimer(name)
      const delayMs = Math.max(0, fireAtMs - Date.now())
      if (delayMs < CHROME_ALARM_MIN_MS) {
        await chrome.alarms.clear(name)
        if (shortTokens.get(name) !== token) return
        const remainingMs = Math.max(0, fireAtMs - Date.now())
        const handle = setTimeout(() => {
          if (shortTokens.get(name) !== token) return
          shortTimers.delete(name)
          shortTokens.delete(name)
          onShortFire(taskId)
        }, remainingMs)
        shortTimers.set(name, handle)
        return
      }
      await chrome.alarms.create(name, { when: fireAtMs })
      if (shortTokens.get(name) === token) shortTokens.delete(name)
    },
    async clear(taskId: string) {
      const name = timerAlarmName(owner, taskId)
      const token = clearShortTimer(name)
      await chrome.alarms.clear(name)
      if (shortTokens.get(name) === token) shortTokens.delete(name)
    },
  }
}

export async function clearAllTimerAlarms(): Promise<void> {
  const tokens = new Map<string, number>()
  for (const name of [...shortTokens.keys()]) {
    tokens.set(name, clearShortTimer(name))
  }
  const alarms = await chrome.alarms.getAll()
  await Promise.all(
    alarms
      .filter(({ name }) => name.startsWith(TIMER_ALARM_PREFIX))
      .map(({ name }) => chrome.alarms.clear(name)),
  )
  for (const [name, token] of tokens) {
    if (shortTokens.get(name) === token) shortTokens.delete(name)
  }
}
