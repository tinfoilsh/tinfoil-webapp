import { useAccentSync } from '@/components/chat/hooks/use-accent'
import { useChatFontSync } from '@/components/chat/hooks/use-chat-font'
import { useChatTextSizeSync } from '@/components/chat/hooks/use-chat-text-size'
import { useVoiceMode } from '@/components/chat/hooks/use-voice-mode'
import { SettingsModal } from '@/components/chat/settings-modal'
import { API_BASE_URL } from '@/config'
import {
  SETTINGS_ACCENT,
  SETTINGS_CHAT_FONT,
  SETTINGS_CHAT_TEXT_SIZE,
  SETTINGS_CLOUD_SYNC_ENABLED,
  SETTINGS_CLOUD_SYNC_EXPLICITLY_DISABLED,
  SETTINGS_LOCAL_ONLY_MODE_ENABLED,
  USER_PREFS_LOCAL_PROFILE,
} from '@/constants/storage-keys'
import { authTokenManager } from '@/services/auth'
import { HarnessClient } from '@/services/harness/client'
import { getView, harnessAPI, publish } from '@/services/harness/runtime'
import { HarnessError } from '@/services/harness/sse'
import { keepVoiceChoice, voiceChoice } from '@/services/harness/voice'
import { enterWorkspace } from '@/services/workspaces'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { useState } from 'react'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import {
  client,
  KEY,
  signIn,
  testSession,
  testVoiceCatalog,
} from '../../harness-fixture'
import {
  FCM_TOKEN,
  held,
  installPushBrowser,
} from '../../services/notifications/push-fixture'

const authState = vi.hoisted(() => ({
  isSignedIn: false,
  token: null as string | null,
  publicMetadata: {} as Record<string, unknown>,
  unsafeMetadata: {} as Record<string, unknown>,
  updateMetadata: vi.fn(
    async (patch: { unsafeMetadata: Record<string, unknown> }) => ({
      id: 'settings-user',
      ...patch,
    }),
  ),
  reload: vi.fn(async () => {}),
}))
const toasts = vi.hoisted(() => vi.fn())
const signOut = vi.hoisted(() => vi.fn(async () => {}))

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: toasts }),
  toast: toasts,
}))

vi.mock('@clerk/react', () => ({
  useReverification: (callback: unknown) => callback,
  useAuth: () => ({
    getToken: async () => authState.token,
    signOut,
    isSignedIn: authState.isSignedIn,
  }),
  useUser: () => ({
    user: authState.isSignedIn
      ? {
          id: 'settings-user',
          publicMetadata: authState.publicMetadata,
          unsafeMetadata: authState.unsafeMetadata,
          updateMetadata: authState.updateMetadata,
          reload: authState.reload,
        }
      : null,
  }),
}))

vi.mock('@/config', async (original) => {
  const { FIREBASE_CONFIG, FIREBASE_VAPID_KEY } =
    await import('../../services/notifications/push-fixture')
  return {
    ...(await original<typeof import('@/config')>()),
    FIREBASE_CONFIG,
    FIREBASE_VAPID_KEY,
  }
})
vi.mock('firebase/app', () => ({ initializeApp: () => ({ name: 'app' }) }))
vi.mock(
  'firebase/messaging',
  async () => (await import('../../services/notifications/push-fixture')).fcm,
)
vi.mock(
  'firebase/installations',
  async () =>
    (await import('../../services/notifications/push-fixture'))
      .firebaseInstallations,
)

vi.mock('@/services/passkey', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/passkey')>()),
  loadPasskeyCredentials: vi.fn().mockResolvedValue([]),
}))

vi.mock('@/services/keys/cloud-key-preflight', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/services/keys/cloud-key-preflight')
  >()),
  validateCurrentPrimaryKey: vi.fn().mockResolvedValue({
    canWrite: true,
    remoteState: 'exists',
  }),
}))

beforeEach(() => {
  authState.token = null
  authState.publicMetadata = {}
})

function Harness(props: Partial<Parameters<typeof SettingsModal>[0]> = {}) {
  return (
    <SettingsModal
      isOpen
      setIsOpen={vi.fn()}
      isDarkMode
      themeMode="dark"
      setThemeMode={vi.fn()}
      isClient={false}
      onOpenPromptLibrary={vi.fn()}
      onDeleteAllChats={vi.fn()}
      encryptionKey={null}
      initialTab="general"
      {...props}
    />
  )
}

// A session from a harness that keeps always being notified with the profile.
const alwaysNotifySession = {
  ...testSession,
  features: { ...testSession.features, alwaysNotify: true },
}

// Answers each profile update as the harness does, with the fields saved.
function answerProfileUpdates() {
  client.post.mockImplementation(async (path: string, input) => {
    if (path !== '/v1/profile/update')
      throw new Error(`Unexpected harness request: ${path}`)
    return { ...(input as { patch: object }).patch }
  })
}

