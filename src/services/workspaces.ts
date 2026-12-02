import {
  WORKSPACE_DEVICE_ORGS,
  WORKSPACE_LAST_USED,
  WORKSPACE_SEAT_LOST,
  WORKSPACE_SELECTED,
} from '@/constants/storage-keys'
import { createStore, useStore } from '@/services/harness/store'
import { logError } from '@/utils/error-handling'
import { z } from 'zod'

// An organization's workspace, where the organization gave the user a
// Tinfoil Chat seat. Each workspace is an account of its own: its chats,
// settings, content key and passkey backup are its alone.
export interface OrgWorkspace {
  org: string
  name: string
}

// The workspace this page serves: an organization's, or null for the user's
// personal one. A page serves one workspace for as long as it is open, and
// another opens by reloading, so nothing a page started in one workspace
// finishes in another.
const current = createStore<OrgWorkspace | null>(null)

export const currentWorkspace = () => current.get()
export const useCurrentWorkspace = () => useStore(current)

export function enterWorkspace(workspace: OrgWorkspace | null) {
  if (workspace) rememberWorkspaceOnDevice(workspace)
  current.set(workspace)
}

// The name a value of a workspace is stored under on this device, the
// current one's unless another is named. The personal workspace keeps the
// names it always had.
export function workspaceStorageKey(
  name: string,
  org: string | null = current.get()?.org ?? null,
): string {
  return org ? `${name}:${org}` : name
}

const workspaceSchema = z.object({ org: z.string(), name: z.string() })
const selectionSchema = z.object({
  userId: z.string(),
  workspace: workspaceSchema.nullable(),
})

function readSelection(storage: Storage, key: string, userId: string) {
  try {
    const parsed = selectionSchema.safeParse(
      JSON.parse(storage.getItem(key) ?? 'null'),
    )
    return parsed.success && parsed.data.userId === userId
      ? { workspace: parsed.data.workspace }
      : undefined
  } catch {
    return undefined
  }
}

// The workspace a user works in on this tab: the one the tab chose, else the
// one the user last chose on this device, else their personal one.
export function selectedWorkspace(userId: string): OrgWorkspace | null {
  return (
    (
      readSelection(sessionStorage, WORKSPACE_SELECTED, userId) ??
      readSelection(localStorage, WORKSPACE_LAST_USED, userId)
    )?.workspace ?? null
  )
}

// Opens a workspace in this tab, and in the tabs the user opens next, by
// reloading the page into it. Every workspace keeps its data on the device.
export function switchWorkspace(
  userId: string,
  workspace: OrgWorkspace | null,
): boolean {
  const selection = JSON.stringify({ userId, workspace })
  try {
    sessionStorage.setItem(WORKSPACE_SELECTED, selection)
    localStorage.setItem(WORKSPACE_LAST_USED, selection)
  } catch (error) {
    logError('Failed to switch workspaces', error, {
      component: 'workspaces',
      action: 'switchWorkspace',
    })
    return false
  }
  window.location.reload()
  return true
}

// Leaves an organization's workspace whose seat is gone for the personal
// one. The workspace's data stays on the device for when the seat returns,
// and the user is told once the page reopens.
export function leaveWorkspace(userId: string, workspace: OrgWorkspace) {
  try {
    sessionStorage.setItem(WORKSPACE_SEAT_LOST, workspace.name)
  } catch {
    // The user is not told; the page still leaves the workspace.
  }
  switchWorkspace(userId, null)
}

// The organization whose seat this tab lost, once.
export function takeSeatLossNotice(): string | null {
  try {
    const name = sessionStorage.getItem(WORKSPACE_SEAT_LOST)
    sessionStorage.removeItem(WORKSPACE_SEAT_LOST)
    return name
  } catch {
    return null
  }
}

// The organization workspaces this device keeps data of, by the name each
// last had here.
export function workspacesOnDevice(): OrgWorkspace[] {
  try {
    const parsed = z
      .array(workspaceSchema)
      .safeParse(
        JSON.parse(localStorage.getItem(WORKSPACE_DEVICE_ORGS) ?? '[]'),
      )
    return parsed.success ? parsed.data : []
  } catch {
    return []
  }
}

function rememberWorkspaceOnDevice(workspace: OrgWorkspace) {
  const others = workspacesOnDevice().filter(
    (known) => known.org !== workspace.org,
  )
  try {
    localStorage.setItem(
      WORKSPACE_DEVICE_ORGS,
      JSON.stringify([...others, workspace]),
    )
  } catch (error) {
    logError('Failed to record a workspace on this device', error, {
      component: 'workspaces',
      action: 'rememberWorkspaceOnDevice',
    })
  }
}
