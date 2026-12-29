import { API_BASE_URL } from '@/config'
import { authTokenManager } from '@/services/auth'
import {
  validatePinLockBundle,
  type PinLockBundle,
} from '@tinfoilsh/passkey-kit'

export const AUTO_LOCK_TIMEOUT_OPTIONS = [1, 3, 5, 10] as const
export type AutoLockTimeoutMinutes = (typeof AUTO_LOCK_TIMEOUT_OPTIONS)[number]

export const AUTO_LOCK_PIN_LENGTH = 4
export const AUTO_LOCK_METADATA_KEY = 'chat_auto_lock'

const AUTO_LOCK_PATH = '/api/app/auto-lock'
export const AUTO_LOCK_REQUEST_TIMEOUT_MS = 15_000
const FOUR_DIGIT_PIN_PATTERN = /^\d{4}$/

export interface ChatAutoLockConfig {
  timeout_minutes: AutoLockTimeoutMinutes
  pin_bundle: PinLockBundle
}

export function isValidAutoLockTimeout(
  value: unknown,
): value is AutoLockTimeoutMinutes {
  return (
    typeof value === 'number' &&
    (AUTO_LOCK_TIMEOUT_OPTIONS as readonly number[]).includes(value)
  )
}

export function isValidFourDigitPin(pin: string): boolean {
  return FOUR_DIGIT_PIN_PATTERN.test(pin)
}

export function parseChatAutoLockMetadata(
  publicMetadata: Record<string, unknown> | null | undefined,
): ChatAutoLockConfig | null {
  if (!publicMetadata || typeof publicMetadata !== 'object') return null
  const raw = publicMetadata[AUTO_LOCK_METADATA_KEY]
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null

  const record = raw as Record<string, unknown>
  if (!isValidAutoLockTimeout(record.timeout_minutes)) return null
  if (!record.pin_bundle || typeof record.pin_bundle !== 'object') return null

  const candidateBundle = normalizePinBundle(
    record.pin_bundle as Record<string, unknown>,
  )
  try {
    validatePinLockBundle(candidateBundle)
  } catch {
    return null
  }
  return {
    timeout_minutes: record.timeout_minutes,
    pin_bundle: candidateBundle,
  }
}

// Clerk metadata may omit or set null for optional keys; strip null recovery
// so passkey-kit's strict bundle validator sees undefined when absent.
function normalizePinBundle(raw: Record<string, unknown>): PinLockBundle {
  const { recovery, ...rest } = raw
  if (recovery === null || recovery === undefined) {
    return rest as unknown as PinLockBundle
  }
  return { ...rest, recovery } as unknown as PinLockBundle
}

async function readErrorMessage(
  response: Response,
  fallback: string,
): Promise<string> {
  try {
    const body = (await response.json()) as {
      error?: string
      message?: string
    }
    return body.error || body.message || fallback
  } catch {
    return fallback
  }
}

export async function saveChatAutoLock(
  config: ChatAutoLockConfig,
): Promise<ChatAutoLockConfig> {
  validatePinLockBundle(config.pin_bundle)
  const signal = AbortSignal.timeout(AUTO_LOCK_REQUEST_TIMEOUT_MS)
  const token = await authTokenManager.getValidToken(signal)
  const response = await fetch(new URL(AUTO_LOCK_PATH, API_BASE_URL), {
    method: 'PUT',
    signal,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(config),
    cache: 'no-store',
    credentials: 'omit',
  })
  if (!response.ok) {
    throw new Error(
      await readErrorMessage(response, 'Failed to save auto-lock settings.'),
    )
  }
  const data = (await response.json()) as { auto_lock?: ChatAutoLockConfig }
  return data.auto_lock ?? config
}

export async function clearChatAutoLock(): Promise<void> {
  const signal = AbortSignal.timeout(AUTO_LOCK_REQUEST_TIMEOUT_MS)
  const token = await authTokenManager.getValidToken(signal)
  const response = await fetch(new URL(AUTO_LOCK_PATH, API_BASE_URL), {
    method: 'DELETE',
    signal,
    headers: {
      Authorization: `Bearer ${token}`,
    },
    cache: 'no-store',
    credentials: 'omit',
  })
  if (!response.ok) {
    throw new Error(
      await readErrorMessage(response, 'Failed to disable auto-lock.'),
    )
  }
}
