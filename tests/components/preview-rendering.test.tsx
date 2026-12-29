// @vitest-environment jsdom
import {
  ArtifactPreviewPanel,
  OPEN_ARTIFACT_PREVIEW_EVENT,
  widget as artifactWidget,
} from '@/components/chat/genui/widgets/ArtifactPreview'
import { MessageContent } from '@/components/chat/renderers/components/MessageContent'
import { CodeBlock } from '@/components/code-block'
import { MermaidPreview } from '@/components/preview/mermaid-preview'
import {
  MERMAID_PREVIEW_URL,
  SANDBOX_PREVIEW_URL,
  useSandboxRunner,
  type SandboxRun,
} from '@/components/preview/sandbox-frame'
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { client, signIn } from '../harness-fixture'

beforeEach(() =>
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  ),
)
afterEach(() => {
  cleanup()
})

const MAX_OUTPUT_LINES = 1000
const MAX_OUTPUT_CHARACTERS = 100_000

const IMAGE_RUN: SandboxRun = {
  type: 'tinfoil-sandbox-run',
  kind: 'artifact',
  instanceId: 'image-run',
  html: '<p>Images</p>',
}

function ImageBridgeFrame() {
  const ref = useRef<HTMLIFrameElement>(null)
  const sandbox = useSandboxRunner(ref, IMAGE_RUN)
  return <iframe ref={ref} src={sandbox.src} title="Images" />
}

/** In-origin runner frames embed their payload as a JSON data block in srcdoc. */
function runnerData(frame: HTMLIFrameElement): Record<string, unknown> {
  const document = new DOMParser().parseFromString(frame.srcdoc, 'text/html')
  return JSON.parse(document.getElementById('data')!.textContent!)
}

/** Sandbox frames receive one run message after announcing themselves ready. */
// Later ready messages are ignored by the hook, so remember the run per frame.
const sandboxRuns = new WeakMap<HTMLIFrameElement, Record<string, unknown>>()
function sandboxRun(frame: HTMLIFrameElement): Record<string, unknown> {
  const remembered = sandboxRuns.get(frame)
  if (remembered) return remembered
  const post = vi.spyOn(frame.contentWindow!, 'postMessage')
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: {
          type: 'tinfoil-sandbox-ready',
          nonce: new URL(frame.src).hash.slice(1),
        },
      }),
    )
  })
  const [message, targetOrigin] = post.mock.calls.at(-1)!
  expect(targetOrigin).toBe('*')
  post.mockRestore()
  sandboxRuns.set(frame, message as Record<string, unknown>)
  return message as Record<string, unknown>
}

function instanceIdOf(frame: HTMLIFrameElement): string {
  return (frame.srcdoc ? runnerData(frame) : sandboxRun(frame))
    .instanceId as string
}

function previewMessage(
  frame: HTMLIFrameElement,
  type: string,
  value: Record<string, unknown>,
) {
  const instanceId = instanceIdOf(frame)
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: { type, instanceId, ...value },
      }),
    )
  })
}

describe('message formatting', () => {
  it('keeps document markup out while preserving formatting, math and code', async () => {
    const content = [
      '<p>Text<sup>2</sup><br>Next line</p>',
      '<iframe srcdoc="&lt;p>Nested document&lt;/p>"></iframe>',
      '<object data="https://example.com"></object><embed src="https://example.com">',
      '<style>body { color: red }</style><script type="application/json">{}</script>',
      '<div style="position: fixed" onmouseover="return false">Content</div>',
      '$$x^2$$',
      '```math\nx+1\n```',
      '```javascript\nconst value = 1;\n```',
      '| A | B |\n| - | - |\n| 1 | 2 |',
      '[Example](https://example.com)',
    ].join('\n\n')
    const { container, getByRole, getByText, getByLabelText } = render(
      <MessageContent content={content} isDarkMode={false} />,
    )
    await waitFor(() =>
      expect(container.querySelectorAll('.katex')).toHaveLength(2),
    )
    expect(
      container.querySelector('iframe, object, embed, style, script'),
    ).toBeNull()
    expect(getByText('Content')).not.toHaveAttribute('style')
    expect(getByText('Content')).not.toHaveAttribute('onmouseover')
    expect(container.querySelector('sup')).toHaveTextContent('2')
    expect(container.querySelector('br')).not.toBeNull()
    expect(getByRole('table')).toHaveTextContent('A')
    expect(getByRole('link', { name: 'Example' })).toHaveAttribute(
      'href',
      'https://example.com/',
    )
    expect(getByLabelText('Code block, javascript')).toHaveTextContent(
      'const value = 1;',
    )
  })
})

