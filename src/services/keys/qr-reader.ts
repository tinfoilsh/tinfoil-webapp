import type { BarcodeDetector as BarcodeDetectorPonyfill } from 'barcode-detector/ponyfill'

/**
 * Where this origin serves zxing's QR reader WebAssembly, which
 * scripts/copy-vendor.mjs copies from the pinned package.
 */
export const QR_READER_WASM_PATH = '/vendor/zxing/zxing_reader.wasm'

const QR_FORMAT = 'qr_code'

/** Reads the first QR code in a video frame. */
export interface QrReader {
  read(frame: HTMLVideoElement): Promise<string | null>
}

type Detector = Pick<BarcodeDetectorPonyfill, 'detect'>

interface NativeBarcodeDetector {
  new (options: { formats: string[] }): Detector
  getSupportedFormats(): Promise<readonly string[]>
}

/**
 * A QR reader: the browser's own barcode detector where it reads QR codes,
 * else zxing's WebAssembly reader, loaded only now, only from this origin,
 * and only as the build pinned it.
 */
export async function createQrReader(): Promise<QrReader> {
  const native = await nativeQrDetector()
  if (native) return readerOf(native)
  const { BarcodeDetector, prepareZXingModule, ZXING_WASM_SHA256 } =
    await import('barcode-detector/ponyfill')
  const wasmBinary = await fetchPinnedReader(ZXING_WASM_SHA256)
  // Given the bytes, the reader fetches nothing, from its CDN or elsewhere.
  await prepareZXingModule({ overrides: { wasmBinary }, fireImmediately: true })
  return readerOf(new BarcodeDetector({ formats: [QR_FORMAT] }))
}

async function nativeQrDetector(): Promise<Detector | null> {
  const native = (globalThis as { BarcodeDetector?: NativeBarcodeDetector })
    .BarcodeDetector
  if (!native) return null
  try {
    const formats = await native.getSupportedFormats()
    return formats.includes(QR_FORMAT)
      ? new native({ formats: [QR_FORMAT] })
      : null
  } catch {
    return null
  }
}

async function fetchPinnedReader(sha256Hex: string): Promise<ArrayBuffer> {
  const response = await fetch(QR_READER_WASM_PATH)
  if (!response.ok)
    throw new Error(`The QR reader failed to load (${response.status})`)
  const bytes = await response.arrayBuffer()
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const hex = Array.from(digest, (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
  if (hex !== sha256Hex)
    throw new Error('The QR reader is not the one this app was built with')
  return bytes
}

function readerOf(detector: Detector): QrReader {
  return {
    async read(frame) {
      const [code] = await detector.detect(frame)
      return code?.rawValue ?? null
    },
  }
}
