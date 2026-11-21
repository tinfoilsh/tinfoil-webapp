/**
 * Renders a set of GenUI tool calls inline in the chat.
 *
 * While the assistant message is still streaming, a tracer placeholder is
 * shown until the tool arguments are complete enough to render. This lets the
 * widget appear as soon as its own stream is done, even if the assistant turn
 * continues into another stage like thinking.
 */
import { logError } from '@/utils/error-handling'
import { TfStars } from '@tinfoilsh/tinfoil-icons'
import { TfRefreshTwoArrowsAnimated } from '@tinfoilsh/tinfoil-icons/animated'
import React, { memo, useEffect, useState } from 'react'
import { PiSpinner } from 'react-icons/pi'
import { getGenUIWidget, renderGenUIInline } from './render'
import { ArtifactRetryError, type ArtifactRetryErrorCode } from './retry'
import type { GenUIToolCall } from './types'

/**
 * Convert a `render_artifact_preview` tool name into a human-friendly
 * label for the streaming tracer ("artifact preview"). We strip the
 * `render_` prefix (every GenUI widget uses it) and replace underscores
 * with spaces.
 */
function prettyWidgetName(toolName: string): string {
  return toolName.replace(/^render_/, '').replace(/_/g, ' ')
}

interface GenUIToolCallRendererProps {
  toolCalls: GenUIToolCall[]
  // The reply the calls are in.
  messageId?: string
  isStreaming: boolean
  isDarkMode?: boolean
  activeArtifactToolCallId?: string | null
  /**
   * If provided, a "Try again" button is shown on parse-failure cards and
   * will regenerate the assistant message that produced the failed tool
   * call. Intended to be bound to the chat-level regenerate handler.
   */
  onRetry?: () => void
  /**
   * Widget-only retry: re-request just this tool call's arguments and patch
   * the block in place, leaving the rest of the answer intact. Rejects with a
   * typed failure so the card can explain it and keep retry available.
   */
  onRetryToolCall?: (toolCallId: string, reason?: string) => Promise<boolean>
}

function parseInput(
  tc: GenUIToolCall,
): { ok: true; data: unknown } | { ok: false } {
  if (!tc.arguments) return { ok: false }
  try {
    return { ok: true, data: JSON.parse(tc.arguments) }
  } catch {
    return { ok: false }
  }
}

function GenUIWidgetContent({
  toolCallId,
  messageId,
  result,
  answers,
  toolName,
  input,
  isActive,
  isDarkMode,
  isStreaming,
  retryToolCall,
}: {
  toolCallId: string
  messageId?: string
  result?: unknown
  answers?: GenUIToolCall['answers']
  toolName: string
  input: unknown
  isActive: boolean
  isDarkMode?: boolean
  isStreaming: boolean
  retryToolCall?: (reason: string) => Promise<boolean>
}) {
  const rendered = renderGenUIInline(toolName, input, {
    isActive,
    isDarkMode,
    isStreaming,
    toolCallId,
    messageId,
    result,
    answers,
    retryToolCall,
  })
  if (rendered === null) throw new Error('Widget render returned null')
  return rendered
}

