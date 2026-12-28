import { createQrReader, QR_READER_WASM_PATH } from '@/services/keys/qr-reader'
import { purgeZXingModule } from 'barcode-detector/ponyfill'
import { readFile } from 'node:fs/promises'
import qrcode from 'qrcode-generator'
import { afterEach, expect, it, vi } from 'vitest'

const KEY = `key_${'ar'.repeat(32)}`
// The reader scripts/copy-vendor.mjs serves, as the pinned package ships it.
const PINNED_READER = 'node_modules/zxing-wasm/dist/reader/zxing_reader.wasm'
const PIXELS_PER_MODULE = 4
const QUIET_ZONE_MODULES = 4

afterEach(() => {
  purgeZXingModule()
  vi.unstubAllGlobals()
})

// A video frame showing `text` as a QR code, as the reader sees one: its
// pixels.
function frameShowing(text: string): HTMLVideoElement {
  const qr = qrcode(0, 'M')
  qr.addData(text)
  qr.make()
  const count = qr.getModuleCount()
  const size = (count + 2 * QUIET_ZONE_MODULES) * PIXELS_PER_MODULE
  const data = new Uint8ClampedArray(size * size * 4).fill(255)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const row = Math.floor(y / PIXELS_PER_MODULE) - QUIET_ZONE_MODULES
      const column = Math.floor(x / PIXELS_PER_MODULE) - QUIET_ZONE_MODULES
      const inCode = row >= 0 && column >= 0 && row < count && column < count
      if (inCode && qr.isDark(row, column)) {
        const pixel = (y * size + x) * 4
        data.fill(0, pixel, pixel + 3)
      }
    }
  }
  return {
    data,
    width: size,
    height: size,
    colorSpace: 'srgb',
    [Symbol.toStringTag]: 'ImageData',
  } as unknown as HTMLVideoElement
}

// Serves `reader` at the path this origin serves the QR reader from, and
// records every request.
function serveReader(reader: Uint8Array) {
  const requested: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      requested.push(String(url))
      if (String(url) !== QR_READER_WASM_PATH)
        return new Response(null, { status: 404 })
      return new Response(reader.slice())
    }),
  )
  return requested
}

function nativeDetector(formats: string[], rawValue: string) {
  return class {
    static getSupportedFormats = async () => formats
    detect = async () => [{ rawValue }]
  }
}

it('reads a QR code with the pinned reader, loaded only from this origin', async () => {
  const requested = serveReader(await readFile(PINNED_READER))

  const reader = await createQrReader()

  expect(await reader.read(frameShowing(KEY))).toBe(KEY)
  expect(requested).toEqual([QR_READER_WASM_PATH])
})

it('refuses a reader other than the one the app was built with', async () => {
  const pinned = await readFile(PINNED_READER)
  const altered = pinned.slice()
  altered[altered.length - 1] ^= 1
  serveReader(altered)

  await expect(createQrReader()).rejects.toThrow(
    'The QR reader is not the one this app was built with',
  )
})

it("reads with the browser's own detector where it reads QR codes, loading nothing", async () => {
  vi.stubGlobal('BarcodeDetector', nativeDetector(['qr_code'], KEY))
  const requested = serveReader(await readFile(PINNED_READER))

  const reader = await createQrReader()

  expect(await reader.read(frameShowing('anything'))).toBe(KEY)
  expect(requested).toEqual([])
})

it("loads the pinned reader where the browser's detector reads no QR codes", async () => {
  vi.stubGlobal('BarcodeDetector', nativeDetector(['ean_13'], 'not a key'))
  const requested = serveReader(await readFile(PINNED_READER))

  const reader = await createQrReader()

  expect(await reader.read(frameShowing(KEY))).toBe(KEY)
  expect(requested).toEqual([QR_READER_WASM_PATH])
})
