import type { ChatCredits } from '@tinfoil/chat-client/chat-credential'
import { MAX_WRITTEN_ANSWER_LENGTH } from '@tinfoil/chat-client/protocol'
import type { AnswerSaveStatus } from '@tinfoil/chat-client/question-answers'
import type { ChatState } from '@tinfoil/chat-client/reducer'
import type { ScheduledTimer } from '@tinfoil/chat-client/timers'
import type {
  AttachmentDescriptor,
  BrowserToolRequest,
  HarnessErrorBody,
  Session,
} from '@tinfoil/chat-client/types'
import type { VerificationDocument } from '@tinfoil/chat-client/verification-document'
import { z } from 'zod'
import { selectedTabSchema } from './browser/selected-tab'
import {
  MAX_DOCUMENT_CHARS,
  MAX_FILE_NAME_CHARS,
  MAX_IDENTIFIER_CHARS,
  MAX_MESSAGE_ATTACHMENTS,
  MAX_PROMPT_CHARS,
  MAX_QUESTION_ID_CHARS,
  MAX_QUESTION_OPTIONS,
  MAX_QUESTIONS,
  MAX_RECORDING_CHARS,
  MAX_UPLOAD_CHARS,
} from './config'
import type { QueuedMessage, TaskPhase } from './storage'

const extractedText = z.string().max(MAX_DOCUMENT_CHARS)
export const attachmentSchema = z
  .object({
    id: z.string().min(1).max(200),
    kind: z.string().min(1),
    fileName: z.string().max(MAX_FILE_NAME_CHARS),
    mimeType: z.string().max(100),
    size: z.number().int().nonnegative().optional(),
    // An image as the chat service converted it for a message to send, with the
    // copy models read.
    thumbnail: z.string().max(MAX_UPLOAD_CHARS).optional(),
    description: z.string().max(MAX_PROMPT_CHARS).optional(),
    // The file, in base64.
    base64: z.string().min(1).max(MAX_UPLOAD_CHARS).optional(),
    textContent: extractedText.optional(),
    pages: z
      .array(
        z.object({
          page: z.number().int(),
          text: extractedText,
          image: z.string().max(MAX_DOCUMENT_CHARS),
          is_scanned: z.boolean(),
        }),
      )
      .optional(),
  })
  .refine(({ kind, base64, textContent, pages }) => {
    switch (kind) {
      case 'image':
        return !!base64
      case 'audio':
        return !!textContent
      case 'document':
        return (
          !!textContent || pages?.some(({ text, image }) => !!text || !!image)
        )
      default:
        return true
    }
  })
export type SentAttachment = z.infer<typeof attachmentSchema>

const identifier = z.string().min(1).max(MAX_IDENTIFIER_CHARS)
// Changes to the answers of a questions card, by question id, of no more
// questions than a card asks.
const answerChanges = <Value extends z.ZodType>(value: Value) =>
  z
    .record(z.string().min(1).max(MAX_QUESTION_ID_CHARS), value.nullable())
    .refine((changes) => Object.keys(changes).length <= MAX_QUESTIONS)

export const commandSchema = z
  .discriminatedUnion('kind', [
    // A message of text, files, or both. One of neither sends the model the
    // answers the user gave in the chat's questions cards, alone, which the
    // worker refuses of a chat that has none to send.
    z.object({
      kind: z.literal('send'),
      content: z.string().trim().max(MAX_PROMPT_CHARS),
      promptId: identifier.nullable().optional(),
      tab: selectedTabSchema.optional(),
      attachments: z
        .array(attachmentSchema)
        .max(MAX_MESSAGE_ATTACHMENTS)
        .optional(),
      model: z.string().max(100),
      effort: z.enum(['low', 'medium', 'high']),
      autoIntelligence: z.string().max(100).optional(),
    }),
    z.object({ kind: z.literal('resume') }),
    z.object({ kind: z.literal('stop') }),
    z.object({
      kind: z.literal('review'),
      executionId: z.string(),
      allow: z.boolean(),
    }),
    // Whether Tinfoil may use the browser, as the task asked.
    z.object({ kind: z.literal('consent'), allow: z.boolean() }),
    z.object({ kind: z.literal('select'), id: z.string() }),
    z.object({ kind: z.literal('new') }),
    z.object({ kind: z.literal('delete'), id: z.string() }),
    // A message waiting for the reply goes now, stopping the reply.
    z.object({ kind: z.literal('sendQueued'), id: z.string() }),
    z.object({ kind: z.literal('removeQueued'), id: z.string() }),
    // The user accepted the API credits offered at the hourly limit.
    z.object({
      kind: z.literal('acceptCredits'),
      until: z.number().int().positive(),
    }),
    // The user changed their answers in a questions card of a reply: by
    // question id, the options picked or what they wrote, or null to take
    // either back.
    z.object({
      kind: z.literal('answer'),
      messageId: identifier,
      toolCallId: identifier,
      answers: answerChanges(
        z
          .array(z.string().min(1).max(MAX_QUESTION_ID_CHARS))
          .max(MAX_QUESTION_OPTIONS),
      ).optional(),
      written: answerChanges(
        z.string().trim().min(1).max(MAX_WRITTEN_ANSWER_LENGTH),
      ).optional(),
    }),
    // The answers a save failed to keep are saved again.
    z.object({ kind: z.literal('retryAnswers') }),
    // Cancels the active scheduled wake-up timer on the open chat.
    z.object({ kind: z.literal('cancelTimer') }),
  ])
  // A change of answers names a question.
  .refine(
    (command) =>
      command.kind !== 'answer' ||
      Object.keys({ ...command.answers, ...command.written }).length > 0,
    'A change of answers names a question.',
  )
