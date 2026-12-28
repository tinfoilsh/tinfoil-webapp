'use client'

import { useOptionalProject } from '@/components/project/project-context'
import { DEFAULT_CHAT_TITLE } from '@/constants/chat'
import { useArtifacts } from '@/hooks/use-artifacts'
import {
  artifactKey,
  getArtifact,
  listedVersion,
} from '@/services/harness/artifacts'
import { promoteProjectDocument } from '@/services/harness/projects'
import {
  ARTIFACT_VERSIONS_FEATURE,
  PROJECT_DOCUMENT_PROMOTE_FEATURE,
} from '@/services/harness/protocol'
import { useHarness, useSessionFeature } from '@/services/harness/provider'
import { HarnessError } from '@/services/harness/sse'
import type { Artifact } from '@/services/harness/types'
import { logError } from '@/utils/error-handling'
import {
  TfBoxCheckmark,
  TfChart,
  TfChat2,
  TfCode,
  TfCurlyBraces,
  TfDocument,
  TfDocumentPlus,
  TfDocumentWithCode,
  TfImage,
  TfLink,
  type IconType,
} from '@tinfoilsh/tinfoil-icons'
import { useEffect, useRef, useState } from 'react'
import { PiSpinner } from 'react-icons/pi'
import { formatRelativeTime } from './chat-list-utils'
import {
  artifactPreviewFromArguments,
  artifactSourceLabel,
  openArtifactPreviewSidebar,
  PROMOTABLE_ARTIFACT_TYPES,
} from './genui/widgets/ArtifactPreview'

const UNTITLED_ARTIFACT = 'Untitled artifact'
const OPEN_FAILED = 'This artifact could not be opened.'
const NOT_PREVIEWABLE =
  'This artifact cannot be previewed here. Open its chat to see it.'
const FINDING_OLDER_ARTIFACTS = 'Finding artifacts in older chats…'

// The icon of each kind of source this client knows.
const SOURCE_ICONS: Record<string, IconType> = {
  url: TfLink,
  html: TfCode,
  markdown: TfDocument,
  svg: TfImage,
  mermaid: TfChart,
  code: TfCurlyBraces,
}

// When the reply that drew an artifact was written, or nothing when the chat
// records no time this client can read.
function createdLabel(createdAt: string): string | null {
  const time = Date.parse(createdAt)
  return Number.isNaN(time) ? null : formatRelativeTime(new Date(time))
}

interface ArtifactListProps {
  // The project whose chats' artifacts are listed. Without one, the
  // artifacts of every stored chat are.
  projectId?: string
  onOpenChat: (threadId: string) => void
  // An artifact opened in the preview panel.
  onOpenArtifact?: () => void
}

/**
 * The artifacts the replies of stored chats drew. A row opens its artifact
 * in the artifact sidebar, as the artifact's card in its chat does, and
 * offers the chat itself.
 */
