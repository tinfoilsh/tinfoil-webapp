import { act, fireEvent, render, waitFor } from '@testing-library/react'
import 'fake-indexeddb/auto'
import { createElement } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

vi.mock('@clerk/chrome-extension', () => ({ useUser: () => ({ user: null }) }))

// The settings as they are kept in a browser's storage, which is read once
// the browser is there.
async function settings() {
  vi.stubGlobal('browser', fakeBrowser)
  vi.stubGlobal('chrome', fakeBrowser)
  return import('../src/settings')
}

beforeEach(() => {
  fakeBrowser.reset()
})

test('an open panel follows the Enter preference and still sends with Ctrl+Enter', async () => {
  const { enterToNewline } = await settings()
  const { PanelConnection } = await import('../src/panel-connection')
  const { ChatPanel } = await import('../src/panel/chat-panel')
  vi.spyOn(PanelConnection.prototype, 'connect').mockReturnValue(() => {})
  const sent = vi
    .spyOn(PanelConnection.prototype, 'command')
    .mockResolvedValue()
  const panel = await act(async () =>
    render(
      createElement(ChatPanel, {
        owner: 'alice',
        windowId: 1,
        getToken: async () => null,
        isDarkMode: false,
      }),
    ),
  )
  const input = () => panel.getByRole('textbox', { name: 'Message' })
  fireEvent.change(input(), { target: { value: 'First' } })
  expect(fireEvent.keyDown(input(), { key: 'Enter' })).toBe(false)
  await waitFor(() => expect(input()).toHaveValue(''))
  await act(() => enterToNewline.setValue(true))
  fireEvent.change(input(), { target: { value: 'Second' } })
  expect(fireEvent.keyDown(input(), { key: 'Enter' })).toBe(true)
  expect(sent).toHaveBeenCalledTimes(1)
  fireEvent.change(input(), { target: { value: 'Second\nline' } })
  fireEvent.keyDown(input(), { key: 'Enter', ctrlKey: true })
  await waitFor(() => expect(input()).toHaveValue(''))
  expect(
    sent.mock.calls.map(([cmd]) => cmd.kind === 'send' && cmd.content),
  ).toEqual(['First', 'Second\nline'])
  panel.unmount()
})

test('a chrome-extension panel submits on plain Enter even with a mobile user agent', async () => {
  await settings()
  const { PanelConnection } = await import('../src/panel-connection')
  const { ChatPanel } = await import('../src/panel/chat-panel')
  vi.spyOn(PanelConnection.prototype, 'connect').mockReturnValue(() => {})
  const sent = vi
    .spyOn(PanelConnection.prototype, 'command')
    .mockResolvedValue()
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
    'Mozilla/5.0 (Linux; Android 15; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Mobile Safari/537.36',
  )
  const originalLocation = window.location
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: new URL('chrome-extension://abcdefghijklmnop/sidepanel.html'),
  })
  try {
    const panel = await act(async () =>
      render(
        createElement(ChatPanel, {
          owner: 'alice',
          windowId: 1,
          getToken: async () => null,
          isDarkMode: false,
        }),
      ),
    )
    const input = panel.getByRole('textbox', { name: 'Message' })
    fireEvent.change(input, { target: { value: 'From Vivaldi panel' } })
    expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false)
    await waitFor(() => expect(input).toHaveValue(''))
    expect(
      sent.mock.calls.map(([cmd]) => cmd.kind === 'send' && cmd.content),
    ).toEqual(['From Vivaldi panel'])
    panel.unmount()
  } finally {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    })
  }
})

test('an account keeps one prompt cache secret, which no other account shares', async () => {
  const { keptCacheSecret } = await settings()
  const secret = await keptCacheSecret('alice')
  expect(secret).toMatch(/^[0-9a-f]{64}$/)
  expect(await keptCacheSecret('alice')).toBe(secret)
  const other = await keptCacheSecret('bob')
  expect(other).toMatch(/^[0-9a-f]{64}$/)
  expect(other).not.toBe(secret)
  expect(await keptCacheSecret('alice')).toBe(secret)
})

