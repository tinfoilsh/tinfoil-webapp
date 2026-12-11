import { createStore, type Store } from './store'
import type {
  AnswerChanges,
  GivenAnswers,
  Message,
  SavedAnswers,
  WidgetAnswers,
  WrittenAnswers,
} from './types'

// What a questions widget shows of its answers while they save.
export type AnswerSaveStatus = 'saving' | 'failed'

// A save of one questions widget's answers, through its chat's store.
export type SaveAnswers = (
  messageId: string,
  toolCallId: string,
  changes: AnswerChanges,
) => Promise<void>

interface Unsent {
  messageId: string
  changes: AnswerChanges
}

// A widget's picks and what was written in it, or the changes to them,
// without the member that names no question.
const naming = <Picks extends object, Written extends object>(
  answers: Picks,
  written: Written,
) => ({
  ...(Object.keys(answers).length ? { answers } : {}),
  ...(Object.keys(written).length ? { written } : {}),
})

// A widget's picks, or what was written in it, with changes applied: a
// question changed to null holds none.
function changed<Value>(
  held: Record<string, Value> | undefined,
  changes: Record<string, Value | null> | undefined,
): Record<string, Value> {
  const next = { ...held }
  for (const [questionId, value] of Object.entries(changes ?? {})) {
    if (value === null) delete next[questionId]
    else next[questionId] = value
  }
  return next
}

// A widget's answers with changes applied: a question left with no picks
// and nothing written is unanswered.
export function changedAnswers(
  given: GivenAnswers,
  changes: AnswerChanges,
): GivenAnswers {
  return naming(
    changed(given.answers, changes.answers),
    changed(given.written, changes.written),
  )
}

// The messages with changes applied to the answers of a questions widget's
// call in one of them.
export function withAnswers(
  messages: Message[],
  messageId: string,
  toolCallId: string,
  changes: AnswerChanges,
): Message[] {
  return messages.map((message) =>
    message.id !== messageId
      ? message
      : {
          ...message,
          timeline: message.timeline?.map((block) => {
            if ((block.toolCallId ?? block.id) !== toolCallId) return block
            const { answers: _answers, written: _written, ...rest } = block
            return { ...rest, ...changedAnswers(block, changes) }
          }),
        },
  )
}

// The options and the written answers a question sent the model of each
// widget's answered questions, by widget call: the latest the messages hold.
export function sentAnswers(
  messages: readonly Pick<Message, 'answers'>[],
): Record<string, GivenAnswers> {
  const sent: Record<string, GivenAnswers> = {}
  for (const message of messages)
    for (const widget of message.answers ?? [])
      sent[widget.toolCallId] = {
        answers: picksOf(widget),
        written: writtenOf(widget),
      }
  return sent
}

function picksOf(widget: WidgetAnswers): SavedAnswers {
  return Object.fromEntries(
    widget.questions
      .filter((question) => question.answered)
      .map((question) => [
        question.id,
        question.selected.map((option) => option.id),
      ]),
  )
}

function writtenOf(widget: WidgetAnswers): WrittenAnswers {
  return Object.fromEntries(
    widget.questions.flatMap((question) =>
      question.answered && question.written
        ? [[question.id, question.written]]
        : [],
    ),
  )
}

// The changes to a widget's picks, or to what was written in it, that a
// save did not cover: the questions it did not name, or that were changed
// again while it was out.
function uncovered<Value>(
  changes: Record<string, Value> | undefined,
  saved: Record<string, Value> | undefined,
): Record<string, Value> {
  return Object.fromEntries(
    Object.entries(changes ?? {}).filter(
      ([questionId, value]) =>
        !saved ||
        !(questionId in saved) ||
        JSON.stringify(value) !== JSON.stringify(saved[questionId]),
    ),
  )
}

// A widget's picks and written answers a save did not cover.
function unsavedChanges(
  unsent: Unsent | undefined,
  saved: AnswerChanges,
): Unsent | undefined {
  if (!unsent) return undefined
  const changes = naming(
    uncovered(unsent.changes.answers, saved.answers),
    uncovered(unsent.changes.written, saved.written),
  )
  return Object.keys(changes).length ? { ...unsent, changes } : undefined
}

// The questions a widget's answers answer, by id: those with options picked
// or an answer written.
export function answeredQuestions(
  given: GivenAnswers | undefined,
): Set<string> {
  return new Set([
    ...Object.keys(given?.answers ?? {}),
    ...Object.keys(given?.written ?? {}),
  ])
}

