import { ChatSidebar } from '@/components/chat/chat-sidebar'
import { DragProvider } from '@/components/chat/drag-context'
import type { Chat } from '@/components/chat/types'
import {
  SETTINGS_LOCAL_ONLY_MODE_ENABLED,
  UI_SIDEBAR_CHAT_HISTORY_EXPANDED,
  UI_SIDEBAR_FAVORITES_EXPANDED,
  UI_SIDEBAR_PROJECTS_EXPANDED,
} from '@/constants/storage-keys'
import type { Project } from '@/types/project'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState, type ComponentProps } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { signIn, testSession } from '../../harness-fixture'

vi.mock('@clerk/react', () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true }),
  useUser: () => ({ user: { id: 'sidebar-user' } }),
}))
vi.mock('next/router', () => ({
  useRouter: () => ({ asPath: '/' }),
}))
vi.mock('@/components/project/project-context', () => ({
  useProject: () => ({ activeProject: null, deleteProject: vi.fn() }),
}))
const garden: Project = {
  id: 'project-garden',
  name: 'Garden',
  description: '',
  systemInstructions: '',
  createdAt: '2026-05-01T08:00:00Z',
  updatedAt: '2026-05-01T08:00:00Z',
}
vi.mock('@/hooks/use-projects', () => ({
  useProjects: () => ({ projects: [garden], loading: false, refresh: vi.fn() }),
}))
vi.mock('@/hooks/use-upgrade-to-pro', () => ({
  useUpgradeToPro: () => ({ startUpgrade: vi.fn() }),
}))
vi.mock('@/components/chat/sidebar-account-menu', () => ({
  SidebarAccountMenu: () => null,
}))

const pinnedChat: Chat = {
  id: 'pinned-chat',
  title: 'Pinned conversation',
  messages: [],
  messageCount: 2,
  isMetadataOnly: true,
  createdAt: new Date('2026-05-01T10:00:00Z'),
  updatedAt: '2026-05-01T10:00:00Z',
  isLocalOnly: false,
}
const recentChat: Chat = {
  ...pinnedChat,
  id: 'recent-chat',
  title: 'Recent conversation',
  createdAt: new Date('2026-05-01T11:00:00Z'),
  updatedAt: '2026-05-01T11:00:00Z',
}

function Sidebar(props: Partial<ComponentProps<typeof ChatSidebar>>) {
  return (
    <DragProvider>
      <ChatSidebar
        isOpen
        setIsOpen={vi.fn()}
        chats={[recentChat, pinnedChat]}
        pinnedChatIds={[pinnedChat.id]}
        currentChatId=""
        currentChatIsBlank
        isDarkMode={false}
        pixelateSidebarChatTitles={false}
        createNewChat={vi.fn()}
        handleChatSelect={vi.fn()}
        updateChatTitle={vi.fn()}
        deleteChat={vi.fn()}
        onToggleFavorite={vi.fn()}
        onMoveChatToProject={vi.fn(async () => {})}
        isClient
        isPremium
        windowWidth={1440}
        {...props}
      />
    </DragProvider>
  )
}

// The sidebar as the page holds it, closed until something opens it.
function ClosedSidebar() {
  const [isOpen, setIsOpen] = useState(false)
  return <Sidebar isOpen={isOpen} setIsOpen={setIsOpen} />
}

// A drag's data, shared by the events of one drag as a browser shares it.
function dragData() {
  const data = new Map<string, string>()
  return {
    get types() {
      return [...data.keys()]
    },
    setData: (type: string, value: string) => void data.set(type, value),
    getData: (type: string) => data.get(type) ?? '',
  }
}

// The row a chat is dragged by; its link is never draggable itself.
const listItem = (title: string) =>
  screen
    .getByRole('link', { name: title })
    .parentElement!.closest('[draggable]')!

const section = (name: string) => screen.getByRole('button', { name })
const favoritesPanel = () =>
  within(document.getElementById('sidebar-favorites-panel')!)

// Each section's header says whether it is open, and an open section lists
// what it holds.
function expectOpen({
  favorites,
  projects,
  chats,
}: {
  favorites: boolean
  projects: boolean
  chats: boolean
}) {
  expect(section('Favorites')).toHaveAttribute(
    'aria-expanded',
    String(favorites),
  )
  expect(section('Projects')).toHaveAttribute('aria-expanded', String(projects))
  expect(section('Chats')).toHaveAttribute('aria-expanded', String(chats))
  if (favorites) {
    expect(
      favoritesPanel().getByRole('link', { name: pinnedChat.title }),
    ).toBeInTheDocument()
  }
  if (projects) {
    expect(
      screen.getByRole('link', { name: new RegExp(`^${garden.name}`) }),
    ).toBeInTheDocument()
  }
  if (chats) {
    expect(
      screen.getByRole('link', { name: recentChat.title }),
    ).toBeInTheDocument()
  }
}

