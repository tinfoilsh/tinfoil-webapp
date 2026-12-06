import { cn } from '@/components/ui/utils'
import { PiSquaresFour } from 'react-icons/pi'
import { CONSTANTS } from '../constants'
import type { SuggestedQuestion } from '../hooks/use-suggested-questions'

const chipClassName =
  'inline-flex max-w-full items-center gap-2 rounded-lg border border-border-subtle bg-surface-chat-background px-3 py-2.5 text-left text-sm text-content-secondary transition-colors hover:bg-surface-chat hover:text-content-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-chat-background md:py-1.5'

type SuggestedQuestionsProps = {
  questions: readonly SuggestedQuestion[]
  onAsk: (question: string) => void
  // Without it, the Prompts chip is left out.
  onOpenLibrary?: () => void
  // Hides the suggestions but keeps their space, so what is around them
  // stays put.
  hidden?: boolean
  className?: string
}

export function SuggestedQuestions({
  questions,
  onAsk,
  onOpenLibrary,
  hidden = false,
  className,
}: SuggestedQuestionsProps) {
  return (
    <div
      className={cn('flex flex-col items-start gap-2', className)}
      style={hidden ? { visibility: 'hidden' } : undefined}
    >
      <ul
        aria-label="Suggested questions"
        className="flex max-w-full flex-col items-start gap-2"
      >
        {questions.map(({ id, text, Icon }) => (
          <li key={id} className="max-w-full">
            <button
              type="button"
              onClick={() => onAsk(text)}
              className={chipClassName}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{text}</span>
            </button>
          </li>
        ))}
      </ul>
      {onOpenLibrary && (
        <button
          type="button"
          onClick={onOpenLibrary}
          aria-haspopup="dialog"
          className={chipClassName}
        >
          <PiSquaresFour className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{CONSTANTS.PROMPT_LIBRARY_LABEL}</span>
        </button>
      )}
    </div>
  )
}
