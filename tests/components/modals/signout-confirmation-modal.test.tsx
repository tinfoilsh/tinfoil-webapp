import { SignoutConfirmationModal } from '@/components/modals/signout-confirmation-modal'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

const PERSONAL_KEY = `key_${'a1'.repeat(32)}`
const ACME_KEY = `key_${'b2'.repeat(32)}`

let downloads: { name: string; blob: Blob }[] = []

beforeEach(() => {
  downloads = []
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    downloads.push({ name: '', blob: blob as Blob })
    return `blob:key-${downloads.length}`
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads[downloads.length - 1].name = this.download
  })
})

it('offers the key of every workspace on the device for download', async () => {
  render(
    <SignoutConfirmationModal
      isOpen
      onDone={vi.fn()}
      isDarkMode={false}
      encryptionKeys={[
        { workspace: null, key: PERSONAL_KEY },
        { workspace: { org: 'org_acme', name: 'Acme' }, key: ACME_KEY },
      ]}
    />,
  )

  fireEvent.click(screen.getByRole('button', { name: 'Download Personal Key' }))
  fireEvent.click(screen.getByRole('button', { name: 'Download Acme Key' }))

  expect(downloads.map(({ name }) => name)).toEqual([
    expect.stringMatching(/^tinfoil-chat-key-\d{4}-\d{2}-\d{2}\.pem$/),
    expect.stringMatching(/^tinfoil-chat-key-org_acme-\d{4}-\d{2}-\d{2}\.pem$/),
  ])
  expect(await Promise.all(downloads.map(({ blob }) => blob.text()))).toEqual([
    expect.stringContaining('a1'.repeat(32)),
    expect.stringContaining('b2'.repeat(32)),
  ])
  expect(
    screen.getByRole('button', { name: 'Personal Key Downloaded' }),
  ).toBeDisabled()
  expect(
    screen.getByRole('button', { name: 'Acme Key Downloaded' }),
  ).toBeDisabled()
})