export type Command = z.infer<typeof commandSchema>

export interface View {
  session?: Session
  verified: boolean
  // What verifying the chat service established, or where it was rejected,
  // as the verification center shows it.
  verification?: VerificationDocument
  tasks: { id: string; title: string; updatedAt: number }[]
  task?: {
    id: string
    title: string
    promptName?: string
    state: ChatState
    phase: TaskPhase
    model: string
    effort: 'low' | 'medium' | 'high'
    autoIntelligence?: string
    error?: string
    // The quota whose end left the task its error, as the chat service names
    // it: the hourly limit, the API credits that paid past it, or a limit of
    // the free plan.
    quota?: string
    // When that quota resets, where the chat service said.
    resetsAt?: string
    // The code of that error, which says which limit of the free plan left
    // it where one did.
    code?: string
    // A setback the task is getting over by itself, for as long as it is.
    notice?: string
    // The browser actions whose picture of the page this device keeps, by
    // the id of the tool call each answered.
    captures: string[]
    queue: QueuedMessage[]
    // The messages that resumed the task, which the chat does not show.
    resumes: string[]
    // The questions cards that take answers now, by widget call: those of
    // the chat as this device keeps it, while no reply is under way.
    answerable: string[]
    // The save of each questions card's answers that is under way or
    // failed, by widget call. The chat shows those answers meanwhile.
    answerSaves: Record<string, AnswerSaveStatus>
    timer?: ScheduledTimer
  }
  pending?: BrowserToolRequest & { preview: string }
  // The task waits for the user to let Tinfoil use their browser.
  askingConsent?: boolean
  // Paying for chat with API credits past the hourly limit, as the control
  // plane last reported it.
  credits?: ChatCredits
  error?: string
}

// Why the worker could not do what the panel asked: in the chat service's own
// words where it was the one to refuse.
export interface Failure {
  error: string
  refusal?: { detail: HarnessErrorBody; status?: number }
}

export type ToPanel =
  | { type: 'state'; view: View }
  | { type: 'draft'; text: string; fresh?: boolean }
  | { type: 'token'; id: string; skipCache?: boolean }
  | { type: 'result'; id: string; error?: string }
  // Another account's panel has taken this one's place with the worker.
  | { type: 'replaced' }
  // A recording's text, or why it has none: in the chat service's own words
  // where it was the one to refuse.
  | { type: 'transcript'; id: string; text: string }
  | ({ type: 'transcript'; id: string } & Failure)
  // The attachment a file was converted into, or why it was not.
  | { type: 'uploaded'; id: string; attachment: AttachmentDescriptor }
  | ({ type: 'uploaded'; id: string } & Failure)

// A request the panel waits on, whatever it asks, by the id its answer
// carries.
export const requestEnvelopeSchema = z.object({
  type: z.enum(['command', 'transcribe', 'upload']),
  id: z.string(),
})

export const toWorkerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ping') }),
  z.object({
    type: z.literal('hello'),
    owner: z.string().min(1).max(200),
    // The window the panel is in, where the tasks of its chat start.
    windowId: z.number().int(),
    // The chat a panel that lost its connection was showing, or the one a
    // task opened it on.
    shown: z.string().min(1).max(200).optional(),
    reconnecting: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('token'),
    id: z.string(),
    // No token when the sign-in has ended, or, as failed says, when it
    // could not be asked about.
    token: z.string().nullable(),
    failed: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('command'),
    id: z.string(),
    command: commandSchema,
  }),
  z.object({
    type: z.literal('transcribe'),
    id: z.string(),
    // The recording, in base64.
    audio: z.string().min(1).max(MAX_RECORDING_CHARS),
    mimeType: z.string().min(1).max(100),
  }),
  z.object({
    type: z.literal('upload'),
    id: z.string(),
    blobUrl: z
      .string()
      .refine((url) => url.startsWith(`blob:${chrome.runtime.getURL('')}`)),
    fileName: z.string().min(1).max(MAX_FILE_NAME_CHARS),
    mimeType: z.string().max(100),
  }),
  // The panel no longer waits for the recording's text.
  z.object({ type: z.literal('cancel'), id: z.string() }),
  // The composer draft for the chat this panel shows, shared across panels
  // that follow the same task onto other tabs.
  z.object({
    type: z.literal('draft'),
    text: z.string().max(MAX_DOCUMENT_CHARS),
  }),
])
