import { Modal, ModalTitle } from '@/components/ui/modal'
import type { WorkspaceKey } from '@/utils/signout-cleanup'
import { TfBoxCheckmark, TfDownload } from '@tinfoilsh/tinfoil-icons'
import { useCallback, useState } from 'react'

interface SignoutConfirmationModalProps {
  isOpen: boolean
  /** Called when the user clicks "Done" — caller should delete the key + reload */
  onDone: () => void
  // The key of every workspace on this device.
  encryptionKeys: WorkspaceKey[]
  isDarkMode: boolean
}

const PERSONAL_WORKSPACE = 'personal'
const workspaceOf = (workspace: WorkspaceKey['workspace']) =>
  workspace?.org ?? PERSONAL_WORKSPACE

export function SignoutConfirmationModal({
  isOpen,
  onDone,
  encryptionKeys,
  isDarkMode,
}: SignoutConfirmationModalProps) {
  // Theme now derives from global CSS variables; keep prop for compatibility.
  void isDarkMode
  const [downloadedKeys, setDownloadedKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  const hasDownloadedKey =
    encryptionKeys.length > 0 &&
    encryptionKeys.every(({ workspace }) =>
      downloadedKeys.has(workspaceOf(workspace)),
    )
  // Each key is named for its workspace when the device holds several.
  const named = encryptionKeys.length > 1

  const downloadKeyAsPEM = useCallback(({ workspace, key }: WorkspaceKey) => {
    // Convert the key to PEM format
    const pemContent = `-----BEGIN TINFOIL CHAT ENCRYPTION KEY-----
${key.replace('key_', '')}
-----END TINFOIL CHAT ENCRYPTION KEY-----`

    // Create blob and trigger download
    const blob = new Blob([pemContent], { type: 'application/x-pem-file' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `tinfoil-chat-key-${workspace ? `${workspace.org}-` : ''}${new Date().toISOString().split('T')[0]}.pem`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)

    setDownloadedKeys((previous) =>
      new Set(previous).add(workspaceOf(workspace)),
    )
  }, [])

  return (
    <Modal
      isOpen={isOpen}
      onClose={onDone}
      dismissible={false}
      showCloseButton={false}
    >
      <ModalTitle>Save Your Encryption Key</ModalTitle>

      <div className="mt-4 space-y-5">
        {/* Explanation */}
        <div className="rounded-lg border border-border-subtle bg-surface-chat p-4">
          <p className="text-sm text-content-secondary">
            {named
              ? "You've been signed out. Download the encryption key of each workspace to keep access to its chats on other devices."
              : "You've been signed out. Download your encryption key to keep access to your chats on other devices."}
          </p>
        </div>

        {/* Download Key */}
        {encryptionKeys.map((workspaceKey) => {
          const id = workspaceOf(workspaceKey.workspace)
          const downloaded = downloadedKeys.has(id)
          const name = workspaceKey.workspace?.name ?? 'Personal'
          return (
            <div key={id}>
              <button
                onClick={() => downloadKeyAsPEM(workspaceKey)}
                disabled={downloaded}
                className={`flex w-full items-center justify-center gap-2 rounded-lg border px-4 py-3 text-sm font-medium transition-all ${
                  downloaded
                    ? 'cursor-not-allowed border-brand-accent-dark/40 bg-brand-accent-dark/10 text-brand-accent-dark dark:border-brand-accent-light/40 dark:bg-brand-accent-light/10 dark:text-brand-accent-light'
                    : 'border-tinfoil-oak/40 bg-tinfoil-oak text-brand-dark hover:bg-tinfoil-oak-hover'
                }`}
              >
                {downloaded ? (
                  <>
                    <TfBoxCheckmark className="h-4 w-4" aria-hidden="true" />
                    {named ? `${name} Key Downloaded` : 'Key Downloaded'}
                  </>
                ) : (
                  <>
                    <TfDownload className="hidden h-4 w-4 sm:block" />
                    {named ? `Download ${name} Key` : 'Download Encryption Key'}
                  </>
                )}
              </button>
            </div>
          )
        })}

        {/* Done button — highlighted only after key is downloaded */}
        <button
          onClick={onDone}
          className={`w-full rounded-lg border px-4 py-3 text-sm font-medium transition-all ${
            hasDownloadedKey
              ? 'border-tinfoil-oak/40 bg-tinfoil-oak text-brand-dark hover:bg-tinfoil-oak-hover'
              : 'border-border-subtle bg-surface-chat text-content-muted hover:bg-surface-chat/80'
          }`}
        >
          Done
        </button>
      </div>
    </Modal>
  )
}
