import { ArtifactsModal } from '@/components/chat/artifacts-modal'
import { ConfirmedDeleteButton } from '@/components/chat/confirmed-delete-button'
import { cn } from '@/components/ui/utils'
import { PROJECT_COLORS } from '@/constants/project-colors'
import { toast } from '@/hooks/use-toast'
import { exportProjectArchive } from '@/services/harness/archives'
import { useHarness } from '@/services/harness/provider'
import type { Project, UpdateProjectData } from '@/types/project'
import { Dialog } from '@headlessui/react'
import { NoSymbolIcon } from '@heroicons/react/24/outline'
import {
  TfBoxCheckmark,
  TfBoxX,
  TfDocumentWithCode,
  TfDownload,
  TfSetting,
} from '@tinfoilsh/tinfoil-icons'
import { useState } from 'react'
import { useProject } from './project-context'

const ACTION_CLASS =
  'flex w-full items-center gap-2 rounded-lg border border-transparent px-2 py-2 text-left font-aeonik text-sm font-medium text-content-secondary transition-colors hover:border-border-subtle hover:bg-surface-chat hover:text-content-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50'
const FIELD_CLASS =
  'mt-2 block w-full resize-y rounded-md border border-border-subtle bg-surface-raised px-3 py-2 font-aeonik-fono text-base font-normal text-content-primary placeholder:text-content-muted focus:outline-none focus:ring-2 focus:ring-ring sm:text-sm'
const SWATCH_CLASS =
  'flex h-8 w-8 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:ring-2 aria-pressed:ring-highlight aria-pressed:ring-offset-2 aria-pressed:ring-offset-surface-sidebar'

type ProjectCallbacks = {
  isDarkMode: boolean
  onExitProject: () => void
  onDeleteProjectChats?: (projectId: string) => Promise<void>
  onNewChat: () => void
}

export function ProjectActions({
  project,
  showArtifacts,
  onOpenChat,
  ...callbacks
}: ProjectCallbacks & {
  project: Project | null
  showArtifacts: boolean
  onOpenChat: (id: string) => void
}) {
  const [dialog, setDialog] = useState<'settings' | 'artifacts' | null>(null)
  const close = () => setDialog(null)
  return (
    <div className="flex-none space-y-1 px-2">
      {/* Project Settings Dropdown */}
      <button
        type="button"
        aria-haspopup="dialog"
        disabled={!project}
        onClick={() => setDialog('settings')}
        className={ACTION_CLASS}
      >
        <TfSetting className="h-4 w-4" aria-hidden="true" />
        Project Settings
      </button>
      {project && dialog === 'settings' && (
        <ProjectSettingsDialog
          project={project}
          onClose={close}
          {...callbacks}
        />
      )}
      {/* Artifacts Section */}
      {showArtifacts && (
        <>
          <button
            type="button"
            aria-haspopup="dialog"
            disabled={!project}
            onClick={() => setDialog('artifacts')}
            className={ACTION_CLASS}
          >
            <TfDocumentWithCode className="h-4 w-4" aria-hidden="true" />
            Artifacts
          </button>
          {project && (
            <ArtifactsModal
              isOpen={dialog === 'artifacts'}
              projectId={project.id}
              onClose={close}
              onOpenChat={onOpenChat}
            />
          )}
        </>
      )}
    </div>
  )
}

