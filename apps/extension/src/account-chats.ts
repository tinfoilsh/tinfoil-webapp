import type { View } from './messages'
import type { Task, TaskPhase, TaskStore } from './storage'

// The phases a task rests in. A task stored in any other, as one this build
// no longer has, was cut off when the extension last stopped.
const SETTLED_PHASES: ReadonlySet<string> = new Set<TaskPhase>([
  'idle',
  'completed',
  'interrupted',
])
export const CUT_OFF =
  'This task was interrupted. Resume to reconnect, or send a new instruction after checking the page.'

type Summary = View['tasks'][number]

// What the chats an account has open share. Each panel the user opens has a
// chat of its own open, so that tasks go on side by side. The open chats list
// the same chats of the account's, and each of those is open once at a time,
// so that no two load and save it at once.
export class AccountChats {
  private readonly summaries = new Map<string, Summary>()
  // The open chat that has each of the account's chats open.
  private readonly holders = new Map<string, object>()
  // The chats whose task was under way when the worker before this one
  // stopped.
  private readonly left = new Set<string>()
  // What tells each open chat that the list it shows has changed.
  private readonly watchers = new Map<object, () => void>()
  private reading?: Promise<void>

  constructor(
    private readonly store: TaskStore,
    private readonly owner: string,
  ) {}

  // Reads the account's chats, for the first of them to open. A chat stored
  // as at work was cut off when the worker before this one stopped: none has
  // been at work in this worker yet.
  read(): Promise<void> {
    this.reading ??= this.list().catch((cause) => {
      this.reading = undefined
      throw cause
    })
    return this.reading
  }

  private async list() {
    for (const summary of await this.store.list(this.owner)) {
      this.summaries.set(summary.id, {
        id: summary.id,
        title: summary.title,
        updatedAt: summary.updatedAt,
      })
      if (SETTLED_PHASES.has(summary.phase)) continue
      const task = await this.store.get(this.owner, summary.id)
      if (!task) continue
      task.phase = 'interrupted'
      task.error = CUT_OFF
      await this.store.put(task)
      this.left.add(task.id)
    }
  }

  // The account's chats, the one last changed first.
  listed(): Summary[] {
    return [...this.summaries.values()].sort(
      (a, b) => b.updatedAt - a.updatedAt,
    )
  }

  // Has an open chat told when another changes the list they show.
  watch(open: object, changed: () => void) {
    this.watchers.set(open, changed)
  }

  // Whether a chat's task was under way when the worker before this one
  // stopped, and the chat has not been opened since.
  cutOff(id: string): boolean {
    return this.left.has(id)
  }

  // Opens one of the account's chats, unless it is open already.
  open(id: string, by: object): boolean {
    const holder = this.holders.get(id)
    if (holder && holder !== by) return false
    this.holders.set(id, by)
    this.left.delete(id)
    return true
  }

  close(id: string, by: object) {
    if (this.holders.get(id) === by) this.holders.delete(id)
  }

  // Keeps a chat as it was saved where it is open. The other open chats are
  // told of what changes the list they show: a chat they do not list yet,
  // one whose title changed, and one that now comes before a chat it came
  // after. A chat that stays the last changed is saved with every event of
  // its reply, which changes nothing they list.
  saved(task: Task, by: object) {
    const known = this.summaries.get(task.id)
    const overtakes =
      !!known &&
      [...this.summaries.values()].some(
        (other) => other.id !== task.id && other.updatedAt > known.updatedAt,
      )
    this.summaries.set(task.id, {
      id: task.id,
      title: task.title,
      updatedAt: task.updatedAt,
    })
    if (!known || known.title !== task.title || overtakes) this.tell(by)
  }

  // Drops a chat that was deleted where it was open.
  deleted(id: string, by: object) {
    this.summaries.delete(id)
    this.close(id, by)
    this.tell(by)
  }

  // Closes what an open chat had open, as it closes.
  leave(open: object) {
    this.watchers.delete(open)
    for (const [id, holder] of this.holders)
      if (holder === open) this.holders.delete(id)
  }

  private tell(except: object) {
    for (const [open, changed] of this.watchers) if (open !== except) changed()
  }
}
