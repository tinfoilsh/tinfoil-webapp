import { encryptionService } from '@/services/encryption/encryption-service'
import { ROUTES } from '@/services/harness/protocol'
import type { ResealReport } from '@/services/harness/types'
import { authorizeCurrentPrimaryKeyOrThrow } from '@/services/keys/cloud-key-authorization'
import {
  addOlderKey,
  OLDER_KEY_RESEAL_ATTEMPTS,
  olderKeyNeeded,
  ResealUnavailableError,
} from '@/services/keys/older-key'
import { RESEAL_POLL_INTERVAL_MS } from '@/services/keys/reseal'
import { deriveTinfoilKeyIdHex } from '@/services/keys/tinfoil-key-id'
import { uint8ArrayToBase64 } from '@/utils/binary-codec'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { client, signIn } from '../../harness-fixture'

const CURRENT_BYTES = new Uint8Array(32).fill(1)
const HISTORY_BYTES = new Uint8Array(32).fill(2)
const OLDER_BYTES = new Uint8Array(32).fill(3)
const CURRENT = encryptionService.encodeKeyFromBytes(CURRENT_BYTES)
const HISTORY = encryptionService.encodeKeyFromBytes(HISTORY_BYTES)
const OLDER = encryptionService.encodeKeyFromBytes(OLDER_BYTES)
const OLDER_PEM = `-----BEGIN TINFOIL CHAT ENCRYPTION KEY-----
${OLDER.replace('key_', '')}
-----END TINFOIL CHAT ENCRYPTION KEY-----`

// Every request the chat service gets, and what each migrate-all answers,
// in order; one past the script fails the test.
let requests: { path: string; body: Record<string, unknown> }[]
let reseals: ResealReport[]

function report(
  status: string,
  members: Partial<ResealReport> = {},
): ResealReport {
  return {
    status,
    migrated: 0,
    remaining: 0,
    blocked: 0,
    partial: false,
    ...members,
  }
}

beforeEach(async () => {
  vi.useFakeTimers()
  signIn({ cloud: true })
  await encryptionService.setAllKeys(CURRENT, [HISTORY])
  const keyId = await deriveTinfoilKeyIdHex(CURRENT_BYTES)
  requests = []
  reseals = []
  client.post.mockImplementation(
    async (path: string, body: Record<string, unknown> = {}) => {
      requests.push({ path, body })
      if (path === ROUTES.keysCurrent)
        return { key_id: keyId, has_data: true, bundles: {} }
      if (path === ROUTES.keysMigrateAll) {
        const next = reseals.shift()
        if (!next) throw new Error('No reseal scripted')
        return next
      }
      throw new Error(`Unexpected harness request: ${path}`)
    },
  )
})

afterEach(() => {
  vi.useRealTimers()
  encryptionService.clearKey({ persist: false })
})

// Runs `work` to its end, letting each poll's wait pass.
async function settled<T>(work: Promise<T>): Promise<T> {
  let done = false
  const result = work.finally(() => {
    done = true
  })
  result.catch(() => {})
  while (!done) await vi.advanceTimersByTimeAsync(RESEAL_POLL_INTERVAL_MS)
  return result
}

function migrateAlls() {
  return requests.filter(({ path }) => path === ROUTES.keysMigrateAll)
}

it('recovers what an older key opens under the registered key, never registering or sealing with it', async () => {
  reseals = [
    report('running', { started: true, job_id: 'own' }),
    report('complete', { job_id: 'own', migrated: 4, blocked: 1 }),
  ]

  const outcome = await settled(addOlderKey(OLDER_PEM))

  expect(outcome).toEqual({ kind: 'recovered', recovered: 4, left: 1 })
  const [ask, poll] = migrateAlls().map(({ body }) => body)
  expect(ask).toEqual({
    keys: [OLDER_BYTES, CURRENT_BYTES, HISTORY_BYTES].map((bytes) => ({
      key: uint8ArrayToBase64(bytes),
    })),
    target: { key: uint8ArrayToBase64(CURRENT_BYTES) },
    retry_blocked: true,
  })
  expect(poll).not.toHaveProperty('retry_blocked')
  expect(requests.map(({ path }) => path)).not.toContain(ROUTES.keysRegister)
  for (const { body } of migrateAlls())
    expect(body.target).toEqual({ key: uint8ArrayToBase64(CURRENT_BYTES) })
  expect(encryptionService.getKey()).toBe(CURRENT)
  expect(encryptionService.getStoredAlternatives()).toEqual([HISTORY, OLDER])
})

