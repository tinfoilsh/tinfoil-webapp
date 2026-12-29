import { Favicon } from '@/components/ui/favicon'
import { Modal, ModalTitle } from '@/components/ui/modal'
import { cn } from '@/components/ui/utils'
import type { AutoIntelligenceLevelId, BaseModel } from '@/config/models'
import { PRIVACY_POLICY_URL, TERMS_URL } from '@/constants/external-links'
import { useHarness } from '@/services/harness/provider'
import { useUser } from '@clerk/react'
import { timeOfDayGreeting } from '@tinfoil/chat-ui/greeting'
import { TfChevronRight } from '@tinfoilsh/tinfoil-icons'
import { motion } from 'framer-motion'
import React, { memo, useRef, useState } from 'react'
import {
  ChatInput,
  type ComposerConnectors,
  type ComposerVoice,
} from './chat-input'
import type { ComposerError } from './components/composer-error-notice'
import { SuggestedQuestions } from './components/suggested-questions'
import { ComposerModelSelector } from './composer-model-selector'
import { ConnectorsAnnouncement } from './connectors-announcement'
import { CONSTANTS } from './constants'
import { DataFlowDiagram } from './DataFlowDiagram'
import { type ReasoningEffort } from './hooks/use-reasoning-effort'
import { type SuggestedQuestion } from './hooks/use-suggested-questions'
import type { PromptPreset } from './prompts/types'
import type { ProcessedDocument } from './renderers/types'
import type { LabelType, LoadingState } from './types'
import {
  WELCOME_PRIVACY_LABEL,
  WelcomePrivacyButton,
} from './welcome-privacy-button'

const LINE_FADE_DURATION_S = 0.5
const LINE_FADE_STAGGER_S = 0.15
const LINE_FADE_INITIAL_DELAY_S = 0.1

type Segment =
  | { type: 'text'; content: string }
  | {
      type: 'link'
      content: string
      href: string
    }
  | {
      type: 'button'
      content: string
      onClick: () => void
    }
  | {
      type: 'citation'
      content: string
      href?: string
      onClick?: () => void
    }

const PRIVACY_POINTS: Segment[][] = [
  [
    {
      type: 'text',
      content:
        'Your messages are encrypted directly to the AI models running inside secure hardware enclaves.',
    },
    {
      type: 'citation',
      content: 'Technology',
      href: 'https://tinfoil.sh/technology',
    },
  ],
  [
    {
      type: 'text',
      content:
        'Not even Tinfoil can access your data. This applies to all chats, images, documents, and voice input.',
    },
  ],
  [
    {
      type: 'text',
      content:
        'Our open-source stack lets you verify this yourself by inspecting the hardware attestation.',
    },
    {
      type: 'citation',
      content: 'Source',
      href: 'https://github.com/tinfoilsh',
    },
  ],
]

function renderSegment(seg: Segment, key: React.Key) {
  if (seg.type === 'citation') {
    const domain = seg.href
      ? new URL(seg.href).hostname.replace(/^www\./, '')
      : null
    const pillClass =
      'mx-0.5 inline-flex h-[1.5em] items-center gap-1 whitespace-nowrap rounded-full bg-blue-500/10 pl-1 pr-2 !align-baseline text-[10px] font-medium text-blue-500 transition-colors hover:bg-blue-500/20'
    const inner = (
      <>
        {seg.href && (
          <Favicon
            url={seg.href}
            className="h-[1.1em] w-[1.1em] shrink-0 rounded-full bg-white p-[1px]"
          />
        )}
        <span>{domain || seg.content}</span>
      </>
    )
    if (seg.onClick) {
      return (
        <button
          key={key}
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            seg.onClick?.()
          }}
          className={pillClass}
        >
          {inner}
        </button>
      )
    }
    return (
      <a
        key={key}
        href={seg.href}
        target="_blank"
        rel="noopener noreferrer"
        className={pillClass}
      >
        {inner}
      </a>
    )
  }

  if (seg.type === 'link') {
    return (
      <a
        key={key}
        href={seg.href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-brand-accent-dark transition-opacity hover:opacity-80 dark:text-brand-accent-light"
      >
        {seg.content}
      </a>
    )
  }

  if (seg.type === 'button') {
    return (
      <button
        key={key}
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          seg.onClick()
        }}
        className="text-brand-accent-dark transition-opacity hover:opacity-80 dark:text-brand-accent-light"
      >
        {seg.content}
      </button>
    )
  }

  return <span key={key}>{seg.content}</span>
}

