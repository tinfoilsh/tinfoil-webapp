import { cn } from '@/components/ui/utils'
import type { BaseModel } from '@/config/models'
import { acquireInteractionLock } from '@/utils/interaction-lock'
import { StarIcon } from '@heroicons/react/24/outline'
import { StarIcon as StarIconSolid } from '@heroicons/react/24/solid'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import {
  TfBookmark,
  TfBookmarkFilled,
  TfBoxCheckmark,
  TfBoxX,
  TfStars,
  TfTrash,
} from '@tinfoilsh/tinfoil-icons'
import {
  TfArrowLeftAnimated,
  TfPlusAnimated,
  TfToolsAnimated,
  TfWritingAnimated,
} from '@tinfoilsh/tinfoil-icons/animated'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ConfirmDialog } from './components/confirm-dialog'
import { CONSTANTS } from './constants'
import {
  MAX_FAVORITE_PRESETS,
  usePromptLibrary,
  type PresetChanges,
} from './hooks/use-prompt-library'
import {
  EMPTY_PRESET_EDITOR_STATE,
  PresetEditor,
  ensureSystemTags,
  stripSystemTags,
  type PresetEditorState,
} from './prompts/preset-editor'
import {
  describePresetSettings,
  type PresetSettingsSummary,
} from './prompts/preset-settings'
import type { PromptPreset } from './prompts/types'
import { SIDEBAR_OPEN_OFFSET_PX } from './sidebar-layout'

type PromptLibraryModalProps = {
  isOpen: boolean
  onClose: () => void
  activePresetId: string | null
  onSelectPreset: (presetId: string | null) => void
  models: BaseModel[]
  isSidebarOpen?: boolean
  isRightSidebarOpen?: boolean
}

