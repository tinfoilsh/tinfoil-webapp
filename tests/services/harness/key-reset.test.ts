import {
  AUTH_ACTIVE_USER_ID,
  SECRET_PASSKEY_BACKED_UP,
} from '@/constants/storage-keys'
import { encryptionService } from '@/services/encryption/encryption-service'
import {
  readChatListCache,
  writeChatListCache,
} from '@/services/harness/chat-list-cache'
import { DEFAULT_CHAT_ORDER } from '@/services/harness/chat-order'
import {
  readCloudProfileCache,
  writeCloudProfileCache,
} from '@/services/harness/cloud-profile-cache'
import { HarnessError } from '@/services/harness/sse'
import { deriveTinfoilKeyIdHex } from '@/services/keys/tinfoil-key-id'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { client, signIn } from '../../harness-fixture'

const OLD_KEY = `key_${'ar'.repeat(32)}`
const NEW_KEY_ID = 'b2'.repeat(16)
const LIST = { threads: [], pinned: [] }

// The harness of an account whose registry answers `current`, which serves
// any key while nothing is stored, as it does after a start fresh.
function account(current: () => unknown, profile: () => unknown = () => ({})) {
  const api = signIn({ cloud: true })
  client.post.mockImplementation(async (path: string) => {
    if (path === '/v1/keys/current') return current()
    if (path === '/v1/profile/get') return profile()
    if (path === '/v1/changes')
      return { chats: '1', profile: '1', projects: '1' }
    throw new Error(`Unexpected harness request: ${path}`)
  })
  writeCloudProfileCache('alice', { nickname: 'Sam' })
  writeChatListCache('alice', null, DEFAULT_CHAT_ORDER, LIST)
  localStorage.setItem(SECRET_PASSKEY_BACKED_UP, 'true')
  return api
}
const startedFresh = () => ({
  key_id: NEW_KEY_ID,
  created_via: 'start_fresh',
  bundles: {},
})
const cachedList = () => readChatListCache('alice', null, DEFAULT_CHAT_ORDER)

beforeEach(async () => {
  await encryptionService.setKey(OLD_KEY)
})

function expectRetired() {
  expect(encryptionService.getKey()).toBeNull()
  expect(encryptionService.getRetiredKeys()).toEqual([
    { key: OLD_KEY, retiredAt: expect.any(String) },
  ])
  expect(readCloudProfileCache('alice')).toEqual({})
  expect(cachedList()).toBeUndefined()
  expect(localStorage.getItem(SECRET_PASSKEY_BACKED_UP)).toBeNull()
}
function expectKept() {
  expect(encryptionService.getKey()).toBe(OLD_KEY)
  expect(encryptionService.getRetiredKeys()).toEqual([])
  expect(readCloudProfileCache('alice')).toEqual({ nickname: 'Sam' })
  expect(cachedList()).toEqual(LIST)
}

it('notices a start fresh elsewhere in an open page though nothing refuses the old key', async () => {
  const api = account(startedFresh)
  onTestFinished(api.watchChanges())
  window.dispatchEvent(new Event('focus'))
  await vi.waitFor(() => expect(encryptionService.getKey()).toBeNull())
  expectRetired()
})

it('retires the old key when a request with it is refused', async () => {
  const refusal = new HarnessError(
    { code: 'KEY_MISMATCH', message: 'Another key', action: 'unlock' },
    409,
  )
  const api = account(startedFresh, () => {
    throw refusal
  })
  await expect(api.post('/v1/profile/get')).rejects.toBe(refusal)
  expectRetired()
})

it.each([
  [
    'a key registered another way',
    () => ({ ...startedFresh(), created_via: 'recovery' }),
  ],
  ['no key registered', () => ({ key_id: null, bundles: {} })],
])('keeps the key for %s', async (_, current) => {
  await expect(account(current).retireReplacedKey()).resolves.toBe(false)
  expectKept()
})

it('keeps the key a start fresh on this device registered', async () => {
  const keyId = await deriveTinfoilKeyIdHex(
    encryptionService.getCurrentKeyBytes()!,
  )
  const api = account(() => ({ ...startedFresh(), key_id: keyId }))
  await expect(api.retireReplacedKey()).resolves.toBe(false)
  expectKept()
})

it('keeps the key when the registry cannot be read', async () => {
  const api = account(() => {
    throw new TypeError('Network unavailable')
  })
  await expect(api.retireReplacedKey()).rejects.toThrow('Network unavailable')
  expectKept()
})

it('keeps the key once another account is active', async () => {
  const api = account(() => {
    localStorage.setItem(AUTH_ACTIVE_USER_ID, 'bob')
    return startedFresh()
  })
  await expect(api.retireReplacedKey()).resolves.toBe(false)
  expect(encryptionService.getKey()).toBe(OLD_KEY)
})