beforeEach(() => {
  signIn({ cloud: true })
  localStorage.setItem(SETTINGS_LOCAL_ONLY_MODE_ENABLED, 'false')
})

it('opens Favorites and then Projects beside the open chat list', () => {
  render(<Sidebar />)
  expectOpen({ favorites: false, projects: false, chats: true })

  fireEvent.click(section('Favorites'))
  expectOpen({ favorites: true, projects: false, chats: true })

  fireEvent.click(section('Projects'))
  expectOpen({ favorites: true, projects: true, chats: true })
})

it('opens the chat list beside the Favorites and Projects left open', () => {
  sessionStorage.setItem(UI_SIDEBAR_FAVORITES_EXPANDED, 'true')
  sessionStorage.setItem(UI_SIDEBAR_PROJECTS_EXPANDED, 'true')
  sessionStorage.setItem(UI_SIDEBAR_CHAT_HISTORY_EXPANDED, 'false')
  render(<Sidebar />)
  expectOpen({ favorites: true, projects: true, chats: false })

  fireEvent.click(section('Chats'))
  expectOpen({ favorites: true, projects: true, chats: true })
})

it('restores Projects and Chats open together', () => {
  sessionStorage.setItem(UI_SIDEBAR_PROJECTS_EXPANDED, 'true')
  sessionStorage.setItem(UI_SIDEBAR_CHAT_HISTORY_EXPANDED, 'true')
  render(<Sidebar />)

  expectOpen({ favorites: false, projects: true, chats: true })
})

it('opens the sidebar on Projects from its rail, leaving the chat list open', () => {
  render(<ClosedSidebar />)

  fireEvent.click(screen.getByRole('button', { name: 'Projects' }))

  expect(
    screen.getByRole('button', { name: 'Close sidebar' }),
  ).toBeInTheDocument()
  expectOpen({ favorites: false, projects: true, chats: true })
})

it('opens Projects under a chat dragged onto it, leaving the list it came from open', () => {
  render(<Sidebar />)
  const drag = dragData()
  const row = listItem(recentChat.title)
  expect(row).toHaveAttribute('draggable', 'true')

  fireEvent.dragStart(row, { dataTransfer: drag })
  fireEvent.dragEnter(section('Projects'), { dataTransfer: drag })

  expectOpen({ favorites: false, projects: true, chats: true })
  expect(row).toBeInTheDocument()
})

it('closes a stored Projects section an account without Premium cannot see, opening the chats and keeping Favorites', () => {
  sessionStorage.setItem(UI_SIDEBAR_FAVORITES_EXPANDED, 'true')
  sessionStorage.setItem(UI_SIDEBAR_PROJECTS_EXPANDED, 'true')
  sessionStorage.setItem(UI_SIDEBAR_CHAT_HISTORY_EXPANDED, 'false')
  render(<Sidebar isPremium={false} />)

  expect(
    screen.queryByRole('button', { name: 'Projects' }),
  ).not.toBeInTheDocument()
  expect(sessionStorage.getItem(UI_SIDEBAR_PROJECTS_EXPANDED)).toBe('false')
  expect(section('Favorites')).toHaveAttribute('aria-expanded', 'true')
  expect(section('Chats')).toHaveAttribute('aria-expanded', 'true')
  expect(
    screen.getByRole('link', { name: recentChat.title }),
  ).toBeInTheDocument()
})

it('orders rail items to match the sidebar without section separators', () => {
  signIn({
    cloud: true,
    session: {
      ...testSession,
      features: { ...testSession.features, artifacts: true },
    },
  })
  const { container } = render(<Sidebar isOpen={false} />)
  const rail = screen.getByRole('navigation', { name: 'Chat history' })
  const labels = Array.from(rail.querySelectorAll('a, button')).map((el) =>
    el.getAttribute('aria-label'),
  )
  expect(labels).toEqual([
    'Expand sidebar',
    'New chat',
    'Artifacts',
    'Favorites',
    'Projects',
    'Chats',
    'Settings',
  ])
  expect(container.querySelectorAll('hr')).toHaveLength(0)
})