export function PromptLibraryModal({
  isOpen,
  onClose,
  activePresetId,
  onSelectPreset,
  models,
  isSidebarOpen = false,
  isRightSidebarOpen = false,
}: PromptLibraryModalProps) {
  const {
    builtInPresets,
    userPresets,
    allPresets,
    canOverrideReasoning,
    createUserPreset,
    updateUserPreset,
    deleteUserPreset,
    duplicatePreset,
    isFavorite,
    canAddFavorite,
    toggleFavorite,
    defaultPresetId,
    setDefaultPreset,
  } = usePromptLibrary()

  const [selectedId, setSelectedId] = useState<string | null>(
    activePresetId ?? builtInPresets[0]?.id ?? null,
  )
  const [editor, setEditor] = useState<PresetEditorState | null>(null)
  // The prompt as the editor opened it, so saving sends only what changed.
  const editorOpened = useRef<PresetEditorState | null>(null)
  const [mobileView, setMobileView] = useState<'list' | 'detail'>('list')
  const [presetPendingDelete, setPresetPendingDelete] =
    useState<PromptPreset | null>(null)
  const wasOpenRef = useRef(false)

  useEffect(() => {
    if (!isOpen) {
      setEditor(null)
      setMobileView('list')
      wasOpenRef.current = false
      return
    }
    if (!wasOpenRef.current) {
      setSelectedId(activePresetId ?? builtInPresets[0]?.id ?? null)
      setMobileView('list')
      wasOpenRef.current = true
    }
  }, [isOpen, activePresetId, builtInPresets])

  useEffect(() => {
    if (!isOpen) return
    const appRoot = document.getElementById('__next')
    if (!appRoot) return
    return acquireInteractionLock([appRoot], { ariaHidden: true })
  }, [isOpen])

  const selectedPreset = useMemo<PromptPreset | null>(() => {
    if (!selectedId) return null
    return allPresets.find((p) => p.id === selectedId) ?? null
  }, [selectedId, allPresets])

  if (!isOpen) return null

  const leftOffset = isSidebarOpen ? SIDEBAR_OPEN_OFFSET_PX : 0
  const rightOffset = isRightSidebarOpen
    ? CONSTANTS.SETTINGS_SIDEBAR_WIDTH_PX
    : 0

  const handleUseThis = () => {
    if (!selectedPreset) return
    onSelectPreset(selectedPreset.id)
    onClose()
  }

  const handleClearActive = () => {
    onSelectPreset(null)
    onClose()
  }

  const startCreate = () => {
    setEditor({ ...EMPTY_PRESET_EDITOR_STATE })
    setMobileView('detail')
  }

  const toEditorState = (preset: PromptPreset): PresetEditorState => ({
    mode: 'edit',
    presetId: preset.id,
    name: preset.name,
    description: preset.description,
    systemPrompt: stripSystemTags(preset.systemPrompt),
    ...(preset.model !== undefined && { model: preset.model }),
    ...(preset.webSearchEnabled !== undefined && {
      webSearchEnabled: preset.webSearchEnabled,
    }),
    ...(preset.thinkingEnabled !== undefined && {
      thinkingEnabled: preset.thinkingEnabled,
    }),
    ...(preset.reasoningEffort !== undefined && {
      reasoningEffort: preset.reasoningEffort,
    }),
  })

  const openEditor = (preset: PromptPreset) => {
    const opened = toEditorState(preset)
    editorOpened.current = opened
    setEditor(opened)
    setMobileView('detail')
  }

  const startEdit = (preset: PromptPreset) => openEditor(preset)

  const handleDuplicate = (preset: PromptPreset) => {
    const copy = duplicatePreset(preset.id)
    if (copy) {
      setSelectedId(copy.id)
      openEditor(copy)
    }
  }

  const handleDelete = (preset: PromptPreset) => {
    if (preset.isBuiltIn) return
    setPresetPendingDelete(preset)
  }

  const handleConfirmDelete = () => {
    const preset = presetPendingDelete
    if (!preset) return
    deleteUserPreset(preset.id)
    if (selectedId === preset.id) {
      setSelectedId(builtInPresets[0]?.id ?? null)
    }
    if (activePresetId === preset.id) {
      onSelectPreset(null)
    }
    setPresetPendingDelete(null)
  }

  const handleRename = (preset: PromptPreset, nextName: string) => {
    if (preset.isBuiltIn) return
    const trimmed = nextName.trim()
    if (!trimmed || trimmed === preset.name) return
    updateUserPreset(preset.id, { name: trimmed })
  }

  const handleEditorSave = () => {
    if (!editor) return
    const name = editor.name.trim()
    if (!name) return
    const promptWithTags = ensureSystemTags(editor.systemPrompt)
    if (!promptWithTags) return

    const input = {
      name,
      description: editor.description.trim(),
      systemPrompt: promptWithTags,
      model: editor.model,
      webSearchEnabled: editor.webSearchEnabled,
      ...(canOverrideReasoning
        ? {
            thinkingEnabled: editor.thinkingEnabled,
            reasoningEffort: editor.reasoningEffort,
          }
        : {}),
    }
    if (editor.mode === 'create') {
      const created = createUserPreset(input)
      setSelectedId(created.id)
    } else if (editor.presetId) {
      const opened = editorOpened.current
      const changes: PresetChanges = {}
      if (name !== opened?.name.trim()) changes.name = name
      if (input.description !== opened?.description.trim())
        changes.description = input.description
      if (editor.systemPrompt !== opened?.systemPrompt)
        changes.systemPrompt = promptWithTags
      if (editor.model !== opened?.model) changes.model = editor.model
      if (editor.webSearchEnabled !== opened?.webSearchEnabled)
        changes.webSearchEnabled = editor.webSearchEnabled
      if (canOverrideReasoning) {
        if (editor.thinkingEnabled !== opened?.thinkingEnabled)
          changes.thinkingEnabled = editor.thinkingEnabled
        if (editor.reasoningEffort !== opened?.reasoningEffort)
          changes.reasoningEffort = editor.reasoningEffort
      }
      if (Object.keys(changes).length)
        updateUserPreset(editor.presetId, changes)
      setSelectedId(editor.presetId)
    }
    setEditor(null)
  }

  const renderPresetCard = (preset: PromptPreset) => {
    const isSelected = selectedId === preset.id
    const isActive = activePresetId === preset.id
    const isPinned = isFavorite(preset.id)
    const isDefault = defaultPresetId === preset.id
    const Icon = preset.Icon
    return (
      <button
        type="button"
        key={preset.id}
        onClick={() => {
          setSelectedId(preset.id)
          setMobileView('detail')
        }}
        className={cn(
          'group relative flex w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors',
          isSelected
            ? 'border-highlight bg-primary/20'
            : 'border-border-subtle bg-surface-chat-background hover:bg-surface-chat',
        )}
        aria-pressed={isActive}
        aria-current={isSelected ? 'true' : undefined}
      >
        <span className="mt-0.5 flex h-7 w-7 flex-none items-center justify-center rounded-md bg-surface-chat text-content-secondary">
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col pr-5">
          <span className="truncate text-sm font-medium text-content-primary">
            {preset.name}
          </span>
          {preset.description && (
            <span className="mt-0.5 line-clamp-2 text-xs text-content-secondary">
              {preset.description}
            </span>
          )}
        </span>
        {(isPinned || isActive || isDefault) && (
          <span className="absolute right-2 top-2 flex items-center gap-1">
            {isDefault && (
              <>
                <TfBookmarkFilled
                  className="h-3.5 w-3.5 text-highlight"
                  aria-hidden="true"
                />
                <span className="sr-only">Default for new chats</span>
              </>
            )}
            {isPinned && (
              <>
                <StarIconSolid
                  className="h-3.5 w-3.5 text-highlight"
                  aria-hidden="true"
                />
                <span className="sr-only">Favorite</span>
              </>
            )}
            {isActive && (
              <>
                <TfBoxCheckmark
                  className="h-3.5 w-3.5 text-highlight"
                  aria-hidden="true"
                />
                <span className="sr-only">Active</span>
              </>
            )}
          </span>
        )}
      </button>
    )
  }

  return (
    <>
      <DialogPrimitive.Root
        open
        onOpenChange={(nextOpen) => {
          if (!nextOpen) onClose()
        }}
      >
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/50" />
          <div
            className="fixed inset-0 z-50 flex items-center justify-center"
            style={{ left: `${leftOffset}px`, right: `${rightOffset}px` }}
          >
            <DialogPrimitive.Content
              aria-modal="true"
              aria-describedby={undefined}
              onEscapeKeyDown={(e) => {
                if (editor) e.preventDefault()
              }}
              onInteractOutside={(e) => {
                if (editor) e.preventDefault()
              }}
              className="relative z-10 flex h-[85dvh] w-[92vw] max-w-5xl flex-col rounded-site-lg border border-border-subtle bg-surface-sidebar shadow-xl focus:outline-none"
              style={{
                maxWidth: `min(1024px, calc(92vw - ${leftOffset + rightOffset}px))`,
              }}
            >
              <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3 md:px-6 md:py-4">
                <div className="flex min-w-0 items-center gap-2">
                  {mobileView === 'detail' && (
                    <button
                      type="button"
                      onClick={() => {
                        if (editor) {
                          setEditor(null)
                        }
                        setMobileView('list')
                      }}
                      className="-ml-1 flex h-8 w-8 items-center justify-center rounded-lg text-content-secondary transition-colors hover:bg-surface-chat md:hidden"
                      aria-label="Back to library"
                    >
                      <TfArrowLeftAnimated
                        className="h-5 w-5"
                        aria-hidden="true"
                      />
                    </button>
                  )}
                  <TfToolsAnimated
                    className="hidden h-5 w-5 text-content-secondary md:block"
                    aria-hidden="true"
                  />
                  <DialogPrimitive.Title className="truncate text-base font-semibold text-content-primary md:text-lg">
                    {CONSTANTS.PROMPT_LIBRARY_LABEL}
                  </DialogPrimitive.Title>
                </div>
                <button
                  onClick={onClose}
                  className="rounded-lg p-1.5 text-content-secondary transition-colors hover:bg-surface-chat"
                  aria-label="Close prompt library"
                >
                  <TfBoxX className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              <div className="flex min-h-0 flex-1 overflow-hidden">
                <div
                  className={cn(
                    'flex min-h-0 w-full flex-none flex-col md:w-[300px] md:border-r md:border-border-subtle',
                    mobileView === 'detail' ? 'hidden md:flex' : 'flex',
                  )}
                >
                  <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-8">
                    <div className="flex items-center justify-between px-4 pt-4">
                      <span className="text-xs font-semibold text-brand-accent-dark dark:text-brand-accent-light">
                        Built-in
                      </span>
                    </div>
                    <div className="flex flex-col gap-1.5 px-3 pb-2 pt-2">
                      {builtInPresets.map(renderPresetCard)}
                    </div>

                    <div className="mt-2 flex items-center justify-between px-4 pt-2">
                      <span className="text-xs font-semibold text-brand-accent-dark dark:text-brand-accent-light">
                        Your prompts
                      </span>
                      <button
                        type="button"
                        onClick={startCreate}
                        className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-content-secondary transition-colors hover:bg-surface-chat hover:text-content-primary"
                      >
                        <TfPlusAnimated
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                        New
                      </button>
                    </div>
                    <div className="flex flex-col gap-1.5 px-3 pt-2">
                      {userPresets.length === 0 ? (
                        <p className="px-1 pt-1 text-xs text-content-muted">
                          No custom prompts yet. Click &quot;New&quot; to create
                          one.
                        </p>
                      ) : (
                        userPresets.map(renderPresetCard)
                      )}
                    </div>
                  </div>
                </div>

                <div
                  className={cn(
                    'min-w-0 flex-1 flex-col',
                    mobileView === 'list' ? 'hidden md:flex' : 'flex',
                  )}
                >
                  {editor ? (
                    <PresetEditor
                      editor={editor}
                      models={models}
                      showReasoningOverrides={canOverrideReasoning}
                      onChange={setEditor}
                      onCancel={() => {
                        setEditor(null)
                        setMobileView('list')
                      }}
                      onSave={() => {
                        handleEditorSave()
                        setMobileView('detail')
                      }}
                    />
                  ) : selectedPreset ? (
                    <PresetDetail
                      key={selectedPreset.id}
                      preset={selectedPreset}
                      settingsSummary={
                        selectedPreset.isBuiltIn
                          ? null
                          : describePresetSettings(
                              selectedPreset,
                              models,
                              canOverrideReasoning,
                            )
                      }
                      isActive={activePresetId === selectedPreset.id}
                      isFavorite={isFavorite(selectedPreset.id)}
                      canAddFavorite={canAddFavorite}
                      onToggleFavorite={() => toggleFavorite(selectedPreset.id)}
                      isDefault={defaultPresetId === selectedPreset.id}
                      onToggleDefault={() =>
                        setDefaultPreset(
                          defaultPresetId === selectedPreset.id
                            ? null
                            : selectedPreset.id,
                        )
                      }
                      onUseThis={handleUseThis}
                      onClearActive={handleClearActive}
                      onEdit={() => startEdit(selectedPreset)}
                      onDuplicate={() => handleDuplicate(selectedPreset)}
                      onDelete={() => handleDelete(selectedPreset)}
                      onRename={(name) => handleRename(selectedPreset, name)}
                    />
                  ) : (
                    <div className="flex flex-1 items-center justify-center p-6">
                      <p className="text-sm text-content-muted">
                        Select a prompt to view its details.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </DialogPrimitive.Content>
          </div>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      <ConfirmDialog
        isOpen={presetPendingDelete !== null}
        title="Delete prompt?"
        description={
          presetPendingDelete
            ? `"${presetPendingDelete.name}" will be permanently removed. This cannot be undone.`
            : undefined
        }
        confirmLabel="Delete"
        variant="destructive"
        onConfirm={handleConfirmDelete}
        onCancel={() => setPresetPendingDelete(null)}
      />
    </>
  )
}

type PresetDetailProps = {
  preset: PromptPreset
  settingsSummary: PresetSettingsSummary | null
  isActive: boolean
  isFavorite: boolean
  canAddFavorite: boolean
  onToggleFavorite: () => void
  isDefault: boolean
  onToggleDefault: () => void
  onUseThis: () => void
  onClearActive: () => void
  onEdit: () => void
  onDuplicate: () => void
  onDelete: () => void
  onRename: (name: string) => void
}

function PresetDetail({
  preset,
  settingsSummary,
  isActive,
  isFavorite,
  canAddFavorite,
  onToggleFavorite,
  isDefault,
  onToggleDefault,
  onUseThis,
  onClearActive,
  onEdit,
  onDuplicate,
  onDelete,
  onRename,
}: PresetDetailProps) {
  const Icon = preset.Icon
  const [isEditingName, setIsEditingName] = useState(false)
  const [nameDraft, setNameDraft] = useState(preset.name)
  const systemPromptLabelId = useId()

  const commitRename = () => {
    setIsEditingName(false)
    const trimmed = nameDraft.trim()
    if (!trimmed || trimmed === preset.name) {
      setNameDraft(preset.name)
      return
    }
    onRename(trimmed)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-none items-start justify-between gap-4 border-b border-border-subtle px-4 py-4 md:px-6">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="flex h-10 w-10 flex-none items-center justify-center rounded-lg bg-surface-chat text-content-secondary">
            <Icon className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            {isEditingName && !preset.isBuiltIn ? (
              <input
                type="text"
                value={nameDraft}
                autoFocus
                aria-label="Prompt name"
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    e.currentTarget.blur()
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    setNameDraft(preset.name)
                    setIsEditingName(false)
                  }
                }}
                className="w-full rounded-md border border-border-subtle bg-surface-chat-background px-2 py-0.5 text-base font-semibold text-content-primary outline-none focus:border-ring"
              />
            ) : (
              <h3 className="line-clamp-2 rounded-md px-1.5 py-0.5 text-base font-semibold text-content-primary md:truncate">
                {preset.isBuiltIn ? (
                  preset.name
                ) : (
                  <button
                    type="button"
                    aria-label={`Rename ${preset.name}`}
                    title="Click to rename"
                    onClick={() => {
                      setNameDraft(preset.name)
                      setIsEditingName(true)
                    }}
                    className="max-w-full cursor-text rounded-md text-left hover:bg-surface-chat"
                  >
                    {preset.name}
                  </button>
                )}
              </h3>
            )}
            {preset.description && (
              <p className="mt-0.5 px-1.5 text-sm text-content-secondary">
                {preset.description}
              </p>
            )}
            <div className="mt-3 flex items-center px-1.5 md:hidden">
              {isActive ? (
                <button
                  type="button"
                  onClick={onClearActive}
                  className="w-full rounded-lg border border-border-subtle bg-surface-chat-background px-3 py-2 text-sm font-medium text-content-primary transition-colors hover:bg-surface-chat"
                >
                  Stop using
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onUseThis}
                  className="flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
                >
                  <TfStars className="h-4 w-4" aria-hidden="true" />
                  Use for this chat
                </button>
              )}
            </div>
            <span className="mt-1 inline-block px-1.5 text-[11px] uppercase tracking-wide text-content-muted">
              {preset.isBuiltIn ? 'Built-in' : 'Custom'}
            </span>
          </div>
        </div>
        <div className="hidden flex-none items-center gap-2 md:flex md:justify-end">
          {isActive ? (
            <button
              type="button"
              onClick={onClearActive}
              className="rounded-lg border border-border-subtle bg-surface-chat-background px-3 py-2 text-sm font-medium text-content-primary transition-colors hover:bg-surface-chat"
            >
              Stop using
            </button>
          ) : (
            <button
              type="button"
              onClick={onUseThis}
              className="flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover md:w-auto"
            >
              <TfStars className="h-4 w-4" aria-hidden="true" />
              Use for this chat
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-none flex-wrap items-center gap-2 border-b border-border-subtle px-6 py-2">
        <button
          type="button"
          onClick={onToggleFavorite}
          disabled={!isFavorite && !canAddFavorite}
          title={
            !isFavorite && !canAddFavorite
              ? `You can pin up to ${MAX_FAVORITE_PRESETS} favorites`
              : undefined
          }
          className={cn(
            'flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition-colors',
            isFavorite
              ? 'text-highlight hover:bg-primary/10'
              : 'text-content-secondary hover:bg-surface-chat hover:text-content-primary',
            !isFavorite &&
              !canAddFavorite &&
              'cursor-not-allowed opacity-50 hover:bg-transparent',
          )}
        >
          {isFavorite ? (
            <StarIconSolid className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <StarIcon className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {isFavorite ? 'Favorited' : 'Favorite'}
        </button>
        <button
          type="button"
          onClick={onToggleDefault}
          aria-pressed={isDefault}
          title={
            isDefault
              ? 'New chats start with this prompt'
              : 'Use this prompt for every new chat'
          }
          className={cn(
            'flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition-colors',
            isDefault
              ? 'bg-primary text-primary-foreground hover:bg-primary-hover'
              : 'text-content-secondary hover:bg-surface-chat hover:text-content-primary',
          )}
        >
          {isDefault ? (
            <TfBookmarkFilled className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <TfBookmark className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {isDefault ? 'Default for new chats' : 'Set as default'}
        </button>
        {!preset.isBuiltIn && (
          <button
            type="button"
            onClick={onEdit}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-content-secondary transition-colors hover:bg-surface-chat hover:text-content-primary"
          >
            <TfWritingAnimated className="h-3.5 w-3.5" aria-hidden="true" />
            Edit
          </button>
        )}
        <button
          type="button"
          onClick={onDuplicate}
          className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-content-secondary transition-colors hover:bg-surface-chat hover:text-content-primary"
        >
          <TfPlusAnimated className="h-3.5 w-3.5" aria-hidden="true" />
          Duplicate
        </button>
        {!preset.isBuiltIn && (
          <button
            type="button"
            onClick={onDelete}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-red-500 transition-colors hover:bg-red-500/10"
          >
            <TfTrash className="h-3.5 w-3.5" aria-hidden="true" />
            Delete
          </button>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-4">
        <div className="flex min-h-0 flex-1 flex-col">
          <span
            id={systemPromptLabelId}
            className="mb-2 text-xs font-semibold text-brand-accent-dark dark:text-brand-accent-light"
          >
            System prompt
          </span>
          <pre
            tabIndex={0}
            aria-labelledby={systemPromptLabelId}
            className="min-h-[160px] flex-1 overflow-auto whitespace-pre-wrap rounded-lg border border-border-subtle bg-surface-chat-background p-4 font-mono text-[13px] text-content-primary"
          >
            {preset.systemPrompt}
          </pre>
        </div>
        {settingsSummary && (
          <div className="flex flex-none flex-col">
            <span className="mb-2 text-xs font-semibold text-brand-accent-dark dark:text-brand-accent-light">
              Chat settings
            </span>
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 rounded-lg border border-border-subtle bg-surface-chat-background px-4 py-3 text-sm">
              <dt className="font-semibold text-content-primary">Model</dt>
              <dd className="text-content-secondary">
                {settingsSummary.model}
              </dd>
              <dt className="font-semibold text-content-primary">Web search</dt>
              <dd className="text-content-secondary">
                {settingsSummary.webSearch}
              </dd>
              {settingsSummary.thinking !== undefined && (
                <>
                  <dt className="font-semibold text-content-primary">
                    Thinking
                  </dt>
                  <dd className="text-content-secondary">
                    {settingsSummary.thinking}
                  </dd>
                </>
              )}
              {settingsSummary.reasoningEffort !== undefined && (
                <>
                  <dt className="font-semibold text-content-primary">
                    Reasoning effort
                  </dt>
                  <dd className="text-content-secondary">
                    {settingsSummary.reasoningEffort}
                  </dd>
                </>
              )}
            </dl>
          </div>
        )}
      </div>
    </div>
  )
}