function ProjectSettingsDialog({
  project,
  isDarkMode,
  onClose,
  onExitProject,
  onDeleteProjectChats,
  onNewChat,
}: ProjectCallbacks & { project: Project; onClose: () => void }) {
  const { updateProject, deleteProject } = useProject()
  const { session, keyReady } = useHarness()
  const [edits, setEdits] = useState<UpdateProjectData>({})
  const [pending, setPending] = useState<
    'save' | 'clear' | 'delete' | 'export' | null
  >(null)
  const canExportProject = Boolean(session?.features.projectExport && keyReady)
  const { description, systemInstructions, color } = { ...project, ...edits }
  const changed = Object.keys(edits).length > 0

  function edit(field: keyof UpdateProjectData, value: string) {
    setEdits((current) => {
      const next = { ...current }
      if (value === (project[field] ?? '')) delete next[field]
      else next[field] = value
      return next
    })
  }

  async function save() {
    setPending('save')
    try {
      await updateProject(project.id, edits)
      onClose()
    } catch {
      toast({
        title: 'Failed to save project settings',
        description:
          'The project settings could not be saved. Please try again.',
        variant: 'destructive',
      })
      setPending(null)
    }
  }

  async function removeProject() {
    setPending('delete')
    try {
      await deleteProject(project.id)
      onClose()
      onExitProject()
    } catch {
      toast({
        title: 'Failed to delete project',
        description: 'The project could not be deleted. Please try again.',
        variant: 'destructive',
      })
      setPending(null)
    }
  }

  async function exportProject() {
    setPending('export')
    try {
      const { warnings } = await exportProjectArchive(project.id, project.name)
      if (warnings.length > 0) {
        toast({
          title: 'Project exported with notes',
          description: warnings.join(' '),
        })
      }
    } catch {
      toast({
        title: 'Failed to export project',
        description: 'The project could not be exported. Please try again.',
        variant: 'destructive',
      })
    } finally {
      setPending(null)
    }
  }

  async function clearChats() {
    if (!onDeleteProjectChats) return
    setPending('clear')
    try {
      await onDeleteProjectChats(project.id)
      // The currently open chat may have been one of the deleted chats, so
      // start a fresh blank chat in this project.
      onNewChat()
      if (changed) setPending(null)
      else onClose()
    } catch {
      toast({
        title: 'Failed to delete project chats',
        description:
          'The chats in this project could not be deleted. Please try again.',
        variant: 'destructive',
      })
      setPending(null)
    }
  }

  return (
    <Dialog
      open
      onClose={() => {
        if (!pending) onClose()
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4"
    >
      <Dialog.Panel className="flex max-h-full w-full max-w-lg flex-col overflow-hidden rounded-site-lg border border-border-subtle bg-surface-sidebar font-aeonik text-content-primary shadow-xl sm:max-h-[90dvh]">
        <div className="flex shrink-0 items-center gap-3 border-b border-border-subtle px-4 py-3 sm:px-5 sm:py-4">
          <div className="min-w-0 flex-1">
            <Dialog.Title className="text-lg font-medium">
              Project Settings
            </Dialog.Title>
            <Dialog.Description className="truncate text-sm text-content-muted">
              {project.name}
            </Dialog.Description>
          </div>
          <button
            type="button"
            aria-label="Close project settings"
            onClick={onClose}
            disabled={!!pending}
            className="rounded-md p-1 text-content-muted hover:bg-surface-chat hover:text-content-primary focus-visible:ring-2 focus-visible:ring-ring"
          >
            <TfBoxX className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain">
          <fieldset
            disabled={!!pending}
            className="min-w-0 space-y-4 p-4 text-sm font-medium sm:space-y-5 sm:p-5"
          >
            {/* Description */}
            <label className="block">
              Project description
              <textarea
                value={description}
                onChange={(e) => edit('description', e.target.value)}
                placeholder="Describe your project and goals..."
                rows={3}
                className={FIELD_CLASS}
              />
            </label>
            {/* Response Instructions */}
            <label className="block">
              Response instructions
              <textarea
                value={systemInstructions}
                onChange={(e) => edit('systemInstructions', e.target.value)}
                placeholder="Specific response preferences or instructions..."
                rows={3}
                className={cn(FIELD_CLASS, 'sm:min-h-24')}
              />
            </label>
            {/* Color */}
            <fieldset>
              <legend>Color</legend>
              <div className="mt-3 flex flex-wrap gap-2 sm:gap-3">
                {PROJECT_COLORS.map(({ id, label, hex }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => edit('color', color === id ? '' : id)}
                    title={label}
                    aria-label={label}
                    aria-pressed={color === id}
                    className={SWATCH_CLASS}
                    style={{ backgroundColor: hex }}
                  >
                    {color === id && (
                      <TfBoxCheckmark
                        className="h-4 w-4 text-black/70"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => edit('color', '')}
                  title="No color"
                  aria-label="No color"
                  aria-pressed={!color}
                  className={cn(
                    SWATCH_CLASS,
                    'border border-border-strong text-content-muted',
                  )}
                >
                  <NoSymbolIcon className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </fieldset>
            {canExportProject && (
              <div className="flex flex-col gap-3 border-t border-border-subtle pt-4 sm:flex-row sm:items-center sm:justify-between sm:pt-5">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-content-primary">
                    Export project
                  </div>
                  <p className="mt-0.5 text-xs font-normal text-content-muted">
                    Download chats, documents, and artifacts as a ZIP archive.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={exportProject}
                  disabled={!!pending}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-border-subtle bg-surface-raised px-3.5 py-2 text-sm font-medium text-content-primary transition-colors hover:bg-surface-chat focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <TfDownload className="h-4 w-4" aria-hidden="true" />
                  {pending === 'export' ? 'Exporting…' : 'Export'}
                </button>
              </div>
            )}
            {/* Danger zone */}
            <div className="grid gap-2 border-t border-border-subtle pt-4 sm:grid-cols-2 sm:gap-3 sm:pt-5 [&>button]:w-full">
              {onDeleteProjectChats && (
                <ConfirmedDeleteButton
                  label="Delete all chats"
                  pendingLabel="Deleting chats…"
                  title="Delete all chats in this project?"
                  message="The project and its documents will stay. Deleting the chats cannot be undone."
                  isPending={pending === 'clear'}
                  isDarkMode={isDarkMode}
                  onConfirm={clearChats}
                />
              )}
              <ConfirmedDeleteButton
                label="Delete project"
                pendingLabel="Deleting project…"
                title="Delete this project?"
                message="This deletes the project and its documents. Your chats will stay. This cannot be undone."
                isPending={pending === 'delete'}
                isDarkMode={isDarkMode}
                onConfirm={removeProject}
              />
            </div>
          </fieldset>
        </div>
        <div className="flex shrink-0 justify-end gap-3 border-t border-border-subtle px-4 py-3 text-sm font-medium sm:px-5 sm:py-4">
          <button
            type="button"
            onClick={onClose}
            disabled={!!pending}
            className="rounded-lg border border-border-subtle px-4 py-2 hover:bg-surface-chat focus-visible:ring-2 focus-visible:ring-ring"
          >
            Cancel
          </button>
          {/* Save button */}
          <button
            type="button"
            onClick={save}
            disabled={!!pending || !changed}
            className="rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          >
            {pending === 'save' ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </Dialog.Panel>
    </Dialog>
  )
}
