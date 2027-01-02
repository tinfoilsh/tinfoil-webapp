import { ANALYTICS_PATHS } from '@/utils/analytics-routes'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const plausibleScript = readFileSync(
  resolve(process.cwd(), 'public/js/plausible.js'),
  'utf8',
)

type Plausible = (eventName: string, options?: object) => void

function loadPlausible(url: string, referrer = '') {
  const parsedUrl = new URL(url)
  const location = {
    href: parsedUrl.href,
    hostname: parsedUrl.hostname,
    origin: parsedUrl.origin,
    pathname: parsedUrl.pathname,
    protocol: parsedUrl.protocol,
  }
  const fetchMock = vi.fn().mockResolvedValue({ status: 202 })
  const windowMock: {
    addEventListener: ReturnType<typeof vi.fn>
    fetch: typeof fetchMock
    history: {
      pushState: (
        data: unknown,
        unused: string,
        url?: string | URL | null,
      ) => void
    }
    localStorage: object
    navigator: { webdriver: boolean }
    plausible?: Plausible
  } = {
    addEventListener: vi.fn(),
    fetch: fetchMock,
    history: {
      pushState: vi.fn(),
    },
    localStorage: {},
    navigator: {
      webdriver: false,
    },
  }
  const documentMock = {
    addEventListener: vi.fn(),
    body: {},
    currentScript: {
      getAttribute: (name: string) => {
        if (name === 'data-api') return 'https://plausible.io/api/event'
        if (name === 'data-domain') return 'chat.tinfoil.sh'
        if (name === 'data-paths') return ANALYTICS_PATHS.join(',')
        return null
      },
      src: 'https://chat.tinfoil.sh/js/plausible.js',
    },
    documentElement: {
      clientHeight: 800,
    },
    hasFocus: () => true,
    referrer,
    visibilityState: 'visible',
  }

  runInNewContext(plausibleScript, {
    URL,
    console,
    document: documentMock,
    fetch: fetchMock,
    location,
    setInterval,
    window: windowMock,
  })

  expect(windowMock.plausible).toBeTypeOf('function')
  if (!windowMock.plausible) throw new Error('Analytics API was not installed')
  return {
    fetchMock,
    history: windowMock.history,
    location,
    plausible: windowMock.plausible,
  }
}

function navigateTo(analytics: ReturnType<typeof loadPlausible>, path: string) {
  analytics.location.href = `${analytics.location.origin}${path}`
  analytics.location.pathname = path
  analytics.history.pushState({}, '', path)
}

describe('Plausible analytics', () => {
  it.each([
    ['home with prefilled prompt', 'https://chat.tinfoil.sh/?q=private+prompt'],
    ['home with hash prompt', 'https://chat.tinfoil.sh/#send=cHJpdmF0ZQ=='],
    [
      'new chat with prefilled prompt',
      'https://chat.tinfoil.sh/newchat?q=private',
    ],
    ['shared chat', 'https://chat.tinfoil.sh/share/chat-id#v2:throwaway-key'],
    ['new chat trailing slash', 'https://chat.tinfoil.sh/newchat/?q=private'],
    ['new chat repeated trailing slash', 'https://chat.tinfoil.sh/newchat//'],
    ['chat root', 'https://chat.tinfoil.sh/chat'],
    ['chat', 'https://chat.tinfoil.sh/chat/chat-id'],
    ['local chat', 'https://chat.tinfoil.sh/chat/local/chat-id'],
    ['project root', 'https://chat.tinfoil.sh/project'],
    ['project', 'https://chat.tinfoil.sh/project/project-id'],
    ['project chat', 'https://chat.tinfoil.sh/project/project-id/chat/chat-id'],
  ])('does not send events from %s URLs', (_, url) => {
    const analytics = loadPlausible(url)

    analytics.plausible('Chat Viewed')

    expect(analytics.fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    '/chat/local/chat-id',
    '/newchat/',
    '/project/project-id/',
    '/connectors/callback',
    '/documents/private-name',
  ])('stops sending events after navigating to %s', (privatePath) => {
    const analytics = loadPlausible('https://chat.tinfoil.sh/signin')
    expect(analytics.fetchMock).toHaveBeenCalledTimes(1)

    analytics.plausible('private event')
    expect(analytics.fetchMock).toHaveBeenCalledTimes(1)
    navigateTo(analytics, '/signup')
    const sent = analytics.fetchMock.mock.calls.map(([, request]) =>
      JSON.parse(request.body),
    )
    expect(sent.map(({ n }) => n)).toEqual([
      'pageview',
      'engagement',
      'pageview',
    ])
    expect(sent[2].u).toBe('https://chat.tinfoil.sh/signup')

    navigateTo(analytics, privatePath)
    analytics.plausible('pageview')
    expect(analytics.fetchMock).toHaveBeenCalledTimes(3)
  })

  it('ignores unknown routes even if the script is already loaded', () => {
    const analytics = loadPlausible('https://chat.tinfoil.sh/shared')
    expect(analytics.fetchMock).not.toHaveBeenCalled()
  })

  it('reports only the origin and path, never the query or hash', () => {
    const analytics = loadPlausible(
      'https://chat.tinfoil.sh/signin?redirect_url=%2F%3Fq%3Dsecret#token',
    )

    expect(analytics.fetchMock).toHaveBeenCalledTimes(1)
    const request = analytics.fetchMock.mock.calls[0][1]
    const body = JSON.parse(String(request.body)) as { u: string }
    expect(body.u).toBe('https://chat.tinfoil.sh/signin')
  })

  it('sends no referrer or custom metadata with a public pageview', () => {
    const analytics = loadPlausible(
      'https://chat.tinfoil.sh/signin',
      'https://chat.tinfoil.sh/project/private/chat/id?q=private#send=c2VjcmV0',
    )

    analytics.plausible('pageview', {
      props: { title: 'private' },
      meta: { filename: 'private.pdf' },
    })
    expect(analytics.fetchMock.mock.calls.length).toBeGreaterThan(1)
    for (const [, request] of analytics.fetchMock.mock.calls) {
      expect(request.referrerPolicy).toBe('no-referrer')
      expect(request.credentials).toBe('omit')
      expect(request.body).not.toContain('private')
    }
  })
})
