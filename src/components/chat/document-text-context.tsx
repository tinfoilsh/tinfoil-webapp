import type { ProjectFileSave } from '@/components/project/project-context'
import { createContext, useContext, type ReactNode } from 'react'
import type { Attachment } from './types'

export type LoadDocumentText = (attachment: Attachment) => Promise<string>
export type LoadOriginalFile = (attachment: Attachment) => Promise<Blob>
export type PromoteAttachment = (attachment: Attachment) => ProjectFileSave

const DocumentTextContext = createContext<LoadDocumentText | null>(null)
const OriginalFileContext = createContext<LoadOriginalFile | null>(null)
const PromoteAttachmentContext = createContext<PromoteAttachment | null>(null)

// A stored document's text stays out of its message, so the document list
// reads it to preview and open the document. The file a document was
// uploaded as is read where the chat keeps it, to download.
export function DocumentTextProvider({
  load,
  loadOriginal,
  promote,
  children,
}: {
  load?: LoadDocumentText
  loadOriginal?: LoadOriginalFile
  promote?: PromoteAttachment
  children: ReactNode
}) {
  return (
    <DocumentTextContext.Provider value={load ?? null}>
      <OriginalFileContext.Provider value={loadOriginal ?? null}>
        <PromoteAttachmentContext.Provider value={promote ?? null}>
          {children}
        </PromoteAttachmentContext.Provider>
      </OriginalFileContext.Provider>
    </DocumentTextContext.Provider>
  )
}

export function useDocumentText(): LoadDocumentText | null {
  return useContext(DocumentTextContext)
}

export function useOriginalFile(): LoadOriginalFile | null {
  return useContext(OriginalFileContext)
}

export function usePromoteAttachment(): PromoteAttachment | null {
  return useContext(PromoteAttachmentContext)
}
