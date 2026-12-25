import { useNearViewport } from '@/hooks/use-near-viewport'
import {
  loadRemoteImage,
  localImageSource,
} from '@/services/harness/remote-images'
import { useEffect, useRef, useState, type ImgHTMLAttributes } from 'react'

interface PrivateImageProps extends ImgHTMLAttributes<HTMLImageElement> {
  onUnavailable?: () => void
}

export function PrivateImage({
  src,
  onUnavailable,
  alt = '',
  ...props
}: PrivateImageProps) {
  if (src instanceof Blob) {
    return <img {...props} src={src} srcSet={undefined} alt={alt} />
  }
  return (
    <ImageSource
      key={src}
      src={src}
      onUnavailable={onUnavailable}
      alt={alt}
      {...props}
    />
  )
}

type ImageSourceProps = Omit<PrivateImageProps, 'src'> & { src?: string }

function ImageSource({
  src,
  onUnavailable,
  alt = '',
  ...props
}: ImageSourceProps) {
  const local = localImageSource(src)
  const [source, setSource] = useState<string | undefined>(local)
  const [failed, setFailed] = useState(false)
  const placeholder = useRef<HTMLSpanElement>(null)
  const lazy = props.loading === 'lazy'
  const visible = useNearViewport(placeholder, lazy && !local)
  const shouldFetch = visible || !lazy
  const unavailable = useRef(onUnavailable)
  useEffect(() => {
    unavailable.current = onUnavailable
  })

  useEffect(() => {
    if (local || !shouldFetch) return
    let canceled = false
    void loadRemoteImage(src ?? '').then(
      (resolved) => {
        if (!canceled) setSource(resolved)
      },
      () => {
        if (!canceled) {
          setFailed(true)
          unavailable.current?.()
        }
      },
    )
    return () => {
      canceled = true
    }
  }, [src, local, shouldFetch])

  if (!source)
    return (
      <span
        ref={placeholder}
        role="img"
        aria-label={alt || (failed ? 'Image unavailable' : 'Loading image')}
        aria-busy={!failed}
        className={props.className}
      >
        {failed ? alt || 'Image unavailable' : null}
      </span>
    )
  return <img {...props} src={source} srcSet={undefined} alt={alt} />
}
