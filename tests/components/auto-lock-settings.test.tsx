import { AutoLockSettings } from '@/components/auto-lock/auto-lock-settings'
import { authTokenManager } from '@/services/auth'
import { encryptionService } from '@/services/encryption/encryption-service'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { verifyPinLock, type PinLockBundle } from '@tinfoilsh/passkey-kit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const reloadMock = vi.fn().mockResolvedValue(undefined)
let publicMetadata: Record<string, unknown> = {}

vi.mock('@clerk/react', () => ({
  useUser: () => ({
    user: { id: 'user_settings_pin', publicMetadata, reload: reloadMock },
  }),
}))

describe('AutoLockSettings two-step PIN flow', () => {
  beforeEach(async () => {
    publicMetadata = {}
    localStorage.clear()
    encryptionService.clearKey({ persist: false })
    reloadMock.mockReset().mockResolvedValue(undefined)
    authTokenManager.initialize(async () => 'settings-jwt')
  })

  afterEach(() => {
    authTokenManager.reset()
  })

  it('reveals confirm PIN only after 4 digits on the same persistent input, supports Back, and saves on match', async () => {
    const dek = await encryptionService.generateKey()
    await encryptionService.setKey(dek)

    let saved: { timeout_minutes: number; pin_bundle: PinLockBundle } | null =
      null
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        expect(String(input)).toMatch(/\/api\/app\/auto-lock$/)
        expect(init?.method).toBe('PUT')
        saved = JSON.parse(String(init?.body ?? '{}'))
        return Response.json({ auto_lock: saved })
      }),
    )

    render(<AutoLockSettings isDarkMode isSignedIn />)

    fireEvent.click(
      screen.getByRole('button', { name: 'Set up auto-lock PIN' }),
    )
    fireEvent.click(screen.getByRole('radio', { name: '3 min' }))

    // Only Choose PIN is visible initially; Confirm is hidden.
    const input = screen.getByLabelText('New PIN')
    expect(screen.getByText('Choose a 4-digit PIN')).toBeInTheDocument()
    expect(
      screen.queryByText('Confirm your 4-digit PIN'),
    ).not.toBeInTheDocument()

    // Enter 4 digits one by one; input keeps the same DOM node into confirm.
    for (const value of ['2', '25', '258']) {
      fireEvent.change(input, { target: { value } })
      expect(input).toHaveValue(value)
      expect(screen.queryByLabelText('Confirm PIN')).not.toBeInTheDocument()
    }
    fireEvent.change(input, { target: { value: '2580' } })

    const confirmInput = await screen.findByLabelText('Confirm PIN')
    expect(confirmInput).toBe(input)
    expect(confirmInput).toHaveValue('')

    // Going Back returns to Choose PIN.
    const back = screen.getByRole('button', { name: 'Back' })
    back.focus()
    fireEvent.click(back)
    expect(await screen.findByLabelText('New PIN')).toBe(input)
    expect(input).toHaveFocus()

    // Complete both steps with matching PIN.
    fireEvent.change(input, { target: { value: '1357' } })
    const confirmAgain = await screen.findByLabelText('Confirm PIN')
    fireEvent.change(confirmAgain, { target: { value: '1357' } })

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Auto-lock enabled.',
      ),
    )
    expect(reloadMock).toHaveBeenCalledOnce()
    expect(saved).not.toBeNull()
    expect(saved!.timeout_minutes).toBe(3)
    expect(await verifyPinLock(saved!.pin_bundle, '1357')).toBe(true)
  })
})