/**
 * Splits a flat list of segments into "lines" by breaking text segments on
 * sentence boundaries (". "). Citation/link/button segments stay attached to
 * whichever sentence they follow so inline pills don't orphan on their own line.
 */
function segmentsToLines(segments: Segment[]): Segment[][] {
  const lines: Segment[][] = []
  let current: Segment[] = []

  const pushCurrent = () => {
    if (current.length > 0) {
      lines.push(current)
      current = []
    }
  }

  for (const seg of segments) {
    if (seg.type !== 'text') {
      current.push(seg)
      continue
    }

    const parts = seg.content.split(/(?<=\. )/)
    parts.forEach((part) => {
      if (!part) return
      current.push({ type: 'text', content: part })
      if (/\.\s$/.test(part)) {
        pushCurrent()
      }
    })
  }

  pushCurrent()
  return lines
}

function FadeInLines({ segments }: { segments: Segment[] }) {
  const lines = segmentsToLines(segments)

  return (
    <>
      {lines.map((line, lineIdx) => (
        <motion.span
          key={lineIdx}
          className="inline"
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{
            duration: LINE_FADE_DURATION_S,
            ease: 'easeOut',
            delay: LINE_FADE_INITIAL_DELAY_S + lineIdx * LINE_FADE_STAGGER_S,
          }}
        >
          {line.map((seg, segIdx) => renderSegment(seg, segIdx))}
        </motion.span>
      ))}
    </>
  )
}

interface WelcomeScreenProps {
  chatId: string
  isDarkMode: boolean
  isPremium?: boolean
  models?: BaseModel[]
  onSubmit?: (e: React.FormEvent) => void
  input?: string
  setInput?: (value: string) => void
  loadingState?: LoadingState
  cancelGeneration?: () => void
  inputRef?: React.RefObject<HTMLTextAreaElement | null>
  handleInputFocus?: () => void
  handleDocumentUpload?: (file: File) => Promise<void>
  processedDocuments?: ProcessedDocument[]
  removeDocument?: (id: string) => void
  selectedModel?: string
  handleModelSelect?: (model: string) => void
  expandedLabel?: LabelType
  handleLabelClick?: (
    label: Exclude<LabelType, null>,
    action: () => void,
  ) => void
  webSearchEnabled?: boolean
  onWebSearchToggle?: () => void
  researchEnabled?: boolean
  researchAvailable?: boolean
  onResearchToggle?: () => void
  connectors?: ComposerConnectors
  voice?: ComposerVoice
  reasoningEffort?: ReasoningEffort
  setReasoningEffort?: (effort: ReasoningEffort) => void
  thinkingEnabled?: boolean
  setThinkingEnabled?: (enabled: boolean) => void
  autoIntelligence: AutoIntelligenceLevelId
  setAutoIntelligence: (level: AutoIntelligenceLevelId) => void
  isTemporaryMode?: boolean
  activePromptPreset?: PromptPreset | null
  promptPresets?: readonly PromptPreset[]
  onOpenPromptLibrary?: () => void
  onSelectPromptPreset?: (presetId: string | null) => void
  // Questions to send as the first message, offered while the composer
  // holds no draft that sending one would bypass.
  suggestedQuestions?: readonly SuggestedQuestion[]
  onAskSuggestedQuestion?: (question: string) => void
  hasDraft?: boolean
  composerNotice?: React.ReactNode
  uploadError?: ComposerError | null
  onDismissUploadError?: () => void
  quote?: string | null
  onClearQuote?: () => void
}

