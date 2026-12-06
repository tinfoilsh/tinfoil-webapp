import {
  loadLatestArtifact,
  type ArtifactPreviewSidebarDetail,
  type OpenedArtifactPreview,
} from '@/components/chat/genui/widgets/ArtifactPreview'
import { useHarness } from '@/services/harness/provider'
import { logError, logWarning } from '@/utils/error-handling'
import { useEffect, useState } from 'react'

// What the artifact sidebar shows of what a card or list opened: the version
// it drew, or the artifact's latest version once it loads when the card
// follows its artifact there, and the drawn version when it cannot load.
export function useOpenedArtifact(opened: OpenedArtifactPreview | null): {
  artifact: ArtifactPreviewSidebarDetail | null
  loading: boolean
  latestFailed: boolean
} {
  const { api } = useHarness()
  // The latest version each opening loaded, or null when it could not.
  const [loaded, setLoaded] = useState<{
    opened: OpenedArtifactPreview
    latest: ArtifactPreviewSidebarDetail | null
  } | null>(null)

  useEffect(() => {
    const artifactId = opened?.latestArtifactId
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
        setLoaded({ opened, latest })
      })
      .catch((cause) => {
        if (controller.signal.aborted) return
        logError('Failed to load the latest version of an artifact', cause, {
          component: 'useOpenedArtifact',
          action: 'load',
        })
        setLoaded({ opened, latest: null })
      })
    return () => controller.abort()
  }, [api, opened])

  if (!opened?.latestArtifactId)
    return {
      artifact: opened?.artifact ?? null,
      loading: false,
      latestFailed: false,
    }
  if (loaded?.opened !== opened)
    return { artifact: null, loading: true, latestFailed: false }
  return loaded.latest
    ? { artifact: loaded.latest, loading: false, latestFailed: false }
    : { artifact: opened.artifact, loading: false, latestFailed: true }
}
