// Mirror the tstex TeX Live bundle into public/vendor/texmf/ so the LaTeX
// worker fetches fonts and packages from this origin (connect-src 'self'),
// and write pack.tar.gz: the files the shipped templates need, in one
// download, which the app unpacks into the worker's Cache Storage. Downloads
// are kept in node_modules/.cache/texmf/ so repeated builds do not refetch.
// Runs after copy-vendor.mjs (which empties public/vendor/).
//
// Every file is pinned by its SHA-256 in scripts/texmf-files.sha256, so a
// build ships the bundle that was reviewed or fails. `--update` pins the
// bundle the source serves now.
// Usage: node scripts/fetch-texmf.mjs [--update]
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import pLimit from 'p-limit'

const SOURCE =
  process.env.TEXMF_SOURCE_URL ||
  'https://lsd-cat.github.io/tstex/bundles/minimal/'
const CACHE_DIR = 'node_modules/.cache/texmf'
const OUT_DIR = 'public/vendor/texmf'
const LOCK_FILE = 'scripts/texmf-files.sha256'
const PACK_LIST = 'scripts/texmf-pack-files.txt'
const INDEX = 'index.json.gz'
const FORMAT = 'fmt/latex.fmt'
const CONCURRENCY = 16

const sha256 = (data) => createHash('sha256').update(data).digest('hex')

// A bundle path names a file inside the bundle. The source's index lists
// them, and each becomes a path on this disk.
export function bundlePath(file) {
  if (
    typeof file !== 'string' ||
    !file ||
    path.posix.isAbsolute(file) ||
    path.posix.normalize(file) !== file ||
    file.split('/').includes('..')
  )
    throw new Error(`refusing bundle path ${JSON.stringify(file)}`)
  return file
}

async function download(source, file) {
  const res = await fetch(source + bundlePath(file))
  if (!res.ok) throw new Error(`${source}${file}: HTTP ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}

// The lock holds one "<sha256>  <path>" line per file, as sha256sum writes.
export function readLock(text) {
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [, hash, file] = line.match(/^([0-9a-f]{64}) {2}(.+)$/) ?? []
      if (!hash) throw new Error(`bad line in ${LOCK_FILE}: ${line}`)
      return { hash, file: bundlePath(file) }
    })
}

function store(cacheDir, file, data) {
  const target = path.join(cacheDir, file)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, data)
}

// The lock of the bundle the source serves now, whose files it leaves in
// the cache.
export async function pin(source, cacheDir) {
  const index = await download(source, INDEX)
  const listed = Object.values(JSON.parse(gunzipSync(index).toString()).files)
  const files = [...new Set([FORMAT, ...listed.map((f) => bundlePath(f.path))])]
  const limit = pLimit(CONCURRENCY)
  const lines = await Promise.all(
    files.map((file) =>
      limit(async () => {
        const data = await download(source, file)
        store(cacheDir, file, data)
        return `${sha256(data)}  ${file}`
      }),
    ),
  )
  store(cacheDir, INDEX, index)
  lines.push(`${sha256(index)}  ${INDEX}`)
  return (
    lines.sort((a, b) => (a.slice(66) < b.slice(66) ? -1 : 1)).join('\n') + '\n'
  )
}

// Fills the cache with the pinned files, fetching any it lacks or holds
// other bytes of, and refuses a file the source serves differently.
export async function mirror(source, lock, cacheDir) {
  const limit = pLimit(CONCURRENCY)
  await Promise.all(
    lock.map(({ hash, file }) =>
      limit(async () => {
        const target = path.join(cacheDir, file)
        if (fs.existsSync(target) && sha256(fs.readFileSync(target)) === hash)
          return
        const data = await download(source, file)
        if (sha256(data) !== hash)
          throw new Error(
            `${source}${file} differs from its SHA-256 in ${LOCK_FILE}; run \`node scripts/fetch-texmf.mjs --update\` to pin the bundle the source serves now`,
          )
        store(cacheDir, file, data)
      }),
    ),
  )
}

// Minimal ustar writer: every bundle path is far below the 100-byte name
// field, so no prefix or long-name entries are needed.
function tarEntry(name, data) {
  if (Buffer.byteLength(name) > 100)
    throw new Error(`tar name too long: ${name}`)
  const header = Buffer.alloc(512)
  header.write(name, 0)
  header.write('0000644\0', 100)
  header.write('0000000\0', 108)
  header.write('0000000\0', 116)
  header.write(data.length.toString(8).padStart(11, '0') + '\0', 124)
  header.write('00000000000\0', 136)
  header.write('        ', 148)
  header.write('0', 156)
  header.write('ustar\0', 257)
  header.write('00', 263)
  const checksum = header.reduce((sum, byte) => sum + byte, 0)
  header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148)
  const padding = Buffer.alloc((512 - (data.length % 512)) % 512)
  return Buffer.concat([header, data, padding])
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--update'))
    fs.writeFileSync(LOCK_FILE, await pin(SOURCE, CACHE_DIR))
  const lock = readLock(fs.readFileSync(LOCK_FILE, 'utf8'))
  await mirror(SOURCE, lock, CACHE_DIR)

  fs.rmSync(OUT_DIR, { recursive: true, force: true })
  for (const { file } of lock) {
    fs.mkdirSync(path.dirname(path.join(OUT_DIR, file)), { recursive: true })
    fs.copyFileSync(path.join(CACHE_DIR, file), path.join(OUT_DIR, file))
  }

  const pinned = new Set(lock.map(({ file }) => file))
  const packList = fs
    .readFileSync(PACK_LIST, 'utf8')
    .split('\n')
    .filter(Boolean)
  const missing = packList.filter((f) => !pinned.has(f))
  if (missing.length)
    throw new Error(`pack list not in bundle: ${missing.join(', ')}`)
  const entries = [INDEX, FORMAT, ...packList].map((f) =>
    tarEntry(f, fs.readFileSync(path.join(CACHE_DIR, f))),
  )
  const tar = Buffer.concat([...entries, Buffer.alloc(1024)])
  fs.writeFileSync(
    path.join(OUT_DIR, 'pack.tar.gz'),
    gzipSync(tar, { level: 9 }),
  )
  const { version } = JSON.parse(
    gunzipSync(fs.readFileSync(path.join(CACHE_DIR, INDEX))).toString(),
  )
  console.log(
    `public/vendor/texmf: ${lock.length} pinned files from ${SOURCE} (version ${version}), pack.tar.gz ${entries.length} entries`,
  )
}
