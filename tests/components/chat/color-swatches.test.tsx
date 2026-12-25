import { MessageContent } from '@/components/chat/renderers/components/MessageContent'
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

function swatchesIn(container: HTMLElement) {
  return Array.from(
    container.querySelectorAll<HTMLElement>('[data-color-swatch]'),
  )
}

describe('hex color swatches in rendered markdown', () => {
  it('renders decorative swatches before 6- and 8-digit hex codes in prose, bold, inline code, and tables', () => {
    const markdown = [
      '| Token | Hex |',
      '| --- | --- |',
      '| accent | **#004444** |',
      '| surface | `#f9f8f6` |',
      '',
      'Translucent overlay #05252e80 in prose.',
    ].join('\n')

    const { container } = render(
      <MessageContent content={markdown} isDarkMode={false} />,
    )

    const swatches = swatchesIn(container)
    expect(swatches.map((el) => el.dataset.colorSwatch)).toEqual([
      '#004444',
      '#f9f8f6',
      '#05252e80',
    ])
    for (const swatch of swatches) {
      expect(swatch).toHaveAttribute('aria-hidden', 'true')
      expect(swatch.textContent).toBe('')
      expect(swatch.style.backgroundColor).not.toBe('')
    }
  })

  it('skips fenced code blocks, links, 3-digit hashes, and non-boundary tokens', () => {
    const markdown = [
      'Issue #123 and #abc, link [anchor](https://example.com/#004444),',
      'embedded foo#004444, double ##004444, entity &#004444, and overlong #0044441.',
      '',
      '```css',
      ':root { --accent: #004444; }',
      '```',
    ].join('\n')

    const { container } = render(
      <MessageContent content={markdown} isDarkMode={false} />,
    )

    expect(swatchesIn(container)).toHaveLength(0)
  })

  it('keeps swatches intact when streaming fade wraps words', () => {
    const { container } = render(
      <MessageContent
        content="Brand color #004444 streaming."
        isDarkMode={false}
        isStreaming
      />,
    )

    const swatches = swatchesIn(container)
    expect(swatches.map((el) => el.dataset.colorSwatch)).toEqual(['#004444'])
    expect(swatches[0]).toHaveAttribute('aria-hidden', 'true')
  })
})
