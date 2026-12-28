import { RetiredKeys } from '@/components/chat/retired-keys'
import { encryptionService } from '@/services/encryption/encryption-service'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

const OLD_KEY = `key_${'ar'.repeat(32)}`

it('copies an old key, and deletes it only once confirmed', async () => {
  await encryptionService.setKey(OLD_KEY)
  encryptionService.retireHeldKeys(OLD_KEY)
  const writeText = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockResolvedValue()
  render(<RetiredKeys isDarkMode={false} />)

  fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
  await waitFor(() =>
    expect(writeText).toHaveBeenCalledExactlyOnceWith(OLD_KEY),
  )

  fireEvent.click(screen.getByRole('button', { name: 'Delete old key' }))
  const dialog = await screen.findByRole('dialog')
  expect(encryptionService.getRetiredKeys()).toHaveLength(1)

  const buttons = [...dialog.querySelectorAll('button')]
  fireEvent.click(
    buttons.find((button) => /delete/i.test(button.textContent ?? ''))!,
  )
  await waitFor(() => expect(encryptionService.getRetiredKeys()).toEqual([]))
  expect(
    screen.queryByRole('region', { name: 'Old keys' }),
  ).not.toBeInTheDocument()
})
