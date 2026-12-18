import { CloudSyncSetupModal } from '@/components/modals/cloud-sync-setup-modal'
import type * as setupMode from '@/components/modals/cloud-sync-setup-mode'
import { KeyQrScanner } from '@/components/modals/key-qr-scanner'
import type { StartFreshConfirmation } from '@/services/keys/start-fresh'
import { logError, logInfo } from '@/utils/error-handling'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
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

const KEY = `key_${'ar'.repeat(32)}`

// The camera and the QR reader are fakes: each test scripts what the reader
// sees in each frame.
const mocks = vi.hoisted(() => ({
  createQrReader: vi.fn(),
  read: vi.fn(),
  getUserMedia: vi.fn(),
  enumerateDevices: vi.fn(),
  stopTrack: vi.fn(),
  play: undefined as unknown as ReturnType<typeof vi.fn>,
}))

vi.mock('@/services/keys/qr-reader', () => ({
  createQrReader: mocks.createQrReader,
}))
vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}))
vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
}))

const props = {
  isOpen: true,
  onClose: vi.fn(),
  onSetupComplete:
    vi.fn<
      (
        key: string,
        mode: setupMode.CloudKeySetupMode,
      ) => Promise<setupMode.CloudKeySetupResult>
    >(),
  readStartFreshConfirmation: vi.fn<() => Promise<StartFreshConfirmation>>(),
  isDarkMode: false,
  manualRecoveryNeeded: true,
}

beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true
})
afterAll(() => {
  MotionGlobalConfig.skipAnimations = false
})

beforeEach(() => {
  mocks.read.mockReset().mockResolvedValue(null)
  mocks.createQrReader.mockReset().mockResolvedValue({ read: mocks.read })
  mocks.stopTrack.mockReset()
  mocks.getUserMedia.mockReset().mockImplementation(async () =>
    Object.assign(new MediaStream(), {
      getTracks: () => [{ stop: mocks.stopTrack }],
    }),
  )
  mocks.enumerateDevices.mockReset().mockResolvedValue([{ kind: 'videoinput' }])
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: mocks.getUserMedia,
      enumerateDevices: mocks.enumerateDevices,
    },
  })
  mocks.play = vi
    .spyOn(HTMLMediaElement.prototype, 'play')
    .mockResolvedValue(undefined)
  props.onSetupComplete.mockReset().mockResolvedValue({ ok: true })
})

afterEach(() => {
  Reflect.deleteProperty(navigator, 'mediaDevices')
})

// Every entry `storage` holds, key and value.
function storedEntries(storage: Storage) {
  return Array.from({ length: storage.length }, (_, index) => {
    const key = storage.key(index)!
    return `${key}=${storage.getItem(key)}`
  })
}

async function openRestore() {
  render(<CloudSyncSetupModal {...props} />)
  fireEvent.click(
    screen.getByRole('button', { name: 'Restore Encryption Key' }),
  )
  await screen.findByRole('heading', { name: 'Restore Encryption Key' })
}

async function openScanner() {
  await openRestore()
  fireEvent.click(await screen.findByRole('button', { name: 'Scan QR code' }))
  await waitFor(() => expect(mocks.play).toHaveBeenCalledOnce())
}

it.each([
  [[{ kind: 'videoinput' }], true],
  [[{ kind: 'audioinput' }], false],
])(
  'offers to scan the key only where the browser lists a camera: %j',
  async (devices, offered) => {
    mocks.enumerateDevices.mockResolvedValue(devices)
    await openRestore()
    await waitFor(() => expect(mocks.enumerateDevices).toHaveBeenCalled())
    await act(async () => {})

    expect(
      screen.queryByRole('button', { name: 'Scan QR code' }) !== null,
    ).toBe(offered)
  },
)

it('scans the key into the field and restores it as a typed one, with the camera off', async () => {
  mocks.read.mockResolvedValueOnce(null).mockResolvedValueOnce(KEY)
  await openScanner()

  const field = await screen.findByPlaceholderText('Enter encryption key')
  expect(field).toHaveValue(KEY)
  expect(mocks.stopTrack).toHaveBeenCalledOnce()
  expect(mocks.read).toHaveBeenCalledTimes(2)

  fireEvent.click(screen.getByRole('button', { name: 'Restore Key' }))
  await waitFor(() =>
    expect(props.onSetupComplete).toHaveBeenCalledExactlyOnceWith(
      KEY,
      'recoverExisting',
    ),
  )
  const logged = JSON.stringify([
    vi.mocked(logError).mock.calls,
    vi.mocked(logInfo).mock.calls,
  ])
  expect(logged).not.toContain(KEY)
  expect(
    [...storedEntries(localStorage), ...storedEntries(sessionStorage)].join(
      '\n',
    ),
  ).not.toContain(KEY)
})

it('turns the camera off as soon as it reads a code, even while the scanner stays open', async () => {
  mocks.read.mockResolvedValue(KEY)
  const onScan = vi.fn()
  render(<KeyQrScanner onScan={onScan} onClose={vi.fn()} />)

  await waitFor(() => expect(onScan).toHaveBeenCalledExactlyOnceWith(KEY))
  expect(mocks.stopTrack).toHaveBeenCalledOnce()
  expect(mocks.read).toHaveBeenCalledOnce()
})

it('turns the camera off when the scan is cancelled', async () => {
  await openScanner()

  fireEvent.click(screen.getByRole('button', { name: 'Cancel scan' }))

  expect(mocks.stopTrack).toHaveBeenCalledOnce()
  expect(screen.queryByLabelText('Camera')).not.toBeInTheDocument()
  expect(screen.getByPlaceholderText('Enter encryption key')).toHaveValue('')
})

it('turns the camera off and closes the scanner when the page is hidden', async () => {
  await openScanner()
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')

  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })

  expect(mocks.stopTrack).toHaveBeenCalledOnce()
  expect(
    await screen.findByPlaceholderText('Enter encryption key'),
  ).toBeInTheDocument()
})

it('never opens the camera when the reader fails to load', async () => {
  mocks.createQrReader.mockRejectedValue(new Error('reader refused'))
  await openRestore()

  fireEvent.click(await screen.findByRole('button', { name: 'Scan QR code' }))

  expect(
    await screen.findByText(
      "The camera couldn't scan. Enter or upload the key instead.",
    ),
  ).toBeInTheDocument()
  expect(mocks.getUserMedia).not.toHaveBeenCalled()
})

it('says so when the camera is denied', async () => {
  mocks.getUserMedia.mockRejectedValue(
    new DOMException('denied', 'NotAllowedError'),
  )
  await openRestore()

  fireEvent.click(await screen.findByRole('button', { name: 'Scan QR code' }))

  expect(
    await screen.findByText(
      'Camera access was denied. Allow it in your browser settings, or enter the key instead.',
    ),
  ).toBeInTheDocument()
})

it('does not turn the camera back on when the user returns to the key after leaving mid-scan', async () => {
  await openScanner()

  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  await waitFor(() => expect(mocks.stopTrack).toHaveBeenCalledOnce())
  fireEvent.click(
    await screen.findByRole('button', { name: 'Restore Encryption Key' }),
  )

  expect(
    await screen.findByPlaceholderText('Enter encryption key'),
  ).toBeInTheDocument()
  expect(mocks.getUserMedia).toHaveBeenCalledOnce()
})
