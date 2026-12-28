import { ConfirmDialog } from '@/components/chat/components/confirm-dialog'
import { AddToProjectContextModal } from '@/components/modals/add-to-project-context-modal'
import { Button } from '@/components/ui/button'
import { Modal, ModalTitle } from '@/components/ui/modal'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

describe('Enter-to-confirm on modals and dialogs', () => {
  it('activates the primary solid button in Modal on Enter without hijacking textareas or secondary buttons', async () => {
    const onContinue = vi.fn()
    const onLater = vi.fn()
    const onClose = vi.fn()

    render(
      <Modal isOpen onClose={onClose}>
        <ModalTitle>Set up Cloud Sync</ModalTitle>
        <input aria-label="Passphrase" />
        <textarea aria-label="Notes" />
        <Button variant="landingOutline" onClick={onLater}>
          Maybe later
        </Button>
        <Button variant="solid" onClick={onContinue}>
          Continue
        </Button>
      </Modal>,
    )

    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())

    fireEvent.keyDown(screen.getByLabelText('Passphrase'), { key: 'Enter' })
    expect(onContinue).toHaveBeenCalledTimes(1)
    expect(onLater).not.toHaveBeenCalled()

    fireEvent.keyDown(document.body, { key: 'Enter' })
    expect(onContinue).toHaveBeenCalledTimes(2)

    fireEvent.keyDown(screen.getByLabelText('Notes'), { key: 'Enter' })
    fireEvent.keyDown(screen.getByRole('button', { name: 'Maybe later' }), {
      key: 'Enter',
    })
    expect(onContinue).toHaveBeenCalledTimes(2)
  })

  it('activates a raw bg-primary button in Modal on Enter unless disabled or opted out', async () => {
    const onSubscribe = vi.fn()
    const onClose = vi.fn()

    const { rerender } = render(
      <Modal isOpen onClose={onClose}>
        <ModalTitle>Upgrade</ModalTitle>
        <button
          type="button"
          onClick={onSubscribe}
          className="bg-primary text-primary-foreground"
        >
          Subscribe
        </button>
      </Modal>,
    )

    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())

    fireEvent.keyDown(document.body, { key: 'Enter' })
    expect(onSubscribe).toHaveBeenCalledTimes(1)

    rerender(
      <Modal isOpen onClose={onClose} enterToConfirm={false}>
        <ModalTitle>Upgrade</ModalTitle>
        <button
          type="button"
          onClick={onSubscribe}
          className="bg-primary text-primary-foreground"
        >
          Subscribe
        </button>
      </Modal>,
    )

    fireEvent.keyDown(document.body, { key: 'Enter' })
    expect(onSubscribe).toHaveBeenCalledTimes(1)
  })

  it('confirms non-destructive ConfirmDialog on Enter but does not auto-confirm destructive ones', () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()

    const { rerender } = render(
      <ConfirmDialog
        isOpen
        title="Continue action"
        confirmLabel="Continue"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    )

    fireEvent.keyDown(document.body, { key: 'Enter' })
    expect(onConfirm).toHaveBeenCalledTimes(1)

    rerender(
      <ConfirmDialog
        isOpen
        title="Delete chat"
        confirmLabel="Delete"
        variant="destructive"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    )

    fireEvent.keyDown(document.body, { key: 'Enter' })
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('confirms AddToProjectContextModal on Enter', () => {
    const onConfirm = vi.fn()
    const onClose = vi.fn()

    render(
      <AddToProjectContextModal
        isOpen
        onClose={onClose}
        onConfirm={onConfirm}
        fileName="notes.md"
        projectName="Research"
        isDarkMode={false}
      />,
    )

    fireEvent.keyDown(document.body, { key: 'Enter' })
    expect(onConfirm).toHaveBeenCalledWith(true)
  })
})
