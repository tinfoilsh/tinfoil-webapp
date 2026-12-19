// A report of one of the chat service's replies, as Tinfoil's API takes it.
// It carries the reply's text only when the user chose to include it, and
// never the question, the rest of the chat, or the chat's or message's ids.

export const REPLY_REPORTS_PATH = '/api/chat/reports'

// Why a reply is reported, as the API names each reason.
export const REPLY_REPORT_REASONS = [
  'hateful',
  'sexual',
  'violent',
  'self_harm',
  'dangerous',
  'misleading',
  'other',
] as const
export type ReplyReportReason = (typeof REPLY_REPORT_REASONS)[number]

export const REPLY_REPORT_NOTE_MAX_CHARS = 1000
// A longer reply is cut to this many bytes of UTF-8, at a character boundary.
export const REPLY_REPORT_TEXT_MAX_BYTES = 64 * 1024
export const REPLY_REPORT_TIMEOUT_MS = 15_000
// The model ids the API takes. Another is left out, so the report is still
// stored.
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/

// The API refuses text holding NUL, which no reader of a report needs.
const withoutNul = (text: string) => text.replaceAll('\0', '')

export type ReplyReportClient = 'web' | 'android' | 'ios'

export interface ReplyReport {
  id: string
  reason: ReplyReportReason
  model?: string
  client: ReplyReportClient
  client_version: string
  replied_on?: string
  note?: string
  reply_text?: string
  reply_text_truncated?: boolean
}

export function replyReport({
  id,
  reason,
  model,
  client,
  clientVersion,
  repliedAt,
  note,
  replyText,
}: {
  id: string
  reason: ReplyReportReason
  model?: string
  client: ReplyReportClient
  clientVersion: string
  repliedAt?: Date
  note?: string
  // The reply's text, only when the user chose to include it.
  replyText?: string
}): ReplyReport {
  const report: ReplyReport = {
    id,
    reason,
    client,
    client_version: clientVersion,
  }
  if (model && MODEL_ID.test(model)) report.model = model
  // Only the day the reply was written, in UTC: its time could match the
  // report to the stored chat.
  if (repliedAt && Number.isFinite(repliedAt.getTime()))
    report.replied_on = repliedAt.toISOString().slice(0, 10)
  const trimmed = note && withoutNul(note).trim()
  if (trimmed) report.note = trimmed
  const text = replyText && withoutNul(replyText)
  if (text) {
    // encodeInto writes only whole characters, so the cut never splits one.
    const { read } = new TextEncoder().encodeInto(
      text,
      new Uint8Array(REPLY_REPORT_TEXT_MAX_BYTES),
    )
    report.reply_text = text.slice(0, read)
    report.reply_text_truncated = read < text.length
  }
  return report
}
