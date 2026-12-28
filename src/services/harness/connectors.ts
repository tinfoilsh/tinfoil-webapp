import { ERROR_ACTIONS, ERROR_CODES, ROUTES } from './protocol'
import type { HarnessAPI } from './runtime'
import { HarnessError } from './sse'
import type {
  Connector,
  ConnectorAnswer,
  ConnectorCatalogEntry,
  ConnectorChanges,
  ConnectorSignIn,
  ConnectorTool,
  ToolPermission,
} from './types'

// The account's connectors: the MCP servers it connected, whose tools its
// stored chats' replies call. The harness reaches them, signs in to them and
// keeps what it signs in with; this client only sends the user to a server's
// sign-in page and brings back what the page answered.

export const CONNECTOR_CATALOG_FEATURE = 'connectorCatalog'

export const listConnectorCatalog = async (
  api: HarnessAPI,
  signal?: AbortSignal,
): Promise<ConnectorCatalogEntry[]> =>
  (
    await api.post<{ connectors: ConnectorCatalogEntry[] }>(
      ROUTES.connectorsCatalog,
      {},
      { keyless: true, signal },
    )
  ).connectors

export const listConnectors = async (api: HarnessAPI): Promise<Connector[]> =>
  (await api.post<{ connectors: Connector[] }>(ROUTES.connectorsList))
    .connectors

// A server that asks the user to sign in is added signed out, with the page
// that signs them in.
export const addConnector = (api: HarnessAPI, name: string, url: string) =>
  api.post<ConnectorAnswer>(ROUTES.connectorsAdd, { name, url })

export const authorizeConnector = (api: HarnessAPI, id: string) =>
  api.post<ConnectorAnswer>(ROUTES.connectorsAuthorize, { id })

export const completeConnector = (api: HarnessAPI, signIn: ConnectorSignIn) =>
  api.post<ConnectorAnswer>(ROUTES.connectorsComplete, signIn)

export const updateConnector = (
  api: HarnessAPI,
  id: string,
  changes: ConnectorChanges,
) => api.post<ConnectorAnswer>(ROUTES.connectorsUpdate, { id, ...changes })

export const refreshConnector = (api: HarnessAPI, id: string) =>
  api.post<ConnectorAnswer>(ROUTES.connectorsRefresh, { id })

export const deleteConnector = (api: HarnessAPI, id: string) =>
  api.post(ROUTES.connectorsDelete, { id })

// A connector whose tools can be called. A status this client does not know
// shows as signed out.
export const isConnected = (connector: Pick<Connector, 'status'>) =>
  connector.status === 'connected'

export const GITHUB_CONNECTOR = 'https://api.githubcopilot.com/mcp/'
export const GITHUB_REPOSITORIES =
  'https://github.com/apps/tinfoil-chat-connector/installations/new'
export const GITHUB_CONNECTOR_FEATURE = 'githubConnector'

export function isGitHubConnector(address: string) {
  if (!URL.canParse(address)) return false
  const url = new URL(address)
  url.hash = ''
  return url.href === GITHUB_CONNECTOR || `${url.href}/` === GITHUB_CONNECTOR
}

const TOOL_PERMISSIONS: { value: ToolPermission; label: string }[] = [
  { value: 'allow', label: 'Always allow' },
  { value: 'ask', label: 'Ask first' },
  { value: 'off', label: 'Off' },
]

export const toolPermissions = (url: string, tool: ConnectorTool) =>
  !tool.readOnly && isGitHubConnector(url)
    ? TOOL_PERMISSIONS.filter(({ value }) => value !== 'allow')
    : TOOL_PERMISSIONS

export const toolPermission = (
  url: string,
  tool: ConnectorTool,
  value = tool.permission,
): ToolPermission =>
  toolPermissions(url, tool).find((choice) => choice.value === value)?.value ??
  'ask'

// Why the harness refused a change to a connector, as the user reads it.
const CONNECTOR_ERROR_COPY: Record<string, string> = {
  [ERROR_CODES.connectorUnreachable]:
    'No MCP server answered at that address. Check the URL and try again.',
  [ERROR_CODES.connectorUnsupported]:
    'This server only works with apps it approved in advance, so it cannot be connected here.',
  [ERROR_CODES.connectorLimit]:
    'You’ve reached the plugin limit. Remove one to add another.',
  [ERROR_CODES.badRequest]: 'The chat service could not accept this request.',
  [ERROR_CODES.connectorSignInFailed]:
    'Signing in did not finish. Try signing in again.',
  [ERROR_CODES.connectorSignedOut]: 'Sign in again to use this plugin.',
  [ERROR_CODES.connectorNotFound]: 'This plugin was removed.',
}

// The codes of the failures this client meets on its own, as when the chat
// service cannot be reached or verified in time, whose messages it wrote for
// the user to say which.
const CLIENT_CODES: ReadonlySet<string> = new Set([
  ERROR_CODES.connection,
  ERROR_CODES.signInUnconfirmed,
])

export const PLUGIN_UNLOCK_HINT =
  'Unlock your encryption key in Cloud Sync to manage plugins.'

const ACTION_COPY: Record<string, string> = {
  [ERROR_ACTIONS.retry]: 'Something went wrong. Try again.',
  [ERROR_ACTIONS.wait]: 'Try again later.',
  [ERROR_ACTIONS.unlock]: PLUGIN_UNLOCK_HINT,
  [ERROR_ACTIONS.reauthenticate]: 'Sign in again to continue.',
  [ERROR_ACTIONS.reload]: 'This plugin changed. Try again.',
}

// What to tell the user about a failed connector request: by the error's
// code where it has copy of its own, and otherwise by its action.
export function describeConnectorError(cause: unknown): string {
  if (!(cause instanceof HarnessError)) return ACTION_COPY[ERROR_ACTIONS.retry]
  if (Object.hasOwn(CONNECTOR_ERROR_COPY, cause.code))
    return CONNECTOR_ERROR_COPY[cause.code]
  if (CLIENT_CODES.has(cause.code)) return cause.message
  return Object.hasOwn(ACTION_COPY, cause.detail.action)
    ? ACTION_COPY[cause.detail.action]
    : cause.message
}
