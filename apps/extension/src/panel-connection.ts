import { HarnessError } from '@tinfoil/chat-client/sse'
import type { AttachmentDescriptor } from '@tinfoil/chat-client/types'
import {
  MAX_DOCUMENT_CHARS,
  PANEL_HEARTBEAT_MS,
  PANEL_PORT,
  PANEL_RECONNECT_DELAYS_MS,
  PANEL_SETTLED_MS,
} from './config'
import type { Command, Failure, ToPanel, View } from './messages'

const CONNECTION_CLOSED =
  'The extension connection closed. Reopen the panel to reconnect.'
const ANOTHER_ACCOUNT =
  'Tinfoil is open under another account in this browser. Reopen this panel to use it here.'
// What a request is answered with when the worker stopped before it could
// answer: the panel connects again, and the request can be made again.
const WORKER_STOPPED = 'The extension restarted before it answered. Try again.'

// A recording or a file as the text it crosses to the worker in.
function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1] ?? '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

// What the chat service refused is refused here in its own terms, which say
// whether trying again can help.
const failureOf = ({ error, refusal }: Failure) =>
  refusal ? new HarnessError(refusal.detail, refusal.status) : new Error(error)

export class PanelConnection {
  private port?: chrome.runtime.Port
  private reconnectNow?: () => chrome.runtime.Port | undefined
  private portDisconnected?: (port: chrome.runtime.Port) => void
  private failure?: string
  private view: View = { tasks: [], verified: false }
  private draft = ''
  private draftSynced = false
  // Local draft edit (including clearing to '') not yet delivered to a live
  // worker port.
  private pendingDraft = false
  private preservingOnReconnect = false
  private readonly listeners = new Set<() => void>()
  private readonly pending = new Map<
    string,
    { resolve: () => void; reject: (cause: unknown) => void }
  >()
  private readonly transcripts = new Map<
    string,
    { resolve: (text: string) => void; reject: (cause: unknown) => void }
  >()
  private readonly uploads = new Map<
    string,
    {
      resolve: (attachment: AttachmentDescriptor) => void
      reject: (cause: unknown) => void
    }
  >()
  // The worker has told the panel what to show.
  private told = false
  constructor(
    private readonly owner: string,
    // The window the panel is in, where the tasks of its chat start.
    private readonly windowId: number,
    private readonly token: (options?: {
      skipCache?: boolean
    }) => Promise<string | null>,
    // The chat the panel opens on, where a task opened it beside a tab it
    // brought forward. A panel the user opens has a new chat.
    private readonly opens?: string,
  ) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  snapshot = () => this.view
  draftSnapshot = () => this.draft
  setDraft(text: string) {
    const clamped =
      text.length > MAX_DOCUMENT_CHARS
        ? text.slice(0, MAX_DOCUMENT_CHARS)
        : text
    this.draft = clamped
    this.notify()
    if (
      this.port &&
      this.draftSynced &&
      this.postToPort(this.port, { type: 'draft', text: clamped })
    ) {
      this.pendingDraft = false
    } else {
      this.pendingDraft = true
    }
  }
  private notify() {
    for (const listener of this.listeners) listener()
  }
  private update(view: View) {
    this.view = view
    this.notify()
  }
  private postToPort(port: chrome.runtime.Port, message: unknown): boolean {
    try {
      port.postMessage(message)
      return true
    } catch {
      this.portDisconnected?.(port)
      return false
    }
  }
  private acquirePort(): chrome.runtime.Port {
    if (this.port) return this.port
    const port = this.reconnectNow?.()
    if (port) return port
    throw new Error(this.failure ?? 'Reopen the panel to reconnect.')
  }
  private postRequest(message: unknown): chrome.runtime.Port {
    let port = this.acquirePort()
    if (!this.postToPort(port, message)) {
      port = this.acquirePort()
      if (!this.postToPort(port, message)) {
        throw new Error(this.failure ?? CONNECTION_CLOSED)
      }
    }
    return port
  }
  // Connects the panel to the worker until the function returned is called.
  // The browser stops a worker that has nothing to do, and one it has
  // stopped is started by connecting to it, so a connection the worker
  // closed is made again.
  connect() {
    let closed = false
    // How many connections in a row closed soon after they were made, as
    // those to a worker that cannot run do.
    let unsettled = 0
    let waiting: ReturnType<typeof setTimeout> | undefined
    let leave = () => {}
    const lost = (error: string) => {
      this.failure = error
      this.reconnectNow = undefined
      this.update({ ...this.view, error })
    }
    const open = (): chrome.runtime.Port | undefined => {
      clearTimeout(waiting)
      waiting = undefined
      document.removeEventListener('visibilitychange', open)
      if (closed) return undefined
      let port: chrome.runtime.Port
      try {
        port = chrome.runtime.connect({ name: PANEL_PORT })
      } catch {
        // The extension this panel belongs to is gone, as once it has been
        // reloaded.
        lost(CONNECTION_CLOSED)
        return undefined
      }
      this.failure = undefined
      const opened = Date.now()
      let replaced = false
      const heartbeat = setInterval(
        () => this.postToPort(port, { type: 'ping' }),
        PANEL_HEARTBEAT_MS,
      )
      this.port = port
      leave = () => {
        clearInterval(heartbeat)
        try {
          port.disconnect()
        } catch {
          // Already closed.
        }
      }
      const handleDisconnect = (target = port) => {
        if (target !== port) return
        clearInterval(heartbeat)
        // Chrome expects the reason it gives for a closed connection to be
        // read.
        void chrome.runtime?.lastError
        if (this.port !== port) return
        this.port = undefined
        // The account whose panel took this one's place keeps it, until this
        // one is opened again.
        if (replaced) {
          this.abandon(new Error(ANOTHER_ACCOUNT))
          if (!closed) lost(ANOTHER_ACCOUNT)
          return
        }
        this.abandon(new Error(WORKER_STOPPED))
        if (closed) return
        unsettled = Date.now() - opened < PANEL_SETTLED_MS ? unsettled + 1 : 0
        if (unsettled > PANEL_RECONNECT_DELAYS_MS.length) {
          lost(CONNECTION_CLOSED)
          return
        }
        // A panel out of sight waits to be looked at, as it would only wake
        // a worker that is stopped again before anyone sees it.
        if (
          document.visibilityState === 'hidden' &&
          !this.view.task?.timer?.repeat
        )
          document.addEventListener('visibilitychange', open)
        else
          waiting = setTimeout(
            open,
            unsettled ? PANEL_RECONNECT_DELAYS_MS[unsettled - 1] : 0,
          )
      }
      this.portDisconnected = handleDisconnect
      port.onMessage.addListener((message: ToPanel) => {
        if (message.type === 'state') {
          this.told = true
          this.update(message.view)
        }
        if (message.type === 'draft') {
          if (this.preservingOnReconnect) {
            this.preservingOnReconnect = false
            this.draftSynced = true
            this.pendingDraft = false
          } else if (!this.draftSynced) {
            this.draftSynced = true
            if (this.pendingDraft) {
              this.pendingDraft = false
              // Keep keystrokes typed before the worker answered hello,
              // prepending any draft already held by the chat it joined.
              if (message.text && this.draft && message.text !== this.draft) {
                const combined = message.text + this.draft
                this.draft =
                  combined.length > MAX_DOCUMENT_CHARS
                    ? combined.slice(0, MAX_DOCUMENT_CHARS)
                    : combined
                this.notify()
              }
              if (!this.postToPort(port, { type: 'draft', text: this.draft }))
                this.pendingDraft = true
            } else {
              this.draft = message.text
              this.notify()
            }
          } else if (message.fresh && this.draft) {
            // The worker restarted with no in-memory draft; restore this
            // panel's current draft instead of clearing it.
            if (!this.postToPort(port, { type: 'draft', text: this.draft }))
              this.pendingDraft = true
          } else {
            this.draft = message.text
            this.notify()
          }
        }
        if (message.type === 'replaced') replaced = true
        if (message.type === 'result') {
          const pending = this.pending.get(message.id)
          this.pending.delete(message.id)
          if (message.error) pending?.reject(new Error(message.error))
          else pending?.resolve()
        }
        if (message.type === 'transcript') {
          const pending = this.transcripts.get(message.id)
          this.transcripts.delete(message.id)
          if ('text' in message) pending?.resolve(message.text)
          else pending?.reject(failureOf(message))
        }
        if (message.type === 'uploaded') {
          const pending = this.uploads.get(message.id)
          this.uploads.delete(message.id)
          if ('attachment' in message) pending?.resolve(message.attachment)
          else pending?.reject(failureOf(message))
        }
        if (message.type === 'token') {
          // A sign-in that has ended answers with no token. One that could
          // not be asked about says so, as it may answer the next time.
          void this.token({ skipCache: message.skipCache }).then(
            (token) => {
              if (this.port === port)
                this.postToPort(port, { type: 'token', id: message.id, token })
            },
            () => {
              if (this.port === port)
                this.postToPort(port, {
                  type: 'token',
                  id: message.id,
                  token: null,
                  failed: true,
                })
            },
          )
        }
      })
      port.onDisconnect.addListener(() => handleDisconnect(port))
      // A panel that lost its connection goes on in the chat it shows.
      const shown = this.told ? this.view.task?.id : this.opens
      const reconnecting = this.told
      if (
        !this.postToPort(port, {
          type: 'hello',
          owner: this.owner,
          windowId: this.windowId,
          ...(shown ? { shown } : {}),
          ...(shown && reconnecting ? { reconnecting } : {}),
        })
      )
        return undefined
      if (reconnecting && this.pendingDraft) {
        this.preservingOnReconnect = true
        this.pendingDraft = false
        if (!this.postToPort(port, { type: 'draft', text: this.draft })) {
          this.preservingOnReconnect = false
          this.pendingDraft = true
          return undefined
        }
      }
      return port
    }
    this.reconnectNow = open
    open()
    return () => {
      closed = true
      clearTimeout(waiting)
      document.removeEventListener('visibilitychange', open)
      this.reconnectNow = undefined
      this.portDisconnected = undefined
      this.failure = undefined
      this.port = undefined
      this.abandon(new Error('The panel was closed.'))
      leave()
    }
  }
  // Answers everything the panel still waits on with why no answer comes.
  private abandon(cause: Error) {
    for (const pending of [
      ...this.pending.values(),
      ...this.transcripts.values(),
      ...this.uploads.values(),
    ])
      pending.reject(cause)
    this.pending.clear()
    this.transcripts.clear()
    this.uploads.clear()
  }
  // Has the worker turn a recording into its text.
  async transcribe(audio: File, signal?: AbortSignal): Promise<string> {
    const encoded = await base64(audio)
    signal?.throwIfAborted()
    const id = crypto.randomUUID()
    const port = this.postRequest({
      type: 'transcribe',
      id,
      audio: encoded,
      mimeType: audio.type,
    })
    return new Promise<string>((resolve, reject) => {
      const aborted = () => {
        this.transcripts.delete(id)
        // The worker gives the recording up too.
        if (this.port === port) this.postToPort(port, { type: 'cancel', id })
        reject(signal?.reason)
      }
      signal?.addEventListener('abort', aborted, { once: true })
      this.transcripts.set(id, {
        resolve: (text) => {
          signal?.removeEventListener('abort', aborted)
          resolve(text)
        },
        reject: (cause) => {
          signal?.removeEventListener('abort', aborted)
          reject(cause)
        },
      })
    })
  }
  // Has the worker convert a file into the attachment a message sends.
  async upload(file: File): Promise<AttachmentDescriptor> {
    if (!file.size) throw new Error(`${file.name} is empty.`)
    const id = crypto.randomUUID()
    const blobUrl = URL.createObjectURL(file)
    try {
      this.postRequest({
        type: 'upload',
        id,
        blobUrl,
        fileName: file.name,
        mimeType: file.type,
      })
    } catch (cause) {
      URL.revokeObjectURL(blobUrl)
      throw cause
    }
    return new Promise<AttachmentDescriptor>((resolve, reject) => {
      this.uploads.set(id, { resolve, reject })
    }).finally(() => URL.revokeObjectURL(blobUrl))
  }
  async command(command: Command) {
    const id = crypto.randomUUID()
    this.postRequest({ type: 'command', id, command })
    return new Promise<void>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
    })
  }
}
