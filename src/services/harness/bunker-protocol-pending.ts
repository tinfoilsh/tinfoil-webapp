// HARNESS PROTOCOL SHIM. The harness is adding what this file names, and
// harness-protocol/openapi.yaml does not carry it yet. This is the one place
// the client types it by hand: once `npm run sync:harness-protocol` brings
// it in, use the synced names and delete this file.

// Codes a `BunkerToolFailure` carries beyond those ERROR_CODES names.
export const PENDING_BUNKER_FAILURE_CODES = {
  // The reply's stop cut the call off.
  callStopped: 'BUNKER_CALL_STOPPED',
  // The connection to the Bunker was lost while the command ran, which may
  // have partly run.
  callInterrupted: 'BUNKER_CALL_INTERRUPTED',
} as const
