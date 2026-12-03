/**
 * One-shot priming of the LaTeX worker's file cache.
 *
 * tstex fetches bundle files one by one with synchronous requests, but with
 * `cache: 'persistent'` it first loads everything found in Cache Storage
 * under `tstex-<bundle version>`. `scripts/fetch-texmf.mjs` packs the files
 * the shipped templates need into `pack.tar.gz`; this module downloads that
 * once, unpacks it and stores each file where the worker will look for it.
 */

/** Parse a ustar archive into path -> bytes (regular files only). */
export function parseTar(tar: Uint8Array): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>()
  const ascii = (start: number, length: number) => {
    const end = tar.indexOf(0, start)
    return new TextDecoder().decode(
      tar.subarray(
        start,
        end < 0 || end > start + length ? start + length : end,
      ),
    )
  }
  for (let offset = 0; offset + 512 <= tar.length;) {
    const name = ascii(offset, 100)
    if (!name) break
    const size = parseInt(ascii(offset + 124, 12), 8)
    const type = tar[offset + 156]
    const prefix = ascii(offset + 345, 155)
    const data = tar.subarray(offset + 512, offset + 512 + size)
    if (type === 0x30 || type === 0) {
      files.set(prefix ? `${prefix}/${name}` : name, data)
    }
    offset += 512 + Math.ceil(size / 512) * 512
  }
  return files
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

// tstex keeps each bundle version's files in a cache of its own.
const CACHE_PREFIX = 'tstex-'
const INDEX_FILE = 'index.json.gz'
// The format is stored last, so a cache holding it holds the whole pack.
const FORMAT_FILE = 'fmt/latex.fmt'

async function bundleVersion(index: Uint8Array): Promise<string> {
  return JSON.parse(new TextDecoder().decode(await gunzip(index))).version
}

/**
 * Fill the worker's cache from `<texmf>/pack.tar.gz` unless the bundle this
 * app ships is already stored. Failures are swallowed: without the pack the
 * worker still works, fetching files one at a time.
 */
export async function primeTexmfCache(texmfUrl: string): Promise<void> {
  if (typeof caches === 'undefined') return
  const base = new URL(texmfUrl, location.href).href
  const shipped = await fetch(base + INDEX_FILE)
  if (!shipped.ok) return
  const version = await bundleVersion(
    new Uint8Array(await shipped.arrayBuffer()),
  )
  const cacheName = CACHE_PREFIX + version
  const store = await caches.open(cacheName)
  if (await store.match(base + FORMAT_FILE)) return
  const response = await fetch(base + 'pack.tar.gz')
  if (!response.ok || !response.body) return
  const tar = new Uint8Array(
    await new Response(
      response.body.pipeThrough(new DecompressionStream('gzip')),
    ).arrayBuffer(),
  )
  const files = parseTar(tar)
  const index = files.get(INDEX_FILE)
  const format = files.get(FORMAT_FILE)
  if (!index || !format || (await bundleVersion(index)) !== version) return
  const put = (path: string, bytes: Uint8Array) =>
    store.put(base + path, new Response(bytes as BlobPart))
  await Promise.all(
    [...files]
      .filter(([path]) => path !== FORMAT_FILE)
      .map(([path, bytes]) => put(path, bytes)),
  )
  await put(FORMAT_FILE, format)
  // The worker reads only the shipped version's cache.
  for (const name of await caches.keys()) {
    if (name.startsWith(CACHE_PREFIX) && name !== cacheName)
      await caches.delete(name)
  }
}
