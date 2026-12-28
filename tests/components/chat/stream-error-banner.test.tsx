import {
  StreamErrorBanner,
  type StreamErrorInfo,
} from '@/components/chat/stream-error-banner'
import { REQUEST_UPGRADE_EVENT } from '@/constants/chat-events'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const CONNECTION_ERROR: StreamErrorInfo = {
  code: 'STREAM_INTERRUPTED',
  message: 'Connection failure details',
}

describe('StreamErrorBanner', () => {
  const RESETS_AT = '2026-07-24T11:00:00Z'
  const resetLabel = new Date(RESETS_AT).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  })

  // Whatever the error asks of the client, a free plan limit offers Premium
  // alone and never shows the service's own message.
  it.each([
    {
      name: 'a free chat too long with earlier messages',
      error: {
        code: 'CONTEXT_TOO_LARGE',
        kind: 'free_chat',
        action: 'revise',
        hasEarlierMessages: true,
      },
      expected:
        'Free plan limitThis chat is too long for the free plan. Start a new chat to keep going for free.',
    },
    {
      name: 'a free chat whose first message is too long',
      error: {
        code: 'CONTEXT_TOO_LARGE',
        kind: 'free_chat',
        action: 'revise',
        hasEarlierMessages: false,
      },
      expected:
        'Free plan limitThis message is too long for the free plan. Send a shorter message or a smaller file.',
    },
    {
      name: 'a model the free plan does not offer',
      error: { code: 'MODEL_UNAVAILABLE', kind: 'free_chat', action: 'retry' },
      expected:
        'Free plan limitThis model needs Premium. Choose another model to keep going for free.',
    },
    {
      name: 'a file too large for the free plan',
      error: {
        code: 'ATTACHMENT_TOO_LARGE',
        kind: 'free_chat',
        action: 'revise',
      },
      expected:
        'Free plan limitThis file is too large for the free plan. Remove it or choose a smaller file to keep going for free.',
    },
    {
      name: 'a feature the free plan does not offer',
      error: {
        code: 'SUBSCRIPTION_REQUIRED',
        kind: 'free_chat',
        action: 'stop',
      },
      expected:
        'Free plan limitThis feature needs Premium. Start a new chat to keep going for free.',
    },
    {
      name: 'the free daily limit with its reset time',
      error: {
        code: 'QUOTA_EXHAUSTED',
        kind: 'free_daily',
        action: 'wait',
        resetsAt: RESETS_AT,
      },
      expected: `Daily free limit reachedYou've used today's free messages. Upgrade to Premium to keep chatting, or come back after ${resetLabel}.`,
    },
    {
      name: 'the free daily limit without a reset time',
      error: { code: 'QUOTA_EXHAUSTED', kind: 'free_daily', action: 'wait' },
      expected:
        "Daily free limit reachedYou've used today's free messages. Upgrade to Premium to keep chatting, or come back later.",
    },
  ] as const)('offers only Premium for $name', ({ error, expected }) => {
    const upgrade = vi.fn()
    window.addEventListener(REQUEST_UPGRADE_EVENT, upgrade)
    try {
      const onRetry = vi.fn()
      render(
        <StreamErrorBanner
          error={{ ...error, message: 'raw service log message' }}
          isDarkMode={false}
          onRetry={onRetry}
          onDismiss={vi.fn()}
        />,
      )
      expect(screen.getByRole('alert')).toHaveTextContent(expected)
      expect(
        screen.queryByText(/raw service log message/),
      ).not.toBeInTheDocument()
      expect(screen.getAllByRole('button')).toEqual([
        screen.getByRole('button', { name: 'Upgrade to Premium' }),
        screen.getByRole('button', { name: 'Dismiss error' }),
      ])
      fireEvent.click(
        screen.getByRole('button', { name: 'Upgrade to Premium' }),
      )
      expect(upgrade).toHaveBeenCalledOnce()
      expect(onRetry).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener(REQUEST_UPGRADE_EVENT, upgrade)
    }
  })

  it('explains an authentication failure without blaming connectivity', () => {
    render(
      <StreamErrorBanner
        error={{
          code: 'UNAUTHENTICATED',
          message: 'Authentication is not initialized',
        }}
        isDarkMode={false}
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Unable to confirm your sign-in',
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Sign in again')
    expect(screen.getByRole('alert')).not.toHaveTextContent(
      'Check your internet connection',
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'Expand error details' }),
    )
    expect(screen.getByText('Authentication is not initialized')).toBeVisible()
  })

  it('offers a signed-in account whose sign-in arrived too late to resend, not to sign in again', () => {
    const onRetry = vi.fn()
    render(
      <StreamErrorBanner
        error={{
          code: 'SIGN_IN_UNCONFIRMED',
          action: 'retry',
          message: 'The chat service could not confirm your sign-in in time.',
        }}
        isDarkMode={false}
        onRetry={onRetry}
        onDismiss={vi.fn()}
      />,
    )

    expect(screen.getByRole('alert')).not.toHaveTextContent('Sign in again')
    fireEvent.click(screen.getByRole('button', { name: 'Resend message' }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it('supports resend, details, and dismissal', () => {
    const onRetry = vi.fn()
    const onDismiss = vi.fn()
    render(
      <StreamErrorBanner
        error={CONNECTION_ERROR}
        isDarkMode={false}
        onRetry={onRetry}
        onDismiss={onDismiss}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent('Connection problem')
    fireEvent.click(screen.getByRole('button', { name: 'Resend message' }))
    expect(onRetry).toHaveBeenCalledOnce()
    expect(onDismiss).not.toHaveBeenCalled()

    const expand = screen.getByRole('button', {
      name: 'Expand error details',
    })
    expect(expand).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText(CONNECTION_ERROR.message)).not.toBeInTheDocument()
    fireEvent.click(expand)
    expect(screen.getByText(CONNECTION_ERROR.message)).toBeVisible()
    const collapse = screen.getByRole('button', {
      name: 'Collapse error details',
    })
    expect(collapse).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(collapse)
    expect(screen.queryByText(CONNECTION_ERROR.message)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss error' }))
    expect(onDismiss).toHaveBeenCalledOnce()
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it('disables resend offline and enables it when connectivity returns', () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const onRetry = vi.fn()
    render(
      <StreamErrorBanner
        error={CONNECTION_ERROR}
        isDarkMode={false}
        onRetry={onRetry}
        onDismiss={vi.fn()}
      />,
    )
    const retry = screen.getByRole('button', { name: 'Offline' })
    expect(retry).toBeDisabled()
    fireEvent.click(retry)
    expect(onRetry).not.toHaveBeenCalled()

    online.mockReturnValue(true)
    act(() => window.dispatchEvent(new Event('online')))
    expect(screen.getByRole('button', { name: 'Resend message' })).toBeEnabled()
    fireEvent.click(retry)
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it.each([
    { code: 'KEY_REQUIRED', title: 'Your encryption key is locked' },
    { code: 'KEY_MISMATCH', title: 'Your encryption key is out of date' },
  ])(
    'offers to unlock the key instead of retrying for $code',
    ({ code, title }) => {
      const onRetry = vi.fn()
      const onUnlock = vi.fn()
      render(
        <StreamErrorBanner
          error={{ code, message: 'Unlock your encryption key' }}
          isDarkMode={false}
          onRetry={onRetry}
          onUnlock={onUnlock}
          onDismiss={vi.fn()}
        />,
      )
      expect(screen.getByRole('alert')).toHaveTextContent(title)
      expect(screen.getByRole('alert')).not.toHaveTextContent(
        'The service is having trouble',
      )
      expect(
        screen.queryByRole('button', { name: 'Try again' }),
      ).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Unlock' }))
      expect(onUnlock).toHaveBeenCalledOnce()
      expect(onRetry).not.toHaveBeenCalled()
    },
  )

  it.each([
    { code: 'QUOTA_EXHAUSTED', title: 'Usage limit reached' },
    {
      code: 'CONTEXT_TOO_LARGE',
      title: 'This conversation is too long for the model',
    },
    {
      code: 'MODEL_UNAVAILABLE',
      title: 'This model is unavailable right now',
    },
    {
      code: 'UPSTREAM_REFUSED',
      title: 'The service is having trouble right now',
    },
  ])('explains $code with its own copy', ({ code, title }) => {
    render(
      <StreamErrorBanner
        error={{ ...CONNECTION_ERROR, code }}
        isDarkMode={false}
        onDismiss={vi.fn()}
        onRetry={vi.fn()}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent(title)
    expect(screen.getByRole('alert')).not.toHaveTextContent(
      'Check your internet connection',
    )
  })

  it('points a Bunker job that ran out of time to a longer-running Bunker instead of starting it over', () => {
    render(
      <StreamErrorBanner
        error={{
          code: 'RUN_TIMEOUT',
          action: 'retry',
          message: 'The reply ran out of time',
          usedBunker: true,
        }}
        isDarkMode={false}
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'This job reached the 30-minute limit',
    )
    expect(
      screen.getByRole('link', { name: 'a Bunker of your own' }),
    ).toHaveAttribute('href', 'https://tinfoil.sh/bunkers')
    expect(
      screen.queryByRole('button', { name: /Resend|Try again/ }),
    ).not.toBeInTheDocument()
  })

  it('does not mention files or Bunkers when the reply that ran out of time used none', () => {
    const onRetry = vi.fn()
    render(
      <StreamErrorBanner
        error={{
          code: 'RUN_TIMEOUT',
          action: 'retry',
          message: 'The reply ran out of time',
          usedBunker: false,
        }}
        isDarkMode={false}
        onRetry={onRetry}
        onDismiss={vi.fn()}
      />,
    )
    expect(screen.getByRole('alert')).not.toHaveTextContent(/files|Bunker/i)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it('explains a chat that could not be compacted, and offers to try again', () => {
    const onRetry = vi.fn()
    render(
      <StreamErrorBanner
        error={{
          code: 'COMPACTION_FAILED',
          action: 'retry',
          message: 'The chat could not be compacted to fit the context window',
        }}
        isDarkMode={false}
        onRetry={onRetry}
        onDismiss={vi.fn()}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Earlier messages could not be summarized to make room',
    )
    expect(screen.getByRole('alert')).not.toHaveTextContent(
      'The service is having trouble',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it.each(['RUN_IN_FLIGHT', 'PII_BLOCKED', 'INVALID_STREAM'])(
    'treats %s, which the service answered with, as a service error',
    (code) => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      const onRetry = vi.fn()
      render(
        <StreamErrorBanner
          error={{ code, message: 'Refused' }}
          isDarkMode={false}
          onRetry={onRetry}
          onDismiss={vi.fn()}
        />,
      )
      expect(screen.getByRole('alert')).toHaveTextContent(
        'The service is having trouble right now',
      )
      expect(screen.getByRole('alert')).not.toHaveTextContent(
        'Check your internet connection',
      )
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect(onRetry).toHaveBeenCalledOnce()
    },
  )

  // Codes it has no copy for, including codes a newer harness adds, are
  // explained by what the error asks the client to do.
  it.each([
    {
      code: 'RUN_LOG_FULL',
      action: 'stop',
      title: 'This request could not be completed',
      retry: null,
    },
    {
      code: 'ATTACHMENT_TOO_LARGE',
      action: 'revise',
      title: 'This message cannot be sent as it is',
      retry: null,
    },
    {
      code: 'MAX_TURNS',
      action: 'retry',
      title: 'The service is having trouble right now',
      retry: 'Try again',
    },
    {
      code: 'SPEECH_QUOTA_EXHAUSTED',
      action: 'wait',
      title: 'Usage limit reached',
      retry: null,
    },
    {
      code: 'SESSION_EXPIRED',
      action: 'reauthenticate',
      title: 'Unable to confirm your sign-in',
      retry: 'Try again',
    },
  ] as const)(
    'explains $code by its action, $action',
    ({ code, action, title, retry }) => {
      const onRetry = vi.fn()
      render(
        <StreamErrorBanner
          error={{ code, action, message: 'Refused' }}
          isDarkMode={false}
          onRetry={onRetry}
          onDismiss={vi.fn()}
        />,
      )
      expect(screen.getByRole('alert')).toHaveTextContent(title)
      if (retry) {
        fireEvent.click(screen.getByRole('button', { name: retry }))
        expect(onRetry).toHaveBeenCalledOnce()
      } else {
        expect(
          screen.queryByRole('button', { name: /Resend|Try again/ }),
        ).not.toBeInTheDocument()
      }
    },
  )

  it('holds a retry back for the wait an error it has no copy for names', async () => {
    vi.useFakeTimers()
    try {
      const onRetry = vi.fn()
      render(
        <StreamErrorBanner
          error={{
            code: 'MAX_TURNS',
            action: 'retry',
            message: 'Refused',
            retryAfter: 2,
            timestamp: Date.now(),
          }}
          isDarkMode={false}
          onRetry={onRetry}
          onDismiss={vi.fn()}
        />,
      )
      const retry = screen.getByRole('button', { name: 'Try again in 2s' })
      expect(retry).toBeDisabled()
      fireEvent.click(retry)
      expect(onRetry).not.toHaveBeenCalled()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000)
      })
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect(onRetry).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('names when the limit an error it has no copy for waits on resets', () => {
    const resetsAt = '2026-07-24T11:00:00Z'
    const label = new Date(resetsAt).toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
    })
    render(
      <StreamErrorBanner
        error={{
          code: 'SPEECH_QUOTA_EXHAUSTED',
          action: 'wait',
          resetsAt,
          message: 'Refused',
        }}
        isDarkMode={false}
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      `The limit resets at ${label}.`,
    )
  })

  it('offers to unlock the key for a code it has no copy for whose action is unlock', () => {
    const onUnlock = vi.fn()
    render(
      <StreamErrorBanner
        error={{ code: 'KEY_ROTATED', action: 'unlock', message: 'Refused' }}
        isDarkMode={false}
        onRetry={vi.fn()}
        onUnlock={onUnlock}
        onDismiss={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }))
    expect(onUnlock).toHaveBeenCalledOnce()
  })

  it.each([undefined, 'CONNECTION'])(
    'treats a failure without a response (code %s) as a connection problem',
    (code) => {
      render(
        <StreamErrorBanner
          error={{ code, message: 'Failed to fetch' }}
          isDarkMode={false}
          onRetry={vi.fn()}
          onDismiss={vi.fn()}
        />,
      )
      expect(screen.getByRole('alert')).toHaveTextContent('Connection problem')
      expect(
        screen.getByRole('button', { name: 'Resend message' }),
      ).toBeEnabled()
    },
  )

  it.each([undefined, 'CONNECTION', 'STREAM_INTERRUPTED', 'RATE_LIMITED'])(
    'explains the resend its action offers for code %s',
    (code) => {
      render(
        <StreamErrorBanner
          error={{ code, message: 'Failed to fetch' }}
          isDarkMode={false}
          onRetry={vi.fn()}
          onDismiss={vi.fn()}
        />,
      )
      expect(
        screen.getByRole('button', { name: 'Resend message' }),
      ).toBeEnabled()
      expect(screen.getByRole('alert')).toHaveTextContent(
        /resend your message\. Your message was not lost\./,
      )
      expect(screen.getByRole('alert')).not.toHaveTextContent(/reconnect/i)
    },
  )

  it.each([
    { code: 'QUOTA_EXHAUSTED', withRetry: true },
    { code: 'THREAD_TOO_LARGE', withRetry: true },
    { code: 'STREAM_INTERRUPTED', withRetry: false },
  ])(
    'keeps details and dismiss available without a retry action for $code',
    ({ code, withRetry }) => {
      render(
        <StreamErrorBanner
          error={{ ...CONNECTION_ERROR, code }}
          isDarkMode={false}
          onDismiss={vi.fn()}
          onRetry={withRetry ? vi.fn() : undefined}
        />,
      )
      expect(screen.getAllByRole('button')).toHaveLength(2)
      fireEvent.click(
        screen.getByRole('button', { name: 'Expand error details' }),
      )
      expect(screen.getByText(CONNECTION_ERROR.message)).toBeVisible()
      expect(
        screen.getByRole('button', { name: 'Dismiss error' }),
      ).toBeEnabled()
    },
  )

  it('explains a reply this device could not store without offering to resend it', () => {
    render(
      <StreamErrorBanner
        error={{
          code: 'LOCAL_SAVE_FAILED',
          message: 'This chat could not be saved on this device.',
        }}
        isDarkMode={false}
        onDismiss={vi.fn()}
        onRetry={vi.fn()}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'This chat could not be saved on this device',
    )
    expect(screen.getByRole('alert')).not.toHaveTextContent(
      'Connection problem',
    )
    expect(
      screen.queryByRole('button', { name: 'Resend message' }),
    ).not.toBeInTheDocument()
  })

  it('counts down a requested wait before allowing a resend', async () => {
    vi.useFakeTimers()
    try {
      const onRetry = vi.fn()
      render(
        <StreamErrorBanner
          error={{
            code: 'RATE_LIMITED',
            message: 'Chat access is busy; retry shortly',
            retryAfter: 3,
            timestamp: Date.now(),
          }}
          isDarkMode={false}
          onDismiss={vi.fn()}
          onRetry={onRetry}
        />,
      )
      const alert = screen.getByRole('alert')
      expect(alert).toHaveTextContent('Too many requests right now')
      // The countdown changes every second, so it stays out of what is
      // announced.
      expect(alert).not.toHaveTextContent('Resend in')
      const retry = screen.getByRole('button', { name: 'Resend in 3s' })
      expect(retry).toBeDisabled()
      fireEvent.click(retry)
      expect(onRetry).not.toHaveBeenCalled()

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000)
      })
      expect(
        screen.getByRole('button', { name: 'Resend in 2s' }),
      ).toBeDisabled()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000)
      })
      const ready = screen.getByRole('button', { name: 'Resend message' })
      expect(ready).toBeEnabled()
      fireEvent.click(ready)
      expect(onRetry).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('names when an hourly cap resets and offers no retry', () => {
    const resetsAt = '2026-07-24T11:00:00Z'
    const label = new Date(resetsAt).toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
    })
    render(
      <StreamErrorBanner
        error={{
          code: 'QUOTA_EXHAUSTED',
          kind: 'hourly',
          resetsAt,
          message: 'The hourly usage limit is reached',
        }}
        isDarkMode={false}
        onDismiss={vi.fn()}
        onRetry={vi.fn()}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Usage limit reached')
    expect(screen.getByRole('alert')).toHaveTextContent(
      `Your limit resets at ${label}.`,
    )
    expect(
      screen.queryByRole('button', { name: /Resend|Try again/ }),
    ).not.toBeInTheDocument()
  })

  it('sends the user to add API credits once those paying past the hourly limit run out', () => {
    render(
      <StreamErrorBanner
        error={{
          code: 'QUOTA_EXHAUSTED',
          kind: 'credits',
          action: 'stop',
          message: 'The API credits can no longer pay',
        }}
        isDarkMode={false}
        onDismiss={vi.fn()}
        onRetry={vi.fn()}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('API credits ran out')
    expect(
      screen.getByRole('link', { name: 'Add API credits' }),
    ).toHaveAttribute('href', 'https://dash.tinfoil.sh/?tab=billing#credits')
    expect(
      screen.queryByRole('button', {
        name: /Resend|Try again|Upgrade to Premium/,
      }),
    ).not.toBeInTheDocument()
  })

  it("shows a document failure's own explanation", () => {
    const message =
      'Could not extract content from the document. Try exporting it again or uploading a text version.'
    render(
      <StreamErrorBanner
        error={{
          code: 'UPSTREAM_REFUSED',
          upstreamCode: 'document_extraction_failed',
          message,
        }}
        isDarkMode={false}
        onDismiss={vi.fn()}
        onRetry={vi.fn()}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'A document could not be processed',
    )
    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
  })
})
