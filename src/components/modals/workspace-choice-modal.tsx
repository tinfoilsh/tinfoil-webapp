import { Modal, ModalDescription, ModalTitle } from '@/components/ui/modal'
import type { OrgWorkspace } from '@/services/workspaces'
import { TfBuilding, TfPerson } from '@tinfoilsh/tinfoil-icons'

interface WorkspaceChoiceModalProps {
  isOpen: boolean
  // The organization workspaces offered, listed before the personal one.
  workspaces: OrgWorkspace[]
  onChoose: (workspace: OrgWorkspace | null) => void
  onDismiss: () => void
}

export function WorkspaceChoiceModal({
  isOpen,
  workspaces,
  onChoose,
  onDismiss,
}: WorkspaceChoiceModalProps) {
  return (
    <Modal isOpen={isOpen} onClose={onDismiss}>
      <ModalTitle className="pr-8 text-xl font-semibold">
        Choose a workspace
      </ModalTitle>
      <ModalDescription className="mt-1">
        You can switch workspaces later from the account menu.
      </ModalDescription>

      <ul className="mt-5 divide-y divide-border-subtle overflow-hidden rounded-lg border border-border-subtle">
        {[...workspaces, null].map((workspace) => {
          const Icon = workspace ? TfBuilding : TfPerson
          return (
            <li key={workspace?.org ?? 'personal'}>
              <button
                type="button"
                onClick={() => onChoose(workspace)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-chat focus:outline-none focus-visible:bg-surface-chat focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span className="flex h-10 w-10 flex-none items-center justify-center rounded-lg border border-border-subtle bg-surface-muted text-content-secondary">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-aeonik text-sm font-semibold text-content-primary">
                    {workspace?.name ?? 'Personal'}
                  </span>
                  <span className="block truncate text-xs text-content-secondary">
                    {workspace
                      ? 'Organization workspace'
                      : 'Personal workspace'}
                  </span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </Modal>
  )
}
