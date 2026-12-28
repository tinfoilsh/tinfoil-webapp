export const TIMER_ALARM_PREFIX = 'tinfoil-timer:'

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

export function chromeTimerScheduler(owner: string): TimerScheduler {
  return {
    async schedule(taskId: string, fireAtMs: number) {
      await chrome.alarms.create(timerAlarmName(owner, taskId), {
        when: Math.max(Date.now(), fireAtMs),
      })
    },
    async clear(taskId: string) {
      await chrome.alarms.clear(timerAlarmName(owner, taskId))
    },
  }
}

export async function clearAllTimerAlarms(): Promise<void> {
  const alarms = await chrome.alarms.getAll()
  await Promise.all(
    alarms
      .filter(({ name }) => name.startsWith(TIMER_ALARM_PREFIX))
      .map(({ name }) => chrome.alarms.clear(name)),
  )
}
