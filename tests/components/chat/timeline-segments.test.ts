import {
  segmentTimeline,
  visibleOutputContent,
} from '@/components/chat/renderers/default/timeline-segments'
import type { TimelineBlock } from '@/components/chat/types'
import { describe, expect, it } from 'vitest'

const thinking = (id: string, content = 'thought'): TimelineBlock => ({
  type: 'thinking',
  id,
  content,
  isThinking: false,
  duration: 1,
})
const search = (id: string): TimelineBlock => ({
  type: 'web_search',
  id,
  state: { query: id, status: 'completed', sources: [] },
})
const bunker = (id: string, summary = 'Running script'): TimelineBlock => ({
  type: 'bunker_step',
  id,
  tool: 'remote_bash',
  summary,
  status: 'completed',
})
const content = (id: string, text: string): TimelineBlock => ({
  type: 'content',
  id,
  content: text,
})

describe('segmentTimeline', () => {
  it('collapses consecutive trace blocks into one work segment', () => {
    const timeline = [
      thinking('t0'),
      search('s1'),
      search('s2'),
      content('c3', 'Answer'),
    ]
    expect(segmentTimeline(timeline)).toEqual([
      {
        kind: 'work',
        key: 'work-t0',
        blocks: [timeline[0], timeline[1], timeline[2]],
      },
      { kind: 'block', block: timeline[3], blockIndex: 3 },
    ])
  })

  it('does not split a run on whitespace-only content between tool calls', () => {
    const timeline = [search('s0'), content('c1', '\n\n'), search('s2')]
    const segments = segmentTimeline(timeline)
    expect(segments).toEqual([
      { kind: 'work', key: 'work-s0', blocks: [timeline[0], timeline[2]] },
    ])
  })

  it('leaves a lone trace block as a plain block with its timeline index', () => {
    const timeline = [content('c0', 'Intro'), search('s1'), content('c2', 'A')]
    expect(segmentTimeline(timeline)).toEqual([
      { kind: 'block', block: timeline[0], blockIndex: 0 },
      { kind: 'block', block: timeline[1], blockIndex: 1 },
      { kind: 'block', block: timeline[2], blockIndex: 2 },
    ])
  })

  it("shows a research's lone step as a run", () => {
    const timeline = [thinking('t0'), content('c1', 'Report')]
    expect(segmentTimeline(timeline, true)).toEqual([
      { kind: 'work', key: 'work-t0', blocks: [timeline[0]] },
      { kind: 'block', block: timeline[1], blockIndex: 1 },
    ])
  })

  it('ends a run at answer text and GenUI widgets', () => {
    const widget: TimelineBlock = {
      type: 'tool_call',
      id: 'w2',
      toolCallId: 'call-1',
      name: 'chart',
      arguments: '{}',
    }
    const timeline = [
      thinking('t0'),
      search('s1'),
      widget,
      search('s3'),
      thinking('t4'),
      content('c5', 'Done'),
    ]
    expect(segmentTimeline(timeline).map((s) => s.kind)).toEqual([
      'work',
      'block',
      'work',
      'block',
    ])
  })

  it('skips closed empty thinking blocks without breaking the run', () => {
    const timeline = [search('s0'), thinking('t1', '   '), search('s2')]
    expect(segmentTimeline(timeline)).toEqual([
      { kind: 'work', key: 'work-s0', blocks: [timeline[0], timeline[2]] },
    ])
  })

  it('keeps an empty but still-open thinking block visible', () => {
    const open: TimelineBlock = {
      type: 'thinking',
      id: 't1',
      content: '',
      isThinking: true,
    }
    const timeline = [search('s0'), open]
    expect(segmentTimeline(timeline)).toEqual([
      { kind: 'work', key: 'work-s0', blocks: [timeline[0], open] },
    ])
  })

  it('folds intermediate narration between trace blocks into one work segment', () => {
    const timeline = [
      thinking('t0'),
      bunker('b1', 'Rendering charts'),
      content('c2', 'That crop caught only the bottom.'),
      thinking('t3'),
      bunker('b4', 'Fixing layout'),
      content('c5', 'All six files are written.'),
      bunker('b6', 'Exporting charts'),
      content('c7', 'Here are your six charts.'),
    ]
    expect(segmentTimeline(timeline)).toEqual([
      {
        kind: 'work',
        key: 'work-t0',
        blocks: timeline.slice(0, 7),
      },
      { kind: 'block', block: timeline[7], blockIndex: 7 },
    ])

    // Text before any trace block has started (such as a continued reply) stays visible.
    const leading = [
      content('c0', 'Earlier answer.'),
      thinking('t1', 'Weighing whether to add more'),
    ]
    expect(segmentTimeline(leading)).toEqual([
      { kind: 'block', block: leading[0], blockIndex: 0 },
      { kind: 'block', block: leading[1], blockIndex: 1 },
    ])
  })

  it('keeps text before a GenUI widget outside the work segment', () => {
    const widget: TimelineBlock = {
      type: 'tool_call',
      id: 'w3',
      toolCallId: 'call-3',
      name: 'render_artifact_preview',
      arguments: '{}',
    }
    const timeline = [
      bunker('b0', 'Generating page'),
      content('c1', 'Drafting layout.'),
      bunker('b2', 'Publishing page'),
      content('c3', 'Here is the interactive preview:'),
      widget,
      content('c4', 'Let me know if you want edits.'),
    ]
    expect(segmentTimeline(timeline)).toEqual([
      {
        kind: 'work',
        key: 'work-b0',
        blocks: [timeline[0], timeline[1], timeline[2]],
      },
      { kind: 'block', block: timeline[3], blockIndex: 3 },
      { kind: 'block', block: timeline[4], blockIndex: 4 },
      { kind: 'block', block: timeline[5], blockIndex: 5 },
    ])
  })

  it('extracts visible output with blank-line separation across work and widget boundaries', () => {
    const widget: TimelineBlock = {
      type: 'tool_call',
      id: 'w1',
      toolCallId: 'call-w1',
      name: 'render_chart',
      arguments: '{}',
    }
    const timeline = [
      content('lead', 'Intro.'),
      search('s0'),
      content('mid', 'Working on step 2.'),
      search('s1'),
      content('beforeWidget', 'Here is the chart:'),
      widget,
      content('end1', 'Final '),
      content('end2', 'answer.'),
    ]
    const segments = segmentTimeline(timeline)
    expect(
      visibleOutputContent(
        segments,
        'Intro.Working on step 2.Here is the chart:Final answer.',
      ),
    ).toBe('Intro.\n\nHere is the chart:\n\nFinal answer.')

    const acrossWidgetOnly = segmentTimeline([
      content('c0', 'Before widget.'),
      widget,
      content('c1', 'After widget.'),
    ])
    expect(
      visibleOutputContent(acrossWidgetOnly, 'Before widget.After widget.'),
    ).toBe('Before widget.\n\nAfter widget.')

    const onlyFolded = segmentTimeline([
      search('s0'),
      content('c1', 'Stopped mid-work.'),
      search('s2'),
    ])
    expect(visibleOutputContent(onlyFolded, 'Stopped mid-work.')).toBe('')

    const noTimelineText = segmentTimeline([search('s0')])
    expect(visibleOutputContent(noTimelineText, 'Raw fallback')).toBe(
      'Raw fallback',
    )
  })

  it('folds web_download, research_subtopics, research_steer, Bunker steps and closing thoughts into one research work box without leaking mid-run commentary', () => {
    const download: TimelineBlock = {
      type: 'web_download',
      id: 'd1',
      downloads: [
        {
          id: 'd1',
          url: 'https://uscg.test/lighthouses.pdf',
          status: 'completed',
        },
      ],
    }
    const subtopics: TimelineBlock = {
      type: 'research_subtopics',
      id: 'sub1',
      status: 'completed',
      tasks: [
        {
          id: 'maine',
          title: 'Maine coast',
          status: 'completed',
          searches: 3,
          pagesRead: 4,
        },
      ],
      progressNotes: ['[Maine coast] completed (3 searches, 4 pages)'],
    }
    const steer: TimelineBlock = {
      type: 'research_steer',
      id: 'st1',
      content: 'Also check decommissioned stations',
    }
    const viewImage: TimelineBlock = {
      type: 'bunker_step',
      id: 'v1',
      tool: 'bunker_view_image',
      summary: 'Inspecting chart',
      status: 'completed',
    }
    const publishStep: TimelineBlock = {
      type: 'bunker_step',
      id: 'pub1',
      tool: 'bunker_publish_artifact',
      summary: 'Publishing report',
      status: 'completed',
    }
    const reportWidget: TimelineBlock = {
      type: 'tool_call',
      id: 'art1',
      toolCallId: 'art1',
      name: 'render_artifact_preview',
      arguments: '{"title":"Maine lighthouses"}',
      result: { artifactId: 'a1' },
    }
    const exportStep: TimelineBlock = {
      type: 'bunker_step',
      id: 'exp1',
      tool: 'bunker_export',
      summary: 'Exporting CSV table',
      status: 'completed',
    }
    const timeline: TimelineBlock[] = [
      thinking('t0', 'Plan'),
      search('s1'),
      download,
      subtopics,
      steer,
      bunker('b1', 'Cross-checking archived PDFs'),
      viewImage,
      content('mid1', 'Assembling report.md in the Bunker now.'),
      publishStep,
      content('mid2', 'Publishing the artifact preview.'),
      reportWidget,
      exportStep,
      thinking('t_close', 'Summarize key findings for the user.'),
      content('final', 'Maine has 65 lighthouses. Full report is above.'),
    ]

    const segments = segmentTimeline(timeline, true)
    expect(segments).toEqual([
      {
        kind: 'work',
        key: 'work-t0',
        blocks: [
          timeline[0],
          timeline[1],
          download,
          subtopics,
          steer,
          timeline[5],
          viewImage,
          timeline[7],
          publishStep,
          timeline[9],
          exportStep,
          timeline[12],
        ],
      },
      { kind: 'block', block: reportWidget, blockIndex: 10 },
      { kind: 'block', block: timeline[13], blockIndex: 13 },
    ])
    expect(
      visibleOutputContent(
        segments,
        'Assembling report.md in the Bunker now.Publishing the artifact preview.Maine has 65 lighthouses. Full report is above.',
      ),
    ).toBe('Maine has 65 lighthouses. Full report is above.')
  })
})
