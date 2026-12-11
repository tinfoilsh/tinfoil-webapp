import { logError } from '@tinfoil/chat-client/logging'
import { useEffect, useState } from 'react'

// The window the panel is in, once the browser has said.
export function useWindowId(): number | undefined {
  const [windowId, setWindowId] = useState<number>()
  useEffect(() => {
    let closed = false
    chrome.windows.getCurrent().then(
      ({ id }) => {
        if (!closed) setWindowId(id)
      },
      (cause) => logError('Unable to find the window of the panel', cause),
    )
    return () => {
      closed = true
    }
  }, [])
  return windowId
}
