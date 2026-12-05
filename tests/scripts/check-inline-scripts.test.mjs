import { describe, expect, it } from 'vitest'
import { inlineScripts } from '../../scripts/check-inline-scripts.mjs'

const NEXT_DATA =
  '<script id="__NEXT_DATA__" type="application/json">{"page":"/"}</script>'
const CHUNK =
  '<script src="/_next/static/chunks/1ahkqyytst85w.js?dpl=dpl_1" defer=""></script>'
// The bootstrap Turbopack's shared runtime inlines into each exported page.
const TURBOPACK_BOOTSTRAP =
  '<script>(globalThis["TURBOPACK"] || (globalThis["TURBOPACK"] = [])).push({"otherChunks":[],"runtimeModuleIds":[1]});</script>'

describe('inline script check', () => {
  it('finds the inline bootstrap among external chunks and page data', () => {
    expect(
      inlineScripts(`<body>${TURBOPACK_BOOTSTRAP}${CHUNK}${NEXT_DATA}</body>`),
    ).toEqual(['<script>'])
  })

  it('accepts a page whose scripts are all external or data', () => {
    expect(
      inlineScripts(
        `<head><script src="/js/boot.js"></script></head><body>${CHUNK}${NEXT_DATA}<script type="application/ld+json">{}</script></body>`,
      ),
    ).toEqual([])
  })

  it('finds inline scripts of every runnable type', () => {
    expect(
      inlineScripts(
        '<script type="module">run()</script><SCRIPT TYPE="text/javascript" data-src="/a.js">run()</SCRIPT><script nonce="n" type=importmap>{}</script>',
      ),
    ).toEqual([
      '<script type="module">',
      '<SCRIPT TYPE="text/javascript" data-src="/a.js">',
      '<script nonce="n" type=importmap>',
    ])
  })
})
