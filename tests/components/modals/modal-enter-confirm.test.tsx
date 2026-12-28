import { ConfirmDialog } from '@/components/chat/components/confirm-dialog'
import { AddToProjectContextModal } from '@/components/modals/add-to-project-context-modal'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Modal, ModalTitle } from '@/components/ui/modal'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

describe('Enter-to-confirm on modals and dialogs', () => {
  it('activates the primary solid button in Modal on Enter without hijacking textareas, radios, or secondary buttons', async () => {
    const onContinue = vi.fn()
    const onLater = vi.fn()
    const onClose = vi.fn()

    render(
      <Modal isOpen onClose={onClose}>
        <ModalTitle>Set up Cloud Sync</ModalTitle>
        <input aria-label="Passphrase" />
        <input type="radio" aria-label="Option A" />
        <input type="checkbox" aria-label="Include details" />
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
    fireEvent.keyDown(screen.getByLabelText('Option A'), { key: 'Enter' })
    fireEvent.keyDown(screen.getByLabelText('Include details'), {
      key: 'Enter',
    })
    fireEvent.keyDown(screen.getByRole('button', { name: 'Maybe later' }), {
      key: 'Enter',
    })
    expect(onContinue).toHaveBeenCalledTimes(2)
  })

  it('respects IME composition and native form submit controls', async () => {
    const onContinue = vi.fn()
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault())
    const onClose = vi.fn()

    render(
      <Modal isOpen onClose={onClose}>
        <ModalTitle>Search</ModalTitle>
        <form onSubmit={onSubmit}>
          <input aria-label="Query" />
          <button type="submit">Go</button>
        </form>
        <Button variant="solid" onClick={onContinue}>
          Continue
        </Button>
      </Modal>,
    )

    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())

    const queryInput = screen.getByLabelText('Query')
    fireEvent.keyDown(queryInput, { key: 'Enter', isComposing: true })
    fireEvent.keyDown(queryInput, { key: 'Enter', keyCode: 229 })
    fireEvent.keyDown(queryInput, { key: 'Enter' })
    expect(onContinue).not.toHaveBeenCalled()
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
      <Modal isOpen onClose={onClose}>
        <ModalTitle>Upgrade</ModalTitle>
        <button
          type="button"
          disabled
          onClick={onSubscribe}
          className="bg-primary text-primary-foreground"
        >
          Subscribe
        </button>
      </Modal>,
    )

    fireEvent.keyDown(document.body, { key: 'Enter' })
    expect(onSubscribe).toHaveBeenCalledTimes(1)

    rerender(
      <Modal isOpen onClose={onClose}>
        <ModalTitle>Upgrade</ModalTitle>
        <button
          type="button"
          aria-disabled="true"
          onClick={onSubscribe}
          className="bg-primary text-primary-foreground"
        >
          Subscribe
        </button>
      </Modal>,
    )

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

  it('supports Enter-to-confirm and enterToConfirm opt-out on DialogContent', () => {
    const onContinue = vi.fn()

    const { rerender } = render(
      <Dialog open>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm</DialogTitle>
            <DialogDescription>Proceed with action.</DialogDescription>
          </DialogHeader>
          <Button variant="solid" onClick={onContinue}>
            Continue
          </Button>
        </DialogContent>
      </Dialog>,
    )

    fireEvent.keyDown(document.body, { key: 'Enter' })
    expect(onContinue).toHaveBeenCalledTimes(1)

    rerender(
      <Dialog open>
        <DialogContent enterToConfirm={false}>
          <DialogHeader>
            <DialogTitle>Confirm</DialogTitle>
            <DialogDescription>Proceed with action.</DialogDescription>
          </DialogHeader>
          <Button variant="solid" onClick={onContinue}>
            Continue
          </Button>
        </DialogContent>
      </Dialog>,
    )

    fireEvent.keyDown(document.body, { key: 'Enter' })
    expect(onContinue).toHaveBeenCalledTimes(1)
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
