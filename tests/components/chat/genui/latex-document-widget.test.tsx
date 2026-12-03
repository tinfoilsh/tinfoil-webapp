// @vitest-environment jsdom
import type { GenUIRenderContext } from '@/components/chat/genui/types'
import { widget } from '@/components/chat/genui/widgets/LatexDocument'
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const compileLatex = vi.fn()
vi.mock('@/services/latex/compile', async (importActual) => ({
  ...(await importActual<typeof import('@/services/latex/compile')>()),
  compileLatex: (...args: unknown[]) => compileLatex(...args),
}))
vi.mock('@/services/latex/templates', async (importActual) => ({
  ...(await importActual<typeof import('@/services/latex/templates')>()),
  loadTemplateSources: async () => ({
    main: '\\newcommand{\\SenderName}{X}\n\\begin{document}\nsample\n\\end{document}',
    base: 'BASE',
  }),
}))

afterEach(() => {
  cleanup()
  compileLatex.mockReset()
  localStorage.clear()
})

const pdf = new TextEncoder().encode('%PDF')
const texFailure = 'x\n! Undefined control sequence.\nl.3 \\foo\n\ny'
const repairReason =
  'The LaTeX failed to compile:\n! Undefined control sequence.\nl.3 \\foo\n'
const card = (context: GenUIRenderContext = {}, body = 'Hi') =>
  widget.render!(
    {
      template: 'letter',
      title: 'Note',
      fields: { SenderName: 'Ada' },
      body,
    },
    { toolCallId: 'tc1', ...context },
  )!
const renderWidget = () => render(card())

describe('render_latex_document', () => {
  it('compiles the filled template with the base style and shows the page count', async () => {
    compileLatex.mockResolvedValue({
      ok: true,
      pdf,
      log: 'Output written on main.pdf (2 pages, 10 bytes).',
    })
    const { getByText } = renderWidget()
    await waitFor(() =>
      expect(getByText('PDF ready, 2 pages')).toBeInTheDocument(),
    )
    const [files] = compileLatex.mock.calls[0] as [Record<string, string>]
    expect(files['tinfoil-base.sty']).toBe('BASE')
    expect(files['main.tex']).toBe(
      '\\newcommand{\\SenderName}{Ada}\n\\begin{document}\nHi\n\\end{document}',
    )
    expect(getByText('Note')).toBeInTheDocument()
  })

  it('asks the model once, after its reply ends, to repair what TeX refused', async () => {
    compileLatex.mockResolvedValue({ ok: false, pdf: null, log: texFailure })
    const retry = vi.fn().mockResolvedValue(true)
    const { getByText, rerender } = render(
      card({ isStreaming: true, retryToolCall: retry }),
    )
    await waitFor(() => expect(getByText('Compile failed')).toBeInTheDocument())
    expect(retry).not.toHaveBeenCalled()

    rerender(card({ isStreaming: false, retryToolCall: retry }))
    await waitFor(() => expect(retry).toHaveBeenCalledTimes(1))
    expect(retry).toHaveBeenCalledWith(repairReason)

    // The repaired arguments fail as well; the next repair is the user's.
    rerender(card({ isStreaming: false, retryToolCall: retry }, 'Hi again'))
    await waitFor(() => expect(compileLatex).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(getByText('Fix')).toBeInTheDocument())
    await act(async () => {})
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('leaves the repair of a document in an opened chat to the user', async () => {
    compileLatex.mockResolvedValue({ ok: false, pdf: null, log: texFailure })
    const retry = vi.fn().mockResolvedValue(true)
    const { getByText } = render(
      card({ isStreaming: false, retryToolCall: retry }),
    )
    await waitFor(() => expect(getByText('Fix')).toBeInTheDocument())
    await act(async () => {})
    expect(retry).not.toHaveBeenCalled()

    fireEvent.click(getByText('Fix'))
    expect(retry).toHaveBeenCalledExactlyOnceWith(repairReason)
  })

  it('compiles again instead of asking the model when the browser fails', async () => {
    compileLatex
      .mockRejectedValueOnce(new Error('The compile timed out'))
      .mockResolvedValue({
        ok: true,
        pdf,
        log: 'Output written on main.pdf (1 page, 10 bytes).',
      })
    const retry = vi.fn().mockResolvedValue(true)
    const { getByText, queryByText, rerender } = render(
      card({ isStreaming: true, retryToolCall: retry }),
    )
    rerender(card({ isStreaming: false, retryToolCall: retry }))
    await waitFor(() => expect(getByText('Try again')).toBeInTheDocument())
    expect(queryByText('Fix')).not.toBeInTheDocument()

    fireEvent.click(getByText('Try again'))
    await waitFor(() =>
      expect(getByText('PDF ready, 1 page')).toBeInTheDocument(),
    )
    expect(retry).not.toHaveBeenCalled()
  })
})
