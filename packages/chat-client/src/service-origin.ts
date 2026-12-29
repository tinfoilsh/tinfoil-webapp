import { ERROR_ACTIONS, ERROR_CODES } from './protocol'
import { HarnessError } from './sse'

const LOOPBACK_HOST = '127.0.0.1'

// Plain HTTP is accepted for loopback alone, whose requests never leave the device.
export function serviceOrigin(url: string, service: string): URL {
  const parsed = new URL(url)
  const secure =
    parsed.protocol === 'https:' ||
    (parsed.protocol === 'http:' && parsed.hostname === LOOPBACK_HOST)
  if (!secure || parsed.href !== `${parsed.origin}/`)
    throw new HarnessError({
      code: ERROR_CODES.configuration,
      action: ERROR_ACTIONS.stop,
      message: `Configure an HTTPS origin for the ${service}.`,
    })
  return parsed
}
