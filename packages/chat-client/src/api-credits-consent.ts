// Where a signed-in user's account keeps the workspaces whose API credits
// they let pay for chat past the hourly limit: Clerk's unsafeMetadata, which
// follows the account to every device and client. An organization's
// workspace is kept by its id, the personal workspace as PERSONAL_WORKSPACE.
export const API_CREDITS_METADATA_KEY = 'api_credits_workspaces'
export const DEFAULT_API_CREDITS_ENABLED = true
const CREDITS_CHOICE_PREFIX = 'api_credits_enabled_'
const PERSONAL_WORKSPACE = 'personal'

const workspaceKey = (workspace: string | null) =>
  workspace ?? PERSONAL_WORKSPACE

const choiceKey = (workspace: string | null) =>
  CREDITS_CHOICE_PREFIX + workspaceKey(workspace)

// Whether the account's metadata lets API credits pay past the hourly limit
// in workspace, null for the personal one.
export function creditsChoice(
  metadata: unknown,
  workspace: string | null,
): boolean | undefined {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata))
    return false
  const fields = metadata as Record<string, unknown>
  const key = choiceKey(workspace)
  if (Object.hasOwn(fields, key)) return fields[key] === true
  // An existing allowlist cannot distinguish an opt-out from a workspace
  // never visited. Preserve its exclusions until that workspace is edited.
  if (!Object.hasOwn(fields, API_CREDITS_METADATA_KEY)) return undefined
  const legacy = fields[API_CREDITS_METADATA_KEY]
  return Array.isArray(legacy) && legacy.includes(workspaceKey(workspace))
}

export function creditsAllowed(metadata: unknown, workspace: string | null) {
  return creditsChoice(metadata, workspace) ?? DEFAULT_API_CREDITS_ENABLED
}

// The account's metadata with API credits allowed or not in workspace, and
// everything else as it was: Clerk replaces the whole of it on update.
// Use Clerk's partial updateMetadata endpoint so concurrent workspace edits merge.
export function creditsMetadataPatch(
  metadata: Record<string, unknown>,
  workspace: string | null,
  allowed: boolean,
) {
  const unsafeMetadata: Record<string, boolean | string[]> = {
    [choiceKey(workspace)]: allowed,
  }
  const legacy = metadata[API_CREDITS_METADATA_KEY]
  const payer = workspaceKey(workspace)
  if (!allowed && Array.isArray(legacy) && legacy.includes(payer)) {
    // Older clients only consult the allowlist. Never create it for new accounts.
    unsafeMetadata[API_CREDITS_METADATA_KEY] = legacy.filter(
      (entry): entry is string => typeof entry === 'string' && entry !== payer,
    )
  }
  return { unsafeMetadata }
}
