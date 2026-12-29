import { logError } from '@/utils/error-handling'
import { listThreadArtifacts } from './artifacts'
import type { HarnessAPI } from './runtime'
import { createStore } from './store'
import type { Message, ThreadArtifact } from './types'

// The widget whose calls draw artifacts.
const ARTIFACT_WIDGET = 'render_artifact_preview'

// What names a drawing in a chat: the reply that drew it and its call.
export const drawingKey = (messageId: string, toolCallId: string) =>
  JSON.stringify([messageId, toolCallId])

// The versions a stored chat's replies drew, by drawing.
export type ChatArtifacts = Readonly<Record<string, ThreadArtifact>>

export type ArtifactLookup =
  | { status: 'checking' }
  | { status: 'ready'; drawings: ChatArtifacts }
  | { status: 'failed'; retry: () => void }

export const CHECKING_ARTIFACTS: ArtifactLookup = { status: 'checking' }

// Whether a chat's replies drew an artifact the harness accepted, which it
// keeps as a version of one.
export const drawsArtifact = (messages: readonly Message[]) =>
  messages.some((message) =>
    message.timeline?.some(
      (block) =>
        block.type === 'tool_call' &&
        block.name === ARTIFACT_WIDGET &&
        block.result !== undefined &&
        !block.invalidArguments,
    ),
  )

// The versions each stored chat's replies drew, as the harness last
// followed them to their latest versions. A chat shows those it holds until
// it is read again.
export class FollowedArtifacts {
  readonly chats = createStore<Readonly<Record<string, ArtifactLookup>>>({})
  // The read of each chat under way.
  private readonly reading = new Map<string, AbortController>()

  constructor(private readonly api: HarnessAPI) {}

  // Reads a stored chat's versions, in place of a read of it under way.
  async read(threadId: string): Promise<void> {
    this.reading.get(threadId)?.abort()
    const controller = new AbortController()
    const signal = this.api.signal({ signal: controller.signal })
    this.reading.set(threadId, controller)
    const publish = (lookup: ArtifactLookup) =>
      this.chats.update((chats) => ({ ...chats, [threadId]: lookup }))
    publish(CHECKING_ARTIFACTS)
    try {
      const { artifacts } = await listThreadArtifacts(
        this.api,
        threadId,
        controller.signal,
      )
      if (signal.aborted) return
      const drawings: Record<string, ThreadArtifact> = {}
      for (const artifact of artifacts)
        drawings[drawingKey(artifact.messageId, artifact.toolCallId)] = artifact
      publish({ status: 'ready', drawings })
    } catch (cause) {
      // A read ends unanswered once another takes its place, or once the
      // content key it was sent with changes.
      if (signal.aborted) return
      publish({ status: 'failed', retry: () => void this.read(threadId) })
      logError("Failed to follow a chat's artifacts", cause, {
        component: 'FollowedArtifacts',
        action: 'read',
      })
    } finally {
      if (this.reading.get(threadId) === controller)
        this.reading.delete(threadId)
    }
  }

  // Forgets every chat's versions, as when the content key that reads them
  // changes.
  clear(): void {
    for (const controller of this.reading.values()) controller.abort()
    this.reading.clear()
    this.chats.set({})
  }
}
