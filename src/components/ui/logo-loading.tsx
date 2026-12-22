'use client'

import { Logo } from '@/components/logo'
import { PrivacyLock } from '@/components/onboarding/privacy-lock'
import { clsx } from 'clsx'
import { useReducedMotion } from 'framer-motion'
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

const OPEN_HOLD_S = 0.1
export const LOCK_SWING_DURATION_S = 0.25
// .loading-screen and .loading-lock in tailwind.css carry the same values
export const ZOOM_OUT_DURATION_S = 0.15
export const ZOOM_OUT_SCALE = 1.25

export const UnlockLoadingContext = createContext<(() => () => void) | null>(
  null,
)
const LOADING_RING_SIZE = 64
const LOADING_LOCK_SIZE = 32
const RING_DASH_COUNT = 12
const RING_DASH_LENGTH = 0.7

function LockAnimation({
  isLoading,
  fading,
  onSettled,
}: {
  isLoading: boolean
  fading: boolean
  onSettled: (closed: boolean) => void
}) {
  const reducedMotion = useReducedMotion()
  const maskId = useId()

  return (
    // The zoom is a stylesheet transition (.loading-lock-finished) and the
    // ring's variables live on .loading-lock-ring-gap: a motion element or a
    // style attribute would reach the prerendered HTML, which style-src 'self'
    // blocks.
    <div
      className={clsx(
        'loading-lock relative flex h-16 w-16 items-center justify-center text-content-primary',
        fading && 'loading-lock-finished',
      )}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 64 64"
        width={LOADING_RING_SIZE}
        height={LOADING_RING_SIZE}
        className="pointer-events-none absolute inset-0 h-16 w-16 -rotate-90"
        fill="none"
      >
        {isLoading && (
          <defs>
            <mask
              id={maskId}
              maskUnits="userSpaceOnUse"
              x="0"
              y="0"
              width="64"
              height="64"
            >
              <rect width="64" height="64" fill="white" />
              <circle
                cx="32"
                cy="32"
                r="30"
                pathLength={RING_DASH_COUNT}
                stroke="black"
                strokeWidth="4"
                strokeDasharray={`${RING_DASH_LENGTH} ${RING_DASH_COUNT - RING_DASH_LENGTH}`}
                className={reducedMotion ? undefined : 'loading-lock-ring-gap'}
              />
            </mask>
          </defs>
        )}
        <circle
          cx="32"
          cy="32"
          r="30"
          pathLength={RING_DASH_COUNT}
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray={
            isLoading
              ? `${RING_DASH_LENGTH} ${1 - RING_DASH_LENGTH}`
              : undefined
          }
          mask={isLoading ? `url(#${maskId})` : undefined}
        />
      </svg>
      <PrivacyLock
        size={LOADING_LOCK_SIZE}
        locked={!isLoading}
        startOpen={!reducedMotion}
        delay={OPEN_HOLD_S}
        duration={LOCK_SWING_DURATION_S}
        onSettled={onSettled}
        className="h-8 w-8 text-content-primary"
      />
    </div>
  )
}

type LoadingScreenProps = {
  isLoading: boolean
  onFadeStart?: () => void
  onFinished?: () => void
}

export function LogoLoading({
  isLoading = true,
  onFadeStart,
  onFinished,
}: Partial<LoadingScreenProps>) {
  const holdUnlock = useContext(UnlockLoadingContext)
  useLayoutEffect(() => {
    if (!holdUnlock) return
    if (isLoading) return holdUnlock()
    onFinished?.()
  }, [holdUnlock, isLoading, onFinished])
  if (holdUnlock) return null

  return (
    <LoadingScreen
      key={isLoading ? 'loading' : 'ready'}
      isLoading={isLoading}
      onFadeStart={onFadeStart}
      onFinished={onFinished}
    />
  )
}

function LoadingScreen({
  isLoading,
  onFadeStart,
  onFinished,
}: LoadingScreenProps) {
  const [closed, setClosed] = useState(false)
  const reducedMotion = useReducedMotion()
  const fading = !isLoading && closed
  const started = useRef(false)
  const revealed = useRef(false)
  const reveal = () => {
    if (revealed.current) return
    revealed.current = true
    onFinished?.()
  }
  // The fade is a stylesheet transition (.loading-screen-finished) that ends
  // on transitionend. Reduced motion skips the transition, and with it the
  // end event.
  useEffect(() => {
    if (!fading || started.current) return
    started.current = true
    onFadeStart?.()
    if (reducedMotion) reveal()
  })

  return (
    // The stylesheet's flex display reveals the lock once it can be centered.
    <div
      hidden
      className={clsx(
        'app-shell loading-screen pointer-events-none z-[9999] flex overflow-hidden bg-surface-chat-background',
        fading && 'loading-screen-finished',
      )}
      onTransitionEnd={(event) => {
        if (fading && event.target === event.currentTarget) reveal()
      }}
    >
      <div className="flex flex-1 items-center justify-center">
        <LockAnimation
          isLoading={isLoading}
          fading={fading}
          onSettled={setClosed}
        />
      </div>
      <div className="absolute inset-x-0 bottom-[max(2rem,env(safe-area-inset-bottom))] flex justify-center">
        <Logo className="h-5 w-auto dark:hidden" />
        <Logo dark className="hidden h-5 w-auto dark:block" />
      </div>
    </div>
  )
}
