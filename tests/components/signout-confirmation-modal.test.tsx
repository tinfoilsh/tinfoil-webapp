import { SignoutConfirmationModal } from '@/components/modals/signout-confirmation-modal'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

it('downloads each old key of one reset under a name of its own', () => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:key')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const names: string[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    names.push(this.download)
  })
  const retiredAt = '2026-12-15T20:27:38Z'
  render(
    <SignoutConfirmationModal
      isOpen
      onDone={vi.fn()}
      isDarkMode={false}
      encryptionKeys={['ar', 'as'].map((pair) => ({
        workspace: null,
        key: `key_${pair.repeat(32)}`,
        retiredAt,
      }))}
    />,
  )

  for (const number of [1, 2])
    fireEvent.click(
      screen.getByRole('button', {
        name: `Download Old ${number} (2026-12-15) Key`,
      }),
    )

  expect(names).toEqual([
    'tinfoil-chat-key-old-1-2026-12-15.pem',
    'tinfoil-chat-key-old-2-2026-12-15.pem',
  ])
})
