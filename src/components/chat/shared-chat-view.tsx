import type { BaseModel } from '@/config/models'
import { originalOrCopy } from '@/services/harness/open-attachments'
import { ERROR_ACTIONS, ERROR_CODES } from '@/services/harness/protocol'
import { sharedAttachment, sharedOriginal } from '@/services/harness/shares'
import { speakText } from '@/services/harness/speech'
import { HarnessError } from '@/services/harness/sse'
import type { SharedThread } from '@/services/harness/types'
import { messageView, shownMessages } from '@/services/harness/view-model'
import { useCallback, useMemo } from 'react'
import { DocumentTextProvider } from './document-text-context'
import { ImageGalleryProvider } from './image-gallery-context'
import { MessageRendererHost } from './message-renderer-host'
import { priorCitationEntriesByMessage } from './renderers/components/citation-url'
import { messageOutputContent } from './renderers/default/timeline-segments'
import { SpeechProvider } from './speech-context'
import type { Attachment } from './types'
export function SharedChatView({
  chatData,
  isDarkMode,
  model,
}: {
  chatData: SharedThread
  isDarkMode: boolean
  model: BaseModel
}) {
  // An attachment offers the file it was uploaded as when the share names
  // where that file is.
  const { messages, sharedFiles } = useMemo(() => {
    // Legacy attachment IDs can repeat in different messages.
    type SharedFile = NonNullable<
      SharedThread['messages'][number]['attachments']
    >[number]
    const sharedFiles = new Map<Attachment, SharedFile>()
    const messages = shownMessages(chatData.messages).map((m) => {
      const view = messageView(
        {
          ...m,
          attachments: m.attachments?.map((attachment) => ({
            ...attachment,
            hasOriginal: !!attachment.original,
          })),
        },
        false,
        {},
        true,
      )
      view.attachments?.forEach((attachment, index) => {
        const file = m.attachments?.[index]
        if (file) sharedFiles.set(attachment, file)
      })
      return view
    })
    return { messages, sharedFiles }
  }, [chatData])
  const priorCitations = useMemo(
    () => priorCitationEntriesByMessage(messages),
    [messages],
  )
  // A shared attachment's blob, read with the key the share names for it.
  const readShared = useCallback(
    async (attachment: Attachment, signal?: AbortSignal) => {
      const shared = sharedFiles.get(attachment)
      const copy = async () => {
        const attKey = shared?.attKey
        if (!attKey)
          throw new HarnessError({
            code: ERROR_CODES.threadNotFound,
            action: ERROR_ACTIONS.stop,
            message: 'This attachment is not part of the share.',
          })
        return sharedAttachment(attachment.id, attKey, signal)
      }
      const original = shared?.original
      return attachment.type === 'image' && attachment.animated && original
        ? originalOrCopy(
            () => sharedOriginal(original.id, original.attKey, signal),
            copy,
            signal,
          )
        : copy()
    },
    [sharedFiles],
  )
  // A shared stored document holds its text in its blob, which the harness
  // reads as text with the share's attachment key.
  const loadDocumentText = useCallback(
    async (attachment: Attachment) => (await readShared(attachment)).text(),
    [readShared],
  )
  // The file a shared attachment was uploaded as, read with the id and key
  // the share names for it.
  const loadOriginal = useCallback(
    async (attachment: Attachment) => {
      const original = sharedFiles.get(attachment)?.original
      if (!original)
        throw new HarnessError({
          code: ERROR_CODES.threadNotFound,
          action: ERROR_ACTIONS.stop,
          message: 'This file is not part of the share.',
        })
      return sharedOriginal(original.id, original.attKey)
    },
    [sharedFiles],
  )
  // The harness reads a shared message's text, as it reads text a user
  // selected.
  const speak = useCallback(
    (messageId: string, signal: AbortSignal) => {
      const target = messages.find((message) => message.id === messageId)
      return speakText(target ? messageOutputContent(target) : '', signal)
    },
    [messages],
  )
  return (
    <ImageGalleryProvider
      messages={messages}
      loadImage={readShared}
      loadOriginal={loadOriginal}
    >
      <DocumentTextProvider load={loadDocumentText} loadOriginal={loadOriginal}>
        <SpeechProvider speak={speak}>
          <div className="mx-auto w-full min-w-0 max-w-3xl px-4 pb-6 pt-8">
            {messages.map((message, index) => (
              <MessageRendererHost
                key={message.id}
                message={message}
                messageIndex={index}
                model={model}
                isDarkMode={isDarkMode}
                priorCitationEntries={priorCitations[index] || undefined}
              />
            ))}
          </div>
        </SpeechProvider>
      </DocumentTextProvider>
    </ImageGalleryProvider>
  )
}