function previewedSvg(code: string) {
  const { getByRole } = render(<CodeBlock code={code} language="svg" />)
  const image = getByRole('img', { name: 'SVG preview' }) as HTMLImageElement
  return new DOMParser().parseFromString(
    decodeURIComponent(image.src.slice(image.src.indexOf(',') + 1)),
    'image/svg+xml',
  )
}

describe('code previews', () => {
  it.each([
    ['json', '{\n  "answer": 42,\n  "ready": true\n}'],
    ['markdown', '# Answer\n\nThe completed response.'],
    [
      'svg',
      '<svg xmlns="http://www.w3.org/2000/svg">\n<circle r="10"/>\n</svg>',
    ],
    ['css', 'body {\n  color: blue;\n  background: white;\n}'],
  ])(
    'keeps streamed %s code visible until the reader opens its preview',
    (language, code) => {
      const content = `\`\`\`${language}\n${code}\n\`\`\``
      const view = (isStreaming: boolean) => (
        <MessageContent
          content={content}
          isDarkMode={false}
          isStreaming={isStreaming}
        />
      )
      const { container, getByRole, rerender } = render(view(true))
      const codeBlock = container.querySelector('pre')!
      expect(codeBlock).toHaveTextContent(code.replace(/\s+/g, ' ').trim())

      rerender(view(false))

      expect(container.querySelector('pre')).toBe(codeBlock)
      fireEvent.click(getByRole('button', { name: 'Preview' }))
      expect(codeBlock).not.toBeInTheDocument()
      fireEvent.click(getByRole('button', { name: 'View code' }))
      expect(container.querySelector('pre')).toHaveTextContent(
        code.replace(/\s+/g, ' ').trim(),
      )
    },
  )

  it('renders styled SVG as a standalone image', () => {
    const code =
      '<svg viewBox="0 0 120 40">\n<style>text { fill: blue }</style>\n<defs><linearGradient id="base"/><linearGradient xlink:href="#base"/></defs><text y="20">Preview&nbsp;image</text>\n</svg>'
    const { container, getByRole } = render(
      <CodeBlock code={code} language="svg" />,
    )
    const image = getByRole('img', { name: 'SVG preview' }) as HTMLImageElement
    expect(container.querySelector('svg style')).toBeNull()
    const document = new DOMParser().parseFromString(
      decodeURIComponent(image.src.slice(image.src.indexOf(',') + 1)),
      'image/svg+xml',
    )
    expect(document.querySelector('parsererror')).toBeNull()
    expect(document.documentElement.namespaceURI).toBe(
      'http://www.w3.org/2000/svg',
    )
    expect(document.querySelector('style')?.textContent).toBe(
      'text { fill: blue }',
    )
    expect(document.querySelector('text')?.textContent).toBe(
      'Preview\u00a0image',
    )
    expect(
      document
        .querySelectorAll('linearGradient')[1]
        .getAttributeNS('http://www.w3.org/1999/xlink', 'href'),
    ).toBe('#base')
  })

  it('keeps the letters and shapes a chart draws by reference, without its scripts', () => {
    // Matplotlib writes each letter once and places it with <use>.
    const code = `<svg xmlns:xlink="http://www.w3.org/1999/xlink" xmlns="http://www.w3.org/2000/svg" width="40pt" height="20pt" viewBox="0 0 40 20" version="1.1">
 <g id="FillBetweenPolyCollection_1">
  <defs><path id="m1f" d="M 1 -2 L 9 -8 L 9 -2 z" style="stroke: #c9dff2"/></defs>
  <g><use xlink:href="#m1f" x="0" y="20" style="fill: #c9dff2"/></g>
 </g>
 <g id="text_1">
  <g transform="translate(2 18) scale(0.1 -0.1)">
   <defs><path id="DejaVuSans-38" d="M 2034 2216 Q 1584 2216 1326 1975 z" transform="scale(0.015625)"/></defs>
   <use xlink:href="#DejaVuSans-38"/>
   <use xlink:href="#DejaVuSans-38" transform="translate(63.6 0)"/>
  </g>
 </g>
 <script>alert(1)</script>
</svg>`
    const document = previewedSvg(code)
    expect(document.querySelector('parsererror')).toBeNull()
    expect(
      [...document.querySelectorAll('use')].map((use) => [
        use.getAttributeNS('http://www.w3.org/1999/xlink', 'href'),
        use.getAttribute('transform'),
      ]),
    ).toEqual([
      ['#m1f', null],
      ['#DejaVuSans-38', null],
      ['#DejaVuSans-38', 'translate(63.6 0)'],
    ])
    expect(document.getElementById('DejaVuSans-38')?.localName).toBe('path')
    expect(document.querySelector('script')).toBeNull()
  })

  // In each, the browser would draw the first <use> again for the second one.
  it.each([
    ['a group', '<g id="l1"><use href="#l0"/></g><use href="#l1"/>'],
    [
      'a deeper group',
      '<g id="l1"><g><use href="#l0"/></g></g><use href="#l1"/>',
    ],
    [
      'older links',
      '<g id="l1"><use xlink:href="#l0"/></g><use xlink:href="#l1"/>',
    ],
    [
      'two links on one copy',
      '<g id="l1"><use href="#l0"/></g><use href="#l1" xlink:href="#l0"/>',
    ],
    [
      'an escaped link',
      '<path id="%6c1"/><g id="l1"><use href="#l0"/></g><use href="#%6c1"/>',
    ],
    [
      'a repeated id',
      '<use href="#none 1"><path id="l1"/></use><g id="l1"><use href="#l0"/></g><use href="#l1"/>',
    ],
    ['a cycle', '<use id="a" href="#b"/><use id="b" href="#a"/>'],
  ])('breaks up SVG copies that run away through %s', (_, body) => {
    const document = previewedSvg(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path id="l0" d="M0 0L1 1"/>${body}</svg>`,
    )
    expect(document.getElementById('l0')).not.toBeNull()
    expect(document.querySelectorAll('use').length).toBeLessThan(2)
  })

  it('shortens a long chain of SVG copies', () => {
    const chain = Array.from(
      { length: 400 },
      (_, index) => `<use id="c${index + 1}" href="#c${index}"/>`,
    )
    const document = previewedSvg(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path id="c0" d="M0 0L1 1"/>${chain.join('')}</svg>`,
    )
    expect([...document.querySelectorAll('use')].map((use) => use.id)).toEqual([
      'c1',
      'c2',
      'c3',
    ])
  })

  it('keeps the markers that gnuplot defines as copies of other markers', () => {
    const document = previewedSvg(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><rect id="gpPt3" x="-1" y="-1" width="2" height="2"/><use xlink:href="#gpPt3" id="gpPt11" transform="rotate(45)"/><use xlink:href="#gpPt11" id="gpPt12" fill="blue"/></defs><g id="plot"><use xlink:href="#gpPt12" x="3" y="4"/></g></svg>`,
    )
    expect(
      [...document.querySelectorAll('use')].map((use) =>
        use.getAttributeNS('http://www.w3.org/1999/xlink', 'href'),
      ),
    ).toEqual(['#gpPt3', '#gpPt11', '#gpPt12'])
  })

  it('counts only surviving definitions when a removed copy shares a marker id', () => {
    const document = previewedSvg(`<svg xmlns="http://www.w3.org/2000/svg">
      <defs>
        <path id="marker" d="M0 0L1 1"/>
        <g id="legend"><use id="marker" href="#dot"/></g>
        <use id="rotated" href="#marker" transform="rotate(45)"/>
        <use id="filled" href="#rotated" fill="blue"/>
      </defs>
      <use id="key" href="#legend"/>
      <use id="point" href="#filled"/>
    </svg>`)
    expect([...document.querySelectorAll('use')].map((use) => use.id)).toEqual([
      'rotated',
      'filled',
      'key',
      'point',
    ])
  })

  it('keeps local chart references and drops missing or external links', () => {
    const document = previewedSvg(`<svg xmlns="http://www.w3.org/2000/svg">
      <path id="letter" d="M0 0L1 1"/>
      <use id="local" href="#letter" xlink:href="#letter"/>
      <use id="empty"/>
      <use href="https://example.org/chart.svg#letter"/>
      <use href="#letter" xlink:href="other.svg#letter"/>
    </svg>`)
    expect([...document.querySelectorAll('use')].map((use) => use.id)).toEqual([
      'local',
    ])
  })

  it('runs HTML previews on the sandbox origin, only after it is ready', () => {
    const contentWindowGetter = Object.getOwnPropertyDescriptor(
      HTMLIFrameElement.prototype,
      'contentWindow',
    )!.get!
    const post = vi.fn()
    vi.spyOn(
      HTMLIFrameElement.prototype,
      'contentWindow',
      'get',
    ).mockImplementation(function (this: HTMLIFrameElement) {
      const frameWindow: Window | null = contentWindowGetter.call(this)
      if (frameWindow && !vi.isMockFunction(frameWindow.postMessage)) {
        vi.spyOn(frameWindow, 'postMessage').mockImplementation(post)
      }
      return frameWindow
    })
    const code = '<h1>Preview</h1>\n<script>void 0</script>'
    const { getByRole, getByTitle } = render(
      <CodeBlock code={code} language="html" />,
    )
    fireEvent.click(getByRole('button', { name: 'Run' }))
    const frame = getByTitle('HTML preview') as HTMLIFrameElement
    expect(frame.src.startsWith(`${SANDBOX_PREVIEW_URL}#`)).toBe(true)
    expect(new URL(frame.src).hash.length).toBeGreaterThan(20)
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts')
    expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer')
    expect(post).not.toHaveBeenCalled()
    // A ready message without our nonce is ignored.
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          source: frame.contentWindow,
          data: { type: 'tinfoil-sandbox-ready', nonce: 'someone-else' },
        }),
      )
    })
    expect(post).not.toHaveBeenCalled()
    const ready = {
      type: 'tinfoil-sandbox-ready',
      nonce: new URL(frame.src).hash.slice(1),
    }
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', { source: window, data: ready }),
      )
    })
    expect(post).not.toHaveBeenCalled()
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          source: frame.contentWindow,
          data: ready,
        }),
      )
    })
    expect(post).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        type: 'tinfoil-sandbox-run',
        kind: 'html',
        code,
      }),
      '*',
    )
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          source: frame.contentWindow,
          data: ready,
        }),
      )
    })
    expect(post).toHaveBeenCalledTimes(1)
  })

  it.each(['javascript', 'python'])(
    'accepts only bounded text output from the %s frame',
    (language) => {
      const code =
        language === 'python'
          ? 'print("</script >")\nprint("ready")'
          : 'const value = "</script >";\nconsole.log(value);'
      const { container, getByRole, getByTitle, queryByText, getAllByText } =
        render(<CodeBlock code={code} language={language} />)
      fireEvent.click(getByRole('button', { name: 'Run' }))
      const frame = getByTitle(
        language === 'python' ? 'Python preview' : 'JavaScript preview',
      ) as HTMLIFrameElement
      const type =
        language === 'python' ? 'python-preview-output' : 'js-preview-output'
      expect(frame).toHaveAttribute('sandbox', 'allow-scripts')
      if (language === 'python') {
        // In-origin runner: code is JSON data, with `<` escaped so it can
        // never close the data block; the policy names this origin only.
        expect(frame.srcdoc).toContain('\\u003c/script >')
        expect(frame.srcdoc).not.toContain("'unsafe-inline'")
        expect(runnerData(frame)).toMatchObject({ code })
      } else {
        expect(frame.src.startsWith(`${SANDBOX_PREVIEW_URL}#`)).toBe(true)
        expect(sandboxRun(frame)).toMatchObject({ kind: 'js', code })
      }
      const boundaryLines = Array.from(
        { length: MAX_OUTPUT_LINES },
        (_, index) => `line-${index}`,
      )
      previewMessage(frame, type, { output: boundaryLines })
      expect(getAllByText(/^line-\d+$/)).toHaveLength(MAX_OUTPUT_LINES)
      const boundaryText = 'a'.repeat(MAX_OUTPUT_CHARACTERS)
      previewMessage(frame, type, { output: [boundaryText] })
      expect(queryByText(boundaryText)).not.toBeNull()
      const markup = '<img src=x onerror="alert(1)">'
      previewMessage(frame, type, { output: [markup] })
      expect(queryByText(markup)).not.toBeNull()
      expect(container.querySelector('img')).toBeNull()
      previewMessage(frame, type, { output: ['Ready'] })
      expect(queryByText('Ready')).not.toBeNull()
      for (const output of [
        null,
        {},
        ['a', 1],
        Array(MAX_OUTPUT_LINES + 1).fill('a'),
        ['a'.repeat(MAX_OUTPUT_CHARACTERS + 1)],
      ]) {
        previewMessage(frame, type, { output: ['Ready'] })
        previewMessage(frame, type, { output })
        if (language === 'python') {
          expect(queryByText('Ready')).toBeNull()
          expect(queryByText('No output')).not.toBeNull()
        } else {
          expect(queryByText('Ready')).not.toBeNull()
        }
      }
      previewMessage(frame, type, {
        instanceId: 'another-preview',
        output: ['Unrelated'],
      })
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            source: window,
            data: {
              type,
              instanceId: instanceIdOf(frame),
              output: ['Unrelated'],
            },
          }),
        )
      })
      expect(queryByText('Unrelated')).toBeNull()
    },
  )

  it.each([
    { reason: 'too many lines', output: Array(MAX_OUTPUT_LINES + 1).fill('a') },
    {
      reason: 'too many characters',
      output: ['a'.repeat(MAX_OUTPUT_CHARACTERS + 1)],
    },
    { reason: 'invalid output', output: { text: 'Unexpected' } },
  ])('finishes loading Python after $reason', ({ output }) => {
    const { getByRole, getByTitle, queryByText, rerender } = render(
      <CodeBlock code={'print("ready")\nprint("done")'} language="python" />,
    )
    fireEvent.click(getByRole('button', { name: 'Run' }))
    const frame = getByTitle('Python preview') as HTMLIFrameElement
    expect(queryByText('Loading Python...')).not.toBeNull()

    previewMessage(frame, 'python-preview-output', {
      instanceId: 'another-preview',
      output,
    })
    expect(queryByText('Loading Python...')).not.toBeNull()

    previewMessage(frame, 'python-preview-output', { output })
    expect(queryByText('Loading Python...')).toBeNull()
    expect(queryByText('No output')).not.toBeNull()

    previewMessage(frame, 'python-preview-output', { output: ['Ready'] })
    expect(queryByText('Ready')).not.toBeNull()
    const previousDoc = frame.srcdoc
    const previousId = instanceIdOf(frame)
    rerender(
      <CodeBlock code={'print("next run")\nprint("done")'} language="python" />,
    )
    expect(getByTitle('Python preview')).toBe(frame)
    expect(frame.srcdoc).not.toBe(previousDoc)
    // A late result from the replaced document must not reach the new one.
    previewMessage(frame, 'python-preview-output', {
      instanceId: previousId,
      output: ['Stale result'],
    })
    expect(queryByText('Stale result')).toBeNull()
    previewMessage(frame, 'python-preview-loading', {})
    expect(queryByText('Loading Python...')).not.toBeNull()
    previewMessage(frame, 'python-preview-output', { output })
    expect(queryByText('Loading Python...')).toBeNull()
    expect(queryByText('Ready')).toBeNull()
    expect(queryByText('No output')).not.toBeNull()

    previewMessage(frame, 'python-preview-output', {
      output: ['Latest result'],
    })
    expect(queryByText('Latest result')).not.toBeNull()
    expect(queryByText('No output')).toBeNull()
  })

  it.each(['html', 'css'])('bounds %s preview heights', (language) => {
    const code =
      language === 'html'
        ? '<h1>Preview</h1>\n<p>Content</p>'
        : 'body { color: blue; margin: 0; }\np { padding: 1px; }'
    const { getByRole, getByTitle } = render(
      <CodeBlock code={code} language={language} />,
    )
    if (language === 'html')
      fireEvent.click(getByRole('button', { name: 'Run' }))
    const frame = getByTitle(
      language === 'html' ? 'HTML preview' : 'CSS preview',
    ) as HTMLIFrameElement
    const type = `${language}-preview-height`
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts')
    previewMessage(frame, type, { height: 500 })
    expect(frame.style.height).toBe('500px')
    for (const height of [null, '500', Infinity, NaN]) {
      previewMessage(frame, type, { height })
      expect(frame.style.height).toBe('500px')
    }
    previewMessage(frame, type, { height: 1_000_000 })
    expect(frame.style.height).toBe('2000px')
    previewMessage(frame, type, { height: -1 })
    expect(frame.style.height).toBe(language === 'html' ? '100px' : '150px')
  })
})

