import { BunkerPanelProvider } from '@/components/chat/bunker-panel-context'
import { BunkerStepProcess } from '@/components/chat/renderers/components/BunkerStepProcess'
import {
  WorkProcess,
  type WorkBlock,
} from '@/components/chat/renderers/components/WorkProcess'
import type { URLFetchState } from '@/components/chat/types'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { client } from '../../harness-fixture'

const thinking = (
  id: string,
  overrides: Partial<Extract<WorkBlock, { type: 'thinking' }>> = {},
): WorkBlock => ({
  type: 'thinking',
  id,
  content: 'Considering the options carefully.',
  isThinking: false,
  duration: 4.7,
  ...overrides,
})

const search = (
  id: string,
  overrides: Partial<Extract<WorkBlock, { type: 'web_search' }>> = {},
): WorkBlock => ({
  type: 'web_search',
  id,
  state: {
    query: `query ${id}`,
    status: 'completed',
    sources: [{ title: 'Source', url: 'https://example.com/' + id }],
  },
  ...overrides,
})

const read = (
  id: string,
  statuses: URLFetchState['status'][],
  overrides: Partial<Extract<WorkBlock, { type: 'url_fetches' }>> = {},
): WorkBlock => ({
  type: 'url_fetches',
  id,
  fetches: statuses.map((status, index) => ({
    id: `${id}-${index}`,
    url: `https://${id}-${index}.example/`,
    status,
  })),
  ...overrides,
})

const longThought = Array.from({ length: 30 }, (_, i) => `word${i}`).join(' ')

const renderWork = (blocks: WorkBlock[], isActive = false) =>
  render(<WorkProcess blocks={blocks} isActive={isActive} isDarkMode={false} />)

// Nested step rows keep their own (inert) buttons in the DOM, so the group
// header is always the first button.
const getHeader = () => screen.getAllByRole('button')[0]

