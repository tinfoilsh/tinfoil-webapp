// Where a signed-in user's account keeps the workspaces whose API credits
// they let pay for chat past the hourly limit: Clerk's unsafeMetadata, which
// follows the account to every device and client. An organization's
// workspace is kept by its id, the personal workspace as PERSONAL_WORKSPACE.
export const API_CREDITS_METADATA_KEY = 'api_credits_workspaces'
const PERSONAL_WORKSPACE = 'personal'

const workspaceKey = (workspace: string | null) =>
  workspace ?? PERSONAL_WORKSPACE

function allowedWorkspaces(metadata: unknown): string[] {
  const value =
    metadata && typeof metadata === 'object'
      ? (metadata as Record<string, unknown>)[API_CREDITS_METADATA_KEY]
      : undefined
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : []
}

// Whether the account's metadata lets API credits pay past the hourly limit
// in workspace, null for the personal one.
export function creditsAllowed(
  metadata: unknown,
  workspace: string | null,
): boolean {
  return allowedWorkspaces(metadata).includes(workspaceKey(workspace))
}

// The account's metadata with API credits allowed or not in workspace, and
// everything else as it was: Clerk replaces the whole of it on update.
export function withCreditsAllowed(
  metadata: Record<string, unknown> | undefined,
  workspace: string | null,
  allowed: boolean,
): Record<string, unknown> {
  const key = workspaceKey(workspace)
  const others = allowedWorkspaces(metadata).filter((entry) => entry !== key)
  return {
    ...metadata,
    [API_CREDITS_METADATA_KEY]: allowed ? [...others, key] : others,
  }
}