it('answers image requests only from the ready artifact and its current run', async () => {
  signIn()
  client.post.mockResolvedValue({
    image_bytes: 'R0lGODlh',
    image_content_type: 'image/gif',
  })
  const { getByTitle } = render(<ImageBridgeFrame />)
  const frame = getByTitle('Images') as HTMLIFrameElement
  const request = {
    type: 'tinfoil-sandbox-image-request',
    instanceId: IMAGE_RUN.instanceId,
    requestId: '1',
    url: 'https://images.example/photo.png',
  }
  await act(async () => {
    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: request,
      }),
    )
  })
  expect(client.post).not.toHaveBeenCalled()
  const run = sandboxRun(frame)
  const reply = vi.spyOn(frame.contentWindow!, 'postMessage')
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', { source: window, data: request }),
    )
    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: { ...request, instanceId: 'another-run' },
      }),
    )
  })
  expect(client.post).not.toHaveBeenCalled()
  act(() =>
    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: request,
      }),
    ),
  )
  await waitFor(() =>
    expect(reply).toHaveBeenCalledWith(
      {
        type: 'tinfoil-sandbox-image',
        instanceId: run.instanceId,
        requestId: '1',
        dataURL: 'data:image/gif;base64,R0lGODlh',
      },
      '*',
    ),
  )
  expect(client.post).toHaveBeenCalledExactlyOnceWith(
    '/v1/metadata/image',
    { url: request.url, animated: true },
    expect.any(AbortSignal),
  )
  // Reusing a request id cannot make the parent fetch another URL.
  act(() =>
    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: { ...request, url: 'https://images.example/other.png' },
      }),
    ),
  )
  expect(client.post).toHaveBeenCalledTimes(1)
})

