// Copy the pinned Pyodide and Mermaid distributions into public/vendor/ so the
// in-origin preview runners load them from this origin (hashed by the WEBCAT
// manifest) instead of a CDN, the QR reader's WebAssembly so the key scanner
// does too, and the voice client's worklets. Runs before `next build` and
// `next dev`.
import fs from 'node:fs'
import path from 'node:path'

const out = (p) => path.join('public/vendor', p)
fs.rmSync('public/vendor', { recursive: true, force: true })

fs.mkdirSync(out('pyodide'), { recursive: true })
for (const f of [
  'pyodide.mjs',
  'pyodide.asm.js',
  'pyodide.asm.wasm',
  'python_stdlib.zip',
  'pyodide-lock.json',
]) {
  fs.copyFileSync(`node_modules/pyodide/${f}`, out(`pyodide/${f}`))
}

const chunks = 'chunks/mermaid.esm.min'
fs.mkdirSync(out(`mermaid/${chunks}`), { recursive: true })
fs.copyFileSync(
  'node_modules/mermaid/dist/mermaid.esm.min.mjs',
  out('mermaid/mermaid.esm.min.mjs'),
)
for (const f of fs
  .readdirSync(`node_modules/mermaid/dist/${chunks}`)
  .filter((f) => f.endsWith('.mjs'))) {
  fs.copyFileSync(
    `node_modules/mermaid/dist/${chunks}/${f}`,
    out(`mermaid/${chunks}/${f}`),
  )
}

const pdf = 'node_modules/pdfjs-dist'
fs.mkdirSync(out('pdfjs'), { recursive: true })
for (const asset of ['cmaps', 'standard_fonts', 'wasm', 'iccs', 'LICENSE']) {
  fs.cpSync(`${pdf}/${asset}`, out(`pdfjs/${asset}`), { recursive: true })
}
fs.copyFileSync(
  `${pdf}/build/pdf.worker.min.mjs`,
  out('pdfjs/pdf.worker.min.mjs'),
)

fs.mkdirSync(out('zxing'), { recursive: true })
fs.copyFileSync(
  'node_modules/zxing-wasm/dist/reader/zxing_reader.wasm',
  out('zxing/zxing_reader.wasm'),
)
// The reader is zxing-cpp built by zxing-wasm and driven by barcode-detector;
// their licenses go with it. zxing-cpp's comes from the commit the reader was
// built from, as no package ships it.
for (const [from, to] of [
  ['scripts/vendor-licenses/zxing-cpp-LICENSE.txt', 'LICENSE-zxing-cpp.txt'],
  ['node_modules/zxing-wasm/LICENSE', 'LICENSE-zxing-wasm.txt'],
  ['node_modules/barcode-detector/LICENSE', 'LICENSE-barcode-detector.txt'],
]) {
  fs.copyFileSync(from, out(`zxing/${to}`))
}

// The voice client's worklets, which the page loads as its own files, and
// the license they come under.
fs.mkdirSync(out('voice'), { recursive: true })
for (const f of ['capture-worklet.js', 'player-worklet.js']) {
  fs.copyFileSync(`node_modules/tinfoil-voice/dist/${f}`, out(`voice/${f}`))
}
fs.copyFileSync(
  'node_modules/tinfoil-voice/LICENSE',
  out('voice/LICENSE-tinfoil-voice.txt'),
)

const version = (pkg) =>
  JSON.parse(fs.readFileSync(`node_modules/${pkg}/package.json`, 'utf8'))
    .version
console.log(
  `public/vendor: pyodide ${version('pyodide')}, mermaid ${version('mermaid')}, zxing-wasm ${version('zxing-wasm')}`,
)
