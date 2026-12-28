import { ChatInput } from '@/components/chat/chat-input'
import { publish, type HarnessAPI } from '@/services/harness/runtime'
import type { Connector, ConnectorAnswer } from '@/services/harness/types'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createRef } from 'react'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { client, KEY, signIn, testSession } from '../../harness-fixture'

vi.mock('@/components/project', () => ({
  ProjectModeBanner: () => null,
  useProject: () => ({
    isProjectMode: false,
    activeProject: null,
    loadingProject: false,
  }),
}))
const showToast = vi.fn()
vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: showToast }),
  toast: vi.fn(),
}))
vi.mock('@/components/chat/hooks/use-chat-font', () => ({
  CHAT_FONT_CLASSES: { default: '' },
  useChatFont: () => 'default',
}))

const session = {
  ...testSession,
  features: { ...testSession.features, connectors: true },
}

const NOTION: Connector = {
  id: 'connector-1',
  name: 'Notion',
  url: 'https://mcp.notion.com/mcp',
  enabled: true,
  status: 'connected',
  signIn: true,
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z',
  tools: [],
}

let api: HarnessAPI

beforeEach(() => {
  showToast.mockReset()
  api = signIn({ cloud: true, session })
  client.post.mockImplementation(async (path: string) => {
    switch (path) {
      case '/v1/session':
        return structuredClone(session)
      case '/v1/connectors/list':
        return { connectors: [structuredClone(NOTION)] }
      case '/v1/connectors/update':
        return { connector: { ...NOTION, enabled: false } }
      default:
        throw new Error(`Unexpected harness request: ${path}`)
    }
  })
})

function renderComposer(available: boolean) {
  const onManage = vi.fn()
  render(
    <ChatInput
      chatId="chat-1"
      input=""
      setInput={vi.fn()}
      handleSubmit={vi.fn()}
      loadingState="idle"
      cancelGeneration={vi.fn()}
      inputRef={createRef<HTMLTextAreaElement>()}
      handleInputFocus={vi.fn()}
      inputMinHeight="40px"
      isDarkMode={false}
      connectors={{ available, onManage }}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Input options' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Plugins' }))
  return onManage
}

const updates = () =>
  client.post.mock.calls.filter(([path]) => path === '/v1/connectors/update')

