// Fails the build when an exported page has an inline script. The
// Content-Security-Policy in vercel.json runs only scripts served from this
// origin, so browsers skip inline ones, and a page whose bootstrap is inline
// stays on its loading screen. Runs after `next build`.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = 'out'
// Script types browsers read as data instead of running.
const DATA_TYPES = new Set(['application/json', 'application/ld+json'])
const SCRIPT_TAG = /<script\b([^>]*)>/gi
const ATTRIBUTE =
  /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g

function attributes(source) {
  const named = new Map()
  for (const [, name, ...values] of source.matchAll(ATTRIBUTE))
    named.set(name.toLowerCase(), values.find((v) => v !== undefined) ?? '')
  return named
}

// The opening tags of the scripts in `html` that a browser would run inline.
export function inlineScripts(html) {
  return [...html.matchAll(SCRIPT_TAG)]
    .filter(([, source]) => {
      const named = attributes(source)
      const type = (named.get('type') ?? '').trim().toLowerCase()
      return !named.has('src') && !DATA_TYPES.has(type)
    })
    .map(([tag]) => tag)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pages = fs
    .readdirSync(OUT, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.html'))
    .map((entry) => path.join(entry.parentPath, entry.name))
  const found = pages.flatMap((page) =>
    inlineScripts(fs.readFileSync(page, 'utf8')).map(
      (tag) => `${page}: ${tag}`,
    ),
  )
  if (found.length > 0) {
    process.stderr.write(
      `Inline scripts the Content-Security-Policy blocks:\n${found.join('\n')}\n`,
    )
    process.exit(1)
  }
  process.stdout.write(`${OUT}: no inline scripts in ${pages.length} pages\n`)
}