beforeEach(() => {
  // Sources show their site's favicon, which these sites lack.
  client.post.mockImplementation(async (path: string) => {
    if (path !== '/v1/metadata/favicon')
      throw new Error(`Unexpected request: ${path}`)
    return { status: 'missing', favicon_bytes: '', favicon_content_type: '' }
  })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('WorkProcess once the run has finished', () => {
  it('distinguishes declined connector calls from completed work', () => {
    const call = {
      type: 'connector_call',
      id: 'page',
      toolCallId: 'create',
      connector: { id: 'docs', name: 'Docs', url: 'https://docs.test/mcp' },
      tool: 'create_page',
      arguments: '{}',
      status: 'declined',
    } satisfies WorkBlock
    const view = renderWork([thinking('plan'), call])
    expect(getHeader()).toHaveTextContent('Thought and tried to use Docs')
    view.rerender(
      <WorkProcess
        blocks={[
          call,
          { ...call, id: 'next', toolCallId: 'retry', status: 'completed' },
        ]}
        isActive={false}
        isDarkMode={false}
      />,
    )
    expect(getHeader()).toHaveTextContent('Used Docs')
  })

  it('copies just the expanded thought and leaves the steps open', async () => {
    const writeText = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockResolvedValue()
    const text = 'Check **both** sources.\n\nCompare the results.'
    renderWork([
      thinking('first'),
      search('s1'),
      thinking('last', { content: text, duration: 2 }),
    ])
    fireEvent.click(getHeader())
    expect(screen.queryByRole('button', { name: 'Copy thought' })).toBeNull()
    const last = screen.getByRole('button', { name: 'Thought for 2s' })
    fireEvent.click(last)
    const box = document.getElementById(last.getAttribute('aria-controls')!)!
    fireEvent.click(within(box).getByRole('button', { name: 'Copy thought' }))
    expect(await screen.findByText('Copied!')).toBeVisible()
    expect(writeText).toHaveBeenCalledExactlyOnceWith(text)
    expect(last).toHaveAttribute('aria-expanded', 'true')
    expect(getHeader()).toHaveAttribute('aria-expanded', 'true')
  })

  it('collapses the steps behind a row naming them and expands on click', () => {
    renderWork([
      thinking('t0', { startedAt: 0, endedAt: 4_700 }),
      search('s1', { startedAt: 4_700, endedAt: 30_000 }),
      search('s2', { startedAt: 30_000, endedAt: 90_000 }),
    ])

    const header = screen.getByRole('button', {
      name: 'Thought and searched the web',
    })
    expect(header).toHaveAttribute('aria-expanded', 'false')
    const steps = header.nextElementSibling as HTMLElement
    expect(steps).toHaveAttribute('inert')
    expect(screen.getByText('Thought')).toBeInTheDocument()
    expect(screen.getAllByText('Searched the web')).toHaveLength(2)
    expect(screen.getByText('for "query s1"')).toBeInTheDocument()

    fireEvent.click(header)

    expect(header).toHaveAttribute('aria-expanded', 'true')
    expect(steps).not.toHaveAttribute('inert')
  })

  it('expands each step in place, on its own', () => {
    renderWork([
      thinking('t0', { content: 'Plan the search.' }),
      search('s1'),
      {
        type: 'url_fetches',
        id: 'u2',
        fetches: [
          { id: 'f1', url: 'https://a.example/page', status: 'completed' },
          { id: 'f2', url: 'https://b.example/gone', status: 'failed' },
        ],
      },
    ])
    const detailsOf = (button: HTMLElement) => {
      const details = document.getElementById(
        button.getAttribute('aria-controls') ?? '',
      )
      expect(details).not.toBeNull()
      return details as HTMLElement
    }
    const header = getHeader()
    fireEvent.click(header)
    expect(detailsOf(header)).not.toHaveAttribute('inert')
    const steps = within(detailsOf(header)).getAllByRole('button')
    expect(steps.map((step) => step.textContent)).toEqual([
      'Thought for 4s',
      'Searched the web for "query s1"',
      'Read 1 link',
    ])
    const [thought, searched, read] = steps
    for (const step of steps) expect(detailsOf(step)).toHaveAttribute('inert')

    fireEvent.click(searched)

    expect(searched).toHaveAttribute('aria-expanded', 'true')
    expect(detailsOf(searched)).not.toHaveAttribute('inert')
    expect(
      within(detailsOf(searched)).getByText('Source').closest('a'),
    ).toHaveAttribute('href', 'https://example.com/s1')
    expect(thought).toHaveAttribute('aria-expanded', 'false')
    expect(detailsOf(thought)).toHaveAttribute('inert')
    expect(detailsOf(read)).toHaveAttribute('inert')

    fireEvent.click(thought)
    fireEvent.click(read)

    expect(
      within(detailsOf(thought)).getByText('Plan the search.'),
    ).toBeInTheDocument()
    expect(detailsOf(read)).not.toHaveAttribute('inert')
    expect(
      within(detailsOf(read)).getByText('b.example/gone'),
    ).toBeInTheDocument()
    expect(searched).toHaveAttribute('aria-expanded', 'true')
  })

  it.each<{ blocks: WorkBlock[]; label: string }>([
    {
      blocks: [
        thinking('t0'),
        search('s1'),
        read('r2', ['completed', 'completed', 'completed']),
      ],
      label: 'Thought, searched the web, and read 3 links',
    },
    {
      blocks: [search('s0'), read('r1', ['completed', 'failed'])],
      label: 'Searched the web and read a link',
    },
    {
      blocks: [thinking('t0'), search('s1'), thinking('t2'), search('s3')],
      label: 'Thought and searched the web',
    },
    {
      blocks: [
        read('r0', ['completed', 'completed']),
        thinking('t1'),
        read('r2', ['completed']),
      ],
      label: 'Read 3 links and thought',
    },
    {
      blocks: [thinking('t0'), read('r1', ['failed', 'failed'])],
      label: 'Thought and tried to read 2 links',
    },
    { blocks: [search('s0'), search('s1')], label: 'Searched the web' },
  ])('names what its steps did: $label', ({ blocks, label }) => {
    renderWork(blocks)
    expect(getHeader()).toHaveTextContent(new RegExp(`^${label}$`))
  })

  it('renders folded narration inside expanded details without changing the summary label', () => {
    renderWork([
      {
        type: 'bunker_step',
        id: 'b0',
        tool: 'remote_bash',
        summary: 'Rendering charts',
        status: 'completed',
      },
      {
        type: 'content',
        id: 'c1',
        content: 'All six files are written. Now checking the renders.',
      },
      {
        type: 'bunker_step',
        id: 'b2',
        tool: 'bunker_view_image',
        summary: 'Checking rendered charts',
        status: 'completed',
      },
    ])

    const header = screen.getByRole('button', {
      name: 'Worked in a Tinfoil Bunker',
    })
    const details = document.getElementById(
      header.getAttribute('aria-controls') ?? '',
    ) as HTMLElement
    expect(header).toHaveAttribute('aria-expanded', 'false')
    expect(details).toHaveAttribute('inert')

    fireEvent.click(header)

    expect(header).toHaveAttribute('aria-expanded', 'true')
    expect(header).toHaveAccessibleName('Worked in a Tinfoil Bunker')
    expect(details).not.toHaveAttribute('inert')
    expect(
      within(details).getByText(
        'All six files are written. Now checking the renders.',
      ),
    ).toBeInTheDocument()
  })

  it('names a research by its searches and the links it read', () => {
    render(
      <WorkProcess
        blocks={[
          thinking('t0'),
          search('s1'),
          read('r2', ['completed', 'failed']),
          thinking('t3'),
          search('s4'),
          read('r5', ['completed', 'completed']),
        ]}
        isActive={false}
        isDarkMode={false}
        research
      />,
    )
    expect(getHeader()).toHaveTextContent(
      /^Researched with 2 searches and read 3 links$/,
    )
  })

  it('summarizes and expands web_download, research_subtopics, research_steer and Bunker steps in a research run', () => {
    const openBunker = vi.fn()
    render(
      <BunkerPanelProvider
        value={{ open: openBunker, shownStepIds: new Set() }}
      >
        <WorkProcess
          blocks={[
            search('s1', {
              state: {
                query: 'maine lighthouses',
                status: 'completed',
                promptInjection: { status: 'passed', passed: 1 },
                sources: [
                  {
                    title: 'Maine',
                    url: 'https://lights.test/maine',
                    injectionCheck: 'passed',
                  },
                ],
              },
            }),
            read('r1', ['completed'], {
              fetches: [
                {
                  id: 'r1-0',
                  url: 'https://lights.test/maine',
                  status: 'completed',
                  injectionCheck: 'passed',
                },
              ],
            }),
            {
              type: 'web_download',
              id: 'd1',
              downloads: [
                {
                  id: 'd1',
                  url: 'https://uscg.test/lighthouses-2025.pdf',
                  status: 'completed',
                  injectionCheck: 'passed',
                },
              ],
            },
            {
              type: 'research_subtopics',
              id: 'sub1',
              status: 'completed',
              progressNotes: [
                '[Northern stations] Searching: northern Maine beacons',
                '[Northern stations] completed (3 searches, 5 pages)',
              ],
              tasks: [
                {
                  id: 'north',
                  title: 'Northern stations',
                  status: 'completed',
                  searches: 3,
                  pagesRead: 5,
                  commandsRun: 2,
                },
                {
                  id: 'south',
                  title: 'Southern stations',
                  status: 'completed',
                  searches: 1,
                  pagesRead: 2,
                },
              ],
            },
            {
              type: 'research_steer',
              id: 'st1',
              content: 'Include decommissioned beacons',
            },
            {
              type: 'bunker_step',
              id: 'b1',
              tool: 'remote_bash',
              summary: 'Tabulating beacon heights from PDF',
              status: 'completed',
            },
          ]}
          isActive={false}
          isDarkMode={false}
          research
        />
      </BunkerPanelProvider>,
    )

    const header = screen.getByRole('button', {
      name: 'Researched with 5 searches, read 8 links, and downloaded a file',
    })
    expect(header).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(
      screen.getByRole('button', {
        name: 'View the work in the Tinfoil Bunker',
      }),
    )
    expect(openBunker).toHaveBeenCalledExactlyOnceWith('b1')

    fireEvent.click(header)
    expect(header).toHaveAttribute('aria-expanded', 'true')
    const box = document.getElementById(
      header.getAttribute('aria-controls')!,
    ) as HTMLElement
    expect(
      within(box).getByRole('button', { name: 'Downloaded 1 file' }),
    ).toBeInTheDocument()
    const subtopicsButton = within(box).getByRole('button', {
      name: 'Researched 2 subtopics',
    })
    fireEvent.click(subtopicsButton)
    expect(within(box).getByText('Northern stations')).toBeInTheDocument()
    expect(
      within(box).getByText('3 searches · 5 pages · 2 commands'),
    ).toBeInTheDocument()
    expect(
      within(box).getByText(
        '[Northern stations] Searching: northern Maine beacons',
      ),
    ).toBeInTheDocument()
    expect(
      within(box).getByText('Include decommissioned beacons'),
    ).toBeInTheDocument()
    expect(
      within(box).getByText('No prompt injection detected'),
    ).toBeInTheDocument()
  })

  it('surfaces prompt-injection blocking from a web_download step in the work footer and shows Download blocked / Download failed headers', async () => {
    const { rerender } = render(
      <WorkProcess
        blocks={[
          thinking('t0'),
          {
            type: 'web_download',
            id: 'd_blocked',
            downloads: [
              {
                id: 'd_blocked',
                url: 'https://evil.test/report.pdf',
                status: 'blocked',
                injectionCheck: 'blocked',
              },
            ],
          },
        ]}
        isActive={false}
        isDarkMode={false}
        research
      />,
    )
    fireEvent.click(getHeader())
    await waitFor(() =>
      expect(screen.getAllByText('Prompt injection detected')).toHaveLength(2),
    )
    expect(
      screen.getByRole('button', { name: 'Download blocked' }),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Downloaded 0 files/)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Download blocked' }))
    expect(screen.getByText('evil.test/report.pdf')).toHaveClass('line-through')

    rerender(
      <WorkProcess
        blocks={[
          thinking('t0'),
          {
            type: 'web_download',
            id: 'd_check_blocked',
            downloads: [
              {
                id: 'd_check_blocked',
                url: 'https://evil.test/sneaky.pdf',
                status: 'completed',
                injectionCheck: 'blocked',
              },
            ],
          },
        ]}
        isActive={false}
        isDarkMode={false}
        research
      />,
    )
    const blockedToggle = screen.getByRole('button', {
      name: 'Download blocked',
    })
    fireEvent.click(blockedToggle)
    expect(blockedToggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('evil.test/sneaky.pdf')).toHaveClass('line-through')

    rerender(
      <WorkProcess
        blocks={[
          thinking('t0'),
          {
            type: 'web_download',
            id: 'd_failed',
            downloads: [
              {
                id: 'd_failed',
                url: 'https://sec.test/missing.pdf',
                status: 'failed',
              },
            ],
          },
        ]}
        isActive={false}
        isDarkMode={false}
        research
      />,
    )
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Download failed' }),
      ).toBeInTheDocument(),
    )
    expect(screen.queryByText(/Downloaded 0 files/)).toBeNull()

    rerender(
      <WorkProcess
        blocks={[
          thinking('t0'),
          {
            type: 'web_download',
            id: 'd_unavail',
            downloads: [
              {
                id: 'd_unavail',
                url: 'https://sec.test/unscreened.pdf',
                status: 'failed',
                injectionCheck: 'unavailable',
              },
            ],
          },
        ]}
        isActive={false}
        isDarkMode={false}
        research
      />,
    )
    await waitFor(() =>
      expect(screen.getAllByText('Check unavailable')).toHaveLength(2),
    )
    expect(
      screen.getByRole('button', { name: 'Download failed' }),
    ).toBeInTheDocument()
  })
})

