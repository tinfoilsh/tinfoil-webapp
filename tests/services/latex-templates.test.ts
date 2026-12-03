import {
  LATEX_BASE_STYLE,
  LATEX_TEMPLATES,
  fillTemplate,
} from '@/services/latex/templates'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) =>
  readFileSync(`public/latex-templates/${file}`, 'utf8')

function personalizationMacros(source: string): string[] {
  const block = source.match(/% ---- PERSONALIZATION[^\n]*\n([\s\S]*?)% -{20,}/)
  return [
    ...(block?.[1] ?? '').matchAll(/^\\(?:newcommand\{\\(\w+)\}|(\w+))\{/gm),
  ].map((m) => m[1] ?? m[2])
}

// The fields the model is told each template has, as the chat service's
// widget declaration lists them in the synced widget argument types.
function declaredFields(name: string): string[] | undefined {
  const declaration =
    readFileSync('src/components/chat/genui/widget-args.ts', 'utf8').match(
      /Template to start from\. ([^\n]*)/,
    )?.[1] ?? ''
  return declaration
    .match(new RegExp(`(?:^|\\. )${name}: [^;]*; fields ([^;]*);`))?.[1]
    .split(', ')
}

describe('LaTeX templates', () => {
  it('declares exactly the personalization macros of each template file', () => {
    for (const [name, { file }] of Object.entries(LATEX_TEMPLATES)) {
      expect(declaredFields(name), name).toEqual(
        personalizationMacros(read(file)),
      )
      expect(read(file)).toContain('tinfoil-base')
      expect(read(file)).toMatch(
        /% ---- BODY ----\n[\s\S]+% ---- END BODY ----/,
      )
    }
    expect(read(LATEX_BASE_STYLE)).toContain('ProvidesPackage{tinfoil-base}')
  })

  it('fills macros with nested braces and replaces the body', () => {
    const source = read('letter.tex')
    const filled = fillTemplate(
      source,
      {
        SenderName: 'Ada {Lovelace}',
        Unknown: 'unknown-field-value',
        Greeting: 'Hi,',
      },
      'Hello.',
    )
    expect(filled).toContain('\\newcommand{\\SenderName}{Ada {Lovelace}}')
    expect(filled).toContain('\\newcommand{\\Greeting}{Hi,}')
    expect(filled).not.toContain('Maya Okafor')
    expect(filled).not.toContain('unknown-field-value')
    expect(filled).toMatch(/% ---- BODY ----\nHello\.\n% ---- END BODY ----/)
    expect(filled).not.toContain('I hope this finds you well')
    expect(filled).toContain('\\Greeting\n')
    expect(filled).toContain('\\Closing\n')
  })

  it('fills beamer title macros and keeps the body when none is given', () => {
    const filled = fillTemplate(read('slides.tex'), {
      title: 'Talk',
      date: '1 Jan',
    })
    expect(filled).toContain('\n\\title{Talk}')
    expect(filled).toContain('\n\\date{1 Jan}')
    expect(filled).toContain('\\begin{frame}[plain]\\titlepage\\end{frame}')
    expect(filled).toContain(
      '\\begin{frame}{What this means for product teams}',
    )
  })
})
