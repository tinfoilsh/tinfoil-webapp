/**
 * LaTeX document templates served from `public/latex-templates/`.
 *
 * Every template starts with a PERSONALIZATION block of macros that the
 * model fills through the `render_latex_document` widget; `fillTemplate`
 * swaps those values and, optionally, the document body. All templates load
 * the shared `tinfoil-base.sty`, which must be shipped next to `main.tex`.
 */
import type { RenderLatexDocumentArgs } from '@/components/chat/genui/widget-args'

export type LatexTemplateName = RenderLatexDocumentArgs['template']

export const LATEX_TEMPLATES = {
  letter: { file: 'letter.tex', label: 'Letter' },
  'formal-letter': { file: 'formal-letter.tex', label: 'Formal letter' },
  cv: { file: 'cv.tex', label: 'CV' },
  report: { file: 'report.tex', label: 'Report' },
  slides: { file: 'slides.tex', label: 'Slides' },
  paper: { file: 'paper.tex', label: 'Paper' },
  invoice: { file: 'invoice.tex', label: 'Invoice' },
  contract: { file: 'contract.tex', label: 'Contract' },
  notes: { file: 'notes.tex', label: 'Notes' },
} satisfies Record<LatexTemplateName, { file: string; label: string }>

export const LATEX_BASE_STYLE = 'tinfoil-base.sty'
export const LATEX_TEMPLATES_PATH = '/latex-templates/'

const sources = new Map<string, Promise<string>>()

function fetchSource(file: string): Promise<string> {
  let source = sources.get(file)
  if (!source) {
    source = fetch(LATEX_TEMPLATES_PATH + file).then((response) => {
      if (!response.ok)
        throw new Error(`Template ${file}: HTTP ${response.status}`)
      return response.text()
    })
    source.catch(() => sources.delete(file))
    sources.set(file, source)
  }
  return source
}

export async function loadTemplateSources(
  template: LatexTemplateName,
): Promise<{ main: string; base: string }> {
  const [main, base] = await Promise.all([
    fetchSource(LATEX_TEMPLATES[template].file),
    fetchSource(LATEX_BASE_STYLE),
  ])
  return { main, base }
}

/** Index just past the `}` that closes the group opened at `open`, or -1. */
function closingBrace(source: string, open: number): number {
  let depth = 0
  for (let i = open; i < source.length; i++) {
    const ch = source[i]
    if (ch === '\\') {
      i++
    } else if (ch === '{') {
      depth++
    } else if (ch === '}' && --depth === 0) {
      return i + 1
    }
  }
  return -1
}

const BODY_START = '% ---- BODY ----\n'
const BODY_END = '% ---- END BODY ----'

/**
 * Replace personalization macro values and, when given, the editable body
 * region (falling back to the whole document environment when a template
 * has no markers). Fields are matched as `\newcommand{\Key}{...}` or a line
 * starting with `\Key{...}` (beamer's `\title{...}`); unknown keys are ignored.
 */
export function fillTemplate(
  source: string,
  fields: Record<string, string> = {},
  body?: string,
): string {
  let out = source
  for (const [key, value] of Object.entries(fields)) {
    const heads = [`\\newcommand{\\${key}}{`, `\n\\${key}{`]
    for (const head of heads) {
      const at = out.indexOf(head)
      if (at < 0) continue
      const open = at + head.length - 1
      const close = closingBrace(out, open)
      if (close < 0) break
      out = `${out.slice(0, open + 1)}${value}${out.slice(close - 1)}`
      break
    }
  }
  if (body !== undefined) {
    const bodyStart = out.indexOf(BODY_START)
    const bodyEnd = out.indexOf(BODY_END, bodyStart)
    const start = out.indexOf('\\begin{document}')
    const end = out.lastIndexOf('\\end{document}')
    if (bodyStart >= 0 && bodyEnd > bodyStart) {
      out = `${out.slice(0, bodyStart + BODY_START.length)}${body.trim()}\n${out.slice(bodyEnd)}`
    } else if (start >= 0 && end > start) {
      out = `${out.slice(0, start)}\\begin{document}\n${body.trim()}\n${out.slice(end)}`
    }
  }
  return out
}
