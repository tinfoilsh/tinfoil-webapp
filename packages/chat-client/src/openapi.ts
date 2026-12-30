// Generated from harness-protocol/openapi.yaml by
// `npm run sync:harness-protocol`. Do not edit.
export interface paths {
  '/healthz': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Report that the harness is serving */
    get: operations['health']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/metrics': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /**
     * Export aggregate service metrics
     * @description Prometheus HTTP, run lifecycle, and runtime metrics. The measured shim validates an admin key with metrics.read before forwarding this operational endpoint. No chat content, caller identifiers, or credentials are exported.
     */
    get: operations['metrics']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/session': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Open the app
     * @description What a client opens the app with. A signed-out caller is answered too.
     */
    post: operations['session']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/changes': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Read the revisions of stored data
     * @description Revisions of the account's stored chats, profile, projects and connectors, which change when another device writes them. A connector's also changes when the harness refreshes its sign-in.
     */
    post: operations['changes']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/turn': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Run a turn
     * @description Starts a run that carries out one user action on a chat, and streams it. A non-research run lasts at most thirty minutes; one whose time runs out ends with RUN_TIMEOUT, keeping what it replied. While the enclave is low on memory, a new turn is refused with SERVICE_BUSY and a retryAfter, so the replies already running can finish; a request sent again for a turn already started still follows its run. First-party Chat allows four active replies per user across devices and workspaces. Once reported uncached input and output reach 512,000 tokens in a clock minute across models, new replies wait until the next minute. Either limit refuses a new start with HTTP 429, RATE_LIMITED and retryAfter. Queued turns are checked when they start and report a refusal through RUN_ERROR.
     */
    post: operations['turn']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/browser/result': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Return a browser action's result
     * @description The executor of a local browser turn returns one result for the pending
     *     executionId, authenticated by the turn's private executor token. An
     *     identical retry is accepted while the run is live; a conflicting or
     *     unknown execution is refused. The client journals intent before acting
     *     and the result before sending it. Replaying an event must never repeat
     *     an action. An uncertain outcome requires observing the page and user
     *     intervention, rather than replay. Screenshots reach the model during
     *     this run only; events and the returned thread carry the text alone.
     */
    post: operations['browserResult']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/approve': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Answer a call that waits for approval
     * @description A call to a connector's tool that the user asked to approve waits for
     *     their answer: its display's connector.approval is pending, with the id
     *     the answer names and the time it expires. Approving runs the call;
     *     declining it, or not answering in time, tells the model the user did
     *     not let it run. The same answer sent again is accepted; a different
     *     one, or an answer to a call not waiting, is refused with
     *     REVISION_CONFLICT.
     */
    post: operations['approve']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/steer': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Steer a live deep research or Bunker run
     * @description Delivers a live steering instruction to an active deep research run
     *     before it begins writing its final report, or to an active Bunker run
     *     before it begins its final answer, without cancelling the run or
     *     consuming another hourly research slot. The instruction is applied at
     *     the next turn boundary and recorded as a research_steer step on the
     *     reply's timeline. An identical retry with the same clientRequestId is
     *     accepted; a different instruction under the same clientRequestId is
     *     refused with REVISION_CONFLICT, and steering a run that is not
     *     accepting live steering is refused with RUN_IN_FLIGHT.
     */
    post: operations['steerResearch']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/follow': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Rejoin a live run
     * @description Streams a live run again, for a client that lost its stream, from after the last event it applied. A device chat's run can still be followed for thirty minutes after it ends, until a client following it again reads it to its end, so a client that lost its stream collects the chat the run returns. The harness keeps a bounded amount of each caller's ended runs, and lets the oldest go first.
     */
    post: operations['follow']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/cancel': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Stop a run
     * @description Stops the chat's running reply. The turns queued behind it end too, each with a cancelled RUN_FINISHED, so the harness keeps nothing of a chat once its reply stops. A turn still queued is removed instead, as queue/remove removes it, and the reply before it goes on.
     */
    post: operations['cancel']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/notify': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Ask to be notified when a run ends
     * @description Has the control plane notify the caller once the run ends, with a push to the device the request names, or to each device they registered with it when it names none. The harness tells the control plane only who the caller is, the tag, the device, and whether the run completed or failed, which is whether it ended with RUN_FINISHED or RUN_ERROR; nothing else of the run or its chat leaves the enclave for the notification, and the client keeps which chat a tag stands for on its own device. Only a signed-in caller may ask. A run asked about again is notified under the latest tag alone, on the device the latest request names. A turn still queued may be asked about by its queueId; it is notified once its run ends, and as failed when it cannot start. A run that is stopped, a turn removed from the queue, and a run whose chat is deleted before it ends notify nobody. A notification is sent at most once, so one the control plane could not be told of is lost. A run that is ending is refused with RUN_IN_FLIGHT, and one that has ended with RUN_NOT_FOUND, as cancel refuses them; its client needs no notification.
     */
    post: operations['notify']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/queue/send': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Send a queued turn now
     * @description Starts a turn queued behind the running reply now, stopping that reply.
     */
    post: operations['queueSend']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/queue/remove': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Remove a queued turn */
    post: operations['queueRemove']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/list': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** List stored chats */
    post: operations['list']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/search': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Search stored chats */
    post: operations['search']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/get': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Open a stored chat */
    post: operations['get']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/update': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Change a chat's settings
     * @description Changes a chat's settings. A cloud chat answers with its summary, a device chat with its new record.
     */
    post: operations['update']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/fork': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Fork a chat
     * @description Copies a chat through one of its messages into a new chat.
     */
    post: operations['fork']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/messages/delete': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Delete a message
     * @description Deletes a message, and every compaction marker after it, whose summary covered it. A compaction marker itself is not deleted.
     */
    post: operations['messageDelete']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/messages/update': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Edit a reply
     * @description Edits a reply's text in place, and deletes every compaction marker after it, whose summary covered the reply as it was.
     */
    post: operations['messageUpdate']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/messages/answer': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Answer a reply's questions
     * @description Saves the options the user picked in a questions widget of a reply,
     *     without starting a turn. Each question named takes the options picked,
     *     and the others keep their answers. The next question the user sends
     *     carries the answers that changed, which is how the model reads them.
     *     A widget, question or option the chat no longer holds is refused with
     *     REVISION_CONFLICT.
     *
     *     A question whose `freeText` argument is true also takes an answer the
     *     user writes, which a client draws a field for and saves as written,
     *     only while the session's features.writtenAnswers is true. A
     *     single-choice question holds an option or a written answer: saving
     *     one removes the other, and a request that names both for it is
     *     refused. Any other question keeps what the user wrote beside the
     *     options picked. A written answer to a question that takes none is
     *     refused with REVISION_CONFLICT. A request names a question in answers
     *     or in written. A client that draws no field shows such a question's
     *     options alone.
     */
    post: operations['messageAnswer']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/delete': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Delete a chat
     * @description The harness handles workspace cleanup for all stored chats. Deleting a chat can queue its encrypted working files for removal when the harness next connects to the Bunker, before it uses the workspace. Keep the chat until the request succeeds. When moving to a device, save the transcript first and send its revision. On REVISION_CONFLICT fetch a new transcript. The copied revision may be temporarily read-only during the move. Retry an interrupted move with that revision. Abandoned reservations expire automatically.
     */
    post: operations['delete']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/delete-all': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Delete every chat
     * @description Workspace cleanup for each deleted chat follows the same rules as /v1/threads/delete. Chats kept by the request retain their files.
     */
    post: operations['deleteAll']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/transcript': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Read a stored chat to move it to the device
     * @description A stored chat as a device keeps it, for moving it to the device. A chat with uploaded originals is refused with ATTACHMENTS_UNAVAILABLE and action stop, since the device transfer cannot preserve those files.
     */
    post: operations['transcript']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/import': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Store a device chat in the cloud
     * @description Stores a device chat in the cloud under its id.
     */
    post: operations['threadImport']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/upgrade': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Convert device chats an older client kept
     * @description Converts device chats an older client kept to the current record.
     */
    post: operations['upgrade']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/share': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Share a chat */
    post: operations['share']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/share/status': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Read whether a chat is shared */
    post: operations['shareStatus']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/threads/share/revoke': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Stop sharing a chat */
    post: operations['shareRevoke']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/shares/open': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Open a shared chat
     * @description Shared remote_bash, bunker_export, bunker_view_image, and bunker_publish_artifact steps carry only BunkerSharedArguments in their JSON arguments. They have no result or metadata. Show the summary without opening a command panel. Exported files and rendered artifacts remain on the reply.
     */
    post: operations['shareOpen']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/profile/get': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Read the profile
     * @description Refuses a key other than the account's registered one with KEY_MISMATCH, also while no profile is stored, so a client learns from this read whether its key opens the account.
     */
    post: operations['profileGet']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/profile/update': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Change the profile
     * @description Sets the fields a patch names, then applies the saved prompt and favorite edits to the profile as stored when they apply. A client changes saved prompts and favorites by these edits while the session's features.promptPresetEdits is true, rather than sending whole lists it read earlier, and changes a saved prompt by an update naming only what its user changed while features.promptPresetUpdates is true, rather than saving a copy it read earlier.
     */
    post: operations['profileUpdate']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/profile/upgrade': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Convert settings an older client kept
     * @description Converts settings an older client kept on its device to the current profile.
     */
    post: operations['profileUpgrade']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/profile/merge': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Merge a device's settings into the profile
     * @description Merges a device's settings into the account's profile when cloud sync is turned on.
     */
    post: operations['profileMerge']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/list': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** List projects */
    post: operations['projectsList']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/get': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Open a project */
    post: operations['projectsGet']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/create': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Create a project */
    post: operations['projectsCreate']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/update': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Change a project */
    post: operations['projectsUpdate']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/delete': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Delete a project */
    post: operations['projectsDelete']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/delete-all': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Delete every project */
    post: operations['projectsDeleteAll']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/documents/upload': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Add a document to a project, or replace one
     * @description Reads a file's text into a document of the project, and keeps the file itself, which /v1/projects/documents/download returns. Binary data files require Bunkers to be enabled and are kept verbatim with empty extracted text for read-only mounting in the Bunker. A HEIC or HEIF photo is kept as the JPEG it converts to, named with the extension .jpg. With documentId, the upload is a new version of that document: it keeps the document's id and createdAt, and takes the new file's name, type, size and text. The key, projectId and documentId come before the file.
     */
    post: operations['projectDocumentUpload']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/documents/promote': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Promote an exported file or artifact into a project's documents
     * @description Copies a stored chat attachment (such as a bunker_export file) or a rendered/published artifact into a project's documents without routing the file through the client. Name either an attachment (threadId and attachmentId) or an artifact (artifactId alone, or threadId, messageId, and toolCallId). Without documentId, saving the same attachment or exact artifact version again returns the existing project document, preserving its name. With documentId, replaces that existing project document as a new version. URL artifacts and unsupported binary types are refused with ATTACHMENT_UNSUPPORTED.
     */
    post: operations['projectDocumentPromote']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/documents/get': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Read one project document with its extracted text */
    post: operations['projectDocumentGet']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/documents/download': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Download a document's file
     * @description Returns the file a document was read from, as it was uploaded. The client names and types it from the document. A document without hasFile, stored before files were kept, is refused with THREAD_NOT_FOUND.
     */
    post: operations['projectDocumentDownload']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/projects/documents/delete': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Remove a document from a project */
    post: operations['projectDocumentDelete']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/artifacts/list': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * List artifacts
     * @description Lists a page of the account's artifacts, or with projectId those with a version drawn in that project's chats, the last changed first. Each is listed as its latest version: the reply, chat and time of the render_artifact_preview call that last drew it. Chats keep the versions their replies drew, at most the newest 200 of a chat, so a chat deleted takes its versions with it, and an artifact with them all is gone. A chat stored before its artifacts were kept apart is read the first time a listing finds it, a few at a time: while indexing is true, more remain, and a client lists again from the first page to show them. The list holds no artifact's source, which /v1/artifacts/get returns. Device chats are not listed.
     */
    post: operations['artifactsList']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/artifacts/get': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Open an artifact
     * @description Returns an artifact's latest version, named by artifactId, or the version a reply of a stored chat drew, named by its chat, reply and call, with the arguments it was drawn with, which a client draws as it draws the call in the chat. Name either artifactId alone, or threadId, messageId and toolCallId.
     */
    post: operations['artifactGet']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/artifacts/thread': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Follow a chat's artifacts
     * @description Returns the versions a stored chat's replies drew: each by its reply and call, with the artifact it is a version of, and that artifact's latest version when another version is, in this chat or another. A client shows such a call as the artifact's latest version, and opens it with /v1/artifacts/get by artifactId. A call this list does not name is shown as drawn. The result of a render_artifact_preview call a stored chat's reply draws names its artifact as {"artifactId": "..."}.
     */
    post: operations['artifactsThread']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/connectors/catalog': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * List the connectors clients can discover and add
     * @description Returns the directory of remote MCP servers this harness offers for discovery, filtered to what the harness has configured (for example, omitting GitHub while the GitHub App is not configured). Requires a signed-in account and no content key.
     */
    post: operations['connectorsCatalog']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/connectors/list': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** List the account's connectors */
    post: operations['connectorsList']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/connectors/add': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Connect a server
     * @description Connects the MCP server at url. A server that needs no sign-in is
     *     connected with its tools. One that does is added signed out, with the
     *     page the client sends the user to: the harness registers itself with
     *     the server's authorization server, by its client metadata document
     *     where the server reads one and dynamically otherwise, and keeps the
     *     sign-in pending until the user comes back to the client's callback
     *     with the code and state the client sends to connectors/complete.
     *     A server that signs in only clients registered in advance is refused
     *     with CONNECTOR_UNSUPPORTED, and one that does not answer as an MCP
     *     server with CONNECTOR_UNREACHABLE.
     */
    post: operations['connectorsAdd']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/connectors/authorize': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Sign in to a connector again
     * @description Starts a new sign-in to the connector, whose tokens stay until the sign-in replaces them. A server that no longer asks for one is connected without it, and no page is returned.
     */
    post: operations['connectorsAuthorize']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/connectors/complete': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Finish signing in to a connector
     * @description Sends what the user came back from the sign-in page with, the code, the state and the issuer when the authorization server names one. The harness checks the state against the sign-in pending, trades the code for tokens, which never leave the enclave, and lists the server's tools. A mismatched, expired or refused sign-in is refused with CONNECTOR_SIGN_IN_FAILED.
     */
    post: operations['connectorsComplete']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/connectors/update': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Change a connector's name, whether chats use it, and what its tools may do */
    post: operations['connectorsUpdate']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/connectors/refresh': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * List a connector's tools again
     * @description Lists the tools the server offers now, keeping the permissions given to those it offered before, but that a tool allowed while it only read asks first once its server no longer says it does. A connector whose authorization server no longer accepts its tokens is refused with CONNECTOR_SIGNED_OUT and listed as signedOut.
     */
    post: operations['connectorsRefresh']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/connectors/delete': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Remove a connector
     * @description Removes the connector and asks its authorization server to revoke its tokens.
     */
    post: operations['connectorsDelete']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/keys/current': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Read the current content key
     * @description The account's current content key id and its passkey bundles.
     */
    post: operations['keysCurrent']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/keys/register': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Register a content key
     * @description Registers the account's content key. On an account with no key and
     *     data stored before the key registry, a key that does not start fresh
     *     must open some of that data: the harness tries it on the stored rows
     *     and refuses it with KEY_MISMATCH, naming no key, once it has tried
     *     them all and none opened. A check that cannot try every row lets the
     *     key through.
     */
    post: operations['keysRegister']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/keys/add-bundle': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Add a passkey bundle to the content key
     * @description Stores a bundle for a credential that has none under the key. A
     *     credential's bundle is never replaced, since it may be the only one
     *     another device opens: a different bundle for it is refused with
     *     BUNDLE_EXISTS. The stored bundle sent again, without a
     *     removal_verifier or with the one it has, is not a conflict.
     *
     *     With attach_verifier_only, the stored bundle's credential_id, kek_iv
     *     and encrypted_keys sent again byte for byte with a removal_verifier
     *     give a bundle without one its verifier, as a client does once it has
     *     opened the bundle with the passkey, and nothing is ever stored. The
     *     display-only aaguid, authenticator_attachment and transports are
     *     neither compared nor changed. A bundle the key no longer has, as when
     *     another device removed it after the client read it, is refused with
     *     BUNDLE_NOT_FOUND; one that differs, or keeps another verifier, with
     *     BUNDLE_EXISTS. A client drops the backfill on either. A bundle keeps
     *     the first verifier it gets, and only attach_verifier_only attaches
     *     one to a stored bundle.
     */
    post: operations['keysAddBundle']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/keys/remove-bundle': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Remove a passkey bundle from the content key
     * @description Removes a bundle only for the caller that proves it has the bundle's
     *     passkey, with the removal secret whose SHA-256 is the bundle's
     *     removal verifier, so no device removes a bundle another device
     *     relies on. Without the secret, with another, or for a bundle that has
     *     no verifier yet, the bundle stays and the request is refused with
     *     BUNDLE_PROOF_FAILED. A bundle already gone is removed again without
     *     proof.
     */
    post: operations['keysRemoveBundle']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/keys/migrate-all': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Reseal stored data under the current key
     * @description Seals every row an older key sealed under the target key, which must
     *     be the account's registered key, in the background. A call while the
     *     reseal runs, or shortly after it ends, reports on that reseal rather
     *     than starting another.
     */
    post: operations['keysMigrateAll']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/attachments/upload': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Convert a file into an attachment
     * @description Converts a file into the attachment a turn sends. For a stored chat, the client sends the content key, and the harness keeps the file as it was uploaded, which the attachment's original names. A HEIC or HEIF photo is kept as the JPEG it converts to, which the attachment names with the extension .jpg. The turn that attaches it sends the original back, and its chat keeps the file while it names the attachment. Staged files become eligible for cleanup after one hour; if the original is no longer available, attach the file again. Without the key, as for a device chat or a signed-out caller, the harness keeps nothing of the file, and binary data files (which require cloud sync and a Tinfoil Bunker) are refused with ATTACHMENT_UNSUPPORTED. Free chat limits both file size and extracted content. A file over either limit returns ATTACHMENT_TOO_LARGE with kind free_chat.
     */
    post: operations['attachmentUpload']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/attachments/get': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Download an attachment */
    post: operations['attachmentGet']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/attachments/get-public': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Download a shared chat's attachment
     * @description Reads an attachment of a shared chat with the key the share names.
     */
    post: operations['attachmentGetPublic']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/transcriptions': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Transcribe a recording
     * @description A recording not transcribed within two minutes fails with UPSTREAM_REFUSED. A recording in which no speech is found answers an empty text, where the speech model alone would write a sentence of its own.
     */
    post: operations['transcriptions']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/speech': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Read text aloud
     * @description Reads a message, or text a client sends, aloud. Text with nothing left to read once its code, images and bare links are left out is refused with NOTHING_TO_READ.
     */
    post: operations['speech']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/voice/session': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Open a voice session
     * @description Opens a spoken conversation, which a client offers only while the session's features.voice is true, and in a chat the harness stores only while features.voiceStored is. The voice harness, a sidecar of this enclave, hears the caller, finds their turns and speaks the replies; this harness writes each reply as a send turn of the session's chat. The first starts from the chat as this request names it, and each one after it from the chat as the reply before it left it, brought to what the caller heard: a reply heard whole stays as its run wrote it, one that was cut short says what was heard of it, and one nobody heard is left out. The replies are runs of that one chat, one at a time, and the model is told that they are read aloud. A chat kept on the device is sent with this request, and nothing of the conversation is stored: the client keeps the chat that each reply's run returns. A chat the harness stores is named with its content key and sent no chat; its replies are stored turns of it. The harness holds a device chat, or a stored chat's content key, in memory until the session ends: when the voice harness has left it for ten minutes, a minute after it opened when the voice harness never takes it up, or fifteen seconds after its client's last connection closed. A spoken turn neither researches nor calls the tools of connected apps, and draws no widget. Where the voice harness tells the voice each reply is read with, a reply's model changes that voice when the caller asks it to, for the rest of the conversation: its pace, or the voice itself, to one of the session's voiceCatalog. The voice harness reads the reply on with the new voice and tells its client of it; the chat keeps nothing of the change. While the session's features.voiceSpeakers is true, a conversation whose client has the voice harness tell speakers apart keeps who said what: a question's content is the words alone, those of each speaker in a paragraph of their own, and its spoken the same words part by part with who said each. Once a chat holds the words of more than one speaker its model reads each such question with who said each line, and is told so; from the turn in which a second person spoke, the voice harness asks for a reply only to what is meant for the assistant, unless the client set otherwise. A caller has at most four sessions open. At the caller's or the harness's limit, a new session can replace the caller's session that has been disconnected the longest. Connected sessions and tickets waiting for their first connection keep their places.
     */
    post: operations['voiceSession']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/voice/runs': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Find a voice session's latest reply
     * @description Answers with the run of the session's latest reply once it is another than the one the request names, waiting some twenty seconds for one to start, and with null when none did. A client asks again each time, and follows the run with /v1/threads/follow, under the session's threadId and instance, to show what the reply does besides being spoken: what it searches and reads, its sources, and how it ends. A reply the voice harness dropped, because the caller spoke on, ends cancelled. Once the session is over the answer is the error VOICE_SESSION_ENDED, and the client asks no more. Voice controls are internal to the spoken reply: neither following a live run nor replaying one returns their tool events.
     */
    post: operations['voiceRuns']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/voice/realtime': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /**
     * Connect a voice session
     * @description The WebSocket of a voice session, relayed to the voice harness. A client offers the subprotocol tinfoil-noise-v1. Every message after that is sealed between the client and the voice harness, under the key this enclave's attestation endorses as voice-session, and this harness reads none of them. The client sends its session's ticket as the credential of its first event, inside that channel, and nothing that names the caller with the request itself: the voice harness trades the ticket with this harness for what its model calls carry, which no client holds. A browser attaches no credential to a WebSocket, so the address names the session, which its caller opened as a turn's caller is known: a connection that names no open session is refused, and a session has at most two connections open.
     */
    get: operations['voiceRealtime']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/internal/voice/credential': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Trade a voice session's ticket
     * @description Not a route of clients: the voice harness asks it over the enclave's network, and the enclave forwards no outside request to it. The request carries a session's ticket as its bearer credential. The answer is what the voice harness's model calls carry for that session: the caller's credential as it is now, and a signed usage context that has the session's audio report its usage without billing a request of its own, as each spoken turn bills one. The voice harness trades again before the answer's time is over, which also keeps the session.
     */
    post: operations['voiceCredential']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/internal/voice/chat/completions': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Write a spoken turn's reply
     * @description Not a route of clients: the voice harness asks it for each reply over the enclave's network, and the enclave forwards no outside request to it. The request is a chat completions request whose messages are the conversation as it was heard and whose bearer credential is the session's ticket. The answer streams the reply's text, and nothing of its reasoning or its tools. A request that names the voice the reply is read with offers the reply's model the tool set_voice: its arguments are pace, one of slower, faster and usual, and voice, one of male, female and the ids of the voiceCatalog, at least one of them. The harness works out the voice a call leaves and sends it in the answer where the call was made, for the voice harness to read what follows with. A gender choice keeps the current catalog language; an unavailable choice leaves the voice in place and still applies a requested pace. A named voice can switch languages. A request the voice harness abandons, as it does when the caller speaks on, stops the reply's run, and so does the request for the next reply.
     */
    post: operations['voiceReply']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/import': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Import an archive
     * @description Imports an archive, either as device chats streamed back to the client or into the cloud through an import job. Only a Tinfoil Chat subscriber imports. The request carries a chat token the control plane minted for the caller, which may have expired, as one does at the hourly cap; without one, or once the subscription has ended, the import is refused with SUBSCRIPTION_REQUIRED. An account imports one archive at a time, and another is refused with RATE_LIMITED while the first runs, and one sent while many accounts import is told to retry with TEMP_SPACE_BUSY.
     */
    post: operations['import']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/import/status': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Read an import job's progress */
    post: operations['importStatus']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/export': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Export chats as an archive
     * @description Exports the account's stored chats and the device chats the client sends, as an archive. Chat ZIPs preserve available uploaded originals and scanned pages. Native backups also preserve available project document files. A stored attachment the storage services do not serve is left out, and the archive's manifest lists it, as it lists a stored chat that cannot be read. A signed-out caller exports device chats only, of at most 32 MiB, one archive at a time.
     */
    post: operations['export']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/metadata/favicon': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Read a site's favicon */
    post: operations['favicon']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/metadata/image': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /**
     * Load a public image inside the enclave
     * @description Fetches an HTTPS image without caller headers or cookies and returns a PNG copy by default. With animated set, GIF sources return a re-encoded GIF preserving animation, and an animation over the frame limits returns a PNG of its first frame. Private destinations, nonstandard ports, excessive redirects, oversized downloads and images over the pixel limit are refused. Clients never fall back to downloading the URL directly. A caller loads a bounded number of images at once. An image past them, or one that finds every converter for fetched images busy, waits briefly, then is told to retry with UPSTREAM_REFUSED and Retry-After. A request whose body does not arrive within seconds ends with REQUEST_TIMEOUT.
     */
    post: operations['remoteImage']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/metadata/link': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Read a page's link preview */
    post: operations['linkMetadata']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
}
export type webhooks = Record<string, never>
export interface components {
  schemas: {
    /** @description Any JSON value. */
    Json: unknown
    /** @description A JSON object with any members. */
    JsonObject: {
      [key: string]: unknown
    }
    /** @description An id a client names a row with. Printable ASCII without / \ ? or */
    Identifier: string
    /** @description An RFC 3339 time in UTC. */
    Timestamp: string
    Keyed: {
      /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
      key?: string
    }
    KeyedId: {
      /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
      key?: string
      id: components['schemas']['Identifier']
    }
    ThreadIdRequest: {
      threadId: components['schemas']['Identifier']
    }
    PageRequest: {
      url: string
    }
    RemoteImageRequest: {
      url: string
      /** @description Accept GIF animation. Omit for a PNG of the first frame. */
      animated?: boolean
    }
    RemoteImage: {
      /** @description Base64-encoded image, no more than 8 MiB before base64 encoding. */
      image_bytes: string
      /** @description Clients display only recognized image types and discard other responses. */
      image_content_type: ('image/png' | 'image/gif') | string
    }
    ErrorResponse: {
      error: components['schemas']['ErrorBody']
    }
    /** @description Plain text written by the harness for the error card. When present, show this title and suggestion instead of generic copy and omit duplicate diagnostic details. Code, action and retryAfter still determine behavior. */
    ErrorDisplay: {
      title: string
      suggestion: string
    }
    /**
     * @description Why a request or a run failed. A client may handle a code it knows in
     *     its own way, and handles every other code by its action, so a code
     *     added after the client was released is still handled.
     */
    ErrorBody: {
      code: components['schemas']['ErrorCode']
      /** @description A description for logs and developers, in English. Clients choose what to show from the code and action. */
      message: string
      display?: components['schemas']['ErrorDisplay']
      action: components['schemas']['ErrorAction']
      /** @description For QUOTA_EXHAUSTED, the kind of quota: free_daily, hourly, or credits for a chat paid with API credits that can no longer pay. For CONTEXT_TOO_LARGE, ATTACHMENT_TOO_LARGE, MODEL_UNAVAILABLE or SUBSCRIPTION_REQUIRED, free_chat identifies a free plan restriction. For RUN_TIMEOUT or MAX_TURNS, bunker identifies a non-research run that used the chat's Bunker, whose partial files remain in the chat. Shorten the full prompt (including history, attachments and tools), choose a model the session offers, or start a new chat instead of compacting. */
      kind?: string
      /** @description Seconds to wait before retrying. */
      retryAfter?: number
      resetsAt?: components['schemas']['Timestamp']
      /** @description The status a downstream service answered with. */
      status?: number
      /** @description For KEY_MISMATCH, the id of the key the stored data uses. */
      keyId?: string
      /** @description For a document that failed to convert, the converter's document_* code. */
      upstreamCode?: string
      rateLimit?: components['schemas']['RateLimit']
    }
    /**
     * @description What a client does about an error it has no handling of its own for.
     *     An error with an action the client does not know fails the request:
     *     the client shows the error and offers nothing more.
     *
     *     - reauthenticate: refresh the caller's identity and chat access, and
     *       send the request again once, without telling the user. Ask the user
     *       to sign in if it is refused again.
     *     - reload: the client's copy of the chat or run is out of date. Read it
     *       again and show it, without telling the user.
     *     - retry: sending the request again, unchanged, may succeed. Wait
     *       retryAfter seconds first when it is given. A client may resend a
     *       request that starts no run on its own; it offers a failed turn to the
     *       user to try again.
     *     - wait: a quota is used up until resetsAt. Tell the user when they can
     *       continue, and send nothing it limits before then.
     *     - unlock: the request needs the account's content key, which this
     *       device does not hold or holds an old copy of. Ask the user to unlock
     *       or recover it.
     *     - revise: the request cannot succeed as sent. Tell the user what to
     *       change, such as a smaller file, another file or model, or a shorter
     *       chat.
     *     - stop: nothing the client or the user does makes the request succeed
     *       now. Tell the user, and do not offer to try again.
     */
    ErrorAction:
      | (
          | 'reauthenticate'
          | 'reload'
          | 'retry'
          | 'wait'
          | 'unlock'
          | 'revise'
          | 'stop'
        )
      | string
    /** @description A client handles a code it does not know by the error's action. */
    ErrorCode:
      | (
          | 'ALREADY_APPLIED'
          | 'ARCHIVE_TOO_LARGE'
          | 'ATTACHMENT_TOO_LARGE'
          | 'ATTACHMENT_UNSUPPORTED'
          | 'ATTACHMENTS_UNAVAILABLE'
          | 'BAD_REQUEST'
          | 'BROWSER_TIMEOUT'
          | 'BUNDLE_EXISTS'
          | 'BUNDLE_NOT_FOUND'
          | 'BUNDLE_PROOF_FAILED'
          | 'BUNKER_KEY_MISMATCH'
          | 'BUNKER_STARTING'
          | 'BUNKER_UNAVAILABLE'
          | 'CHAT_FLAGGED'
          | 'COMPACTION_FAILED'
          | 'CONNECTOR_LIMIT'
          | 'CONNECTOR_NOT_FOUND'
          | 'CONNECTOR_SIGN_IN_FAILED'
          | 'CONNECTOR_SIGNED_OUT'
          | 'CONNECTOR_UNREACHABLE'
          | 'CONNECTOR_UNSUPPORTED'
          | 'CONTEXT_TOO_LARGE'
          | 'CREDENTIAL_REQUIRED'
          | 'EMPTY_REPLY'
          | 'IMPORT_INVALID'
          | 'IMPORT_TOO_LARGE'
          | 'KEY_MISMATCH'
          | 'KEY_REQUIRED'
          | 'MAX_TURNS'
          | 'MISSING_ATTACHMENT'
          | 'MODEL_UNAVAILABLE'
          | 'NOTHING_TO_COMPACT'
          | 'NOTHING_TO_READ'
          | 'PAYLOAD_TOO_LARGE'
          | 'PROJECTS_REQUIRE_CLOUD'
          | 'QUEUE_FULL'
          | 'QUOTA_EXHAUSTED'
          | 'RATE_LIMITED'
          | 'RECORD_UNSUPPORTED'
          | 'RESEARCH_LIMIT_REACHED'
          | 'REQUEST_TIMEOUT'
          | 'REVISION_CONFLICT'
          | 'RUN_IN_FLIGHT'
          | 'RUN_LOG_FULL'
          | 'RUN_NOT_FOUND'
          | 'RUN_TIMEOUT'
          | 'SEARCH_INDEX_FAILED'
          | 'SEAT_REQUIRED'
          | 'SERVICE_BUSY'
          | 'SUBSCRIPTION_REQUIRED'
          | 'SYNC_OUTCOME_UNKNOWN'
          | 'TEMP_SPACE_BUSY'
          | 'THREAD_EXISTS'
          | 'THREAD_NOT_FOUND'
          | 'THREAD_TOO_LARGE'
          | 'TOOL_UNAVAILABLE'
          | 'UNAUTHENTICATED'
          | 'UPSTREAM_REFUSED'
          | 'VOICE_SESSION_ENDED'
          | 'VOICE_UNAVAILABLE'
        )
      | string
    Session: {
      /** @description The versions of this document the harness speaks. A client knows its own as the info.version of the document it was built from. */
      protocol: {
        /** @description The version this harness speaks. */
        version: number
        /** @description The oldest version whose clients this harness still serves. A client built from an older one asks the user to update it. */
        minimum: number
      }
      user: {
        /** @description Empty for a signed-out caller. */
        id: string
        anonymous: boolean
        /** @description The organization whose workspace the session serves, as X-Tinfoil-Workspace named it. Absent in the personal workspace. */
        org?: string
      }
      rateLimit: components['schemas']['RateLimit']
      /** @description The models a turn may run on, Auto first. A caller without a subscription is offered neither Auto nor the models reserved for subscribers. */
      models: components['schemas']['SessionModel'][]
      /** @description How hard Auto works, its default level, and each level's labels. */
      auto: {
        default: string
        levels: {
          id: string
          label: string
          displayLabel: string
        }[]
      }
      /** @description The model a new chat runs on: the first of models that is not deprecated. */
      defaultModel: string
      /** @description The widgets a turn may offer the model. */
      widgets: string[]
      /** @description The value of each field a profile leaves out. A session without a subscription picks its defaultModel, as it offers no Auto. */
      profileDefaults: components['schemas']['Profile']
      composer: components['schemas']['Composer']
      presets: components['schemas']['Preset'][]
      voiceCatalog?: components['schemas']['VoiceCatalog']
      bunker?: components['schemas']['BunkerConfig']
      /** @description Optional behaviors this harness offers. A client acts on a feature only when it is true here. compaction is true while a chat whose prompt would outgrow its model's window is compacted rather than refused. manualCompaction is true while a turn of kind compact compacts a chat on request. compactLatest is true while such a turn summarizes the chat's latest exchange too when it sends compactLatest. research is true while this caller may send a turn with options.research, which only a subscriber may. partialThread is true while a client may send a device chat from its latest compaction marker on, as ThreadInput describes. imageOriginals is true while an image upload may send a separate original file alongside its model copy. documentVersions is true while a project document upload that names a documentId replaces that document. artifacts is true while /v1/artifacts/list and /v1/artifacts/get list and open the artifacts of the account's chats. artifactVersions is true while artifacts live apart from the chats that drew them, so /v1/artifacts/thread follows a chat's artifacts to their latest versions, and /v1/artifacts/get opens one by artifactId. threadSort is true while /v1/threads/list lists the chats in the order its sort names. keepPinned is true while /v1/threads/delete-all keeps the favorites its keepPinned or keep names. alwaysNotify is true while the profile keeps alwaysNotifyEnabled, for a signed-in caller. promptCacheSecret is true while the profile keeps promptCacheSecret, for a signed-in caller. writtenAnswers is true while /v1/threads/messages/answer takes written, what the user wrote in answer to a question that asks for it. connectors is true while this caller may connect servers, whose tools a stored chat's replies call. bunker and bunkerManagedKeys are true when this signed-in caller may send the bunker flag on stored turns. The harness manages both Bunker keys and handles deletion independently. voice is true while this harness has a voice harness beside it, which /v1/voice/session opens a spoken conversation with. voiceStored is true while this signed-in caller may open one in a chat the harness stores, by sending its content key. connectorCatalog is true while /v1/connectors/catalog lists the directory of connectors clients offer for discovery. voiceSpeakers is true while a spoken conversation whose client has the voice harness tell speakers apart keeps who said what in each question's spoken. githubConnector is true when the caller may connect GitHub at https://api.githubcopilot.com/mcp/ using the registered GitHub App. promptPresetReasoning is true while saved prompts keep thinkingEnabled and reasoningEffort overrides, which apply to a chat when selected. projectExport is true while /v1/export accepts format project with a projectId for a signed-in caller. projectDocumentMetadata enables metadataOnly on /v1/projects/get and individual reads at /v1/projects/documents/get. projectDocumentPromote is true while /v1/projects/documents/promote copies a chat attachment or artifact into a project's documents server-side. timers is true while a turn with options.timers offers set_timer and cancel_timer so web and browser extension clients can schedule follow-up wake-up turns locally. researchSteer is true while /v1/threads/steer accepts live steering updates for an active deep research run. bunkerSteer is true while /v1/threads/steer accepts live steering updates for an active Bunker run. */
      features: {
        [key: string]: boolean
      }
    }
    SessionModel: {
      id: string
      label: string
      shortLabel: string
      compactLabel: string
      icon: string
      description: string
      badges: {
        kind: components['schemas']['ModelBadgeKind']
        label: string
        tooltip: string
      }[]
      reasoning: {
        toggle: boolean
        effort: boolean
        defaultEnabled: boolean
      } | null
      deprecated: boolean
      /** @description The model reads images. Auto does: the router gives a turn that carries images to a model that reads them. */
      multimodal: boolean
      /** @description The entry that has the router choose a model for each turn. */
      auto?: boolean
    }
    /** @description The kind of a model's badge. A client shows no badge of a kind it does not know. */
    ModelBadgeKind: ('experimental' | 'deprecated') | string
    Preset: {
      id: string
      name: string
      description: string
      systemPrompt: string
      icon: string
      builtIn: boolean
    }
    /** @description What the composer takes. */
    Composer: {
      attachments: components['schemas']['FileGroup'][]
      projectDocuments: components['schemas']['FileGroup'][]
      pasteAsFileChars: number
      /** @description How long a client that sends dictation as one recording lets it run. */
      dictationMaxSeconds: number
      /** @description How long a client lets dictation run before it sends what it recorded to be transcribed and records on: it ends each recording at the first pause after this long. Short recordings transcribe in seconds, and one that fails loses no more than itself. */
      dictationSegmentSeconds: number
    }
    /** @description Files the composer takes by extension, and the largest each may be. */
    FileGroup: {
      accept: string[]
      maxBytes: number
      /** @description The longest side a client scales an image of the group down to before it uploads it, unless the group has imageMaxLongSide: then imageMaxSide bounds the image's shorter side, and imageMaxLongSide its longer. */
      imageMaxSide?: number
      /** @description With imageMaxSide, how far a client scales an image of the group down before it uploads it: by min(1, imageMaxSide / its shorter side, imageMaxLongSide / its longer side), keeping its proportions, each side rounded down and at least 1. An image that scale leaves as it is uploads as it is. The harness makes the copy models read of what is uploaded, which keeps a long screenshot's width so its text stays legible. */
      imageMaxLongSide?: number
      /** @description Files of this group can be worked on in a Bunker, so an oversized upload may point a subscriber to a dedicated Bunker. */
      bunker?: boolean
    }
    /** @description Limits and destination URL for the chat's Bunker, present when features.bunker is true. */
    BunkerConfig: {
      /** @description How long a non-research run may work before ending with RUN_TIMEOUT. */
      runTimeoutSeconds: number
      /** @description How long a single remote_bash command may run before being stopped. */
      commandTimeoutSeconds: number
      /** @description Maximum size in bytes of a file copied into the chat's Bunker. */
      maxFileBytes: number
      /** @description Maximum size in bytes of a file exported from the chat's Bunker. */
      maxExportBytes: number
      /** @description Where to point subscribers who need longer runs or larger files in a dedicated Bunker. */
      dedicatedUrl: string
    }
    /** @description A free key's daily request quota, or a subscriber's hourly token budgets. */
    RateLimit: {
      /** @description Null for a quota of no kind the harness names. */
      kind: components['schemas']['RateLimitKind'] | null
      maxRequests?: number
      remaining?: number
      /** @description The number of clock hours in the rolling token budget, independent of how soon usage leaves it. */
      windowHours?: number
      resetsAt?: components['schemas']['Timestamp']
      inputTokens?: components['schemas']['TokenBudget']
      outputTokens?: components['schemas']['TokenBudget']
    }
    /** @description The kind of a quota. A client shows no quota of a kind it does not know. */
    RateLimitKind: ('free_daily' | 'hourly') | string
    TokenBudget: {
      max: number
      used: number
      remaining: number
    }
    /**
     * @description The speech model and ordered voice choices for a spoken conversation.
     *     Send the model, selected voice id and speed in audio.output. Use the
     *     defaults if a saved choice no longer applies to this model. Without
     *     this catalog, omit audio.output and let the voice service choose.
     */
    VoiceCatalog: {
      model: string
      defaultVoice: string
      defaultSpeed: number
      minSpeed: number
      maxSpeed: number
      speedStep: number
      voices: {
        /** @description Unique within this model. */
        id: string
        name: string
        language: string
        style?: string
        gender?: string
      }[]
    }
    /** @description A voice session, until the voice harness has left it. */
    VoiceSession: {
      /** @description The credential of the session's client at the voice harness, which the client sends only inside its sealed channel. */
      ticket: string
      /** @description Names the session in the address its client connects to, as the session query parameter. It opens that connection and nothing else. */
      sessionId: string
      /**
       * Format: date-time
       * @description When the session is over unless the voice harness has taken up its ticket by then.
       */
      expiresAt: string
      /** @description The chat the session's replies are runs of. */
      threadId: components['schemas']['Identifier']
      /** @description The instance that holds the session, which requests about it and its runs name in X-Tinfoil-Harness-Instance. */
      instance: string
    }
    /** @description What a voice session's ticket is traded for. */
    VoiceCredential: {
      /** @description The Authorization header of the session's model calls. */
      authorization: string
      /** @description The other headers of those calls: the session's signed usage context. */
      headers: {
        [key: string]: string
      }
      /** @description The seconds the answer is good for. */
      expires_in: number
    }
    /** @description A piece of a spoken turn's reply, as a chat completions stream sends it, or the voice that what follows it is read with. The last event of a reply names why it finished, or the error that ended it. */
    VoiceReplyEvent:
      | {
          audio: {
            /** @description The voice the reply's model changed its own to, as the voice harness's session names one. */
            output: {
              model: string
              voice: string
              speed: number
            }
          }
        }
      | {
          choices: {
            delta: {
              content?: string
            }
            /** @enum {string} */
            finish_reason?: 'stop'
          }[]
        }
      | {
          error: {
            code: string
            message: string
          }
        }
    /** @description One user action on a chat, which its run carries out. */
    Turn: {
      /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
      key?: string
      /** @description With features.bunkerManagedKeys, offer the Bunker tools on this stored turn. Only a Bunker tool call starts the Bunker. */
      bunker?: boolean
      /**
       * Format: uuid
       * @description A nonce. A turn sent again with it is answered with the run it started.
       */
      clientRequestId: string
      threadId: components['schemas']['Identifier']
      /**
       * @description send when absent.
       *
       *     compact compacts the chat on request, as COMPACTION_START describes,
       *     and asks the model nothing: its run sends the compaction and ends.
       *     It is refused with NOTHING_TO_COMPACT when no message after the
       *     chat's latest compaction marker comes before its last question,
       *     or, when it sends compactLatest, when no reply comes after that
       *     marker. It is refused with RUN_IN_FLIGHT while the chat has a
       *     running reply. A retry after a compact turn failed compacts again.
       *     A client sends it only while the session's
       *     features.manualCompaction is true.
       * @enum {string}
       */
      kind?:
        | 'send'
        | 'edit'
        | 'regenerate'
        | 'continue'
        | 'retry'
        | 'retryToolCall'
        | 'ask'
        | 'compact'
      /** @description An ask that is never stored. */
      ephemeral?: boolean
      /** @description The chat is kept on the device, which sends it as thread. */
      local?: boolean
      thread?: components['schemas']['ThreadInput']
      profile?: components['schemas']['ProfileInput']
      /** @description The project a new stored chat is filed under, whose instructions and documents its replies read. It is read only from the turn that creates the chat: a chat that exists keeps its own project, which /v1/threads/update changes, and an ask reads the project of the chat it asks about. A turn with local that names a project is refused, as device chats are in no project. */
      projectId?: string | null
      presetId?: string | null
      /** @description A send without content, a quote or an attachment sends only the answers the user changed since their last question, and is refused when there are none. At most 1 MiB of UTF-8. */
      content?: string
      /** @description At most 1 MiB of UTF-8. */
      quote?: string
      /** @description The message an edit, regenerate, continue or retry acts on. */
      messageId?: string
      /** @description The widget call a retryToolCall regenerates. */
      toolCallId?: string
      attachments?: components['schemas']['SentAttachment'][]
      /** @description The widgets this client renders. */
      widgets?: string[]
      browser?: components['schemas']['BrowserAccess']
      /** @description A compact turn, or a retry that compacts again, summarizes the chat's latest exchange too, as COMPACTION_START describes. It is refused on any other kind. A client sends it only while the session's features.compactLatest is true, and when it shows a compaction marker at the end of a chat. */
      compactLatest?: boolean
      options?: components['schemas']['TurnOptions']
    }
    /**
     * @description Available only when features.browserTools is true, on local send turns
     *     without research. The client controls selected tabs and supplies a new
     *     executor identity and secret for each turn. The token is sent only in
     *     sealed bodies, never in prompts, events or persistent chat records.
     *     Browser actions run sequentially, as many as the turn's task takes
     *     within the run's time. A client carries on a task that outlasts it
     *     with a new turn. Only the first browser action of each model
     *     response runs: the harness drops the others, and sends no event for
     *     them. Each waits at
     *     most five minutes for its executor; a timeout ends the run with
     *     BROWSER_TIMEOUT and leaves later actions unexecuted. Clients cancel a run when they
     *     relinquish browser control, and stop local dispatch immediately.
     *     A response that shows the user questions with the questions widget,
     *     when the turn's widgets name it, ends the run once they are shown, and
     *     the harness drops a browser action the response calls after them, as
     *     it drops those after the first: the answers reach the model with the
     *     next send.
     */
    BrowserAccess: {
      /** Format: uuid */
      executorId: string
      token: string
    }
    /** @description Arguments validated against the model-facing browser tool schema. The executor additionally validates selected tabs, URL schemes, current references, and action permissions before dispatch. */
    BrowserAction: {
      /** @enum {string} */
      action:
        | 'tabs'
        | 'read'
        | 'text'
        | 'screenshot'
        | 'click'
        | 'hover'
        | 'fill'
        | 'type'
        | 'select'
        | 'press'
        | 'scroll'
        | 'navigate'
        | 'back'
        | 'forward'
        | 'open'
        | 'switch'
        | 'close'
        | 'wait'
      tabId?: number
      ref?: string
      /** @description Required for fill. An empty string explicitly clears the field. */
      text?: string
      url?: string
      /** @enum {string} */
      key?:
        | 'Enter'
        | 'Tab'
        | 'Escape'
        | 'ArrowDown'
        | 'ArrowUp'
        | 'ArrowLeft'
        | 'ArrowRight'
        | 'Backspace'
        | 'Space'
        | 'Home'
        | 'End'
      /** @enum {string} */
      direction?: 'up' | 'down'
      /** @description The fresh screenshot whose pixels a coordinate action uses. */
      screenshotId?: string
      x?: number
      y?: number
      interactive?: boolean
      diff?: boolean
      selector?: string
      maxTokens?: number
      depth?: number
      full?: boolean
      maxChars?: number
    }
    BrowserResult: {
      /** @description Page data or a structured action error. Limited to 64 KiB UTF-8. */
      text: string
      /** @description Optional base64 JPEG viewport, at most 4 million pixels. Read only by vision models. */
      image?: string
    }
    BrowserResultInput: {
      threadId: components['schemas']['Identifier']
      runId: string
      executorId: string
      token: string
      executionId: string
      result: components['schemas']['BrowserResult']
    }
    /**
     * @description A complete, validated browser operation ready for the selected executor.
     *     Only this event authorizes dispatch, never partial TOOL_CALL_ARGS.
     *     executionId identifies the operation across stream reconnections.
     *     Every replay is reconciled against the executor's local journal.
     */
    BrowserToolRequestEvent: {
      /**
       * @description discriminator enum property added by openapi-typescript
       * @enum {string}
       */
      type: 'BROWSER_TOOL_REQUEST'
      timestamp?: components['schemas']['Timestamp']
      /**
       * Format: date-time
       * @description The executor refuses dispatch after this deadline, including after a delayed review or stream replay.
       */
      expiresAt: string
      executionId: string
      toolCallId: string
      executorId: string
      operation: components['schemas']['BrowserAction']
    }
    TurnOptions: {
      model?: string
      autoIntelligence?: string
      reasoningEffort?: string
      timezone?: string
      locale?: string
      thinking?: boolean
      webSearch?: boolean
      piiCheck?: boolean
      /** @description Whether the turn's web searches and page reads are screened for prompt injection, over the profile's promptInjectionCheckEnabled. Screening that cannot run fails the search or read. Sent only while the session's features.promptInjectionCheck is true. */
      promptInjectionCheck?: boolean
      webFetchMaxChars?: number
      genUI?: boolean
      /**
       * @description The turn researches its question on the web at length before it
       *     answers with a report, for up to the exploration duration of the
       *     account's plan (15 minutes on Chat, 30 minutes on Pro, or 1 hour
       *     on Ultra) plus a report phase. A client sends it only on a stored
       *     chat while the session's features.research is true, and only on a
       *     send, edit, regenerate or retry; a local turn is refused with
       *     TOOL_UNAVAILABLE.
       *
       *     The run searches the web whatever the chat's web search setting,
       *     and is refused with TOOL_UNAVAILABLE when the settings turn web
       *     search off. A caller may start one research in a rolling hour,
       *     counted from its first web search; within that hour a new research
       *     is refused with RESEARCH_LIMIT_REACHED and the resetsAt when the
       *     next request may start.
       *     A research's first model turn may instead ask the user what it
       *     needs to know with the questions widget, when the turn's widgets
       *     name it, and the run then ends. That run does not count toward
       *     the limit. The research starts with the next send, which answers
       *     the questions without this option.
       *
       *     The turn's question is stored with research, so a client may show
       *     that it asked for deep research. An edit, regenerate or retry of
       *     such a question normally researches it again without this option.
       *     If a research run used its allowance but failed before delivering
       *     a report, retry writes the report from the saved results without
       *     running tools or using another research allowance. A continue
       *     goes on with the report without researching.
       *
       *     On a stored chat when the harness offers Bunkers, the research
       *     also archives retrieved search results, full pages, and
       *     web_download primary files read-only in the account's Tinfoil
       *     Bunker and may run web_download, research_subtopics, remote_bash,
       *     bunker_view_image (on multimodal models), bunker_publish_artifact,
       *     and bunker_export. While it researches, what the model writes
       *     between its tool calls streams as reasoning, beside its search,
       *     fetch, download, subtopic, steering, and Bunker steps. When the
       *     turn's widgets name render_artifact_preview, the model publishes
       *     its report in that widget as Markdown (via bunker_publish_artifact
       *     or directly), and the reply's text says what it found; otherwise
       *     only its report streams as the reply's text. The reply is committed
       *     with research, and later turns read it as its report alone.
       */
      research?: boolean
      /**
       * @description The turn offers the model the tools of the account's enabled,
       *     signed-in connectors. A client sends it only while the session's
       *     features.connectors is true, and only if it shows connector calls
       *     and answers their approvals with threads/approve: without it, no
       *     connector is called, so no call waits on an approval the client
       *     cannot show. It applies to a stored chat's send, edit, regenerate,
       *     continue or retry, and not to a research or browser turn.
       */
      connectors?: boolean
      /**
       * @description The turn offers set_timer and cancel_timer so the model can schedule
       *     or cancel a client-side wake-up turn on this chat. A client sends it
       *     only while the session's features.timers is true and only on
       *     surfaces that execute local timers (web and Chrome extension).
       *     Applies to non-free, non-research turns other than ask and compact.
       */
      timers?: boolean
      /** @description 256 random bits the client keeps, hex encoded, which scope the model enclaves' prompt cache to the client. Turns without one share a cache only within their chat. A signed-in client that reads the account's profile sends the profile's promptCacheSecret, which the account's other clients send too. */
      cacheSecret?: string
    }
    /** @description An upload's attachment as a turn sends it back, or the id alone of one the chat already holds. */
    SentAttachment: {
      id: components['schemas']['Identifier']
      kind?: components['schemas']['AttachmentKind']
      fileName?: string
      mimeType?: string
      size?: number
      thumbnail?: string
      textContent?: string
      description?: string
      pages?: components['schemas']['DocumentPage'][]
      base64?: string
      original?: components['schemas']['OriginalFile']
    }
    FollowInput: {
      /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
      key?: string
      threadId: components['schemas']['Identifier']
      runId: string
    }
    /** @description A run, or a turn queued behind one, of a chat. */
    RunRequest: {
      /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
      key?: string
      threadId: components['schemas']['Identifier']
      runId?: string
      queueId?: string
    }
    /** @description A run, or a turn queued behind one, whose end its caller asks to be notified of. */
    NotifyInput: {
      /** @description The account's content key, base64. Absent for device chats. */
      key?: string
      threadId: components['schemas']['Identifier']
      /** @description The run, or the queueId of a turn still queued. */
      runId: string
      /** @description An opaque value the client chose, which the notification carries. The client keeps which chat it stands for on its own device. */
      tag: string
      /** @description The push token the device that asks registered with the control plane, which alone is notified. Without it, every device the caller registered is. */
      device?: string
    }
    /** @description One event of a run. */
    HarnessEvent:
      | components['schemas']['RunStartedEvent']
      | components['schemas']['MessagesSnapshotEvent']
      | components['schemas']['StateSnapshotEvent']
      | components['schemas']['StateDeltaEvent']
      | components['schemas']['TextMessageChunkEvent']
      | components['schemas']['ReasoningMessageChunkEvent']
      | components['schemas']['ReasoningSummaryEvent']
      | components['schemas']['ToolCallStartEvent']
      | components['schemas']['ToolCallArgsEvent']
      | components['schemas']['ToolCallEndEvent']
      | components['schemas']['ToolCallResultEvent']
      | components['schemas']['BrowserToolRequestEvent']
      | components['schemas']['ActivitySnapshotEvent']
      | components['schemas']['ActivityDeltaEvent']
      | components['schemas']['CompactionStartEvent']
      | components['schemas']['CompactionEndEvent']
      | components['schemas']['RunFinishedEvent']
      | components['schemas']['RunErrorEvent']
    /** @description Opens a run. A continuation names the reply it streams into. */
    RunStartedEvent: {
      /**
       * @description discriminator enum property added by openapi-typescript
       * @enum {string}
       */
      type: 'RUN_STARTED'
      timestamp?: components['schemas']['Timestamp']
      threadId: string
      runId: string
      /** @description The instance holding the run, which requests about the run send as X-Tinfoil-Harness-Instance. */
      instance: string
      messageId?: string
    }
    /** @description The chat's latest messages as the run begins. */
    MessagesSnapshotEvent: {
      /**
       * @description discriminator enum property added by openapi-typescript
       * @enum {string}
       */
      type: 'MESSAGES_SNAPSHOT'
      timestamp?: components['schemas']['Timestamp']
      messages: components['schemas']['MessageView'][]
      hasOlder: boolean
    }
    StateSnapshotEvent: {
      /**
       * @description discriminator enum property added by openapi-typescript
       * @enum {string}
       */
      type: 'STATE_SNAPSHOT'
      timestamp?: components['schemas']['Timestamp']
      /** @description The run's chat, its queue, and the caller's quota. */
      snapshot: {
        thread: components['schemas']['ThreadSummary']
        queue: components['schemas']['QueueItem'][]
        rateLimit: components['schemas']['RateLimit']
      }
    }
    /** @description Changes to the run's state. One that names a run is about a turn queued behind the running reply. The running reply's queue changes one turn at a time, each named by its queueId; only a turn's add carries its text. A client applies a change to a turn it does not list as nothing. */
    StateDeltaEvent: {
      /**
       * @description discriminator enum property added by openapi-typescript
       * @enum {string}
       */
      type: 'STATE_DELTA'
      timestamp?: components['schemas']['Timestamp']
      threadId?: string
      runId?: string
      delta: components['schemas']['StatePatch'][]
    }
    StatePatch:
      | {
          /** @constant */
          op: 'add'
          /** @constant */
          path: '/queue/-'
          value: components['schemas']['QueueItem']
        }
      | {
          /** @constant */
          op: 'replace'
          /** @constant */
          path: '/queue'
          value: components['schemas']['QueueItem'][]
        }
      | {
          /** @constant */
          op: 'replace'
          /** @constant */
          path: '/thread/title'
          value: string
        }
      | {
          /** @constant */
          op: 'replace'
          /** @constant */
          path: '/thread/titleState'
          value: components['schemas']['TitleState']
        }
      | {
          /** @constant */
          op: 'move'
          /** @description /queue/ and the turn's queueId. */
          from: string
          /** @constant */
          path: '/queue/0'
        }
      | {
          /** @constant */
          op: 'remove'
          /** @description /queue/ and the turn's queueId. */
          path: string
        }
    /** @description A turn waiting behind its chat's running reply. A run that ends lists the turn starting after it until that turn's run starts. */
    QueueItem: {
      queueId: string
      kind: string
      content: string | null
      quote: string | null
      attachments: {
        id?: string
        kind?: components['schemas']['AttachmentKind']
        fileName?: string
        mimeType?: string
        size?: number
        thumbnail?: string
      }[]
      createdAt: components['schemas']['Timestamp']
    }
    TextMessageChunkEvent: {
      /**
       * @description discriminator enum property added by openapi-typescript
       * @enum {string}
       */
      type: 'TEXT_MESSAGE_CHUNK'
      timestamp?: components['schemas']['Timestamp']
      messageId: string
      /** @constant */
      role: 'assistant'
      delta: string
    }
    /** @description Reasoning streamed into a reply. Its messageId is the reply's with "-reasoning" after it. */
    ReasoningMessageChunkEvent: {
      /**
       * @description discriminator enum property added by openapi-typescript
       * @enum {string}
       */
      type: 'REASONING_MESSAGE_CHUNK'
      timestamp?: components['schemas']['Timestamp']
      messageId: string
      delta: string
    }
    /** @description A short summary of a reasoning block while it goes on. It is not stored with the chat. */
    ReasoningSummaryEvent: {
      /**
       * @description discriminator enum property added by openapi-typescript
       * @enum {string}
       */
      type: 'REASONING_SUMMARY'
      timestamp?: components['schemas']['Timestamp']
      messageId: string
      blockId: string
      content: string
    }
    ToolCallStartEvent: {
      /**
       * @description discriminator enum property added by openapi-typescript
       * @enum {string}
       */
      type: 'TOOL_CALL_START'
      timestamp?: components['schemas']['Timestamp']
      toolCallId: string
      toolCallName: string
      parentMessageId?: string
    }
    ToolCallArgsEvent: {
      /**
       * @description discriminator enum property added by openapi-typescript
       * @enum {string}
       */
      type: 'TOOL_CALL_ARGS'
      timestamp?: components['schemas']['Timestamp']
      toolCallId: string
      delta: string
    }
    ToolCallEndEvent: {
      /**
       * @description discriminator enum property added by openapi-typescript
       * @enum {string}
       */
      type: 'TOOL_CALL_END'
      timestamp?: components['schemas']['Timestamp']
      toolCallId: string
    }
    ToolCallResultEvent: {
      /**
       * @description discriminator enum property added by openapi-typescript
       * @enum {string}
       */
      type: 'TOOL_CALL_RESULT'
      timestamp?: components['schemas']['Timestamp']
      messageId: string
      toolCallId: string
      /** @constant */
      role: 'tool'
      content: components['schemas']['Json']
      metadata?: components['schemas']['JsonObject']
      display?: components['schemas']['ToolDisplay']
    }
    /** @description Opens a tool's output while it runs. Its messageId is the call's id with "act_" before it. */
    ActivitySnapshotEvent: {
      /**
       * @description discriminator enum property added by openapi-typescript
       * @enum {string}
       */
      type: 'ACTIVITY_SNAPSHOT'
      timestamp?: components['schemas']['Timestamp']
      messageId: string
      /** @constant */
      activityType: 'TOOL'
      content: components['schemas']['ToolActivity']
      display?: components['schemas']['ToolDisplay']
    }
    ActivityDeltaEvent: {
      /**
       * @description discriminator enum property added by openapi-typescript
       * @enum {string}
       */
      type: 'ACTIVITY_DELTA'
      timestamp?: components['schemas']['Timestamp']
      messageId: string
      /** @constant */
      activityType: 'TOOL'
      patch: components['schemas']['ActivityPatch'][]
      display?: components['schemas']['ToolDisplay']
    }
    /** @description A tool's output as it runs, its progress and the lines it printed. */
    ToolActivity: {
      toolCallId: string
      tool: string
      progress: number
      output: components['schemas']['Json'][]
    }
    ActivityPatch:
      | {
          /** @constant */
          op: 'replace'
          /** @constant */
          path: '/progress'
          value: number
        }
      | {
          /** @constant */
          op: 'add'
          /** @constant */
          path: '/output/-'
          value: string
        }
    /**
     * @description Opens a compaction marker while its summary is written. A turn whose
     *     prompt would not fit the share of the model's window a prompt may
     *     fill summarizes the messages from the chat's latest marker on into a
     *     new marker, except the latest exchanges before its question, which
     *     the model goes on reading as they were. The marker sits before the
     *     first question it keeps, or else before the turn's question. A run
     *     compacts at most once, before its first model turn or between two of
     *     them. A compact turn compacts its chat the same way, taking the chat's
     *     last question and what follows it for the turn's question. One with
     *     compactLatest instead summarizes every message from the chat's latest
     *     marker on up to its last reply, and its marker sits after that reply:
     *     before a question without a reply, or else at the end of the chat.
     *     beforeMessageId names a message of the run's MESSAGES_SNAPSHOT, or
     *     is empty for a marker at the end of the chat. A client shows the
     *     marker before that message, or after the chat's last message, and
     *     the messages before it as ones the model no longer reads.
     */
    CompactionStartEvent: {
      /**
       * @description discriminator enum property added by openapi-typescript
       * @enum {string}
       */
      type: 'COMPACTION_START'
      timestamp?: components['schemas']['Timestamp']
      messageId: string
      beforeMessageId: string
    }
    /** @description Closes a compaction marker, which sits where beforeMessageId places it, as COMPACTION_START placed it. A completed one carries the marker, which the chat keeps even if the reply then fails, and is followed by a STATE_SNAPSHOT with the context the turn's prompt now fills. A client removes a failed one, after which the run ends with COMPACTION_FAILED. */
    CompactionEndEvent: {
      /**
       * @description discriminator enum property added by openapi-typescript
       * @enum {string}
       */
      type: 'COMPACTION_END'
      timestamp?: components['schemas']['Timestamp']
      messageId: string
      beforeMessageId: string
      /** @description A client treats an outcome it does not know as failed. */
      outcome: ('completed' | 'failed') | string
      marker?: components['schemas']['MessageView']
    }
    RunFinishedEvent: {
      /**
       * @description discriminator enum property added by openapi-typescript
       * @enum {string}
       */
      type: 'RUN_FINISHED'
      timestamp?: components['schemas']['Timestamp']
      threadId: string
      runId: string
      metadata: components['schemas']['RunMetadata']
    }
    /** @description Ends a run that failed, with the members of ErrorBody. One a stream ends with after its run was lost names neither the chat nor the run. EMPTY_REPLY can follow searches, internal lookups and rejected calls if the model gives no answer beyond progress updates. A widget, a delivered file or a completed user action can answer on its own. */
    RunErrorEvent: {
      /**
       * @description discriminator enum property added by openapi-typescript
       * @enum {string}
       */
      type: 'RUN_ERROR'
      timestamp?: components['schemas']['Timestamp']
      threadId?: string
      runId?: string
      code: components['schemas']['ErrorCode']
      message: string
      display?: components['schemas']['ErrorDisplay']
      action: components['schemas']['ErrorAction']
      /** @description As on a refusal, free_chat identifies a free plan restriction, and bunker identifies a RUN_TIMEOUT or MAX_TURNS on a non-research run that used the chat's Bunker. */
      kind?: string
      retryAfter?: number
      resetsAt?: components['schemas']['Timestamp']
      status?: number
      keyId?: string
      upstreamCode?: string
      rateLimit?: components['schemas']['RateLimit']
      metadata?: components['schemas']['RunMetadata']
    }
    /** @description What a run's last event reports. A device chat's run returns the whole chat, or the chat from the compaction marker its client sent it from, as ThreadInput describes. */
    RunMetadata: {
      messages?: components['schemas']['CommittedReply'][]
      thread?: components['schemas']['ThreadRecord']
      usage?: {
        prompt_tokens: number
        completion_tokens: number
        total_tokens: number
      }
      rateLimit?: components['schemas']['RateLimit']
      cancelled?: boolean
      /** @description The model filled the room its window left the run's reply, which ended it there. The reply is committed interrupted, so a continue turn goes on from where it stopped; a client may say why it stopped while it shows the run's end. */
      truncated?: boolean
    }
    /** @description What a run commits to a reply beyond its streamed content. */
    CommittedReply: {
      id: string
      model?: string
      modelDisplayName?: string
      usage?: components['schemas']['MessageUsage']
      isError?: boolean
      isInterrupted?: boolean
      annotations?: components['schemas']['Annotation'][]
      research?: components['schemas']['Research']
      /** @description The files the reply's calls gave the user, as bunker_export calls do, as the reply's view lists them. Absent when there are none. */
      attachments?: components['schemas']['AttachmentView'][]
    }
    /** @description How a chat came by its title. A client shows the title of a state it does not know as it is. */
    TitleState: ('placeholder' | 'generated' | 'manual') | string
    /** @description What the chat's last prompt filled of the share of the model's window a prompt may fill. A prompt over that share compacts the chat, after which a run reports what its prompt fills then. */
    ContextUsage: {
      usedTokens: number
      limitTokens: number
      percentage: number
    }
    /** @description A chat as a list shows it. */
    ThreadSummary: {
      id: string
      title: string
      titleState: components['schemas']['TitleState']
      createdAt: string | null
      updatedAt: string | null
      /** @description When the chat's latest message was written. */
      activityAt: string
      projectId: string | null
      model: string
      webSearchEnabled: boolean
      reasoningEffort?: string
      thinkingEnabled?: boolean
      pinned: boolean
      /** @description How much of the model's window the chat's last prompt filled. */
      contextUsage: {
        usedTokens: number
        limitTokens: number
        percentage: number
      } | null
      /** @description A hint that a reply may be streaming, until the run's deadline. It never locks the chat. */
      activeRun: {
        runId: string
        expiresAt: components['schemas']['Timestamp']
        /** @description The instance holding the run, which a client following or cancelling it after a reload sends as X-Tinfoil-Harness-Instance. */
        instance: string
      } | null
      messageCount: number
      /** @description The safeguards flagged the chat, which takes no more turns. */
      flagged?: boolean
    }
    /** @description A chat shown from its latest messages back. */
    ThreadWindow: {
      id: string
      title: string
      titleState: components['schemas']['TitleState']
      createdAt: string | null
      updatedAt: string | null
      /** @description When the chat's latest message was written. */
      activityAt: string
      projectId: string | null
      model: string
      webSearchEnabled: boolean
      reasoningEffort?: string
      thinkingEnabled?: boolean
      pinned: boolean
      /** @description How much of the model's window the chat's last prompt filled. */
      contextUsage: {
        usedTokens: number
        limitTokens: number
        percentage: number
      } | null
      /** @description A hint that a reply may be streaming, until the run's deadline. It never locks the chat. */
      activeRun: {
        runId: string
        expiresAt: components['schemas']['Timestamp']
        /** @description The instance holding the run, which a client following or cancelling it after a reload sends as X-Tinfoil-Harness-Instance. */
        instance: string
      } | null
      messageCount: number
      /** @description The safeguards flagged the chat, which takes no more turns. */
      flagged?: boolean
      revision: string
      presetId: string | null
      messages: components['schemas']['MessageView'][]
      hasOlder: boolean
    }
    /** @description A message as a client shows it, a question's text or a reply's timeline, with its attachments' metadata. A reply may have attachments too, the files its bunker_export calls gave the user. */
    MessageView: {
      id: string
      role: components['schemas']['Role']
      createdAt: string
      /** @description A question's text, or a compaction marker's summary. */
      content?: string
      /** @description A reply's steps. */
      timeline?: components['schemas']['Block'][]
      quote?: string
      model?: string
      modelDisplayName?: string
      isError?: boolean
      isInterrupted?: boolean
      usage?: components['schemas']['MessageUsage']
      annotations?: components['schemas']['Annotation'][]
      attachments?: components['schemas']['AttachmentView'][]
      /** @description A question's answers to questions widgets, as it sent them to the model. */
      answers?: components['schemas']['WidgetAnswers'][]
      compaction?: components['schemas']['Compaction']
      research?: components['schemas']['Research']
      /** @description Set on a question a voice session heard while it told speakers apart: the question's words part by part with who said each, no two parts in a row by the same speaker. The parts' texts, a blank line between them, are the content. A client may show each speaker's parts apart; one that does not shows the content. */
      spoken?: components['schemas']['SpokenPart'][]
    }
    /** @description Words of a spoken question that one speaker said. */
    SpokenPart: {
      /** @description The speaker's number, from 1 in the order the voice session first heard the voices. The numbers start again with each voice session. Absent for a speaker the session could not tell or its client named. */
      speaker?: number
      /** @description The name of a speaker the voice session's client named. */
      name?: string
      text: string
      /** @description Set for words the voice session took as not said to the assistant, as talk between the people in the room is. A client may show them apart from the words it answered, dimmed for instance. Absent otherwise. */
      overheard?: boolean
    }
    /**
     * @description Set on a question that asks for deep research, and on a reply that
     *     researched its question, as TurnOptions.research describes. A
     *     client may show that such a question asked for deep research. Such a
     *     reply's timeline holds the research's reasoning and its web_search,
     *     web_fetch, web_download, research_subtopics, research_steer, and
     *     Bunker calls, then either the render_artifact_preview call that holds
     *     the report and the text that says what it found, or the report as its
     *     text. A client may show the research's steps apart from the report. The
     *     model reads the reply back as its report alone.
     */
    Research: {
      /** @description The version of the instructions it researched under. */
      version: number
    }
    /**
     * @description What a compaction marker records of its summary. A compaction marker
     *     is a message of role compaction whose content summarizes every message
     *     before it, which the model reads in their place. It sits directly
     *     before a question, or, after a compact turn with compactLatest, at
     *     the end of the chat until the next question. A client shows the
     *     messages before a chat's latest marker as ones the model no longer
     *     reads, and the marker as a step the user can open to read the
     *     summary. The marker is not one
     *     of the chat's messages: messageCount leaves it out, and a client offers
     *     no action on it.
     */
    Compaction: {
      /** @description How many messages the summary covers, those an earlier marker covered included, whether or not a device sent the harness the messages before that marker. */
      messages: number
      /** @description When the summary was started, in epoch milliseconds. */
      startedAt: number
      /** @description When the summary was written, in epoch milliseconds. */
      endedAt: number
      /** @description The model that wrote the summary. */
      model: string
      /** @description The version of the instructions it was written under. */
      version: number
    }
    /** @description What the user had answered of one questions widget when they sent a question, with the questions' text, so it reads the same however the widget changes later. */
    WidgetAnswers: {
      toolCallId: string
      title?: string
      questions: components['schemas']['AnsweredQuestion'][]
    }
    AnsweredQuestion: {
      id: string
      prompt: string
      /** @description False for a question left unanswered. An answered question may have nothing selected, as a checklist with nothing ticked. */
      answered: boolean
      selected: components['schemas']['QuestionOption'][]
      /** @description What the user wrote in answer, where they wrote something. */
      written?: string
    }
    QuestionOption: {
      id: string
      label: string
    }
    /** @description Who wrote a message, or compaction for a compaction marker. A client leaves out a message whose role it does not know. */
    Role: ('user' | 'assistant' | 'compaction') | string
    MessageUsage: {
      promptTokens: number
      completionTokens: number
    }
    /** @description One step of a reply, text, reasoning, or a tool call. What a tool returned is kept as it came. A remote_bash call's arguments are RemoteBashArguments and its result RemoteBashResult, a bunker_export call's BunkerExportArguments and BunkerExportResult, a bunker_view_image call's BunkerViewImageArguments and BunkerViewImageResult, and a bunker_publish_artifact call's BunkerPublishArtifactArguments and BunkerPublishArtifactResult; any that did not run has a BunkerToolFailure as its result. A Bunker call's metadata is BunkerCallMetadata. */
    Block: {
      id: string
      /** @description A client leaves out a block of a type it does not know. */
      type: ('content' | 'thinking' | 'tool_call') | string
      content?: string
      toolCallId?: string
      name?: string
      arguments?: string
      complete?: boolean
      result?: components['schemas']['Json']
      metadata?: components['schemas']['Json']
      progress?: components['schemas']['Json'][]
      activity?: components['schemas']['Json']
      display?: components['schemas']['ToolDisplay']
      /** @description Epoch milliseconds. */
      startedAt?: number
      /** @description Epoch milliseconds. */
      endedAt?: number
      /** @description How long a reasoning step thought, in seconds. */
      duration?: number
      /** @description Of a questions widget's call, the ids of the options the user picked, by question id. A question absent from it and from written is unanswered. */
      answers?: {
        [key: string]: string[]
      }
      /** @description Of a questions widget's call, what the user wrote in answer to the questions whose freeText argument is true, by question id. */
      written?: {
        [key: string]: string
      }
      /** @description The widget's current declaration refuses the call's arguments, so the client offers to regenerate them. */
      invalidArguments?: boolean
    }
    /** @description Outcome of prompt-injection screening for a search or fetched page. A client ignores a value it does not know. */
    PromptInjectionStatus:
      ('passed' | 'blocked' | 'unavailable' | 'disabled') | string
    /** @description Summary of prompt-injection screening for a web search or page fetch. */
    PromptInjectionDisplay: {
      status: components['schemas']['PromptInjectionStatus']
      passed?: number
      blocked?: number
    }
    /** @description A fetched URL that did not succeed, with its prompt-injection screening status when screening rejected or could not check it. */
    FailedDisplayURL: {
      url: string
      injectionCheck?: components['schemas']['PromptInjectionStatus']
    }
    /** @description What a web search, page fetch, file download or call to a connector's tool shows, kept current while it runs. An ACTIVITY_DELTA's display replaces the call's. */
    ToolDisplay: {
      query?: string
      url?: string
      status: components['schemas']['ToolStatus']
      sources: {
        url: string
        title: string
        snippet?: string
        injectionCheck?: components['schemas']['PromptInjectionStatus']
      }[]
      failed?: components['schemas']['FailedDisplayURL'][]
      promptInjection?: components['schemas']['PromptInjectionDisplay']
      connector?: components['schemas']['ConnectorCall']
    }
    /** @description The connector a call reached, the tool's name on its server, and the user's approval when the call needs one. */
    ConnectorCall: {
      id: string
      name: string
      url: string
      tool: string
      title?: string
      approval?: components['schemas']['ToolApproval']
    }
    /** @description The user's answer to a call that needs it. A pending approval names the id threads/approve answers it under and when it expires; the call waits until then. */
    ToolApproval: {
      id?: string
      status: components['schemas']['ToolApprovalStatus']
      expiresAt?: components['schemas']['Timestamp']
    }
    /** @description Where the user's answer to a call stands. A client shows a status it does not know as declined. */
    ToolApprovalStatus:
      ('pending' | 'approved' | 'declined' | 'expired') | string
    /** @description What a connector's tool may do in a chat. A reply reads it as each call is made. When a server offers a reply a tool its connector does not list, the reply lists the tool as ask. A tool allowed while its server said it only reads becomes ask once the server no longer says so. A client shows a permission it does not know as ask. */
    ToolPermission: ('allow' | 'ask' | 'off') | string
    /** @description Whether a connector's tools can be called, or the user must sign in first. A client shows a status it does not know as signedOut. */
    ConnectorStatus: ('connected' | 'signedOut') | string
    /** @description A remote MCP server listed in the harness's connector directory. */
    ConnectorCatalogEntry: {
      id: string
      name: string
      url: string
      vendor: string
      website: string
      description: string
      categories: string[]
    }
    /** @description A server the account connected, without anything it signs in with, which never leaves the enclave. */
    Connector: {
      id: string
      name: string
      url: string
      /** @description Whether chats call its tools. */
      enabled: boolean
      status: components['schemas']['ConnectorStatus']
      /** @description Whether the server asks the user to sign in. */
      signIn: boolean
      createdAt: string
      updatedAt: string
      tools: {
        name: string
        title?: string
        description?: string
        /** @description The server says the tool changes nothing. */
        readOnly?: boolean
        permission: components['schemas']['ToolPermission']
      }[]
    }
    ApprovalInput: {
      /** @description The account's content key, base64. */
      key?: string
      threadId: components['schemas']['Identifier']
      runId: string
      approvalId: string
      approved: boolean
    }
    SteerInput: {
      /** @description The account's content key, base64. */
      key?: string
      threadId: components['schemas']['Identifier']
      runId: string
      /** Format: uuid */
      clientRequestId: string
      content: string
    }
    /** @description Where a web search or page fetch stands. A client shows a status it does not know as completed. */
    ToolStatus: ('running' | 'completed' | 'failed') | string
    /** @description A reply's citation of a page. */
    Annotation: {
      /** @constant */
      type: 'url_citation'
      url_citation?: {
        url: string
        title: string
        start_index: number
        end_index: number
      }
    }
    /** @description What an attachment holds. A client shows an attachment of a kind it does not know as a file. */
    AttachmentKind: ('image' | 'document' | 'audio') | string
    /** @description An attachment's metadata, thumbnail and any text it holds inline. */
    AttachmentView: {
      id: string
      kind: components['schemas']['AttachmentKind']
      fileName: string
      mimeType: string
      size?: number
      thumbnail?: string
      textContent?: string
      description?: string
      /** @description Whether the file is kept as it was uploaded, which /v1/attachments/get returns with original. Absent for an attachment stored before files were kept. */
      hasOriginal?: boolean
      /** @description Download name when the original differs from the preview. */
      originalFileName?: string
      /** @description Download type when the original differs from the preview. */
      originalMimeType?: string
    }
    /** @description An attachment as an upload returns it and a device chat keeps it. */
    Attachment: {
      id: string
      kind: components['schemas']['AttachmentKind']
      fileName: string
      mimeType: string
      size?: number
      thumbnail?: string
      textContent?: string
      description?: string
      pages?: components['schemas']['DocumentPage'][]
      /** @description The copy of an image models read. */
      base64?: string
      /** @description An imported attachment's original, only in an import's lines. A client keeps it apart from the chat. */
      originalBase64?: string
      original?: components['schemas']['OriginalFile']
    }
    /** @description Where an upload kept the file as it was uploaded. A turn sends it back as the upload returned it. */
    OriginalFile: {
      id: string
      encryptionKey: string
      storageThreadId: string
      fileName?: string
      mimeType?: string
    }
    DocumentPage: {
      image: string
      is_scanned: boolean
      page: number
      text: string
    }
    /**
     * @description A whole chat, as a device keeps it. A device chat's run returns it, and
     *     the next turn sends it back as thread. A client keeps every member,
     *     including members this document does not list, and sends them back
     *     unchanged.
     */
    ThreadRecord: {
      id: string
      title: string
      titleState: components['schemas']['TitleState']
      createdAt?: string
      updatedAt?: string
      model: string
      projectId?: string | null
      presetId: string | null
      pinned: boolean
      webSearchEnabled: boolean
      reasoningEffort?: string
      thinkingEnabled?: boolean
      messages: components['schemas']['MessageRecord'][]
      lastRequestId?: string
      /** @description What the last request's turn did, which a retry repeats. A compaction is recorded only when it failed. */
      lastRequestKind?: string
      /** @description A hint that a reply may be streaming, until the run's deadline. It never locks the chat. */
      activeRun?: {
        runId: string
        expiresAt: components['schemas']['Timestamp']
        /** @description The instance holding the run, which a client following or cancelling it after a reload sends as X-Tinfoil-Harness-Instance. */
        instance: string
      } | null
      contextUsage?: components['schemas']['ContextUsage']
      flagged?: boolean
      /** @description How many leading messages an ask's chat holds as context without showing them. */
      harnessHiddenCount?: number
      /** @description The format the harness wrote the record in. */
      recordVersion: number
    }
    MessageRecord: {
      id: string
      role: components['schemas']['Role']
      createdAt: string
      content: string
      quote?: string
      model?: string
      modelDisplayName?: string
      timeline?: components['schemas']['Block'][]
      attachments?: components['schemas']['Attachment'][]
      annotations?: components['schemas']['Annotation'][]
      usage?: components['schemas']['MessageUsage']
      isError?: boolean
      isInterrupted?: boolean
      answers?: components['schemas']['WidgetAnswers'][]
      compaction?: components['schemas']['Compaction']
      research?: components['schemas']['Research']
      spoken?: components['schemas']['SpokenPart'][]
    }
    /**
     * @description A device chat as its client sends it: a ThreadRecord the harness
     *     returned, sent back whole, or a record without a recordVersion that an
     *     older client kept or a client made for a new chat. The harness refuses
     *     a ThreadRecord with a member its version does not have.
     *
     *     While the session's features.partialThread is true, a client may send
     *     a ThreadRecord from its latest compaction marker on, leaving out the
     *     messages before that marker, which its summary covers. It may do so
     *     in a turn, in a change of the chat's settings, in an answer to a
     *     questions widget and in a request to read a message aloud, unless the
     *     request names a message, a tool call or an attachment among the
     *     messages left out, which sends the record whole. A turn also sends
     *     the record whole unless a question after the marker comes before the
     *     one it answers: the harness reads the exchange before the question a
     *     turn answers, which the marker otherwise covers. The harness reads
     *     the chat as it reads the whole record, except that a question sends
     *     no answers to a questions widget among the messages left out. What it
     *     returns of the chat starts at that marker too, a run's thread and
     *     window among them, and its messageCount counts the messages sent: the
     *     client keeps the messages it left out before the messages returned.
     *     Every other request sends the record whole.
     */
    ThreadInput: {
      /** @description The version of the ThreadRecord the harness returned. Absent from a record an older client kept or a client made. */
      recordVersion?: number
      /** @description Read cut to its first 256 characters. */
      title?: string
      titleState?: string
      model?: string
      lastRequestId?: string
      pinned?: boolean
      webSearchEnabled?: boolean
      presetId?: string | null
      messages?: ({
        id?: components['schemas']['Identifier']
        role: components['schemas']['Role']
        content?: string | null
        attachments?: unknown[]
        timeline?: unknown[]
      } & {
        [key: string]: unknown
      })[]
    } & {
      [key: string]: unknown
    }
    MessageRequest: {
      /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
      key?: string
      local?: boolean
      thread?: components['schemas']['ThreadInput']
      profile?: components['schemas']['ProfileInput']
      threadId: components['schemas']['Identifier']
      messageId: components['schemas']['Identifier']
      content?: string
    }
    DeviceThreadReply: {
      thread: components['schemas']['ThreadRecord']
    }
    /** @description An opened share, whose attachments name the key that reads each blob. A share holds the conversation without its compaction markers. */
    SharedThread: {
      title: string
      createdAt: string | null
      messages: {
        id: string
        role: components['schemas']['Role']
        createdAt: string
        /** @description A question's text. */
        content?: string
        /** @description A reply's steps. */
        timeline?: components['schemas']['Block'][]
        quote?: string
        model?: string
        modelDisplayName?: string
        isError?: boolean
        isInterrupted?: boolean
        usage?: components['schemas']['MessageUsage']
        annotations?: components['schemas']['Annotation'][]
        answers?: components['schemas']['WidgetAnswers'][]
        attachments?: {
          id: string
          kind: components['schemas']['AttachmentKind']
          fileName: string
          mimeType: string
          size?: number
          thumbnail?: string
          textContent?: string
          description?: string
          attKey: string | null
          hasOriginal?: boolean
          originalFileName?: string
          originalMimeType?: string
          /** @description The file as it was uploaded, which /v1/attachments/get-public returns with original. */
          original?: {
            id: string
            attKey: string
          }
        }[]
      }[]
    }
    /** @description An attachment of a stored chat, or one a share names by the key its link carries. */
    AttachmentRequest: {
      type?: string
      /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
      key?: string
      id: components['schemas']['Identifier']
      threadId?: components['schemas']['Identifier']
      attKey?: string
      kind?: components['schemas']['AttachmentKind']
      fileName?: string
      mimeType?: string
      textContent?: string
      pages?: components['schemas']['DocumentPage'][]
      /** @description Asks for the file as it was uploaded: of the attachment a stored chat names by id, or, for a share, the original that id and attKey name. */
      original?: boolean
    }
    /** @description The public arguments of a shared remote_bash, bunker_export, bunker_view_image, or bunker_publish_artifact step. */
    BunkerSharedArguments: {
      summary: string
    }
    BunkerVerification: {
      configDigest: string
      release: string
      /** Format: date-time */
      verifiedAt: string
    }
    /** @description The arguments of a remote_bash call, which a reply offered the Bunker makes to run a command in the chat's directory in the Bunker. A client shows the call as a step that reads summary, running until the call's result and then done, or failed when the result is a BunkerToolFailure. A command that exits with a code other than 0 ran, and is done. A client may show the script and its output to the chat's owner, and never renders them in a shared chat. */
    RemoteBashArguments: {
      /** @description The bash script the command runs. */
      script: string
      /** @description Chat uploads requested read-only for this command under /workspace/uploads. The .files.jsonl catalog lists available filenames and extracted text copies. */
      chatFiles?: string[]
      /** @description Project files requested read-only for this command under /workspace/project. The .files.jsonl catalog lists available filenames and extracted text copies. */
      projectFiles?: string[]
      /** @description What the command does, in a few plain words for the user. */
      summary: string
    }
    /** @description The result of a remote_bash call that ran, as the model reads it. */
    RemoteBashResult: {
      exitCode: number
      stdout: string
      stderr: string
      /** @description Part of stdout or stderr was cut. */
      truncated: boolean
      /** @description The names of the chat's files the run could not copy into the chat's directory: one that could not be read from storage, one too large to copy, or one whose name holds a different file. Present once, on the first result after the run tried to copy them. */
      notCopied?: string[]
    }
    /** @description The metadata of a remote_bash, bunker_export, bunker_view_image, or bunker_publish_artifact call's TOOL_CALL_RESULT, kept as the block's metadata, which the model never reads. bunker is present once the call's run reached a Bunker it verified: configDigest is the lowercase hex SHA-256 of the Bunker's whole configuration, which the harness verified as a sandbox release's and its attestation proved, release the tag of that sandbox release, and verifiedAt when the run's connection verified it. An export's also carries its attachment, as BunkerExportResult describes. */
    BunkerCallMetadata: {
      bunker?: components['schemas']['BunkerVerification']
      attachment?: components['schemas']['AttachmentView']
    }
    /** @description The result of a remote_bash, bunker_export, bunker_view_image, or bunker_publish_artifact call that did not run or did not finish, as the model reads it: its arguments were missing, the Bunker was starting or could not be reached, the command ran out of time, the reply was stopped, or the file could not be read, found or stored. code is BUNKER_STARTING or BUNKER_UNAVAILABLE when that is why; BUNKER_CALL_INTERRUPTED for a command whose connection was lost while it ran, which may have partly run and is not run again; BUNKER_CALL_STOPPED for a call abandoned because the user stopped the reply; BUNKER_KEY_MISMATCH when the stored keys do not open the Bunker; and absent otherwise. A client shows the call as failed, or as stopped for BUNKER_CALL_STOPPED, and treats a code it does not know as absent. */
    BunkerToolFailure: {
      error: string
      code?: string
    }
    /** @description The arguments of a bunker_export call, which stores a file of the chat's directory in the Bunker as an attachment of the reply that made the call. A client shows it as remote_bash's, by its summary. */
    BunkerExportArguments: {
      /** @description The file's path within the chat's directory. */
      path: string
      /** @description What is given to the user, in a few plain words. */
      summary: string
    }
    /** @description The result of a bunker_export call that ran, as the model reads it. The file is an attachment of the reply that made the call, among the reply's attachments once the run has stored it, whose original is the file. Its content is, as an upload's, an image's copy for display (kind image, with a thumbnail), or a file's text, or for a file that is not text a note saying to download the original; it downloads through /v1/attachments/get by the chat's id and attachmentId. The call's TOOL_CALL_RESULT carries the attachment as the reply will list it in its metadata, as {attachment: AttachmentView}. Match the toolCallId to the reply, add the attachment once by id, then use the committed reply's attachments from RUN_FINISHED or RUN_ERROR when present. On reload use MessageView.attachments. A failed export has no attachment. Download the original with original: true. */
    BunkerExportResult: {
      attachmentId: string
      fileName: string
      /** @description The file's size in bytes. */
      size: number
    }
    /** @description The arguments of a bunker_view_image call, which loads an image file from the chat's directory in the Bunker for the model to inspect on the next step without attaching it to the reply or storing its bytes in history. A client shows it as remote_bash's, by its summary. */
    BunkerViewImageArguments: {
      /** @description The image file's path within the chat's directory or a read-only file under /workspace/uploads/, /workspace/project/ or /workspace/sources/. */
      path: string
      /** @description What image is being inspected, in a few plain words. */
      summary: string
    }
    /** @description The result of a bunker_view_image call that ran, as the model reads it. The converted JPEG tile(s) are passed to the vision model only for the immediately following step and are never stored in the chat or shared. */
    BunkerViewImageResult: {
      path: string
      fileName: string
      /** @description The source image file's size in bytes. */
      size: number
      /** @description Rendered image width in pixels when shown as one image. */
      width?: number
      /** @description Rendered image height in pixels when shown as one image. */
      height?: number
      /** @description Number of JPEG tiles sent to the model. */
      tiles: number
    }
    /** @description The arguments of a bunker_publish_artifact call, which reads a UTF-8 text file from the chat's directory in the Bunker and emits a standard render_artifact_preview block so every client renders the inline artifact preview card and persists the versioned artifact. */
    BunkerPublishArtifactArguments: {
      /** @description The UTF-8 text file's path within the chat's directory. */
      path: string
      /** @description Title shown on the artifact card. */
      title: string
      /** @enum {string} */
      kind: 'html' | 'markdown' | 'svg' | 'mermaid' | 'code'
      /** @description What is being published, in a few plain words. */
      summary: string
      /** @description Programming language for kind code. */
      language?: string
      /** @description Optional display filename for kind code. */
      filename?: string
      description?: string
      footer?: string
      /** @description Existing artifact id to revise. */
      artifactId?: string
    }
    /** @description The result of a bunker_publish_artifact call that published an artifact preview. */
    BunkerPublishArtifactResult: {
      artifactId: string
      title: string
      /** @enum {string} */
      kind: 'html' | 'markdown' | 'svg' | 'mermaid' | 'code'
      path: string
      /** @description The source file's size in bytes. */
      size: number
    }
    /** @description The account's settings. A field a profile leaves out takes its value from the session's profileDefaults. */
    Profile: {
      /** @description A client applies its own default for a value it does not know, and keeps the value. */
      themeMode?: ('light' | 'dark' | 'system') | string
      /** @description A client applies its own default for a value it does not know, and keeps the value. */
      chatFont?:
        | (
            | 'system'
            | 'serif'
            | 'mono'
            | 'dyslexic'
            | 'hyperlegible'
            | 'book'
            | 'code'
          )
        | string
      /** @description The color of the clients' actions, selections and highlights. A client applies its own default for a value it does not know, and keeps the value. */
      accent?: ('blue' | 'oak' | 'teal' | 'twilight' | 'neutral') | string
      language?: string
      nickname?: string
      profession?: string
      traits?: string[]
      additionalContext?: string
      isUsingPersonalization?: boolean
      isUsingCustomPrompt?: boolean
      customSystemPrompt?: string
      customPromptPresets?: components['schemas']['CustomPreset'][]
      favoritePromptPresetIds?: string[]
      defaultPromptPresetId?: string
      selectedModel?: string
      autoIntelligence?: string
      reasoningEffort?: string
      thinkingEnabled?: boolean
      webSearchEnabled?: boolean
      webSearchAvailable?: boolean
      piiCheckEnabled?: boolean
      /** @description Whether web searches and page reads are screened for prompt injection. Screening that cannot run fails the search or read. On when absent. A client offers the setting only while the session's features.promptInjectionCheck is true. */
      promptInjectionCheckEnabled?: boolean
      /** @description Maximum Unicode code points returned per fetched web page, or -1 for no truncation limit. A client offers the setting only while the session's features.webFetchMaxChars is true. */
      webFetchMaxChars?: number
      genUIEnabled?: boolean
      pixelateSidebarChatTitlesEnabled?: boolean
      browserTabChatTitleEnabled?: boolean
      enterToNewlineEnabled?: boolean
      /** @description Whether a client asks to be notified of every reply still running after a short wait, instead of offering to each time. A client asks only on a device that may show notifications, and offers the setting only while the session's features.alwaysNotify is true. */
      alwaysNotifyEnabled?: boolean
      /** @description How fast replies are read aloud, as the speed a speech request sends. */
      readAloudSpeed?: number
      /** @description The secret the account's clients send as a turn's options.cacheSecret, so that they share one prompt cache: 256 random bits, hex encoded. Only a client draws it, and the harness never sets one: a client that finds none saves its own, and the account's other clients read it. A client saves one only while the session's features.promptCacheSecret is true. */
      promptCacheSecret?: string
      hasSeenOnboarding?: boolean
      hasSeenWebSearchIntro?: boolean
      dismissed?: {
        [key: string]: boolean
      }
    }
    ProfileView: {
      /** @description A client applies its own default for a value it does not know, and keeps the value. */
      themeMode?: ('light' | 'dark' | 'system') | string
      /** @description A client applies its own default for a value it does not know, and keeps the value. */
      chatFont?:
        | (
            | 'system'
            | 'serif'
            | 'mono'
            | 'dyslexic'
            | 'hyperlegible'
            | 'book'
            | 'code'
          )
        | string
      /** @description The color of the clients' actions, selections and highlights. A client applies its own default for a value it does not know, and keeps the value. */
      accent?: ('blue' | 'oak' | 'teal' | 'twilight' | 'neutral') | string
      language?: string
      nickname?: string
      profession?: string
      traits?: string[]
      additionalContext?: string
      isUsingPersonalization?: boolean
      isUsingCustomPrompt?: boolean
      customSystemPrompt?: string
      customPromptPresets?: components['schemas']['CustomPreset'][]
      favoritePromptPresetIds?: string[]
      defaultPromptPresetId?: string
      selectedModel?: string
      autoIntelligence?: string
      reasoningEffort?: string
      thinkingEnabled?: boolean
      webSearchEnabled?: boolean
      webSearchAvailable?: boolean
      piiCheckEnabled?: boolean
      /** @description Whether web searches and page reads are screened for prompt injection. Screening that cannot run fails the search or read. On when absent. A client offers the setting only while the session's features.promptInjectionCheck is true. */
      promptInjectionCheckEnabled?: boolean
      /** @description Maximum Unicode code points returned per fetched web page, or -1 for no truncation limit. A client offers the setting only while the session's features.webFetchMaxChars is true. */
      webFetchMaxChars?: number
      genUIEnabled?: boolean
      pixelateSidebarChatTitlesEnabled?: boolean
      browserTabChatTitleEnabled?: boolean
      enterToNewlineEnabled?: boolean
      /** @description Whether a client asks to be notified of every reply still running after a short wait, instead of offering to each time. A client asks only on a device that may show notifications, and offers the setting only while the session's features.alwaysNotify is true. */
      alwaysNotifyEnabled?: boolean
      /** @description How fast replies are read aloud, as the speed a speech request sends. */
      readAloudSpeed?: number
      /** @description The secret the account's clients send as a turn's options.cacheSecret, so that they share one prompt cache: 256 random bits, hex encoded. Only a client draws it, and the harness never sets one: a client that finds none saves its own, and the account's other clients read it. A client saves one only while the session's features.promptCacheSecret is true. */
      promptCacheSecret?: string
      hasSeenOnboarding?: boolean
      hasSeenWebSearchIntro?: boolean
      dismissed?: {
        [key: string]: boolean
      }
      updatedAt?: components['schemas']['Timestamp']
    }
    /** @description Settings a device keeps, which a client sends as a Profile. They may hold values older clients wrote, so the harness reads them leniently, ignoring fields it does not know and fields of the wrong type. */
    ProfileInput: {
      [key: string]: unknown
    }
    /** @description A prompt the user saved. Its timestamps are kept as the client wrote them. A stored prompt always has a description and systemPrompt, empty when unset, and numeric timestamps, set when it is stored without them, as the apps' own profile sync requires. */
    CustomPreset: {
      id: string
      name: string
      description?: string
      systemPrompt?: string
      model?: string
      webSearchEnabled?: boolean
      thinkingEnabled?: boolean
      reasoningEffort?: string
      createdAt?: components['schemas']['Json']
      updatedAt?: components['schemas']['Json']
    }
    /** @description A change to a saved prompt, which sets only the members it names. A null model, webSearchEnabled, thinkingEnabled or reasoningEffort setting clears it. */
    PresetUpdate: {
      id: string
      name?: string
      description?: string
      systemPrompt?: string
      model?: string | null
      webSearchEnabled?: boolean | null
      thinkingEnabled?: boolean | null
      reasoningEffort?: string | null
      updatedAt?: components['schemas']['Json']
    }
    Project: {
      id: string
      name: string
      description: string
      systemInstructions: string
      color: string | null
      createdAt?: components['schemas']['Timestamp']
      updatedAt?: components['schemas']['Timestamp']
    }
    /** @description A project as a list shows it. */
    ListedProject: {
      id: string
      name: string
      description: string
      systemInstructions: string
      color: string | null
      createdAt?: components['schemas']['Timestamp']
      updatedAt?: components['schemas']['Timestamp']
      /** @description When the project or one of its chats was last active, by which the list is ordered, newest first. */
      activityAt: components['schemas']['Timestamp']
    }
    /** @description A document's extracted text, which every chat of its project reads. */
    ProjectDocument: {
      id: string
      projectId: string
      filename: string
      contentType: string
      sizeBytes: number
      content?: string
      thumbnailBase64?: string
      /** @description Whether the uploaded file is kept, which /v1/projects/documents/download returns. A document stored or backed up without its file has only its text. */
      hasFile?: boolean
      /** @description True on metadata-only listings when extracted text is available through /v1/projects/documents/get. */
      hasText?: boolean
      /** @description The attachment or exact drawing saved in this file. Absent for regular uploads and files saved before sources were recorded. */
      promotedFrom?: {
        threadId: string
        /** @description The attachment in the chat. */
        attachmentId?: string
        /** @description The reply that drew this artifact version. */
        messageId?: string
        /** @description The drawing call within that reply. */
        toolCallId?: string
      }
      createdAt?: components['schemas']['Timestamp']
      updatedAt?: components['schemas']['Timestamp']
    }
    /** @description A version of an artifact, which a reply in a stored chat drew, without its source. */
    Artifact: {
      /** @description The artifact this is a version of, which every version of it names. */
      artifactId: string
      /** @description The chat the version is in. */
      threadId: string
      /** @description The chat's title; empty while the chat waits for its generated title or when its title cannot be read. */
      threadTitle: string
      /** @description The project the chat is in. */
      projectId: string | null
      /** @description The reply that drew it. */
      messageId: string
      /** @description The call that drew it, as the reply's timeline names it. */
      toolCallId: string
      /** @description Empty when the call gave none. */
      title: string
      /** @description The kind of source the artifact shows. A client shows one of a kind it does not know as a generic artifact. */
      sourceType:
        ('url' | 'html' | 'markdown' | 'svg' | 'mermaid' | 'code') | string
      /** @description When the reply was written, as the message records it. */
      createdAt: string
    }
    /** @description How the account's key was set up. A client treats an origin it does not know as unknown. */
    KeyOrigin: ('passkey' | 'manual' | 'recovery' | 'start_fresh') | string
    KeyRef: {
      /** @description A content key, base64. */
      key: string
    }
    KeyBundleInput: {
      /** @description The passkey's credential id, canonical unpadded base64url of at most 1023 bytes. */
      credential_id: string
      /** @description The AES-GCM IV, hex. */
      kek_iv: string
      /** @description The wrapped content key, hex. */
      encrypted_keys: string
      removal_verifier?: components['schemas']['RemovalVerifier']
      aaguid?: components['schemas']['Aaguid']
      authenticator_attachment?: components['schemas']['AuthenticatorAttachment']
      transports?: components['schemas']['PasskeyTransports']
    }
    /** @description The SHA-256 of the bundle's removal secret, 64 lowercase hex. Removing the bundle takes the secret it checks. */
    RemovalVerifier: string
    /** @description The AAGUID of the authenticator holding the passkey, a lowercase UUID, which names the password manager. Reported by the authenticator and unverified: for display only. One of zeros is kept as none. */
    Aaguid: string
    /** @description How the passkey's authenticator was attached when it was created: platform, built into the device, or cross-platform, a security key or a phone used across devices. For display only. A client treats one it does not know as unknown. */
    AuthenticatorAttachment: ('platform' | 'cross-platform') | string
    /** @description The WebAuthn transports the passkey reported when it was created, distinct. Kept only with a new bundle, so a bundle sent again adds none. Clients tell a security key by transports that are not empty and include neither hybrid nor internal. A bundle sent with a name WebAuthn does not define is refused. */
    PasskeyTransports: components['schemas']['AuthenticatorTransport'][]
    /** @description A WebAuthn transport. A client treats one it does not know as unknown. */
    AuthenticatorTransport:
      ('usb' | 'nfc' | 'ble' | 'smart-card' | 'hybrid' | 'internal') | string
    KeyCurrent: {
      /** @description Hex. Null while the account has no key. */
      key_id: string | null
      etag?: string
      /** @description The passkey bundles by credential id. Null before the key has any. */
      bundles: {
        [key: string]: {
          credential_id: string
          kek_iv: string
          encrypted_keys: string
          bundle_version?: number
          created_at?: string
          updated_at?: string
          /** @description The bundle has a removal verifier, so its passkey's holder can remove it. One without is removable only once a client that opens it sends its verifier. */
          has_removal_verifier?: boolean
          aaguid?: components['schemas']['Aaguid']
          authenticator_attachment?: components['schemas']['AuthenticatorAttachment']
          transports?: components['schemas']['PasskeyTransports']
        }
      } | null
      created_via?: components['schemas']['KeyOrigin']
      created_at?: string
      /** @description The account has rows not sealed under this key. */
      has_data?: boolean
    }
    /** @description Where a reseal stands: the rows resealed so far, the rows still to try, and the rows no given key opens. */
    ResealReport: {
      status: components['schemas']['ResealStatus']
      migrated: number
      remaining: number
      blocked: number
      /** @description The reseal's time or the account's credential ran out before every row was tried; a later call continues it. */
      partial: boolean
    }
    /** @description Where a reseal stands. A client treats a status it does not know as running. */
    ResealStatus: ('running' | 'complete' | 'failed') | string
    /**
     * @description Use projects with a content key to store only Claude projects and their documents in the cloud. This target never imports chats, even from a combined export.
     * @enum {string}
     */
    ImportTarget: 'device' | 'cloud' | 'projects'
    /** @description One line of a device import. */
    ImportLine: {
      /** @description A device chat. Attachments carry available originals as originalBase64. */
      thread?: components['schemas']['ThreadRecord']
      done?: {
        /** @description The cloud import job, whose status the client polls. */
        jobId: string | null
        warnings: string[]
      }
      error?: components['schemas']['ErrorBody']
    }
    ImportStatus: {
      jobId: string
      status: string
      phase?: string
      imported: number
      failed: number
      total: number
      counts?: {
        [key: string]: {
          imported: number
          skipped: number
          failed: number
          blocked: number
        }
      }
      warnings?: string[]
      errors?: string[]
      failureReason?: string
      failureDetail?: string
    }
    LinkPreview: {
      url: string
      title: string | null
      description: string | null
      siteName: string | null
      image: string | null
    }
  }
  responses: {
    /** @description A refusal. */
    Error: {
      headers: {
        [name: string]: unknown
      }
      content: {
        'application/json': components['schemas']['ErrorResponse']
      }
    }
    /** @description Done. */
    Empty: {
      headers: {
        [name: string]: unknown
      }
      content: {
        'application/json': Record<string, never>
      }
    }
    /** @description Done. */
    Ok: {
      headers: {
        [name: string]: unknown
      }
      content: {
        'application/json': {
          ok: boolean
        }
      }
    }
    /** @description How many rows were deleted. */
    Deleted: {
      headers: {
        [name: string]: unknown
      }
      content: {
        'application/json': {
          deleted: number
        }
      }
    }
    /** @description The attachment's bytes. */
    Bytes: {
      headers: {
        [name: string]: unknown
      }
      content: {
        'application/octet-stream': string
      }
    }
    /** @description The run's events. */
    RunEvents: {
      headers: {
        [name: string]: unknown
      }
      content: {
        'text/event-stream': string
      }
    }
    /** @description The session. */
    Session: {
      headers: {
        [name: string]: unknown
      }
      content: {
        'application/json': components['schemas']['Session']
      }
    }
    /** @description The chat, from its latest messages back. */
    ThreadWindow: {
      headers: {
        [name: string]: unknown
      }
      content: {
        'application/json': components['schemas']['ThreadWindow']
      }
    }
    /** @description The changed chat. A cloud chat answers with its latest messages, a device chat with its new record. */
    ChangedThread: {
      headers: {
        [name: string]: unknown
      }
      content: {
        'application/json':
          | components['schemas']['ThreadWindow']
          | components['schemas']['DeviceThreadReply']
      }
    }
    /** @description The profile. */
    Profile: {
      headers: {
        [name: string]: unknown
      }
      content: {
        'application/json': components['schemas']['ProfileView']
      }
    }
    /** @description The project. */
    Project: {
      headers: {
        [name: string]: unknown
      }
      content: {
        'application/json': components['schemas']['Project']
      }
    }
    /** @description The connector, and the page that signs the user in to it when it needs that. */
    ConnectorAnswer: {
      headers: {
        [name: string]: unknown
      }
      content: {
        'application/json': {
          connector: components['schemas']['Connector']
          /** @description The authorization server's page the client sends the user to. Present only while a sign-in the route started is pending. */
          authorizationUrl?: string
        }
      }
    }
  }
  parameters: {
    /** @description The cursor of the last event of the run the client applied. The stream resumes after it, and starts from the run's first event without it; either starts with a checkpoint when the harness no longer holds the events that follow. A cursor the run never sent is refused. */
    LastEventId: number
    /** @description The app that sends the request and its version, as name/version, where the name is web, extension, ios or android (ios/2.14.7). The harness counts the sessions each app and version opens, to tell which are in use; no answer depends on it, and it says nothing else about the caller. */
    App: string
    /** @description The instance a run's RUN_STARTED named. A deployment of several harnesses routes a request about the run to it by this header, which says nothing about the caller. */
    HarnessInstance: string
  }
  requestBodies: never
  headers: never
  pathItems: never
}
export type $defs = Record<string, never>
export interface operations {
  health: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description The harness is serving. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            /** @constant */
            ok: true
          }
        }
      }
    }
  }
  metrics: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Prometheus text exposition. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'text/plain': string
        }
      }
    }
  }
  session: {
    parameters: {
      query?: never
      header?: {
        /** @description The app that sends the request and its version, as name/version, where the name is web, extension, ios or android (ios/2.14.7). The harness counts the sessions each app and version opens, to tell which are in use; no answer depends on it, and it says nothing else about the caller. */
        'X-Tinfoil-App'?: components['parameters']['App']
      }
      path?: never
      cookie?: never
    }
    requestBody?: {
      content: {
        'application/json': Record<string, never>
      }
    }
    responses: {
      200: components['responses']['Session']
      default: components['responses']['Error']
    }
  }
  changes: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: {
      content: {
        'application/json': Record<string, never>
      }
    }
    responses: {
      /** @description The current revisions. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            chats: string
            profile: string
            projects: string
            /** @description Absent from a harness that keeps no connectors. */
            connectors?: string
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  turn: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['Turn']
      }
    }
    responses: {
      200: components['responses']['RunEvents']
      default: components['responses']['Error']
    }
  }
  browserResult: {
    parameters: {
      query?: never
      header?: {
        /** @description The instance a run's RUN_STARTED named. A deployment of several harnesses routes a request about the run to it by this header, which says nothing about the caller. */
        'X-Tinfoil-Harness-Instance'?: components['parameters']['HarnessInstance']
      }
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['BrowserResultInput']
      }
    }
    responses: {
      /** @description The result was accepted. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            /** @constant */
            accepted: true
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  approve: {
    parameters: {
      query?: never
      header?: {
        /** @description The instance a run's RUN_STARTED named. A deployment of several harnesses routes a request about the run to it by this header, which says nothing about the caller. */
        'X-Tinfoil-Harness-Instance'?: components['parameters']['HarnessInstance']
      }
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['ApprovalInput']
      }
    }
    responses: {
      /** @description The answer was accepted. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            /** @constant */
            accepted: true
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  steerResearch: {
    parameters: {
      query?: never
      header?: {
        /** @description The instance a run's RUN_STARTED named. A deployment of several harnesses routes a request about the run to it by this header, which says nothing about the caller. */
        'X-Tinfoil-Harness-Instance'?: components['parameters']['HarnessInstance']
      }
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['SteerInput']
      }
    }
    responses: {
      /** @description The steering instruction was accepted. An identical retry returns the same toolCallId. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            /** @constant */
            accepted: true
            /** @description The ID of the research_steer timeline block emitted when the instruction is applied. */
            toolCallId: string
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  follow: {
    parameters: {
      query?: never
      header?: {
        /** @description The instance a run's RUN_STARTED named. A deployment of several harnesses routes a request about the run to it by this header, which says nothing about the caller. */
        'X-Tinfoil-Harness-Instance'?: components['parameters']['HarnessInstance']
        /** @description The cursor of the last event of the run the client applied. The stream resumes after it, and starts from the run's first event without it; either starts with a checkpoint when the harness no longer holds the events that follow. A cursor the run never sent is refused. */
        'Last-Event-ID'?: components['parameters']['LastEventId']
      }
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['FollowInput']
      }
    }
    responses: {
      200: components['responses']['RunEvents']
      default: components['responses']['Error']
    }
  }
  cancel: {
    parameters: {
      query?: never
      header?: {
        /** @description The instance a run's RUN_STARTED named. A deployment of several harnesses routes a request about the run to it by this header, which says nothing about the caller. */
        'X-Tinfoil-Harness-Instance'?: components['parameters']['HarnessInstance']
      }
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['RunRequest']
      }
    }
    responses: {
      200: components['responses']['Empty']
      default: components['responses']['Error']
    }
  }
  notify: {
    parameters: {
      query?: never
      header?: {
        /** @description The instance a run's RUN_STARTED named. A deployment of several harnesses routes a request about the run to it by this header, which says nothing about the caller. */
        'X-Tinfoil-Harness-Instance'?: components['parameters']['HarnessInstance']
      }
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['NotifyInput']
      }
    }
    responses: {
      200: components['responses']['Empty']
      default: components['responses']['Error']
    }
  }
  queueSend: {
    parameters: {
      query?: never
      header?: {
        /** @description The instance a run's RUN_STARTED named. A deployment of several harnesses routes a request about the run to it by this header, which says nothing about the caller. */
        'X-Tinfoil-Harness-Instance'?: components['parameters']['HarnessInstance']
      }
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['RunRequest']
      }
    }
    responses: {
      200: components['responses']['Empty']
      default: components['responses']['Error']
    }
  }
  queueRemove: {
    parameters: {
      query?: never
      header?: {
        /** @description The instance a run's RUN_STARTED named. A deployment of several harnesses routes a request about the run to it by this header, which says nothing about the caller. */
        'X-Tinfoil-Harness-Instance'?: components['parameters']['HarnessInstance']
      }
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['RunRequest']
      }
    }
    responses: {
      200: components['responses']['Empty']
      default: components['responses']['Error']
    }
  }
  list: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
          key?: string
          cursor?: string
          projectId?: string
          limit?: number
          /**
           * @description The order of the page, newest first: by each chat's latest activity, as without it, or by when each chat was created. A cursor continues only the order it was returned for. A client sends it only while the session's features.threadSort is true.
           * @enum {string}
           */
          sort?: 'activity' | 'created'
        }
      }
    }
    responses: {
      /** @description A page of the account's stored chats, newest first by their latest activity or, when sort asks, by when they were created, and its pinned chats. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            threads: components['schemas']['ThreadSummary'][]
            /** @description Empty on the last page. */
            nextCursor: string
            /** @description The account's pinned chats, with the first page. Null on a page a cursor continues. */
            pinned: components['schemas']['ThreadSummary'][] | null
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  search: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
          key?: string
          query: string
          limit?: number
        }
      }
    }
    responses: {
      /** @description The stored chats that match, how many more match that the harness could not open, and whether the search index is still being built. A chat the control plane could not serve in time fails the search with UPSTREAM_REFUSED, and a failed rebuild of the search index with SEARCH_INDEX_FAILED. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            results: components['schemas']['ThreadSummary'][]
            /** @description Matching chats left out of results because they cannot be opened, such as one sealed with another key or stored in a format this harness cannot read. */
            unreadable: number
            indexing: boolean
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
          key?: string
          id: components['schemas']['Identifier']
          /** @description A message id; the window ends before it. */
          before?: string
          /** @description At most 200; 50 when absent. */
          limit?: number
        }
      }
    }
    responses: {
      200: components['responses']['ThreadWindow']
      default: components['responses']['Error']
    }
  }
  update: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
          key?: string
          local?: boolean
          thread?: components['schemas']['ThreadInput']
          profile?: components['schemas']['ProfileInput']
          id: components['schemas']['Identifier']
          title?: string
          model?: string
          webSearchEnabled?: boolean
          reasoningEffort?: string | null
          thinkingEnabled?: boolean | null
          /** @description Cloud chats only. */
          pinned?: boolean
          /** @description Cloud chats only. Null takes the chat out of its project. */
          projectId?: string | null
          /** @description Choosing another prompt takes the settings it chooses, except those this request sets. */
          presetId?: string | null
        }
      }
    }
    responses: {
      /** @description The changed chat. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json':
            | components['schemas']['ThreadSummary']
            | components['schemas']['DeviceThreadReply']
        }
      }
      default: components['responses']['Error']
    }
  }
  fork: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['MessageRequest']
      }
    }
    responses: {
      /** @description The new chat. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json':
            | components['schemas']['ThreadSummary']
            | components['schemas']['DeviceThreadReply']
        }
      }
      default: components['responses']['Error']
    }
  }
  messageDelete: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['MessageRequest']
      }
    }
    responses: {
      200: components['responses']['ChangedThread']
      default: components['responses']['Error']
    }
  }
  messageUpdate: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
          key?: string
          local?: boolean
          thread?: components['schemas']['ThreadInput']
          profile?: components['schemas']['ProfileInput']
          threadId: components['schemas']['Identifier']
          messageId: components['schemas']['Identifier']
          content: string
        }
      }
    }
    responses: {
      200: components['responses']['ChangedThread']
      default: components['responses']['Error']
    }
  }
  messageAnswer: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
          key?: string
          local?: boolean
          thread?: components['schemas']['ThreadInput']
          profile?: components['schemas']['ProfileInput']
          threadId: components['schemas']['Identifier']
          messageId: components['schemas']['Identifier']
          /** @description The questions widget's call. */
          toolCallId: string
          /** @description By question id, the ids of the options picked, or null to leave the question unanswered, as it then is unless the user wrote an answer. A single-choice question takes one option. */
          answers?: {
            [key: string]: string[] | null
          }
          /** @description By question id, what the user wrote in answer, or null to take it back. It says something other than white space, in at most 2000 Unicode code points. */
          written?: {
            [key: string]: string | null
          }
        }
      }
    }
    responses: {
      200: components['responses']['ChangedThread']
      default: components['responses']['Error']
    }
  }
  delete: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
          key?: string
          id: components['schemas']['Identifier']
          /** @description Set when a chat moved to the device is deleted from the cloud; the delete then needs the revision the move read. */
          revision?: string
          /** @description The chat is a device chat its client deleted. Its running reply stops and the harness drops the replies it keeps of it; nothing stored changes. */
          local?: boolean
          /**
           * @deprecated
           * @description Ignored. Cleanup is automatic.
           */
          bunker?: boolean
        }
      }
    }
    responses: {
      200: components['responses']['Empty']
      default: components['responses']['Error']
    }
  }
  deleteAll: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
          key?: string
          projectId?: string | null
          /** @description The client deleted every device chat, but those keep names. Their running replies stop and the harness drops the replies it keeps of them; nothing stored changes. The count is of the chats it held anything of. */
          local?: boolean
          /** @description The chats the account's favorites name are kept, and stay favorites; the count leaves them out. Favorites that cannot be read refuse the request, and no chat is deleted. Refused with local, since a device keeps which of its chats are favorites. A client sends it only while the session's features.keepPinned is true; a harness without that feature deletes the favorites too. */
          keepPinned?: boolean
          /** @description With local, the device chats the client kept, as its favorites: their replies go on. Refused without local. A client sends it only while the session's features.keepPinned is true. */
          keep?: components['schemas']['Identifier'][]
          /**
           * @deprecated
           * @description Ignored. Cleanup applies only to chats selected for deletion.
           */
          bunker?: boolean
        }
      }
    }
    responses: {
      200: components['responses']['Deleted']
      default: components['responses']['Error']
    }
  }
  transcript: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
          key?: string
          threadId: components['schemas']['Identifier']
        }
      }
    }
    responses: {
      /** @description The chat and the revision a delete that finishes the move names. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            thread: components['schemas']['ThreadRecord']
            revision: string
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  threadImport: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
          key?: string
          threadId: components['schemas']['Identifier']
          thread: components['schemas']['ThreadInput']
        }
      }
    }
    responses: {
      /** @description The stored chat. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ThreadSummary']
        }
      }
      default: components['responses']['Error']
    }
  }
  upgrade: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          threads: Record<string, never>[]
        }
      }
    }
    responses: {
      /** @description The chats, in the order sent. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            threads: components['schemas']['ThreadRecord'][]
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  share: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
          key?: string
          threadId: components['schemas']['Identifier']
          local?: boolean
          thread?: components['schemas']['ThreadInput']
        }
      }
    }
    responses: {
      /** @description The share link, whose fragment holds the key that opens it. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            url: string
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  shareStatus: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['ThreadIdRequest']
      }
    }
    responses: {
      /** @description Whether the chat has a live share. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            shared: boolean
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  shareRevoke: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['ThreadIdRequest']
      }
    }
    responses: {
      200: components['responses']['Empty']
      default: components['responses']['Error']
    }
  }
  shareOpen: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          shareId: components['schemas']['Identifier']
          /** @description The share link's fragment. */
          fragment: string
        }
      }
    }
    responses: {
      /** @description The shared chat. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['SharedThread']
        }
      }
      default: components['responses']['Error']
    }
  }
  profileGet: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['Keyed']
      }
    }
    responses: {
      200: components['responses']['Profile']
      default: components['responses']['Error']
    }
  }
  profileUpdate: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
          key?: string
          /** @description The fields to set. A field the profile does not have is refused. A null defaultPromptPresetId clears the default prompt. */
          patch?: {
            /** @enum {string} */
            themeMode?: 'light' | 'dark' | 'system'
            /** @enum {string} */
            chatFont?:
              | 'system'
              | 'serif'
              | 'mono'
              | 'dyslexic'
              | 'hyperlegible'
              | 'book'
              | 'code'
            /** @enum {string} */
            accent?: 'blue' | 'oak' | 'teal' | 'twilight' | 'neutral'
            language?: string
            nickname?: string
            profession?: string
            traits?: string[]
            additionalContext?: string
            isUsingPersonalization?: boolean
            isUsingCustomPrompt?: boolean
            customSystemPrompt?: string
            customPromptPresets?: components['schemas']['CustomPreset'][]
            favoritePromptPresetIds?: string[]
            defaultPromptPresetId?: string | null
            selectedModel?: string
            autoIntelligence?: string
            reasoningEffort?: string
            thinkingEnabled?: boolean
            webSearchEnabled?: boolean
            webSearchAvailable?: boolean
            piiCheckEnabled?: boolean
            promptInjectionCheckEnabled?: boolean
            webFetchMaxChars?: number
            genUIEnabled?: boolean
            pixelateSidebarChatTitlesEnabled?: boolean
            browserTabChatTitleEnabled?: boolean
            enterToNewlineEnabled?: boolean
            alwaysNotifyEnabled?: boolean
            readAloudSpeed?: number
            promptCacheSecret?: string
            hasSeenOnboarding?: boolean
            hasSeenWebSearchIntro?: boolean
            dismissed?: {
              [key: string]: boolean
            }
          }
          /** @description Saved prompts to add, each replacing the stored one with its id where it stands. */
          savePromptPresets?: components['schemas']['CustomPreset'][]
          /** @description Changes to saved prompts, applied after the saves. Each sets the members it names on the stored prompt with its id; a prompt no longer stored stays deleted. */
          updatePromptPresets?: components['schemas']['PresetUpdate'][]
          /** @description Saved prompts to remove. A removed prompt is no longer a favorite, and the default prompt it was is cleared. */
          deletePromptPresetIds?: string[]
          /** @description Prompts to add to the end of the favorites, unless they already are favorites. */
          addFavoritePromptPresetIds?: string[]
          /** @description Prompts to remove from the favorites. */
          removeFavoritePromptPresetIds?: string[]
        }
      }
    }
    responses: {
      200: components['responses']['Profile']
      default: components['responses']['Error']
    }
  }
  profileUpgrade: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          profile: components['schemas']['ProfileInput']
        }
      }
    }
    responses: {
      /** @description The settings as a profile. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            profile: components['schemas']['Profile']
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  profileMerge: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
          key?: string
          profile: components['schemas']['ProfileInput']
          /** @description The fields the device changed, which win over the account's. */
          changedFields?: string[]
        }
      }
    }
    responses: {
      200: components['responses']['Profile']
      default: components['responses']['Error']
    }
  }
  projectsList: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
          key?: string
          cursor?: string
          limit?: number
        }
      }
    }
    responses: {
      /** @description A page of the account's projects, newest first by their latest activity, when each project or one of its chats was last active. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            projects: components['schemas']['ListedProject'][]
            /** @description Empty on the last page. */
            nextCursor: string
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  projectsGet: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. */
          key?: string
          id: components['schemas']['Identifier']
          /** @description When features.projectDocumentMetadata is true, request document metadata without content or thumbnails. Defaults to false. */
          metadataOnly?: boolean
        }
      }
    }
    responses: {
      /** @description The project and its documents. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            id: string
            name: string
            description: string
            systemInstructions: string
            color: string | null
            createdAt?: components['schemas']['Timestamp']
            updatedAt?: components['schemas']['Timestamp']
            documents: components['schemas']['ProjectDocument'][]
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  projectsCreate: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
          key?: string
          id?: components['schemas']['Identifier']
          name: string
          description?: string
          systemInstructions?: string
          color?: string | null
        }
      }
    }
    responses: {
      200: components['responses']['Project']
      default: components['responses']['Error']
    }
  }
  projectsUpdate: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
          key?: string
          id: components['schemas']['Identifier']
          name?: string
          description?: string
          systemInstructions?: string
          color?: string | null
        }
      }
    }
    responses: {
      200: components['responses']['Project']
      default: components['responses']['Error']
    }
  }
  projectsDelete: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['KeyedId']
      }
    }
    responses: {
      200: components['responses']['Empty']
      default: components['responses']['Error']
    }
  }
  projectsDeleteAll: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['Keyed']
      }
    }
    responses: {
      200: components['responses']['Deleted']
      default: components['responses']['Error']
    }
  }
  projectDocumentUpload: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'multipart/form-data': {
          file: string
          /** @description When imageOriginals is offered and file is a converted image, the picked photo with its original filename, after file. Limited to the image group's maxBytes. One in HEIC or HEIF format is dropped, and file is kept in its place. */
          original?: string
          projectId: string
          /** @description The document the upload replaces. Absent for a new document. */
          documentId?: string
          /** @description The account's content key, base64. */
          key?: string
        }
      }
    }
    responses: {
      /** @description The stored document. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ProjectDocument']
        }
      }
      default: components['responses']['Error']
    }
  }
  projectDocumentPromote: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. */
          key: string
          projectId: components['schemas']['Identifier']
          /** @description The existing project document to replace. Omit to add the source once. */
          documentId?: components['schemas']['Identifier']
          /** @description Optional filename override for the saved project document. */
          filename?: string
          /** @description The stored chat holding the attachment or unversioned artifact. */
          threadId?: components['schemas']['Identifier']
          /** @description The attachment in threadId to promote. */
          attachmentId?: components['schemas']['Identifier']
          /** @description The artifact whose latest version is promoted. */
          artifactId?: string
          /** @description The reply in threadId that drew the artifact, when artifactId is omitted. */
          messageId?: components['schemas']['Identifier']
          /** @description The tool call in messageId that drew the artifact, when artifactId is omitted. */
          toolCallId?: string
        }
      }
    }
    responses: {
      /** @description The stored project document. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ProjectDocument']
        }
      }
      default: components['responses']['Error']
    }
  }
  projectDocumentGet: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. */
          key: string
          projectId: components['schemas']['Identifier']
          documentId: components['schemas']['Identifier']
        }
      }
    }
    responses: {
      /** @description The current version of the document. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ProjectDocument']
        }
      }
      default: components['responses']['Error']
    }
  }
  projectDocumentDownload: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. */
          key: string
          projectId: components['schemas']['Identifier']
          documentId: components['schemas']['Identifier']
        }
      }
    }
    responses: {
      /** @description The document's file. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/octet-stream': string
        }
      }
      default: components['responses']['Error']
    }
  }
  projectDocumentDelete: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
          key?: string
          projectId: components['schemas']['Identifier']
          documentId: components['schemas']['Identifier']
        }
      }
    }
    responses: {
      200: components['responses']['Empty']
      default: components['responses']['Error']
    }
  }
  artifactsList: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. */
          key: string
          projectId?: components['schemas']['Identifier']
          cursor?: string
        }
      }
    }
    responses: {
      /** @description A page of artifacts. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            artifacts: components['schemas']['Artifact'][]
            /** @description Empty on the last page. */
            nextCursor: string
            /** @description True while chats stored before their artifacts were kept apart remain to be read after this listing read some. A listing that could read none says false. */
            indexing: boolean
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  artifactGet: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. */
          key: string
          /** @description The artifact whose latest version is returned. */
          artifactId?: string
          threadId?: components['schemas']['Identifier']
          messageId?: components['schemas']['Identifier']
          toolCallId?: string
        }
      }
    }
    responses: {
      /** @description The version and its arguments. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            artifact: components['schemas']['Artifact']
            /** @description The call's arguments as JSON, as the chat's timeline holds them. */
            arguments: string
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  artifactsThread: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. */
          key: string
          threadId: components['schemas']['Identifier']
        }
      }
    }
    responses: {
      /** @description The chat's versions. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            artifacts: {
              /** @description The reply that drew this version. */
              messageId: string
              /** @description The call that drew it, as the reply's timeline names it. */
              toolCallId: string
              /** @description The artifact it is a version of. */
              artifactId: string
              /** @description The artifact's latest version, when it is not this one. */
              latest?: components['schemas']['Artifact']
            }[]
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  connectorsCatalog: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: {
      content: {
        'application/json': Record<string, never>
      }
    }
    responses: {
      /** @description The directory of connectors this harness offers. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            connectors: components['schemas']['ConnectorCatalogEntry'][]
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  connectorsList: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['Keyed']
      }
    }
    responses: {
      /** @description The account's connectors, the oldest first. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            connectors: components['schemas']['Connector'][]
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  connectorsAdd: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. */
          key?: string
          /** @description 1 to 64 characters. */
          name: string
          /** @description A public HTTPS address on the standard port. */
          url: string
        }
      }
    }
    responses: {
      200: components['responses']['ConnectorAnswer']
      default: components['responses']['Error']
    }
  }
  connectorsAuthorize: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['KeyedId']
      }
    }
    responses: {
      200: components['responses']['ConnectorAnswer']
      default: components['responses']['Error']
    }
  }
  connectorsComplete: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. */
          key?: string
          id: components['schemas']['Identifier']
          code: string
          state: string
          iss?: string
        }
      }
    }
    responses: {
      200: components['responses']['ConnectorAnswer']
      default: components['responses']['Error']
    }
  }
  connectorsUpdate: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. */
          key?: string
          id: components['schemas']['Identifier']
          name?: string
          enabled?: boolean
          /** @description A permission for each tool named. A tool the connector no longer offers is refused with REVISION_CONFLICT. For the GitHub connector, tools that can make changes accept only ask or off. Setting allow for one returns BAD_REQUEST. */
          tools?: {
            [key: string]: components['schemas']['ToolPermission']
          }
        }
      }
    }
    responses: {
      200: components['responses']['ConnectorAnswer']
      default: components['responses']['Error']
    }
  }
  connectorsRefresh: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['KeyedId']
      }
    }
    responses: {
      200: components['responses']['ConnectorAnswer']
      default: components['responses']['Error']
    }
  }
  connectorsDelete: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['KeyedId']
      }
    }
    responses: {
      200: components['responses']['Empty']
      default: components['responses']['Error']
    }
  }
  keysCurrent: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: {
      content: {
        'application/json': Record<string, never>
      }
    }
    responses: {
      /** @description The current key. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['KeyCurrent']
        }
      }
      default: components['responses']['Error']
    }
  }
  keysRegister: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The content key, base64. */
          key: string
          /** @description The current key's etag, or "*" while the account has none. */
          if_match: string
          created_via: components['schemas']['KeyOrigin']
          idempotency_key: string
          initial_bundle?: components['schemas']['KeyBundleInput']
        }
      }
    }
    responses: {
      /** @description The registered key. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            /** @constant */
            ok: true
            key_id: string
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  keysAddBundle: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The passkey's credential id, canonical unpadded base64url of at most 1023 bytes. */
          credential_id: string
          /** @description The AES-GCM IV, hex. */
          kek_iv: string
          /** @description The wrapped content key, hex. */
          encrypted_keys: string
          removal_verifier?: components['schemas']['RemovalVerifier']
          aaguid?: components['schemas']['Aaguid']
          authenticator_attachment?: components['schemas']['AuthenticatorAttachment']
          transports?: components['schemas']['PasskeyTransports']
          /** @description Only attach removal_verifier to the stored bundle, whose credential_id, kek_iv and encrypted_keys are sent again byte for byte; never store a bundle. */
          attach_verifier_only?: boolean
          key_id: string
          /** @description The content key, base64. */
          key: string
          idempotency_key: string
        }
      }
    }
    responses: {
      200: components['responses']['Ok']
      default: components['responses']['Error']
    }
  }
  keysRemoveBundle: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          key_id: string
          /** @description The content key, base64. */
          key: string
          credential_id: string
          /** @description The bundle's removal secret, 64 lowercase hex: HKDF-SHA-256 of the passkey's PRF output, salted with the bundle's kek_iv, with info tinfoil-passkey-kit-removal-v1. Secret: sent only to remove this bundle. */
          removal_secret?: string
          idempotency_key: string
        }
      }
    }
    responses: {
      200: components['responses']['Ok']
      default: components['responses']['Error']
    }
  }
  keysMigrateAll: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          keys: components['schemas']['KeyRef'][]
          target: components['schemas']['KeyRef']
        }
      }
    }
    responses: {
      /** @description The harness's report of the reseal when the call returns. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ResealReport']
        }
      }
      default: components['responses']['Error']
    }
  }
  attachmentUpload: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'multipart/form-data': {
          file: string
          /** @description When imageOriginals is offered and a signed-in, keyed upload sends a converted image, the picked photo with its original filename, after file. Limited to the image group's maxBytes. One in HEIC or HEIF format is dropped, and file is kept in its place. */
          original?: string
          /** @description The account's content key, base64. Only for a stored chat. */
          key?: string
        }
      }
    }
    responses: {
      /** @description The attachment. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            attachment: components['schemas']['Attachment']
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  attachmentGet: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['AttachmentRequest']
      }
    }
    responses: {
      200: components['responses']['Bytes']
      default: components['responses']['Error']
    }
  }
  attachmentGetPublic: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['AttachmentRequest']
      }
    }
    responses: {
      200: components['responses']['Bytes']
      default: components['responses']['Error']
    }
  }
  transcriptions: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'multipart/form-data': {
          file: string
        }
      }
    }
    responses: {
      /** @description The recording's text. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            text: string
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  speech: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64. Absent for device chats and signed-out callers. */
          key?: string
          local?: boolean
          thread?: components['schemas']['ThreadInput']
          profile?: components['schemas']['ProfileInput']
          /** @description The chat the message is in. A device chat that leaves it out is named by the id it holds, which must be an Identifier. */
          threadId?: components['schemas']['Identifier']
          messageId?: components['schemas']['Identifier']
          /** @description Text to read when no message is named, such as a selection or a shared chat's message. */
          text?: string
          /** @description How fast the audio plays, as a multiple of how fast the voice speaks, keeping its pitch. 1 when absent. */
          speed?: number
        }
      }
    }
    responses: {
      /** @description The audio, streamed as it is made. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'audio/pcm': string
        }
      }
      default: components['responses']['Error']
    }
  }
  voiceSession: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The account's content key, base64, for a conversation in a chat the harness stores. Absent for device chats and signed-out callers. */
          key?: string
          /** @description The chat the conversation is of, which the replies are runs of. A new chat's id when absent. */
          threadId?: components['schemas']['Identifier']
          /** @description The chat the conversation goes on from, as a device chat's turn sends it. A new chat when absent. Not sent for a stored chat. */
          thread?: components['schemas']['ThreadInput']
          /** @description A device chat's profile, as its turn sends it. Not sent for a stored chat. */
          profile?: components['schemas']['ProfileInput']
          /** @description The project a new stored chat is filed under. */
          projectId?: string | null
          presetId?: string | null
          options?: components['schemas']['TurnOptions']
        }
      }
    }
    responses: {
      /** @description The session. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['VoiceSession']
        }
      }
      default: components['responses']['Error']
    }
  }
  voiceRuns: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          ticket: string
          /** @description The run the client already follows or followed. */
          after?: string
        }
      }
    }
    responses: {
      /** @description The run of the session's latest reply. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            runId: string | null
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  voiceRealtime: {
    parameters: {
      query: {
        /** @description The session's sessionId. */
        session: string
      }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description The connection is the voice harness's session from here on. */
      101: {
        headers: {
          [name: string]: unknown
        }
        content?: never
      }
      default: components['responses']['Error']
    }
  }
  voiceCredential: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: {
      content: {
        'application/json': Record<string, never>
      }
    }
    responses: {
      /** @description What the session's model calls carry. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['VoiceCredential']
        }
      }
      default: components['responses']['Error']
    }
  }
  voiceReply: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          /** @description The conversation as it was heard. The reply answers its last message, the caller's words; the user and assistant messages before it are what was said since the session opened. Messages of other roles, the voice harness's own instructions among them, are read past. */
          messages: {
            role: string
            content?: string | null
            tool_calls?: Record<string, never>[]
            tool_call_id?: string
            /** @description Sent with a caller's message by a voice harness that tells speakers apart: the message's words part by part with who said each. The chat keeps these in place of the content, which names the speakers for a model. */
            spoken?: components['schemas']['SpokenPart'][]
          }[]
          /** @description Read past, as the members below are: the session's own options choose the model and how it works. */
          model?: string
          stream?: boolean
          stream_options?: Record<string, never>
          max_tokens?: number
          reasoning_effort?: string
          tools?: Record<string, never>[]
          metadata?: Record<string, never>
          /** @description Sent by a voice harness that changes the voice on a reply's word. */
          audio?: {
            /** @description The voice the reply is read with, as the voice harness's session names it. */
            output?: {
              model?: string
              voice?: string
              speed?: number
              /** @description Read past. */
              format?: Record<string, never>
            }
          }
        }
      }
    }
    responses: {
      /** @description The reply's text as it is written. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'text/event-stream': string
        }
      }
      default: components['responses']['Error']
    }
  }
  import: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'multipart/form-data': {
          file: string
          options?: string
        }
      }
    }
    responses: {
      /** @description One line per device chat, then a line that says the import is done. An import that fails after its first line ends with an error line. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/x-ndjson': string
        }
      }
      default: components['responses']['Error']
    }
  }
  importStatus: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': {
          jobId: components['schemas']['Identifier']
        }
      }
    }
    responses: {
      /** @description The import job's progress. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ImportStatus']
        }
      }
      default: components['responses']['Error']
    }
  }
  export: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'multipart/form-data': {
          options?: string
          /** @description Device chats, one per part. */
          thread?: string[]
          /** @description Original files of device attachments, named by attachment id. */
          file?: string[]
        }
      }
    }
    responses: {
      /** @description The archive. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/zip': string
          'application/json': string
        }
      }
      default: components['responses']['Error']
    }
  }
  favicon: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['PageRequest']
      }
    }
    responses: {
      /** @description The site's favicon, which the harness reads from DuckDuckGo by the site's host. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            /** @description found when the site has a favicon. */
            status: string
            /** @description Base64. */
            favicon_bytes?: string
            favicon_content_type?: string
          }
        }
      }
      default: components['responses']['Error']
    }
  }
  remoteImage: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['RemoteImageRequest']
      }
    }
    responses: {
      /** @description Image bytes for local display. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['RemoteImage']
        }
      }
      default: components['responses']['Error']
    }
  }
  linkMetadata: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['PageRequest']
      }
    }
    responses: {
      /** @description A page's link preview. */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['LinkPreview']
        }
      }
      default: components['responses']['Error']
    }
  }
}
