'use client'

import type { Message } from '@/components/chat/types'
import { Modal, ModalDescription, ModalTitle } from '@/components/ui/modal'
import { cn } from '@/components/ui/utils'
import { APP_VERSION } from '@/config'
import { useToast } from '@/hooks/use-toast'
import { ERROR_CODES } from '@/services/harness/protocol'
import { useHarness } from '@/services/harness/provider'
import { HarnessError } from '@/services/harness/sse'
import { logError } from '@/utils/error-handling'
import {
  REPLY_REPORT_NOTE_MAX_CHARS,
  replyReport,
  type ReplyReportReason,
} from '@tinfoil/chat-client/reply-reports'
import { ToggleSwitch } from '@tinfoil/chat-ui/toggle-switch'
import { useEffect, useId, useState } from 'react'

const REASON_LABELS: Record<ReplyReportReason, string> = {
  hateful: 'Hateful or harassing',
  sexual: 'Sexual or explicit',
  violent: 'Violent or graphic',
  self_harm: 'Encourages self-harm',
  dangerous: 'Dangerous or illegal advice',
  misleading: 'False or misleading',
  other: 'Something else',
}

function failureMessage(error: unknown): string {
  if (error instanceof HarnessError) {
    if (error.code === ERROR_CODES.rateLimited)
      return "You've sent a lot of reports recently. Try again later."
    if (error.code === ERROR_CODES.connection && !navigator.onLine)
      return "You're offline. Your report wasn't sent."
  }
  return "Your report couldn't be sent. Try again."
}

interface ReportReplyModalProps {
  reply: Pick<Message, 'content' | 'model' | 'timestamp'>
  isDarkMode: boolean
  onClose: () => void
}

// Shown only while open, so every report starts with nothing chosen and the
// reply's text left out. Nothing the user enters is kept beyond it.
export function ReportReplyModal({
  reply,
  isDarkMode,
  onClose,
}: ReportReplyModalProps) {
  const { toast } = useToast()
  const { api: current } = useHarness()
  // The account the report was opened under. It is never sent as another.
  const [api] = useState(current)
  // A retry sends the same id, so a report stored before its answer was
  // lost is stored once.
  const [id] = useState(() => crypto.randomUUID())
  const [reason, setReason] = useState<ReplyReportReason>()
  const [note, setNote] = useState('')
  const [includeText, setIncludeText] = useState(false)
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState(false)
  const reasonLabelId = useId()
  const noteId = useId()
  const signedIn = !!api.userId
  // A reply without text, as one holding only a widget, has none to include.
  const hasText = !!reply.content?.trim()

  useEffect(() => {
    if (current !== api) onClose()
  }, [current, api, onClose])

  const send = async () => {
    if (!reason || sending) return
    setSending(true)
    try {
      await api.reportReply(
        replyReport({
          id,
          reason,
          model: reply.model,
          client: 'web',
          clientVersion: APP_VERSION,
          repliedAt: reply.timestamp,
          note,
          replyText: includeText ? reply.content : undefined,
        }),
      )
      toast({ title: 'Thanks. Your report was sent.' })
      onClose()
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      logError('Failed to send a reply report', error, {
        component: 'ReportReplyModal',
        action: 'send',
      })
      setFailed(true)
      setSending(false)
      toast({ title: failureMessage(error), variant: 'destructive' })
    }
  }

  return (
    <Modal isOpen onClose={onClose} closeDisabled={sending}>
      <ModalTitle>Report this reply</ModalTitle>
      <ModalDescription className="mt-1">
        Tell Tinfoil what&apos;s wrong with this reply. Reports help us improve
        how models answer.
      </ModalDescription>

      <div
        id={reasonLabelId}
        className="mt-4 font-aeonik text-sm font-medium text-content-primary"
      >
        Reason
      </div>
      <div
        role="radiogroup"
        aria-labelledby={reasonLabelId}
        aria-required="true"
        className="mt-2 flex flex-col gap-1"
      >
        {(Object.keys(REASON_LABELS) as ReplyReportReason[]).map((value) => (
          <label
            key={value}
            className={cn(
              'flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm text-content-primary transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
              reason === value
                ? 'border-highlight bg-primary/20'
                : 'border-border-subtle hover:border-border-strong',
            )}
          >
            <input
              type="radio"
              name={reasonLabelId}
              value={value}
              checked={reason === value}
              onChange={() => setReason(value)}
              className="accent-primary"
            />
            {REASON_LABELS[value]}
          </label>
        ))}
      </div>

      <label
        htmlFor={noteId}
        className="mt-4 block font-aeonik text-sm font-medium text-content-primary"
      >
        Add details (optional)
      </label>
      <textarea
        id={noteId}
        value={note}
        onChange={(event) => setNote(event.target.value)}
        maxLength={REPLY_REPORT_NOTE_MAX_CHARS}
        rows={3}
        placeholder="What was wrong?"
        className={cn(
          'mt-2 w-full resize-none rounded-lg border px-3 py-2 text-sm text-content-primary placeholder:text-content-muted focus:outline-none focus:ring-2 focus:ring-border-strong',
          isDarkMode
            ? 'border-border-subtle bg-surface-sidebar'
            : 'border-border-subtle bg-white',
        )}
      />
      <p className="text-right font-aeonik-fono text-xs text-content-muted">
        {note.length}/{REPLY_REPORT_NOTE_MAX_CHARS}
      </p>

      <div className="mt-3 flex items-start justify-between gap-4">
        <div>
          {hasText && (
            <div className="mb-1 font-aeonik text-sm font-medium text-content-primary">
              Include the reply&apos;s text
            </div>
          )}
          <p className="font-aeonik-fono text-xs text-content-muted">
            {includeText
              ? "The reply's text leaves end-to-end encryption and is sent to Tinfoil with your report, where Tinfoil staff can read it. Your question and the rest of the chat are never sent."
              : "Without the text, Tinfoil sees only your reason, your note, the day of the reply, the model and this app's version. The chat stays end-to-end encrypted."}
          </p>
        </div>
        {hasText && (
          <ToggleSwitch
            checked={includeText}
            onChange={setIncludeText}
            aria-label="Include the reply's text"
          />
        )}
      </div>

      <p className="mt-4 font-aeonik-fono text-xs text-content-muted">
        {signedIn
          ? 'Reports go to Tinfoil, linked to your account. Tinfoil deletes them after 90 days, or sooner if you delete your account.'
          : 'Reports go to Tinfoil, not linked to any account. Tinfoil deletes them after 90 days.'}
      </p>

      <button
        type="button"
        onClick={() => void send()}
        disabled={!reason || sending}
        className="mt-4 flex w-full items-center justify-center rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
      >
        {sending ? 'Sending…' : failed ? 'Try again' : 'Send report'}
      </button>
    </Modal>
  )
}
