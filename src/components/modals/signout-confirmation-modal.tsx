import { Modal, ModalTitle } from '@/components/ui/modal'
import type { WorkspaceKey } from '@/utils/signout-cleanup'
import { TfBoxCheckmark, TfDownload } from '@tinfoilsh/tinfoil-icons'
import { useCallback, useState } from 'react'

interface SignoutConfirmationModalProps {
  isOpen: boolean
  /** Called when the user clicks "Done" — caller should delete the key + reload */
  onDone: () => void
  // The key of every workspace on this device, and those a start fresh
  // replaced.
  encryptionKeys: WorkspaceKey[]
  isDarkMode: boolean
}

const keyDate = (date: string) => date.split('T')[0]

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
    encryptionKeys.every(({ key }) => downloadedKeys.has(key))
  // Each key is named for its workspace when the device holds several.
  const named =
    new Set(encryptionKeys.map(({ workspace }) => workspace?.org)).size > 1

  const downloadKeyAsPEM = useCallback(
    ({ workspace, key, retiredAt }: WorkspaceKey) => {
      // Convert the key to PEM format
      const pemContent = `-----BEGIN TINFOIL CHAT ENCRYPTION KEY-----
${key.replace('key_', '')}
-----END TINFOIL CHAT ENCRYPTION KEY-----`

      // Create blob and trigger download
      const blob = new Blob([pemContent], { type: 'application/x-pem-file' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `tinfoil-chat-key-${workspace ? `${workspace.org}-` : ''}${retiredAt ? 'old-' : ''}${keyDate(retiredAt ?? new Date().toISOString())}.pem`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(url)

      setDownloadedKeys((previous) => new Set(previous).add(key))
    },
    [],
  )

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
          const { workspace, key, retiredAt } = workspaceKey
          const downloaded = downloadedKeys.has(key)
          const label = [
            named && (workspace?.name ?? 'Personal'),
            retiredAt && `Old (${keyDate(retiredAt)})`,
          ]
            .filter(Boolean)
            .join(' ')
          return (
            <div key={key}>
              <button
                onClick={() => downloadKeyAsPEM(workspaceKey)}
                disabled={downloaded}
                className={`flex w-full items-center justify-center gap-2 rounded-lg border px-4 py-3 text-sm font-medium transition-all ${
                  downloaded
                    ? 'cursor-not-allowed border-highlight/40 bg-highlight/10 text-highlight'
                    : 'border-primary/40 bg-primary text-primary-foreground hover:bg-primary-hover'
                }`}
              >
                {downloaded ? (
                  <>
                    <TfBoxCheckmark className="h-4 w-4" aria-hidden="true" />
                    {label ? `${label} Key Downloaded` : 'Key Downloaded'}
                  </>
                ) : (
                  <>
                    <TfDownload className="hidden h-4 w-4 sm:block" />
                    {label
                      ? `Download ${label} Key`
                      : 'Download Encryption Key'}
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
              ? 'border-primary/40 bg-primary text-primary-foreground hover:bg-primary-hover'
              : 'border-border-subtle bg-surface-chat text-content-muted hover:bg-surface-chat/80'
          }`}
        >
          Done
        </button>
      </div>
    </Modal>
  )
}
