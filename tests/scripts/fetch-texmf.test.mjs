import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { mirror, pin, readLock } from '../../scripts/fetch-texmf.mjs'

let server

// Serves a bundle of the given files at /bundle/.
async function serve(files) {
  server = createServer((req, res) => {
    const body = files[req.url.replace('/bundle/', '')]
    // The test environment's fetch applies a browser's CORS checks.
    res
      .writeHead(body === undefined ? 404 : 200, {
        'Access-Control-Allow-Origin': '*',
      })
      .end(body)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${server.address().port}/bundle/`
}

const bundle = (paths, files) => ({
  'index.json.gz': gzipSync(
    JSON.stringify({
      version: 'v1',
      files: Object.fromEntries(paths.map((p) => [p, { path: p }])),
    }),
  ),
  'fmt/latex.fmt': 'FMT',
  ...files,
})

afterEach(() => server?.close())

describe('fetch-texmf', () => {
  it('mirrors the pinned bundle and refuses a file served differently', async () => {
    const files = bundle(['tex/a.sty'], { 'tex/a.sty': 'A' })
    const source = await serve(files)
    const lock = readLock(await pin(source))
    expect(lock.map(({ file }) => file)).toEqual([
      'fmt/latex.fmt',
      'index.json.gz',
      'tex/a.sty',
    ])

    // A cached copy with other bytes, as an interrupted write leaves, is
    // fetched again.
    const cache = mkdtempSync(join(tmpdir(), 'texmf-'))
    await mirror(source, lock, cache)
    writeFileSync(join(cache, 'tex/a.sty'), '')
    await mirror(source, lock, cache)
    expect(readFileSync(join(cache, 'tex/a.sty'), 'utf8')).toBe('A')

    files['tex/a.sty'] = 'tampered'
    await expect(
      mirror(source, lock, mkdtempSync(join(tmpdir(), 'texmf-'))),
    ).rejects.toThrow('tex/a.sty differs from its SHA-256')
  })

  it('refuses a bundle whose index names a path outside it', async () => {
    const source = await serve(bundle(['../escape.tex'], {}))
    await expect(pin(source)).rejects.toThrow(
      'refusing bundle path "../escape.tex"',
    )
  })
})
