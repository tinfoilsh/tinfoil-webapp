import { AuthCleanupHandler } from '@/components/auth-cleanup-handler'
import { useAccentSync } from '@/components/chat/hooks/use-accent'
import { useChatFontSync } from '@/components/chat/hooks/use-chat-font'
import { useChatTextSizeSync } from '@/components/chat/hooks/use-chat-text-size'
import { SignoutProgressOverlay } from '@/components/signout-progress-overlay'
import { SOCIAL_PREVIEW_IMAGE_URL } from '@/constants/external-links'
import { HarnessProvider } from '@/services/harness/provider'
import { useReloadWhenUpdated } from '@/services/reload-when-updated'
import '@/styles/globals.css'
import '@/styles/tailwind.css'
import { ANALYTICS_PATHS, analyticsExcluded } from '@/utils/analytics-routes'
import { migrateStorageKeys } from '@/utils/storage-migration'
import { Clerk } from '@clerk/clerk-js/no-rhc'
import { ClerkProvider } from '@clerk/react'
import { ui as clerkUi } from '@clerk/ui/no-rhc'
import type { AppProps } from 'next/app'
import dynamic from 'next/dynamic'
import localFont from 'next/font/local'
import Head from 'next/head'
import Script from 'next/script'

const aeonikFono = localFont({
  src: [
    {
      path: '../fonts/aeonikfono-regular.woff2',
      weight: '400',
      style: 'normal',
    },
    {
      path: '../fonts/aeonikfono-medium.woff2',
      weight: '500',
      style: 'normal',
    },
    {
      path: '../fonts/aeonikfono-bold.woff2',
      weight: '700',
      style: 'normal',
    },
  ],
  variable: '--font-aeonik-fono',
  // Core UI font: preloaded so text doesn't repaint from the fallback.
  display: 'swap',
  preload: true,
})

const aeonik = localFont({
  src: [
    {
      path: '../fonts/aeonik-regular.woff2',
      weight: '400',
      style: 'normal',
    },
    {
      path: '../fonts/aeonik-regularitalic.woff2',
      weight: '400',
      style: 'italic',
    },
    {
      path: '../fonts/aeonik-semibold.woff2',
      weight: '600',
      style: 'normal',
    },
    {
      path: '../fonts/aeonik-semibolditalic.woff2',
      weight: '600',
      style: 'italic',
    },
    {
      path: '../fonts/aeonik-bold.woff2',
      weight: '700',
      style: 'normal',
    },
    {
      path: '../fonts/aeonik-bolditalic.woff2',
      weight: '700',
      style: 'italic',
    },
  ],
  variable: '--font-aeonik',
  // Core UI font: preloaded so text doesn't repaint from the fallback.
  display: 'swap',
  preload: true,
  declarations: [{ prop: 'ascent-override', value: '90%' }],
})

const lora = localFont({
  src: [
    {
      path: '../fonts/lora-variable.woff2',
      style: 'normal',
    },
    {
      path: '../fonts/lora-variable-italic.woff2',
      style: 'italic',
    },
  ],
  variable: '--font-lora',
  // Preload chat font previews before the settings dialog opens.
  display: 'swap',
  preload: true,
})

const openDyslexic = localFont({
  src: [
    {
      path: '../fonts/OpenDyslexic-Regular.otf',
      weight: '400',
      style: 'normal',
    },
    {
      path: '../fonts/OpenDyslexic-Italic.otf',
      weight: '400',
      style: 'italic',
    },
    {
      path: '../fonts/OpenDyslexic-Bold.otf',
      weight: '700',
      style: 'normal',
    },
    {
      path: '../fonts/OpenDyslexic-BoldItalic.otf',
      weight: '700',
      style: 'italic',
    },
  ],
  variable: '--font-opendyslexic',
  // Preload chat font previews before the settings dialog opens.
  display: 'swap',
  preload: true,
})

const atkinsonHyperlegibleNext = localFont({
  src: [
    {
      path: '../fonts/atkinson-hyperlegible-next-variable.woff2',
      weight: '200 800',
      style: 'normal',
    },
    {
      path: '../fonts/atkinson-hyperlegible-next-variable-italic.woff2',
      weight: '200 800',
      style: 'italic',
    },
  ],
  variable: '--font-atkinson-hyperlegible-next',
  // Not preloaded: downloaded only once text is shown in it, by a chat that
  // uses it or by its preview in settings.
  display: 'swap',
  preload: false,
})

const literata = localFont({
  src: [
    {
      path: '../fonts/literata-regular.woff2',
      weight: '400',
      style: 'normal',
    },
    {
      path: '../fonts/literata-italic.woff2',
      weight: '400',
      style: 'italic',
    },
    {
      path: '../fonts/literata-bold.woff2',
      weight: '700',
      style: 'normal',
    },
    {
      path: '../fonts/literata-bolditalic.woff2',
      weight: '700',
      style: 'italic',
    },
  ],
  variable: '--font-literata',
  // Not preloaded: downloaded only once text is shown in it, by a chat that
  // uses it or by its preview in settings.
  display: 'swap',
  preload: false,
  adjustFontFallback: 'Times New Roman',
})

