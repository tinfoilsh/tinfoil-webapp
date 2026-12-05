import { ROUTES } from './protocol'
import type { HarnessAPI } from './runtime'
import type { Artifact, ArtifactPage, OpenedArtifact } from './types'

// The artifacts the replies in the account's stored chats drew, which the
// harness keeps beside each chat. It lists none of a chat kept on this
// device.

// What tells one artifact from another: its chat, the reply that drew it and
// the call it was drawn with.
export const artifactKey = ({
  threadId,
  messageId,
  toolCallId,
}: Pick<Artifact, 'threadId' | 'messageId' | 'toolCallId'>) =>
  JSON.stringify([threadId, messageId, toolCallId])

// A page of the artifacts of every stored chat, or of a project's chats,
// newest first by when their reply was written. The page after the last has
// an empty cursor. While the page says it is indexing, the harness is still
// finding the artifacts of chats stored before it kept them beside each
// chat, and the first page listed again shows more of them.
export const listArtifacts = (
  api: HarnessAPI,
  { projectId, cursor }: { projectId?: string; cursor?: string },
  signal?: AbortSignal,
) =>
  api.post<ArtifactPage>(
    ROUTES.artifactsList,
    { ...(projectId ? { projectId } : {}), ...(cursor ? { cursor } : {}) },
    { signal },
  )

// The pages read so far with another after them. The list can change between
// two pages, so an artifact already read is left out.
export function withArtifactPage(
  read: readonly Artifact[],
  page: readonly Artifact[],
): Artifact[] {
  const known = new Set(read.map(artifactKey))
  const merged = [...read]
  for (const artifact of page) {
    const key = artifactKey(artifact)
    if (known.has(key)) continue
    known.add(key)
    merged.push(artifact)
  }
  return merged
}

// An artifact with the arguments its reply drew it with, as the chat's
// timeline holds them.
export const getArtifact = (
  api: HarnessAPI,
  { threadId, messageId, toolCallId }: Artifact,
  signal?: AbortSignal,
) =>
  api.post<OpenedArtifact>(
    ROUTES.artifactGet,
    { threadId, messageId, toolCallId },
    { signal },
  )