export const GenUIToolCallRenderer = memo(function GenUIToolCallRenderer({
  toolCalls,
  messageId,
  isStreaming,
  isDarkMode,
  activeArtifactToolCallId,
  onRetry,
  onRetryToolCall,
}: GenUIToolCallRendererProps) {
  return (
    <React.Fragment>
      {toolCalls.map((tc) => {
        const widget = getGenUIWidget(tc.name)

        // The widget is unavailable on this client, so waiting for more
        // argument bytes cannot make this component renderable.
        if (!widget) {
          return (
            <div
              key={tc.id}
              className="my-4 flex items-start gap-2.5 rounded-lg border border-orange-500/30 bg-orange-500/10 px-3 py-2.5 text-sm"
            >
              <TfStars
                className="mt-0.5 h-4 w-4 flex-shrink-0 !text-orange-500"
                aria-hidden
              />
              <div className="flex flex-col">
                <span className="font-medium text-content-primary">
                  Component unavailable
                </span>
                <span className="text-xs text-content-muted">
                  This message includes a component that isn&apos;t available in
                  this version of the app.
                </span>
              </div>
            </div>
          )
        }

        if (tc.invalidArguments) {
          return (
            <ParseFailureCard
              key={tc.id}
              toolName={tc.name}
              failure={{ type: 'schema_invalid' }}
              onRetry={onRetry}
              onRetryToolCall={
                onRetryToolCall ? () => onRetryToolCall(tc.id) : undefined
              }
            />
          )
        }

        const input = parseInput(tc)
        if (input.ok && widget.render) {
          return (
            <GenUIWidgetErrorBoundary
              key={tc.id}
              toolName={tc.name}
              argumentsValue={tc.arguments}
              onRetry={onRetry}
              onRetryToolCall={
                onRetryToolCall ? () => onRetryToolCall(tc.id) : undefined
              }
            >
              <div className="my-4">
                <GenUIWidgetContent
                  result={tc.result}
                  answers={tc.answers}
                  messageId={messageId}
                  toolCallId={tc.id}
                  toolName={tc.name}
                  input={input.data}
                  isActive={activeArtifactToolCallId === tc.id}
                  isDarkMode={isDarkMode}
                  isStreaming={isStreaming}
                  retryToolCall={
                    onRetryToolCall
                      ? (reason) => onRetryToolCall(tc.id, reason)
                      : undefined
                  }
                />
              </div>
            </GenUIWidgetErrorBoundary>
          )
        }

        if (isStreaming && !input.ok) {
          return <StreamingToolCallTracer key={tc.id} toolCall={tc} />
        }

        // Registered widget whose arguments are not JSON — offer a retry.
        return (
          <ParseFailureCard
            key={tc.id}
            toolName={tc.name}
            failure={{ type: 'invalid_json' }}
            onRetry={onRetry}
            onRetryToolCall={
              onRetryToolCall ? () => onRetryToolCall(tc.id) : undefined
            }
          />
        )
      })}
    </React.Fragment>
  )
})

interface GenUIWidgetErrorBoundaryProps {
  toolName: string
  argumentsValue: string
  onRetry?: () => void
  onRetryToolCall?: () => Promise<boolean>
  children: React.ReactNode
}

/**
 * Catches render-time throws inside a widget so a single bad widget shows
 * a compact notice instead of crashing the whole message tree.
 */
class GenUIWidgetErrorBoundary extends React.Component<
  GenUIWidgetErrorBoundaryProps,
  { hasError: boolean }
> {
  constructor(props: GenUIWidgetErrorBoundaryProps) {
    super(props)
    this.state = { hasError: false }
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true }
  }

  componentDidCatch(error: Error): void {
    logError('GenUI widget crashed while rendering', error, {
      component: 'GenUIWidgetErrorBoundary',
      action: 'render',
      metadata: {
        toolName: this.props.toolName,
        failure: 'render_exception',
      },
    })
  }

  componentDidUpdate(previousProps: GenUIWidgetErrorBoundaryProps): void {
    if (
      this.state.hasError &&
      previousProps.argumentsValue !== this.props.argumentsValue
    ) {
      this.setState({ hasError: false })
    }
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <ParseFailureCard
          toolName={this.props.toolName}
          failure={{ type: 'render_exception' }}
          onRetry={this.props.onRetry}
          onRetryToolCall={this.props.onRetryToolCall}
          onRepairSuccess={() => this.setState({ hasError: false })}
          logFailure={false}
        />
      )
    }
    return this.props.children
  }
}

/**
 * Tracer shown while the model is streaming a GenUI tool call. The chat
 * service sends a widget's arguments only once they are complete.
 */
function StreamingToolCallTracer({ toolCall }: { toolCall: GenUIToolCall }) {
  const label = prettyWidgetName(toolCall.name)

  return (
    <div className="my-4 rounded-lg border border-border-subtle bg-transparent px-4 py-3">
      <div className="flex items-center gap-2">
        <PiSpinner
          className="h-3.5 w-3.5 animate-spin text-content-primary"
          aria-hidden
        />
        <span className="text-sm font-medium text-content-primary">
          Generating {label}
        </span>
      </div>
    </div>
  )
}

type ParseFailure =
  | { type: 'invalid_json' }
  | { type: 'render_exception' }
  | { type: 'schema_invalid' }

