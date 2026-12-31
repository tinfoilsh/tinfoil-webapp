import { DICTATION } from '@tinfoil/chat-client/dictation-constants'
import { logError } from '@tinfoil/chat-client/logging'
import { ERROR_ACTIONS, ERROR_CODES } from '@tinfoil/chat-client/protocol'
import { HarnessError } from '@tinfoil/chat-client/sse'
import { TOKEN_TIMEOUT_MS } from './config'
import { errorText, type TaskController } from './controller'
import {
  requestEnvelopeSchema,
  toWorkerSchema,
  type Command,
  type Failure,
  type ToPanel,
  type View,
} from './messages'

// Why a request fails when the panel has no sign-in to make it with, which
// no number of attempts changes.
const signedOut = () =>
  new HarnessError(
    {
      code: ERROR_CODES.unauthenticated,
      action: ERROR_ACTIONS.reauthenticate,
      message: 'Sign in again to continue.',
    },
    401,
  )

// What the panel sent in base64, as its bytes.
const bytesOf = (base64: string) =>
  Uint8Array.from(atob(base64), (byte) => byte.charCodeAt(0))

// Why a request of the panel's failed. What the chat service refused is
// passed on in its own terms, which say whether trying again can help.
const failureOf = (cause: unknown): Failure => ({
  error: errorText(cause),
  ...(cause instanceof HarnessError
    ? { refusal: { detail: cause.detail, status: cause.status } }
    : {}),
})

type GetToken = (options?: { skipCache?: boolean }) => Promise<string | null>

// A panel connected to the worker, as the chat it shows holds it.
interface Panel {
  send: (message: ToPanel) => void
  // Asks the panel for its sign-in. It has none when its sign-in has ended,
  // and gives no answer when it leaves before it has one.
  token: (options?: {
    skipCache?: boolean
  }) => Promise<string | null | undefined>
  // Ends what the worker does for the panel, which has gone or whose place
  // another account has taken: it is sent nothing more, and what waited on
  // it is settled.
  leave: () => void
  replaced: () => void
}

// Opens one of an account's chats, which asks the account's panels for their
// sign-in, tells its own what to show, and starts its tasks in the window it
// was last written to from.
type OpenChat = (
  getToken: GetToken,
  publish: (view: View) => void,
  window: () => number,
) => TaskController

// A chat open in the worker, and the panels that show it: the panel the user
// opened it in, and those its task opened beside the tabs it brought forward.
interface OpenedChat {
  controller: TaskController
  // Its panels, each with the window it is in.
  panels: Map<Panel, number>
  // The window the chat was last written to from.
  windowId: number
  // The chat it is opening on, until it has opened.
  opening?: string
  // What the panels were last told to show, which a panel joining them is
  // told too.
  view?: View
  // The unsent composer text for this chat, shared across all panels showing
  // it so opening or switching tabs mid-task never wipes what the user typed.
  draft: string
  // Whether any panel has set or cleared this chat's draft in this worker.
  draftSet: boolean
}

// An account's chats, open in the worker.
interface Account {
  owner: string
  open: OpenChat
  chats: Set<OpenedChat>
  // The panels of every chat. The panel last heard from comes last, and is
  // the one asked for a sign-in.
  panels: Set<Panel>
  // Unsent composer drafts kept by chat id across chat switches and reloads.
  drafts: Map<string, string>
  // The sign-in a panel last gave, which the tasks are closed with once no
  // panel is left to ask.
  lastToken: string | null
}

// What a panel has joined once it has said whose it is: the chat it shows,
// and the window it is in.
interface Joined {
  account: Account
  chat: OpenedChat
  windowId: number
}

// The worker's side of the panels' connections. Each tab has a panel of its
// own, and a panel the user opens has a chat of its own, so that tasks go on
// side by side. A task takes its chat along: the panels it opens beside the
// tabs it brings forward show the chat too, and the task goes on as the user
// moves between them, until the last one closes.
export class PanelHost {
  private current?: Account
  // The controllers still closing, which the next one waits for: two would
  // otherwise load and save the same tasks at once.
  private closing: Promise<void> = Promise.resolve()

  constructor(
    // Opens an account's chats, one at a time.
    private readonly account: (owner: string) => OpenChat,
    // Writes what the settings page shows of an account's session.
    private readonly share: (view: Pick<View, 'session' | 'verified'>) => void,
  ) {}

