/**
 * PRF Support Detection — delegates to @tinfoilsh/passkey-kit.
 *
 * This is an optimistic check — actual PRF support is only confirmed when a
 * credential is created with prf.enabled: true in the response. If creation
 * fails, callers should fall back to the manual key flow.
 */

import { getPasskeyCapability } from './kit'

// A browser's PRF report doesn't cover every password manager that can
// handle a WebAuthn request. Only the selected passkey can prove it works.
export function canRequestPasskey(): boolean {
  return (
    typeof PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.credentials?.get === 'function'
  )
}

/**
 * Returns true if the browser/platform likely supports WebAuthn PRF.
 * Result is cached after the first call.
 */
export async function isPrfSupported(): Promise<boolean> {
  return (await getPasskeyCapability()) !== 'unsupported'
}
