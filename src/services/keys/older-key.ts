import { uint8ArrayToBase64 } from '@/utils/binary-codec'
import { encryptionService } from '../encryption/encryption-service'
import { keyCurrent } from '../harness/keys'
import type { ResealReport } from '../harness/types'
import { backupKeyFromText } from './backup-key-text'
import {
  endedReseal,
  followReseal,
  heldResealKeys,
  reseal,
  resealEnded,
  sameReseal,
} from './reseal'
import { deriveTinfoilKeyIdHex } from './tinfoil-key-id'

/**
 * How many reseals adding an older key asks for before it gives up on one
 * of its own, as when other devices keep starting theirs.
 */
export const OLDER_KEY_RESEAL_ATTEMPTS = 3

/** What adding an older key came to. */
export type OlderKeyOutcome =
  | { kind: 'invalid' }
  | { kind: 'current' }
  /** Rows the key opened were resealed; `left` still need another key. */
  | { kind: 'recovered'; recovered: number; left: number }
  /** The key opened none of the rows left, and was not kept. */
  | { kind: 'opensNone'; left: number }

/** No reseal of this device's own could be had, so nothing is judged. */
export class ResealUnavailableError extends Error {
  constructor() {
    super("Your chats couldn't be checked right now. Try again in a moment.")
    this.name = 'ResealUnavailableError'
  }
}

/**
 * Whether some of the account's rows are sealed with a key it no longer
 * has, which an older key may recover: rows not sealed under the
 * registered key are left once the latest reseal ended.
 */
export async function olderKeyNeeded(signal?: AbortSignal): Promise<boolean> {
  const current = await keyCurrent(signal)
  if (!current.key_id || !current.has_data) return false
  const ended = await endedReseal(signal)
  return ended.blocked > 0 || ended.remaining > 0
}

/**
 * Recovers, under the account's registered key, the rows an older key the
 * user gives as `text` opens: the chat service reseals them, trying again
 * the rows no key opened before. The older key is never registered, never
 * taken as the key in use, and never seals anything; it is kept in the key
 * history only where it recovered rows.
 */
export async function addOlderKey(
  text: string,
  signal?: AbortSignal,
): Promise<OlderKeyOutcome> {
  const key = backupKeyFromText(text)
  const bytes = encryptionService.getAlternativeKeyBytes(key)
  if (!bytes) return { kind: 'invalid' }
  try {
    const current = await keyCurrent(signal)
    if (!current.key_id) throw new Error('No key is registered to reseal under')
    if ((await deriveTinfoilKeyIdHex(bytes)) === current.key_id)
      return { kind: 'current' }
    const keys = [...new Set([uint8ArrayToBase64(bytes), ...heldResealKeys()])]
    const report = await ownReseal(keys, signal)
    const left = report.blocked + report.remaining
    if (report.migrated === 0) {
      // A reseal that failed before recovering anything tells nothing of the key.
      if (report.status !== 'complete') throw new ResealUnavailableError()
      return { kind: 'opensNone', left }
    }
    encryptionService.keepOlderKey(key)
    return { kind: 'recovered', recovered: report.migrated, left }
  } finally {
    bytes.fill(0)
  }
}

/**
 * The ended report of a reseal this device started with `keys`, retrying
 * blocked rows. A reseal it only found running used another device's keys,
 * and one whose report is gone, or that names no job to tell it by, tells
 * nothing, so either way it asks again.
 */
async function ownReseal(
  keys: string[],
  signal?: AbortSignal,
): Promise<ResealReport> {
  for (let attempt = 0; attempt < OLDER_KEY_RESEAL_ATTEMPTS; attempt++) {
    let report = await reseal(keys, { retryBlocked: true, signal })
    if (report.started !== true) {
      while (!resealEnded(report))
        report = await followReseal(report, keys, signal)
      continue
    }
    const followed = await followReseal(report, keys, signal)
    if (sameReseal(report, followed)) return followed
  }
  throw new ResealUnavailableError()
}
