import { act, renderHook } from '@testing-library/react'
import { ERROR_ACTIONS, ERROR_CODES } from '@tinfoil/chat-client/protocol'
import { HarnessError } from '@tinfoil/chat-client/sse'
import type {
  AttachmentDescriptor,
  FileGroup,
} from '@tinfoil/chat-client/types'
import { expect, test, vi } from 'vitest'
import { MAX_MESSAGE_ATTACHMENTS } from '../src/config'
import { commandSchema } from '../src/messages'
import { useDraftAttachments } from '../src/panel/draft-attachments'

// The files a session's composer takes: images, which the chat service
// scales for models, and documents.
const GROUPS: FileGroup[] = [
  { accept: ['.png'], maxBytes: 1000, imageMaxSide: 1536 },
  { accept: ['.pdf', '.txt'], maxBytes: 2000 },
]
const png = (name: string) =>
  new File(['png'], `${name}.png`, { type: 'image/png' })
const converted = (name: string, kind = 'image'): AttachmentDescriptor => ({
  id: name,
  kind,
  fileName: `${name}.png`,
  mimeType: 'image/png',
  thumbnail: `thumbnail of ${name}`,
  base64: `copy of ${name}`,
})

// Uploads the test answers itself, by file name.
function drafting(groups = GROUPS) {
  const uploads = new Map<string, PromiseWithResolvers<AttachmentDescriptor>>()
  const errors: string[] = []
  const hook = renderHook(() =>
    useDraftAttachments(
      (file) => {
        const upload = Promise.withResolvers<AttachmentDescriptor>()
        uploads.set(file.name, upload)
        return upload.promise
      },
      groups,
      (message) => errors.push(message),
    ),
  )
  return { draft: () => hook.result.current, uploads, errors }
}

test('an image-only session rejects a PDF, an unreadable upload and a conversion failure', async () => {
  const { draft, uploads, errors } = drafting([GROUPS[0]])
  act(() =>
    draft().add([
      png('kept'),
      png('document'),
      png('refused'),
      new File(['%PDF'], 'report.pdf', { type: 'application/pdf' }),
    ]),
  )
  await vi.waitFor(() => expect(uploads.size).toBe(3))
  // A document is not taken as an image, though the chat service reads it.
  await vi.waitFor(() => expect(errors).toHaveLength(1))
  expect(errors[0]).toContain('report.pdf')
  expect(draft().attachments.map(({ fileName }) => fileName)).toEqual([
    'kept.png',
    'document.png',
    'refused.png',
  ])

  await act(async () => uploads.get('kept.png')!.resolve(converted('kept')))
  await act(async () =>
    uploads.get('document.png')!.resolve(converted('document', 'document')),
  )
  const refusal = new HarnessError(
    {
      code: ERROR_CODES.attachmentUnsupported,
      action: ERROR_ACTIONS.revise,
      message: 'The image could not be decoded',
    },
    415,
  )
  await act(async () => uploads.get('refused.png')!.reject(refusal))
  expect(errors.slice(1)).toEqual([
    expect.stringContaining('document.png'),
    refusal.message,
  ])
  expect(draft().attachments).toEqual([
    {
      key: expect.any(String),
      fileName: 'kept.png',
      attachment: converted('kept'),
    },
  ])

  // A message takes the images converted when it is sent; one still
  // uploading stays for the next.
  act(() => draft().add([png('later')]))
  await vi.waitFor(() => expect(uploads.has('later.png')).toBe(true))
  act(() =>
    draft().take(draft().attachments.filter(({ attachment }) => attachment)),
  )
  expect(draft().attachments).toEqual([
    { key: expect.any(String), fileName: 'later.png' },
  ])
})

test('a new kind of file offered by the session keeps its payload when sent', async () => {
  const { draft, uploads } = drafting([
    { accept: ['.drawing'], maxBytes: 2000 },
  ])
  const file = new File(['sketch'], 'example.drawing')
  const converted = {
    id: 'sketch',
    kind: 'drawing',
    fileName: file.name,
    mimeType: file.type,
    textContent: 'Shapes and labels',
  }
  act(() => draft().add([file]))
  await vi.waitFor(() => expect(uploads.has(file.name)).toBe(true))
  await act(async () => uploads.get(file.name)!.resolve(converted))
  const command = {
    kind: 'send',
    content: '',
    effort: 'low',
    model: 'gpt-oss-120b',
    attachments: draft().attachments.map(({ attachment }) => attachment),
  }
  expect(commandSchema.parse(command)).toMatchObject({
    attachments: [converted],
  })
})

test('a draft takes no more attachments than a message carries, and none before the chat service says which it takes', async () => {
  const { draft, uploads, errors } = drafting()
  act(() =>
    draft().add(
      Array.from({ length: MAX_MESSAGE_ATTACHMENTS + 1 }, (_, at) =>
        png(`${at}`),
      ),
    ),
  )
  expect(draft().attachments).toHaveLength(MAX_MESSAGE_ATTACHMENTS)
  expect(errors).toHaveLength(1)
  await vi.waitFor(() => expect(uploads.size).toBe(MAX_MESSAGE_ATTACHMENTS))

  const unconnected = drafting([])
  act(() => unconnected.draft().add([png('early')]))
  expect(unconnected.draft().attachments).toEqual([])
  expect(unconnected.errors).toHaveLength(1)
  expect(unconnected.uploads.size).toBe(0)
})
