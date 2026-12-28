import { useProject } from '@/components/project'
import { cn } from '@/components/ui/utils'
import { getProjectColor } from '@/constants/project-colors'
import { useConnectors } from '@/hooks/use-connectors'
import { useToast } from '@/hooks/use-toast'
import { useHarness } from '@/services/harness/provider'
import type { VoiceChoice, VoiceSelection } from '@/services/harness/voice'
import { useReloadHold } from '@/services/reload-when-updated'
import { dictation } from '@/services/speech/dictation'
import { chatStorageScope } from '@/services/storage/indexed-db'
import { logError } from '@/utils/error-handling'
import {
  FloatingNode,
  FloatingTree,
  safePolygon,
  useDismiss,
  useFloating,
  useFloatingNodeId,
  useHover,
  useInteractions,
  useMergeRefs,
} from '@floating-ui/react'
import { Composer, type ComposerHandle } from '@tinfoil/chat-ui/composer'
import { DictationButton } from '@tinfoil/chat-ui/dictation-button'
import { SwitchTrack } from '@tinfoil/chat-ui/toggle-switch'
import { useDictation } from '@tinfoil/chat-ui/use-dictation'
import {
  startingVoice,
  VoiceBar,
  type VoiceStatus,
} from '@tinfoil/chat-ui/voice-bar'
import type { VoiceSide } from '@tinfoil/chat-ui/voice-cords'
import {
  TfAttachment,
  TfBoxX,
  TfGlobe,
  TfGlobeX,
  TfQuote,
  TfStack,
  TfWebSearch,
  TfXmark,
} from '@tinfoilsh/tinfoil-icons'
import {
  TfFolderAnimated,
  TfPlusAnimated,
  TfToolsAnimated,
} from '@tinfoilsh/tinfoil-icons/animated'
import { AnimatePresence, motion } from 'framer-motion'
import type { FormEvent, RefObject } from 'react'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import {
  ComposerErrorNotice,
  type ComposerError,
} from './components/composer-error-notice'
import { ComposerFilePreview } from './components/composer-file-preview'
import {
  COMPACT_LABEL,
  COMPACTING_LABEL,
  ContextUsageIndicator,
  type ContextUsage,
} from './components/context-usage-indicator'
import { DictationNotice } from './components/dictation-notice'
import { UnsavedImagesNotice } from './components/unsaved-images-notice'
import { CONSTANTS } from './constants'
import { subscribeToChatTextSize } from './hooks/use-chat-text-size'
import { useEnterToNewline } from './hooks/use-enter-to-newline'
import { useListEditing } from './hooks/use-list-editing'
import { PluginsMenu } from './plugins-menu'
import type { PromptPreset } from './prompts/types'
import { RecordingWaveform } from './recording-waveform'
import type { ProcessedDocument } from './renderers/types'
import type { LoadingState } from './types'
import { VoiceLauncher } from './voice-setup'

const INPUT_MENU_HOVER_CLOSE_DELAY_MS = 150

// The account's connectors the "+" menu lists, for a signed-in account the
// session offers them to.
export interface ComposerConnectors {
  // The chat runs connectors: the harness stores it. A chat kept on this
  // device, or a temporary one, does not.
  available: boolean
  onManage: () => void
  announce?: boolean
}

type ChatInputProps = {
  // The chat the composer writes in, which dictation started here belongs
  // to; a new chat's is empty.
  chatId: string
  input: string
  setInput: (value: string) => void
  handleSubmit: (e: FormEvent) => void
  loadingState: LoadingState
  cancelGeneration: () => void
  inputRef: RefObject<HTMLTextAreaElement | null>
  handleInputFocus: () => void
  inputMinHeight: string
  isDarkMode: boolean
  handleDocumentUpload?: (file: File) => Promise<void>
  processedDocuments?: ProcessedDocument[]
  removeDocument?: (id: string) => void
  uploadError?: ComposerError | null
  onDismissUploadError?: () => void
  isPremium?: boolean
  hasMessages?: boolean
  modelSelectorButton?: React.ReactNode
  webSearchEnabled?: boolean
  onWebSearchToggle?: () => void
  // Whether the next question is researched in depth, and what toggles it
  // where the session offers deep research.
  researchEnabled?: boolean
  researchAvailable?: boolean
  onResearchToggle?: () => void
  // Sends a live steering note to an active deep research or Bunker run.
  onSteerResearch?: () => void
  isSteering?: boolean
  steerError?: ComposerError | null
  onDismissSteerError?: () => void
  connectors?: ComposerConnectors
  // A spoken conversation in the chat, where the chat can have one.
  voice?: ComposerVoice
  quote?: string | null
  onClearQuote?: () => void
  isTemporaryMode?: boolean
  activePromptPreset?: PromptPreset | null
  promptPresets?: readonly PromptPreset[]
  onOpenPromptLibrary?: () => void
  onSelectPromptPreset?: (id: string | null) => void
  contextUsage?: ContextUsage
  // Compacting the open chat on request.
  canCompact?: boolean
  compacting?: boolean
  onCompact?: () => void
  mobileHeader?: React.ReactNode
  // Juts out from the input's top edge.
  banner?: React.ReactNode
  // Hides the tabs on the input's top edge while the banner shows there.
  hideTabs?: boolean
}

