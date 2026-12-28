import { useEffect, useState } from 'react'

/** Whether the browser lists a camera, which it can do before any is used. */
export function useHasCamera(): boolean {
  const [hasCamera, setHasCamera] = useState(false)
  useEffect(() => {
    let current = true
    navigator.mediaDevices
      ?.enumerateDevices?.()
      .then((devices) => {
        if (current)
          setHasCamera(devices.some((device) => device.kind === 'videoinput'))
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [])
  return hasCamera
}
