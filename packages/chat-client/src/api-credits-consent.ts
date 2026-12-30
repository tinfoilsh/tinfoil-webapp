// Where a signed-in user's account keeps the workspaces whose API credits
// they let pay for chat past the hourly limit: Clerk's unsafeMetadata, which
// follows the account to every device and client. An organization's
// workspace is kept by its id, the personal workspace as PERSONAL_WORKSPACE.
export const API_CREDITS_METADATA_KEY = 'api_credits_workspaces'
export const DEFAULT_API_CREDITS_ENABLED = true
const CREDITS_CHOICE_PREFIX = 'api_credits_enabled_'
const MAX_LEGACY_REPAIRS = 3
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

// Clerk merges boolean fields independently but replaces arrays. Reconcile
// the list from the returned flags if another workspace changed concurrently.
function correctedAllowlist(fields: Record<string, unknown>) {
  const legacy = fields[API_CREDITS_METADATA_KEY]
  if (!Array.isArray(legacy)) return
  const payers = new Set(
    legacy.filter((entry): entry is string => typeof entry === 'string'),
  )
  let changed = false
  for (const [name, value] of Object.entries(fields)) {
    if (!name.startsWith(CREDITS_CHOICE_PREFIX)) continue
    const payer = name.slice(CREDITS_CHOICE_PREFIX.length)
    if (payers.has(payer) === (value === true)) continue
    if (value === true) payers.add(payer)
    else payers.delete(payer)
    changed = true
  }
  if (changed) return [...payers]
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
  const legacy = correctedAllowlist({ ...metadata, ...unsafeMetadata })
  if (legacy) {
    // Older clients only consult the allowlist. Never create it for new accounts.
    unsafeMetadata[API_CREDITS_METADATA_KEY] = legacy
  }
  return { unsafeMetadata }
}

interface CreditsUser {
  id: string
  unsafeMetadata: Record<string, unknown>
  updateMetadata: (
    patch: ReturnType<typeof creditsMetadataPatch>,
  ) => Promise<{ id: string; unsafeMetadata: Record<string, unknown> }>
}

export async function saveCreditsChoice(
  user: CreditsUser,
  workspace: string | null,
  allowed: boolean,
) {
  const userId = user.id
  let result = await user.updateMetadata(
    creditsMetadataPatch(user.unsafeMetadata, workspace, allowed),
  )
  for (let attempt = 0; ; attempt++) {
    if (
      result.id !== userId ||
      result.unsafeMetadata[choiceKey(workspace)] !== allowed
    )
      throw new Error('The API credit choice could not be confirmed.')
    const legacy = correctedAllowlist(result.unsafeMetadata)
    if (!legacy) return
    if (attempt >= MAX_LEGACY_REPAIRS)
      throw new Error('API credit choices changed during sync.')
    result = await user.updateMetadata({
      unsafeMetadata: { [API_CREDITS_METADATA_KEY]: legacy },
    })
  }
}
