import { URLFetchProcess } from '@/components/chat/renderers/components/URLFetchProcess'
import { WebSearchProcess } from '@/components/chat/renderers/components/WebSearchProcess'
import { WorkProcess } from '@/components/chat/renderers/components/WorkProcess'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { client } from '../../harness-fixture'

beforeEach(() => {
  client.post.mockImplementation(async (path: string) => {
    if (path !== '/v1/metadata/favicon')
      throw new Error(`Unexpected request: ${path}`)
    return { status: 'missing', favicon_bytes: '', favicon_content_type: '' }
  })
})

function detailsOf(button: HTMLElement): HTMLElement {
  const details = document.getElementById(
    button.getAttribute('aria-controls') ?? '',
  )
  expect(details).not.toBeNull()
  return details as HTMLElement
}

describe('web search and fetch prompt-injection indicators', () => {
  it('shows one footer summary for uniformly passed fetches and per-page outcomes when mixed', () => {
    const { rerender } = render(
      <URLFetchProcess
        urlFetches={[
          {
            id: 'f1',
            url: 'https://clean.example/one',
            status: 'completed',
            injectionCheck: 'passed',
          },
          {
            id: 'f2',
            url: 'https://clean.example/two',
            status: 'completed',
            injectionCheck: 'passed',
          },
        ]}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /Read 2 links/i }))
    expect(screen.getAllByText('No prompt injection detected')).toHaveLength(1)

    rerender(
      <URLFetchProcess
        urlFetches={[
          {
            id: 'f1',
            url: 'https://clean.example/docs',
            status: 'completed',
            injectionCheck: 'passed',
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

    expect(screen.getByText('No prompt injection detected')).toBeInTheDocument()
    expect(screen.getByText('Prompt injection detected')).toBeInTheDocument()
    expect(screen.getByText('Check unavailable')).toBeInTheDocument()
    expect(
      screen.getByText('legacy.example/old').closest('div')?.textContent,
    ).toBe('legacy.example/old')
  })

  it('keeps the search header free of the screening label and summarizes it in the expanded footer', () => {
    const { rerender } = render(
      <WebSearchProcess
        webSearch={{
          query: 'tinfoil',
          status: 'completed',
          promptInjection: { status: 'passed', passed: 2 },
          sources: [
            {
              url: 'https://tinfoil.sh',
              title: 'Tinfoil',
              injectionCheck: 'passed',
            },
            {
              url: 'https://docs.tinfoil.sh',
              title: 'Tinfoil Docs',
              injectionCheck: 'passed',
            },
          ],
        }}
      />,
    )

    const header = screen.getByRole('button', {
      name: 'Searched the web for "tinfoil"',
    })
    expect(header).not.toHaveTextContent('No prompt injection detected')

    fireEvent.click(header)
    const details = detailsOf(header)
    expect(details).not.toHaveAttribute('inert')
    expect(
      within(details).getAllByText('No prompt injection detected'),
    ).toHaveLength(1)

    rerender(
      <WebSearchProcess
        webSearch={{
          query: 'tinfoil',
          status: 'completed',
          promptInjection: { status: 'passed', passed: 1, blocked: 1 },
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

    expect(
      within(details).queryByText('No prompt injection detected'),
    ).not.toBeInTheDocument()
    expect(
      within(details).getByText('Prompt injection detected'),
    ).toBeInTheDocument()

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

  it('places one prompt-injection summary at the bottom of WorkProcess once the run finishes', () => {
    const blocks = [
      {
        type: 'thinking' as const,
        id: 't0',
        content: 'Planning searches.',
        isThinking: false,
        duration: 1.2,
      },
      {
        type: 'web_search' as const,
        id: 's1',
        state: {
          query: 'tinfoil proxy verified local proxy',
          status: 'completed' as const,
          promptInjection: { status: 'passed' as const, passed: 2 },
          sources: [
            {
              url: 'https://github.com/tinfoilsh/tinfoil-proxy',
              title: 'Tinfoil Proxy',
              injectionCheck: 'passed' as const,
            },
            {
              url: 'https://docs.tinfoil.sh/proxy',
              title: 'Proxy Docs',
              injectionCheck: 'passed' as const,
            },
          ],
        },
      },
      {
        type: 'web_search' as const,
        id: 's2',
        state: {
          query: 'tinfoil EHBP',
          status: 'completed' as const,
          promptInjection: { status: 'passed' as const, passed: 1 },
          sources: [
            {
              url: 'https://github.com/tinfoilsh/encrypted-http-body-protocol',
              title: 'EHBP',
              injectionCheck: 'passed' as const,
            },
          ],
        },
      },
      {
        type: 'url_fetches' as const,
        id: 'u1',
        fetches: [
          {
            id: 'f1',
            url: 'https://docs.tinfoil.sh/proxy',
            status: 'completed' as const,
            injectionCheck: 'passed' as const,
          },
        ],
      },
    ]

    const { rerender } = render(
      <WorkProcess blocks={blocks} isActive={true} isDarkMode={false} />,
    )

    const groupHeader = screen.getAllByRole('button')[0]
    fireEvent.click(groupHeader)
    const groupDetails = detailsOf(groupHeader)

    // While the run is still active, neither the group box nor its individual
    // passed steps show a passed footer yet.
    const groupBox = groupDetails.firstElementChild
      ?.firstElementChild as HTMLElement
    expect(groupBox.children).toHaveLength(blocks.length)
    expect(
      within(groupDetails).queryByText('No prompt injection detected'),
    ).not.toBeInTheDocument()

    rerender(
      <WorkProcess blocks={blocks} isActive={false} isDarkMode={false} />,
    )

    expect(groupBox.children).toHaveLength(blocks.length + 1)
    expect(
      within(groupDetails).getAllByText('No prompt injection detected'),
    ).toHaveLength(1)
    expect(groupBox.lastElementChild?.textContent).toBe(
      'No prompt injection detected',
    )
    expect(
      within(groupDetails).getByRole('button', {
        name: 'Searched the web for "tinfoil proxy verified local proxy"',
      }),
    ).toBeInTheDocument()
    expect(
      within(groupDetails).getByRole('button', {
        name: 'Searched the web for "tinfoil EHBP"',
      }),
    ).toBeInTheDocument()
  })

  it('surfaces blocked or unavailable fetch outcomes in the WorkProcess footer without false positives', () => {
    const { rerender } = render(
      <WorkProcess
        blocks={[
          {
            type: 'web_search',
            id: 's1',
            state: {
              query: 'safe query',
              status: 'completed',
              promptInjection: { status: 'passed', passed: 1 },
              sources: [
                {
                  url: 'https://safe.example',
                  title: 'Safe',
                  injectionCheck: 'passed',
                },
              ],
            },
          },
          {
            type: 'url_fetches',
            id: 'u1',
            fetches: [
              {
                id: 'f1',
                url: 'https://safe.example',
                status: 'completed',
                injectionCheck: 'passed',
              },
              {
                id: 'f2',
                url: 'https://evil.example',
                status: 'blocked',
                injectionCheck: 'blocked',
              },
            ],
          },
        ]}
        isActive={false}
        isDarkMode={false}
      />,
    )

    const groupHeader = screen.getAllByRole('button')[0]
    fireEvent.click(groupHeader)
    const groupBox = detailsOf(groupHeader).firstElementChild
      ?.firstElementChild as HTMLElement

    expect(groupBox.lastElementChild).toHaveTextContent(
      'Prompt injection detected',
    )
    expect(groupBox.lastElementChild).not.toHaveTextContent(
      'No prompt injection detected',
    )

    // A blocked search already states the reason in its own step header, so the
    // group does not repeat a footer row or claim screening passed.
    rerender(
      <WorkProcess
        blocks={[
          {
            type: 'web_search',
            id: 's1',
            state: {
              query: 'safe query',
              status: 'completed',
              promptInjection: { status: 'passed', passed: 1 },
              sources: [
                {
                  url: 'https://safe.example',
                  title: 'Safe',
                  injectionCheck: 'passed',
                },
              ],
            },
          },
          {
            type: 'web_search',
            id: 's2',
            state: {
              query: 'bad query',
              status: 'blocked',
              promptInjection: { status: 'blocked', blocked: 1 },
              sources: [],
            },
          },
        ]}
        isActive={false}
        isDarkMode={false}
      />,
    )

    expect(groupBox.children).toHaveLength(2)
    expect(groupBox.lastElementChild).toHaveTextContent(
      'Web search blocked — Prompt injection detected',
    )
    expect(
      within(groupBox).queryByText('Prompt injection detected'),
    ).not.toBeInTheDocument()

    // Expanding the passing sibling search still shows its own screening status.
    const safeSearchButton = within(groupBox).getByRole('button', {
      name: 'Searched the web for "safe query"',
    })
    fireEvent.click(safeSearchButton)
    expect(
      within(detailsOf(safeSearchButton)).getByText(
        'No prompt injection detected',
      ),
    ).toBeInTheDocument()

    // A fetch with an unavailable check surfaces Check unavailable in the footer.
    rerender(
      <WorkProcess
        blocks={[
          {
            type: 'thinking',
            id: 't0',
            content: 'Checking docs.',
            isThinking: false,
            duration: 1,
          },
          {
            type: 'url_fetches',
            id: 'u2',
            fetches: [
              {
                id: 'f3',
                url: 'https://down.example',
                status: 'failed',
                injectionCheck: 'unavailable',
              },
            ],
          },
        ]}
        isActive={false}
        isDarkMode={false}
      />,
    )

    expect(groupBox.lastElementChild).toHaveTextContent('Check unavailable')
  })

  it('omits the WorkProcess screening footer when screening is disabled or unscreened', () => {
    const { rerender } = render(
      <WorkProcess
        blocks={[
          {
            type: 'thinking',
            id: 't0',
            content: 'Thinking.',
            isThinking: false,
            duration: 1,
          },
          {
            type: 'web_search',
            id: 's1',
            state: {
              query: 'news',
              status: 'completed',
              promptInjection: { status: 'disabled' },
              sources: [
                {
                  url: 'https://news.example',
                  title: 'News',
                  injectionCheck: 'disabled',
                },
              ],
            },
          },
        ]}
        isActive={false}
        isDarkMode={false}
      />,
    )

    expect(
      screen.queryByText('No prompt injection detected'),
    ).not.toBeInTheDocument()

    rerender(
      <WorkProcess
        blocks={[
          {
            type: 'web_search',
            id: 's1',
            state: {
              query: 'screened',
              status: 'completed',
              promptInjection: { status: 'passed', passed: 1 },
              sources: [
                {
                  url: 'https://a.example',
                  title: 'A',
                  injectionCheck: 'passed',
                },
              ],
            },
          },
          {
            type: 'web_search',
            id: 's2',
            state: {
              query: 'legacy',
              status: 'completed',
              sources: [{ url: 'https://b.example', title: 'B' }],
            },
          },
        ]}
        isActive={false}
        isDarkMode={false}
      />,
    )

    const groupHeader = screen.getAllByRole('button')[0]
    fireEvent.click(groupHeader)
    const groupBox = detailsOf(groupHeader).firstElementChild
      ?.firstElementChild as HTMLElement
    expect(groupBox.children).toHaveLength(2)
    expect(groupBox.lastElementChild?.textContent).not.toBe(
      'No prompt injection detected',
    )
  })
})
