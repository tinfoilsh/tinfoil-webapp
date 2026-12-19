import { API_BASE_URL } from '@/config'
import { authTokenManager } from '@/services/auth'

const VOICE_ONBOARDING_PATH = '/api/app/voice-onboarding'

export async function completeVoiceOnboarding() {
  const response = await fetch(`${API_BASE_URL}${VOICE_ONBOARDING_PATH}`, {
    method: 'POST',
    headers: await authTokenManager.getAuthHeaders(),
  })
  if (!response.ok) {
    throw new Error(`Failed to save voice onboarding: ${response.status}`)
  }
}