describe('settings opening', () => {
  beforeEach(() => {
    authState.isSignedIn = false
    authState.unsafeMetadata = {}
    authState.updateMetadata.mockReset()
    toasts.mockReset()
    signOut.mockReset().mockResolvedValue(undefined)
    document.documentElement.removeAttribute('data-chat-font')
  })

  it('defaults credits on without cloud sync and patches only the personal choice when switched off', async () => {
    authState.isSignedIn = true
    authState.unsafeMetadata = { api_credits_enabled_org_acme: false }
    signIn({ cloud: false })
    const page = <Harness initialTab="account" isSignedIn isPremium />
    const { rerender } = render(page)
    const toggle = () =>
      screen.getByRole('checkbox', {
        name: 'Use API credits past the usage limit',
      })
    expect(toggle()).toBeChecked()
    fireEvent.click(toggle())
    await waitFor(() =>
      expect(authState.updateMetadata).toHaveBeenCalledExactlyOnceWith({
        unsafeMetadata: { api_credits_enabled_personal: false },
      }),
    )
    authState.unsafeMetadata = { api_credits_enabled_personal: false }
    rerender(<Harness initialTab="account" isSignedIn isPremium />)
    expect(toggle()).not.toBeChecked()
  })

  it("lets a signed-out visitor delete and export this browser's chats but not import them or reach account data", () => {
    render(
      <Harness
        initialTab="data"
        isSignedIn={false}
        isPremium
        encryptionKey={`key_${'ab'.repeat(32)}`}
      />,
    )
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument()
    expect(
      screen.getAllByRole('button', { name: 'Data' }).length,
    ).toBeGreaterThan(0)
    expect(
      screen.getByRole('button', { name: 'Delete all saved chats' }),
    ).toBeEnabled()
    expect(
      screen.getByText(
        'Permanently delete every chat from this browser. This cannot be undone.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export Chats' })).toBeEnabled()
    for (const name of [
      'Import from ChatGPT',
      'Import from Claude',
      'Import from Tinfoil',
      'Cloud Sync',
      'Delete all projects',
      'Export Projects for Claude',
    ])
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
  })

  it('keeps the Book chat font chosen in settings in the profile and shows chats in it', async () => {
    signIn({ cloud: true })
    answerProfileUpdates()
    // The app applies the profile's font around every page.
    function App() {
      useChatFontSync()
      return <Harness initialTab="chat" />
    }
    render(<App />)
    expect(document.documentElement).toHaveAttribute('data-chat-font', 'system')

    fireEvent.click(screen.getByRole('button', { name: 'Aa Book' }))

    await waitFor(() =>
      expect(document.documentElement).toHaveAttribute(
        'data-chat-font',
        'book',
      ),
    )
    expect(client.post).toHaveBeenCalledExactlyOnceWith(
      '/v1/profile/update',
      { key: KEY, patch: { chatFont: 'book' } },
      expect.any(AbortSignal),
    )
    expect(getView().profile.chatFont).toBe('book')
    expect(localStorage.getItem(SETTINGS_CHAT_FONT)).toBe('book')
  })

  it('keeps the accent chosen in settings in the profile and colors the page with it', async () => {
    signIn({ cloud: true })
    answerProfileUpdates()
    onTestFinished(() =>
      document.documentElement.removeAttribute('data-accent'),
    )
    // The app applies the profile's accent around every page.
    function App() {
      useAccentSync()
      return <Harness initialTab="general" />
    }
    render(<App />)
    const accents = screen.getByRole('radiogroup', { name: 'Accent color' })
    expect(within(accents).getByRole('radio', { name: 'Teal' })).toBeChecked()
    expect(document.documentElement).toHaveAttribute('data-accent', 'teal')

    fireEvent.click(within(accents).getByRole('radio', { name: 'Twilight' }))

    await waitFor(() =>
      expect(document.documentElement).toHaveAttribute(
        'data-accent',
        'twilight',
      ),
    )
    expect(
      within(accents).getByRole('radio', { name: 'Twilight' }),
    ).toBeChecked()
    expect(client.post).toHaveBeenCalledExactlyOnceWith(
      '/v1/profile/update',
      { key: KEY, patch: { accent: 'twilight' } },
      expect.any(AbortSignal),
    )
    expect(getView().profile.accent).toBe('twilight')
    expect(localStorage.getItem(SETTINGS_ACCENT)).toBe('twilight')
  })

  it('keeps the read aloud speed chosen in settings in the profile', async () => {
    signIn({ cloud: true })
    answerProfileUpdates()
    render(<Harness initialTab="chat" />)
    const speeds = screen.getByRole('radiogroup', { name: 'Read aloud speed' })
    expect(within(speeds).getByRole('radio', { name: '1×' })).toBeChecked()

    fireEvent.click(within(speeds).getByRole('radio', { name: '1.5×' }))

    await waitFor(() =>
      expect(within(speeds).getByRole('radio', { name: '1.5×' })).toBeChecked(),
    )
    expect(client.post).toHaveBeenCalledExactlyOnceWith(
      '/v1/profile/update',
      { key: KEY, patch: { readAloudSpeed: 1.5 } },
      expect.any(AbortSignal),
    )
    expect(getView().profile.readAloudSpeed).toBe(1.5)
  })

  it('does not offer always being notified with a harness that cannot keep it', () => {
    installPushBrowser()
    signIn({ cloud: true })
    render(<Harness initialTab="chat" isSignedIn />)

    expect(
      screen.getByRole('checkbox', { name: 'Press Enter for new line' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('checkbox', { name: 'Always notify me' }),
    ).toBeNull()
  })

  it('keeps always being notified in the profile, asking this browser for permission as it is turned on', async () => {
    const browser = installPushBrowser()
    signIn({ cloud: true, session: alwaysNotifySession })
    answerProfileUpdates()
    render(<Harness initialTab="chat" isSignedIn />)
    const alwaysNotify = screen.getByRole('checkbox', {
      name: 'Always notify me',
    })
    expect(alwaysNotify).not.toBeChecked()

    fireEvent.click(alwaysNotify)

    // Only the click can open the prompt.
    expect(browser.requestPermission).toHaveBeenCalledOnce()
    await waitFor(() => expect(alwaysNotify).toBeChecked())
    expect(client.post).toHaveBeenCalledExactlyOnceWith(
      '/v1/profile/update',
      { key: KEY, patch: { alwaysNotifyEnabled: true } },
      expect.any(AbortSignal),
    )
    expect(getView().profile.alwaysNotifyEnabled).toBe(true)
  })

  it('says whether this browser blocks notifications as it answers and as settings open again', async () => {
    const browser = installPushBrowser()
    const answered = held<NotificationPermission>()
    browser.requestPermission.mockReturnValue(answered.promise)
    signIn({ cloud: true, session: alwaysNotifySession })
    answerProfileUpdates()
    const { rerender } = render(<Harness initialTab="chat" isSignedIn />)
    const alwaysNotify = screen.getByRole('checkbox', {
      name: 'Always notify me',
    })
    const blocked = 'This browser blocks notifications from Tinfoil.'

    fireEvent.click(alwaysNotify)
    // The setting is saved while the prompt still waits for the user.
    await waitFor(() => expect(alwaysNotify).toBeChecked())
    expect(screen.queryByText(blocked)).toBeNull()

    browser.state.permission = 'denied'
    await act(async () => answered.resolve('denied'))
    expect(await screen.findByText(blocked)).toBeInTheDocument()

    // The user allows notifications in the browser's settings meanwhile.
    browser.state.permission = 'granted'
    rerender(<Harness initialTab="chat" isSignedIn isOpen={false} />)
    rerender(<Harness initialTab="chat" isSignedIn />)
    expect(screen.queryByText(blocked)).toBeNull()
  })

  it('keeps the text size chosen in settings on this device, out of the profile', async () => {
    signIn({ cloud: true })
    onTestFinished(() =>
      document.documentElement.removeAttribute('data-chat-text-size'),
    )
    // The app applies the saved size to the page around every route.
    function Page() {
      useChatTextSizeSync()
      return <Harness initialTab="chat" />
    }
    render(<Page />)
    const sizes = screen.getByRole('radiogroup', { name: 'Text size' })
    expect(within(sizes).getByRole('radio', { name: 'Default' })).toBeChecked()
    expect(document.documentElement).not.toHaveAttribute('data-chat-text-size')

    fireEvent.click(within(sizes).getByRole('radio', { name: 'Largest' }))

    expect(within(sizes).getByRole('radio', { name: 'Largest' })).toBeChecked()
    expect(
      within(sizes).getByRole('radio', { name: 'Default' }),
    ).not.toBeChecked()
    expect(document.documentElement).toHaveAttribute(
      'data-chat-text-size',
      'xx-large',
    )
    expect(localStorage.getItem(SETTINGS_CHAT_TEXT_SIZE)).toBe('xx-large')

    fireEvent.click(within(sizes).getByRole('radio', { name: 'Default' }))

    expect(within(sizes).getByRole('radio', { name: 'Default' })).toBeChecked()
    expect(document.documentElement).not.toHaveAttribute('data-chat-text-size')
    expect(localStorage.getItem(SETTINGS_CHAT_TEXT_SIZE)).toBe('default')
    expect(getView().profile).toEqual({})
    await act(async () => {})
    expect(client.post).not.toHaveBeenCalled()
  })

  it('requires confirmation before signing out with device chats', async () => {
    authState.isSignedIn = true
    signIn({ cloud: false })
    render(
      <Harness
        initialTab="account"
        isSignedIn
        chats={[{ id: 'local-chat', isLocalOnly: true }]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(
      await screen.findByRole('dialog', { name: 'Sign Out' }),
    ).toBeInTheDocument()
    expect(signOut).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: 'Sign Out' }),
      ).not.toBeInTheDocument(),
    )
    expect(signOut).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    fireEvent.click(
      within(await screen.findByRole('dialog', { name: 'Sign Out' })).getByRole(
        'button',
        { name: 'Sign Out' },
      ),
    )
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1))
  })

  it('removes this browser from the account’s notification devices before signing out ends its credentials', async () => {
    authState.isSignedIn = true
    signIn({ cloud: false })
    authTokenManager.initialize(async () => 'alice-token')
    onTestFinished(() => authTokenManager.reset())
    installPushBrowser({ permission: 'granted', registered: true })
    const answer = held<Response>()
    const controlplane = vi.fn(
      (_url: string, _init: RequestInit) => answer.promise,
    )
    vi.stubGlobal('fetch', controlplane)
    render(<Harness initialTab="account" isSignedIn />)
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    fireEvent.click(
      within(await screen.findByRole('dialog', { name: 'Sign Out' })).getByRole(
        'button',
        { name: 'Sign Out' },
      ),
    )

    await waitFor(() => expect(controlplane).toHaveBeenCalledOnce())
    const [url, init] = controlplane.mock.calls[0]
    expect([
      url,
      init.method,
      (init.headers as Record<string, string>).Authorization,
      init.body,
    ]).toEqual([
      `${API_BASE_URL}/api/notifications/devices`,
      'DELETE',
      'Bearer alice-token',
      JSON.stringify({ token: FCM_TOKEN }),
    ])
    expect(signOut).not.toHaveBeenCalled()

    await act(async () => answer.resolve(new Response(null, { status: 204 })))
    await waitFor(() => expect(signOut).toHaveBeenCalledOnce())
  })

  it.each([
    [false, false, 'All local data will be cleared.'],
    [
      true,
      true,
      'All local data will be cleared. You can recover your cloud chats by signing back in.',
    ],
    [
      true,
      false,
      'All local data will be cleared. You will need your encryption key to recover your cloud chats.',
    ],
  ])(
    'explains how cloud chats are recovered after signing out (cloud sync: %s, passkey: %s)',
    async (cloud, passkeyActive, recovery) => {
      authState.isSignedIn = true
      signIn({ cloud })
      render(
        <Harness
          initialTab="account"
          isSignedIn
          passkeyActive={passkeyActive}
          chats={[{ id: 'local-chat', isLocalOnly: true }]}
        />,
      )
      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
      const dialog = await screen.findByRole('dialog', { name: 'Sign Out' })
      expect(within(dialog).getByText(recovery)).toBeInTheDocument()
      expect(
        within(dialog).getByText('Your local chats will be deleted forever.'),
      ).toBeInTheDocument()
    },
  )

  it.each([
    [null, 'You have access to all premium features', true],
    [
      { org: 'org_acme', name: 'Acme' },
      'Plan provided by Acme. Seats are managed by its admins.',
      false,
    ],
  ])(
    'offers billing only for a plan the user pays for (workspace: %o)',
    (workspace, plan, billing) => {
      authState.isSignedIn = true
      enterWorkspace(workspace && { ...workspace, userId: 'settings-user' })
      signIn({ cloud: true })
      render(<Harness initialTab="account" isSignedIn isPremium />)
      expect(screen.getByText(plan)).toBeInTheDocument()
      expect(
        screen.queryAllByRole('button', { name: /Manage Billing/ }),
      ).toHaveLength(billing ? 1 : 0)
      expect(
        screen.queryByRole('button', { name: 'Subscribe to Premium' }),
      ).not.toBeInTheDocument()
    },
  )

  it.each([false, true])(
    'offers exports to every account, and imports and project transfers to subscribers (premium: %s)',
    (isPremium) => {
      authState.isSignedIn = true
      signIn({ cloud: true })
      render(
        <Harness
          initialTab="data"
          isSignedIn
          isPremium={isPremium}
          encryptionKey={`key_${'ab'.repeat(32)}`}
        />,
      )
      expect(
        screen.getByRole('button', { name: 'Delete all saved chats' }),
      ).toBeEnabled()
      expect(
        screen.getByRole('button', { name: 'Delete all projects' }),
      ).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Export Chats' })).toBeEnabled()
      for (const name of [
        'Import from ChatGPT',
        'Import from Claude',
        'Import from Tinfoil',
      ])
        expect(Boolean(screen.queryByRole('button', { name }))).toBe(isPremium)
      if (isPremium) {
        fireEvent.click(
          screen.getByRole('button', { name: 'Import from Claude' }),
        )
        for (const name of ['Conversations', 'Projects'])
          expect(screen.getByRole('button', { name })).toBeEnabled()
      }
      expect(
        Boolean(
          screen.queryByRole('button', { name: 'Export Projects for Claude' }),
        ),
      ).toBe(isPremium)
      expect(
        Boolean(
          screen.queryByRole('button', { name: 'Create Tinfoil Backup' }),
        ),
      ).toBe(isPremium)
      expect(
        screen.queryAllByRole('button', { name: /^Import from Tinfoil/ }),
      ).toHaveLength(isPremium ? 1 : 0)
      if (isPremium) {
        const archive = screen.getByRole('button', {
          name: 'Import from Tinfoil',
        })
        expect(archive).toHaveAttribute('aria-expanded', 'false')
        expect(
          screen.queryByRole('button', { name: 'Select File' }),
        ).not.toBeInTheDocument()
        fireEvent.click(archive)
        expect(archive).toHaveAttribute('aria-expanded', 'true')
        expect(screen.queryByRole('button', { name: 'Projects' })).toBeNull()
        expect(
          screen.getByRole('button', { name: 'Select File' }),
        ).toBeVisible()
        fireEvent.click(archive)
        expect(
          screen.queryByRole('button', { name: 'Select File' }),
        ).not.toBeInTheDocument()
      }
      const importHeading = screen.getByRole('heading', { name: 'Import' })
      const exportHeading = screen.getByRole('heading', { name: 'Export' })
      const deleteHeading = screen.getByRole('heading', { name: 'Delete' })
      expect(
        importHeading.compareDocumentPosition(exportHeading) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
      expect(
        exportHeading.compareDocumentPosition(deleteHeading) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
      fireEvent.click(screen.getAllByRole('button', { name: 'Cloud Sync' })[0])
      expect(
        screen.queryByRole('button', { name: 'Create Tinfoil Backup' }),
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: /^Import from Tinfoil/ }),
      ).not.toBeInTheDocument()
    },
  )

  it.each([
    { saved: undefined, enabled: false },
    { saved: true, enabled: true },
    { saved: false, enabled: false },
  ])(
    'defaults title redaction to off and respects saved preference $saved',
    async ({ saved, enabled }) => {
      if (saved !== undefined)
        publish({ profile: { pixelateSidebarChatTitlesEnabled: saved } })
      render(<Harness initialTab="privacy" isClient />)
      const toggle = screen.getByRole('checkbox', {
        name: 'Redact sidebar chat titles',
      })
      expect(toggle).toHaveProperty('checked', enabled)

      fireEvent.click(toggle)
      await waitFor(() =>
        expect(getView().profile.pixelateSidebarChatTitlesEnabled).toBe(
          !enabled,
        ),
      )
      expect(toggle).toHaveProperty('checked', !enabled)

      act(() => {
        publish({
          profile: {
            ...getView().profile,
            pixelateSidebarChatTitlesEnabled: enabled,
          },
        })
      })
      expect(toggle).toHaveProperty('checked', enabled)
    },
  )

  it('focuses the dialog, dismisses with Escape, and restores the opener', async () => {
    function KeyboardHarness() {
      const [isOpen, setIsOpen] = useState(false)
      return (
        <>
          <button onClick={() => setIsOpen(true)}>Open settings</button>
          <Harness isOpen={isOpen} setIsOpen={setIsOpen} />
        </>
      )
    }
    render(<KeyboardHarness />)
    const opener = screen.getByRole('button', { name: 'Open settings' })
    opener.focus()
    fireEvent.click(opener)
    const dialog = await screen.findByRole('dialog', { name: 'Settings' })
    await waitFor(() =>
      expect(dialog).toContainElement(document.activeElement as HTMLElement),
    )
    fireEvent.keyDown(document.activeElement!, {
      key: 'Escape',
      code: 'Escape',
      bubbles: true,
    })
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: 'Settings' }),
      ).not.toBeInTheDocument(),
    )
    await waitFor(() => expect(opener).toHaveFocus())
  })

  describe('without cloud sync', () => {
    beforeEach(() => {
      authState.isSignedIn = true
      signIn({ cloud: false })
    })

    it('offers the data controls and requires confirmation before enabling sync for imports', async () => {
      client.post.mockImplementation(async (path: string) => {
        if (path === '/v1/profile/merge') return { nickname: 'Alice' }
        throw new Error(`Unexpected ${path}`)
      })
      render(
        <Harness
          initialTab="data"
          isSignedIn
          isPremium
          encryptionKey={`key_${'ab'.repeat(32)}`}
        />,
      )
      expect(
        screen.getByRole('button', { name: 'Delete all saved chats' }),
      ).toBeEnabled()
      expect(
        screen.getByText(
          'Permanently delete every chat from this device. This cannot be undone.',
        ),
      ).toBeInTheDocument()
      for (const name of [
        'Import from ChatGPT',
        'Import from Claude',
        'Import from Tinfoil',
        'Export Chats',
        'Delete all projects',
        'Export Projects for Claude',
      ])
        expect(screen.getByRole('button', { name })).toBeEnabled()
      fireEvent.click(
        screen.getByRole('button', { name: 'Import from Claude' }),
      )
      expect(screen.getByLabelText('Claude Conversations')).toBeDisabled()
      fireEvent.click(screen.getByRole('button', { name: 'Import chats' }))
      const prompt = await screen.findByRole('dialog', {
        name: 'Enable Cloud Sync to import chats?',
      })
      fireEvent.click(within(prompt).getByRole('button', { name: 'Cancel' }))
      expect(localStorage.getItem(SETTINGS_CLOUD_SYNC_ENABLED)).toBe('false')
      expect(client.multipart).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: 'Enable Cloud Sync' }))
      const confirmation = await screen.findByRole('dialog', {
        name: 'Enable Cloud Sync to import chats?',
      })
      fireEvent.click(
        within(confirmation).getByRole('button', { name: 'Enable Cloud Sync' }),
      )
      expect(
        await screen.findByRole('button', { name: 'Conversations' }),
      ).toBeEnabled()
      expect(localStorage.getItem(SETTINGS_CLOUD_SYNC_ENABLED)).toBe('true')
      expect(client.multipart).not.toHaveBeenCalled()
    })

    it('opens key setup from the ChatGPT import prompt before selecting any files', async () => {
      const onCloudSyncSetupClick = vi.fn()
      render(
        <Harness
          initialTab="data"
          isSignedIn
          isPremium
          onCloudSyncSetupClick={onCloudSyncSetupClick}
        />,
      )
      fireEvent.click(
        screen.getByRole('button', { name: 'Import from ChatGPT' }),
      )
      expect(screen.queryByRole('button', { name: 'Select File' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Import chats' }))
      const prompt = await screen.findByRole('dialog', {
        name: 'Enable Cloud Sync to import chats?',
      })
      fireEvent.click(
        within(prompt).getByRole('button', { name: 'Enable Cloud Sync' }),
      )
      expect(onCloudSyncSetupClick).toHaveBeenCalledOnce()
      expect(localStorage.getItem(SETTINGS_CLOUD_SYNC_ENABLED)).toBe('false')
      expect(client.multipart).not.toHaveBeenCalled()
    })

    it('deletes the chats on this device', async () => {
      const onDeleteAllChats = vi.fn(async () => ({
        cloudDeletionCompleted: false,
      }))
      const onAllChatsDeleted = vi.fn()
      render(
        <Harness
          initialTab="data"
          isSignedIn
          isClient
          onDeleteAllChats={onDeleteAllChats}
          onAllChatsDeleted={onAllChatsDeleted}
        />,
      )
      fireEvent.click(
        screen.getByRole('button', { name: 'Delete all saved chats' }),
      )
      fireEvent.click(
        within(
          await screen.findByRole('dialog', {
            name: 'Delete all saved chats?',
          }),
        ).getByRole('button', { name: 'Delete' }),
      )

      await waitFor(() => expect(onAllChatsDeleted).toHaveBeenCalledOnce())
      expect(onDeleteAllChats).toHaveBeenCalledExactlyOnceWith({
        keepFavorites: false,
      })
      expect(toasts).toHaveBeenCalledExactlyOnceWith({
        title: 'All chats deleted',
        description: 'Removed all chats from this device.',
      })
    })

    it.each([
      { key: true, available: true },
      { key: false, available: false },
    ])(
      'requires sync before importing Tinfoil data with or without a key (key: $key)',
      ({ key, available }) => {
        render(
          <Harness
            initialTab="data"
            isSignedIn
            isPremium
            encryptionKey={key ? `key_${'ab'.repeat(32)}` : null}
          />,
        )
        expect(
          Boolean(
            screen.queryByRole('button', { name: 'Create Tinfoil Backup' }),
          ),
        ).toBe(available)
        fireEvent.click(
          screen.getByRole('button', { name: /^Import from Tinfoil/ }),
        )
        expect(
          screen.getByRole('button', { name: 'Import chats' }),
        ).toBeEnabled()
        expect(screen.queryByRole('button', { name: 'Select File' })).toBeNull()
        expect(
          screen.queryByRole('checkbox', {
            name: 'Import to my encrypted account',
          }),
        ).toBeNull()
        if (available) {
          expect(
            screen.getByText(
              'Export your cloud and local data as a portable ZIP archive.',
            ),
          ).toBeInTheDocument()
        }
      },
    )

    it('opens the key setup instead of turning sync on without a key', async () => {
      const setIsOpen = vi.fn()
      const onCloudSyncSetupClick = vi.fn()
      render(
        <Harness
          initialTab="cloud-sync"
          isSignedIn
          setIsOpen={setIsOpen}
          onCloudSyncSetupClick={onCloudSyncSetupClick}
        />,
      )
      expect(
        screen.queryByRole('checkbox', { name: 'Enable local chats' }),
      ).not.toBeInTheDocument()
      const toggle = screen.getByRole('checkbox', {
        name: 'Encrypted Cloud Sync',
      })
      expect(toggle).not.toBeChecked()

      fireEvent.click(toggle)

      await waitFor(() => expect(onCloudSyncSetupClick).toHaveBeenCalledOnce())
      expect(setIsOpen).toHaveBeenCalledWith(false)
      expect(localStorage.getItem(SETTINGS_CLOUD_SYNC_ENABLED)).toBe('false')
    })

    it('turns sync on and off without offering local chats to new users', async () => {
      render(
        <Harness
          initialTab="cloud-sync"
          isSignedIn
          encryptionKey={`key_${'ab'.repeat(32)}`}
        />,
      )
      fireEvent.click(
        screen.getByRole('checkbox', { name: 'Encrypted Cloud Sync' }),
      )
      await waitFor(() =>
        expect(
          screen.getByRole('checkbox', { name: 'Encrypted Cloud Sync' }),
        ).toBeChecked(),
      )
      expect(localStorage.getItem(SETTINGS_CLOUD_SYNC_ENABLED)).toBe('true')

      expect(
        screen.queryByRole('checkbox', { name: 'Enable local chats' }),
      ).not.toBeInTheDocument()
      expect(screen.queryByText('Local Chats')).not.toBeInTheDocument()

      fireEvent.click(
        screen.getByRole('checkbox', { name: 'Encrypted Cloud Sync' }),
      )
      await waitFor(() =>
        expect(
          screen.getByRole('checkbox', { name: 'Encrypted Cloud Sync' }),
        ).not.toBeChecked(),
      )
      expect(localStorage.getItem(SETTINGS_CLOUD_SYNC_ENABLED)).toBe('false')
      expect(
        localStorage.getItem(SETTINGS_CLOUD_SYNC_EXPLICITLY_DISABLED),
      ).toBe('true')
      expect(
        screen.queryByRole('checkbox', { name: 'Enable local chats' }),
      ).not.toBeInTheDocument()
    })

    it('lets an existing user turn local chats off once and keeps the setting hidden', async () => {
      localStorage.setItem(SETTINGS_LOCAL_ONLY_MODE_ENABLED, 'true')
      const page = (
        <Harness
          initialTab="cloud-sync"
          isSignedIn
          encryptionKey={`key_${'ab'.repeat(32)}`}
        />
      )
      const { unmount } = render(page)
      const localChats = () =>
        screen.queryByRole('checkbox', { name: 'Enable local chats' })
      expect(localChats()).not.toBeInTheDocument()
      fireEvent.click(
        screen.getByRole('checkbox', { name: 'Encrypted Cloud Sync' }),
      )
      const toggle = await screen.findByRole('checkbox', {
        name: 'Enable local chats',
      })
      expect(toggle).toBeChecked()
      expect(
        screen.getByText(
          'Local chats will be permanently erased when you sign out. Treat local chats as temporary.',
        ),
      ).toBeInTheDocument()
      fireEvent.click(toggle)
      expect(localChats()).not.toBeInTheDocument()
      expect(localStorage.getItem(SETTINGS_LOCAL_ONLY_MODE_ENABLED)).toBe(
        'false',
      )
      unmount()
      render(page)
      expect(
        screen.getByRole('checkbox', { name: 'Encrypted Cloud Sync' }),
      ).toBeChecked()
      expect(localChats()).not.toBeInTheDocument()
      expect(screen.queryByText('Local Chats')).not.toBeInTheDocument()
    })
  })
})

