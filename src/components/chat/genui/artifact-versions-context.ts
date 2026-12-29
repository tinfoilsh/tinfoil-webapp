import type { ArtifactLookup } from '@/services/harness/followed-artifacts'
import { createContext } from 'react'
import type { ArtifactPreviewSidebarDetail } from './widgets/ArtifactPreview'

// The versions the open stored chat's replies drew, which its artifact cards
// show as their artifacts' latest versions. Without it, as in a chat kept on
// this device or a shared chat, a card shows the version it drew.
export interface ArtifactVersions {
  // The open chat.
  threadId: string
  // Each version the chat's replies drew, by drawing.
  lookup: ArtifactLookup | undefined
  // An artifact's latest version, as the sidebar draws it, or nothing when
  // the sidebar cannot draw it.
  loadLatest(artifactId: string): Promise<ArtifactPreviewSidebarDetail | null>
}

export const ArtifactVersionsContext = createContext<ArtifactVersions | null>(
  null,
)