  private close(leaving: TaskController) {
    const closed = leaving
      .dispose()
      .catch((cause) => logError('Unable to close task', cause))
    this.closing = Promise.all([this.closing, closed]).then(() => undefined)
    return closed
  }

  // Stops the tasks of a window: those of the chats its panels show, and of
  // the chats last written to from it, which are at work there.
  stop(windowId: number) {
    for (const chat of this.current?.chats ?? [])
      if (
        chat.windowId === windowId ||
        [...chat.panels.values()].includes(windowId)
      )
        this.stopTask(chat)
  }

  private stopTask({ controller }: OpenedChat) {
    void controller
      .stop()
      .catch((cause) => logError('Unable to stop task', cause))
  }

  async fireTimer(owner: string, taskId: string) {
    if (this.current?.owner !== owner) return
    await this.showing(this.current, taskId)?.controller.fireTimer(taskId)
  }

  refreshTimers() {
    for (const chat of this.current?.chats ?? []) {
      void chat.controller
        .refreshTimer()
        .catch((cause) => logError('Unable to refresh timer', cause))
    }
  }

  // Opens an account's chats for the first of its panels, in place of those
  // another account has open.
  private begin(owner: string) {
    const previous = this.current
    const account: Account = {
      owner,
      open: this.account(owner),
      chats: new Set(),
      panels: new Set(),
      drafts: new Map(),
      lastToken: null,
    }
    this.current = account
    if (previous) {
      const panels = [...previous.panels]
      const chats = [...previous.chats]
      previous.panels.clear()
      previous.chats.clear()
      for (const chat of chats) chat.panels.clear()
      for (const left of panels) left.leave()
      // A panel whose place is taken is told so, as it would otherwise
      // connect again and take it back.
      void Promise.all(
        chats.map(({ controller }) => this.close(controller)),
      ).then(() => {
        previous.lastToken = null
        for (const left of panels) left.replaced()
      })
    }
    return account
  }

  // Opens a chat for a panel in a window: a new one, or the one the panel
  // shows.
  private chat(
    account: Account,
    windowId: number,
    shown?: string,
    reconnecting = false,
  ) {
    // What the settings page shows of the account's session: the models it
    // offers and whether the service was verified, written as they change.
    // The first is always written, over what the tasks open before left.
    let shared: Pick<View, 'session' | 'verified'> | undefined
    const show = (view: View) => {
      chat.view = view
      for (const showing of [...chat.panels.keys()])
        showing.send({ type: 'state', view })
    }
    const savedDraft = shown ? account.drafts.get(shown) : undefined
    const chat: OpenedChat = {
      panels: new Map(),
      windowId,
      opening: shown,
      draft: savedDraft ?? '',
      draftSet: savedDraft !== undefined,
      controller: account.open(
        async (options) => {
          for (;;) {
            const asked = [...account.panels].at(-1)
            if (!asked) {
              if (!account.lastToken || options?.skipCache) throw signedOut()
              return account.lastToken
            }
            const token = await asked.token(options)
            if (token === undefined) continue
            account.lastToken = token
            if (!token) throw signedOut()
            return token
          }
        },
        (view) => {
          show(view)
          if (
            !chat.panels.size ||
            (shared &&
              view.session === shared.session &&
              view.verified === shared.verified)
          )
            return
          shared = { session: view.session, verified: view.verified }
          this.share(shared)
        },
        () => chat.windowId,
      ),
    }
    account.chats.add(chat)
    void chat.controller
      .initialize(this.closing, shown, reconnecting)
      .catch((cause) =>
        show({ tasks: [], verified: false, error: errorText(cause) }),
      )
      .finally(() => {
        chat.opening = undefined
      })
    return chat
  }

  // The chat open on one of the account's chats, or opening on it.
  private showing(account: Account, id: string) {
    return [...account.chats].find(
      (chat) => chat.opening === id || chat.controller.shows(id),
    )
  }

  // Closes a chat the last of its panels has left, and the account's chats
  // with the last of them.
  private vacated(account: Account, chat: OpenedChat) {
    if (chat.panels.size || !account.chats.delete(chat)) return
    const closed = this.close(chat.controller)
    if (account.chats.size || this.current !== account) return
    this.current = undefined
    this.share({ verified: false })
    void closed.then(() => {
      account.lastToken = null
    })
  }

