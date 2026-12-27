import { ConnectorsSettings } from '@/components/chat/connectors-settings'
import type { Connector, ConnectorCatalogEntry } from '@/services/harness/types'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { expect, it } from 'vitest'
import { client, signIn, testSession } from '../../harness-fixture'

const CATALOG: ConnectorCatalogEntry[] = [
  {
    id: 'cloudflare-bindings',
    name: 'Cloudflare',
    url: 'https://bindings.mcp.cloudflare.com/mcp',
    vendor: 'Cloudflare',
    website: 'https://cloudflare.com/',
    description: '',
    categories: ['Developer tools'],
  },
  {
    id: 'microsoft-learn',
    name: 'Microsoft Learn',
    url: 'https://learn.microsoft.com/api/mcp',
    vendor: 'Microsoft',
    website: 'https://learn.microsoft.com/',
    description: '',
    categories: ['Developer tools'],
  },
]

it('retries a failed plugin catalog without closing Settings or losing the search', async () => {
  const session = {
    ...testSession,
    features: {
      ...testSession.features,
      connectors: true,
      connectorCatalog: true,
    },
  }
  const saved: Connector = {
    id: 'saved',
    name: 'Cloudflare',
    url: 'https://bindings.mcp.cloudflare.com/mcp',
    enabled: true,
    status: 'connected',
    signIn: true,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
    tools: [],
  }
  const icons = () =>
    client.post.mock.calls
      .filter(([path]) => path === '/v1/metadata/favicon')
      .map(([, body]) => body)
  let catalogAvailable = false
  signIn({ cloud: true, session })
  client.post.mockImplementation(async (path: string) => {
    if (path === '/v1/session') return structuredClone(session)
    if (path === '/v1/connectors/list') return { connectors: [saved] }
    if (path === '/v1/connectors/catalog') {
      if (!catalogAvailable) throw new Error('Catalog unavailable')
      return { connectors: structuredClone(CATALOG) }
    }
    if (path === '/v1/metadata/favicon') return { status: 'missing' }
    throw new Error(`Unexpected harness request: ${path}`)
  })

  render(<ConnectorsSettings isDarkMode={false} />)
  const search = screen.getByRole('textbox', { name: 'Search plugins' })
  fireEvent.change(search, { target: { value: 'Microsoft Learn' } })
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent(/catalog/i)
  expect(
    await screen.findByRole('checkbox', { name: 'Use Cloudflare in chats' }),
  ).toBeChecked()
  expect(icons()).toEqual([])
  expect(
    screen.getByRole('button', { name: 'Add custom plugin' }),
  ).toBeEnabled()
  catalogAvailable = true
  fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))

  expect(
    await screen.findByRole('button', { name: 'Connect Microsoft Learn' }),
  ).toBeEnabled()
  expect(search).toHaveValue('Microsoft Learn')
  expect(alert).not.toBeInTheDocument()
  await waitFor(() =>
    expect(icons()).toContainEqual({ url: 'https://cloudflare.com/' }),
  )
  expect(icons()).not.toContainEqual({ url: saved.url })
})