// Whether two sets of answers pick the same options, and hold the same
// written answer, for the same questions. A question answered in writing
// alone picks none.
export function sameAnswers(
  a: GivenAnswers | undefined,
  b: GivenAnswers | undefined,
): boolean {
  const left = answeredQuestions(a)
  const right = answeredQuestions(b)
  if (left.size !== right.size) return false
  return [...left].every((questionId) => {
    const picked = a?.answers?.[questionId] ?? []
    const other = b?.answers?.[questionId] ?? []
    return (
      right.has(questionId) &&
      a?.written?.[questionId] === b?.written?.[questionId] &&
      other.length === picked.length &&
      picked.every((option) => other.includes(option))
    )
  })
}

// The answers the user picks in questions widgets that their chats have
// not saved yet. A chat saves one widget's answers at a time, in order, and
// picks made meanwhile go together in its next save.
export class AnswerSaves {
  // Each widget's save, by chat and then by widget call.
  readonly status: Store<Record<string, Record<string, AnswerSaveStatus>>> =
    createStore({})
  private unsent = new Map<string, Map<string, Unsent>>()
  private savers = new Map<string, SaveAnswers>()
  private saving = new Map<string, Promise<void>>()
  // The widget whose save failed last, by chat.
  private failed = new Map<string, string>()

  // Adds picks to those a widget has not saved, and saves them once the
  // chat's earlier saves end. Rejects with why a save failed; the picks
  // that failed stay unsent.
  pick(
    threadId: string,
    messageId: string,
    toolCallId: string,
    changes: AnswerChanges,
    save: SaveAnswers,
  ): Promise<void> {
    const chat = this.unsent.get(threadId) ?? new Map<string, Unsent>()
    this.unsent.set(threadId, chat)
    const held = chat.get(toolCallId)?.changes
    chat.set(toolCallId, {
      messageId,
      changes: naming(
        { ...held?.answers, ...changes.answers },
        { ...held?.written, ...changes.written },
      ),
    })
    this.savers.set(threadId, save)
    this.mark(threadId, toolCallId, 'saving')
    return this.drain(threadId)
  }

  // Saves what a chat holds unsent, a failed save included, or nothing when
  // it holds nothing.
  flush(threadId: string): Promise<void> | undefined {
    const saving = this.saving.get(threadId)
    if (saving)
      return saving.then(
        () => this.flush(threadId),
        () => this.flush(threadId),
      )
    if (this.unsent.get(threadId)?.size) return this.drain(threadId)
  }

  // Applies the picks a chat has not saved to its messages.
  overlay(threadId: string, messages: Message[]): Message[] {
    let shown = messages
    for (const [toolCallId, { messageId, changes }] of this.unsent.get(
      threadId,
    ) ?? [])
      shown = withAnswers(shown, messageId, toolCallId, changes)
    return shown
  }

  // Forgets the picks of the widget whose save failed last, as when the
  // chat no longer offers them. Reports whether there were any.
  forgetFailed(threadId: string): boolean {
    const toolCallId = this.failed.get(threadId)
    this.failed.delete(threadId)
    if (!toolCallId || !this.unsent.get(threadId)?.delete(toolCallId))
      return false
    this.mark(threadId, toolCallId, undefined)
    return true
  }

  private mark(
    threadId: string,
    toolCallId: string,
    status: AnswerSaveStatus | undefined,
  ) {
    this.status.update((all) => {
      const { [toolCallId]: _previous, ...rest } = all[threadId] ?? {}
      return {
        ...all,
        [threadId]: status ? { ...rest, [toolCallId]: status } : rest,
      }
    })
  }

  private drain(threadId: string): Promise<void> {
    const running = this.saving.get(threadId)
    if (running) return running
    const save = this.savers.get(threadId)
    const chat = this.unsent.get(threadId)
    const run = (async () => {
      for (const [toolCallId] of chat ?? [])
        this.mark(threadId, toolCallId, 'saving')
      try {
        let next = chat?.entries().next().value
        while (save && chat && next) {
          // The picks stay unsent, and shown, until their save succeeds.
          const [toolCallId, { messageId, changes }] = next
          try {
            await save(messageId, toolCallId, changes)
          } catch (cause) {
            this.failed.set(threadId, toolCallId)
            for (const [unsaved] of chat) this.mark(threadId, unsaved, 'failed')
            throw cause
          }
          const left = unsavedChanges(chat.get(toolCallId), changes)
          if (left) chat.set(toolCallId, left)
          else {
            chat.delete(toolCallId)
            this.mark(threadId, toolCallId, undefined)
          }
          next = chat.entries().next().value
        }
      } finally {
        this.saving.delete(threadId)
      }
    })()
    this.saving.set(threadId, run)
    return run
  }
}
