import { listArtifacts, withArtifactPage } from '@/services/harness/artifacts'
import { useHarness } from '@/services/harness/provider'
import { HarnessError } from '@/services/harness/sse'
import type { Artifact, ArtifactPage } from '@/services/harness/types'
import { logError } from '@/utils/error-handling'
import { useCallback, useEffect, useRef, useState } from 'react'

const LIST_FAILED = 'The artifacts could not be loaded.'

// The artifacts of the account's stored chats, or of a project's chats, a
// page at a time, each once: by its artifactId where the harness offers
// versions. The list is read as it is shown, and again when the project it
// lists changes.
export function useArtifacts(projectId: string | undefined, versions: boolean) {
  const { api, chatRevision } = useHarness()
  const revision = versions ? chatRevision : undefined
  // The pages read so far, the cursor of the page after them, and whether
  // the harness was still finding the artifacts of older chats when it
  // listed the first page.
  const [listed, setListed] = useState<{
    artifacts: Artifact[]
    nextCursor: string
    indexing: boolean
  } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  // How many times the user read the list again after it failed.
  const [retries, setRetries] = useState(0)
  // Ends the pages being read once the list they belong to is left.
  const reading = useRef<AbortController | null>(null)

  const failed = useCallback((cause: unknown) => {
    logError('Failed to list artifacts', cause, {
      component: 'useArtifacts',
      action: 'list',
    })
    setError(cause instanceof HarnessError ? cause.message : LIST_FAILED)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    reading.current = controller
    setListed(null)
    setError(null)
    setLoadingMore(false)
    // Each listing finds the artifacts of a few more older chats, so the
    // first page is shown and listed again until the harness has found
    // them all.
    const listFirstPage = async () => {
      let page: ArtifactPage
      do {
        page = await listArtifacts(api, { projectId }, signal)
        if (signal.aborted) return
        setListed({
          artifacts: withArtifactPage([], page.artifacts, versions),
          nextCursor: page.nextCursor,
          indexing: page.indexing,
        })
      } while (page.indexing)
    }
    void listFirstPage().catch((cause) => {
      if (!signal.aborted) failed(cause)
    })
    return () => controller.abort()
  }, [api, projectId, versions, revision, retries, failed])

  // A page after the first is offered only once the first stops changing.
  const nextCursor = listed?.indexing ? undefined : listed?.nextCursor
  const loadMore = useCallback(async () => {
    const signal = reading.current?.signal
    if (!nextCursor || loadingMore || !signal) return
    setLoadingMore(true)
    setError(null)
    try {
      const page = await listArtifacts(
        api,
        { projectId, cursor: nextCursor },
        signal,
      )
      if (signal.aborted) return
      // A later page's indexing is left for the next time the list is read:
      // listing the first page again would drop the pages read.
      setListed(
        (read) =>
          read && {
            ...read,
            artifacts: withArtifactPage(
              read.artifacts,
              page.artifacts,
              versions,
            ),
            nextCursor: page.nextCursor,
          },
      )
    } catch (cause) {
      if (!signal.aborted) failed(cause)
    } finally {
      if (!signal.aborted) setLoadingMore(false)
    }
  }, [api, projectId, versions, nextCursor, loadingMore, failed])

  return {
    artifacts: listed?.artifacts ?? [],
    loading: !listed && !error,
    // Why the list, or its next page, could not be read.
    error,
    // Whether the first page is being listed again while the harness finds
    // the artifacts of older chats.
    indexing: !!listed?.indexing && !error,
    hasMore: !!nextCursor,
    loadingMore,
    loadMore,
    // Reads the list again once its first page failed.
    retry: () => setRetries((count) => count + 1),
  }
}
