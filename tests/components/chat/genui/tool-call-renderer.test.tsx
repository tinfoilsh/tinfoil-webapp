import { CONSTANTS } from '@/components/chat/constants'
import { GenUIToolCallRenderer } from '@/components/chat/genui/GenUIToolCallRenderer'
import { GENUI_WIDGETS_BY_NAME } from '@/components/chat/genui/registry'
import { ArtifactRetryError } from '@/components/chat/genui/retry'
import type { GenUIRenderContext } from '@/components/chat/genui/types'
import type { WidgetArgs } from '@/components/chat/genui/widget-args'
import {
  artifactPreviewTargetsEqual,
  OPEN_ARTIFACT_PREVIEW_EVENT,
  type ArtifactPreviewSidebarEventDetail,
} from '@/components/chat/genui/widgets/ArtifactPreview'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { logErrorMock } = vi.hoisted(() => ({ logErrorMock: vi.fn() }))

vi.mock('@/utils/error-handling', () => ({ logError: logErrorMock }))
// The LaTeX card loads its template from the app's origin, which these tests
// do not serve.
vi.mock('@/services/latex/templates', async (importActual) => ({
  ...(await importActual<typeof import('@/services/latex/templates')>()),
  loadTemplateSources: () => new Promise(() => {}),
}))

const validMessageCompose = JSON.stringify({
  channel: 'message',
  title: 'Reply draft',
  variants: [{ label: 'Concise', body: 'Thanks, I will confirm.' }],
})

const artifact = {
  title: 'Snake game',
  description: 'An interactive game',
  source: { type: 'html' as const, html: '<main>Snake</main>' },
}

const validArtifactPreview = JSON.stringify(artifact)
const artifactPreviewListeners: EventListener[] = []

function setWindowWidth(width: number): void {
  vi.stubGlobal('innerWidth', width)
}

function mockRenderFailureWidget(
  shouldThrow: (args: { title?: string }) => boolean = (args) =>
    args.title === 'Reply draft',
) {
  const widget = GENUI_WIDGETS_BY_NAME.render_message_compose
  const originalRender = widget.render
  if (!originalRender) throw new Error('Missing message compose renderer')
  return vi
    .spyOn(widget, 'render')
    .mockImplementation(
      (args: { title?: string }, context: GenUIRenderContext) => {
        if (shouldThrow(args)) throw new Error('render failed')
        return originalRender(args, context)
      },
    )
}

function renderArtifactPreview({ isStreaming }: { isStreaming: boolean }) {
  const listener = vi.fn<(event: Event) => void>()
  artifactPreviewListeners.push(listener)
  window.addEventListener(OPEN_ARTIFACT_PREVIEW_EVENT, listener)
  render(
    <GenUIToolCallRenderer
      isStreaming={isStreaming}
      toolCalls={[
        {
          id: 'artifact-1',
          name: 'render_artifact_preview',
          arguments: validArtifactPreview,
        },
      ]}
    />,
  )
  return listener
}