export function ArtifactList({
  projectId,
  onOpenChat,
  onOpenArtifact,
}: ArtifactListProps) {
  const { api } = useHarness()
  const project = useOptionalProject()
  const versions = useSessionFeature(ARTIFACT_VERSIONS_FEATURE)
  const promoteOffered = useSessionFeature(PROJECT_DOCUMENT_PROMOTE_FEATURE)
  const {
    artifacts,
    loading,
    error,
    indexing,
    hasMore,
    loadingMore,
    loadMore,
    retry,
  } = useArtifacts(projectId, versions)
  // The artifact being opened, and the one that could not be.
  const [opening, setOpening] = useState<string | null>(null)
  const [unopened, setUnopened] = useState<{
    key: string
    message: string
  } | null>(null)
  const [promoting, setPromoting] = useState<string | null>(null)
  const [promotedKeys, setPromotedKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  const [promoteError, setPromoteError] = useState<{
    key: string
    message: string
  } | null>(null)
  // Only the artifact asked for last opens.
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [api, projectId])

  const promote = async (artifact: Artifact) => {
    if (!projectId) return
    const key = artifactKey(artifact, versions)
    if (promoting === key || promotedKeys.has(key)) return
    setPromoting(key)
    setPromoteError(null)
    try {
      await promoteProjectDocument(
        api,
        projectId,
        listedVersion(artifact, versions),
      )
      setPromotedKeys((current) => {
        const next = new Set(current)
        next.add(key)
        return next
      })
      if (project?.activeProject?.id === projectId) {
        await project.refreshDocuments()
      }
    } catch (cause) {
      logError('Failed to add artifact to project files', cause, {
        component: 'ArtifactList',
        action: 'promote',
      })
      setPromoteError({
        key,
        message:
          cause instanceof HarnessError
            ? cause.message
            : 'Could not add artifact to project files.',
      })
    } finally {
      setPromoting((current) => (current === key ? null : current))
    }
  }

  const open = async (artifact: Artifact) => {
    const key = artifactKey(artifact, versions)
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setOpening(key)
    setUnopened(null)
    try {
      const target = listedVersion(artifact, versions)
      const opened = await getArtifact(api, target, controller.signal)
      if (controller.signal.aborted) return
      const preview = artifactPreviewFromArguments(opened.arguments)
      if (!preview) {
        setUnopened({ key, message: NOT_PREVIEWABLE })
        return
      }
      openArtifactPreviewSidebar(
        preview,
        'open',
        artifact.toolCallId,
        undefined,
        target,
      )
      onOpenArtifact?.()
    } catch (cause) {
      if (controller.signal.aborted) return
      logError('Failed to open an artifact', cause, {
        component: 'ArtifactList',
        action: 'open',
      })
      setUnopened({
        key,
        message: cause instanceof HarnessError ? cause.message : OPEN_FAILED,
      })
    } finally {
      if (request.current === controller) setOpening(null)
    }
  }

  if (loading)
    return (
      <p
        role="status"
        className="flex items-center justify-center gap-2 px-3 py-4 text-sm text-content-muted"
      >
        <PiSpinner className="h-4 w-4 animate-spin" aria-hidden="true" />
        Loading artifacts…
      </p>
    )

  const listFailed = !!error && !hasMore

  return (
    <div>
      {artifacts.length > 0 && (
        <ul className="space-y-1">
          {artifacts.map((artifact) => {
            const key = artifactKey(artifact, versions)
            const Icon = Object.hasOwn(SOURCE_ICONS, artifact.sourceType)
              ? SOURCE_ICONS[artifact.sourceType]
              : TfDocumentWithCode
            const chatTitle = artifact.threadTitle || DEFAULT_CHAT_TITLE
            const created = createdLabel(artifact.createdAt)
            return (
              <li key={key}>
                <div className="flex items-center gap-1 rounded-md transition-colors hover:bg-surface-chat">
                  <button
                    type="button"
                    onClick={() => void open(artifact)}
                    aria-busy={opening === key || undefined}
                    className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left"
                  >
                    {opening === key ? (
                      <PiSpinner
                        className="h-4 w-4 flex-none animate-spin text-content-muted"
                        aria-hidden="true"
                      />
                    ) : (
                      <Icon
                        className="h-4 w-4 flex-none text-content-muted"
                        aria-hidden="true"
                      />
                    )}
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm text-content-primary">
                        {artifact.title || UNTITLED_ARTIFACT}
                      </span>
                      <span className="truncate font-aeonik-fono text-[10px] text-content-muted">
                        {[
                          artifactSourceLabel(artifact.sourceType),
                          chatTitle,
                          created,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                  </button>
                  {projectId &&
                    promoteOffered &&
                    PROMOTABLE_ARTIFACT_TYPES.has(artifact.sourceType) && (
                      <button
                        type="button"
                        onClick={() => void promote(artifact)}
                        disabled={promoting === key || promotedKeys.has(key)}
                        aria-busy={promoting === key || undefined}
                        aria-label={
                          promotedKeys.has(key)
                            ? `Added ${artifact.title || UNTITLED_ARTIFACT} to project files`
                            : `Add ${artifact.title || UNTITLED_ARTIFACT} to project files`
                        }
                        title={
                          promotedKeys.has(key)
                            ? 'Added to project files'
                            : 'Add to project files'
                        }
                        className={
                          promotedKeys.has(key)
                            ? 'flex-none rounded p-1 text-highlight transition-colors'
                            : 'flex-none rounded p-1 text-content-muted transition-colors hover:text-content-primary'
                        }
                      >
                        {promoting === key ? (
                          <PiSpinner
                            className="h-3.5 w-3.5 animate-spin"
                            aria-hidden="true"
                          />
                        ) : promotedKeys.has(key) ? (
                          <TfBoxCheckmark
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                        ) : (
                          <TfDocumentPlus
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={() => onOpenChat(artifact.threadId)}
                    aria-label={`Open the chat ${chatTitle}`}
                    title="Open chat"
                    className="mr-1 flex-none rounded p-1 text-content-muted transition-colors hover:text-content-primary"
                  >
                    <TfChat2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
                {unopened?.key === key && (
                  <p
                    role="alert"
                    className="px-2 pb-1 font-aeonik-fono text-[10px] text-content-muted"
                  >
                    {unopened.message}
                  </p>
                )}
                {promoteError?.key === key && (
                  <p
                    role="alert"
                    className="px-2 pb-1 font-aeonik-fono text-[10px] text-content-muted"
                  >
                    {promoteError.message}
                  </p>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {artifacts.length === 0 && !hasMore && !error && !indexing && (
        <p className="px-3 py-4 text-center text-sm text-content-muted">
          No artifacts yet.
        </p>
      )}
      {indexing && (
        <p
          role="status"
          className="flex items-center justify-center gap-2 px-3 py-2 text-xs text-content-muted"
        >
          <PiSpinner className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          {FINDING_OLDER_ARTIFACTS}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="px-3 py-2 text-center text-xs text-content-muted"
        >
          {error}
        </p>
      )}
      {listFailed && (
        <div className="flex justify-center pb-2">
          <button
            type="button"
            onClick={retry}
            className="rounded-md border border-border-subtle px-3 py-1 text-xs text-content-secondary transition-colors hover:bg-surface-chat hover:text-content-primary"
          >
            Try again
          </button>
        </div>
      )}
      {hasMore && (
        <button
          type="button"
          disabled={loadingMore}
          onClick={() => void loadMore()}
          className="w-full px-4 py-3 text-xs text-content-secondary hover:text-content-primary disabled:opacity-50"
        >
          {loadingMore ? 'Loading…' : 'Load more'}
        </button>
      )}
    </div>
  )
}