describe('settings billing', () => {
  const STRIPE_CHAT_PORTAL = 'https://billing.stripe.com/p/session/chat'
  const PERSONAL_SUBSCRIPTIONS =
    'https://dash.tinfoil.sh/?tab=billing&account=personal#subscriptions'
  const upgradeLink = () =>
    screen.queryByRole('link', {
      name: /Compare Pro and Ultra|Upgrade to Ultra|View plans/,
    })
  const standardUsage = {
    kind: 'hourly' as const,
    plan: 'chat',
    windows: ['session', 'day', 'month'].map((id) => ({
      id,
      used_percent: 10,
      resets_at: '2026-12-08T12:00:00Z',
    })),
  }
  // The end of the paid period, a month after the clock the tests run at.
  const PERIOD_END = '2027-01-07T12:00:00Z'

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['Date'],
      now: new Date('2026-12-07T12:00:00Z'),
    })
    authState.isSignedIn = true
    authState.token = 'alice-token'
    authState.reload.mockReset()
    signIn({ cloud: true })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  // Records the addresses the page is sent to instead of leaving it.
  function interceptNavigation() {
    const navigations: string[] = []
    const { origin, pathname, search, hash, href } = window.location
    vi.spyOn(window, 'location', 'get').mockReturnValue({
      origin,
      pathname,
      search,
      hash,
      get href() {
        return href
      },
      set href(url: string) {
        navigations.push(url)
      },
    } as Location)
    return navigations
  }

  // Keeps the test browser from following a link once the page's own click
  // handlers have run.
  function clickLink(link: HTMLElement) {
    link.addEventListener('click', (event) => event.preventDefault(), {
      once: true,
    })
    fireEvent.click(link)
  }

  it.each([
    { source: 'stripe', plan: 'chat', product_name: 'Tinfoil Chat' },
    { source: 'stripe', plan: 'chat', product_name: 'Tinfoil Pro' },
    { source: 'stripe', plan: 'pro', product_name: 'Tinfoil Pro' },
    { source: 'stripe', plan: 'ultra', product_name: 'Tinfoil Ultra' },
    {
      source: 'stripe',
      plan: 'chat_subscription',
      product_name: 'Tinfoil Chat',
    },
    { source: undefined, plan: 'chat', product_name: 'Tinfoil Chat' },
    { source: 'google_play', plan: 'chat', product_name: 'Tinfoil Chat' },
  ])(
    'opens the Stripe billing portal of the chat subscription (source: $source, plan: $plan, product: $product_name)',
    async ({ source, plan, product_name }) => {
      authState.publicMetadata = {
        chat_subscription_status: 'active',
        chat_subscription_source: source,
      }
      const controlplane = vi.fn(
        async (_url: string, _init: RequestInit) =>
          new Response(
            JSON.stringify({
              subscriptions: [
                {
                  plan: 'token',
                  product_name: 'Tinfoil API',
                  manage_url: 'https://billing.stripe.com/p/session/api',
                },
                {
                  plan,
                  product_name,
                  manage_url: STRIPE_CHAT_PORTAL,
                },
              ],
            }),
          ),
      )
      vi.stubGlobal('fetch', controlplane)
      render(<Harness initialTab="account" isSignedIn isPremium />)
      const navigations = interceptNavigation()
      expect(
        screen.queryByRole('link', { name: /App Store|Google Play/ }),
      ).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: /Manage Billing/ }))

      await waitFor(() => expect(navigations).toEqual([STRIPE_CHAT_PORTAL]))
      expect(controlplane).toHaveBeenCalledExactlyOnceWith(
        `${API_BASE_URL}/api/billing/subscriptions`,
        { headers: { Authorization: 'Bearer alice-token' } },
      )
    },
  )

  it('checks for a new subscription when a free user returns from comparing plans', () => {
    render(<Harness initialTab="account" isSignedIn isPremium={false} />)
    expect(upgradeLink()).toHaveAttribute('href', PERSONAL_SUBSCRIPTIONS)
    expect(
      screen.getByRole('button', { name: 'Subscribe to Premium' }),
    ).toBeEnabled()
    clickLink(screen.getByRole('link', { name: /Compare Pro and Ultra/ }))
    expect(authState.reload).not.toHaveBeenCalled()
    fireEvent.focus(window)
    expect(authState.reload).toHaveBeenCalledOnce()
  })

  it('keeps a plan link through a cached cap and rechecks once on return', async () => {
    authState.publicMetadata = {
      chat_subscription_status: 'active',
      chat_subscription_source: 'stripe',
    }
    const access = new HarnessClient(
      'https://harness.example',
      async () => authState.token,
    )
    onTestFinished(() => access.dispose())
    access.onRateLimit = client.onRateLimit
    client.refreshUsage.mockImplementation(access.refreshUsage.bind(access))
    client.renewCredential.mockImplementation(
      access.renewCredential.bind(access),
    )
    const mint = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          {
            code: 'HOURLY_LIMIT_REACHED',
            resets_at: PERIOD_END,
            rate_limit: standardUsage,
          },
          { status: 429 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json({
          key: 'upgraded-token',
          expires_at: PERIOD_END,
          rate_limit: {
            ...standardUsage,
            plan: 'pro',
            plan_name: 'Tinfoil Pro',
          },
        }),
      )
    vi.stubGlobal('fetch', mint)
    await access.refreshUsage()
    expect(getView().rateLimit?.remaining).toBe(0)
    render(<Harness initialTab="account" isSignedIn isPremium />)

    await act(async () => fireEvent.focus(window))
    const link = screen.getByRole('link', { name: 'View plans' })
    expect(link).toHaveAttribute('href', PERSONAL_SUBSCRIPTIONS)
    clickLink(link)
    expect(mint).toHaveBeenCalledTimes(1)
    await act(async () => fireEvent.focus(window))
    expect(upgradeLink()).toHaveAccessibleName('Upgrade to Ultra')
    expect(screen.getAllByText('Tinfoil Pro')).not.toHaveLength(0)
    await act(async () => fireEvent.focus(window))
    expect(mint).toHaveBeenCalledTimes(2)
  })

  it('offers plans when a cached Pro balance is below zero', () => {
    authState.publicMetadata = {
      chat_subscription_status: 'active',
      chat_subscription_source: 'stripe',
    }
    const overLimit = { ...standardUsage, plan: 'pro', remaining: -1 }
    publish({ rateLimit: overLimit })
    render(<Harness initialTab="account" isSignedIn isPremium />)
    expect(upgradeLink()).toHaveAccessibleName('View plans')
  })

  it.each(['settings close', 'the account changes'])(
    'drops a pending plan check when %s',
    (change) => {
      const { unmount } = render(
        <Harness initialTab="account" isSignedIn isPremium={false} />,
      )
      clickLink(screen.getByRole('link', { name: /Compare Pro and Ultra/ }))
      if (change === 'settings close') {
        unmount()
      } else {
        act(() => {
          signIn({ userId: 'bob' })
        })
      }
      fireEvent.focus(window)
      expect(authState.reload).not.toHaveBeenCalled()
    },
  )

  it('shows a plan that changed outside this tab once the account tab is open', async () => {
    authState.publicMetadata = {
      chat_subscription_status: 'active',
      chat_subscription_source: 'stripe',
    }
    // The control plane attaches Max usage outside the harness protocol.
    const proUsage = {
      ...standardUsage,
      plan: 'pro',
      plan_name: 'Tinfoil Plus',
    }
    publish({ rateLimit: standardUsage })
    let answer = () => {}
    client.refreshUsage.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          answer = () => {
            publish({ rateLimit: proUsage })
            resolve()
          }
        }),
    )
    render(<Harness initialTab="account" isSignedIn isPremium />)
    expect(screen.getByText('Premium')).toBeInTheDocument()
    expect(upgradeLink()).not.toBeInTheDocument()

    act(() => answer())

    expect(screen.queryByText('Premium')).not.toBeInTheDocument()
    expect(screen.getAllByText('Tinfoil Plus')).not.toHaveLength(0)
    expect(upgradeLink()).toHaveAccessibleName('Upgrade to Ultra')
    expect(upgradeLink()).toHaveAttribute('href', PERSONAL_SUBSCRIPTIONS)

    const ultraUsage = {
      ...proUsage,
      plan: 'ultra',
      plan_name: 'Tinfoil Ultra',
      remaining: 0,
      windows: proUsage.windows.filter(({ id }) => id !== 'session'),
    }
    client.refreshUsage.mockImplementationOnce(async () => {
      publish({ rateLimit: ultraUsage })
    })
    clickLink(screen.getByRole('link', { name: 'Upgrade to Ultra' }))
    fireEvent.focus(window)
    expect(screen.getAllByText('Tinfoil Ultra')).not.toHaveLength(0)
    expect(upgradeLink()).not.toBeInTheDocument()
  })

  it('keeps standard Chat labeled Premium while displaying its usage windows', () => {
    authState.publicMetadata = {
      chat_subscription_status: 'active',
      chat_subscription_source: 'stripe',
    }
    const chatUsage = {
      kind: 'hourly' as const,
      plan: 'chat',
      plan_name: 'Tinfoil Chat',
      windows: [
        {
          id: 'session',
          window_hours: 3,
          used_percent: 20,
          resets_at: '2026-12-08T15:00:00Z',
          resets_in_full: true,
        },
        {
          id: 'day',
          window_hours: 24,
          used_percent: 10,
          resets_at: '2026-12-09T12:00:00Z',
          resets_in_full: true,
        },
        {
          id: 'month',
          used_percent: 3,
          resets_at: '2027-01-01T00:00:00Z',
          resets_in_full: true,
        },
      ],
    }
    render(<Harness initialTab="account" isSignedIn isPremium />)
    expect(upgradeLink()).not.toBeInTheDocument()
    act(() => publish({ rateLimit: chatUsage }))
    const link = upgradeLink()
    expect(link).toHaveAccessibleName(/Compare Pro and Ultra/)
    expect(link).toHaveAttribute('href', PERSONAL_SUBSCRIPTIONS)
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByText('Premium')).toBeInTheDocument()
    expect(screen.queryByText('Tinfoil Pro')).not.toBeInTheDocument()
    expect(
      screen.getByRole('progressbar', { name: '3 hours' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('progressbar', { name: 'Billing month' }),
    ).toBeInTheDocument()
  })

  it.each([
    {
      label: 'missing store metadata',
      store: undefined,
      heading: /App Store Billing/,
      otherHeading: /Google Play Billing/,
      description:
        'Billed through the App Store. Manage or cancel it from your Apple account.',
      url: 'https://apps.apple.com/account/subscriptions',
    },
    {
      label: 'explicit App Store metadata',
      store: 'app_store',
      heading: /App Store Billing/,
      otherHeading: /Google Play Billing/,
      description:
        'Billed through the App Store. Manage or cancel it from your Apple account.',
      url: 'https://apps.apple.com/account/subscriptions',
    },
    {
      label: 'Google Play metadata',
      store: 'play_store',
      heading: /Google Play Billing/,
      otherHeading: /App Store Billing/,
      description:
        'Billed through Google Play. Manage or cancel it from your Google account.',
      url: 'https://play.google.com/store/account/subscriptions?sku=sh.tinfoil.chat.premium&package=sh.tinfoil.chat',
    },
  ])(
    'sends a mobile subscriber to the right store to manage billing, without the Stripe lookup ($label)',
    async ({ store, heading, otherHeading, description, url }) => {
      authState.publicMetadata = {
        chat_subscription_status: 'active',
        chat_subscription_source: 'ios_revenuecat',
        ...(store ? { chat_subscription_store: store } : {}),
      }
      const controlplane = vi.fn()
      vi.stubGlobal('fetch', controlplane)
      render(<Harness initialTab="account" isSignedIn isPremium />)
      act(() => publish({ rateLimit: standardUsage }))
      expect(upgradeLink()).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: /Manage Billing/ }),
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole('link', { name: otherHeading }),
      ).not.toBeInTheDocument()
      const storeLink = screen.getByRole('link', { name: heading })
      expect(storeLink).toHaveAttribute('href', url)
      expect(storeLink).toHaveAttribute('target', '_blank')
      expect(storeLink).toHaveAttribute('rel', 'noopener noreferrer')
      expect(screen.getByText(description)).toBeInTheDocument()

      clickLink(storeLink)
      await act(async () => {})

      expect(controlplane).not.toHaveBeenCalled()
    },
  )

  it.each([
    { plan: 'granted by Tinfoil', source: 'backoffice', workspace: null },
    {
      plan: 'provided by an organization with a personal Stripe plan',
      source: 'stripe',
      workspace: { org: 'org_acme', name: 'Acme', userId: 'settings-user' },
    },
    {
      plan: 'provided by an organization',
      source: 'ios_revenuecat',
      workspace: { org: 'org_acme', name: 'Acme', userId: 'settings-user' },
    },
  ])('offers no billing for a plan $plan', ({ source, workspace }) => {
    authState.publicMetadata = {
      chat_subscription_status: 'active',
      chat_subscription_source: source,
    }
    enterWorkspace(workspace)
    render(<Harness initialTab="account" isSignedIn isPremium />)
    act(() => publish({ rateLimit: standardUsage }))
    expect(upgradeLink()).not.toBeInTheDocument()
    expect(screen.getByText('Premium')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Manage Billing/ }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: /App Store|Google Play/ }),
    ).not.toBeInTheDocument()
  })

  it.each([
    { source: 'stripe', status: 'active', webSubscription: false },
    { source: 'ios_revenuecat', status: 'active', webSubscription: true },
    { source: 'backoffice', status: 'canceled', webSubscription: false },
  ])(
    'shows when a $source plan ends once it stops renewing ($status)',
    ({ source, status, webSubscription }) => {
      const subscribeOnTheWeb = () =>
        screen.queryByRole('button', { name: /Subscribe on the web/ })
      authState.publicMetadata = {
        chat_subscription_status: 'active',
        chat_subscription_source: source,
      }
      const { rerender } = render(
        <Harness initialTab="account" isSignedIn isPremium />,
      )
      expect(screen.getByText('Active')).toBeInTheDocument()
      expect(screen.queryByText(/^Ends /)).not.toBeInTheDocument()
      expect(subscribeOnTheWeb()).not.toBeInTheDocument()

      // Renewal is turned off; the plan stays active until the period ends.
      authState.publicMetadata = {
        chat_subscription_status: status,
        chat_subscription_source: source,
        chat_subscription_expires_at: PERIOD_END,
      }
      rerender(<Harness initialTab="account" isSignedIn isPremium />)

      expect(screen.getByText('Ends Jan 7, 2027')).toBeInTheDocument()
      expect(screen.queryByText('Active')).not.toBeInTheDocument()
      expect(Boolean(subscribeOnTheWeb())).toBe(webSubscription)
    },
  )

  it.each([
    {
      label: 'App Store (default)',
      store: undefined,
      storeLink: /App Store Billing/,
      otherStore: /Google Play/,
      copy: 'Your App Store subscription ends on Jan 7, 2027. Subscribing here starts web billing now.',
    },
    {
      label: 'Google Play',
      store: 'play_store',
      storeLink: /Google Play Billing/,
      otherStore: /App Store/,
      copy: 'Your Google Play subscription ends on Jan 7, 2027. Subscribing here starts web billing now.',
    },
  ])(
    'starts web checkout for a $label subscriber whose plan will not renew',
    async ({ store, storeLink, otherStore, copy }) => {
      const STRIPE_CHECKOUT = 'https://checkout.stripe.com/c/pay/cs_chat'
      authTokenManager.initialize(async () => 'alice-token')
      onTestFinished(() => authTokenManager.reset())
      authState.publicMetadata = {
        chat_subscription_status: 'active',
        chat_subscription_source: 'ios_revenuecat',
        ...(store ? { chat_subscription_store: store } : {}),
        chat_subscription_expires_at: PERIOD_END,
      }
      const controlplane = vi.fn(
        async (_url: string, _init: RequestInit) =>
          new Response(JSON.stringify({ url: STRIPE_CHECKOUT })),
      )
      vi.stubGlobal('fetch', controlplane)
      render(<Harness initialTab="account" isSignedIn isPremium />)
      const navigations = interceptNavigation()
      expect(screen.getByRole('link', { name: storeLink })).toBeInTheDocument()
      expect(screen.queryByText(otherStore)).not.toBeInTheDocument()
      expect(screen.getByText(copy)).toBeInTheDocument()

      fireEvent.click(
        screen.getByRole('button', { name: /Subscribe on the web/ }),
      )

      await waitFor(() => expect(navigations).toEqual([STRIPE_CHECKOUT]))
      expect(controlplane).toHaveBeenCalledExactlyOnceWith(
        `${API_BASE_URL}/api/billing/chat-checkout-link?returnUrl=http%3A%2F%2Flocalhost%3A3000`,
        { headers: { Authorization: 'Bearer alice-token' } },
      )
    },
  )

  it("keeps an organization's seat apart from the account's own App Store plan", () => {
    authState.publicMetadata = {
      chat_subscription_status: 'active',
      chat_subscription_source: 'ios_revenuecat',
      chat_subscription_expires_at: PERIOD_END,
    }
    enterWorkspace({ org: 'org_acme', name: 'Acme', userId: 'settings-user' })
    render(<Harness initialTab="account" isSignedIn isPremium />)

    expect(
      screen.getByText(
        'Plan provided by Acme. Seats are managed by its admins.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('Active')).toBeInTheDocument()
    expect(screen.queryByText(/^Ends /)).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Subscribe on the web/ }),
    ).not.toBeInTheDocument()
  })
})

