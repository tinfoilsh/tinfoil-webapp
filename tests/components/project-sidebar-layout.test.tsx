import { DragProvider } from '@/components/chat/drag-context'
import { ProjectSidebar } from '@/components/project/project-sidebar'
import type { Project } from '@/types/project'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { client, KEY, signIn, testSession } from '../harness-fixture'

const projectContext = vi.hoisted(() => ({
  projectDocuments: [],
  uploadingFiles: [],
  loading: false,
  uploadDocument: vi.fn(),
  removeDocument: vi.fn(),
  updateProject: vi.fn(),
  deleteProject: vi.fn(),
  refreshDocuments: vi.fn(),
  addUploadingFile: vi.fn(),
  removeUploadingFile: vi.fn(),
}))
vi.mock('@/components/project/project-context', () => ({
  useProject: () => projectContext,
}))
vi.mock('@clerk/react', () => ({
  useAuth: () => ({
    isSignedIn: true,
    getToken: async () => null,
    userId: 'test-user',
  }),
  useUser: () => ({ user: null, isLoaded: true }),
}))
vi.mock('next/router', () => ({
  useRouter: () => ({ asPath: '/project/test-project' }),
}))

const project: Project = {
  id: 'test-project',
  name: 'Research',
  description: '',
  systemInstructions: '',
  createdAt: '2026-09-01T12:00:00Z',
  updatedAt: '2026-09-01T12:00:00Z',
}

function renderSidebar(
  overrides: Partial<Parameters<typeof ProjectSidebar>[0]> = {},
) {
  render(
    <DragProvider>
      <ProjectSidebar
        isOpen
        setIsOpen={vi.fn()}
        isDarkMode={false}
        isClient
        pixelateSidebarChatTitles={false}
        windowWidth={1200}
        project={project}
        onExitProject={vi.fn()}
        onSelectChat={vi.fn()}
        onNewChat={vi.fn()}
        {...overrides}
      />
    </DragProvider>,
  )
}

