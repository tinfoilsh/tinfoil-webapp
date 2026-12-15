import { URLFetchProcess } from '@/components/chat/renderers/components/URLFetchProcess'
import { WebSearchProcess } from '@/components/chat/renderers/components/WebSearchProcess'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

describe('web search and fetch prompt-injection indicators', () => {
  it('shows per-page screening outcomes when expanded and omits them for legacy fetches', () => {
    render(
      <URLFetchProcess
        urlFetches={[
          {
            id: 'f1',
            url: 'https://clean.example/docs',
            status: 'completed',
            injectionCheck: 'passed',
          },
          {
            id: 'f2',
            url: 'https://unchecked.example/page',
            status: 'completed',
            injectionCheck: 'unchecked',
          },
          {
            id: 'f3',
            url: 'https://evil.example/inject',
            status: 'blocked',
            injectionCheck: 'blocked',
          },
          {
            id: 'f4',
            url: 'https://down.example/failclosed',
            status: 'failed',
            injectionCheck: 'unavailable',
          },
          {
            id: 'f5',
            url: 'https://legacy.example/old',
            status: 'completed',
          },
        ]}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /Read 3 links/i }))

    expect(screen.getByText('No prompt injection detected')).toBeInTheDocument()
    expect(screen.getByText('Content not checked')).toBeInTheDocument()
    expect(screen.getByText('Prompt injection detected')).toBeInTheDocument()
    expect(screen.getByText('Check unavailable')).toBeInTheDocument()
    expect(
      screen.getByText('legacy.example/old').closest('div')?.textContent,
    ).toBe('legacy.example/old')
  })

  it('shows screening summary on searches including fail-closed unavailability', () => {
    const { rerender } = render(
      <WebSearchProcess
        webSearch={{
          query: 'tinfoil',
          status: 'completed',
          promptInjection: { status: 'passed', passed: 1 },
          sources: [
            {
              url: 'https://tinfoil.sh',
              title: 'Tinfoil',
              injectionCheck: 'passed',
            },
          ],
        }}
      />,
    )

    expect(screen.getAllByText('No prompt injection detected')).toHaveLength(2)

    rerender(
      <WebSearchProcess
        webSearch={{
          query: 'tinfoil',
          status: 'failed',
          promptInjection: { status: 'unavailable' },
          sources: [],
        }}
      />,
    )

    expect(
      screen.getByText(/Search failed — Check unavailable/i),
    ).toBeInTheDocument()
  })
})
