import { MAX_WRITTEN_ANSWER_LENGTH } from '@tinfoil/chat-client/protocol'
import {
  answeredQuestions,
  changedAnswers,
  sameAnswers,
  type AnswerSaveStatus,
} from '@tinfoil/chat-client/question-answers'
import type {
  AnswerChanges,
  GivenAnswers,
  SavedAnswers,
  WrittenAnswers,
} from '@tinfoil/chat-client/types'
import { useState } from 'react'
import { isImeComposition } from './keyboard-utils'
import { cn } from './utils'

// The arguments of a questions widget's call, as the harness declares them.
export interface QuestionsArgs {
  title?: string
  questions: {
    id: string
    prompt: string
    selection: 'single' | 'multiple'
    options: { id: string; label: string }[]
    freeText?: boolean
  }[]
}

type Question = QuestionsArgs['questions'][number]

// What the open chat lets its questions widgets do. Without it, as in a
// shared chat, a widget shows its answers and takes none.
export interface QuestionAnswering {
  // The chat takes changes to its answers now: it is open and not running.
  canAnswer: boolean
  // The chat takes the question that sends answers to the model now.
  canSubmit: boolean
  // The chat's harness takes an answer the user writes to a question that
  // asks for one.
  canWrite: boolean
  // Each widget's save, by widget call.
  saves: Record<string, AnswerSaveStatus>
  // What the chat's questions last sent the model of each widget's
  // answers, by widget call.
  sent: Record<string, GivenAnswers>
  answer(messageId: string, toolCallId: string, changes: AnswerChanges): void
  // Saves again the answers a save failed to keep.
  retry(): void
  // Sends the model a question of the answers alone.
  submit(): void
}

// The options of a question picked once the user toggles one, in the order
// the question offers them, or null when none is left. Toggling a
// single-choice question's answer off leaves it unanswered.
function toggled(
  question: Question,
  picked: readonly string[],
  optionId: string,
): string[] | null {
  const chosen = picked.includes(optionId)
    ? picked.filter((id) => id !== optionId)
    : question.selection === 'single'
      ? [optionId]
      : [...picked, optionId]
  const ordered = question.options
    .map((option) => option.id)
    .filter((id) => chosen.includes(id))
  return ordered.length ? ordered : null
}

// The change that saves what a question's field holds, or null when the
// widget already holds it. A field left blank takes the written answer back.
// A single-choice question holds an option or a written answer, so a change
// that gives it one takes the other back: the changes that wait for a save
// then never give it both together, which the harness refuses.
function writing(
  question: Question,
  given: GivenAnswers,
  draft: string,
): AnswerChanges | null {
  const text = draft.trim()
  if (text === (given.written?.[question.id] ?? '')) return null
  return {
    ...(text && question.selection === 'single' && given.answers?.[question.id]
      ? { answers: { [question.id]: null } }
      : {}),
    written: { [question.id]: text || null },
  }
}

