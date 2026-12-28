'use client'

import { initializeRenderers } from '@/components/chat/renderers/client'
import { SharedChatView } from '@/components/chat/shared-chat-view'
import type { BaseModel } from '@/config/models'
import { ERROR_CODES } from '@/services/harness/protocol'
import { useHarness } from '@/services/harness/provider'
import { openShare } from '@/services/harness/shares'
import { HarnessError } from '@/services/harness/sse'
import type { SharedThread } from '@/services/harness/types'
import Head from 'next/head'
import Link from 'next/link'
import { useEffect, useState } from 'react'

const SHARE_PREVIEW_TITLE = 'Shared Chat \u2022 Tinfoil'
const SHARE_PREVIEW_DESCRIPTION =
  'Open this link to view an encrypted AI conversation shared on Tinfoil.'

type LoadingState = 'loading' | 'unsupported' | 'error' | 'success'

const V2_SHARE_FRAGMENT = /^v2:([0-9a-f]{64})$/
const UNSUPPORTED_SHARE_LINK_MESSAGE =
  'This share link uses an unsupported format. Ask the sender to create a new link.'
// What a shared chat renders with until the session names its models.
const SHARED_CHAT_MODEL: BaseModel = {
  id: '',
  label: 'Shared chat',
  shortLabel: 'Shared chat',
  compactLabel: 'Shared chat',
  description: '',
  icon: '',
  badges: [],
  reasoning: null,
  deprecated: false,
  multimodal: false,
}
// The status with which the sync service refuses to decrypt a share.
const SHARE_DECRYPT_REFUSED_STATUS = 400

// Why the harness could not open a share: the share store has none, the
// sync service could not decrypt it with the link's key, or the harness
// refused what it decrypted.
function shareErrorMessage(error: unknown): string {
  if (error instanceof HarnessError) {
    if (error.code === ERROR_CODES.threadNotFound)
      return 'This shared chat does not exist or has been deleted'
    if (
      error.code === ERROR_CODES.upstreamRefused &&
      error.detail.status === SHARE_DECRYPT_REFUSED_STATUS
    )
      return 'Failed to decrypt chat data'
    if (error.code === ERROR_CODES.badRequest) return 'Invalid chat data format'
  }
  return 'Failed to load shared chat'
}

