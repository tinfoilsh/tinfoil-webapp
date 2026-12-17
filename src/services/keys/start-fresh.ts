import { keyCurrent } from '../harness/keys'
import { HarnessError } from '../harness/sse'
import { HARNESS_KEY_CODES, IF_MATCH_SENTINELS } from './wire-contract'

/**
 * The key registry as the user saw it when they confirmed starting fresh:
 * its etag, or the "any key" sentinel where it held no key. Starting fresh
 * replaces only that key, so one replaced meanwhile, as by a start fresh on
 * another device, is never replaced unseen.
 */
export interface StartFreshConfirmation {
  etag: string
}

/** `confirmation`, which a start fresh cannot go without. */
export function requireStartFreshConfirmation(
  confirmation: StartFreshConfirmation | undefined,
): StartFreshConfirmation {
  if (!confirmation)
    throw new Error('Starting fresh needs the registry the user confirmed')
  return confirmation
}

/** Reads the key registry for the user to confirm starting fresh over. */
export async function readStartFreshConfirmation(): Promise<StartFreshConfirmation> {
  const current = await keyCurrent()
  return { etag: current.etag || IF_MATCH_SENTINELS.AnyKey }
}

/** The key registry changed after the user confirmed starting fresh. */
export class KeyChangedElsewhereError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('Your encryption key changed on another device.', options)
    this.name = 'KeyChangedElsewhereError'
  }
}

/**
 * `error` as a start fresh's registration refused it: the registry's key no
 * longer being the one the user confirmed starting fresh over, or else
 * `error` itself.
 */
export function startFreshRefusal(error: unknown): unknown {
  return error instanceof HarnessError &&
    error.code === HARNESS_KEY_CODES.KeyMismatch
    ? new KeyChangedElsewhereError({ cause: error })
    : error
}