it('settles image requests beyond the artifact budget with an unavailable response', async () => {
  signIn()
  client.post.mockResolvedValue({
    image_bytes: 'AQID',
    image_content_type: 'image/png',
  })
  const { getByTitle } = render(<ImageBridgeFrame />)
  const frame = getByTitle('Images') as HTMLIFrameElement
  const run = sandboxRun(frame)
  const reply = vi.spyOn(frame.contentWindow!, 'postMessage')
  await act(async () => {
    for (let requestId = 1; requestId <= 65; requestId++) {
      window.dispatchEvent(
        new MessageEvent('message', {
          source: frame.contentWindow,
          data: {
            type: 'tinfoil-sandbox-image-request',
            instanceId: run.instanceId,
            requestId: String(requestId),
            url: 'https://images.example/photo.png',
          },
        }),
      )
    }
  })
  expect(reply).toHaveBeenCalledWith(
    {
      type: 'tinfoil-sandbox-image',
      instanceId: run.instanceId,
      requestId: '65',
      dataURL: null,
    },
    '*',
  )
  expect(client.post).toHaveBeenCalledTimes(1)
})

it('does not deliver an old image result to a new artifact using the same request id', async () => {
  signIn()
  const answers = new Map<string, (value: unknown) => void>()
  client.post.mockImplementation(
    async (_path, input) =>
      new Promise((resolve) => {
        answers.set((input as { url: string }).url, resolve)
      }),
  )
  const { getByTitle, rerender } = render(
    <ArtifactPreviewPanel
      source={{ type: 'html', html: '<p>First</p>' }}
      title="Images"
    />,
  )
  const frame = getByTitle('Images') as HTMLIFrameElement
  const first = sandboxRun(frame)
  act(() =>
    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: {
          type: 'tinfoil-sandbox-image-request',
          instanceId: first.instanceId,
          requestId: '1',
          url: 'https://images.example/first.png',
        },
      }),
    ),
  )
  await waitFor(() =>
    expect(answers.has('https://images.example/first.png')).toBe(true),
  )
  const reply = vi.spyOn(frame.contentWindow!, 'postMessage')
  rerender(
    <ArtifactPreviewPanel
      source={{ type: 'html', html: '<p>Second</p>' }}
      title="Images"
    />,
  )
  const second = reply.mock.calls.at(-1)![0] as SandboxRun
  expect(second.instanceId).not.toBe(first.instanceId)
  act(() =>
    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: {
          type: 'tinfoil-sandbox-image-request',
          instanceId: second.instanceId,
          requestId: '1',
          url: 'https://images.example/second.png',
        },
      }),
    ),
  )
  await act(async () =>
    answers.get('https://images.example/first.png')!({
      image_bytes: 'AQID',
      image_content_type: 'image/png',
    }),
  )
  await waitFor(() =>
    expect(answers.has('https://images.example/second.png')).toBe(true),
  )
  expect(
    reply.mock.calls.filter(
      ([message]) => message.type === 'tinfoil-sandbox-image',
    ),
  ).toEqual([])
  await act(async () =>
    answers.get('https://images.example/second.png')!({
      image_bytes: 'BAUG',
      image_content_type: 'image/png',
    }),
  )
  expect(reply).toHaveBeenCalledWith(
    {
      type: 'tinfoil-sandbox-image',
      instanceId: second.instanceId,
      requestId: '1',
      dataURL: 'data:image/png;base64,BAUG',
    },
    '*',
  )
})

