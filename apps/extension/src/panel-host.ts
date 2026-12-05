import { DICTATION } from '@tinfoil/chat-client/dictation-constants'
import { logError } from '@tinfoil/chat-client/logging'
import { ERROR_ACTIONS, ERROR_CODES } from '@tinfoil/chat-client/protocol'
import { HarnessError } from '@tinfoil/chat-client/sse'
import { TOKEN_TIMEOUT_MS } from './config'
import { errorText, type TaskController } from './controller'
import {
  requestEnvelopeSchema,
  toWorkerSchema,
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

// A panel connected to the worker, as the tasks it shows hold it.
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

// An account's tasks, open in the worker, and the panels that show them.
interface Account {
  owner: string
  controller: TaskController
  // The panel last heard from comes last, and is the one asked for a
  // sign-in.
  panels: Set<Panel>
  // What the panels were last told to show, which a panel joining them is
  // told too.
  view?: View
  // The sign-in a panel last gave, which the tasks are closed with once no
  // panel is left to ask.
  lastToken: string | null
}

// The worker's side of the panels' connections. Each tab has a panel of its
// own, so an account's tasks are open once for all of its panels to show:
// a task goes on as the user moves between them, until the last one closes.
export class PanelHost {
  private current?: Account
  // The controllers still closing, which the next one waits for: two would
  // otherwise load and save the same tasks at once.
  private closing: Promise<void> = Promise.resolve()

  constructor(
    // Opens an account's tasks, which ask its panels for their sign-in and
    // tell them what to show.
    private readonly open: (
      owner: string,
      getToken: GetToken,
      publish: (view: View) => void,
    ) => TaskController,
    // Writes what the settings page and the verification center show of an
    // account's session.
    private readonly share: (
      view: Pick<View, 'session' | 'verified' | 'verification'>,
    ) => void,
  ) {}

  private close(leaving: TaskController) {
    const closed = leaving
      .dispose()
      .catch((cause) => logError('Unable to close task', cause))
    this.closing = Promise.all([this.closing, closed]).then(() => undefined)
    return closed
  }

  stop() {
    void this.current?.controller
      .stop()
      .catch((cause) => logError('Unable to stop task', cause))
  }

  // Opens an account's tasks for the first of its panels, in place of those
  // another account has open.
  private begin(owner: string, panel: Panel, shown?: string) {
    const previous = this.current
    // What the settings page and the verification center show of the
    // account's session: the models it offers and whether and how the
    // service was verified, written as they change.
    // The first is always written, over what the tasks open before left.
    let shared: Pick<View, 'session' | 'verified' | 'verification'> | undefined
    const show = (view: View) => {
      account.view = view
      for (const showing of account.panels)
        showing.send({ type: 'state', view })
    }
    const account: Account = {
      owner,
      panels: new Set([panel]),
      lastToken: null,
      controller: this.open(
        owner,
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
            !account.panels.size ||
            (shared &&
              view.session === shared.session &&
              view.verified === shared.verified &&
              view.verification === shared.verification)
          )
            return
          shared = {
            session: view.session,
            verified: view.verified,
            verification: view.verification,
          }
          this.share(shared)
        },
      ),
    }
    this.current = account
    if (previous) {
      const panels = [...previous.panels]
      previous.panels.clear()
      for (const left of panels) left.leave()
      // A panel whose place is taken is told so, as it would otherwise
      // connect again and take it back.
      void this.close(previous.controller).then(() => {
        previous.lastToken = null
        for (const left of panels) left.replaced()
      })
    }
    void account.controller
      .initialize(this.closing, shown)
      .catch((cause) =>
        show({ tasks: [], verified: false, error: errorText(cause) }),
      )
    return account
  }

  connect(port: chrome.runtime.Port) {
    let disconnected = false
    let account: Account | undefined
    // The recordings being transcribed and the files being uploaded for this
    // panel, to give up when it does.
    const working = new Map<string, AbortController>()
    const tokens = new Map<
      string,
      {
        resolve: (token: string | null | undefined, failed?: boolean) => void
      }
    >()
    const send = (message: ToPanel) => {
      if (!disconnected) port.postMessage(message)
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
      if (account?.panels.delete(panel)) account.panels.add(panel)
      if (message.type === 'token') {
        tokens.get(message.id)?.resolve(message.token, message.failed)
        tokens.delete(message.id)
        return
      }
      if (message.type === 'hello') {
        if (account) return
        if (this.current?.owner === message.owner) {
          account = this.current
          account.panels.add(panel)
          if (account.view) send({ type: 'state', view: account.view })
        } else account = this.begin(message.owner, panel, message.shown)
      } else if (message.type === 'command') {
        void (
          account
            ? account.controller.command(message.command)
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
            if (!account) throw signedOut()
            return account.controller.transcribe(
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
        const { id, file, fileName, mimeType } = message
        const given = new AbortController()
        working.set(id, given)
        void Promise.resolve()
          .then(() => {
            if (!account) throw signedOut()
            return account.controller.upload(
              new File([bytesOf(file)], fileName, { type: mimeType }),
              given.signal,
            )
          })
          .then(
            (attachment) => send({ type: 'uploaded', id, attachment }),
            (cause) => send({ type: 'uploaded', id, ...failureOf(cause) }),
          )
          .finally(() => {
            if (working.get(id) === given) working.delete(id)
          })
      } else if (message.type === 'cancel') {
        working.get(message.id)?.abort()
      }
    })
    port.onDisconnect.addListener(() => {
      account?.panels.delete(panel)
      panel.leave()
      const left = account
      if (!left || left.panels.size || this.current !== left) return
      this.current = undefined
      this.share({ verified: false })
      void this.close(left.controller).then(() => {
        left.lastToken = null
      })
    })
  }
}
