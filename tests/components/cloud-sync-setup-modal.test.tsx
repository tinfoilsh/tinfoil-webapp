import { CloudSyncSetupModal } from '@/components/modals/cloud-sync-setup-modal'
import * as setupMode from '@/components/modals/cloud-sync-setup-mode'
import { SETTINGS_HAS_SEEN_CLOUD_SYNC_MODAL } from '@/constants/storage-keys'
import { encryptionService } from '@/services/encryption/encryption-service'
import {
  KeyChangedElsewhereError,
  type StartFreshConfirmation,
} from '@/services/keys/start-fresh'
import { PasskeyTimeoutError, PrfNotSupportedError } from '@/services/passkey'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MotionGlobalConfig } from 'framer-motion'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
}))

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mocks.toast }),
}))

vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
}))

const baseProps = {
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
}

// The steps swap at once instead of animating, so a test sees each step as
// soon as the modal moves to it.
beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true
})
afterAll(() => {
  MotionGlobalConfig.skipAnimations = false
})

beforeEach(() => {
  baseProps.onSetupComplete
    .mockReset()
    .mockRejectedValue(new Error('Unexpected key activation'))
  baseProps.readStartFreshConfirmation
    .mockReset()
    .mockResolvedValue({ etag: 'E1' })
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('CloudSyncSetupModal onboarding', () => {
  it('starts passkey setup directly from the intro card', async () => {
    const onSetupWithPasskey = vi.fn(async () => true)
    render(
      <CloudSyncSetupModal
        {...baseProps}
        onSetupWithPasskey={onSetupWithPasskey}
      />,
    )

    expect(
      screen.getByRole('heading', { name: 'Encrypted Backups & Sync' }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))

    expect(
      await screen.findByRole('heading', { name: 'Success!' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Encryption Key' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Setup Failed' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Enable with Passkey' }),
    ).not.toBeInTheDocument()
    expect(onSetupWithPasskey).toHaveBeenCalledTimes(1)
  })

  it('reports unexpected passkey setup failures', async () => {
    const error = new Error('Passkey unavailable')
    render(
      <CloudSyncSetupModal
        {...baseProps}
        onSetupWithPasskey={vi.fn().mockRejectedValue(error)}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))

    expect(
      await screen.findByRole('heading', { name: 'Setup Failed' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'Could not create passkey backup. You can try again later.',
      ),
    ).toBeInTheDocument()
  })

  it.each([
    ['Passkey Provider Not Supported', new PrfNotSupportedError()],
    ['Passkey Setup Timed Out', new PasskeyTimeoutError()],
  ])('explains a passkey setup failure: %s', async (title, error) => {
    render(
      <CloudSyncSetupModal
        {...baseProps}
        onSetupWithPasskey={vi.fn().mockRejectedValue(error)}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))

    expect(
      await screen.findByRole('heading', { name: title }),
    ).toBeInTheDocument()
    expect(screen.getByText(error.message)).toBeInTheDocument()
  })

  it('remembers the intro was seen when dismissed with Maybe later', () => {
    const onClose = vi.fn()
    render(<CloudSyncSetupModal {...baseProps} onClose={onClose} />)

    fireEvent.click(screen.getByRole('button', { name: 'Maybe later' }))

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(SETTINGS_HAS_SEEN_CLOUD_SYNC_MODAL)).toBe(
      'true',
    )
  })

  it('activates a generated encryption key before showing it', async () => {
    const generatedKey = 'key_generated-for-setup'
    vi.spyOn(encryptionService, 'generateKey').mockResolvedValue(generatedKey)
    vi.spyOn(setupMode, 'determineGeneratedKeySetupMode').mockResolvedValue(
      'recoverExisting',
    )
    let finishSetup!: (result: setupMode.CloudKeySetupResult) => void
    baseProps.onSetupComplete.mockReturnValueOnce(
      new Promise((resolve) => {
        finishSetup = resolve
      }),
    )
    render(<CloudSyncSetupModal {...baseProps} />)

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    fireEvent.click(
      await screen.findByRole('button', { name: 'Generate Encryption Key' }),
    )

    await waitFor(() =>
      expect(baseProps.onSetupComplete).toHaveBeenCalledExactlyOnceWith(
        generatedKey,
        'recoverExisting',
        undefined,
      ),
    )
    // Renders what the modal moved to as the key started registering.
    await act(async () => {})
    expect(screen.getByRole('button', { name: 'Generating...' })).toBeDisabled()
    expect(screen.queryByText(generatedKey)).not.toBeInTheDocument()
    await act(async () => {
      finishSetup({ ok: true })
    })
    expect(await screen.findByText(generatedKey)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: "Let's go!" }))
    expect(baseProps.onClose).toHaveBeenCalledTimes(1)
    expect(baseProps.onSetupComplete).toHaveBeenCalledTimes(1)
  })

  it('never shows a key whose setup failed, and tries that key again', async () => {
    const generateKey = vi
      .spyOn(encryptionService, 'generateKey')
      .mockResolvedValueOnce('key_refused-first')
      .mockResolvedValueOnce('key_generated-again')
    vi.spyOn(setupMode, 'determineGeneratedKeySetupMode').mockResolvedValue(
      'recoverExisting',
    )
    baseProps.onSetupComplete.mockResolvedValueOnce({
      ok: false,
      reason: 'setup_failed',
    })
    render(<CloudSyncSetupModal {...baseProps} />)

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    fireEvent.click(
      await screen.findByRole('button', { name: 'Generate Encryption Key' }),
    )
    expect(
      await screen.findByRole('heading', { name: 'Setup Failed' }),
    ).toBeInTheDocument()
    expect(screen.queryByText('key_refused-first')).not.toBeInTheDocument()

    baseProps.onSetupComplete.mockResolvedValue({ ok: true })
    fireEvent.click(screen.getByRole('button', { name: 'Go Back' }))
    fireEvent.click(
      await screen.findByRole('button', { name: 'Generate Encryption Key' }),
    )
    expect(await screen.findByText('key_refused-first')).toBeInTheDocument()
    expect(baseProps.onSetupComplete.mock.calls).toEqual([
      ['key_refused-first', 'recoverExisting', undefined],
      ['key_refused-first', 'recoverExisting', undefined],
    ])
    expect(generateKey).toHaveBeenCalledTimes(1)
  })

  it('disables intro actions while passkey setup is in progress', () => {
    render(
      <CloudSyncSetupModal
        {...baseProps}
        onSetupWithPasskey={vi.fn(async () => true)}
        isPasskeySetupBusy
      />,
    )

    expect(screen.getByRole('button', { name: 'Setting up...' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Maybe later' })).toBeDisabled()
  })

  it('bypasses the intro for passkey recovery', () => {
    render(
      <CloudSyncSetupModal
        {...baseProps}
        passkeyRecoveryNeeded
        onRecoverWithPasskey={vi.fn()}
        onSetupNewKey={vi.fn()}
      />,
    )

    expect(
      screen.getByRole('heading', { name: 'Unlock Your Chats' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Encrypted Backups & Sync' }),
    ).not.toBeInTheDocument()
  })

  it('bypasses the intro for manual recovery', () => {
    render(<CloudSyncSetupModal {...baseProps} manualRecoveryNeeded />)

    expect(
      screen.getByRole('heading', { name: 'Encryption Key' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Encrypted Backups & Sync' }),
    ).not.toBeInTheDocument()
  })

  it('explains passkey failures while starting fresh', async () => {
    const error = new PasskeyTimeoutError()
    render(
      <CloudSyncSetupModal
        {...baseProps}
        passkeyRecoveryNeeded
        onRecoverWithPasskey={vi.fn()}
        onSetupNewKey={vi.fn().mockRejectedValue(error)}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Start Fresh' }))
    fireEvent.click(
      await screen.findByRole('button', { name: 'Yes, start fresh' }),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: 'Delete and start fresh' }),
    )

    expect(
      await screen.findByRole('heading', { name: 'Passkey Setup Timed Out' }),
    ).toBeInTheDocument()
    expect(screen.getByText(error.message)).toBeInTheDocument()
  })

  it('asks again over the registry as it is now when the key changed on another device', async () => {
    baseProps.readStartFreshConfirmation
      .mockResolvedValueOnce({ etag: 'E1' })
      .mockResolvedValueOnce({ etag: 'E2' })
    const onSetupNewKey = vi
      .fn<(startFresh: StartFreshConfirmation) => Promise<string | null>>()
      .mockRejectedValueOnce(new KeyChangedElsewhereError())
      .mockResolvedValueOnce('key_started-fresh')
    render(
      <CloudSyncSetupModal
        {...baseProps}
        passkeyRecoveryNeeded
        onRecoverWithPasskey={vi.fn()}
        onSetupNewKey={onSetupNewKey}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Start Fresh' }))
    const confirm = await screen.findByRole('button', {
      name: 'Yes, start fresh',
    })
    await waitFor(() => expect(confirm).toBeEnabled())
    fireEvent.click(confirm)
    fireEvent.click(
      await screen.findByRole('button', { name: 'Delete and start fresh' }),
    )

    expect(
      await screen.findByText(
        setupMode.describeCloudKeySetupFailure('key_changed').description,
      ),
    ).toBeInTheDocument()
    const again = screen.getByRole('button', { name: 'Yes, start fresh' })
    await waitFor(() => expect(again).toBeEnabled())
    fireEvent.click(again)
    fireEvent.click(
      await screen.findByRole('button', { name: 'Delete and start fresh' }),
    )

    expect(await screen.findByText('key_started-fresh')).toBeInTheDocument()
    expect(onSetupNewKey.mock.calls).toEqual([
      [{ etag: 'E1' }],
      [{ etag: 'E2' }],
    ])
  })

  it('starts fresh only after a second confirmation', async () => {
    const onSetupNewKey = vi.fn(async () => 'key_started-fresh')
    render(
      <CloudSyncSetupModal
        {...baseProps}
        passkeyRecoveryNeeded
        onRecoverWithPasskey={vi.fn()}
        onSetupNewKey={onSetupNewKey}
      />,
    )
    const confirmOnce = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Start Fresh' }))
      const confirm = await screen.findByRole('button', {
        name: 'Yes, start fresh',
      })
      await waitFor(() => expect(confirm).toBeEnabled())
      fireEvent.click(confirm)
      return screen.findByRole('button', { name: 'Delete and start fresh' })
    }

    // Going back is where the first confirmation was, for a double click.
    const place = (button: HTMLElement) =>
      [...button.parentElement!.children].indexOf(button)
    fireEvent.click(screen.getByRole('button', { name: 'Start Fresh' }))
    const first = place(
      await screen.findByRole('button', { name: 'Yes, start fresh' }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Go Back' }))
    await screen.findByRole('heading', { name: 'Unlock Your Chats' })
    await confirmOnce()
    expect(place(screen.getByRole('button', { name: 'Go Back' }))).toBe(first)
    fireEvent.click(screen.getByRole('button', { name: 'Go Back' }))
    await screen.findByRole('heading', { name: 'Unlock Your Chats' })
    expect(onSetupNewKey).not.toHaveBeenCalled()

    fireEvent.click(await confirmOnce())
    expect(await screen.findByText('key_started-fresh')).toBeInTheDocument()
    expect(onSetupNewKey).toHaveBeenCalledExactlyOnceWith({ etag: 'E1' })
  })

  it.each([
    ['a passkey', { passkeyRecoveryNeeded: true }],
    ['no passkey', { manualRecoveryNeeded: true }],
    ['recovery not yet known', {}],
  ] as const)(
    'asks for the new key after a reset elsewhere with %s, and does not offer another beside it',
    async (_, recovery) => {
      render(
        <CloudSyncSetupModal
          {...baseProps}
          {...(recovery as { passkeyRecoveryNeeded: true })}
          resetElsewhere
          onRecoverWithPasskey={vi.fn()}
          onSetupNewKey={vi.fn()}
        />,
      )

      expect(
        screen.getByRole('heading', { name: 'Cloud Sync Was Reset' }),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Enter New Key' }),
      ).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Start Fresh' }),
      ).not.toBeInTheDocument()

      fireEvent.click(
        screen.getByRole('button', { name: "I don't have the new key" }),
      )
      expect(
        await screen.findByRole('button', { name: 'Yes, start fresh' }),
      ).toBeInTheDocument()
    },
  )

  it('stays where the user went back to when the registry read fails after', async () => {
    let failRead!: (error: Error) => void
    baseProps.readStartFreshConfirmation.mockReturnValue(
      new Promise((_, reject) => {
        failRead = reject
      }),
    )
    render(
      <CloudSyncSetupModal
        {...baseProps}
        passkeyRecoveryNeeded
        onRecoverWithPasskey={vi.fn()}
        onSetupNewKey={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Start Fresh' }))
    expect(
      await screen.findByRole('button', { name: 'Yes, start fresh' }),
    ).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Go Back' }))
    await screen.findByRole('heading', { name: 'Unlock Your Chats' })
    await act(async () => {
      failRead(new Error('registry unreachable'))
    })

    expect(
      screen.getByRole('heading', { name: 'Unlock Your Chats' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Setup Failed' }),
    ).not.toBeInTheDocument()
  })

  it('does not restrict the native recovery-key file picker', async () => {
    render(<CloudSyncSetupModal {...baseProps} manualRecoveryNeeded />)

    fireEvent.click(
      screen.getByRole('button', { name: 'Restore Encryption Key' }),
    )
    await screen.findByRole('heading', { name: 'Restore Encryption Key' })

    const fileInput =
      document.querySelector<HTMLInputElement>('input[type="file"]')
    expect(fileInput?.accept).toBe('')
  })
})