it('automatically runs HTML artifacts in the sandbox when their preview opens', () => {
  const html = '<h1>Artifact</h1>'
  const { getByRole, getByTitle, queryByRole, queryByTitle } = render(
    <ArtifactPreviewPanel source={{ type: 'html', html }} title="Artifact" />,
  )
  expect(getByRole('tab', { name: 'Preview' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  const frame = getByTitle('Artifact') as HTMLIFrameElement
  expect(frame.src.startsWith(`${SANDBOX_PREVIEW_URL}#`)).toBe(true)
  expect(frame).toHaveAttribute('sandbox', 'allow-scripts')
  expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer')
  expect(sandboxRun(frame)).toMatchObject({ kind: 'artifact', html })

  fireEvent.click(getByRole('tab', { name: 'Source' }))
  expect(queryByTitle('Artifact')).toBeNull()
  expect(getByRole('tabpanel')).toHaveTextContent(html)
  // Returning to the same artifact's preview does not ask again.
  fireEvent.click(getByRole('tab', { name: 'Preview' }))
  expect(getByTitle('Artifact')).not.toBeNull()
  expect(queryByRole('button', { name: 'Run preview' })).toBeNull()
})

it('runs the new HTML when the artifact shown in the panel changes', () => {
  const { getByTitle, rerender } = render(
    <ArtifactPreviewPanel
      source={{ type: 'html', html: '<p>a</p>' }}
      title="Artifact"
    />,
  )
  const frame = getByTitle('Artifact') as HTMLIFrameElement
  expect(sandboxRun(frame)).toMatchObject({ html: '<p>a</p>' })
  // The ready frame would forward any new run it receives.
  const post = vi.spyOn(frame.contentWindow!, 'postMessage')
  rerender(
    <ArtifactPreviewPanel
      source={{ type: 'html', html: '<p>b</p>' }}
      title="Artifact"
    />,
  )
  expect(getByTitle('Artifact')).toBe(frame)
  expect(post).toHaveBeenCalledExactlyOnceWith(
    {
      type: 'tinfoil-sandbox-run',
      kind: 'artifact',
      html: '<p>b</p>',
      instanceId: expect.any(String),
    },
    '*',
  )
})

it('opens a new artifact on the preview tab after viewing source', () => {
  const { getByRole, getByText, rerender } = render(
    <ArtifactPreviewPanel
      source={{ type: 'markdown', markdown: 'First **note**' }}
      title="Artifact"
    />,
  )
  fireEvent.click(getByRole('tab', { name: 'Source' }))
  expect(getByRole('tabpanel')).toHaveTextContent('First **note**')
  rerender(
    <ArtifactPreviewPanel
      source={{ type: 'markdown', markdown: 'Second **note**' }}
      title="Artifact"
    />,
  )
  expect(getByRole('tab', { name: 'Preview' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  expect(getByText('note').tagName).toBe('STRONG')
})

it('frames URL artifacts directly with the same sandbox permissions', () => {
  const { getByTitle } = render(
    <ArtifactPreviewPanel
      source={{ type: 'url', url: 'https://example.com/preview' }}
      title="Artifact"
    />,
  )
  const frame = getByTitle('Artifact') as HTMLIFrameElement
  expect(frame.src).toBe('https://example.com/preview')
  expect(frame).toHaveAttribute('sandbox', 'allow-scripts')
  expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer')
})

it('draws SVG artifacts as images without their scripts, and Mermaid artifacts in the Mermaid page', () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>alert(1)</script><circle r="4" fill="blue"/></svg>'
  const { getByRole, getByTitle, rerender } = render(
    <ArtifactPreviewPanel
      source={{ type: 'svg', svg }}
      title="Circle"
      layout="sidebar"
      isDarkMode
    />,
  )
  const image = getByRole('img', { name: 'SVG preview' }) as HTMLImageElement
  const drawn = new DOMParser().parseFromString(
    decodeURIComponent(image.src.slice(image.src.indexOf(',') + 1)),
    'image/svg+xml',
  )
  expect(drawn.querySelector('circle')?.getAttribute('fill')).toBe('blue')
  expect(drawn.querySelector('script')).toBeNull()

  rerender(
    <ArtifactPreviewPanel
      source={{ type: 'mermaid', mermaid: 'graph TD; A-->B' }}
      title="Flow"
      layout="sidebar"
      isDarkMode
    />,
  )
  expect(
    sandboxRun(getByTitle('Mermaid preview') as HTMLIFrameElement),
  ).toMatchObject({
    kind: 'mermaid',
    code: 'graph TD; A-->B',
    isDarkMode: true,
  })
})

it.each([
  { type: 'html', html: '<p>Press a key</p>' },
  { type: 'url', url: 'https://example.com/game' },
] as const)(
  'leaves focus in the composer when a $type preview opens',
  (source) => {
    const contentWindowGetter = Object.getOwnPropertyDescriptor(
      HTMLIFrameElement.prototype,
      'contentWindow',
    )!.get!
    const focus = vi.fn()
    vi.spyOn(
      HTMLIFrameElement.prototype,
      'contentWindow',
      'get',
    ).mockImplementation(function (this: HTMLIFrameElement) {
      const frameWindow: Window | null = contentWindowGetter.call(this)
      if (frameWindow && !vi.isMockFunction(frameWindow.focus)) {
        vi.spyOn(frameWindow, 'focus').mockImplementation(focus)
      }
      return frameWindow
    })
    const composer = document.createElement('textarea')
    document.body.append(composer)
    composer.focus()
    try {
      const { getByTitle } = render(
        <ArtifactPreviewPanel
          source={source}
          title="Artifact"
          layout="sidebar"
        />,
      )
      const frame = getByTitle('Artifact')
      fireEvent.load(frame)
      fireEvent.mouseEnter(frame)
      expect(focus).not.toHaveBeenCalled()
      expect(composer).toHaveFocus()

      // Once the user leaves the composer, the preview takes focus again.
      composer.blur()
      fireEvent.mouseEnter(frame)
      expect(focus).toHaveBeenCalledOnce()
    } finally {
      composer.remove()
    }
  },
)

describe('mermaid preview', () => {
  it('switches a streamed fence to an inline diagram once the code is complete', () => {
    const code = 'graph TD; A-->B'
    const view = (isStreaming: boolean) => (
      <MessageContent
        content={`\`\`\`mermaid\n${code}\n\`\`\``}
        isDarkMode={false}
        isStreaming={isStreaming}
      />
    )
    const { getByTitle, queryByTitle, getByLabelText, rerender } = render(
      view(true),
    )
    expect(queryByTitle('Mermaid preview')).toBeNull()
    const source = getByLabelText('Code block, mermaid')
    expect(source).toHaveTextContent(code)
    rerender(view(false))
    expect(source).not.toBeInTheDocument()
    expect(
      sandboxRun(getByTitle('Mermaid preview') as HTMLIFrameElement),
    ).toMatchObject({
      code,
      isDarkMode: false,
    })
  })

  it('opens the diagram sidebar only when requested and carries the artifact details', async () => {
    const open = vi.fn()
    const artifact = {
      source: { type: 'mermaid', mermaid: 'graph TD; A-->B' },
      title: 'Order flow',
      description: 'From start to finish',
      footer: 'Example',
    }
    window.addEventListener(OPEN_ARTIFACT_PREVIEW_EVENT, open)
    try {
      const { getByRole, findByRole } = render(
        artifactWidget.render!(artifact, {
          isStreaming: true,
          toolCallId: 'flow',
        }),
      )
      expect(open).not.toHaveBeenCalled()
      fireEvent.click(getByRole('button', { name: 'Diagram options' }))
      fireEvent.click(await findByRole('menuitem', { name: 'Open in sidebar' }))
      expect(open).toHaveBeenCalledOnce()
      expect(open.mock.calls[0][0].detail).toEqual({
        action: 'toggle',
        toolCallId: 'flow',
        artifact,
      })
    } finally {
      window.removeEventListener(OPEN_ARTIFACT_PREVIEW_EVENT, open)
    }
  })

  it('renders in the in-origin Mermaid page and relays height and errors', () => {
    const { getByTitle, queryByText } = render(
      <MermaidPreview code="graph TD; A-->B" isDarkMode={true} />,
    )
    const frame = getByTitle('Mermaid preview') as HTMLIFrameElement
    expect(frame.src).toContain(`${MERMAID_PREVIEW_URL}#`)
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts')
    expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer')
    expect(sandboxRun(frame)).toMatchObject({
      kind: 'mermaid',
      code: 'graph TD; A-->B',
      isDarkMode: true,
    })
    previewMessage(frame, 'mermaid-preview-height', { height: 320 })
    expect(frame.style.height).toBe('320px')
    previewMessage(frame, 'mermaid-preview-error', { message: 'Parse error' })
    expect(queryByText('Mermaid error: Parse error')).not.toBeNull()
    expect(frame).toHaveClass('hidden')
    // A later successful render (e.g. after a theme change) clears the error.
    previewMessage(frame, 'mermaid-preview-height', { height: 200 })
    expect(queryByText('Mermaid error: Parse error')).toBeNull()
    expect(frame).not.toHaveClass('hidden')
  })
})
