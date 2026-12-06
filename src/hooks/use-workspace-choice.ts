import {
  hasChosenWorkspace,
  keepChosenWorkspace,
  refreshWorkspaces,
  reportWorkspacesError,
  switchWorkspace,
  useCurrentWorkspace,
  type OrgWorkspace,
} from '@/services/workspaces'
import { useEffect, useState } from 'react'

// Where a user's choice of workspace stands on this page: asked among the
// organization workspaces offered, made or not needed, or made for another
// workspace, which the page is leaving to load.
interface Choice {
  userId: string
  step: 'asking' | 'settled' | 'leaving'
  offered: OrgWorkspace[]
}

// Asks a user who holds an active seat in an organization's workspace which
// workspace to work in, once on each device. Choosing another workspace loads
// the page into it, so the page's first-run prompts wait while the choice is
// pending. A list of workspaces that fails to load asks nothing.
export function useWorkspaceChoice(userId: string | undefined) {
  const open = useCurrentWorkspace()
  const [choice, setChoice] = useState<Choice>()

  useEffect(() => {
    if (!userId) return
    if (hasChosenWorkspace(userId)) {
      setChoice({ userId, step: 'settled', offered: [] })
      return
    }
    let current = true
    refreshWorkspaces().then(
      (workspaces) => {
        const offered = workspaces
          .filter(({ active }) => active)
          .map(({ org, name }) => ({ org, name }))
        if (current)
          setChoice({
            userId,
            step: offered.length ? 'asking' : 'settled',
            offered,
          })
      },
      (error) => {
        reportWorkspacesError(error)
        if (current) setChoice({ userId, step: 'settled', offered: [] })
      },
    )
    return () => {
      current = false
    }
  }, [userId])

  const own = choice?.userId === userId ? choice : undefined

  const choose = (workspace: OrgWorkspace | null) => {
    if (!userId || own?.step !== 'asking') return
    const chosen = workspace
      ? { org: workspace.org, name: workspace.name }
      : null
    if ((chosen?.org ?? null) === (open?.org ?? null)) {
      keepChosenWorkspace(userId, chosen)
      setChoice({ ...own, step: 'settled' })
      return
    }
    setChoice({
      ...own,
      step: switchWorkspace(userId, chosen) ? 'leaving' : 'settled',
    })
  }

  return {
    isPending: !!userId && own?.step !== 'settled',
    isAsking: own?.step === 'asking',
    offered: own?.offered ?? [],
    choose,
    // Closing the question keeps the open workspace as the choice.
    dismiss: () => choose(open),
  }
}