it('discards an older key that opens none of the chats left', async () => {
  reseals = [
    report('running', { started: true, job_id: 'own' }),
    report('complete', { job_id: 'own', blocked: 3 }),
  ]

  const outcome = await settled(addOlderKey(OLDER))

  expect(outcome).toEqual({ kind: 'opensNone', left: 3 })
  expect(encryptionService.getStoredAlternatives()).toEqual([HISTORY])
})

it('waits out a reseal it only joined, then asks again, judging only its own', async () => {
  reseals = [
    report('running', { started: false, job_id: 'another' }),
    report('complete', { job_id: 'another', migrated: 7 }),
    report('running', { started: true, job_id: 'own' }),
    report('complete', { job_id: 'own', migrated: 2 }),
  ]

  const outcome = await settled(addOlderKey(OLDER))

  expect(outcome).toEqual({ kind: 'recovered', recovered: 2, left: 0 })
  expect(
    migrateAlls().filter(({ body }) => body.retry_blocked === true),
  ).toHaveLength(2)
})

it("asks again once its reseal's report is gone, and discards a key the retry finds opens nothing", async () => {
  reseals = [
    report('running', { started: true, job_id: 'own' }),
    report('complete', { job_id: 'next', migrated: 5 }),
    report('running', { started: true, job_id: 'retried' }),
    report('complete', { job_id: 'retried', blocked: 2 }),
  ]

  const outcome = await settled(addOlderKey(OLDER))

  expect(outcome).toEqual({ kind: 'opensNone', left: 2 })
  expect(encryptionService.getStoredAlternatives()).toEqual([HISTORY])
})

it('takes a report that does not say it started the reseal as one it joined', async () => {
  reseals = [
    report('complete', { migrated: 9 }),
    report('running', { started: true, job_id: 'own' }),
    report('complete', { job_id: 'own', migrated: 1 }),
  ]

  const outcome = await settled(addOlderKey(OLDER))

  expect(outcome).toEqual({ kind: 'recovered', recovered: 1, left: 0 })
})

it('gives up, judging nothing, when it never gets a reseal of its own', async () => {
  reseals = Array.from({ length: OLDER_KEY_RESEAL_ATTEMPTS }, () =>
    report('complete', { started: false, migrated: 6 }),
  )

  await expect(settled(addOlderKey(OLDER))).rejects.toBeInstanceOf(
    ResealUnavailableError,
  )
  expect(encryptionService.getStoredAlternatives()).toEqual([HISTORY])
})

it('says the chats could not be checked when its reseal failed before recovering anything', async () => {
  reseals = [
    report('running', { started: true, job_id: 'own' }),
    report('failed', { job_id: 'own', remaining: 4 }),
  ]

  await expect(settled(addOlderKey(OLDER))).rejects.toBeInstanceOf(
    ResealUnavailableError,
  )
  expect(encryptionService.getStoredAlternatives()).toEqual([HISTORY])
})

it('never takes a reseal that names no job for its own', async () => {
  reseals = Array.from({ length: OLDER_KEY_RESEAL_ATTEMPTS }, () => [
    report('running', { started: true }),
    report('complete', { migrated: 5 }),
  ]).flat()

  await expect(settled(addOlderKey(OLDER))).rejects.toBeInstanceOf(
    ResealUnavailableError,
  )
  expect(encryptionService.getStoredAlternatives()).toEqual([HISTORY])
})

it('says the key in use is the current key, resealing nothing', async () => {
  expect(await settled(addOlderKey(CURRENT))).toEqual({ kind: 'current' })
  expect(migrateAlls()).toEqual([])
})

it('takes text that holds no key as invalid, asking nothing', async () => {
  expect(await settled(addOlderKey('not a key'))).toEqual({ kind: 'invalid' })
  expect(requests).toEqual([])
})

it('offers an older key from the reseal this session already heard ended, asking for none', async () => {
  reseals = [
    report('complete', { started: true, job_id: 'launch', blocked: 2 }),
  ]
  await settled(authorizeCurrentPrimaryKeyOrThrow())
  const asked = migrateAlls().length

  expect(await settled(olderKeyNeeded())).toBe(true)
  expect(migrateAlls()).toHaveLength(asked)
  expect(migrateAlls()[0].body).not.toHaveProperty('retry_blocked')
})

it('asks how the latest reseal ended when this session heard of none, offering nothing once none is left', async () => {
  reseals = [
    report('running', { started: true, job_id: 'check' }),
    report('complete', { job_id: 'check', migrated: 3 }),
  ]

  expect(await settled(olderKeyNeeded())).toBe(false)
  expect(migrateAlls().map(({ body }) => body.retry_blocked)).toEqual([
    undefined,
    undefined,
  ])
})
