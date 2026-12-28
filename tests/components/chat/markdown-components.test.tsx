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
      label: 'Example report',
    },
    {
      isStreaming: false,
      url: 'https://finished.test/article',
      label: 'Finished guide',
    },
  ])(
    'renders citation links as pills keeping their link title (streaming: $isStreaming)',
    async ({ isStreaming, url, label }) => {
      const citationUrlTitles = new Map([[url, 'Example']])
      fetchFavicon.mockImplementationOnce(async (requested) => {
        expect(requested).toBe(url)
        return { status: 'missing' }
      })
      await act(async () => {
        render(
          <MessageContent
            content={`[${label}](${url})\n\n[Ordinary source](https://ordinary.test/page)`}
            isDarkMode={false}
            isStreaming={isStreaming}
            citationUrlTitles={citationUrlTitles}
          />,
        )
      })
      expect(fetchFavicon).toHaveBeenCalledExactlyOnceWith(url)
      const citation = screen.getByRole('link', { name: label })
      expect(citation).toHaveAttribute('href', url)
      expect(citation).toHaveClass('align-middle', 'leading-none')
      const ordinary = screen.getByRole('link', { name: 'Ordinary source' })
      expect(ordinary).toHaveAttribute('href', 'https://ordinary.test/page')
      expect(ordinary).not.toHaveClass('align-middle')
    },
  )

  it('distinguishes separate links on the same domain using their titles', async () => {
    const first = 'https://github.com/org/truehdd'
    const second = 'https://github.com/org/cavern'
    const citationUrlTitles = new Map<string, string>()
    addCitationSource(citationUrlTitles, first, 'truehdd - TrueHD decoder')
    addCitationSource(citationUrlTitles, second, 'Cavern - Spatial audio')
    fetchFavicon.mockResolvedValue({ status: 'missing' })

    await act(async () => {
      render(
        <MessageContent
          content={`- [truehdd](${first}) decodes Atmos.\n- [Cavern](${second}) renders objects.`}
          isDarkMode={false}
          isStreaming={false}
          citationUrlTitles={citationUrlTitles}
        />,
      )
    })

    const truehdd = screen.getByRole('link', { name: 'truehdd' })
    const cavern = screen.getByRole('link', { name: 'Cavern' })
    expect(truehdd).toHaveAttribute('href', first)
    expect(truehdd).toHaveClass('align-middle')
    expect(cavern).toHaveAttribute('href', second)
    expect(cavern).toHaveClass('align-middle')
  })

  it('falls back to domain for bare URLs and numeric markers, and wraps long prose links', async () => {
    const bareUrl = 'https://github.com/org/truehdd'
    const numberedUrl = 'https://docs.example.com/spec'
    const longUrl = 'https://research.example.com/paper'
    const longTitle =
      'A lengthy descriptive paper title that should wrap naturally as prose'
    const citationUrlTitles = new Map<string, string>()
    addCitationSource(citationUrlTitles, bareUrl, 'truehdd')
    addCitationSource(citationUrlTitles, numberedUrl, 'Spec')
    addCitationSource(citationUrlTitles, longUrl, 'Paper')
    fetchFavicon.mockResolvedValue({ status: 'missing' })

    await act(async () => {
      render(
        <MessageContent
          content={`Bare [${bareUrl}](${bareUrl}) and [[1]](${numberedUrl}) and [${longTitle}](${longUrl})`}
          isDarkMode={false}
          isStreaming={false}
          citationUrlTitles={citationUrlTitles}
        />,
      )
    })

    const barePill = screen.getByRole('link', { name: 'github' })
    expect(barePill).toHaveAttribute('href', bareUrl)
    expect(barePill).toHaveClass('align-middle')

    const numberedPill = screen.getByRole('link', { name: 'example' })
    expect(numberedPill).toHaveAttribute('href', numberedUrl)
    expect(numberedPill).toHaveClass('align-middle')

    const longLink = screen.getByRole('link', { name: longTitle })
    expect(longLink).toHaveAttribute('href', longUrl)
    expect(longLink).not.toHaveClass('align-middle')
  })

  it('keeps URL-prefixed prose as a regular wrapping link instead of a domain pill', async () => {
    const url = 'https://github.com/org/truehdd'
    const prose =
      'https://github.com/org/truehdd is an experimental Atmos decoder'
    const citationUrlTitles = new Map<string, string>()
    addCitationSource(citationUrlTitles, url, 'truehdd')
    fetchFavicon.mockResolvedValue({ status: 'missing' })

    await act(async () => {
      render(
        <MessageContent
          content={`Read [${prose}](${url}).`}
          isDarkMode={false}
          isStreaming={false}
          citationUrlTitles={citationUrlTitles}
        />,
      )
    })

    const link = screen.getByRole('link', { name: prose })
    expect(link).toHaveAttribute('href', url)
    expect(link).not.toHaveClass('align-middle')
  })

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
    for (const [name, href] of [
      ['Root', 'https://root.test/'],
      ['Cafe', 'https://wiki.test/Caf%C3%A9'],
      ['Docs', 'https://docs.test/~user/guide'],
      ['News', 'http://www.news.test/story/?utm_source=exa&q=1#top'],
    ]) {
      const link = screen.getByRole('link', { name })
      expect(link).toHaveAttribute('href', href)
      expect(link).toHaveClass('align-middle')
    }
    const ordinary = screen.getByRole('link', { name: 'Other' })
    expect(ordinary).toHaveAttribute('href', 'https://other.test/page')
    expect(ordinary).not.toHaveClass('align-middle')
  })
})