  // Saves a chat's current draft under its id when it has one, and broadcasts
  // a draft change to every panel showing that chat except the sender.
  private setDraft(
    account: Account,
    chat: OpenedChat,
    text: string,
    except?: Panel,
  ) {
    chat.draft = text
    chat.draftSet = true
    const id = chat.view?.task?.id ?? chat.opening
    if (id) {
      if (text) account.drafts.set(id, text)
      else account.drafts.delete(id)
    }
    for (const showing of [...chat.panels.keys()])
      if (showing !== except) showing.send({ type: 'draft', text })
  }

  // Carries out what a panel asks. A panel that moves on to another chat, a
  // new one or one of the account's, leaves the chat it showed to the panels
  // still showing it, its task stopped, as a panel alone on its chat stops
  // the task it moves on from. The chat it moves on to may be open for other
  // panels, which it then joins. A chat is deleted where it is open.
  private async command(joined: Joined, panel: Panel, command: Command) {
    const { account, chat } = joined
    const open =
      command.kind === 'select' || command.kind === 'delete'
        ? this.showing(account, command.id)
        : undefined
    if (command.kind === 'delete' && open && open !== chat) {
      account.drafts.delete(command.id)
      await open.controller.command(command)
      this.setDraft(account, open, '')
      return
    }
    // A panel alone on its chat opens another in its place.
    const moves =
      (command.kind === 'new' || command.kind === 'select') &&
      open !== chat &&
      (open !== undefined || chat.panels.size > 1)
    if (!moves) {
      chat.windowId = joined.windowId
      const previousId = chat.view?.task?.id ?? chat.opening
      if (previousId && (command.kind === 'new' || command.kind === 'select')) {
        if (chat.draft) account.drafts.set(previousId, chat.draft)
        else account.drafts.delete(previousId)
      }
      await chat.controller.command(command)
      if (command.kind === 'delete') {
        account.drafts.delete(command.id)
        if (previousId === command.id) this.setDraft(account, chat, '')
      } else if (command.kind === 'new') {
        this.setDraft(account, chat, '')
      } else if (command.kind === 'select') {
        this.setDraft(account, chat, account.drafts.get(command.id) ?? '')
      }
      return
    }
    const to =
      open ??
      this.chat(
        account,
        joined.windowId,
        command.kind === 'select' ? command.id : undefined,
      )
    chat.panels.delete(panel)
    to.panels.set(panel, joined.windowId)
    to.windowId = joined.windowId
    joined.chat = to
    // A chat that is still opening has nothing to show: the panel shows no
    // chat until it has, not the one it left.
    panel.send({
      type: 'state',
      view: to.view ?? { tasks: chat.view?.tasks ?? [], verified: false },
    })
    panel.send({ type: 'draft', text: to.draft })
    if (chat.panels.size) this.stopTask(chat)
    else this.vacated(account, chat)
  }

