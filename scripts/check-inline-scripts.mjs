// Fails the build when an exported page has an inline script or style. The
// Content-Security-Policy in vercel.json runs only scripts and styles served
// from this origin, so browsers skip inline ones: a page whose bootstrap is
// inline stays on its loading screen, and a style attribute renders wrong.
// A page whose own header block allows inline styles is exempt. Runs after
// `next build`.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = 'out'
// Script types browsers read as data instead of running.
const DATA_TYPES = new Set(['application/json', 'application/ld+json'])
const SCRIPT_TAG = /<script\b([^>]*)>/gi
const TAG = /<([a-z][^\s>/]*)\b([^>]*)>/gi
const RAW_TEXT =
  /<!--[\s\S]*?-->|<(script|style|textarea|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi
const ATTRIBUTE =
  /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g

function attributes(source) {
  const named = new Map()
  for (const [, name, ...values] of source.matchAll(ATTRIBUTE))
    named.set(name.toLowerCase(), values.find((v) => v !== undefined) ?? '')
  return named
}

// `html` without the regions a browser reads as text: comments go, the text
// of script, style, textarea and title elements goes, their opening tags stay.
function markup(html) {
  return html.replace(RAW_TEXT, (region) =>
    region.startsWith('<!--') ? '' : region.split('>')[0] + '>',
  )
}

// The opening tags of the scripts in `html` that a browser would run inline.
export function inlineScripts(html) {
  return [...markup(html).matchAll(SCRIPT_TAG)]
    .filter(([, source]) => {
      const named = attributes(source)
      const type = (named.get('type') ?? '').trim().toLowerCase()
      return !named.has('src') && !DATA_TYPES.has(type)
    })
    .map(([tag]) => tag)
}

// The style elements and style attributes in `html`.
export function inlineStyles(html) {
  return [...markup(html).matchAll(TAG)]
    .filter(
      ([, name, source]) =>
        name.toLowerCase() === 'style' || attributes(source).has('style'),
    )
    .map(([tag]) => tag)
}

// Paths whose header block in vercel.json lets the page carry inline styles.
function inlineStylePages() {
  const { headers } = JSON.parse(fs.readFileSync('vercel.json', 'utf8'))
  return new Set(
    headers
      .filter((block) =>
        block.headers.some(
          (h) =>
            h.key.toLowerCase() === 'content-security-policy' &&
            /style-src[^;]*'unsafe-inline'/.test(h.value),
        ),
      )
      .map((block) => block.source),
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const allowed = inlineStylePages()
  const pages = fs
    .readdirSync(OUT, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.html'))
    .map((entry) => path.join(entry.parentPath, entry.name))
  const found = pages.flatMap((page) => {
    const html = fs.readFileSync(page, 'utf8')
    const url = '/' + path.relative(OUT, page).split(path.sep).join('/')
    return [
      ...inlineScripts(html),
      ...(allowed.has(url) ? [] : inlineStyles(html)),
    ].map((tag) => `${page}: ${tag}`)
  })
  if (found.length > 0) {
    process.stderr.write(
      `Inline scripts or styles the Content-Security-Policy blocks:\n${found.join('\n')}\n`,
    )
    process.exit(1)
  }
  process.stdout.write(
    `${OUT}: no inline scripts or styles in ${pages.length} pages\n`,
  )
}