test('what is kept in place of a secret gives way to one', async () => {
  const { keptCacheSecret } = await settings()
  await fakeBrowser.storage.local.set({ 'promptCacheSecret:alice': 'not one' })
  const secret = await keptCacheSecret('alice')
  expect(secret).toMatch(/^[0-9a-f]{64}$/)
  expect(await keptCacheSecret('alice')).toBe(secret)
})

test('switching sections on the settings page renders preloaded values on the first frame without flashing fallbacks', async () => {
  const { browserAllowed, privacyVerified, promptLibrary } = await settings()
  vi.spyOn(
    fakeBrowser.commands as {
      getAll: () => Promise<chrome.commands.Command[]>
    },
    'getAll',
  ).mockResolvedValue([{ name: '_execute_action', shortcut: 'Alt+T' }])
  await browserAllowed.setValue(true)
  await privacyVerified.setValue(true)
  await promptLibrary('alice').setValue({
    prompts: [{ id: 'p1', name: 'Research', instructions: 'Cite sources' }],
    defaultId: 'p1',
  })
  const { SettingsPage } = await import('../src/settings/settings-page')
  window.location.hash = '#account'
  try {
    const page = render(
      createElement(SettingsPage, {
        account: {
          user: {
            id: 'alice',
            firstName: 'Alice',
            hasImage: false,
            imageUrl: '',
          },
          name: 'Alice',
          email: 'alice@example.com',
          signOut: async () => {},
          creditsAllowed: true,
          allowCredits: async () => {},
        },
      }),
    )
    // Allow SettingsCacheProvider's initial preload to populate in memory.
    await act(async () => {
      await browserAllowed.getValue()
      await privacyVerified.getValue()
      await promptLibrary('alice').getValue()
    })

    act(() => {
      window.location.hash = '#permissions'
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    const toggle = page.getByRole('checkbox', {
      name: 'Allow Tinfoil to use Chrome',
    })
    expect(toggle).toBeChecked()
    expect(toggle).toBeEnabled()

    act(() => {
      window.location.hash = '#privacy'
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    expect(page.getByRole('status')).toHaveTextContent('Privacy verified')

    act(() => {
      window.location.hash = '#personalization'
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    expect(
      page.getByRole('button', { name: 'Edit Research' }),
    ).toBeInTheDocument()

    act(() => {
      window.location.hash = '#shortcuts'
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    expect(page.getByText('Alt+T')).toBeInTheDocument()
    page.unmount()
  } finally {
    window.location.hash = ''
  }
})

test('a delayed storage read does not overwrite a newer watch update in useSetting', async () => {
  const { browserAllowed, SettingsCacheProvider, useSetting } = await settings()
  let hold = true
  const delayedReads: Array<(value: boolean) => void> = []
  const originalGetValue = browserAllowed.getValue.bind(browserAllowed)
  vi.spyOn(browserAllowed, 'getValue').mockImplementation(() => {
    if (!hold) return originalGetValue()
    return new Promise((resolve) => {
      delayedReads.push(resolve)
    })
  })

  function Probe({ testId }: { testId: string }) {
    const [allowed] = useSetting(browserAllowed)
    return createElement('div', { 'data-testid': testId }, String(allowed))
  }

  const view = render(
    createElement(
      SettingsCacheProvider,
      null,
      createElement(Probe, { testId: 'first' }),
    ),
  )
  hold = false
  await act(async () => {
    await browserAllowed.setValue(true)
  })
  expect(view.getByTestId('first')).toHaveTextContent('true')

  await act(async () => {
    for (const resolve of delayedReads) resolve(false)
  })
  expect(view.getByTestId('first')).toHaveTextContent('true')

  view.rerender(
    createElement(
      SettingsCacheProvider,
      null,
      createElement(Probe, { testId: 'first' }),
      createElement(Probe, { testId: 'second' }),
    ),
  )
  expect(view.getByTestId('second')).toHaveTextContent('true')
  view.unmount()
})
