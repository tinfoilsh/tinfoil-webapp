import { ROUTES } from './protocol'
import type { HarnessAPI } from './runtime'
import type {
  Artifact,
  ArtifactPage,
  OpenedArtifact,
  ThreadArtifacts,
} from './types'

// The artifacts the replies in the account's stored chats drew. Where the
// harness offers artifact versions, an artifact lives apart from the chats:
// each render_artifact_preview call a stored chat's reply draws is a version
// of one, named by its artifactId, a new one unless the call's arguments name
// an artifactId, and the artifact shows its latest version wherever it was
// drawn. Otherwise each call is an artifact of its own, kept beside its
// chat. The harness lists none of a chat kept on this device.

// What tells one listed artifact from another: the artifact itself where
// the harness offers versions, and otherwise the chat, the reply that drew
// it and the call it was drawn with.
export const artifactKey = (artifact: Artifact, versions: boolean) =>
  versions
    ? artifact.artifactId
    : JSON.stringify([
        artifact.threadId,
        artifact.messageId,
        artifact.toolCallId,
      ])

// A page of the artifacts of every stored chat, or of a project's chats,
// newest first: where the harness offers versions, each artifact once, as
// its latest version, the last changed first, and otherwise each call by
// when its reply was written. The page after the last has an empty cursor.
// While the page says it is indexing, the harness is still finding the
// artifacts of chats stored before it kept them apart, and the first page
// listed again shows more of them.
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
  versions: boolean,
): Artifact[] {
  const known = new Set(read.map((artifact) => artifactKey(artifact, versions)))
  const merged = [...read]
  for (const artifact of page) {
    const key = artifactKey(artifact, versions)
    if (known.has(key)) continue
    known.add(key)
    merged.push(artifact)
  }
  return merged
}

// An artifact's latest version, named by its artifactId, or the version a
// reply drew, named by its chat, reply and call, with the arguments it was
// drawn with, as the chat's timeline holds them.
export const getArtifact = (
  api: HarnessAPI,
  version:
    | Pick<Artifact, 'artifactId'>
    | Pick<Artifact, 'threadId' | 'messageId' | 'toolCallId'>,
  signal?: AbortSignal,
) => api.post<OpenedArtifact>(ROUTES.artifactGet, version, { signal })

// What a listed artifact opens as: its latest version where the harness
// offers versions, and otherwise the version its reply drew.
export const listedVersion = (
  { artifactId, threadId, messageId, toolCallId }: Artifact,
  versions: boolean,
) => (versions ? { artifactId } : { threadId, messageId, toolCallId })

export const artifactDrawing = ({
  threadId,
  messageId,
  toolCallId,
}: Artifact) => ({ threadId, messageId, toolCallId })

// The versions a stored chat's replies drew, each with the artifact it is a
// version of and that artifact's latest version when another is newer.
export const listThreadArtifacts = (
  api: HarnessAPI,
  threadId: string,
  signal?: AbortSignal,
) => api.post<ThreadArtifacts>(ROUTES.artifactsThread, { threadId }, { signal })