describe('settings while the key is refused', () => {
  const EXPLANATION =
    'Unlock your encryption key in Cloud Sync to change these settings.'

  beforeEach(() => {
    authState.isSignedIn = true
    toasts.mockReset()
  })

  it('offers key recovery or a retry before starting an import', async () => {
    signIn({ cloud: true })
    act(() => publish({ keyReady: false, keyLocked: false, error: 'Offline' }))
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/profile/get') return { nickname: 'Alice' }
      throw new Error(`Unexpected ${path}`)
    })
    render(<Harness isSignedIn isPremium initialTab="data" />)
    fireEvent.click(screen.getByRole('button', { name: 'Import from ChatGPT' }))
    fireEvent.click(screen.getByRole('button', { name: 'Retry Cloud Sync' }))
    expect(
      await screen.findByRole('button', { name: 'Select File' }),
    ).toBeEnabled()
    act(() => publish({ keyReady: false, keyLocked: true }))
    expect(screen.queryByRole('button', { name: 'Select File' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Import chats' }))
    expect(
      screen.getByRole('checkbox', { name: 'Encrypted Cloud Sync' }),
    ).toBeChecked()
    expect(client.multipart).not.toHaveBeenCalled()
  })

  it('saves voice changes inline while the synced chat settings stay locked', () => {
    signIn({
      cloud: true,
      locked: true,
      session: { ...testSession, voiceCatalog: testVoiceCatalog },
    })
    keepVoiceChoice({
      model: testVoiceCatalog.model,
      voice: 'lake',
      speed: 1.35,
    })
    function App() {
      const voice = useVoiceMode({
        chatId: '',
        converse: async () => null,
        onError: vi.fn(),
      })
      return (
        <Harness
          isSignedIn
          isPremium
          voicePreferences={{
            selection: voice.selection!,
            onChange: voice.choose,
          }}
        />
      )
    }
    render(<App />)
    expect(screen.getByRole('button', { name: 'Dark' })).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: 'Web Search' })).toBeDisabled()
    expect(
      screen.queryByRole('region', { name: 'Voice conversations' }),
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: 'Chat Settings' })[0])
    expect(
      screen.getByRole('checkbox', { name: 'Press Enter for new line' }),
    ).toBeDisabled()
    const picker = within(
      screen.getByRole('region', { name: 'Voice conversations' }),
    )
    expect(picker.getByRole('radio', { name: /Lake/ })).toBeChecked()
    const language = picker.getByRole('combobox', { name: 'Voice language' })
    expect(language).toBeEnabled()
    fireEvent.change(language, {
      target: { value: 'French' },
    })
    expect(picker.getByRole('radio', { name: 'Ciel' })).toBeChecked()
    fireEvent.click(picker.getByRole('radio', { name: 'Soleil' }))
    expect(voiceChoice()).toEqual({
      model: testVoiceCatalog.model,
      voice: 'soleil',
      speed: 1.35,
    })
    const speed = picker.getByRole('slider', { name: 'Speaking speed' })
    expect(speed).toBeEnabled()
    fireEvent.change(speed, { target: { value: '0.95' } })
    expect(voiceChoice()).toEqual({
      model: testVoiceCatalog.model,
      voice: 'soleil',
      speed: 0.95,
    })
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })

  it('shows the settings it kept as unavailable and keeps Cloud Sync usable', () => {
    signIn({
      cloud: true,
      locked: true,
      profile: { pixelateSidebarChatTitlesEnabled: true, nickname: 'Sam' },
    })
    const onCloudSyncSetupClick = vi.fn()
    render(
      <Harness
        initialTab="general"
        isSignedIn
        isClient
        encryptionKey={`key_${'ab'.repeat(32)}`}
        onCloudSyncSetupClick={onCloudSyncSetupClick}
      />,
    )
    expect(screen.getByRole('button', { name: 'Dark' })).toBeDisabled()
    expect(screen.getByText(EXPLANATION)).toBeVisible()

    fireEvent.click(screen.getAllByRole('button', { name: 'Privacy' })[0])
    const redact = screen.getByRole('checkbox', {
      name: 'Redact sidebar chat titles',
    })
    expect(redact).toBeChecked()
    expect(redact).toBeDisabled()
    expect(screen.getByText(EXPLANATION)).toBeVisible()

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Personalization' })[0],
    )
    expect(screen.getByPlaceholderText('Nickname')).toHaveValue('Sam')
    expect(screen.getByPlaceholderText('Nickname')).toBeDisabled()
    expect(screen.getByText(EXPLANATION)).toBeVisible()

    fireEvent.click(
      screen.getAllByRole('button', {
        name: 'Cloud Sync (needs attention)',
      })[0],
    )
    expect(screen.queryByText(EXPLANATION)).not.toBeInTheDocument()
    expect(
      screen.getByRole('checkbox', { name: 'Encrypted Cloud Sync' }),
    ).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Recover Key' }))
    expect(onCloudSyncSetupClick).toHaveBeenCalledOnce()
  })

  it('keeps unsaved personalization from saving once the key is refused', () => {
    signIn({
      cloud: true,
      profile: { nickname: 'Sam', isUsingPersonalization: true },
    })
    render(
      <Harness
        initialTab="personalization"
        isSignedIn
        isClient
        encryptionKey={`key_${'ab'.repeat(32)}`}
      />,
    )
    fireEvent.change(screen.getByPlaceholderText('Nickname'), {
      target: { value: 'Samantha' },
    })
    const saves = screen.getAllByRole('button', { name: 'Save' })
    expect(saves).not.toHaveLength(0)
    for (const save of saves) expect(save).toBeEnabled()

    act(() => publish({ keyReady: false, keyLocked: true }))

    for (const save of screen.getAllByRole('button', { name: 'Save' }))
      expect(save).toBeDisabled()
    expect(screen.getByText(EXPLANATION)).toBeVisible()
  })
})