describe('GenUIToolCallRenderer', () => {
  beforeEach(() => {
    logErrorMock.mockReset()
    setWindowWidth(CONSTANTS.MOBILE_BREAKPOINT)
  })

  afterEach(() => {
    for (const listener of artifactPreviewListeners) {
      window.removeEventListener(OPEN_ARTIFACT_PREVIEW_EVENT, listener)
    }
    artifactPreviewListeners.length = 0
  })

  it('renders completed widget arguments while the assistant stream continues', () => {
    render(
      <GenUIToolCallRenderer
        isStreaming
        toolCalls={[
          {
            id: 'tool-call-1',
            name: 'render_message_compose',
            arguments: validMessageCompose,
          },
        ]}
      />,
    )

    expect(screen.getByText('Reply draft')).toBeInTheDocument()
    expect(
      screen.queryByText(/Generating message compose/),
    ).not.toBeInTheDocument()
  })

  it('opens a generated artifact automatically on desktop', () => {
    const listener = renderArtifactPreview({ isStreaming: true })

    expect(listener).toHaveBeenCalledTimes(1)
    const event = listener.mock
      .calls[0][0] as CustomEvent<ArtifactPreviewSidebarEventDetail>
    expect(event.detail).toEqual({
      action: 'open',
      artifact,
      toolCallId: 'artifact-1',
    })
  })

  it('does not auto-open generated artifacts on mobile', () => {
    setWindowWidth(CONSTANTS.MOBILE_BREAKPOINT - 1)
    const listener = renderArtifactPreview({ isStreaming: true })

    expect(listener).not.toHaveBeenCalled()
  })

  it('keeps artifact card clicks as sidebar toggles', () => {
    const listener = renderArtifactPreview({ isStreaming: false })
    expect(listener).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Snake game/ }))

    expect(listener).toHaveBeenCalledTimes(1)
    const event = listener.mock
      .calls[0][0] as CustomEvent<ArtifactPreviewSidebarEventDetail>
    expect(event.detail).toEqual({
      action: 'toggle',
      artifact,
      toolCallId: 'artifact-1',
    })
  })

  it('highlights only the open artifact', () => {
    const secondArtifact = {
      ...artifact,
      title: 'Second artifact',
      description:
        'A longer artifact description that should wrap across as many lines as needed.',
      source: { type: 'html' as const, html: '<main>Second</main>' },
    }
    const toolCalls = [
      {
        id: 'artifact-1',
        name: 'render_artifact_preview',
        arguments: validArtifactPreview,
      },
      {
        id: 'artifact-2',
        name: 'render_artifact_preview',
        arguments: JSON.stringify(secondArtifact),
      },
    ]
    const { rerender } = render(
      <GenUIToolCallRenderer
        isStreaming={false}
        activeArtifactToolCallId="artifact-2"
        toolCalls={toolCalls}
      />,
    )

    const firstButton = screen.getByRole('button', { name: /Snake game/ })
    const secondButton = screen.getByRole('button', {
      name: /Second artifact/,
    })
    expect(firstButton).toHaveAttribute('aria-pressed', 'false')
    expect(secondButton).toHaveAttribute('aria-pressed', 'true')

    rerender(
      <GenUIToolCallRenderer
        isStreaming={false}
        activeArtifactToolCallId="artifact-1"
        toolCalls={toolCalls}
      />,
    )
    expect(firstButton).toHaveAttribute('aria-pressed', 'true')
    expect(secondButton).toHaveAttribute('aria-pressed', 'false')
  })

  it('distinguishes identical artifacts by tool call', () => {
    expect(
      artifactPreviewTargetsEqual(
        artifact,
        'artifact-1',
        artifact,
        'artifact-2',
      ),
    ).toBe(false)
    expect(
      artifactPreviewTargetsEqual(
        artifact,
        'artifact-1',
        artifact,
        'artifact-1',
      ),
    ).toBe(true)
    expect(
      artifactPreviewTargetsEqual(
        artifact,
        'artifact-1',
        { ...artifact, description: 'Updated description' },
        'artifact-1',
      ),
    ).toBe(false)
  })

  it('shows a generating state without the raw data', () => {
    const rawArguments = '{"source":{"type":"html","html":"private-markup"'
    render(
      <GenUIToolCallRenderer
        isStreaming
        toolCalls={[
          {
            id: 'tool-call-1',
            name: 'render_artifact_preview',
            arguments: rawArguments,
          },
        ]}
      />,
    )

    expect(screen.getByText(/Generating artifact preview/)).toBeInTheDocument()
    expect(screen.queryByText(/private-markup/)).not.toBeInTheDocument()
  })

  it('distinguishes invalid JSON and unknown widgets', () => {
    const { rerender } = render(
      <GenUIToolCallRenderer
        isStreaming={false}
        toolCalls={[
          { id: 'one', name: 'render_chart', arguments: '{"type":"bar"' },
        ]}
      />,
    )
    expect(
      screen.getByText('The component data is not valid JSON.'),
    ).toBeInTheDocument()

    rerender(
      <GenUIToolCallRenderer
        isStreaming={false}
        toolCalls={[{ id: 'three', name: 'render_unknown', arguments: '{}' }]}
      />,
    )
    expect(screen.getByText('Component unavailable')).toBeInTheDocument()
  })

  // The fields each declaration requires and nothing else.
  const requiredOnly: { [Name in keyof WidgetArgs]: WidgetArgs[Name] } = {
    render_stat_cards: { stats: [{ label: 'Users', value: 3 }] },
    render_timeline: { events: [{ date: '2026', title: 'Launch' }] },
    render_chart: { type: 'bar', data: [{ label: 'A', value: 1 }] },
    render_image: { images: [{ url: 'https://example.com/a.png' }] },
    render_link_preview: { url: 'https://example.com', title: 'Example' },
    render_artifact_preview: { source: { type: 'markdown', markdown: '# Hi' } },
    render_latex_document: { template: 'letter' },
    render_clock: {},
    render_recipe_card: { title: 'Soup' },
    render_message_compose: { variants: [{ label: 'Short', body: 'Hi' }] },
    render_sports_data: { kind: 'standings' },
    render_map: { locations: [{ name: 'Paris' }] },
    render_questions: {
      questions: [
        {
          id: 'q1',
          prompt: 'Ready?',
          selection: 'single',
          options: [{ id: 'yes', label: 'Yes' }],
        },
      ],
    },
  }

  it.each(Object.entries(requiredOnly))(
    'renders %s without its optional fields',
    (name, args) => {
      render(
        <GenUIToolCallRenderer
          isStreaming={false}
          toolCalls={[{ id: 'one', name, arguments: JSON.stringify(args) }]}
        />,
      )
      expect(screen.queryByText(/Couldn.t display/)).not.toBeInTheDocument()
      expect(logErrorMock).not.toHaveBeenCalled()
    },
  )

  // What each widget must show when only its required fields arrive.
  const requiredText: Partial<Record<keyof WidgetArgs, string>> = {
    render_stat_cards: 'Users',
    render_timeline: 'Launch',
    render_link_preview: 'Example',
    render_latex_document: 'Letter',
    render_recipe_card: 'Soup',
    render_message_compose: 'Hi',
    render_questions: 'Ready?',
  }

  it.each(Object.entries(requiredText))(
    'shows the required content of %s without its optional fields',
    (name, text) => {
      render(
        <GenUIToolCallRenderer
          isStreaming={false}
          toolCalls={[
            {
              id: 'one',
              name,
              arguments: JSON.stringify(requiredOnly[name as keyof WidgetArgs]),
            },
          ]}
        />,
      )
      expect(screen.getByText(text)).toBeInTheDocument()
    },
  )

  it('keeps widget retry repeatable and exposes full regeneration separately', async () => {
    let rejectRetry!: (error: ArtifactRetryError) => void
    const retryWidget = vi
      .fn<(toolCallId: string) => Promise<boolean>>()
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectRetry = reject
          }),
      )
      .mockRejectedValue(new ArtifactRetryError('incomplete_replacement'))
    const regenerate = vi.fn()
    render(
      <GenUIToolCallRenderer
        isStreaming={false}
        toolCalls={[
          { id: 'one', name: 'render_chart', arguments: '{"type":"bar"' },
        ]}
        onRetryToolCall={retryWidget}
        onRetry={regenerate}
      />,
    )

    const retryButton = screen.getByRole('button', { name: 'Retry widget' })
    expect(
      screen.getByRole('button', { name: 'Regenerate response' }),
    ).toBeInTheDocument()
    fireEvent.click(retryButton)
    expect(retryWidget).toHaveBeenCalledExactlyOnceWith('one')
    const pendingRetry = screen.getByRole('button', {
      name: 'Fixing widget...',
    })
    const regenerateButton = screen.getByRole('button', {
      name: 'Regenerate response',
    })
    expect(pendingRetry).toBeDisabled()
    expect(regenerateButton).toBeDisabled()
    fireEvent.click(pendingRetry)
    fireEvent.click(regenerateButton)
    expect(retryWidget).toHaveBeenCalledOnce()
    expect(regenerate).not.toHaveBeenCalled()
    await act(async () => {
      rejectRetry(new ArtifactRetryError('incomplete_replacement'))
    })
    expect(
      screen.getByText(/replacement was incomplete or invalid JSON/),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry widget' }))
    await waitFor(() => expect(retryWidget).toHaveBeenCalledTimes(2))
    expect(retryWidget).toHaveBeenNthCalledWith(2, 'one')
    expect(regenerate).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Regenerate response' }),
      ).toBeEnabled(),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate response' }))
    expect(regenerate).toHaveBeenCalledOnce()
  })

  it('retries render exceptions and resets after arguments change', async () => {
    mockRenderFailureWidget()
    const retryWidget = vi.fn()
    const regenerate = vi.fn()

    function RenderExceptionHarness() {
      const [argumentsValue, setArgumentsValue] = useState(validMessageCompose)
      return (
        <GenUIToolCallRenderer
          isStreaming={false}
          toolCalls={[
            {
              id: 'tool-call-1',
              name: 'render_message_compose',
              arguments: argumentsValue,
            },
          ]}
          onRetry={regenerate}
          onRetryToolCall={async () => {
            retryWidget()
            if (retryWidget.mock.calls.length === 1) {
              throw new ArtifactRetryError('request_failed')
            }
            setArgumentsValue(
              JSON.stringify({
                channel: 'message',
                title: 'Recovered draft',
                variants: [{ label: 'Concise', body: 'Recovered.' }],
              }),
            )
            return true
          }}
        />
      )
    }

    render(<RenderExceptionHarness />)
    expect(
      screen.getByText(/component ran into a problem while rendering/),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Regenerate response' }),
    ).toBeInTheDocument()
    expect(logErrorMock).toHaveBeenCalledTimes(1)
    expect(logErrorMock.mock.calls[0][1]).toMatchObject({
      message: 'render failed',
    })

    fireEvent.click(screen.getByRole('button', { name: 'Retry widget' }))
    expect(
      await screen.findByText(/Could not request a replacement/),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry widget' }))

    expect(await screen.findByText('Recovered draft')).toBeInTheDocument()
    expect(retryWidget).toHaveBeenCalledTimes(2)
    expect(regenerate).not.toHaveBeenCalled()
    expect(logErrorMock).toHaveBeenCalledTimes(1)
    await waitFor(() =>
      expect(
        screen.queryByText(/component ran into a problem while rendering/),
      ).not.toBeInTheDocument(),
    )
  })

  it('resets render failures when arguments change outside a retry', async () => {
    mockRenderFailureWidget()
    const toolCall = {
      id: 'external-repair',
      name: 'render_message_compose',
      arguments: validMessageCompose,
    }
    const { rerender } = render(
      <GenUIToolCallRenderer isStreaming={false} toolCalls={[toolCall]} />,
    )
    expect(
      screen.getByText(/component ran into a problem while rendering/),
    ).toBeInTheDocument()
    rerender(
      <GenUIToolCallRenderer
        isStreaming={false}
        toolCalls={[
          {
            ...toolCall,
            arguments: JSON.stringify({
              channel: 'message',
              title: 'External repair',
              variants: [{ label: 'Concise', body: 'Recovered.' }],
            }),
          },
        ]}
      />,
    )
    expect(await screen.findByText('External repair')).toBeInTheDocument()
    expect(
      screen.queryByText(/component ran into a problem while rendering/),
    ).not.toBeInTheDocument()
  })

  it('retries rendering when repaired arguments are unchanged', async () => {
    let shouldThrow = true
    mockRenderFailureWidget(() => shouldThrow)

    render(
      <GenUIToolCallRenderer
        isStreaming={false}
        toolCalls={[
          {
            id: 'tool-call-1',
            name: 'render_message_compose',
            arguments: validMessageCompose,
          },
        ]}
        onRetryToolCall={async () => {
          shouldThrow = false
          return true
        }}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Retry widget' }))
    expect(await screen.findByText('Reply draft')).toBeInTheDocument()
  })

  it("retries a widget's call with the reason the widget gives", async () => {
    let context: GenUIRenderContext | undefined
    vi.spyOn(
      GENUI_WIDGETS_BY_NAME.render_message_compose,
      'render',
    ).mockImplementation((_args, rendered) => {
      context = rendered
      return <p>Drawn</p>
    })
    const retryWidget = vi
      .fn<(toolCallId: string, reason?: string) => Promise<boolean>>()
      .mockResolvedValue(true)
    render(
      <GenUIToolCallRenderer
        isStreaming={false}
        toolCalls={[
          {
            id: 'tool-call-1',
            name: 'render_message_compose',
            arguments: validMessageCompose,
          },
        ]}
        onRetryToolCall={retryWidget}
      />,
    )

    await expect(context?.retryToolCall?.('it did not compile')).resolves.toBe(
      true,
    )
    expect(retryWidget).toHaveBeenCalledExactlyOnceWith(
      'tool-call-1',
      'it did not compile',
    )
  })

  it('classifies a null widget render as a retryable render failure', () => {
    const widget = GENUI_WIDGETS_BY_NAME.render_message_compose
    vi.spyOn(widget, 'render').mockReturnValue(null)

    render(
      <GenUIToolCallRenderer
        isStreaming={false}
        toolCalls={[
          {
            id: 'tool-call-1',
            name: 'render_message_compose',
            arguments: validMessageCompose,
          },
        ]}
        onRetryToolCall={vi.fn()}
      />,
    )

    expect(
      screen.getByText(/component ran into a problem while rendering/),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Retry widget' }),
    ).toBeInTheDocument()
    expect(logErrorMock.mock.calls[0][1]).toMatchObject({
      message: 'Widget render returned null',
    })
    expect(logErrorMock.mock.calls[0][2]).toMatchObject({
      metadata: { failure: 'render_exception' },
    })
  })
})
