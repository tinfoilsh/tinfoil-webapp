import { encryptionService } from '../encryption/encryption-service'
import { ROUTES } from '../harness/protocol'
import { harnessAPI, type HarnessAPI } from '../harness/runtime'
import type { ResealReport, ResealRequest } from '../harness/types'
import { requirePrimaryKeyB64 } from './cek-encoding'

/** How long to wait before asking again how a running reseal stands. */
export const RESEAL_POLL_INTERVAL_MS = 2000

// How the account's latest reseal stands, as this session last heard.
const latest = new WeakMap<HarnessAPI, ResealReport>()

/** Whether `report` is of a reseal that has ended. */
export function resealEnded(report: ResealReport): boolean {
  // A status this client does not know counts as running.
  return report.status === 'complete' || report.status === 'failed'
}

/**
 * The keys this device holds, as a reseal takes them: the registered key
 * first, then the key history.
 */
export function heldResealKeys(): string[] {
  return [
    ...new Set([
      requirePrimaryKeyB64(),
      ...[
        encryptionService.getKey(),
        ...encryptionService.getStoredAlternatives(),
      ].flatMap((value) => {
        const bytes = value && encryptionService.getAlternativeKeyBytes(value)
        if (!bytes) return []
        try {
          return [btoa(String.fromCharCode(...bytes))]
        } finally {
          bytes.fill(0)
        }
      }),
    ]),
  ]
}

/**
 * Has the chat service reseal under the registered key the rows `keys`
 * open, or reports the reseal it already has. Only a reseal for a key the
 * user adds asks to `retryBlocked`: with it, the service tries again the
 * rows no key opened before, and starts anew once the last reseal ended.
 */
export async function reseal(
  keys: string[],
  {
    retryBlocked = false,
    signal,
  }: { retryBlocked?: boolean; signal?: AbortSignal } = {},
): Promise<ResealReport> {
  const api = harnessAPI()
  const request: ResealRequest = {
    keys: keys.map((key) => ({ key })),
    target: { key: requirePrimaryKeyB64() },
    ...(retryBlocked ? { retry_blocked: true } : {}),
  }
  const report = await api.post<ResealReport>(ROUTES.keysMigrateAll, request, {
    keyless: true,
    signal,
  })
  latest.set(api, report)
  return report
}

/**
 * The next report, asked after with `keys` and never retrying blocked rows
 * so that asking starts no reseal, that shows the reseal `report`
 * describes ended, or that is of another reseal, as when the first one's
 * report is gone.
 */
export async function followReseal(
  report: ResealReport,
  keys: string[],
  signal?: AbortSignal,
): Promise<ResealReport> {
  let current = report
  while (!resealEnded(current)) {
    await pause(RESEAL_POLL_INTERVAL_MS, signal)
    const next = await reseal(keys, { signal })
    if (otherReseal(current, next)) return next
    current = next
  }
  return current
}

/** Whether `next` is of a reseal other than the one `report` is of. */
export function otherReseal(report: ResealReport, next: ResealReport): boolean {
  return Boolean(report.job_id && next.job_id && next.job_id !== report.job_id)
}

/**
 * How the account's latest reseal ended: as this session last heard, or
 * else as the chat service reports when asked with the keys this device
 * holds, as the app asks when its key changes.
 */
export async function endedReseal(signal?: AbortSignal): Promise<ResealReport> {
  const keys = heldResealKeys()
  let report = latest.get(harnessAPI()) ?? (await reseal(keys, { signal }))
  while (!resealEnded(report)) report = await followReseal(report, keys, signal)
  return report
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(signal.reason)
      },
      { once: true },
    )
  })
}