  connect(port: chrome.runtime.Port) {
    let disconnected = false
    let joined: Joined | undefined
    // The recordings being transcribed and the files being uploaded for this
    // panel, to give up when it does.
    const working = new Map<string, AbortController>()
    const tokens = new Map<
      string,
      {
        resolve: (token: string | null | undefined, failed?: boolean) => void
      }
    >()
    const drop = () => {
      if (disconnected) return
      joined?.account.panels.delete(panel)
      joined?.chat.panels.delete(panel)
      panel.leave()
      if (joined) this.vacated(joined.account, joined.chat)
    }
    const send = (message: ToPanel) => {
      if (disconnected) return
      try {
        port.postMessage(message)
      } catch {
        drop()
      }
    }
    const panel: Panel = {
      send,
      token: (options) => {
        const id = crypto.randomUUID()
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            tokens.delete(id)
            reject(new Error('Sign-in did not respond. Reopen the panel.'))
          }, TOKEN_TIMEOUT_MS)
          tokens.set(id, {
            resolve: (token, failed) => {
              clearTimeout(timer)
              // A sign-in the panel could not ask about may answer the next
              // time, where one that has ended will not.
              if (failed) {
                reject(
                  new Error(
                    'Your sign-in could not be confirmed. Check your connection and try again.',
                  ),
                )
                return
              }
              resolve(token)
            },
          })
          send({ type: 'token', id, skipCache: options?.skipCache })
        })
      },
      leave: () => {
        disconnected = true
        for (const token of tokens.values()) token.resolve(undefined)
        tokens.clear()
        for (const given of working.values()) given.abort()
        working.clear()
      },
      replaced: () => {
        try {
          port.postMessage({ type: 'replaced' } satisfies ToPanel)
          port.disconnect()
        } catch {
          // It has closed its connection already.
        }
      },
    }
    port.onMessage.addListener((raw: unknown) => {
      const parsed = toWorkerSchema.safeParse(raw)
      if (!parsed.success) {
        // A request the panel waits on is answered even when it is refused.
        const refused = requestEnvelopeSchema.safeParse(raw)
        if (refused.success) {
          const { id, type } = refused.data
          const error = 'That request could not be understood.'
          send(
            type === 'command'
              ? { type: 'result', id, error }
              : type === 'upload'
                ? { type: 'uploaded', id, error }
                : { type: 'transcript', id, error },
          )
        }
        return
      }
      const message = parsed.data
      if (joined?.account.panels.delete(panel)) joined.account.panels.add(panel)
      if (message.type === 'token') {
        tokens.get(message.id)?.resolve(message.token, message.failed)
        tokens.delete(message.id)
        return
      }
      if (message.type === 'hello') {
        if (joined) return
        const account =
          this.current?.owner === message.owner
            ? this.current
            : this.begin(message.owner)
        account.panels.add(panel)
        // The chat a panel shows may be open already: for the panel beside
        // the tab its task was in before, or one that connected again first.
        const chat =
          (message.shown !== undefined &&
            this.showing(account, message.shown)) ||
          this.chat(
            account,
            message.windowId,
            message.shown,
            message.reconnecting,
          )
        chat.panels.set(panel, message.windowId)
        joined = { account, chat, windowId: message.windowId }
        if (chat.view) send({ type: 'state', view: chat.view })
        send({
          type: 'draft',
          text: chat.draft,
          ...(chat.draftSet ? {} : { fresh: true }),
        })
      } else if (message.type === 'draft') {
        if (joined)
          this.setDraft(joined.account, joined.chat, message.text, panel)
      } else if (message.type === 'command') {
        void (
          joined
            ? this.command(joined, panel, message.command)
            : Promise.reject(new Error('Sign in first.'))
        ).then(
          () => send({ type: 'result', id: message.id }),
          (cause) =>
            send({ type: 'result', id: message.id, error: errorText(cause) }),
        )
      } else if (message.type === 'transcribe') {
        const { id, audio, mimeType } = message
        const given = new AbortController()
        working.set(id, given)
        // A recording that cannot be read is answered like any other
        // failure.
        void Promise.resolve()
          .then(() => {
            if (!joined) throw signedOut()
            return joined.chat.controller.transcribe(
              new File([bytesOf(audio)], DICTATION.FILE_NAME, {
                type: mimeType,
              }),
              given.signal,
            )
          })
          .then(
            (text) => send({ type: 'transcript', id, text }),
            (cause) => send({ type: 'transcript', id, ...failureOf(cause) }),
          )
          .finally(() => {
            if (working.get(id) === given) working.delete(id)
          })
      } else if (message.type === 'upload') {
        const { id, blobUrl, fileName, mimeType } = message
        const given = new AbortController()
        working.set(id, given)
        void Promise.resolve()
          .then(async () => {
            if (!joined) throw signedOut()
            const response = await fetch(blobUrl, { signal: given.signal })
            if (!response.ok) throw new Error(`Could not read ${fileName}.`)
            return joined.chat.controller.upload(
              new File([await response.blob()], fileName, { type: mimeType }),
              given.signal,
            )
          })
          .then((attachment) => send({ type: 'uploaded', id, attachment }))
          .catch((cause) => send({ type: 'uploaded', id, ...failureOf(cause) }))
          .finally(() => {
            if (working.get(id) === given) working.delete(id)
          })
      } else if (message.type === 'cancel') {
        working.get(message.id)?.abort()
      }
    })
    port.onDisconnect.addListener(drop)
  }
}