// What the composer shows of a spoken conversation, and what starts and
// ends one.
export interface ComposerVoice {
  status: VoiceStatus
  selection: VoiceSelection | undefined
  analyser: (of: VoiceSide) => AnalyserNode | undefined
  onStart: (choice?: VoiceChoice) => void
  onEnd: () => void
}

// Maximum number of characters displayed in the collapsed quote preview.
const QUOTE_PREVIEW_MAX_LENGTH = 240
const STEER_RESEARCH_PLACEHOLDER = 'Steer research or reply...'
const DEEP_RESEARCH_CLOUD_ONLY_HINT =
  'Deep research works only in chats saved to the cloud'

// A file still uploading goes with the message once it has uploaded.
const isDocumentSubmittable = (doc: ProcessedDocument) => !doc.isUnsupported

function InputOptionsMenu({
  open,
  onOpenChange,
  onTriggerClick,
  triggerRef,
  menuRef,
  onMenuKeyDown,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean, reason?: string) => void
  onTriggerClick: (event: React.MouseEvent<HTMLButtonElement>) => void
  triggerRef: RefObject<HTMLButtonElement | null>
  menuRef: RefObject<HTMLDivElement | null>
  onMenuKeyDown: (e: React.KeyboardEvent) => void
  children: React.ReactNode
}) {
  return (
    <FloatingTree>
      <InputOptionsMenuNode
        open={open}
        onOpenChange={onOpenChange}
        onTriggerClick={onTriggerClick}
        triggerRef={triggerRef}
        menuRef={menuRef}
        onMenuKeyDown={onMenuKeyDown}
      >
        {children}
      </InputOptionsMenuNode>
    </FloatingTree>
  )
}

function InputOptionsMenuNode({
  open,
  onOpenChange,
  onTriggerClick,
  triggerRef,
  menuRef,
  onMenuKeyDown,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean, reason?: string) => void
  onTriggerClick: (event: React.MouseEvent<HTMLButtonElement>) => void
  triggerRef: RefObject<HTMLButtonElement | null>
  menuRef: RefObject<HTMLDivElement | null>
  onMenuKeyDown: (e: React.KeyboardEvent) => void
  children: React.ReactNode
}) {
  const nodeId = useFloatingNodeId()
  const { refs, context } = useFloating({
    nodeId,
    open,
    onOpenChange: (next, _event, reason) => onOpenChange(next, reason),
  })
  const hover = useHover(context, {
    mouseOnly: true,
    delay: { open: 0, close: INPUT_MENU_HOVER_CLOSE_DELAY_MS },
    handleClose: safePolygon(),
  })
  const dismiss = useDismiss(context, {
    escapeKey: true,
    bubbles: { escapeKey: false },
  })
  const { getReferenceProps, getFloatingProps } = useInteractions([
    hover,
    dismiss,
  ])
  const mergedTriggerRef = useMergeRefs([refs.setReference, triggerRef])
  const mergedMenuRef = useMergeRefs([refs.setFloating, menuRef])

  return (
    <FloatingNode id={nodeId}>
      <div className="relative">
        <button
          id="input-options-button"
          ref={mergedTriggerRef}
          type="button"
          aria-label="Input options"
          aria-expanded={open}
          aria-haspopup="menu"
          className="flex h-7 w-7 items-center justify-center rounded-lg text-content-secondary transition-colors hover:bg-surface-chat-background hover:text-content-primary"
          {...getReferenceProps({
            onClick: onTriggerClick,
          })}
        >
          <TfPlusAnimated className="h-5 w-5" aria-hidden="true" />
        </button>
        {open && (
          <div
            ref={mergedMenuRef}
            role="menu"
            aria-label="Input options"
            className="absolute bottom-full left-0 z-20 mb-2 min-w-[220px] rounded-xl border border-border-subtle bg-surface-chat py-1.5 shadow-lg max-md:has-[[aria-expanded=true]]:hidden"
            {...getFloatingProps({
              onKeyDown: onMenuKeyDown,
            })}
          >
            {children}
          </div>
        )}
      </div>
    </FloatingNode>
  )
}

