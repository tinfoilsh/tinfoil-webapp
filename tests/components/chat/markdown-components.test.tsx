import { addCitationSource } from '@/components/chat/renderers/components/citation-url'
import { MessageContent } from '@/components/chat/renderers/components/MessageContent'
import { harnessAPI } from '@/services/harness/runtime'
import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const fetchFavicon = vi.fn<(url: string) => Promise<{ status: string }>>()

beforeEach(() => {
  fetchFavicon.mockReset().mockImplementation(async () => {
    throw new Error('Unexpected favicon lookup')
  })
  vi.mocked(harnessAPI().client.post).mockImplementation(
    async (path: string, input: unknown) => {
      if (path !== '/v1/metadata/favicon')
        throw new Error(`Unexpected request: ${path}`)
      return fetchFavicon((input as { url: string }).url)
    },
  )
})

describe('Markdown citations', () => {
  it.each([
    {
      isStreaming: true,
      url: 'https://streaming.test/article',
      domain: 'streaming',
    },
    {
      isStreaming: false,
      url: 'https://finished.test/article',
      domain: 'finished',
    },
  ])(
    'renders citation links as pills (streaming: $isStreaming)',
    async ({ isStreaming, url, domain }) => {
      const citationUrlTitles = new Map([[url, 'Example']])
      fetchFavicon.mockImplementationOnce(async (requested) => {
        expect(requested).toBe(url)
        return { status: 'missing' }
      })
      await act(async () => {
        render(
          <MessageContent
            content={`[source](${url})\n\n[Ordinary source](https://ordinary.test/page)`}
            isDarkMode={false}
            isStreaming={isStreaming}
            citationUrlTitles={citationUrlTitles}
          />,
        )
      })
      expect(fetchFavicon).toHaveBeenCalledExactlyOnceWith(url)
      const citation = screen.getByRole('link', { name: domain })
      expect(citation).toHaveAttribute('href', url)
      expect(citation).toHaveClass('align-middle', 'leading-none')
      const ordinary = screen.getByRole('link', { name: 'Ordinary source' })
      expect(ordinary).toHaveAttribute('href', 'https://ordinary.test/page')
      expect(ordinary).not.toHaveClass('align-middle')
    },
  )

  it('matches citation URLs across cosmetic URL differences and encoded paths', async () => {
    const citationUrlTitles = new Map<string, string>()
    addCitationSource(citationUrlTitles, 'https://root.test', 'Root')
    addCitationSource(citationUrlTitles, 'https://wiki.test/Caf%c3%a9', 'Cafe')
    addCitationSource(
      citationUrlTitles,
      'https://docs.test/%7euser/guide',
      'Docs',
    )
    addCitationSource(citationUrlTitles, 'https://news.test/story?q=1', 'News')
    fetchFavicon.mockResolvedValue({ status: 'missing' })
    await act(async () => {
      render(
        <MessageContent
          content={[
            '[Root](https://root.test/)',
            '[Cafe](https://wiki.test/Café)',
            '[Docs](https://docs.test/~user/guide)',
            '[News](http://www.news.test/story/?utm_source=exa&q=1#top)',
            '[Other](https://other.test/page)',
          ].join(' ')}
          isDarkMode={false}
          isStreaming={false}
          citationUrlTitles={citationUrlTitles}
        />,
      )
    })
    expect(screen.getByRole('link', { name: 'root' })).toHaveAttribute(
      'href',
      'https://root.test/',
    )
    expect(screen.getByRole('link', { name: 'wiki' })).toHaveAttribute(
      'href',
      'https://wiki.test/Caf%C3%A9',
    )
    expect(screen.getByRole('link', { name: 'docs' })).toHaveAttribute(
      'href',
      'https://docs.test/~user/guide',
    )
    expect(screen.getByRole('link', { name: 'news' })).toHaveAttribute(
      'href',
      'http://www.news.test/story/?utm_source=exa&q=1#top',
    )
    const ordinary = screen.getByRole('link', { name: 'Other' })
    expect(ordinary).toHaveAttribute('href', 'https://other.test/page')
    expect(ordinary).not.toHaveClass('align-middle')
  })
})
