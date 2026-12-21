import { cn } from '@/components/ui/utils'
import { useProfileSetting } from '@/services/harness/provider'
import {
  speakerAccent,
  type SpokenPart,
} from '@/services/harness/voice-speakers'
import { DEFAULT_ACCENT, normalizeAccent } from '@tinfoil/chat-ui/accent'
import { USER_MESSAGE_BUBBLE_CLASS_NAME } from '@tinfoil/chat-ui/message'

/**
 * A spoken turn in which more than one person is heard: each one's words in
 * a bubble of their own, set apart by the soft shade of one of the chat's
 * accent colors. The first speaker's words look as typed ones do. Nobody is
 * named on the page; who spoke is said only to assistive technology.
 */
export function SpokenTurn({ parts }: { parts: SpokenPart[] }) {
  const [accent] = useProfileSetting<string>('accent', DEFAULT_ACCENT)
  const own = normalizeAccent(accent)
  return (
    <div className="flex w-full flex-col items-end gap-2 px-4 pb-8 pt-2">
      {parts.map((part, index) => {
        const other = speakerAccent(part.speaker, own)
        return (
          <div
            key={index}
            data-accent={other}
            className={cn(
              'max-w-[95%] whitespace-pre-wrap break-words text-base leading-relaxed',
              other
                ? 'rounded-site-lg bg-accent-soft px-4 py-2 text-brand-dark shadow-sm'
                : cn(USER_MESSAGE_BUBBLE_CLASS_NAME, 'text-content-primary'),
            )}
          >
            <span className="sr-only">Speaker {part.speaker}: </span>
            {part.text}
          </div>
        )
      })}
    </div>
  )
}