export default function SharePage({ chatId }: { chatId?: string }) {
  const { session } = useHarness()
  const [loadingState, setLoadingState] = useState<LoadingState>('loading')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [chatData, setChatData] = useState<SharedThread | null>(null)
  const [isDarkMode, setIsDarkMode] = useState(false)
  const model = session?.models[0] ?? SHARED_CHAT_MODEL

  useEffect(() => {
    initializeRenderers()
  }, [])

  useEffect(() => {
    const checkDarkMode = () => {
      // Check the data-theme attribute which is the source of truth
      const dataTheme = document.documentElement.getAttribute('data-theme')
      setIsDarkMode(dataTheme === 'dark')
    }

    checkDarkMode()

    // Listen for theme changes
    const handleThemeChange = () => checkDarkMode()
    window.addEventListener('themeChanged', handleThemeChange)

    // Also observe the data-theme attribute for changes
    const observer = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        if (mutation.attributeName === 'data-theme') {
          checkDarkMode()
        }
      })
    })
    observer.observe(document.documentElement, { attributes: true })

    return () => {
      window.removeEventListener('themeChanged', handleThemeChange)
      observer.disconnect()
    }
  }, [])

  useEffect(() => {
    // A share that finishes loading after the link changed is not shown.
    let cancelled = false
    const loadData = async () => {
      if (!chatId) {
        setErrorMessage('No chat ID provided')
        setLoadingState('error')
        return
      }

      const fragmentMatch = V2_SHARE_FRAGMENT.exec(
        window.location.hash.slice(1),
      )
      if (!fragmentMatch) {
        setErrorMessage(UNSUPPORTED_SHARE_LINK_MESSAGE)
        setLoadingState('unsupported')
        return
      }

      const shareKeyHex = fragmentMatch[1]

      try {
        const parsed = await openShare(chatId, shareKeyHex)
        if (cancelled) return
        setChatData(parsed)
        setLoadingState('success')
      } catch (error) {
        if (cancelled) return
        setErrorMessage(shareErrorMessage(error))
        setLoadingState('error')
      }
    }

    loadData()
    return () => {
      cancelled = true
    }
  }, [chatId])

  const formatDate = (timestamp: string) => {
    return new Date(timestamp).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    })
  }

  const sharePreviewHead = (
    <Head>
      <title key="page-title">{SHARE_PREVIEW_TITLE}</title>
      <meta
        key="description"
        name="description"
        content={SHARE_PREVIEW_DESCRIPTION}
      />
      <meta key="og:title" property="og:title" content={SHARE_PREVIEW_TITLE} />
      <meta
        key="og:description"
        property="og:description"
        content={SHARE_PREVIEW_DESCRIPTION}
      />
      <meta key="og:type" property="og:type" content="article" />
      <meta
        key="twitter:title"
        name="twitter:title"
        content={SHARE_PREVIEW_TITLE}
      />
      <meta
        key="twitter:description"
        name="twitter:description"
        content={SHARE_PREVIEW_DESCRIPTION}
      />
    </Head>
  )

  if (loadingState === 'loading') {
    return (
      <>
        {sharePreviewHead}
        <div className="flex min-h-screen items-center justify-center bg-surface-chat-background font-aeonik">
          <div className="text-content-secondary">Loading shared chat...</div>
        </div>
      </>
    )
  }

  if (loadingState === 'error' || loadingState === 'unsupported' || !chatData) {
    return (
      <>
        {sharePreviewHead}
        <div className="flex min-h-screen items-center justify-center bg-surface-chat-background font-aeonik">
          <div className="text-center">
            <h1 className="text-2xl font-bold text-content-primary">
              {loadingState === 'unsupported'
                ? 'Unsupported Share Link'
                : 'Invalid Share Link'}
            </h1>
            <p className="mt-2 text-content-secondary">
              {errorMessage ||
                'This share link is invalid or has been corrupted.'}
            </p>
            <Link
              href="/"
              className="mt-4 inline-block rounded-lg bg-button-send-background px-4 py-2 text-button-send-foreground transition-opacity hover:opacity-90"
            >
              Start a new chat
            </Link>
          </div>
        </div>
      </>
    )
  }

  const successHead = (
    <Head>
      <title key="page-title">{`${chatData.title} \u2022 Tinfoil`}</title>
      <meta
        key="description"
        name="description"
        content={SHARE_PREVIEW_DESCRIPTION}
      />
      <meta key="og:title" property="og:title" content={SHARE_PREVIEW_TITLE} />
      <meta
        key="og:description"
        property="og:description"
        content={SHARE_PREVIEW_DESCRIPTION}
      />
      <meta key="og:type" property="og:type" content="article" />
      <meta
        key="twitter:title"
        name="twitter:title"
        content={SHARE_PREVIEW_TITLE}
      />
      <meta
        key="twitter:description"
        name="twitter:description"
        content={SHARE_PREVIEW_DESCRIPTION}
      />
    </Head>
  )

  return (
    <div className="flex min-h-screen flex-col bg-surface-chat-background font-aeonik">
      {successHead}
      <header className="border-b border-border-subtle px-6 py-4">
        <div className="mx-auto max-w-3xl">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="text-sm text-content-secondary">
                <span>Shared Chat</span>
                {chatData.createdAt && (
                  <>
                    <span className="mx-2">&middot;</span>
                    <span>{formatDate(chatData.createdAt)}</span>
                  </>
                )}
              </div>
              <h1 className="mt-1 text-xl font-semibold text-content-primary">
                {chatData.title}
              </h1>
            </div>
            <Link
              href="/"
              className="w-fit rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
            >
              Start your own chat
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 overflow-auto">
        <SharedChatView
          key={chatId}
          chatData={chatData}
          isDarkMode={isDarkMode}
          model={model}
        />
      </main>

      <footer className="border-t border-border-subtle px-6 py-4">
        <div className="mx-auto max-w-3xl text-center text-sm text-content-secondary">
          <span>Powered by </span>
          <Link href="/" className="text-brand-accent-dark hover:underline">
            Tinfoil Chat
          </Link>
        </div>
      </footer>
    </div>
  )
}