const openMono = localFont({
  src: [
    {
      path: '../fonts/openmono-regular.woff2',
      weight: '400',
      style: 'normal',
    },
    {
      path: '../fonts/openmono-italic.woff2',
      weight: '400',
      style: 'italic',
    },
    {
      path: '../fonts/openmono-bold.woff2',
      weight: '700',
      style: 'normal',
    },
    {
      path: '../fonts/openmono-bolditalic.woff2',
      weight: '700',
      style: 'italic',
    },
  ],
  variable: '--font-openmono',
  // Not preloaded: downloaded only once text is shown in it, by a chat that
  // uses it or by its preview in settings.
  display: 'swap',
  preload: false,
  // next/font can only size-adjust Arial or Times New Roman as the fallback,
  // neither of them monospaced, so the stack's own monospace stands in.
  adjustFontFallback: false,
})

migrateStorageKeys()

// Client-only: the toast viewport carries an inline style attribute, which
// the CSP would block in prerendered HTML and React would not reapply.
const Toaster = dynamic(
  () => import('@/components/ui/toaster').then((m) => m.Toaster),
  { ssr: false },
)

export default function App({ Component, pageProps, router }: AppProps) {
  useChatFontSync()
  useChatTextSizeSync()
  useAccentSync()
  // Pages that never use the chat service, including the not-found page an
  // unknown path shows. The dev pages stay off it so their stubbed flows
  // cannot change the account's session.
  const withoutHarness = [
    '/signin',
    '/signup',
    '/sso-callback',
    '/404',
    '/_error',
    '/dev',
    '/dev/onboarding-flow',
    '/dev/cloud-sync-flows',
  ].includes(router.pathname)
  // A shared link opens even while the account loads, or if it cannot.
  const sharedChat = router.pathname === '/share/[[...slug]]'
  // A page of the chat service left open reloads into a newer deployment.
  // Signing in is left alone, as a reload would start its steps over.
  useReloadWhenUpdated(!withoutHarness)

  return (
    <>
      <Head>
        <title key="page-title">Tinfoil Chat</title>
        {/* Without interactive-widget, Android browsers keep the layout full
            height under the on-screen keyboard, leaving the composer at the
            bottom of the app shell behind it. */}
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content"
        />
        <meta
          key="description"
          name="description"
          content="Verifiably Private AI chat application supporting open source models through Tinfoil"
        />
        <meta key="og:title" property="og:title" content="Tinfoil Chat" />
        <meta
          key="og:description"
          property="og:description"
          content="Private AI chat application supporting open source models through Tinfoil"
        />
        <meta key="og:type" property="og:type" content="website" />
        <meta
          key="og:image"
          property="og:image"
          content={SOCIAL_PREVIEW_IMAGE_URL}
        />
        <meta
          key="twitter:card"
          name="twitter:card"
          content="summary_large_image"
        />
        <meta
          key="twitter:image"
          name="twitter:image"
          content={SOCIAL_PREVIEW_IMAGE_URL}
        />
        <meta key="twitter:title" name="twitter:title" content="Tinfoil Chat" />
        <meta
          key="twitter:description"
          name="twitter:description"
          content="Private AI chat application supporting open source models through Tinfoil"
        />
      </Head>
      {router.isReady && !analyticsExcluded(router.asPath) && (
        <Script
          defer
          data-domain="chat.tinfoil.sh"
          data-paths={ANALYTICS_PATHS.join(',')}
          data-api="https://plausible.io/api/event"
          src="/js/plausible.js"
          integrity="sha384-0hf0sA4K4BkuDh7VpZNFqmPWBuc191zKnGMQJO7P2Eve69ziCmQeNX+9l0cGhh5j"
          crossOrigin="anonymous"
          strategy="afterInteractive"
        />
      )}
      <div
        className={`${aeonikFono.variable} ${aeonik.variable} ${openDyslexic.variable} ${lora.variable} ${atkinsonHyperlegibleNext.variable} ${literata.variable} ${openMono.variable}`}
      >
        {/* Bundled from npm (no-rhc): nothing fetched from clerk.tinfoil.sh at runtime. */}
        <ClerkProvider
          Clerk={Clerk}
          ui={clerkUi}
          publishableKey={process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ?? ''}
          routerPush={(to) => router.push(to)}
          routerReplace={(to) => router.replace(to)}
          telemetry={false}
          afterSignOutUrl="/"
          signInUrl="/signin"
          appearance={{
            elements: {
              modalBackdrop: 'bg-black/50',
            },
          }}
        >
          <AuthCleanupHandler />
          <SignoutProgressOverlay />
          {withoutHarness ? (
            <Component {...pageProps} />
          ) : (
            <HarnessProvider anonymous={sharedChat}>
              <Component {...pageProps} />
            </HarnessProvider>
          )}
          <Toaster />
        </ClerkProvider>
      </div>
    </>
  )
}
