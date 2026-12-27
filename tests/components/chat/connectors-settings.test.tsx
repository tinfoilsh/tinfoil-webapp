import { ConnectorsSettings } from '@/components/chat/connectors-settings'
import { ConnectorList } from '@/hooks/use-connectors'
import { unconfirmed, unverified } from '@/services/harness/protocol'
import { publish } from '@/services/harness/runtime'
import { HarnessError } from '@/services/harness/sse'
import type { Connector, ConnectorCatalogEntry } from '@/services/harness/types'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { client, KEY, signIn, testSession } from '../../harness-fixture'

vi.mock('@/utils/error-handling', () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}))

const session = {
  ...testSession,
  features: {
    ...testSession.features,
    connectors: true,
    connectorCatalog: true,
  },
}

const listed: ConnectorCatalogEntry = {
  id: 'canva',
  name: 'Canva',
  url: 'https://mcp.canva.com/mcp',
  vendor: 'Canva',
  website: 'https://canva.com/',
  description: '',
  categories: ['Creative', 'Education'],
}

const githubEntry: ConnectorCatalogEntry = {
  id: 'github',
  name: 'GitHub',
  url: 'https://api.githubcopilot.com/mcp/',
  vendor: 'GitHub',
  website: 'https://github.com/',
  description: '',
  categories: ['Developer tools'],
}

const biomcpEntry: ConnectorCatalogEntry = {
  id: 'biomcp',
  name: 'BioMCP (PubMed & Clinical Trials)',
  url: 'https://biomcp.tinfoil.sh/mcp',
  vendor: 'Tinfoil',
  website: 'https://biomcp.org/',
  description:
    'Search PubMed, Europe PMC, ClinicalTrials.gov, openFDA, and ClinVar inside a Tinfoil enclave.',
  categories: ['Health & life sciences'],
}

const connector = (fields: Partial<Connector> = {}): Connector => ({
  id: 'connector-1',
  name: 'Docs',
  url: 'https://mcp.docs.example/mcp',
  enabled: true,
  status: 'connected',
  signIn: false,
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z',
  tools: [],
  ...fields,
})

let connectors: Connector[]
let catalogEntries: ConnectorCatalogEntry[]
let answer: (path: string, input: Record<string, unknown>) => Promise<unknown>

beforeEach(() => {
  connectors = []
  catalogEntries = [listed, biomcpEntry]
  answer = async (path) => {
    throw new Error(`Unexpected harness request: ${path}`)
  }
  signIn({ cloud: true, session })
  client.post.mockImplementation(
    async (path: string, input: Record<string, unknown>) =>
      path === '/v1/session'
        ? structuredClone(session)
        : path === '/v1/connectors/list'
          ? { connectors: structuredClone(connectors) }
          : path === '/v1/connectors/catalog'
            ? { connectors: structuredClone(catalogEntries) }
            : answer(path, input),
  )
})

const requests = (path: string) =>
  client.post.mock.calls.filter(([called]) => called === path)

