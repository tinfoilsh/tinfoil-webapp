import type { Page } from '@playwright/test'
import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { headers } from '../../vercel.json'

const ORIGIN = 'https://localhost'

export async function previewPage(page: Page, contents: string) {
  const from = resolve('src/styles/tailwind.css')
  const [globals, styles, bundle] = await Promise.all([
    readFile('src/styles/globals.css', 'utf8'),
    postcss([tailwindcss(resolve('tailwind.config.js'))]).process(
      await readFile(from, 'utf8'),
      { from },
    ),
    build({
      stdin: { resolveDir: process.cwd(), loader: 'tsx', contents },
      define: { 'process.env': '{}' },
      format: 'esm',
      jsx: 'automatic',
      bundle: true,
      outfile: 'chat.js',
      write: false,
    }),
  ])
  const bundleJs = bundle.outputFiles.find((file) =>
    file.path.endsWith('.js'),
  )!.text
  const bundleCss = bundle.outputFiles
    .filter((file) => file.path.endsWith('.css'))
    .map((file) => file.text)
    .join('\n')
  await page.route('**/*', (route) => {
    const { origin, pathname } = new URL(route.request().url())
    if (origin !== ORIGIN) return route.abort()
    const responseHeaders = Object.fromEntries(
      headers
        .filter(({ source }) => new RegExp(`^${source}$`).test(pathname))
        .flatMap(({ headers }) =>
          headers.map(({ key, value }) => [key, value]),
        ),
    )
    switch (pathname) {
      case '/':
        return route.fulfill({
          contentType: 'text/html',
          headers: responseHeaders,
          body: `<!doctype html><link rel="stylesheet" href="/chat.css">
            <main class="mx-auto max-w-3xl bg-surface-canvas p-4 font-chat text-content-primary"></main>
            <script type="module" src="/chat.js"></script>`,
        })
      case '/chat.css':
        return route.fulfill({
          contentType: 'text/css',
          body: `${globals}\n${styles.css}\n${bundleCss}`,
        })
      case '/chat.js':
        return route.fulfill({
          contentType: 'text/javascript',
          body: bundleJs,
        })
      default:
        if (/^\/fonts\/[\w-]+\.woff2$/.test(pathname))
          return route.fulfill({
            path: `src${pathname}`,
            contentType: 'font/woff2',
          })
        if (!/^\/(preview|vendor)\//.test(pathname)) return route.abort()
        return route.fulfill({
          path: `public${pathname}`,
          headers: responseHeaders,
        })
    }
  })
  await page.goto(ORIGIN)
}
