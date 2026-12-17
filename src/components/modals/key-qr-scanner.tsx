import { Button } from '@/components/ui/button'
import { createQrReader } from '@/services/keys/qr-reader'
import { logError } from '@/utils/error-handling'
import { useEffect, useEffectEvent, useRef, useState } from 'react'

interface KeyQrScannerProps {
  // Takes the text of the first QR code the camera sees.
  onScan: (text: string) => void
  onClose: () => void
}

function describeFailure(error: unknown): string {
  if (error instanceof DOMException && error.name === 'NotAllowedError')
    return 'Camera access was denied. Allow it in your browser settings, or enter the key instead.'
  if (error instanceof DOMException && error.name === 'NotFoundError')
    return 'No camera was found. Enter or upload the key instead.'
  return "The camera couldn't scan. Enter or upload the key instead."
}

/**
 * Shows the camera until it sees a QR code, whose text goes to `onScan`.
 * The camera stops as soon as a code is read, the scanner closes or the
 * page is hidden. What a code says is never logged or kept.
 */
export function KeyQrScanner({ onScan, onClose }: KeyQrScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const scanned = useEffectEvent(onScan)
  const close = useEffectEvent(onClose)

  useEffect(() => {
    let stopped = false
    let camera: MediaStream | null = null
    let frame = 0
    const stop = () => {
      stopped = true
      cancelAnimationFrame(frame)
      camera?.getTracks().forEach((track) => track.stop())
      camera = null
    }
    const fail = (error: unknown) => {
      if (stopped) return
      stop()
      logError('Failed to scan a key QR code', error, {
        component: 'KeyQrScanner',
        action: 'scan',
      })
      setFailure(describeFailure(error))
    }
    const hidden = () => {
      if (document.visibilityState !== 'hidden') return
      stop()
      close()
    }
    document.addEventListener('visibilitychange', hidden)

    void (async () => {
      try {
        // The reader loads before the camera opens, so a reader that fails
        // to load never leaves the camera on.
        const reader = await createQrReader()
        if (stopped) return
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
          audio: false,
        })
        if (stopped) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        camera = stream
        const video = videoRef.current!
        video.srcObject = stream
        await video.play()
        const scan = async () => {
          if (stopped) return
          try {
            const text = await reader.read(video)
            if (stopped) return
            if (text) {
              stop()
              scanned(text)
              return
            }
            frame = requestAnimationFrame(() => void scan())
          } catch (error) {
            fail(error)
          }
        }
        await scan()
      } catch (error) {
        fail(error)
      }
    })()

    return () => {
      document.removeEventListener('visibilitychange', hidden)
      stop()
    }
  }, [])

  return (
    <div className="flex w-full max-w-xs flex-col items-center gap-3">
      {failure ? (
        <p className="text-balance text-center text-sm text-content-secondary">
          {failure}
        </p>
      ) : (
        <video
          ref={videoRef}
          muted
          playsInline
          aria-label="Camera"
          className="aspect-square w-full rounded-lg bg-black object-cover"
        />
      )}
      <Button
        variant="landingOutline"
        size="landingSm"
        type="button"
        onClick={onClose}
      >
        {failure ? 'Back' : 'Cancel scan'}
      </Button>
    </div>
  )
}
