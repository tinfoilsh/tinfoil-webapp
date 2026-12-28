import { CONSTANTS } from '@/components/chat/constants'
import { SidebarAccountMenu } from '@/components/chat/sidebar-account-menu'
import { PRIVACY_POLICY_URL, TERMS_URL } from '@/constants/external-links'
import {
  AUTH_ACTIVE_USER_ID,
  USER_ENCRYPTION_KEY,
  WORKSPACE_LAST_USED,
  WORKSPACE_SELECTED,
} from '@/constants/storage-keys'
import { authTokenManager } from '@/services/auth'
import { publish } from '@/services/harness/runtime'
import { enterWorkspace } from '@/services/workspaces'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const DEFAULT_AS_PATH = '/c/chat-1?view=compact#bottom'
let userState: { user: unknown } = { user: null }
let routerAsPath = DEFAULT_AS_PATH

vi.mock('next/router', () => ({
  useRouter: () => ({ asPath: routerAsPath }),
}))

vi.mock('@clerk/react', () => ({
  useUser: () => userState,
}))

vi.mock('@/components/user-avatar', () => ({
  UserAvatar: () => <span data-testid="avatar" />,
}))

function stubMatchMedia(matches: boolean) {
  vi.stubGlobal('matchMedia', () => ({
    matches,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

function renderMenu(
  overrides: Partial<Parameters<typeof SidebarAccountMenu>[0]> = {},
) {
  const onOpenSettings = vi.fn()
  const onReportBug = vi.fn()
  render(
    <SidebarAccountMenu
      isSidebarOpen
      isSignedIn
      isPremium={false}
      isDarkMode={false}
      syncNeedsAttention={false}
      onOpenSettings={onOpenSettings}
      onReportBug={onReportBug}
      {...overrides}
    />,
  )
  return { onOpenSettings, onReportBug }
}

describe('SidebarAccountMenu', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })
  beforeEach(() => {
    routerAsPath = DEFAULT_AS_PATH
    userState = {
      user: {
        firstName: 'Ada',
        emailAddresses: [{ emailAddress: 'ada@example.com' }],
      },
    }
    // jsdom has no matchMedia; treat the test environment as a touch device
    // so hover never opens the menu and clicks drive everything.
    stubMatchMedia(false)
  })

  it('shows the first name and opens settings from the menu', () => {
    const { onOpenSettings } = renderMenu()

    const trigger = screen.getByRole('button', { name: /Ada/ })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()

    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')

    fireEvent.click(screen.getByRole('menuitem', { name: 'Settings' }))
    expect(onOpenSettings).toHaveBeenCalledWith('general')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()

    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Account' }))
    expect(onOpenSettings).toHaveBeenLastCalledWith('account')
  })

  it('opens settings on Cloud Sync while the cloud key needs attention', () => {
    const { onOpenSettings } = renderMenu({ syncNeedsAttention: true })

    const trigger = screen.getByRole('button', { name: /Ada/ })
    expect(trigger).toHaveAccessibleDescription('Cloud sync needs attention')
    fireEvent.click(trigger)
    const settings = screen.getByRole('menuitem', { name: 'Settings' })
    expect(settings).toHaveAccessibleDescription('Cloud sync needs attention')
    fireEvent.click(settings)
    expect(onOpenSettings).toHaveBeenCalledWith('cloud-sync')
  })

  it('reveals help links and the bug report action in a submenu', () => {
    const { onReportBug } = renderMenu()

    fireEvent.click(screen.getByRole('button', { name: /Ada/ }))
    expect(screen.queryByRole('menu', { name: 'Help' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('menuitem', { name: 'Help' }))
    const help = screen.getByRole('menu', { name: 'Help' })
    expect(help).toBeInTheDocument()
    expect(
      screen.getByRole('menuitem', { name: /Terms of Service/ }),
    ).toHaveAttribute('href', TERMS_URL)
    expect(
      screen.getByRole('menuitem', { name: /Privacy Policy/ }),
    ).toHaveAttribute('href', PRIVACY_POLICY_URL)

    fireEvent.click(screen.getByRole('menuitem', { name: 'Report a bug' }))
    expect(onReportBug).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('removes both menus when the parent sidebar closes and does not reopen them automatically', () => {
    const props = {
      isSignedIn: true,
      isPremium: false,
      isDarkMode: false,
      syncNeedsAttention: false,
      onOpenSettings: vi.fn(),
      onReportBug: vi.fn(),
    }
    const { rerender } = render(<SidebarAccountMenu {...props} isSidebarOpen />)
    fireEvent.click(screen.getByRole('button', { name: 'Ada' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Help' }))
    expect(screen.getAllByRole('menu')).toHaveLength(2)
    rerender(<SidebarAccountMenu {...props} isSidebarOpen={false} />)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    rerender(<SidebarAccountMenu {...props} isSidebarOpen />)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ada' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })

  it('uses distinct trigger IDs for multiple instances', () => {
    renderMenu()
    renderMenu()
    const triggers = screen.getAllByRole('button', { name: 'Ada' })
    expect(triggers[0].id).not.toBe(triggers[1].id)
    fireEvent.click(triggers[0])
    expect(screen.getByRole('menu')).toHaveAttribute(
      'aria-labelledby',
      triggers[0].id,
    )
  })

  it('activates the sign-in menu link with Space', () => {
    userState = { user: null }
    const { onOpenSettings } = renderMenu({ isSignedIn: false })
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }))
    const signIn = screen.getByRole('menuitem', { name: 'Sign in' })
    const click = vi.fn((event: Event) => event.preventDefault())
    window.addEventListener('click', click, { once: true })
    fireEvent.keyDown(signIn, { key: ' ' })
    expect(click).toHaveBeenCalledTimes(1)
    expect(onOpenSettings).not.toHaveBeenCalled()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('links directly to sign in with the return URL instead of opening account settings', () => {
    userState = { user: null }
    routerAsPath = '/newchat?q=private+prompt&view=compact#send=c2VjcmV0'
    const { onOpenSettings } = renderMenu({ isSignedIn: false })
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }))
    const signIn = screen.getByRole('menuitem', { name: 'Sign in' })
    expect(signIn.tagName).toBe('A')
    expect(signIn).toHaveAttribute(
      'href',
      '/signin?redirect_url=%2Fnewchat%3Fview%3Dcompact',
    )
    window.addEventListener('click', (event) => event.preventDefault(), {
      once: true,
    })
    fireEvent.click(signIn)
    expect(onOpenSettings).not.toHaveBeenCalled()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it("shows a subscriber's token usage above the menu items", () => {
    act(() =>
      publish({
        rateLimit: {
          kind: 'hourly',
          windowHours: 5,
          inputTokens: { max: 2_000_000, used: 500_000, remaining: 1_500_000 },
          outputTokens: { max: 100_000, used: 1_000, remaining: 99_000 },
        },
      }),
    )
    renderMenu({ isPremium: true })
    fireEvent.click(screen.getByRole('button', { name: 'Ada' }))
    expect(screen.getByText('5-hour usage')).toBeInTheDocument()
    expect(screen.getByText('500K / 2M')).toBeInTheDocument()
    cleanup()

    for (const overrides of [{ isPremium: false }, { isSignedIn: false }]) {
      renderMenu({ isPremium: true, ...overrides })
      fireEvent.click(screen.getByRole('button', { name: /Ada|Menu/ }))
      expect(screen.getByRole('menu')).toBeInTheDocument()
      expect(screen.queryByText('5-hour usage')).not.toBeInTheDocument()
      cleanup()
    }
  })

  it('closes on Escape and on outside clicks', () => {
    renderMenu()

    const trigger = screen.getByRole('button', { name: /Ada/ })
    fireEvent.click(trigger)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()

    fireEvent.click(trigger)
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('focuses and wraps menu items with the keyboard and navigates the Help submenu', () => {
    renderMenu()
    const trigger = screen.getByRole('button', { name: 'Ada' })
    trigger.focus()
    fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    const account = screen.getByRole('menuitem', { name: 'Account' })
    const help = screen.getByRole('menuitem', { name: 'Help' })
    expect(account).toHaveFocus()
    fireEvent.keyDown(account, { key: 'ArrowUp' })
    expect(help).toHaveFocus()
    fireEvent.keyDown(help, { key: 'Home' })
    expect(account).toHaveFocus()
    fireEvent.keyDown(account, { key: 'End' })
    expect(help).toHaveFocus()
    fireEvent.keyDown(help, { key: 'ArrowRight' })
    const terms = screen.getByRole('menuitem', { name: 'Terms of Service' })
    expect(terms).toHaveFocus()
    fireEvent.keyDown(terms, { key: 'ArrowDown' })
    const privacy = screen.getByRole('menuitem', { name: 'Privacy Policy' })
    expect(privacy).toHaveFocus()
    fireEvent.keyDown(privacy, { key: 'Escape' })
    expect(help).toHaveFocus()
    expect(screen.queryByRole('menu', { name: 'Help' })).not.toBeInTheDocument()
    expect(screen.getByRole('menu')).toBeInTheDocument()
    fireEvent.keyDown(help, { key: 'Escape' })
    expect(trigger).toHaveFocus()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('moves up through the actions and lets Tab leave the menu', () => {
    renderMenu()
    const trigger = screen.getByRole('button', { name: 'Ada' })
    fireEvent.keyDown(trigger, { key: 'ArrowUp' })
    const help = screen.getByRole('menuitem', { name: 'Help' })
    expect(help).toHaveFocus()
    fireEvent.keyDown(help, { key: 'ArrowUp' })
    const settings = screen.getByRole('menuitem', { name: 'Settings' })
    expect(settings).toHaveFocus()
    expect(fireEvent.keyDown(settings, { key: 'Tab' })).toBe(true)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })

  describe('desktop pointer interactions', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      stubMatchMedia(true)
    })

    function openWithMouse() {
      renderMenu()
      const trigger = screen.getByRole('button', { name: /Ada/ })
      fireEvent.pointerOver(trigger, { pointerType: 'mouse' })
      const panel = screen.getByRole('menu', { name: /Ada/ })
      const help = screen.getByRole('menuitem', { name: 'Help' })
      vi.spyOn(trigger.parentElement!, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(16, 600, 256, 40),
      )
      vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(16, 300, 256, 292),
      )
      fireEvent.pointerOut(trigger, {
        relatedTarget: help,
        pointerType: 'mouse',
      })
      fireEvent.pointerOver(help, {
        relatedTarget: trigger,
        pointerType: 'mouse',
      })
      const flyout = screen.getByRole('menu', { name: 'Help' })
      vi.spyOn(flyout, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(280, 460, 224, 132),
      )
      return { trigger, panel, help, flyout }
    }

    function waitForCloseGrace() {
      act(() => {
        vi.advanceTimersByTime(CONSTANTS.SIDEBAR_MENU_HOVER_CLOSE_DELAY_MS + 1)
      })
    }

    it('does not toggle a hover-opened menu closed when the mouse clicks its trigger', () => {
      const { trigger, panel } = openWithMouse()
      fireEvent.pointerDown(trigger, { pointerType: 'mouse' })
      fireEvent.click(trigger, { detail: 1 })
      expect(trigger).toHaveAttribute('aria-expanded', 'true')
      expect(screen.getByRole('menu', { name: /Ada/ })).toBe(panel)
    })

    it('keeps Help open when clicking its already hovered trigger', () => {
      const { help, flyout } = openWithMouse()
      fireEvent.pointerDown(help, { pointerType: 'mouse' })
      fireEvent.click(help, { detail: 1 })
      expect(help).toHaveAttribute('aria-expanded', 'true')
      expect(screen.getByRole('menu', { name: 'Help' })).toBe(flyout)
    })

    it('changes the Help highlight without retaining faded flyouts during repeated row switches', () => {
      const { help, panel } = openWithMouse()
      const settings = screen.getByRole('menuitem', { name: 'Settings' })
      for (const _pass of ['first switch', 'repeat switch']) {
        const flyout = screen.getByRole('menu', { name: 'Help' })
        fireEvent.pointerOut(help, {
          relatedTarget: settings,
          pointerType: 'mouse',
        })
        fireEvent.pointerOver(settings, {
          relatedTarget: help,
          pointerType: 'mouse',
        })
        expect(help).toHaveAttribute('aria-expanded', 'false')
        expect(flyout).not.toBeInTheDocument()
        expect(
          screen.queryByRole('menu', { name: 'Help' }),
        ).not.toBeInTheDocument()
        fireEvent.pointerOut(settings, {
          relatedTarget: help,
          pointerType: 'mouse',
        })
        fireEvent.pointerOver(help, {
          relatedTarget: settings,
          pointerType: 'mouse',
        })
        expect(screen.getAllByRole('menu', { name: 'Help' })).toHaveLength(1)
        expect(screen.getByRole('menu', { name: /Ada/ })).toBe(panel)
      }
    })

    it('keeps the same panels mounted across the gap, flyout contents, and tolerance margin', () => {
      const { help, panel, flyout } = openWithMouse()
      const privacy = screen.getByRole('menuitem', { name: /Privacy Policy/ })
      fireEvent.pointerOut(help, {
        relatedTarget: privacy,
        pointerType: 'mouse',
      })
      fireEvent.pointerOver(privacy, {
        relatedTarget: help,
        pointerType: 'mouse',
      })
      const path = [
        { target: document.body, x: 276, y: 560 },
        { target: privacy.querySelector('svg')!, x: 310, y: 510 },
        {
          target: document.body,
          x: 504 + CONSTANTS.SIDEBAR_MENU_HOVER_TOLERANCE_PX - 1,
          y: 510,
        },
      ]
      for (const { target, x, y } of path) {
        fireEvent.pointerMove(target, {
          clientX: x,
          clientY: y,
          pointerType: 'mouse',
        })
        waitForCloseGrace()
        expect(screen.getByRole('menu', { name: /Ada/ })).toBe(panel)
        expect(screen.getByRole('menu', { name: 'Help' })).toBe(flyout)
      }
    })

    it('cancels a pending close when the pointer returns and closes after a real departure', () => {
      const { panel } = openWithMouse()
      fireEvent.pointerMove(document.body, {
        clientX: 900,
        clientY: 200,
        pointerType: 'mouse',
      })
      act(() => {
        vi.advanceTimersByTime(CONSTANTS.SIDEBAR_MENU_HOVER_CLOSE_DELAY_MS - 1)
      })
      fireEvent.pointerMove(panel, {
        clientX: 100,
        clientY: 400,
        pointerType: 'mouse',
      })
      waitForCloseGrace()
      expect(panel).toBeInTheDocument()
      fireEvent.pointerMove(document.body, {
        clientX: 900,
        clientY: 200,
        pointerType: 'mouse',
      })
      waitForCloseGrace()
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    })

    it('does not interpret touch movement as mouse hover on a hybrid device', () => {
      renderMenu()
      const trigger = screen.getByRole('button', { name: /Ada/ })
      fireEvent.pointerOver(trigger, { pointerType: 'touch' })
      expect(trigger).toHaveAttribute('aria-expanded', 'false')
      fireEvent.pointerDown(trigger, { pointerType: 'touch' })
      fireEvent.click(trigger, { detail: 1 })
      expect(trigger).toHaveAttribute('aria-expanded', 'true')
      fireEvent.pointerMove(document.body, {
        clientX: 900,
        clientY: 200,
        pointerType: 'touch',
      })
      waitForCloseGrace()
      expect(trigger).toHaveAttribute('aria-expanded', 'true')
      fireEvent.pointerDown(trigger, { pointerType: 'touch' })
      fireEvent.click(trigger, { detail: 1 })
      expect(trigger).toHaveAttribute('aria-expanded', 'false')
    })
    it('shows the account menu on mouse hover of the collapsed rail Settings gear and opens Settings on click', () => {
      const onOpenSettings = vi.fn()
      const { rerender } = render(
        <SidebarAccountMenu
          variant="rail"
          isSidebarOpen={false}
          isSignedIn
          isPremium={false}
          isDarkMode={false}
          syncNeedsAttention={false}
          onOpenSettings={onOpenSettings}
          onReportBug={vi.fn()}
        />,
      )
      const trigger = screen.getByRole('button', { name: 'Settings' })
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()

      fireEvent.pointerOver(trigger, { pointerType: 'mouse' })
      expect(screen.getByRole('menu', { name: 'Settings' })).toBeInTheDocument()
      expect(
        screen.getByRole('menuitem', { name: 'Account' }),
      ).toBeInTheDocument()

      // Expanding the sidebar closes the rail menu.
      rerender(
        <SidebarAccountMenu
          variant="rail"
          isSidebarOpen
          isSignedIn
          isPremium={false}
          isDarkMode={false}
          syncNeedsAttention={false}
          onOpenSettings={onOpenSettings}
          onReportBug={vi.fn()}
        />,
      )
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()

      // Clicking the rail gear directly opens Settings.
      rerender(
        <SidebarAccountMenu
          variant="rail"
          isSidebarOpen={false}
          isSignedIn
          isPremium={false}
          isDarkMode={false}
          syncNeedsAttention={false}
          onOpenSettings={onOpenSettings}
          onReportBug={vi.fn()}
        />,
      )
      fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
      expect(onOpenSettings).toHaveBeenCalledOnce()
    })
  })
})

describe('the workspace switcher', () => {
  const ACME = { org: 'org_acme', name: 'Acme' }
  const PERSONAL_KEY = `key_${'a1'.repeat(32)}`
  const ACME_KEY = `key_${'b2'.repeat(32)}`
  let workspacesAnswer: unknown

  beforeEach(() => {
    userState = {
      user: {
        id: 'user_alice',
        firstName: 'Ada',
        emailAddresses: [{ emailAddress: 'ada@example.com' }],
      },
    }
    stubMatchMedia(false)
    authTokenManager.initialize(async () => 'clerk')
    workspacesAnswer = {
      workspaces: [
        { org_id: 'org_acme', name: 'Acme', slug: 'acme', active: true },
        { org_id: 'org_lapsed', name: 'Lapsed', slug: 'lapsed', active: false },
      ],
    }
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => Response.json(workspacesAnswer)),
    )
    vi.spyOn(window.location, 'assign').mockImplementation(() => {})
    localStorage.setItem(AUTH_ACTIVE_USER_ID, 'user_alice')
    localStorage.setItem(USER_ENCRYPTION_KEY, PERSONAL_KEY)
    localStorage.setItem(`${USER_ENCRYPTION_KEY}:${ACME.org}`, ACME_KEY)
  })
  afterEach(() => {
    cleanup()
    authTokenManager.reset()
  })

  const option = (name: string) =>
    screen.findByRole('menuitemradio', { name: new RegExp(`^${name}`) })

  it('opens another workspace without clearing the data of any', async () => {
    renderMenu()
    fireEvent.click(screen.getByRole('button', { name: /Ada/ }))

    expect(await option('Personal')).toHaveAttribute('aria-checked', 'true')
    expect(await option('Lapsed')).toBeDisabled()
    expect(await option('Lapsed')).toHaveTextContent('Seat inactive')
    fireEvent.click(await option('Acme'))

    expect(window.location.assign).toHaveBeenCalledExactlyOnceWith('/')
    const selection = JSON.stringify({ userId: 'user_alice', workspace: ACME })
    expect(sessionStorage.getItem(WORKSPACE_SELECTED)).toBe(selection)
    expect(localStorage.getItem(WORKSPACE_LAST_USED)).toBe(selection)
    expect(localStorage.getItem(USER_ENCRYPTION_KEY)).toBe(PERSONAL_KEY)
    expect(localStorage.getItem(`${USER_ENCRYPTION_KEY}:${ACME.org}`)).toBe(
      ACME_KEY,
    )
    expect(localStorage.getItem(AUTH_ACTIVE_USER_ID)).toBe('user_alice')
    expect(
      new Headers(vi.mocked(fetch).mock.calls[0][1]?.headers).get(
        'Authorization',
      ),
    ).toBe('Bearer clerk')
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toMatch(
      /\/api\/chat\/workspaces$/,
    )
  })

  it('stays in the open workspace, as does the tab on reload, when the device cannot record the switch', async () => {
    sessionStorage.setItem(
      WORKSPACE_SELECTED,
      JSON.stringify({ userId: 'user_alice', workspace: null }),
    )
    const setItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === WORKSPACE_LAST_USED)
        throw new DOMException('Storage is full', 'QuotaExceededError')
      setItem(key, value)
    })
    renderMenu()
    fireEvent.click(screen.getByRole('button', { name: /Ada/ }))
    fireEvent.click(await option('Acme'))

    expect(window.location.assign).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(WORKSPACE_SELECTED)).toBe(
      JSON.stringify({ userId: 'user_alice', workspace: null }),
    )
  })

  it('names the open organization workspace and goes back to the personal one', async () => {
    enterWorkspace({ ...ACME, userId: 'user_alice' })
    renderMenu()
    const trigger = screen.getByRole('button', { name: /Ada/ })
    expect(trigger).toHaveTextContent('Acme')
    fireEvent.click(trigger)

    expect(await option('Acme')).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(await option('Personal'))

    expect(sessionStorage.getItem(WORKSPACE_SELECTED)).toBe(
      JSON.stringify({ userId: 'user_alice', workspace: null }),
    )
    expect(localStorage.getItem(`${USER_ENCRYPTION_KEY}:${ACME.org}`)).toBe(
      ACME_KEY,
    )
  })

  it('does not offer a workspace whose id the chat service would refuse', async () => {
    workspacesAnswer = {
      workspaces: [
        { org_id: 'org_acme', name: 'Acme', slug: 'acme', active: true },
        { org_id: 'org_bad id', name: 'Bad', slug: 'bad', active: true },
      ],
    }
    renderMenu()
    fireEvent.click(screen.getByRole('button', { name: /Ada/ }))

    expect(await option('Acme')).toBeInTheDocument()
    expect(
      screen.queryByRole('menuitemradio', { name: /^Bad/ }),
    ).not.toBeInTheDocument()
  })

  it('loads the seats again when the window regains focus', async () => {
    workspacesAnswer = {
      workspaces: [
        { org_id: 'org_acme', name: 'Acme', slug: 'acme', active: true },
      ],
    }
    renderMenu()
    fireEvent.click(screen.getByRole('button', { name: /Ada/ }))
    expect(await option('Acme')).toHaveAttribute('aria-checked', 'false')
    expect(
      screen.queryByRole('menuitemradio', { name: /^Beta/ }),
    ).not.toBeInTheDocument()

    workspacesAnswer = {
      workspaces: [
        { org_id: 'org_acme', name: 'Acme', slug: 'acme', active: true },
        { org_id: 'org_beta', name: 'Beta', slug: 'beta', active: true },
      ],
    }
    fireEvent.focus(window)

    expect(await option('Beta')).toHaveAttribute('aria-checked', 'false')
  })
})