describe('project sidebar layout', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    projectContext.updateProject.mockReset()
    projectContext.deleteProject.mockReset()
  })

  it('discards canceled edits, keeps failed edits and saves only the edited fields', async () => {
    projectContext.updateProject
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce(undefined)
    renderSidebar({
      project: { ...project, color: 'maya-blue', description: 'Original' },
    })
    const open = () =>
      fireEvent.click(screen.getByRole('button', { name: 'Project Settings' }))
    open()
    const dialog = within(
      screen.getByRole('dialog', { name: 'Project Settings' }),
    )
    fireEvent.change(dialog.getByLabelText('Project description'), {
      target: { value: 'Canceled' },
    })
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    open()
    const description = screen.getByLabelText('Project description')
    expect(description).toHaveValue('Original')
    const save = screen.getByRole('button', { name: 'Save changes' })
    fireEvent.change(description, { target: { value: 'Revised' } })
    expect(save).toBeEnabled()
    fireEvent.change(description, { target: { value: 'Original' } })
    expect(save).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Response instructions'), {
      target: { value: 'Include citations' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'No color' }))
    fireEvent.click(save)
    await waitFor(() => expect(save).toBeEnabled())
    expect(screen.getByLabelText('Response instructions')).toHaveValue(
      'Include citations',
    )
    expect(screen.getByRole('button', { name: 'No color' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    fireEvent.click(save)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(projectContext.updateProject).toHaveBeenLastCalledWith(project.id, {
      systemInstructions: 'Include citations',
      color: '',
    })
  })

  it.each(['chats', 'project'])(
    'confirms deleting only the selected target: %s',
    async (target) => {
      const clear = vi.fn().mockResolvedValue(undefined)
      const exit = vi.fn()
      const start = vi.fn()
      renderSidebar({
        onDeleteProjectChats: clear,
        onExitProject: exit,
        onNewChat: start,
      })
      fireEvent.click(screen.getByRole('button', { name: 'Project Settings' }))
      const request = () =>
        fireEvent.click(
          screen.getByRole('button', {
            name: target === 'chats' ? 'Delete all chats' : 'Delete project',
          }),
        )
      const confirmation = () =>
        within(
          screen.getByRole('dialog', {
            name:
              target === 'chats'
                ? 'Delete all chats in this project?'
                : 'Delete this project?',
          }),
        )
      request()
      fireEvent.click(confirmation().getByRole('button', { name: 'Cancel' }))
      expect(clear).not.toHaveBeenCalled()
      expect(projectContext.deleteProject).not.toHaveBeenCalled()
      request()
      fireEvent.click(confirmation().getByRole('button', { name: 'Delete' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(clear.mock.calls).toEqual(target === 'chats' ? [[project.id]] : [])
      expect(projectContext.deleteProject.mock.calls).toEqual(
        target === 'project' ? [[project.id]] : [],
      )
      expect(start).toHaveBeenCalledTimes(target === 'chats' ? 1 : 0)
      expect(exit).toHaveBeenCalledTimes(target === 'project' ? 1 : 0)
    },
  )

  it('keeps unsaved instructions when clearing the project chats', async () => {
    const start = vi.fn()
    renderSidebar({ onDeleteProjectChats: async () => {}, onNewChat: start })
    fireEvent.click(screen.getByRole('button', { name: 'Project Settings' }))
    fireEvent.change(screen.getByLabelText('Response instructions'), {
      target: { value: 'Draft instructions' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Delete all chats' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(start).toHaveBeenCalledOnce())
    expect(screen.getByLabelText('Response instructions')).toHaveValue(
      'Draft instructions',
    )
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled()
  })

  it('exports the project from Project Settings when offered and keeps unsaved edits', async () => {
    signIn({
      cloud: true,
      session: {
        ...testSession,
        features: { ...testSession.features, projectExport: true },
      },
    })
    let resolveExport!: (response: Response) => void
    client.multipart.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveExport = resolve
        }),
    )
    const createObjectURL = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:exported-project')
    const revokeObjectURL = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => {})
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})

    try {
      renderSidebar()
      fireEvent.click(screen.getByRole('button', { name: 'Project Settings' }))
      const dialog = within(
        screen.getByRole('dialog', { name: 'Project Settings' }),
      )
      fireEvent.change(dialog.getByLabelText('Response instructions'), {
        target: { value: 'Keep my draft' },
      })
      const exportButton = dialog.getByRole('button', { name: 'Export' })
      fireEvent.click(exportButton)
      expect(dialog.getByRole('button', { name: 'Exporting…' })).toBeDisabled()

      resolveExport(
        new Response(new Uint8Array([0x50, 0x4b, 0x05, 0x06]), {
          headers: {
            'Content-Type': 'application/zip',
            'Content-Disposition': 'attachment; filename="research-export.zip"',
          },
        }),
      )

      await waitFor(() =>
        expect(dialog.getByRole('button', { name: 'Export' })).toBeEnabled(),
      )
      const [path, form] = client.multipart.mock.calls[0] as [string, FormData]
      expect(path).toBe('/v1/export')
      expect(JSON.parse(form.get('options') as string)).toEqual({
        format: 'project',
        projectId: project.id,
        key: KEY,
      })
      expect(dialog.getByLabelText('Response instructions')).toHaveValue(
        'Keep my draft',
      )
    } finally {
      createObjectURL.mockRestore()
      revokeObjectURL.mockRestore()
      click.mockRestore()
    }
  })

  it('orders project chats by conversation activity instead of rename time', () => {
    const chats = [
      {
        id: 'old',
        title: 'Older chat',
        messageCount: 2,
        createdAt: new Date('2026-09-01T12:00:00Z'),
        updatedAt: '2030-01-01T00:00:00Z',
      },
      {
        id: 'updated',
        title: 'Recently updated',
        messageCount: 2,
        createdAt: new Date('2026-09-01T12:00:00Z'),
        updatedAt: '2026-09-03T12:00:00Z',
        activityAt: '2026-09-03T12:00:00Z',
      },
      {
        id: 'created',
        title: 'Recently created',
        messageCount: 2,
        createdAt: new Date('2026-09-02T12:00:00Z'),
      },
    ]
    renderSidebar({ chats, pixelateSidebarChatTitles: false })
    expect(
      screen.getAllByRole('listitem').map((row) => row.textContent),
    ).toEqual(['Recently updated', 'Recently created', 'Older chat'])
    expect(chats.map((chat) => chat.id)).toEqual(['old', 'updated', 'created'])
  })
  it('lists only favorites that belong to this project', () => {
    signIn({ cloud: true })
    renderSidebar({
      favoriteChats: [
        {
          id: 'main-fav',
          title: 'Main favorite',
          messageCount: 2,
        },
        {
          id: 'other-project-fav',
          title: 'Other project favorite',
          messageCount: 2,
          projectId: 'other-project',
        },
        {
          id: 'this-project-fav',
          title: 'Research favorite',
          messageCount: 2,
          projectId: project.id,
        },
      ],
      pinnedChatIds: ['main-fav', 'other-project-fav', 'this-project-fav'],
    })

    fireEvent.click(screen.getByRole('button', { name: 'Favorites' }))
    const panel = within(
      document.getElementById('project-sidebar-favorites-panel')!,
    )
    expect(panel.getByText('Research favorite')).toBeInTheDocument()
    expect(panel.queryByText('Main favorite')).toBeNull()
    expect(panel.queryByText('Other project favorite')).toBeNull()
  })
})

describe('project documents picker', () => {
  it('offers the files the session takes as project documents', () => {
    renderSidebar()
    expect(
      document.querySelector('input[type="file"]')?.getAttribute('accept'),
    ).toBe('.pdf,.md,.txt')
  })
})