export const ChatInput = memo(function ChatInput({
  chatId,
  input,
  setInput,
  handleSubmit,
  loadingState,
  cancelGeneration,
  inputRef,
  handleInputFocus,
  inputMinHeight,
  isDarkMode,
  handleDocumentUpload,
  processedDocuments,
  removeDocument,
  uploadError,
  onDismissUploadError,
  isPremium,
  hasMessages,
  modelSelectorButton,
  webSearchEnabled = false,
  onWebSearchToggle,
  researchEnabled = false,
  researchAvailable = true,
  onResearchToggle,
  onSteerResearch,
  isSteering = false,
  steerError,
  onDismissSteerError,
  connectors,
  voice,
  quote,
  onClearQuote,
  isTemporaryMode,
  activePromptPreset,
  promptPresets,
  onOpenPromptLibrary,
  onSelectPromptPreset,
  contextUsage,
  canCompact = false,
  compacting = false,
  onCompact,
  mobileHeader,
  banner,
  hideTabs = false,
}: ChatInputProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const documentsScrollRef = useRef<HTMLDivElement>(null)
  const { toast } = useToast()
  const { isProjectMode, activeProject } = useProject()
  const { api, session } = useHarness()
  const transcriptionAvailable = !!session?.features.transcription
  const plugins = useConnectors()
  const compaction =
    onCompact && session?.features.manualCompaction
      ? { canCompact, compacting, onCompact }
      : undefined
  const enterToNewline = useEnterToNewline()
  const handleListKeyDown = useListEditing(input, setInput)
  const composerRef = useRef<ComposerHandle>(null)

  // Re-measure when the conversation's text size changes: the text box's
  // height was measured for the previous size, and no element changes size
  // to announce the new one.
  useEffect(
    () => subscribeToChatTextSize(() => composerRef.current?.resize()),
    [],
  )

  // --- Speech-to-text state ---
  const reportRecordingError = useCallback(
    (err: unknown) => {
      toast({
        title: 'Recording Error',
        description:
          err instanceof Error
            ? err.message
            : 'Could not start recording. Please make sure you have granted microphone permissions.',
        variant: 'destructive',
        position: 'top-right',
      })
    },
    [toast],
  )
  const {
    state: dictationState,
    isRecording,
    isTranscribing,
    announcement: audioStatus,
    start: startRecording,
    stop: stopRecording,
  } = useDictation({
    dictation,
    chatId,
    input,
    setInput,
    composer: composerRef,
    segmentSeconds: session?.composer.dictationSegmentSeconds,
    persist: !isTemporaryMode,
    onError: reportRecordingError,
  })
  // A reload cuts off the recording under way, and the text of one being
  // transcribed has yet to reach the composer.
  useReloadHold(isRecording || isTranscribing)
  const recordingStream = dictationState.stream
  const speaking = voice !== undefined && voice.status !== 'off'
  const connecting = voice && startingVoice(voice.status)

  // --- Input options menu state (the "+" button) ---
  const [isInputMenuOpen, setIsInputMenuOpen] = useState(false)
  const [inputMenuOpenedByHover, setInputMenuOpenedByHover] = useState(false)
  const shouldFocusInputMenuRef = useRef(false)
  const inputMenuRef = useRef<HTMLDivElement>(null)
  const inputMenuTriggerRef = useRef<HTMLButtonElement>(null)

  // Items a breakpoint hides take no focus, so arrow keys skip them.
  const getInputMenuItems = (menu = inputMenuRef.current): HTMLElement[] =>
    Array.from(
      menu?.querySelectorAll<HTMLElement>(
        '[role="menuitem"], [role="menuitemcheckbox"], input[type="search"]',
      ) ?? [],
    ).filter((item) => getComputedStyle(item).display !== 'none')

  // ARIA menu keyboard contract: focus moves into the menu on open,
  // Escape dismisses and restores focus to the trigger, and arrow keys
  // move between items (wrapping). Tab closes rather than tabbing through.
  useEffect(() => {
    if (isInputMenuOpen && shouldFocusInputMenuRef.current) {
      shouldFocusInputMenuRef.current = false
      getInputMenuItems()[0]?.focus()
    }
  }, [isInputMenuOpen])

  const closeInputMenu = (restoreFocus: boolean) => {
    shouldFocusInputMenuRef.current = false
    setIsInputMenuOpen(false)
    setInputMenuOpenedByHover(false)
    if (restoreFocus) {
      inputMenuTriggerRef.current?.focus()
    }
  }

  const handleInputMenuOpenChange = (next: boolean, reason?: string) => {
    if (next) {
      shouldFocusInputMenuRef.current = reason !== 'hover'
      setInputMenuOpenedByHover(reason === 'hover')
      setIsInputMenuOpen(true)
      return
    }
    if (reason === 'hover' && !inputMenuOpenedByHover) return
    const focusInsideMenu = Boolean(
      inputMenuRef.current?.contains(document.activeElement),
    )
    closeInputMenu(reason === 'escape-key' && focusInsideMenu)
  }

  const handleInputMenuTriggerClick = (
    event: React.MouseEvent<HTMLButtonElement>,
  ) => {
    if (!isInputMenuOpen) {
      shouldFocusInputMenuRef.current = true
      setInputMenuOpenedByHover(false)
      setIsInputMenuOpen(true)
      return
    }
    // Clicking with a mouse after hover-opening confirms the menu open instead
    // of immediately dismissing it; keyboard and repeat clicks toggle closed.
    if (inputMenuOpenedByHover && event.detail > 0) {
      setInputMenuOpenedByHover(false)
      getInputMenuItems()[0]?.focus()
      return
    }
    closeInputMenu(false)
  }

  const handleInputMenuKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      closeInputMenu(true)
      return
    }
    if (e.key === 'Tab') {
      closeInputMenu(false)
      return
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const items = getInputMenuItems(
        (e.target as HTMLElement).closest<HTMLDivElement>('[role="menu"]'),
      )
      if (items.length === 0) return
      const currentIndex = items.indexOf(document.activeElement as HTMLElement)
      const delta = e.key === 'ArrowDown' ? 1 : -1
      const nextIndex =
        currentIndex === -1
          ? delta === 1
            ? 0
            : items.length - 1
          : (currentIndex + delta + items.length) % items.length
      items[nextIndex]?.focus()
    }
  }

  // Scroll to the end when new documents are added
  useEffect(() => {
    if (documentsScrollRef.current && processedDocuments?.length) {
      documentsScrollRef.current.scrollLeft =
        documentsScrollRef.current.scrollWidth
    }
  }, [processedDocuments?.length])

  // Announce attachment processing progress to screen readers without
  // re-rendering: write directly into an off-screen live region.
  const uploadStatusRef = useRef<HTMLSpanElement>(null)
  const wasProcessingAttachmentsRef = useRef(false)
  const processingAttachmentCount = (processedDocuments ?? []).filter(
    (doc) => doc.isUploading,
  ).length
  const unsupportedAttachmentNames = (processedDocuments ?? [])
    .filter((doc) => doc.isUnsupported)
    .map((doc) => doc.name)
  const unsupportedAttachmentStatus = unsupportedAttachmentNames.join(', ')
  const hasAttachments = !!processedDocuments?.length
  // A signed-out visitor's chat keeps its images only while the page is open.
  const imagesUnsaved =
    chatStorageScope(api.userId) === 'tab' &&
    !isTemporaryMode &&
    !!processedDocuments?.some((doc) => doc.attachment?.type === 'image')
  useEffect(() => {
    const region = uploadStatusRef.current
    if (!region) return
    if (processingAttachmentCount > 0) {
      region.textContent =
        processingAttachmentCount === 1
          ? 'Processing attachment'
          : `Processing ${processingAttachmentCount} attachments`
      wasProcessingAttachmentsRef.current = true
    } else if (unsupportedAttachmentNames.length > 0) {
      region.textContent =
        unsupportedAttachmentNames.length === 1
          ? `Unsupported attachment: ${unsupportedAttachmentStatus}`
          : `Unsupported attachments: ${unsupportedAttachmentStatus}`
      wasProcessingAttachmentsRef.current = false
    } else if (wasProcessingAttachmentsRef.current) {
      // Files sent with a message before they finished leave the composer
      // still uploading, and the message queue tells of them.
      region.textContent = hasAttachments ? 'Attachments ready' : ''
      wasProcessingAttachmentsRef.current = false
    }
  }, [
    processingAttachmentCount,
    unsupportedAttachmentNames.length,
    unsupportedAttachmentStatus,
    hasAttachments,
  ])

  const handleFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (e.target.files && e.target.files.length > 0 && handleDocumentUpload) {
        const files = Array.from(e.target.files)
        for (const file of files) {
          handleDocumentUpload(file)
        }
        if (fileInputRef.current) {
          fileInputRef.current.value = ''
        }
      }
    },
    [handleDocumentUpload],
  )

  const triggerFileInput = () => {
    if (fileInputRef.current) {
      fileInputRef.current.click()
    }
  }

  // Handle paste event for images and long text detection
  const handlePaste = useCallback(
    async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      // Check for pasted images in clipboard
      if (handleDocumentUpload) {
        const items = Array.from(e.clipboardData.items)
        const imageItem = items.find((item) => item.type.startsWith('image/'))

        if (imageItem) {
          const file = imageItem.getAsFile()
          if (file) {
            e.preventDefault()
            handleDocumentUpload(file).catch((error) => {
              logError('Failed to upload pasted image', error, {
                component: 'ChatInput',
                action: 'handlePaste',
                metadata: { contentType: file.type, sizeBytes: file.size },
              })
            })
            return
          }
        }
      }

      const pastedText = e.clipboardData.getData('text')

      // Check if pasted text exceeds threshold
      if (
        session &&
        pastedText.length > session.composer.pasteAsFileChars &&
        handleDocumentUpload
      ) {
        e.preventDefault() // Prevent the text from being pasted into the textarea

        // Create a .txt file from the pasted text
        const timestamp = new Date()
          .toISOString()
          .replace(/[:.]/g, '-')
          .slice(0, -5)
        const fileName = `pasted-text-${timestamp}.txt`
        const file = new File([pastedText], fileName, { type: 'text/plain' })

        // Upload the file through the existing document upload system
        handleDocumentUpload(file).catch((error) => {
          logError('Failed to upload pasted text as document', error, {
            component: 'ChatInput',
            action: 'handlePaste',
            metadata: {
              textLength: pastedText.length,
              fileName,
            },
          })
        })
      }
      // If text is short enough, let it paste normally (default behavior)
    },
    [handleDocumentUpload, session],
  )

  const hasSubmittableDocuments = Boolean(
    processedDocuments?.some((doc) => isDocumentSubmittable(doc)),
  )

  const effectiveResearchEnabled = researchAvailable && researchEnabled
  const showResearchChip = Boolean(effectiveResearchEnabled && onResearchToggle)
  const voiceBar = speaking && (
    <VoiceBar
      status={voice.status}
      analyser={voice.analyser}
      onEnd={voice.onEnd}
    />
  )

  return (
    <Composer
      ref={composerRef}
      input={input}
      setInput={setInput}
      onSubmit={handleSubmit}
      busy={loadingState !== 'idle'}
      onCancel={cancelGeneration}
      cancelOnEscape={!speaking && loadingState === 'loading'}
      inputRef={inputRef}
      onFocus={handleInputFocus}
      inputMinHeight={inputMinHeight}
      placeholder={
        !speaking && onSteerResearch ? STEER_RESEARCH_PLACEHOLDER : undefined
      }
      hasMessages={hasMessages}
      // The deep research chip is too wide to sit beside the text, so the
      // controls keep their own row below it.
      stacked={showResearchChip}
      enterToNewline={enterToNewline}
      promptPicker={
        onSelectPromptPreset &&
        promptPresets && {
          items: promptPresets,
          onSelect: onSelectPromptPreset,
        }
      }
      onListKeyDown={handleListKeyDown}
      onPaste={handlePaste}
      hasAttachedContent={Boolean(quote) || hasSubmittableDocuments}
      locked={isRecording || isTranscribing}
      // While recording an empty draft, the textarea is hidden behind the
      // live waveform. Nonempty drafts stay visible above the waveform.
      textareaHidden={Boolean(isRecording && recordingStream && !input.trim())}
      belowTextarea={
        isRecording &&
        recordingStream && (
          <RecordingWaveform
            stream={recordingStream}
            className="w-full"
            style={{ minHeight: inputMinHeight }}
          />
        )
      }
      replacement={connecting && voiceBar}
      voiceActive={speaking}
      dashed={isTemporaryMode}
      modelSelectorButton={
        speaking && !hasMessages ? undefined : modelSelectorButton
      }
      header={
        <>
          {mobileHeader}
          {banner}
        </>
      }
      tabs={
        <AnimatePresence initial={false}>
          {!hideTabs && (
            <motion.div
              key="composer-tabs"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: CONSTANTS.NOTIFY_BANNER_ANIMATION_S }}
            >
              {/* Project tab - manila folder style, absolutely positioned */}
              {isProjectMode &&
                activeProject &&
                (() => {
                  const projectColor = getProjectColor(activeProject.color)
                  const colorStyle = projectColor
                    ? {
                        borderColor: projectColor.hex,
                        backgroundColor: projectColor.hex,
                      }
                    : undefined
                  return (
                    <div className="pointer-events-none absolute right-8 top-px z-10 hidden -translate-y-full md:block">
                      <div
                        className={cn(
                          'pointer-events-auto inline-flex items-center gap-1.5 rounded-t-site-tab border border-b-0 px-2.5 py-1',
                          projectColor
                            ? 'text-gray-900'
                            : 'border-border-subtle bg-surface-chat text-content-secondary',
                        )}
                        style={colorStyle}
                      >
                        <TfFolderAnimated
                          className="h-3 w-3"
                          aria-hidden="true"
                        />
                        <span className="text-xs font-medium">
                          {activeProject.name}
                        </span>
                      </div>
                    </div>
                  )
                })()}
              {/* Prompt preset tab - shows the active prompt for this chat */}
              {activePromptPreset &&
                (() => {
                  const ActivePresetIcon = activePromptPreset.Icon
                  return (
                    <div className="pointer-events-none absolute left-8 top-px z-10 -translate-y-full">
                      <div className="pointer-events-auto inline-flex items-center gap-1 rounded-t-3xl border border-b-0 border-border-subtle bg-surface-chat px-2.5 py-1 text-content-secondary">
                        <button
                          type="button"
                          onClick={onOpenPromptLibrary}
                          disabled={!onOpenPromptLibrary}
                          className="flex items-center gap-1.5 transition-colors hover:text-content-primary"
                          aria-label={`Change prompt (currently ${activePromptPreset.name})`}
                        >
                          <ActivePresetIcon
                            className="h-3 w-3"
                            aria-hidden="true"
                          />
                          <span className="text-xs font-medium">
                            {activePromptPreset.name}
                          </span>
                        </button>
                        {onSelectPromptPreset && (
                          <button
                            type="button"
                            onClick={() => onSelectPromptPreset(null)}
                            aria-label="Stop using this prompt"
                            className="ml-0.5 rounded-full p-0.5 transition-colors hover:text-content-primary"
                          >
                            <TfBoxX className="h-3 w-3" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })()}
            </motion.div>
          )}
        </AnimatePresence>
      }
      attachments={
        <>
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileChange}
            className="hidden"
            multiple
          />

          {quote && (
            <div className="mb-3 mt-1 flex items-start gap-2 rounded-2xl border border-border-subtle bg-surface-chat-background px-3 py-2">
              <TfQuote
                className="mt-0.5 h-4 w-4 flex-shrink-0 text-content-secondary"
                aria-hidden="true"
              />
              <p className="line-clamp-3 flex-1 whitespace-pre-wrap text-sm text-content-secondary">
                {quote.length > QUOTE_PREVIEW_MAX_LENGTH
                  ? `${quote.slice(0, QUOTE_PREVIEW_MAX_LENGTH).trimEnd()}…`
                  : quote}
              </p>
              {onClearQuote && (
                <button
                  type="button"
                  onClick={onClearQuote}
                  aria-label="Remove quote"
                  className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md text-content-secondary transition-colors hover:bg-surface-chat hover:text-content-primary"
                >
                  <TfBoxX className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          <span
            ref={uploadStatusRef}
            className="sr-only"
            role="status"
            aria-live="polite"
          />

          {processedDocuments && processedDocuments.length > 0 && (
            <div
              ref={documentsScrollRef}
              className="mb-3 flex items-start gap-2 overflow-x-auto pt-2"
            >
              {processedDocuments.map((doc) => (
                <div
                  key={doc.id}
                  className={cn(
                    'group relative flex flex-shrink-0 flex-col rounded-2xl border shadow-sm transition-colors',
                    doc.pdf ? 'w-32' : 'min-w-[200px] max-w-[300px]',
                    doc.isUnsupported
                      ? 'border-red-400/50 bg-red-950/30'
                      : 'border-border-subtle bg-surface-chat-background',
                  )}
                >
                  {removeDocument && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        removeDocument(doc.id)
                      }}
                      className={cn(
                        'absolute right-1.5 top-1.5 z-10 flex items-center justify-center text-content-secondary transition-colors hover:text-content-primary',
                        doc.pdf
                          ? 'h-6 w-6 rounded-full bg-surface-raised shadow-sm ring-1 ring-border-subtle'
                          : 'h-5 w-5',
                      )}
                      aria-label={`Remove ${doc.name}`}
                    >
                      {doc.pdf ? (
                        <TfXmark className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <TfBoxX className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  )}
                  <ComposerFilePreview doc={doc} />
                </div>
              ))}
            </div>
          )}

          {imagesUnsaved && <UnsavedImagesNotice className="mb-3" />}
          {uploadError && onDismissUploadError && (
            <ComposerErrorNotice
              error={uploadError}
              onDismiss={onDismissUploadError}
              dismissLabel="Dismiss upload error"
              className="mb-3"
            />
          )}
          {isSteering && (
            <div role="status" className="mb-2 text-xs text-content-secondary">
              Sending steering message…
            </div>
          )}
          {steerError && onDismissSteerError && (
            <ComposerErrorNotice
              error={steerError}
              onDismiss={onDismissSteerError}
              dismissLabel="Dismiss steering error"
              className="mb-3"
            />
          )}
          <DictationNotice
            retrying={dictationState.retrying}
            failed={dictationState.failed}
            onRetry={() => dictation.retry()}
            onDiscard={() => dictation.discard()}
            className="mb-3"
          />
        </>
      }
      status={audioStatus}
      leadingControls={
        <>
          {/* Unified + button opening the input options menu */}
          <InputOptionsMenu
            open={isInputMenuOpen}
            onOpenChange={handleInputMenuOpenChange}
            onTriggerClick={handleInputMenuTriggerClick}
            triggerRef={inputMenuTriggerRef}
            menuRef={inputMenuRef}
            onMenuKeyDown={handleInputMenuKeyDown}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                triggerFileInput()
                closeInputMenu(true)
              }}
              className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm text-content-primary hover:bg-surface-chat-background"
            >
              <TfAttachment
                className="h-5 w-5 !text-content-secondary"
                aria-hidden="true"
              />
              Add files or photos
            </button>
            {onOpenPromptLibrary && (
              <button
                type="button"
                role="menuitem"
                aria-haspopup="dialog"
                onClick={() => {
                  onOpenPromptLibrary()
                  closeInputMenu(true)
                }}
                className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm text-content-primary hover:bg-surface-chat-background"
              >
                <TfToolsAnimated
                  className="h-5 w-5 text-content-secondary"
                  aria-hidden="true"
                />
                {CONSTANTS.PROMPT_LIBRARY_LABEL}
                <kbd aria-hidden="true" className="ml-auto text-content-muted">
                  @
                </kbd>
              </button>
            )}
            {onWebSearchToggle && (
              <div className="my-1.5 border-t border-border-subtle" />
            )}
            {onWebSearchToggle && (
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={webSearchEnabled}
                onClick={() => {
                  onWebSearchToggle()
                  closeInputMenu(true)
                }}
                className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm text-content-primary hover:bg-surface-chat-background"
              >
                {webSearchEnabled ? (
                  <TfGlobe
                    className="h-5 w-5 !text-content-secondary"
                    aria-hidden="true"
                  />
                ) : (
                  <TfGlobeX
                    className="h-5 w-5 text-content-secondary"
                    aria-hidden="true"
                  />
                )}
                <span className="flex-1">Web search</span>
                <SwitchTrack checked={webSearchEnabled} />
              </button>
            )}
            {onResearchToggle && (
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={effectiveResearchEnabled}
                aria-disabled={!researchAvailable}
                title={
                  researchAvailable ? undefined : DEEP_RESEARCH_CLOUD_ONLY_HINT
                }
                onClick={() => {
                  if (!researchAvailable) return
                  onResearchToggle()
                  closeInputMenu(true)
                }}
                className={cn(
                  'flex w-full items-center gap-3 px-3 py-2 text-left text-sm text-content-primary',
                  researchAvailable
                    ? 'hover:bg-surface-chat-background'
                    : 'cursor-default opacity-50',
                )}
              >
                <TfWebSearch
                  className="h-5 w-5 text-content-secondary"
                  aria-hidden="true"
                />
                <span className="flex-1">Deep research</span>
                <SwitchTrack checked={effectiveResearchEnabled} />
              </button>
            )}
            {connectors && plugins.offered && (
              <PluginsMenu
                plugins={plugins}
                available={connectors.available}
                onManage={() => {
                  closeInputMenu(false)
                  connectors.onManage()
                }}
              />
            )}
            {contextUsage && (
              <div className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm text-content-primary md:hidden">
                <span className="flex-1">Context</span>
                <ContextUsageIndicator usage={contextUsage} />
              </div>
            )}
            {contextUsage && compaction && (
              <button
                type="button"
                role="menuitem"
                aria-disabled={!compaction.canCompact}
                onClick={() => {
                  if (!compaction.canCompact) return
                  compaction.onCompact()
                  closeInputMenu(true)
                }}
                className={cn(
                  'flex w-full items-center gap-3 px-3 py-2 text-left text-sm text-content-primary md:hidden',
                  compaction.canCompact
                    ? 'hover:bg-surface-chat-background'
                    : 'cursor-default opacity-50',
                )}
              >
                <TfStack
                  className="h-5 w-5 text-content-secondary"
                  aria-hidden="true"
                />
                {compaction.compacting ? COMPACTING_LABEL : COMPACT_LABEL}
              </button>
            )}
          </InputOptionsMenu>
          {showResearchChip && (
            <button
              type="button"
              onClick={onResearchToggle}
              aria-label="Turn off deep research"
              className="flex h-7 items-center gap-1.5 rounded-lg bg-primary px-2 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
            >
              <TfWebSearch className="h-4 w-4" aria-hidden="true" />
              Deep research
              <TfBoxX className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </>
      }
      trailingControls={
        <>
          {!speaking && isPremium && transcriptionAvailable && (
            <DictationButton
              status={dictationState.status}
              onStart={startRecording}
              onStop={stopRecording}
            />
          )}
          {!speaking &&
            onSteerResearch &&
            Boolean(input.trim()) &&
            !quote &&
            !hasSubmittableDocuments && (
              <button
                type="button"
                onClick={onSteerResearch}
                disabled={isSteering || isRecording || isTranscribing}
                aria-label="Steer research"
                className="flex h-10 shrink-0 items-center gap-1.5 rounded-site-control border border-highlight/40 bg-primary/10 px-3 text-xs font-medium text-highlight transition-colors hover:bg-primary/20 active:bg-primary/25 disabled:opacity-50 md:h-8"
              >
                <TfWebSearch className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Steer</span>
              </button>
            )}
          {!connecting && voiceBar}
        </>
      }
      renderVoiceButton={
        !speaking && isPremium && voice
          ? (primary) => (
              <VoiceLauncher
                key={chatId}
                primary={primary}
                selection={voice.selection}
                onStart={voice.onStart}
                disabled={
                  isRecording || isTranscribing || loadingState !== 'idle'
                }
              />
            )
          : undefined
      }
      cardUsage={
        contextUsage && (
          <ContextUsageIndicator
            usage={contextUsage}
            className="hidden md:flex"
          />
        )
      }
      footerUsage={
        contextUsage && (
          <ContextUsageIndicator
            usage={contextUsage}
            className="hidden md:flex"
            compaction={compaction}
          />
        )
      }
    />
  )
})