describe('the composer’s plugins', () => {
  it('starts sign-in for the selected plugin without toggling it, and lets a failed request retry', async () => {
    const plugin: Connector = {
      ...NOTION,
      id: 'connector-2',
      name: 'Vercel',
      url: 'https://mcp.vercel.com/',
      status: 'signedOut',
      enabled: false,
    }
    const authorizationUrl = 'https://provider.example/authorize?state=menu'
    const first = Promise.withResolvers<ConnectorAnswer>()
    let retry = false
    const popup = vi.spyOn(window, 'open').mockReturnValue(null)
    const redirect = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {})
    client.post.mockImplementation(async (path: string) => {
      switch (path) {
        case '/v1/session':
          return structuredClone(session)
        case '/v1/connectors/list':
          return { connectors: [NOTION, plugin] }
        case '/v1/connectors/authorize':
          return retry ? { connector: plugin, authorizationUrl } : first.promise
        case '/v1/metadata/favicon':
          return { status: 'missing' }
        default:
          throw new Error(`Unexpected harness request: ${path}`)
      }
    })
    const onManage = renderComposer(true)
    const action = await screen.findByRole('menuitem', {
      name: 'Sign in to Vercel',
    })
    expect(
      screen.queryByRole('menuitem', { name: 'Sign in to Notion' }),
    ).not.toBeInTheDocument()
    const toggle = screen.getByRole('menuitemcheckbox', { name: 'Vercel' })
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'ArrowDown' })
    fireEvent.keyDown(
      screen.getByRole('menuitemcheckbox', { name: 'Notion' }),
      { key: 'ArrowDown' },
    )
    expect(action).toHaveFocus()
    fireEvent.keyDown(action, { key: 'ArrowDown' })
    expect(toggle).toHaveFocus()
    fireEvent.keyDown(toggle, { key: 'ArrowUp' })
    expect(action).toHaveFocus()
    fireEvent.click(action)
    expect(action).toHaveAttribute('aria-busy', 'true')
    fireEvent.click(action)
    fireEvent.click(toggle)
    await act(async () => first.reject(new Error('Offline')))
    expect(showToast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        variant: 'destructive',
        description: 'Something went wrong. Try again.',
      }),
    )
    expect(popup).not.toHaveBeenCalled()
    expect(action).toHaveAttribute('aria-busy', 'false')

    retry = true
    fireEvent.click(action)
    await waitFor(() =>
      expect(redirect).toHaveBeenCalledExactlyOnceWith(authorizationUrl),
    )
    expect(popup).toHaveBeenCalledOnce()
    const request = [
      '/v1/connectors/authorize',
      { key: KEY, id: plugin.id },
      expect.any(AbortSignal),
    ]
    expect(
      client.post.mock.calls.filter(
        ([path]) => path === '/v1/connectors/authorize',
      ),
    ).toEqual([request, request])
    expect(updates()).toEqual([])
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(onManage).not.toHaveBeenCalled()
  })

  it('filters the list and closes both menus to manage plugins even with no matches', async () => {
    const onManage = renderComposer(true)
    const search = screen.getByRole('searchbox', { name: 'Search plugins' })
    const notion = await screen.findByRole('menuitemcheckbox', {
      name: 'Notion',
    })
    fireEvent.change(search, { target: { value: 'missing' } })
    expect(notion).not.toBeInTheDocument()
    fireEvent.change(search, { target: { value: ' oTi ' } })
    expect(
      screen.getByRole('menuitemcheckbox', { name: 'Notion' }),
    ).toBeInTheDocument()
    fireEvent.change(search, { target: { value: 'missing' } })
    fireEvent.click(
      screen.getByRole('menuitem', { name: 'Add or manage plugins' }),
    )
    expect(onManage).toHaveBeenCalledOnce()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(updates()).toEqual([])
  })

  it('navigates back one level at a time and saves only the selected tool permission', async () => {
    const plugin: Connector = {
      ...NOTION,
      tools: [
        { name: 'search', title: 'Search pages', permission: 'allow' },
        { name: 'create_page', title: 'Create a page', permission: 'ask' },
      ],
    }
    client.post.mockImplementation(async (path: string) => {
      switch (path) {
        case '/v1/session':
          return structuredClone(session)
        case '/v1/connectors/list':
          return { connectors: [plugin] }
        case '/v1/connectors/update':
          return {
            connector: {
              ...plugin,
              tools: [
                plugin.tools[0],
                { ...plugin.tools[1], permission: 'off' },
              ],
            },
          }
        default:
          throw new Error(`Unexpected harness request: ${path}`)
      }
    })
    renderComposer(true)
    const search = screen.getByRole('searchbox')
    expect(search).toHaveFocus()
    const notion = await screen.findByRole('menuitemcheckbox', {
      name: 'Notion',
    })
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    expect(notion).toHaveFocus()
    fireEvent.keyDown(notion, { key: 'ArrowRight' })
    const read = screen.getByRole('combobox', {
      name: 'Permission for Search pages',
    })
    const write = screen.getByRole('combobox', {
      name: 'Permission for Create a page',
    })
    expect(read).toHaveFocus()
    expect(read).toHaveValue('allow')
    expect(write).toHaveValue('ask')
    expect(updates()).toEqual([])
    fireEvent.change(write, { target: { value: 'off' } })
    await waitFor(() =>
      expect(updates()).toEqual([
        [
          '/v1/connectors/update',
          { key: KEY, id: plugin.id, tools: { create_page: 'off' } },
          expect.any(AbortSignal),
        ],
      ]),
    )
    expect(write).toHaveValue('off')
    expect(read).toHaveValue('allow')
    fireEvent.keyDown(write, { key: 'Escape' })
    expect(write).not.toBeInTheDocument()
    const tools = screen.getByRole('menuitem', { name: 'Notion tools' })
    expect(tools).toHaveFocus()
    fireEvent.keyDown(tools, { key: 'ArrowLeft' })
    expect(search).not.toBeInTheDocument()
    const plugins = screen.getByRole('menuitem', { name: 'Plugins' })
    expect(plugins).toHaveFocus()
    fireEvent.keyDown(plugins, { key: 'Escape' })
    expect(screen.getByRole('button', { name: 'Input options' })).toHaveFocus()
  })

  it('uses the catalog site for icons before Settings opens and keeps custom servers distinct', async () => {
    const catalogSession = {
      ...session,
      features: { ...session.features, connectorCatalog: true },
    }
    signIn({ cloud: true, session: catalogSession })
    const cloudflare: Connector = {
      ...NOTION,
      name: 'Cloudflare Developer Platform',
      url: 'https://bindings.mcp.cloudflare.com/mcp',
      status: 'signedOut',
    }
    const excalidraw: Connector = {
      ...NOTION,
      id: 'connector-2',
      name: 'Excalidraw',
      url: 'https://mcp.excalidraw.com/mcp',
    }
    const custom = {
      ...excalidraw,
      id: 'connector-3',
      url: 'https://custom.example/mcp',
    }
    const icon = (url: string) =>
      btoa(
        `<svg xmlns="http://www.w3.org/2000/svg"><title>${url}</title></svg>`,
      )
    client.post.mockImplementation(
      async (path: string, input: Record<string, string>) => {
        switch (path) {
          case '/v1/session':
            return structuredClone(catalogSession)
          case '/v1/connectors/list':
            return { connectors: [cloudflare, excalidraw, custom] }
          case '/v1/connectors/catalog':
            return {
              connectors: [
                {
                  id: 'cloudflare',
                  name: 'Cloudflare Developer Platform',
                  url: cloudflare.url,
                  vendor: 'Cloudflare',
                  website: 'https://cloudflare.com/',
                  description: '',
                  categories: ['Developer tools'],
                },
                {
                  id: 'excalidraw',
                  name: 'Excalidraw',
                  url: excalidraw.url,
                  vendor: 'Excalidraw',
                  website: 'https://github.com/excalidraw',
                  description: '',
                  categories: ['Creative'],
                },
              ],
            }
          case '/v1/metadata/favicon':
            return {
              status: 'found',
              favicon_bytes: icon(input.url),
              favicon_content_type: 'image/svg+xml',
            }
          default:
            throw new Error(`Unexpected harness request: ${path}`)
        }
      },
    )

    renderComposer(true)

    const sites = [
      'https://cloudflare.com/',
      'https://github.com/excalidraw',
      custom.url,
    ]
    await waitFor(() =>
      expect(
        Array.from(
          screen.getByRole('menu', { name: 'Plugins' }).querySelectorAll('img'),
          (icon) => icon.getAttribute('src'),
        ),
      ).toEqual(sites.map((url) => `data:image/svg+xml;base64,${icon(url)}`)),
    )
    const lookups = client.post.mock.calls
      .filter(([path]) => path === '/v1/metadata/favicon')
      .map(([, body]) => body)
    expect(lookups).toHaveLength(sites.length)
    for (const url of sites) expect(lookups).toContainEqual({ url })
  })

  it('turns a connector off for chats from the input options', async () => {
    renderComposer(true)
    const notion = await screen.findByRole('menuitemcheckbox', {
      name: 'Notion',
    })
    expect(notion).toHaveAttribute('aria-checked', 'true')

    fireEvent.click(notion)

    expect(notion).toHaveAttribute('aria-checked', 'false')
    await waitFor(() =>
      expect(updates()).toEqual([
        [
          '/v1/connectors/update',
          { key: KEY, id: 'connector-1', enabled: false },
          expect.any(AbortSignal),
        ],
      ]),
    )
  })

  it('keeps account errors private and lists plugins once the key is unlocked', async () => {
    const detail = 'Internal account error details'
    publish({ keyLocked: false, keyReady: false, error: detail })
    renderComposer(true)
    expect(screen.queryByText(detail)).not.toBeInTheDocument()
    expect(
      screen.getByText(/Your account could not be loaded/),
    ).toBeInTheDocument()
    act(() => publish({ keyLocked: true, error: 'Key required' }))
    const hint = screen.getByText(/Unlock your encryption key in Cloud Sync/)
    expect(
      client.post.mock.calls.some(([path]) => path === '/v1/connectors/list'),
    ).toBe(false)

    act(() => publish({ keyLocked: false, keyReady: true, error: undefined }))
    expect(
      await screen.findByRole('menuitemcheckbox', { name: 'Notion' }),
    ).toHaveAttribute('aria-checked', 'true')
    expect(hint).not.toBeInTheDocument()
  })

  it('changes nothing in a chat that does not run connectors', async () => {
    renderComposer(false)
    const notion = await screen.findByRole('menuitemcheckbox', {
      name: 'Notion',
    })

    fireEvent.click(notion)

    expect(notion).toHaveAttribute('aria-checked', 'true')
    expect(updates()).toEqual([])
    expect(
      screen.getByText('Plugins work only in chats saved to the cloud.'),
    ).toBeInTheDocument()
  })

  it('shows a connector as another device leaves it', async () => {
    let stored = NOTION
    let revision = 'first'
    client.post.mockImplementation(async (path: string) => {
      switch (path) {
        case '/v1/session':
          return structuredClone(session)
        case '/v1/profile/get':
          return {}
        case '/v1/changes':
          return {
            chats: 'c',
            profile: 'p',
            projects: 'j',
            connectors: revision,
          }
        case '/v1/connectors/list':
          return { connectors: [structuredClone(stored)] }
        default:
          throw new Error(`Unexpected harness request: ${path}`)
      }
    })
    const lists = () =>
      client.post.mock.calls.filter(([path]) => path === '/v1/connectors/list')
    // The app checks for changes as its window gains focus.
    const checkForChanges = () =>
      act(async () => {
        const synced = new Promise<void>((resolve) => {
          const stop = api.syncStatus.subscribe(() => {
            stop()
            resolve()
          })
        })
        window.dispatchEvent(new Event('focus'))
        await synced
      })
    onTestFinished(api.watchChanges())
    renderComposer(true)
    const notion = await screen.findByRole('menuitemcheckbox', {
      name: 'Notion',
    })
    await checkForChanges()
    await waitFor(() => expect(lists()).toHaveLength(2))
    expect(notion).toHaveAttribute('aria-checked', 'true')

    // Nothing changed, so the connectors are not listed again.
    await checkForChanges()
    expect(lists()).toHaveLength(2)

    stored = { ...NOTION, enabled: false }
    revision = 'second'
    await checkForChanges()

    await waitFor(() => expect(notion).toHaveAttribute('aria-checked', 'false'))
    expect(lists()).toHaveLength(3)
  })

  it('opens the input options menu on hover without stealing textarea focus, and confirms on click', async () => {
    const inputRef = createRef<HTMLTextAreaElement>()
    render(
      <ChatInput
        chatId="chat-1"
        input=""
        setInput={vi.fn()}
        handleSubmit={vi.fn()}
        loadingState="idle"
        cancelGeneration={vi.fn()}
        inputRef={inputRef}
        handleInputFocus={vi.fn()}
        inputMinHeight="40px"
        isDarkMode={false}
        connectors={{ available: true, onManage: vi.fn() }}
      />,
    )
    inputRef.current?.focus()
    expect(document.activeElement).toBe(inputRef.current)

    const trigger = screen.getByRole('button', { name: 'Input options' })
    fireEvent.pointerEnter(trigger, { pointerType: 'mouse' })
    fireEvent.mouseEnter(trigger)
    expect(
      await screen.findByRole('menu', { name: 'Input options' }),
    ).toBeInTheDocument()
    expect(document.activeElement).toBe(inputRef.current)

    // Escape dismisses a hover-opened menu even while focus stays in the textarea.
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(
      screen.queryByRole('menu', { name: 'Input options' }),
    ).not.toBeInTheDocument()
    expect(document.activeElement).toBe(inputRef.current)

    // Hover again, then click the trigger to confirm open and transfer focus.
    fireEvent.pointerEnter(trigger, { pointerType: 'mouse' })
    fireEvent.mouseEnter(trigger)
    expect(
      await screen.findByRole('menu', { name: 'Input options' }),
    ).toBeInTheDocument()
    fireEvent.click(trigger, { detail: 1 })
    expect(
      screen.getByRole('menuitem', { name: 'Add files or photos' }),
    ).toHaveFocus()

    // Pressing Escape dismisses and returns focus to the trigger.
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Input options' }), {
      key: 'Escape',
    })
    expect(
      screen.queryByRole('menu', { name: 'Input options' }),
    ).not.toBeInTheDocument()
    expect(document.activeElement).toBe(trigger)
  })
})