it('keeps custom chat settings selectable and saves a numeric page limit', async () => {
  authState.isSignedIn = false
  const profile = { language: 'Swiss German', webFetchMaxChars: 12500 }
  localStorage.setItem(USER_PREFS_LOCAL_PROFILE, JSON.stringify(profile))
  publish({
    profile,
    session: {
      ...testSession,
      features: { ...testSession.features, webFetchMaxChars: true },
    },
  })
  render(<Harness initialTab="chat" isClient />)
  fireEvent.click(
    screen.getByRole('button', { name: 'Response language: Swiss German' }),
  )
  const language = await screen.findByRole('listbox')
  expect(screen.getByRole('option', { selected: true })).toHaveTextContent(
    'Swiss German',
  )
  fireEvent.keyDown(language, { key: 'Escape' })
  expect(screen.queryByRole('listbox')).toBeNull()
  fireEvent.click(screen.getAllByRole('button', { name: 'General' })[0])
  const limit = screen.getByRole('button', { name: /Page truncation limit:/ })
  const pii = screen.getByRole('checkbox', { name: 'Automatic PII Blocking' })
  expect(
    limit.compareDocumentPosition(pii) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
  fireEvent.click(limit)
  expect(
    await screen.findByRole('option', { selected: true }),
  ).toHaveTextContent(`${profile.webFetchMaxChars.toLocaleString()} characters`)
  fireEvent.click(await screen.findByRole('option', { name: 'No limit' }))
  await waitFor(() => expect(getView().profile.webFetchMaxChars).toBe(-1))
  expect(getView().profile.language).toBe('Swiss German')
})

describe('settings prompts', () => {
  beforeEach(() => {
    authState.isSignedIn = false
  })

  it('chooses the prompt new chats start with', async () => {
    const profile = {
      customPromptPresets: [
        {
          id: 'user:quiet',
          name: 'Quiet',
          description: '',
          systemPrompt: 'Be brief.',
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    }
    localStorage.setItem(
      'tinfoil-user-prefs-local-profile',
      JSON.stringify(profile),
    )
    publish({
      session: {
        ...testSession,
        presets: [
          {
            id: 'builtin:tutor',
            name: 'Tutor',
            description: 'Teaches',
            systemPrompt: 'Teach.',
            icon: 'book',
            builtIn: true,
          },
        ],
      },
      profile,
    })
    render(<Harness initialTab="prompts" />)

    const picker = screen.getByRole('button', {
      name: 'Default prompt for new chats: Tinfoil default',
    })
    fireEvent.click(picker)
    fireEvent.click(await screen.findByRole('option', { name: 'Quiet' }))

    await waitFor(() =>
      expect(getView().profile.defaultPromptPresetId).toBe('user:quiet'),
    )
    expect(picker).toHaveTextContent('Quiet')
    fireEvent.keyDown(picker, { key: 'Enter' })
    const list = await screen.findByRole('listbox')
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent(
      'Quiet',
    )
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    await waitFor(() =>
      expect(list).toHaveAttribute(
        'aria-activedescendant',
        screen.getByRole('option', { name: 'Tutor' }).id,
      ),
    )
    fireEvent.keyDown(list, { key: 'Enter' })
    await waitFor(() =>
      expect(getView().profile.defaultPromptPresetId).toBe('builtin:tutor'),
    )
    fireEvent.click(picker)
    fireEvent.click(
      await screen.findByRole('option', { name: 'Tinfoil default' }),
    )
    await waitFor(() =>
      expect(getView().profile.defaultPromptPresetId).toBe(''),
    )
  })
})

describe('settings personalization', () => {
  beforeEach(() => {
    authState.isSignedIn = false
  })

  it('keeps unsaved edits when personalization is turned off and on', async () => {
    const profile = { nickname: 'Sam', isUsingPersonalization: true }
    localStorage.setItem(USER_PREFS_LOCAL_PROFILE, JSON.stringify(profile))
    publish({ profile })
    render(<Harness initialTab="personalization" isClient />)
    fireEvent.change(screen.getByPlaceholderText('Nickname'), {
      target: { value: 'Samantha' },
    })
    const toggle = screen.getByRole('checkbox', {
      name: 'Personalize responses',
    })

    fireEvent.click(toggle)
    await waitFor(() =>
      expect(getView().profile.isUsingPersonalization).toBe(false),
    )
    fireEvent.click(toggle)
    await waitFor(() =>
      expect(getView().profile.isUsingPersonalization).toBe(true),
    )

    expect(getView().profile.nickname).toBe('Sam')
    expect(screen.getByPlaceholderText('Nickname')).toHaveValue('Samantha')
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0])
    await waitFor(() => expect(getView().profile.nickname).toBe('Samantha'))
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    expect(screen.getByPlaceholderText('Nickname')).toHaveValue('Samantha')
  })

  it('keeps unsaved edits when settings close and reopen', () => {
    const profile = { nickname: 'Sam', isUsingPersonalization: true }
    localStorage.setItem(USER_PREFS_LOCAL_PROFILE, JSON.stringify(profile))
    publish({ profile })
    const { rerender } = render(
      <Harness initialTab="personalization" isClient />,
    )
    fireEvent.change(screen.getByPlaceholderText('Nickname'), {
      target: { value: 'Samantha' },
    })

    rerender(<Harness initialTab="personalization" isClient isOpen={false} />)
    expect(screen.queryByPlaceholderText('Nickname')).toBeNull()
    rerender(<Harness initialTab="personalization" isClient />)

    expect(screen.getByPlaceholderText('Nickname')).toHaveValue('Samantha')
    expect(screen.getAllByRole('button', { name: 'Save' })).not.toHaveLength(0)
    expect(getView().profile.nickname).toBe('Sam')
  })

  it.each([
    {
      action: 'saved details',
      act: () => {
        fireEvent.change(screen.getByPlaceholderText('Nickname'), {
          target: { value: 'Samantha' },
        })
        fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0])
      },
    },
    {
      action: 'turning personalization off',
      act: () =>
        fireEvent.click(
          screen.getByRole('checkbox', { name: 'Personalize responses' }),
        ),
    },
  ])('says when the chat service refuses $action', async ({ act }) => {
    const saved = { nickname: 'Sam', isUsingPersonalization: true }
    signIn({ cloud: true, profile: saved })
    toasts.mockReset()
    client.post.mockImplementation(async (path: string) => {
      if (path !== '/v1/profile/update')
        throw new Error(`Unexpected harness request: ${path}`)
      throw new HarnessError(
        {
          code: 'UPSTREAM_REFUSED',
          message: 'Storage unavailable',
          action: 'retry',
        },
        502,
      )
    })
    render(<Harness initialTab="personalization" isClient />)

    act()

    await waitFor(() =>
      expect(toasts).toHaveBeenCalledExactlyOnceWith({
        title: 'Failed to save settings',
        description: 'Please try again.',
        variant: 'destructive',
      }),
    )
    expect(getView().profile).toEqual(saved)
    expect(getView().error).toBeUndefined()
  })

  it('keeps an edit made while a save is in flight', async () => {
    const saved = { nickname: 'Sam', isUsingPersonalization: true }
    signIn({ cloud: true, profile: saved })
    let finish!: () => void
    client.post.mockImplementation(async (path: string, input) => {
      if (path !== '/v1/profile/update')
        throw new Error(`Unexpected harness request: ${path}`)
      const { patch } = input as { patch: object }
      return new Promise((resolve) => {
        finish = () => resolve({ ...saved, ...patch })
      })
    })
    render(<Harness initialTab="personalization" isClient />)
    fireEvent.change(screen.getByPlaceholderText('Nickname'), {
      target: { value: 'Samantha' },
    })
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0])
    await waitFor(() => expect(finish).toBeDefined())
    fireEvent.change(screen.getByPlaceholderText('Your occupation'), {
      target: { value: 'Engineer' },
    })

    await act(async () => finish())

    expect(client.post).toHaveBeenCalledExactlyOnceWith(
      '/v1/profile/update',
      {
        key: KEY,
        patch: {
          nickname: 'Samantha',
          profession: '',
          traits: [],
          additionalContext: '',
          isUsingPersonalization: true,
        },
      },
      expect.any(AbortSignal),
    )
    expect(getView().profile.nickname).toBe('Samantha')
    expect(screen.getByPlaceholderText('Nickname')).toHaveValue('Samantha')
    expect(screen.getByPlaceholderText('Your occupation')).toHaveValue(
      'Engineer',
    )
    expect(screen.getAllByRole('button', { name: 'Save' })).not.toHaveLength(0)
  })
})

