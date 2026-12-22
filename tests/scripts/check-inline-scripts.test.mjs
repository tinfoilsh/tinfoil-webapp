import { describe, expect, it } from 'vitest'
import {
  inlineScripts,
  inlineStyles,
} from '../../scripts/check-inline-scripts.mjs'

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

  it('ignores script tags inside comments and textareas', () => {
    expect(
      inlineScripts(
        `<!-- <script>run()</script> --><textarea><script>run()</script></textarea>${CHUNK}`,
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

describe('inline style check', () => {
  it('finds style elements and style attributes, which style-src self blocks', () => {
    expect(
      inlineStyles(
        '<div class="x" style="opacity:1;transform:none"><img style=\'color:transparent\'><STYLE>.a{}</STYLE><link rel="stylesheet" href="/a.css"><p data-style="n">',
      ),
    ).toEqual([
      '<div class="x" style="opacity:1;transform:none">',
      "<img style='color:transparent'>",
      '<STYLE>',
    ])
  })

  it('ignores markup inside script text, comments and textareas', () => {
    expect(
      inlineStyles(
        `${NEXT_DATA.replace('{"page":"/"}', '{"html":"<p style=\\"a:b\\">"}')}<!-- <b style="a:b"> --><textarea>&lt;i style="a:b"&gt;<i style="a:b"></textarea><title><q style="a:b"></title><style>.a{}</style>`,
      ),
    ).toEqual(['<style>'])
  })
})