// isTemporaryMode is forwarded to the embedded ChatInput so the input can
// adopt the dashed border treatment when the parent is in temporary mode.

export const WelcomeScreen = memo(function WelcomeScreen({
  chatId,
  isDarkMode,
  isPremium,
  models,
  onSubmit,
  input,
  setInput,
  loadingState,
  cancelGeneration,
  inputRef,
  handleInputFocus,
  handleDocumentUpload,
  processedDocuments,
  removeDocument,
  selectedModel,
  handleModelSelect,
  expandedLabel,
  handleLabelClick,
  webSearchEnabled,
  onWebSearchToggle,
  researchEnabled,
  researchAvailable,
  onResearchToggle,
  connectors,
  voice,
  reasoningEffort,
  setReasoningEffort,
  thinkingEnabled,
  setThinkingEnabled,
  autoIntelligence,
  setAutoIntelligence,
  isTemporaryMode,
  activePromptPreset,
  promptPresets,
  onOpenPromptLibrary,
  onSelectPromptPreset,
  suggestedQuestions,
  onAskSuggestedQuestion,
  hasDraft = false,
  composerNotice,
  uploadError,
  onDismissUploadError,
  quote,
  onClearQuote,
}: WelcomeScreenProps) {
  const { user, isSignedIn } = useUser()
  const { api, profile } = useHarness()
  // The nickname saved in Settings greets a signed-in user.
  const nickname =
    user?.id && typeof profile.nickname === 'string' ? profile.nickname : ''
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false)
  const fallbackInputRef = useRef<HTMLTextAreaElement>(null)

  // Determine the greeting text based on time of day
  const getGreeting = () => {
    const name = nickname || user?.firstName
    if (!name) {
      return 'Tinfoil Chat'
    }
    return timeOfDayGreeting(name)
  }

  // Don't show loading skeleton - show the welcome screen immediately
  // Models will populate when they're loaded

  return (
    <motion.div
      className="relative flex min-h-full w-full flex-col items-center overflow-y-auto"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: 0.6,
        ease: 'easeOut',
        delay: 0.1,
      }}
    >
      {/* Asymmetric spacers bias the panel above center so the model menu,
          which opens below the input, has room on tall screens. */}
      {/* On desktop the privacy and legal notices share the space equally
          above and below the greeting, composer and visible questions. */}
      <div
        className={cn(
          'flex min-h-40 w-full flex-[2] items-center justify-center px-8 md:min-h-fit md:flex-1',
          '@xl/conversation:items-start @xl/conversation:pb-4',
          isTemporaryMode ? '@xl/conversation:pt-2' : '@xl/conversation:pt-4',
        )}
      >
        <div className="flex items-center @xl/conversation:min-h-10">
          <WelcomePrivacyButton onClick={() => setIsPrivacyOpen(true)} />
        </div>
      </div>
      <div className="relative z-10 flex w-full max-w-4xl justify-center px-8 md:py-4">
        <div className="w-full max-w-2xl">
          <motion.h1
            className="flex items-center justify-center gap-3 text-2xl font-medium tracking-tight text-content-primary md:text-3xl"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: 0.5,
              ease: 'easeOut',
              delay: 0.2,
            }}
          >
            {getGreeting()}
          </motion.h1>

          {/* Privacy explainer */}
          <Modal
            isOpen={isPrivacyOpen}
            onClose={() => setIsPrivacyOpen(false)}
            className="max-w-2xl"
          >
            <ModalTitle className="pr-8 font-semibold leading-none tracking-tight">
              {WELCOME_PRIVACY_LABEL}
            </ModalTitle>
            <ul className="mt-4 space-y-4 text-base leading-relaxed text-content-secondary">
              {PRIVACY_POINTS.map((segments, index) => (
                <li key={index} className="flex items-start gap-2">
                  <TfChevronRight
                    aria-hidden="true"
                    className="mt-1 h-4 w-4 shrink-0"
                  />
                  <span>
                    <FadeInLines segments={segments} />
                  </span>
                </li>
              ))}
            </ul>
            <DataFlowDiagram />
          </Modal>

          <div className="mt-8">
            {/* Centered Chat Input - Desktop only */}
            {onSubmit && input !== undefined && setInput && (
              <motion.div
                className="hidden md:block"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{
                  duration: 0.5,
                  ease: 'easeOut',
                  delay: 0.4,
                }}
              >
                {composerNotice}
                <ChatInput
                  chatId={chatId}
                  input={input}
                  setInput={setInput}
                  handleSubmit={onSubmit}
                  loadingState={loadingState ?? 'idle'}
                  cancelGeneration={cancelGeneration ?? (() => {})}
                  inputRef={inputRef ?? fallbackInputRef}
                  handleInputFocus={handleInputFocus ?? (() => {})}
                  inputMinHeight={CONSTANTS.WELCOME_INPUT_MIN_HEIGHT}
                  isDarkMode={isDarkMode}
                  handleDocumentUpload={handleDocumentUpload}
                  processedDocuments={processedDocuments}
                  removeDocument={removeDocument}
                  uploadError={uploadError}
                  onDismissUploadError={onDismissUploadError}
                  isPremium={isPremium}
                  quote={quote}
                  onClearQuote={onClearQuote}
                  hasMessages={false}
                  modelSelectorButton={
                    models &&
                    selectedModel &&
                    handleModelSelect &&
                    handleLabelClick ? (
                      <ComposerModelSelector
                        isOpen={expandedLabel === 'model'}
                        onToggle={() => handleLabelClick('model', () => {})}
                        selectedModel={selectedModel}
                        onSelect={handleModelSelect}
                        isDarkMode={isDarkMode}
                        models={models}
                        preferredPosition="below"
                        reasoningEffort={reasoningEffort}
                        onEffortChange={setReasoningEffort}
                        thinkingEnabled={thinkingEnabled}
                        onThinkingEnabledChange={setThinkingEnabled}
                        autoIntelligence={autoIntelligence}
                        onAutoIntelligenceChange={setAutoIntelligence}
                      />
                    ) : undefined
                  }
                  webSearchEnabled={webSearchEnabled}
                  onWebSearchToggle={onWebSearchToggle}
                  researchEnabled={researchEnabled}
                  researchAvailable={researchAvailable}
                  onResearchToggle={onResearchToggle}
                  connectors={connectors}
                  voice={voice}
                  isTemporaryMode={isTemporaryMode}
                  activePromptPreset={activePromptPreset}
                  promptPresets={promptPresets}
                  onOpenPromptLibrary={onOpenPromptLibrary}
                  onSelectPromptPreset={onSelectPromptPreset}
                />
              </motion.div>
            )}

            {connectors?.available &&
              connectors.announce &&
              !hasDraft &&
              isSignedIn &&
              user.id === api.userId && (
                <ConnectorsAnnouncement
                  key={user.id}
                  api={api}
                  user={user}
                  onExplore={connectors.onManage}
                />
              )}
            {!!suggestedQuestions?.length && onAskSuggestedQuestion && (
              <motion.div
                hidden={hasDraft}
                className="mt-3 max-md:hidden"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{
                  duration: 0.5,
                  ease: 'easeOut',
                  delay: 0.4,
                }}
              >
                <SuggestedQuestions
                  questions={suggestedQuestions}
                  onAsk={onAskSuggestedQuestion}
                />
              </motion.div>
            )}
          </div>
        </div>
      </div>
      <div className="w-full px-8 pb-8 md:flex-1 md:pb-0">
        {isSignedIn === false && (
          <p className="mx-auto max-w-2xl text-balance px-4 text-center text-xs leading-relaxed text-content-secondary">
            By using this chat, you agree to our{' '}
            <a
              href={TERMS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="underline transition-colors hover:text-content-primary"
            >
              Terms of Service
            </a>{' '}
            and{' '}
            <a
              href={PRIVACY_POLICY_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="underline transition-colors hover:text-content-primary"
            >
              Privacy Policy
            </a>
            .
          </p>
        )}
      </div>
      <div className="flex-[3] md:hidden" />
    </motion.div>
  )
})
