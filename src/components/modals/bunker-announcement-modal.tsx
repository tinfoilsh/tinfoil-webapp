import { BUNKER_SECURITY_URL } from '@/components/chat/bunker-panel'
import { CONSTANTS } from '@/components/chat/constants'
import { Button } from '@/components/ui/button'
import { Modal, ModalDescription, ModalTitle } from '@/components/ui/modal'
import type { HarnessAPI } from '@/services/harness/runtime'
import { logError } from '@/utils/error-handling'
import type { useUser } from '@clerk/react'
import {
  TfBoxX,
  TfBunker,
  TfGlobeX,
  TfShieldCheck,
} from '@tinfoilsh/tinfoil-icons'
import { TfExternalLinkAnimated } from '@tinfoilsh/tinfoil-icons/animated'
import { useEffect, useEffectEvent, useState } from 'react'

const BANNER_SRC = '/bunker-agent.gif'
const BANNER_WIDTH = 1280
const BANNER_HEIGHT = 560

const HIGHLIGHTS = [
  {
    icon: TfBunker,
    title: 'Private workspace per chat',
    detail:
      'Keeps working files across turns and mounts project documents read-only.',
  },
  {
    icon: TfGlobeX,
    title: 'Isolated with no internet access',
    detail: 'Commands run sandboxed from other users and the network.',
  },
  {
    icon: TfShieldCheck,
    title: 'Verified before every use',
    detail: 'Hardware-attested before any keys or files reach it.',
  },
] as const

// Clerk can still have the pre-write metadata when another chat opens.
const shown = new WeakMap<HarnessAPI, 'saving' | 'saved' | 'retry'>()
const active = new WeakSet<HarnessAPI>()

export function isBunkerAnnouncementBlocking(
  api: HarnessAPI,
  user: NonNullable<ReturnType<typeof useUser>['user']>,
): boolean {
  if (active.has(api)) return true
  if (user.unsafeMetadata[CONSTANTS.BUNKER_ANNOUNCEMENT_KEY] === true) {
    return false
  }
  return !shown.has(api)
}

async function saveSeen(
  api: HarnessAPI,
  user: NonNullable<ReturnType<typeof useUser>['user']>,
) {
  if (api.lifetime.signal.aborted) return
  shown.set(api, 'saving')
  try {
    await user.updateMetadata({
      unsafeMetadata: { [CONSTANTS.BUNKER_ANNOUNCEMENT_KEY]: true },
    })
    shown.set(api, 'saved')
  } catch (error) {
    shown.set(api, 'retry')
    if (!api.lifetime.signal.aborted)
      logError('Could not save Bunker announcement', error, {
        component: 'BunkerAnnouncementModal',
      })
  }
}

export function BunkerAnnouncementModal({
  api,
  user,
  onDismiss,
}: {
  api: HarnessAPI
  user: NonNullable<ReturnType<typeof useUser>['user']>
  onDismiss?: () => void
}) {
  const seen = user.unsafeMetadata[CONSTANTS.BUNKER_ANNOUNCEMENT_KEY] === true
  const [visible, setVisible] = useState(() => !seen && !shown.has(api))
  const markSeen = useEffectEvent(() => {
    if (seen) return
    void saveSeen(api, user)
  })

  useEffect(() => {
    if (!visible) return
    active.add(api)
    return () => {
      active.delete(api)
    }
  }, [api, visible])

  useEffect(() => {
    if (seen) return
    const recordDisplay = () => {
      if (document.hidden) return
      const state = shown.get(api)
      if (!state || state === 'retry') markSeen()
    }
    if (!document.hidden) return recordDisplay()
    document.addEventListener('visibilitychange', recordDisplay)
    return () => document.removeEventListener('visibilitychange', recordDisplay)
  }, [api, seen])

  const handleDismiss = () => {
    active.delete(api)
    setVisible(false)
    onDismiss?.()
    const state = shown.get(api)
    if (!seen && (!state || state === 'retry')) void saveSeen(api, user)
  }

  return (
    <Modal
      isOpen={visible}
      onClose={handleDismiss}
      showCloseButton={false}
      className="max-w-lg p-0"
    >
      <div className="relative border-b border-border-subtle bg-surface-canvas">
        <img
          src={BANNER_SRC}
          alt="Pixel art Tinfoil agent walking to a private computer desk"
          width={BANNER_WIDTH}
          height={BANNER_HEIGHT}
          className="block h-auto w-full"
        />
        <Button
          variant="ghost"
          size="icon"
          onClick={handleDismiss}
          aria-label="Close"
          className="absolute right-3 top-3 z-10 h-8 w-8 rounded-lg border border-border-subtle bg-surface-raised/90 text-content-primary shadow-sm backdrop-blur-sm hover:bg-surface-raised hover:text-content-primary [&_svg]:size-4"
        >
          <TfBoxX aria-hidden="true" />
        </Button>
      </div>

      <div className="p-6 font-aeonik">
        <p className="inline-flex items-center gap-1.5 text-xs font-medium text-highlight">
          <TfBunker className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>New in Tinfoil Chat</span>
        </p>

        <ModalTitle className="mt-2 text-2xl font-bold tracking-tight">
          Introducing Tinfoil Bunkers
        </ModalTitle>

        <ModalDescription className="mt-2 leading-relaxed">
          Your chats now come with a private computer inside an attested
          enclave. Upload files, run code, analyze data, build charts, and
          export finished deliverables without leaving your conversation.
        </ModalDescription>

        <ul className="mt-5 space-y-3">
          {HIGHLIGHTS.map(({ icon: Icon, title, detail }) => (
            <li key={title} className="flex items-start gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border-subtle bg-surface-muted text-highlight">
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 text-sm">
                <p className="font-medium text-content-primary">{title}</p>
                <p className="text-xs leading-relaxed text-content-secondary">
                  {detail}
                </p>
              </div>
            </li>
          ))}
        </ul>

        <div className="mt-6 flex flex-col items-center gap-3">
          <Button
            variant="solid"
            size="landing"
            chevron
            onClick={handleDismiss}
            className="w-full"
          >
            Get started
          </Button>
          <a
            href={BUNKER_SECURITY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-sm text-xs text-content-muted underline-offset-2 transition-colors hover:text-content-secondary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Learn how Tinfoil Bunkers are secured
            <TfExternalLinkAnimated
              className="h-3 w-3 shrink-0"
              aria-hidden="true"
            />
          </a>
        </div>
      </div>
    </Modal>
  )
}
