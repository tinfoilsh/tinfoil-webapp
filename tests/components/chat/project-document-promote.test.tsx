import { ArtifactList } from '@/components/chat/artifact-list'
import { BunkerPanel } from '@/components/chat/bunker-panel'
import { ArtifactVersionsContext } from '@/components/chat/genui/artifact-versions-context'
import { widget as artifactPreviewWidget } from '@/components/chat/genui/widgets/ArtifactPreview'
import { useProject } from '@/components/project/project-context'
import { ProjectProvider } from '@/components/project/project-provider'
import { drawingKey } from '@/services/harness/followed-artifacts'
import { HarnessError } from '@/services/harness/sse'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { client, KEY, signIn, testSession } from '../../harness-fixture'

vi.mock('@/hooks/use-subscription-status', () => ({
  useSubscriptionStatus: () => ({
    isLoading: false,
    chat_subscription_active: true,
  }),
}))

const project = {
  id: 'proj-research',
  name: 'Research',
  description: '',
  systemInstructions: '',
  createdAt: '2026-10-01T12:00:00Z',
  updatedAt: '2026-10-01T12:00:00Z',
  documents: [],
}

const promotedDoc = {
  id: 'doc-1',
  projectId: project.id,
  filename: 'summary.md',
  contentType: 'text/markdown; charset=utf-8',
  sizeBytes: 32,
  createdAt: '2026-10-02T12:00:00Z',
  updatedAt: '2026-10-02T12:00:00Z',
  hasFile: true,
  hasText: true,
}

beforeEach(() => {
  signIn({
    cloud: true,
    session: {
      ...testSession,
      features: {
        ...testSession.features,
        artifacts: true,
        artifactVersions: true,
        projectDocumentPromote: true,
      },
    },
  })
})

