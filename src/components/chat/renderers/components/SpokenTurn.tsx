import { cn } from '@/components/ui/utils'
import {
  speakerShade,
  type SpokenPart,
} from '@/services/harness/voice-speakers'
import { USER_MESSAGE_BUBBLE_CLASS_NAME } from '@tinfoil/chat-ui/message'

/**
 * A spoken turn in which more than one person is heard: each one's words in
 * a bubble of their own, set apart by a shade of blue, green or gray. The
 * first speaker's words look as typed ones do. Nobody is named on the page;
 * who spoke is said only to assistive technology. Words the voice session
 * took as not said to the assistant are dimmed.
 */
export function SpokenTurn({ parts }: { parts: SpokenPart[] }) {
  return (
    <div className="flex flex-col items-end gap-2">
      {parts.map((part, index) => {
        const shade = speakerShade(part.speaker)
        return (
          <div
            key={index}
            data-speaker-shade={shade}
            data-overheard={part.overheard}
            className={cn(
              'max-w-full whitespace-pre-wrap break-words text-base leading-relaxed transition-opacity duration-500',
              part.overheard && 'opacity-50',
              shade
                ? 'rounded-site-lg bg-speaker-shade px-4 py-2 text-brand-dark shadow-sm'
                : cn(USER_MESSAGE_BUBBLE_CLASS_NAME, 'text-content-primary'),
            )}
          >
            <span className="sr-only">
              Speaker {part.speaker}
              {part.overheard && ', not to the assistant'}:{' '}
            </span>
            {part.text}
          </div>
        )
      })}
    </div>
  )
}
