import type {
  ResearchSubtopicTask,
  TimelineResearchSubtopicsBlock,
} from '@/components/chat/types'
import { TfCheckmark, TfXmarkCircle } from '@tinfoilsh/tinfoil-icons'
import { memo, useId, useState } from 'react'
import { PiSpinner } from 'react-icons/pi'
import { StepDetails, StepHeader } from './WorkStep'

const subtopicsNoun = (count: number) =>
  `${count} subtopic${count === 1 ? '' : 's'}`

export function researchSubtopicsTitle(
  subtopics: TimelineResearchSubtopicsBlock,
): string {
  const count = subtopics.tasks.length
  switch (subtopics.status) {
    case 'running':
      return count > 0
        ? `Researching ${subtopicsNoun(count)}`
        : 'Delegating subtopics…'
    case 'completed':
      return count > 0
        ? `Researched ${subtopicsNoun(count)}`
        : 'Researched subtopics'
    case 'stopped':
      return count > 0
        ? `Researching ${subtopicsNoun(count)}`
        : 'Delegating subtopics'
    case 'failed':
      return 'Subtopic research did not finish'
  }
}

export function ResearchSubtopicsLabel({
  subtopics,
}: {
  subtopics: TimelineResearchSubtopicsBlock
}) {
  return (
    <span>
      <span className="font-medium">{researchSubtopicsTitle(subtopics)}</span>
      {subtopics.status === 'stopped' && (
        <span className="font-normal"> — stopped</span>
      )}
    </span>
  )
}

function formatTaskSummary(task: ResearchSubtopicTask): string | null {
  if (task.status === 'running') return task.latestNote ?? null
  if (task.status === 'failed') return 'Failed'
  if (task.status === 'stopped') return 'Stopped'
  const parts: string[] = []
  if (task.searches !== undefined)
    parts.push(`${task.searches} search${task.searches === 1 ? '' : 'es'}`)
  if (task.pagesRead !== undefined)
    parts.push(`${task.pagesRead} page${task.pagesRead === 1 ? '' : 's'}`)
  if (task.commandsRun !== undefined && task.commandsRun > 0)
    parts.push(
      `${task.commandsRun} command${task.commandsRun === 1 ? '' : 's'}`,
    )
  return parts.length > 0 ? parts.join(' · ') : (task.latestNote ?? null)
}

function TaskStatusIcon({
  status,
}: {
  status: ResearchSubtopicTask['status']
}) {
  if (status === 'running') {
    return (
      <PiSpinner
        className="h-3.5 w-3.5 shrink-0 animate-spin text-content-primary/50"
        aria-hidden="true"
      />
    )
  }
  if (status === 'failed') {
    return (
      <TfXmarkCircle
        className="h-3.5 w-3.5 shrink-0 text-destructive/80"
        aria-hidden="true"
      />
    )
  }
  return (
    <TfCheckmark
      className={`h-3.5 w-3.5 shrink-0 ${status === 'completed' ? 'text-highlight' : 'text-content-muted'}`}
      aria-hidden="true"
    />
  )
}

interface ResearchSubtopicsProcessProps {
  subtopics: TimelineResearchSubtopicsBlock
  inGroup?: boolean
}

export const ResearchSubtopicsProcess = memo(function ResearchSubtopicsProcess({
  subtopics,
  inGroup = false,
}: ResearchSubtopicsProcessProps) {
  const [isExpanded, setIsExpanded] = useState(false)
  const detailsId = useId()
  const latestNote = subtopics.progressNotes.at(-1)
  const hasDetails =
    subtopics.tasks.length > 0 || subtopics.progressNotes.length > 0

  return (
    <div>
      <StepHeader
        label={<ResearchSubtopicsLabel subtopics={subtopics} />}
        detail={subtopics.status === 'running' ? latestNote : undefined}
        isRunning={subtopics.status === 'running'}
        startedAt={subtopics.startedAt}
        isExpanded={isExpanded}
        onToggle={() => setIsExpanded((v) => !v)}
        detailsId={hasDetails ? detailsId : undefined}
        labelClassName={
          subtopics.status === 'failed' ? 'text-destructive/80' : undefined
        }
      />

      {hasDetails && (
        <StepDetails
          id={detailsId}
          isExpanded={isExpanded}
          inGroup={inGroup}
          boxClassName="divide-y divide-border-subtle"
        >
          <div
            className={
              inGroup
                ? 'flex flex-col gap-1'
                : 'flex flex-col gap-1 px-3 py-1.5'
            }
          >
            {subtopics.tasks.map((task) => {
              const summary = formatTaskSummary(task)
              return (
                <div
                  key={task.id}
                  className="flex min-h-7 items-start gap-2 py-1 text-sm"
                >
                  <span className="flex h-5 shrink-0 items-center">
                    <TaskStatusIcon status={task.status} />
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span
                      className={`font-medium ${
                        task.status === 'failed'
                          ? 'text-destructive/80'
                          : 'text-content-primary/70'
                      }`}
                    >
                      {task.title}
                    </span>
                    {summary && (
                      <span className="text-xs text-content-primary/50">
                        {summary}
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
            {subtopics.progressNotes.length > 0 && (
              <ul
                aria-label="Subtopic progress"
                className={`flex flex-col gap-0.5 text-xs text-content-primary/50 ${
                  subtopics.tasks.length > 0
                    ? 'mt-1 border-t border-border-subtle pt-1.5'
                    : ''
                }`}
              >
                {subtopics.progressNotes.map((note, index) => (
                  <li key={`${index}-${note}`} className="truncate">
                    {note}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </StepDetails>
      )}
    </div>
  )
})