describe('promoting outputs into project files', () => {
  it('promotes a Bunker exported file and shows inline errors on refusal', async () => {
    const promotedFrom = { threadId: 'chat-1', attachmentId: 'att-export' }
    const doc = { ...promotedDoc, promotedFrom }
    const promote = vi
      .fn()
      .mockRejectedValueOnce(
        new HarnessError(
          {
            code: 'ATTACHMENT_UNSUPPORTED',
            message: 'Unsupported file type',
            action: 'revise',
          },
          415,
        ),
      )
      .mockResolvedValueOnce(doc)
    client.post.mockImplementation(async (path: string, body: unknown) => {
      if (path === '/v1/projects/get')
        return {
          ...project,
          documents: promote.mock.calls.length === 2 ? [doc] : [],
        }
      if (path === '/v1/projects/documents/promote') return promote(body)
      throw new Error(`Unexpected request: ${path}`)
    })
    function Panel() {
      const { activeProject, fileSave } = useProject()
      if (!activeProject) return null
      return (
        <BunkerPanel
          isOpen
          onClose={vi.fn()}
          steps={[
            {
              type: 'bunker_step',
              id: 'step-1',
              tool: 'bunker_export',
              summary: 'Exporting summary',
              status: 'completed',
              saved: {
                attachmentId: 'att-export',
                fileName: 'summary.csv',
                size: 128,
              },
            },
          ]}
          attachments={[
            {
              id: 'att-export',
              type: 'document',
              fileName: 'summary.csv',
              mimeType: 'text/csv',
              hasOriginal: true,
            },
          ]}
          focusStepId={null}
          focusRequest={0}
          isDarkMode={false}
          isMobile={false}
          onPromoteToProject={(attachment) =>
            fileSave({ threadId: 'chat-1', attachmentId: attachment.id })
          }
        />
      )
    }
    render(
      <ProjectProvider initialProjectId={project.id}>
        <Panel />
      </ProjectProvider>,
    )

    const button = await screen.findByRole('button', {
      name: 'Add summary.csv to project files',
    })
    fireEvent.click(button)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Unsupported file type',
    )

    fireEvent.click(button)
    expect(
      await screen.findByRole('button', {
        name: 'Added summary.csv to project files',
      }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(promote).toHaveBeenCalledTimes(2)
    expect(promote).toHaveBeenLastCalledWith({
      key: KEY,
      projectId: project.id,
      ...promotedFrom,
    })
  })

  it('promotes an inline artifact through the harness endpoint and reloads the project', async () => {
    let getProjectCalls = 0
    const promotedFrom = {
      threadId: 'chat-1',
      messageId: 'msg-1',
      toolCallId: 'call-1',
    }
    const doc = { ...promotedDoc, promotedFrom }
    const promotedPayloads: unknown[] = []
    client.post.mockImplementation(async (path: string, body: unknown) => {
      if (path === '/v1/projects/get') {
        getProjectCalls++
        return {
          ...project,
          documents: getProjectCalls > 1 ? [doc] : [],
        }
      }
      if (path === '/v1/projects/documents/promote') {
        promotedPayloads.push(body)
        return doc
      }
      throw new Error(`Unexpected request: ${path}`)
    })

    const card = artifactPreviewWidget.render!(
      {
        title: 'Q4 Summary',
        source: { type: 'markdown', markdown: '# Summary\n\nAll good.' },
      },
      {
        isActive: false,
        isStreaming: false,
        isDarkMode: false,
        toolCallId: 'call-1',
        messageId: 'msg-1',
      },
    )

    render(
      <ProjectProvider initialProjectId={project.id}>
        <ArtifactVersionsContext.Provider
          value={{
            threadId: 'chat-1',
            lookup: {
              status: 'ready',
              drawings: {
                [drawingKey('msg-1', 'call-1')]: {
                  messageId: 'msg-1',
                  toolCallId: 'call-1',
                  artifactId: '0123456789abcdef',
                },
              },
            },
            loadLatest: vi.fn(),
          }}
        >
          {card}
        </ArtifactVersionsContext.Provider>
      </ProjectProvider>,
    )

    const addButton = await screen.findByRole('button', {
      name: 'Add to project files',
    })
    fireEvent.click(addButton)

    expect(
      await screen.findByRole('button', { name: 'Added to project files' }),
    ).toBeInTheDocument()
    expect(promotedPayloads).toEqual([
      {
        key: KEY,
        projectId: project.id,
        ...promotedFrom,
      },
    ])
    await waitFor(() => expect(getProjectCalls).toBeGreaterThanOrEqual(2))
  })

  it('promotes non-URL artifacts from a project artifact list', async () => {
    const promotedPayloads: unknown[] = []
    const promotedFrom = {
      threadId: 'chat-1',
      messageId: 'msg-1',
      toolCallId: 'call-1',
    }
    const doc = { ...promotedDoc, promotedFrom }
    client.post.mockImplementation(async (path: string, body: unknown) => {
      if (path === '/v1/projects/get')
        return { ...project, documents: promotedPayloads.length ? [doc] : [] }
      if (path === '/v1/artifacts/list') {
        return {
          artifacts: [
            {
              artifactId: 'abcdef0123456789',
              threadId: 'chat-1',
              threadTitle: 'Analysis',
              projectId: project.id,
              messageId: 'msg-1',
              toolCallId: 'call-1',
              title: 'Findings',
              sourceType: 'markdown',
              createdAt: '2026-10-02T12:00:00Z',
            },
            {
              artifactId: 'fedcba9876543210',
              threadId: 'chat-1',
              threadTitle: 'Analysis',
              projectId: project.id,
              messageId: 'msg-2',
              toolCallId: 'call-2',
              title: 'External link',
              sourceType: 'url',
              createdAt: '2026-10-02T12:01:00Z',
            },
          ],
          nextCursor: null,
          indexing: false,
        }
      }
      if (path === '/v1/projects/documents/promote') {
        promotedPayloads.push(body)
        return doc
      }
      throw new Error(`Unexpected request: ${path}`)
    })

    const list = (
      <ProjectProvider initialProjectId={project.id}>
        <ArtifactList projectId={project.id} onOpenChat={vi.fn()} />
      </ProjectProvider>
    )
    const first = render(list)

    const addButton = await screen.findByRole('button', {
      name: 'Add Findings to project files',
    })
    expect(
      screen.queryByRole('button', {
        name: 'Add External link to project files',
      }),
    ).toBeNull()

    fireEvent.click(addButton)
    expect(
      await screen.findByRole('button', {
        name: 'Added Findings to project files',
      }),
    ).toBeInTheDocument()
    expect(promotedPayloads).toEqual([
      {
        key: KEY,
        projectId: project.id,
        ...promotedFrom,
      },
    ])
    first.unmount()
    render(list)
    expect(
      await screen.findByRole('button', {
        name: 'Added Findings to project files',
      }),
    ).toBeDisabled()
    expect(promotedPayloads).toHaveLength(1)
  })
})
