import { useProfileSetting } from '@/services/harness/provider'
import {
  pushPermissionGranted,
  requestPushPermission,
} from '@/services/notifications/push-notifications'
import { logError } from '@/utils/error-handling'
import { useReducer } from 'react'

/**
 * Whether the account always asks to be notified of a reply still running
 * after a short wait, and the switch that changes it.
 */
export function useAlwaysNotify(): [boolean, (enabled: boolean) => void] {
  const [alwaysNotify, setAlwaysNotify] = useProfileSetting(
    'alwaysNotifyEnabled',
    false,
  )
  // The browser's permission is read as settings render, and changes
  // without a render, so answering the prompt renders them again.
  const [, permissionAnswered] = useReducer((answers: number) => answers + 1, 0)
  // Turning it on asks this browser for permission, which only a click can.
  const changeAlwaysNotify = (enabled: boolean) => {
    if (enabled && !pushPermissionGranted())
      void requestPushPermission()
        .then(permissionAnswered)
        .catch((error) =>
          logError('Failed to ask for notification permission', error, {
            component: 'useAlwaysNotify',
            action: 'changeAlwaysNotify',
          }),
        )
    setAlwaysNotify(enabled)
  }
  return [alwaysNotify, changeAlwaysNotify]
}
