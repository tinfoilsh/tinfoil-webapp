import { VOICE_ONBOARDING_PREFIX } from '@/constants/storage-keys'
import { logError } from '@/utils/error-handling'
import type { useUser } from '@clerk/react'

type User = NonNullable<ReturnType<typeof useUser>['user']>
const pending = new Set<string>()
const keyFor = (id: string) =>
  `${VOICE_ONBOARDING_PREFIX}:${encodeURIComponent(id)}`

function syncedOrPending(user: User) {
  return (
    user.unsafeMetadata.has_completed_voice_onboarding === true ||
    pending.has(user.id)
  )
}

export function hasCompletedVoiceOnboarding(user: User) {
  if (syncedOrPending(user)) return true
  try {
    return localStorage.getItem(keyFor(user.id)) === 'true'
  } catch {
    return false
  }
}

export async function completeVoiceOnboarding(user: User) {
  if (syncedOrPending(user)) return
  const userId = user.id
  pending.add(userId)
  try {
    localStorage.setItem(keyFor(userId), 'true')
  } catch (error) {
    logError('Could not save voice onboarding on this device', error, {
      component: 'VoiceLauncher',
    })
  }
  try {
    await user.update({
      unsafeMetadata: {
        ...user.unsafeMetadata,
        has_completed_voice_onboarding: true,
      },
    })
  } catch (error) {
    logError('Could not sync voice onboarding', error, {
      component: 'VoiceLauncher',
    })
  } finally {
    pending.delete(userId)
  }
}