describe('the Plugins settings', () => {
  it('connects GitHub when the harness lists it and asks before changes', async () => {
    const url = githubEntry.url
    catalogEntries = [listed, githubEntry]
    publish({
      session: {
        ...session,
        features: { ...session.features, githubConnector: true },
      },
    })
    answer = async (path) => {
      if (path === '/v1/metadata/favicon') return { status: 'missing' }
      if (path !== '/v1/connectors/add')
        throw new Error(`Unexpected harness request: ${path}`)
      return {
        connector: connector({
          name: 'GitHub',
          url,
          signIn: true,
          tools: [
            { name: 'issue_write', permission: 'allow' },
            { name: 'search_code', permission: 'allow', readOnly: true },
          ],
        }),
      }
    }
    render(<ConnectorsSettings isDarkMode={false} />)
    await screen.findByRole('button', { name: `Connect ${listed.name}` })
    const search = screen.getByRole('textbox', { name: 'Search plugins' })
    fireEvent.change(search, { target: { value: 'GitHub' } })
    const add = await screen.findByRole('button', { name: 'Connect GitHub' })
    const card = within(add.closest('li')!)
    expect(card.getByText('GitHub')).toBeInTheDocument()
    expect(card.queryByText('Developer tools')).toBeNull()
    expect(card.queryByRole('link')).toBeNull()
    fireEvent.click(add)
    fireEvent.click(
      await screen.findByRole('button', { name: 'GitHub details' }),
    )
    expect(
      screen.getByRole('link', { name: 'Choose repositories on GitHub' }),
    ).toHaveAttribute(
      'href',
      'https://github.com/apps/tinfoil-chat-connector/installations/new',
    )
    expect(requests('/v1/connectors/add')).toEqual([
      [
        '/v1/connectors/add',
        { key: KEY, name: 'GitHub', url },
        expect.any(AbortSignal),
      ],
    ])
    const write = within(
      screen.getByRole('radiogroup', { name: 'issue_write' }),
    )
    expect(write.queryByRole('radio', { name: 'Always allow' })).toBeNull()
    expect(write.getByRole('radio', { name: 'Ask first' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    const read = within(screen.getByRole('radiogroup', { name: 'search_code' }))
    expect(read.getByRole('radio', { name: 'Always allow' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
  })

  it('keeps existing connectors when an add finishes before the first listing', async () => {
    const list = new ConnectorList(signIn({ cloud: true, session }))
    const first = connector()
    const added = connector({
      id: 'next',
      name: 'Notes',
      url: 'https://notes.test/mcp',
    })
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let saved = false
    client.post.mockImplementation(async (path: string) => {
      if (path === '/v1/connectors/add') {
        saved = true
        return { connector: added }
      }
      if (path !== '/v1/connectors/list') throw new Error(`Unexpected ${path}`)
      if (saved) return { connectors: [first, added] }
      await held
      return { connectors: [first] }
    })
    const original = list.refresh()
    await waitFor(() => expect(requests('/v1/connectors/list')).toHaveLength(1))
    await list.add(added.name, added.url)
    release()
    await original
    await waitFor(() => expect(list.read().connectors).toEqual([first, added]))
    expect(list.read().listed).toBe(true)
  })

  it('saves a second edit after a refused first edit without undoing the second choice', async () => {
    const list = new ConnectorList(signIn({ cloud: true, session }))
    const initial = connector()
    const renamed = connector({ name: 'Team docs' })
    let refuse!: () => void
    const pending = new Promise<never>((_, reject) => {
      refuse = () => reject(new Error('refused'))
    })
    client.post.mockImplementation(
      async (path: string, input: Record<string, unknown>) => {
        if (path === '/v1/connectors/list') return { connectors: [initial] }
        if (path !== '/v1/connectors/update')
          throw new Error(`Unexpected ${path}`)
        return input.enabled === false ? pending : { connector: renamed }
      },
    )
    await list.refresh()
    const first = list.update(initial.id, { enabled: false })
    const second = list.update(initial.id, { name: renamed.name })
    await waitFor(() =>
      expect(requests('/v1/connectors/update')).toHaveLength(1),
    )
    refuse()
    await expect(first).rejects.toThrow('refused')
    await second
    expect(list.read().connectors).toEqual([renamed])
    expect(requests('/v1/connectors/update')).toHaveLength(2)
  })

  it('connects a server the catalog lists and shows it as added', async () => {
    const redirect = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {})
    const popup = vi.spyOn(window, 'open').mockReturnValue(null)
    answer = async (path) => {
      if (path !== '/v1/connectors/add')
        throw new Error(`Unexpected harness request: ${path}`)
      return {
        connector: connector({ name: listed.name, url: listed.url }),
      }
    }
    render(<ConnectorsSettings isDarkMode={false} />)

    fireEvent.click(
      await screen.findByRole('button', { name: `Connect ${listed.name}` }),
    )

    const yours = await screen.findByRole('list', { name: 'Your plugins' })
    expect(within(yours).getByText(listed.name)).toBeInTheDocument()
    expect(redirect).not.toHaveBeenCalled()
    expect(popup).not.toHaveBeenCalled()
    expect(requests('/v1/connectors/add')).toEqual([
      [
        '/v1/connectors/add',
        { key: KEY, name: listed.name, url: listed.url },
        expect.any(AbortSignal),
      ],
    ])
    const catalog = screen.getByRole('list', {
      name: 'Plugins you can add',
    })
    expect(
      within(catalog).queryByRole('button', { name: `Connect ${listed.name}` }),
    ).toBeNull()
    expect(within(catalog).getByText('Added')).toBeInTheDocument()
  })

  it.each(['PubMed', 'Clinical Trials'])(
    'finds BioMCP when searching for %s and connects to the Tinfoil enclave',
    async (query) => {
      const url = 'https://biomcp.tinfoil.sh/mcp'
      const name = 'BioMCP (PubMed & Clinical Trials)'
      answer = async (path) => {
        if (path === '/v1/metadata/favicon') return { status: 'missing' }
        if (path !== '/v1/connectors/add')
          throw new Error(`Unexpected harness request: ${path}`)
        return { connector: connector({ name, url }) }
      }
      render(<ConnectorsSettings isDarkMode={false} />)
      const search = await screen.findByRole('textbox', {
        name: 'Search plugins',
      })
      fireEvent.change(search, { target: { value: query } })
      fireEvent.click(
        await screen.findByRole('button', { name: `Connect ${name}` }),
      )
      expect(requests('/v1/connectors/add')).toEqual([
        [
          '/v1/connectors/add',
          { key: KEY, name, url },
          expect.any(AbortSignal),
        ],
      ])
    },
  )

  it("shows a tool's permission at once, and takes it back when refused", async () => {
    connectors = [
      connector({
        tools: [
          { name: 'create_page', title: 'Create a page', permission: 'ask' },
        ],
      }),
    ]
    let refuse!: (cause: unknown) => void
    answer = (path) => {
      if (path !== '/v1/connectors/update')
        throw new Error(`Unexpected harness request: ${path}`)
      return new Promise((_, reject) => {
        refuse = reject
      })
    }
    render(<ConnectorsSettings isDarkMode={false} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Docs details' }))
    const permission = screen.getByRole('radiogroup', { name: 'Create a page' })
    expect(
      within(permission).getByRole('radio', { name: 'Ask first' }),
    ).toHaveAttribute('aria-checked', 'true')

    fireEvent.click(
      within(permission).getByRole('radio', { name: 'Always allow' }),
    )

    expect(
      within(permission).getByRole('radio', { name: 'Always allow' }),
    ).toHaveAttribute('aria-checked', 'true')
    expect(
      within(permission).getByRole('radio', { name: 'Off' }),
    ).toBeDisabled()
    expect(screen.getByLabelText('Use Docs in chats')).toBeDisabled()
    await waitFor(() =>
      expect(requests('/v1/connectors/update')).toEqual([
        [
          '/v1/connectors/update',
          { key: KEY, id: 'connector-1', tools: { create_page: 'allow' } },
          expect.any(AbortSignal),
        ],
      ]),
    )

    await act(async () =>
      refuse(
        new HarnessError({
          code: 'REVISION_CONFLICT',
          action: 'reload',
          message: 'The connector no longer offers this tool',
        }),
      ),
    )

    expect(
      within(permission).getByRole('radio', { name: 'Ask first' }),
    ).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByLabelText('Use Docs in chats')).toBeEnabled()
  })

  it('asks for a sign-in once listing its tools finds a connector signed out', async () => {
    connectors = [connector({ signIn: true })]
    answer = async (path) => {
      if (path !== '/v1/connectors/refresh')
        throw new Error(`Unexpected harness request: ${path}`)
      // The harness signs the connector out as it refuses to list its tools.
      connectors = [connector({ signIn: true, status: 'signedOut' })]
      throw new HarnessError({
        code: 'CONNECTOR_SIGNED_OUT',
        action: 'stop',
        message: 'The connector is signed out',
      })
    }
    render(<ConnectorsSettings isDarkMode={false} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Docs details' }))

    fireEvent.click(screen.getByRole('button', { name: 'Refresh tools' }))

    expect(
      await screen.findByRole('button', { name: 'Sign in' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Refresh tools' })).toBeDisabled()
  })

  it.each([
    ['could not be verified', unverified()],
    ['could not confirm the sign-in', unconfirmed()],
  ])('says the chat service %s when a connection fails', async (_, detail) => {
    answer = async () => {
      throw new HarnessError(detail)
    }
    render(<ConnectorsSettings isDarkMode={false} />)

    fireEvent.click(
      await screen.findByRole('button', { name: `Connect ${listed.name}` }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(detail.message)
  })

  it('points to the typed fields only when the add dialog’s request is refused as invalid', async () => {
    connectors = [connector()]
    const invalid = new HarnessError({
      code: 'BAD_REQUEST',
      action: 'stop',
      message: 'url must be a public HTTPS address',
    })
    answer = async () => {
      throw invalid
    }
    render(<ConnectorsSettings isDarkMode={false} />)

    // Turning a connector off names no field.
    fireEvent.click(
      await screen.findByRole('checkbox', { name: 'Use Docs in chats' }),
    )
    const yours = screen.getByRole('list', { name: 'Your plugins' })
    expect(await within(yours).findByRole('alert')).not.toHaveTextContent(
      'HTTPS',
    )

    fireEvent.click(screen.getByRole('button', { name: 'Add custom plugin' }))
    const dialog = await screen.findByRole('dialog', {
      name: 'Add custom plugin',
    })
    fireEvent.change(within(dialog).getByLabelText('Name'), {
      target: { value: 'Tracker' },
    })
    fireEvent.change(within(dialog).getByLabelText('MCP server URL (HTTPS)'), {
      target: { value: 'https://tracker.example/mcp' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'The address must be a public HTTPS URL on the standard port.',
    )
    expect(requests('/v1/connectors/add')).toEqual([
      [
        '/v1/connectors/add',
        { key: KEY, name: 'Tracker', url: 'https://tracker.example/mcp' },
        expect.any(AbortSignal),
      ],
    ])
  })
})