describe('settings imports', () => {
  beforeEach(() => {
    authState.isSignedIn = true
    toasts.mockReset()
    signIn({ cloud: true })
  })

  const exportFile = (name: string, size: number) =>
    new File([new Uint8Array(size)], name, { type: 'application/json' })
  // The chat service's answer to an import that started a cloud job.
  const jobStarted = (jobId: string) =>
    new Response(`${JSON.stringify({ done: { jobId, warnings: [] } })}\n`)

  it('imports the files of a split export one after another from a reviewed list', async () => {
    const client = harnessAPI().client
    const uploaded: string[] = []
    vi.mocked(client.multipart).mockImplementation(async (_path, form) => {
      uploaded.push((form.get('file') as File).name)
      return jobStarted(`job-${uploaded.length}`)
    })
    const statuses: Record<string, object> = {
      'job-1': { status: 'completed', imported: 3, failed: 0, total: 3 },
      'job-2': { status: 'running', imported: 0, failed: 0, total: 0 },
    }
    vi.mocked(client.post).mockImplementation(async (path, input) => {
      if (path === '/v1/import/status')
        return statuses[(input as { jobId: string }).jobId]
      if (path === '/v1/projects/list')
        return { projects: [], nextCursor: null }
      throw new Error(`Unexpected request: ${path}`)
    })
    const onChatsUpdated = vi.fn()
    render(
      <Harness
        initialTab="data"
        isSignedIn
        isPremium
        onChatsUpdated={onChatsUpdated}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Import from ChatGPT' }))
    const picker = document.querySelector<HTMLInputElement>(
      'input[type="file"][multiple][accept=".json,.zip"]',
    )!
    fireEvent.change(picker, {
      target: {
        files: [
          exportFile('conversations-000.json', 2048),
          exportFile('user.json', 10),
        ],
      },
    })
    fireEvent.change(picker, {
      target: { files: [exportFile('conversations-001.json', 1024)] },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Remove user.json' }))
    expect(
      screen
        .getAllByText(/^conversations-00\d\.json$/)
        .map((n) => n.textContent),
    ).toEqual(['conversations-000.json', 'conversations-001.json'])
    expect(uploaded).toEqual([])

    fireEvent.click(
      screen.getByRole('button', { name: 'Import conversations' }),
    )

    expect(await screen.findByText('Import in progress')).toBeInTheDocument()
    expect(uploaded).toEqual([
      'conversations-000.json',
      'conversations-001.json',
    ])
    expect(screen.getByText('3 chats imported')).toBeInTheDocument()
    expect(toasts).toHaveBeenCalledWith({
      title: 'Import started',
      description:
        "Your ChatGPT export is being imported securely. We'll email you when it's done.",
    })
    expect(onChatsUpdated).toHaveBeenCalled()
  })

  it('names the file that failed and the files never started', async () => {
    const client = harnessAPI().client
    vi.mocked(client.multipart).mockImplementation(async () =>
      jobStarted('job-1'),
    )
    vi.mocked(client.post).mockImplementation(async (path) => {
      if (path === '/v1/import/status')
        return {
          status: 'failed',
          imported: 0,
          failed: 0,
          total: 0,
          failureReason: 'invalid_archive',
          failureDetail: 'unexpected_json',
        }
      if (path === '/v1/projects/list')
        return { projects: [], nextCursor: null }
      throw new Error(`Unexpected request: ${path}`)
    })
    render(<Harness initialTab="data" isSignedIn isPremium />)
    fireEvent.click(screen.getByRole('button', { name: 'Import from ChatGPT' }))
    fireEvent.change(
      document.querySelector(
        'input[type="file"][multiple][accept=".json,.zip"]',
      )!,
      {
        target: {
          files: [
            exportFile('user.json', 10),
            exportFile('conversations-000.json', 10),
          ],
        },
      },
    )

    fireEvent.click(
      screen.getByRole('button', { name: 'Import conversations' }),
    )

    expect(await screen.findByText('Import failed')).toBeInTheDocument()
    expect(
      screen.getByText(
        'user.json: This file is from the export but does not contain conversations. Select the conversations JSON files, such as conversations.json or conversations-000.json, not files like user.json.',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText('1 remaining file was not imported.'),
    ).toBeInTheDocument()
    expect(client.multipart).toHaveBeenCalledOnce()
  })
})

describe('the Plugins tab', () => {
  const offering = {
    ...testSession,
    features: { ...testSession.features, connectors: true },
  }

  beforeEach(() => {
    authState.isSignedIn = true
  })

  // Opens settings on the Connectors tab while the session still loads, as
  // a sign-in that took the whole tab returns to it.
  function openWhileLoading() {
    signIn({ cloud: true, session: offering })
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/connectors/list') return { connectors: [] }
      throw new Error(`Unexpected harness request: ${path}`)
    })
    publish({ session: undefined })
    render(<Harness initialTab="plugins" isSignedIn />)
  }

  it('stays open while the session loads, and shows once it offers connectors', async () => {
    openWhileLoading()
    expect(
      screen.queryByRole('button', { name: 'Sign out' }),
    ).not.toBeInTheDocument()

    act(() => publish({ session: offering }))

    expect(
      await screen.findByRole('heading', { name: 'Your plugins' }),
    ).toBeInTheDocument()
  })

  it('falls back to Account once the session does not offer connectors', () => {
    openWhileLoading()

    act(() => publish({ session: testSession }))

    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
  })

  it('falls back to Account when the session cannot load', () => {
    openWhileLoading()

    act(() => publish({ error: 'The chat service is unreachable' }))

    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
  })
})