// A questions widget's call as a card: its questions, the options the user
// picked and what they wrote, which the chat it is in saves and sends.
export function QuestionsCard({
  args: { title, questions },
  toolCallId,
  messageId,
  answers,
  written,
  isStreaming,
  answering,
  className,
}: {
  args: QuestionsArgs
  toolCallId?: string
  // The reply the call is in.
  messageId?: string
  answers?: SavedAnswers
  written?: WrittenAnswers
  isStreaming?: boolean
  answering: QuestionAnswering | null
  className?: string
}) {
  const editable = !!answering?.canAnswer && !isStreaming
  const writable = editable && !!answering?.canWrite
  // What the user is writing in each question's field, by question id. A
  // field saves when the user leaves it, not as they type.
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const save = toolCallId ? answering?.saves[toolCallId] : undefined
  const given: GivenAnswers = { answers, written }
  const drafted = (question: Question) =>
    writable && drafts[question.id] !== undefined
      ? writing(question, given, drafts[question.id])
      : null
  // The answers as saving the fields would leave them, which the card shows.
  const shown = questions.reduce((held, question) => {
    const changes = drafted(question)
    return changes ? changedAnswers(held, changes) : held
  }, given)
  const answered = (held: GivenAnswers) => {
    const ids = answeredQuestions(held)
    return questions.filter((question) => ids.has(question.id)).length
  }
  const sent = toolCallId ? answering?.sent[toolCallId] : undefined
  const unsent = !!toolCallId && !sameAnswers(given, sent)
  const forgetDraft = (question: Question) =>
    setDrafts(({ [question.id]: _draft, ...rest }) => rest)
  const pick = (question: Question, optionId: string) => {
    if (!editable || !answering || !messageId || !toolCallId) return
    const picked = toggled(
      question,
      shown.answers?.[question.id] ?? [],
      optionId,
    )
    // An option picked for a single-choice question takes the place of what
    // was written for it, saved or still in its field.
    const replaces = !!picked && question.selection === 'single'
    if (replaces) forgetDraft(question)
    answering.answer(messageId, toolCallId, {
      answers: { [question.id]: picked },
      ...(replaces && writable && written?.[question.id] !== undefined
        ? { written: { [question.id]: null } }
        : {}),
    })
  }
  const write = (question: Question) => {
    if (drafts[question.id] === undefined) return
    const changes = drafted(question)
    forgetDraft(question)
    if (changes && answering && messageId && toolCallId)
      answering.answer(messageId, toolCallId, changes)
  }
  // A click may leave the focus in a field, as a tap does on some devices,
  // so the button saves what the fields hold before it sends the answers.
  const submit = () => {
    questions.forEach(write)
    answering?.submit()
  }
  const status =
    save === 'saving'
      ? 'Saving…'
      : save === 'failed'
        ? 'Your answers could not be saved.'
        : unsent
          ? 'Saved. Your answers are sent with your next message.'
          : answered(given)
            ? 'Your answers were sent.'
            : null

  return (
    <div
      className={cn(
        'relative w-full overflow-hidden rounded-lg bg-surface-card text-content-primary',
        className,
      )}
    >
      <div className="flex flex-col gap-4 p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          {title && (
            <p className="text-sm font-semibold text-content-primary">
              {title}
            </p>
          )}
          <p className="text-xs text-content-muted">
            {answered(shown)} of {questions.length} answered
          </p>
        </div>
        {questions.map((question, index) => {
          const picked = shown.answers?.[question.id] ?? []
          const single = question.selection === 'single'
          const text = drafts[question.id] ?? written?.[question.id] ?? ''
          return (
            <fieldset
              key={question.id}
              disabled={!editable}
              className="flex flex-col gap-2"
            >
              <legend className="mb-2 text-sm font-medium text-content-primary">
                <span className="text-content-muted">{index + 1}.</span>{' '}
                {question.prompt}
              </legend>
              {question.options.map((option) => {
                const checked = picked.includes(option.id)
                return (
                  <label
                    key={option.id}
                    className={cn(
                      'flex items-start gap-3 rounded-lg border px-3 py-2 text-sm text-content-primary transition-colors',
                      checked
                        ? 'border-content-primary/50 bg-surface-chat-background'
                        : 'border-border-subtle',
                      editable
                        ? 'cursor-pointer hover:border-content-primary/40'
                        : 'cursor-default',
                    )}
                  >
                    <input
                      type={single ? 'radio' : 'checkbox'}
                      name={`${toolCallId}-${question.id}`}
                      checked={checked}
                      onChange={() => pick(question, option.id)}
                      // A picked radio button takes no change, so clicking
                      // it again unpicks it here.
                      onClick={
                        single && checked
                          ? () => pick(question, option.id)
                          : undefined
                      }
                      className="mt-0.5 h-4 w-4 shrink-0 accent-highlight"
                    />
                    <span>{option.label}</span>
                  </label>
                )
              })}
              {writable && question.freeText ? (
                <input
                  type="text"
                  aria-label="Your own answer"
                  placeholder={
                    single ? 'Or write your own answer' : 'Add your own'
                  }
                  value={text}
                  maxLength={MAX_WRITTEN_ANSWER_LENGTH}
                  onChange={(event) =>
                    setDrafts((held) => ({
                      ...held,
                      [question.id]: event.target.value,
                    }))
                  }
                  onBlur={() => write(question)}
                  // Enter saves the answer, and leaves sending the answers
                  // to the button.
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' || isImeComposition(event)) return
                    event.preventDefault()
                    write(question)
                  }}
                  className={cn(
                    'w-full rounded-lg border px-3 py-2 text-sm text-content-primary transition-colors placeholder:text-content-muted hover:border-content-primary/40 focus:outline-none focus:ring-2 focus:ring-ring',
                    text.trim()
                      ? 'border-content-primary/50 bg-surface-chat-background'
                      : 'border-border-subtle bg-transparent',
                  )}
                />
              ) : (
                written?.[question.id] !== undefined && (
                  <p className="whitespace-pre-wrap break-words rounded-lg border border-content-primary/50 bg-surface-chat-background px-3 py-2 text-sm text-content-primary">
                    <span className="sr-only">Written answer: </span>
                    {written[question.id]}
                  </p>
                )
              )}
            </fieldset>
          )
        })}
        {answering && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="status" className="text-xs text-content-muted">
              {status}
              {save === 'failed' && editable && (
                <button
                  type="button"
                  onClick={answering.retry}
                  className="ml-2 font-medium text-content-primary underline-offset-2 hover:underline"
                >
                  Try again
                </button>
              )}
            </p>
            {!isStreaming && (
              <button
                type="button"
                onClick={submit}
                disabled={
                  !answering.canSubmit ||
                  !toolCallId ||
                  sameAnswers(shown, sent)
                }
                className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-default disabled:opacity-50"
              >
                Submit answers
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
