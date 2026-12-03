import { PdfPreview } from '@/components/preview/pdf-preview'
import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const { getDocument } = vi.hoisted(() => ({ getDocument: vi.fn() }))
vi.mock('/vendor/pdfjs/pdf.mjs', () => ({
  GlobalWorkerOptions: {},
  getDocument,
}))

describe('PdfPreview', () => {
  it('opens no document for a preview closed while pdf.js loads', async () => {
    const { unmount } = render(<PdfPreview data={new Uint8Array([1])} />)
    unmount()
    await vi.dynamicImportSettled()
    expect(getDocument).not.toHaveBeenCalled()
  })
})
