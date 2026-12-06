import { API_BASE_URL } from '@/config'
import {
  WORKSPACE_DEVICE_ORGS,
  WORKSPACE_LAST_USED,
  WORKSPACE_SEAT_LOST,
  WORKSPACE_SELECTED,
} from '@/constants/storage-keys'
import { authTokenManager, AuthTokenUnavailableError } from '@/services/auth'
import { createStore, useStore } from '@/services/harness/store'
import { logError } from '@/utils/error-handling'
import { useEffect } from 'react'
import { z } from 'zod'

// The form of an organization's id, which the chat service takes as a
// workspace.
const ORG_ID_PATTERN = /^org_[A-Za-z0-9]{1,60}$/
// Where a tab opens another workspace: the chat or project it shows belongs
// to the workspace it leaves.
const WORKSPACE_HOME_PATH = '/'

// An organization's workspace, where the organization gave the user a
// Tinfoil Chat seat. Each workspace is an account of its own: its chats,
// settings, content key and passkey backup are its alone.
export interface OrgWorkspace {
  org: string
  name: string
}

// An organization's workspace as a device keeps it, for one user.
export interface DeviceWorkspace extends OrgWorkspace {
  userId: string
}

// The workspace this page serves: an organization's, or null for the user's
// personal one. A page serves one workspace for as long as it is open, and
// another opens by reloading, so nothing a page started in one workspace
// finishes in another.
const current = createStore<DeviceWorkspace | null>(null)

export const currentWorkspace = (): OrgWorkspace | null => current.get()
export const useCurrentWorkspace = (): OrgWorkspace | null => useStore(current)

