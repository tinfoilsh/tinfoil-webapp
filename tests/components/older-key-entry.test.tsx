import { OlderKeyEntry } from '@/components/chat/older-key-entry'
import { encryptionService } from '@/services/encryption/encryption-service'
import { ROUTES } from '@/services/harness/protocol'
import type { ResealReport } from '@/services/harness/types'
import { deriveTinfoilKeyIdHex } from '@/services/keys/tinfoil-key-id'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MotionGlobalConfig } from 'framer-motion'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest'
import { client, signIn } from '../harness-fixture'

const CURRENT_BYTES = new Uint8Array(32).fill(1)
const CURRENT = encryptionService.encodeKeyFromBytes(CURRENT_BYTES)
const OLDER = encryptionService.encodeKeyFromBytes(new Uint8Array(32).fill(3))
const ANOTHER = encryptionService.encodeKeyFromBytes(new Uint8Array(32).fill(4))
const ENTRY = 'Some chats are sealed with an older key'

const camera = vi.hoisted(() => ({ read: vi.fn() }))

vi.mock('@/services/keys/qr-reader', () => ({
  createQrReader: async () => ({ read: camera.read }),
}))
vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
}))

// What each migrate-all answers, in order.
let reseals: ResealReport[]

function ended(members: Partial<ResealReport>): ResealReport {
  return {
    status: 'complete',
    migrated: 0,
    remaining: 0,
    blocked: 0,
    partial: false,
    ...members,
  }
}

beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true
})
afterAll(() => {
  MotionGlobalConfig.skipAnimations = false
})

beforeEach(async () => {
  signIn({ cloud: true })
  await encryptionService.setKey(CURRENT)
  const keyId = await deriveTinfoilKeyIdHex(CURRENT_BYTES)
  reseals = []
  client.post.mockImplementation(async (path: string) => {
    if (path === ROUTES.keysCurrent)
      return { key_id: keyId, has_data: true, bundles: {} }
    if (path === ROUTES.keysMigrateAll) {
      const next = reseals.shift()
      if (!next) throw new Error('No reseal scripted')
      return next
    }
    throw new Error(`Unexpected harness request: ${path}`)
  })
})

afterEach(() => {
  Reflect.deleteProperty(navigator, 'mediaDevices')
  encryptionService.clearKey({ persist: false })
})

async function addOlder() {
  fireEvent.click(
    await screen.findByRole('button', { name: 'Add an older key' }),
  )
  return screen.findByPlaceholderText('Enter an older key')
}

it('offers nothing once the latest reseal left no chat sealed with another key', async () => {
  reseals = [ended({ started: true, migrated: 3 })]
  render(<OlderKeyEntry isDarkMode={false} />)

  await waitFor(() => expect(reseals).toEqual([]))
  expect(screen.queryByText(ENTRY)).not.toBeInTheDocument()
})

it('recovers the chats an older key opens, then offers nothing once none is left', async () => {
  reseals = [
    ended({ started: true, job_id: 'launch', blocked: 4 }),
    ended({ started: true, job_id: 'own', migrated: 4 }),
  ]
  render(<OlderKeyEntry isDarkMode={false} />)
  expect(await screen.findByText(ENTRY)).toBeInTheDocument()

  fireEvent.change(await addOlder(), { target: { value: OLDER } })
  fireEvent.click(screen.getByRole('button', { name: 'Add key' }))

  expect(await screen.findByText('4 chats recovered.')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Done' }))
  await waitFor(() => expect(screen.queryByText(ENTRY)).not.toBeInTheDocument())
})

it('says how many chats still need another key', async () => {
  reseals = [
    ended({ started: true, job_id: 'launch', blocked: 5 }),
    ended({ started: true, job_id: 'own', migrated: 4, blocked: 1 }),
  ]
  render(<OlderKeyEntry isDarkMode={false} />)

  fireEvent.change(await addOlder(), { target: { value: OLDER } })
  fireEvent.click(screen.getByRole('button', { name: 'Add key' }))

  expect(
    await screen.findByText('4 chats recovered; 1 still needs another key.'),
  ).toBeInTheDocument()
})

it('takes the older key from a backup file or a scanned QR code', async () => {
  reseals = [
    ended({ started: true, job_id: 'launch', blocked: 1 }),
    ended({ started: true, job_id: 'own', migrated: 1 }),
  ]
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      enumerateDevices: async () => [{ kind: 'videoinput' }],
      getUserMedia: async () =>
        Object.assign(new MediaStream(), { getTracks: () => [] }),
    },
  })
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  camera.read.mockResolvedValue(OLDER)
  render(<OlderKeyEntry isDarkMode={false} />)
  const field = await addOlder()

  const fileInput =
    document.querySelector<HTMLInputElement>('input[type="file"]')!
  const pem = `-----BEGIN TINFOIL CHAT ENCRYPTION KEY-----\n${OLDER.replace('key_', '')}\n-----END TINFOIL CHAT ENCRYPTION KEY-----`
  fireEvent.change(fileInput, {
    target: { files: [new File([pem], 'older.pem')] },
  })
  await waitFor(() => expect(field).toHaveValue(OLDER))

  fireEvent.change(field, { target: { value: '' } })
  fireEvent.click(await screen.findByRole('button', { name: 'Scan QR code' }))
  expect(await screen.findByPlaceholderText('Enter an older key')).toHaveValue(
    OLDER,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Add key' }))
  expect(await screen.findByText('1 chat recovered.')).toBeInTheDocument()
})

it('adds another key after one that left chats for another', async () => {
  reseals = [
    ended({ started: true, job_id: 'launch', blocked: 5 }),
    ended({ started: true, job_id: 'first', migrated: 4, blocked: 1 }),
    ended({ started: true, job_id: 'second', migrated: 1 }),
  ]
  render(<OlderKeyEntry isDarkMode={false} />)
  const field = await addOlder()
  fireEvent.change(field, { target: { value: OLDER } })
  fireEvent.click(screen.getByRole('button', { name: 'Add key' }))
  await screen.findByText('4 chats recovered; 1 still needs another key.')
  expect(screen.getByRole('button', { name: 'Done' })).toBeEnabled()

  fireEvent.change(field, { target: { value: ANOTHER } })
  fireEvent.click(screen.getByRole('button', { name: 'Add key' }))

  expect(await screen.findByText('1 chat recovered.')).toBeInTheDocument()
  expect(reseals).toEqual([])
})

it('starts afresh, and checks the chats again, once closed on a reseal still running', async () => {
  reseals = [ended({ started: true, job_id: 'launch', blocked: 2 })]
  render(<OlderKeyEntry isDarkMode={false} />)
  const asked = () =>
    client.post.mock.calls.filter(([path]) => path === ROUTES.keysCurrent)
      .length
  const field = await addOlder()
  const checks = asked()
  // The reseal answers only once the dialog has closed.
  let answer!: (report: ResealReport) => void
  const pending = new Promise<ResealReport>((resolve) => {
    answer = resolve
  })
  const scripted = client.post.getMockImplementation()!
  client.post.mockImplementation(async (path: string, ...rest: unknown[]) =>
    path === ROUTES.keysMigrateAll ? pending : scripted(path, ...rest),
  )
  fireEvent.change(field, { target: { value: OLDER } })
  fireEvent.click(screen.getByRole('button', { name: 'Add key' }))
  await screen.findByRole('button', { name: 'Recovering chats...' })

  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(asked()).toBeGreaterThan(checks + 1))
  answer(ended({ started: true, job_id: 'own' }))

  const reopened = await addOlder()
  expect(reopened).toBeEnabled()
  expect(reopened).toHaveValue('')
})
