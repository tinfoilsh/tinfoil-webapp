import type { Protocol } from 'devtools-protocol'
import { extractText, getDocumentProxy } from 'unpdf'
import { MAX_UPLOAD_CHARS } from '../config'
import { BrowserError } from './errors'

const MAX_PDF_PAGES = 250
const MAX_PDF_TEXT_CHARS = 2_000_000

export function pdfOf(frame: Protocol.Page.Frame) {
  return frame.mimeType === 'application/pdf' ? { url: frame.url } : undefined
}

export async function pdfText(
  resource: Protocol.Page.GetResourceContentResponse,
  signal: AbortSignal,
) {
  if (!resource.base64Encoded || !resource.content)
    throw new BrowserError(
      'PDF_UNAVAILABLE',
      'Chrome did not return the PDF data.',
    )
  const tooLarge = () =>
    new BrowserError(
      'PDF_TOO_LARGE',
      'This PDF is too large to read in the browser. Ask for a smaller excerpt.',
    )
  if (resource.content.length > MAX_UPLOAD_CHARS) throw tooLarge()
  const document = await getDocumentProxy(atob(resource.content), {
    useWasm: false,
  })
  try {
    if (document.numPages > MAX_PDF_PAGES) throw tooLarge()
    const pages: string[] = []
    let chars = 0
    for (let page = 1; page <= document.numPages; page++) {
      signal.throwIfAborted()
      const { text } = await extractText(document, { pages: [page] })
      const content = text[0].trim()
      chars += content.length
      if (chars > MAX_PDF_TEXT_CHARS) throw tooLarge()
      pages.push(`[Page ${page} of ${document.numPages}]\n${content}`)
    }
    if (!chars)
      throw new BrowserError(
        'PDF_NO_TEXT',
        'This PDF has no extractable text. Use a screenshot to inspect a visible page.',
      )
    return pages.join('\n\n')
  } finally {
    await document.loadingTask.destroy()
  }
}
