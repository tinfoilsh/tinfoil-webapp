import type { ArtifactVersions } from '@/components/chat/genui/artifact-versions-context'
import {
  loadLatestArtifact,
  type ArtifactPreviewSidebarDetail,
  type OpenedArtifactPreview,
} from '@/components/chat/genui/widgets/ArtifactPreview'
import { drawingKey } from '@/services/harness/followed-artifacts'
import { useHarness } from '@/services/harness/provider'
import { logError, logWarning } from '@/utils/error-handling'
import { useEffect, useState } from 'react'

// Failure case to prevent:
// What the artifact sidebar shows of what a card or list opened: the version
// it drew, or the artifact's latest version once it loads when the card
// follows its artifact there, and the drawn version when it cannot load.
// Only a successful lookup can confirm that a stored drawing is current.
export function useOpenedArtifact(
  opened: OpenedArtifactPreview | null,
  versions: ArtifactVersions | undefined,
): {
  artifact: ArtifactPreviewSidebarDetail | null
  loading: boolean
  latestFailed: boolean
  retryLookup?: () => void
} {
  const { api } = useHarness()
  const source = opened?.artifact.drawing
  const lookup =
    source && source.threadId === versions?.threadId
      ? versions.lookup
      : undefined
  const drawing =
    source && lookup?.status === 'ready'
      ? lookup.drawings[drawingKey(source.messageId, source.toolCallId)]
      : undefined
  const artifactId = lookup
    ? drawing?.latest && drawing.artifactId
    : opened?.latestArtifactId
  // The latest version each opening loaded, or null when it could not.
  const [loaded, setLoaded] = useState<{
    opened: OpenedArtifactPreview
    lookup: ArtifactVersions['lookup']
    latest: ArtifactPreviewSidebarDetail | null
  } | null>(null)

  useEffect(() => {
    if (!opened || !artifactId) return
    const controller = new AbortController()
    loadLatestArtifact(api, artifactId, controller.signal)
      .then((latest) => {
        if (controller.signal.aborted) return
        if (!latest)
          logWarning('The latest version of an artifact cannot be drawn', {
            component: 'useOpenedArtifact',
            action: 'load',
          })
        setLoaded({ opened, lookup, latest })
      })
      .catch((cause) => {
        if (controller.signal.aborted) return
        logError('Failed to load the latest version of an artifact', cause, {
          component: 'useOpenedArtifact',
          action: 'load',
        })
        setLoaded({ opened, lookup, latest: null })
      })
    return () => controller.abort()
  }, [api, opened, lookup, artifactId])

  if (lookup?.status === 'failed')
    return {
      artifact: null,
      loading: false,
      latestFailed: true,
      retryLookup: lookup.retry,
    }
  if (lookup?.status === 'checking')
    return { artifact: null, loading: true, latestFailed: false }
  if (!artifactId)
    return {
      artifact: opened?.artifact ?? null,
      loading: false,
      latestFailed: false,
    }
  if (loaded?.opened !== opened || loaded.lookup !== lookup)
    return { artifact: null, loading: true, latestFailed: false }
  return loaded.latest
    ? { artifact: loaded.latest, loading: false, latestFailed: false }
    : { artifact: null, loading: false, latestFailed: true }
}