function ParseFailureCard({
  toolName,
  failure,
  onRetry,
  onRetryToolCall,
  onRepairSuccess,
  logFailure = true,
}: {
  toolName: string
  failure: ParseFailure
  onRetry?: () => void
  onRetryToolCall?: () => Promise<boolean>
  onRepairSuccess?: () => void
  logFailure?: boolean
}) {
  const [isRetrying, setIsRetrying] = useState(false)
  const [retryFailure, setRetryFailure] =
    useState<ArtifactRetryErrorCode | null>(null)

  // Logging is a side effect — kept out of render so React's render-twice
  // strict mode and re-renders from parent state changes don't produce
  // duplicate log lines for the same failure.
  useEffect(() => {
    if (!logFailure) return
    logError('GenUI arguments could not be rendered', new Error(failure.type), {
      component: 'GenUIToolCallRenderer',
      action: 'render',
      metadata: {
        toolName,
        failure: failure.type,
      },
    })
  }, [toolName, failure.type, logFailure])

  const handleRetryToolCall = async () => {
    if (isRetrying) return
    if (!onRetryToolCall) return
    setIsRetrying(true)
    try {
      const repaired = await onRetryToolCall()
      setRetryFailure(repaired ? null : 'unavailable_target')
      if (repaired) onRepairSuccess?.()
      // On success the patched arguments re-render the widget and this
      // card unmounts on its own.
    } catch (error) {
      setRetryFailure(
        error instanceof ArtifactRetryError ? error.code : 'request_failed',
      )
    } finally {
      setIsRetrying(false)
    }
  }

  const retryFailureDescriptions: Record<ArtifactRetryErrorCode, string> = {
    request_failed: 'Could not request a replacement. Try the widget again.',
    schema_conversion_failed:
      'Could not prepare the component schema. Try again.',
    incomplete_replacement:
      'The replacement was incomplete or invalid JSON. Try the widget again.',
    schema_invalid_replacement:
      'The replacement did not match the component schema. Try again.',
    stale_target:
      'The component changed while retrying. Try its current version.',
    unavailable_target: 'The component is no longer available to repair.',
  }
  const description = retryFailure
    ? retryFailureDescriptions[retryFailure]
    : failure.type === 'invalid_json'
      ? 'The component data is not valid JSON.'
      : failure.type === 'schema_invalid'
        ? `The component data doesn't match the ${prettyWidgetName(toolName)} component.`
        : `The ${prettyWidgetName(toolName)} component ran into a problem while rendering.`

  return (
    <div className="my-4 flex flex-col items-stretch gap-3 rounded-lg border border-border-subtle bg-surface-card px-4 py-3 text-sm md:flex-row md:items-center md:justify-between">
      <div className="flex min-w-0 flex-col">
        <span className="font-medium text-content-primary">
          Couldn&apos;t display {prettyWidgetName(toolName)}
        </span>
        <span className="text-xs text-content-muted">{description}</span>
      </div>
      <div className="flex w-full flex-shrink-0 flex-col items-stretch gap-2 md:w-auto md:flex-row md:items-center">
        {onRetryToolCall && (
          <button
            type="button"
            onClick={() => void handleRetryToolCall()}
            disabled={isRetrying}
            className="inline-flex w-full flex-shrink-0 items-center justify-center gap-1.5 rounded-md border border-tinfoil-oak bg-tinfoil-oak px-3 py-1.5 text-sm font-medium text-brand-dark transition-colors hover:bg-tinfoil-oak-hover disabled:cursor-default disabled:opacity-60 md:w-auto"
          >
            {isRetrying ? (
              <PiSpinner
                className="h-3.5 w-3.5 animate-spin"
                aria-hidden="true"
              />
            ) : (
              <TfRefreshTwoArrowsAnimated
                className="h-3.5 w-3.5"
                aria-hidden="true"
              />
            )}
            {isRetrying ? 'Fixing widget...' : 'Retry widget'}
          </button>
        )}
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            disabled={isRetrying}
            className="inline-flex w-full flex-shrink-0 items-center justify-center rounded-md border border-border-subtle bg-surface-chat-background px-3 py-1.5 text-sm font-medium text-content-primary transition-colors hover:bg-surface-card disabled:cursor-default disabled:opacity-60 md:w-auto"
          >
            Regenerate response
          </button>
        )}
      </div>
    </div>
  )
}