// Opens a workspace for this page. An organization's opens only once the
// device records that it keeps the workspace's data, so signing out finds
// and clears it; this throws when it cannot.
export function enterWorkspace(workspace: DeviceWorkspace | null) {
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

// The database of the chats a workspace keeps on this device, the current
// one's unless another is named. An organization's is named for its user
// too, so no other user who signs in on the device opens it.
export function workspaceDatabaseName(
  base: string,
  workspace: DeviceWorkspace | null = current.get(),
): string {
  return workspace ? `${base}:${workspace.org}:${workspace.userId}` : base
}

// The organizations whose workspaces store a value under a name on this
// device.
export function workspacesStoring(name: string): string[] {
  const prefix = `${name}:`
  return Array.from({ length: localStorage.length }, (_, index) =>
    localStorage.key(index),
  ).flatMap((key) =>
    key?.startsWith(prefix) && ORG_ID_PATTERN.test(key.slice(prefix.length))
      ? [key.slice(prefix.length)]
      : [],
  )
}

const orgIdSchema = z.string().regex(ORG_ID_PATTERN)
const workspaceSchema = z.object({ org: orgIdSchema, name: z.string() })
const deviceWorkspaceSchema = workspaceSchema.extend({ userId: z.string() })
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

// Whether a user chose a workspace on this device, the personal one included.
export function hasChosenWorkspace(userId: string): boolean {
  return readSelection(localStorage, WORKSPACE_LAST_USED, userId) !== undefined
}

function recordSelection(userId: string, workspace: OrgWorkspace | null) {
  const selection = JSON.stringify({ userId, workspace })
  localStorage.setItem(WORKSPACE_LAST_USED, selection)
  sessionStorage.setItem(WORKSPACE_SELECTED, selection)
}

// Records the workspace this page serves as the one the user chose, which
// the tabs the user opens next open in too.
export function keepChosenWorkspace(
  userId: string,
  workspace: OrgWorkspace | null,
) {
  try {
    recordSelection(userId, workspace)
  } catch (error) {
    logError('Failed to record the chosen workspace', error, {
      component: 'workspaces',
      action: 'keepChosenWorkspace',
    })
  }
}

// Keeps this tab in the workspace it opened, whichever another tab opens
// next.
export function keepWorkspaceInTab(
  userId: string,
  workspace: OrgWorkspace | null,
) {
  try {
    sessionStorage.setItem(
      WORKSPACE_SELECTED,
      JSON.stringify({ userId, workspace }),
    )
  } catch {
    // The tab opens in the workspace last chosen on the device.
  }
}

// Opens a workspace in this tab, and in the tabs the user opens next, by
// loading the home page into it. Every workspace keeps its data on the
// device. Returns whether the page is loading it: a choice the device cannot
// record leaves the page in the workspace it serves.
export function switchWorkspace(
  userId: string,
  workspace: OrgWorkspace | null,
): boolean {
  try {
    recordSelection(userId, workspace)
  } catch (error) {
    logError('Failed to switch workspaces', error, {
      component: 'workspaces',
      action: 'switchWorkspace',
    })
    return false
  }
  // A page load, not a route change: what the page holds in memory belongs
  // to the workspace it leaves.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign(WORKSPACE_HOME_PATH)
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
export function workspacesOnDevice(): DeviceWorkspace[] {
  try {
    const parsed = z
      .array(deviceWorkspaceSchema)
      .safeParse(
        JSON.parse(localStorage.getItem(WORKSPACE_DEVICE_ORGS) ?? '[]'),
      )
    return parsed.success ? parsed.data : []
  } catch {
    return []
  }
}

function rememberWorkspaceOnDevice(workspace: DeviceWorkspace) {
  const others = workspacesOnDevice().filter(
    (known) => known.org !== workspace.org || known.userId !== workspace.userId,
  )
  localStorage.setItem(
    WORKSPACE_DEVICE_ORGS,
    JSON.stringify([...others, workspace]),
  )
}

// --- The workspaces the user holds a seat in ---------------------------------

const WORKSPACES_PATH = '/api/chat/workspaces'
const WORKSPACE_LIST_TIMEOUT_MS = 8_000

// A workspace the control plane lists: one where the user was given a seat.
// An inactive seat does not open the workspace.
export interface ChatWorkspace extends OrgWorkspace {
  slug: string
  active: boolean
}

const listedSchema = z.object({
  org_id: orgIdSchema,
  name: z.string(),
  slug: z.string(),
  active: z.boolean(),
})
const listSchema = z.object({ workspaces: z.array(z.unknown()) })

export interface WorkspaceList {
  workspaces: ChatWorkspace[]
  loaded: boolean
}

const UNLOADED: WorkspaceList = { workspaces: [], loaded: false }
const list = createStore<WorkspaceList>(UNLOADED)
let pending: Promise<ChatWorkspace[]> | null = null
// Ends the loads that started before the list was forgotten.
let generation = 0

async function fetchWorkspaces(): Promise<ChatWorkspace[]> {
  const signal = AbortSignal.timeout(WORKSPACE_LIST_TIMEOUT_MS)
  const token = await authTokenManager.getValidToken(signal)
  const response = await fetch(new URL(WORKSPACES_PATH, API_BASE_URL), {
    signal,
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
    credentials: 'omit',
  })
  if (!response.ok)
    throw new Error(`Failed to load workspaces: ${response.status}`)
  // A workspace whose id the chat service would refuse is not offered.
  return listSchema
    .parse(await response.json())
    .workspaces.flatMap((listed) => {
      const parsed = listedSchema.safeParse(listed)
      if (!parsed.success) return []
      const { org_id, name, slug, active } = parsed.data
      return [{ org: org_id, name, slug, active }]
    })
}

// Loads the user's workspaces again. Concurrent calls share one request.
export function refreshWorkspaces(): Promise<ChatWorkspace[]> {
  if (pending) return pending
  const started = generation
  const request = fetchWorkspaces()
    .then((workspaces) => {
      if (started === generation) list.set({ workspaces, loaded: true })
      return workspaces
    })
    .finally(() => {
      if (pending === request) pending = null
    })
  pending = request
  return request
}

// Forgets the workspaces of a user who signed out.
export function forgetWorkspaces() {
  generation++
  pending = null
  list.set(UNLOADED)
}

export function reportWorkspacesError(error: unknown) {
  if (error instanceof AuthTokenUnavailableError) return
  logError('Failed to load workspaces', error, {
    component: 'workspaces',
    action: 'refreshWorkspaces',
  })
}

// The workspaces a signed-in user holds a seat in, loaded when the caller
// mounts and again whenever the window regains focus.
export function useWorkspaces(enabled: boolean): WorkspaceList {
  const value = useStore(list)
  useEffect(() => {
    if (!enabled) return
    const refresh = () => {
      void refreshWorkspaces().catch(reportWorkspacesError)
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [enabled])
  return value
}
