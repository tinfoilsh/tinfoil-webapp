import type { Chat } from '@/components/chat/types'
import { lastActive } from '@/services/harness/view-model'
import type { Project } from '@/types/project'

type ListedChat = Pick<
  Chat,
  'projectId' | 'activityAt' | 'createdAt' | 'isBlankChat' | 'isTemporary'
>

// The projects with the most recently active first, each saying when it or
// one of its stored chats was last active. The harness says when as it lists
// the projects, and a chat listed since may have been active after.
export function projectsByActivity(
  projects: Project[],
  chats: ListedChat[],
): Project[] {
  const times = new Map(
    projects.map((project) => [
      project.id,
      Date.parse(project.activityAt ?? project.updatedAt) || 0,
    ]),
  )
  for (const chat of chats) {
    if (!chat.projectId || chat.isBlankChat || chat.isTemporary) continue
    const listed = times.get(chat.projectId)
    if (listed !== undefined)
      times.set(chat.projectId, Math.max(listed, lastActive(chat)))
  }
  const timeOf = (project: Project) => times.get(project.id) ?? 0
  return [...projects]
    .sort((a, b) => timeOf(b) - timeOf(a))
    .map((project) => {
      const time = timeOf(project)
      return {
        ...project,
        activityAt: time ? new Date(time).toISOString() : undefined,
      }
    })
}