describe('WorkProcess while the run is active', () => {
  it('shows the in-flight search instead of a duration', () => {
    const { container } = renderWork(
      [
        thinking('t0'),
        search('s1', {
          state: { query: 'latest news', status: 'searching' },
        }),
      ],
      true,
    )
    const header = getHeader()
    expect(header).toHaveTextContent('Searching the web for "latest news"')
    expect(container).not.toHaveTextContent(/Worked/)
  })

  it('shows the running URL fetch label', () => {
    renderWork(
      [
        search('s0'),
        {
          type: 'url_fetches',
          id: 'u1',
          fetches: [
            { id: 'f1', url: 'https://a.example', status: 'completed' },
            { id: 'f2', url: 'https://b.example', status: 'fetching' },
          ],
        },
      ],
      true,
    )
    expect(getHeader()).toHaveTextContent('Reading 2 links')
  })

  it('shows "Working" between steps, timed from when it first showed without a start', () => {
    vi.useFakeTimers()
    renderWork([thinking('t0'), search('s1')], true)
    expect(getHeader()).toHaveAccessibleName('Working 0s')

    act(() => vi.advanceTimersByTime(3_000))

    expect(getHeader()).toHaveAccessibleName('Working 3s')
  })

  it("shows the active thought's summary in the header and in its step", () => {
    renderWork(
      [
        search('s0'),
        thinking('t1', {
          content: longThought,
          isThinking: true,
          summary: 'Weighing the tradeoffs',
        }),
      ],
      true,
    )

    expect(getHeader()).toHaveTextContent('Weighing the tradeoffs')
    expect(screen.getAllByText('Weighing the tradeoffs')).toHaveLength(2)
  })

  it('times the run from its first start and each step from its own, until they end', () => {
    vi.useFakeTimers({ now: 10_000 })
    const { rerender } = renderWork(
      [
        thinking('t0', { startedAt: 2_000, endedAt: 4_000 }),
        search('s1', {
          startedAt: 4_000,
          state: { query: 'q', status: 'searching' },
        }),
      ],
      true,
    )
    const header = getHeader()
    const step = screen.getByRole('button', {
      name: 'Searching the web for "q" 6s',
    })
    expect(header).toHaveAccessibleName('Searching the web for "q" 8s')

    act(() => vi.advanceTimersByTime(53_000))

    expect(header).toHaveAccessibleName('Searching the web for "q" 1m 1s')
    expect(step).toHaveAccessibleName('Searching the web for "q" 59s')

    rerender(
      <WorkProcess
        blocks={[
          thinking('t0', { startedAt: 2_000, endedAt: 4_000 }),
          search('s1', { startedAt: 4_000, endedAt: 63_000 }),
        ]}
        isActive={false}
        isDarkMode={false}
      />,
    )

    expect(header).toHaveAccessibleName('Thought and searched the web')
    expect(step).toHaveAccessibleName('Searched the web for "query s1"')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('shows live subtopic progress notes and file downloads in the active header', () => {
    const { rerender } = render(
      <WorkProcess
        blocks={[
          thinking('t0'),
          {
            type: 'web_download',
            id: 'd1',
            downloads: [
              {
                id: 'd1',
                url: 'https://uscg.test/lighthouses.pdf',
                status: 'downloading',
              },
            ],
          },
        ]}
        isActive={true}
        isDarkMode={false}
        research
      />,
    )
    expect(getHeader()).toHaveTextContent('Downloading 1 file')

    rerender(
      <WorkProcess
        blocks={[
          thinking('t0'),
          {
            type: 'research_subtopics',
            id: 'sub1',
            status: 'running',
            tasks: [
              { id: 'eu', title: 'EU filings', status: 'running' },
              { id: 'us', title: 'US filings', status: 'running' },
            ],
            progressNotes: ['[EU filings] Searching: AI Act Annex III'],
          },
        ]}
        isActive={true}
        isDarkMode={false}
        research
      />,
    )
    expect(getHeader()).toHaveTextContent('Researching 2 subtopics')
    expect(getHeader()).toHaveTextContent(
      '[EU filings] Searching: AI Act Annex III',
    )
  })

  it('places a center dot on both sides of the Bunker step count only while elapsed time is shown', () => {
    vi.useFakeTimers({ now: 25_000 })
    const { unmount } = render(
      <WorkProcess
        blocks={[
          {
            type: 'bunker_step',
            id: 'b1',
            tool: 'remote_bash',
            summary: 'Checking a wave interference frame',
            status: 'running',
            startedAt: 2_000,
          },
        ]}
        isActive={true}
        runningSteps={6}
        isDarkMode={false}
      />,
    )
    const workHeader = getHeader()
    expect(workHeader.textContent).toBe(
      'Working within a Tinfoil Bunker ·6 steps· 23s',
    )
    expect(workHeader).toHaveAccessibleName(
      'Working within a Tinfoil Bunker 6 steps 23s',
    )
    unmount()

    const { rerender } = render(
      <BunkerStepProcess
        step={{
          type: 'bunker_step',
          id: 'b1',
          tool: 'remote_bash',
          summary: 'Checking a wave interference frame',
          status: 'running',
          startedAt: 2_000,
        }}
        alone
        runningSteps={6}
      />,
    )
    const runningStep = getHeader()
    expect(runningStep.textContent).toBe(
      'Working within a Tinfoil Bunker ·6 steps· 23s Checking a wave interference frame',
    )
    expect(runningStep).toHaveAccessibleName(
      'Working within a Tinfoil Bunker 6 steps 23s Checking a wave interference frame',
    )

    rerender(
      <BunkerStepProcess
        step={{
          type: 'bunker_step',
          id: 'b1',
          tool: 'remote_bash',
          summary: 'Checking a wave interference frame',
          status: 'completed',
          startedAt: 2_000,
          endedAt: 25_000,
        }}
        alone
        runningSteps={6}
      />,
    )
    const completedStep = getHeader()
    expect(completedStep.textContent).toBe(
      'Worked in a Tinfoil Bunker ·6 steps Checking a wave interference frame',
    )
    expect(completedStep).toHaveAccessibleName(
      'Worked in a Tinfoil Bunker 6 steps Checking a wave interference frame',
    )
  })
})
