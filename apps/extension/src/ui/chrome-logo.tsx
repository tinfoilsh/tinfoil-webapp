import { cn } from '@tinfoil/chat-ui/utils'

// Chrome's logo, which marks what Tinfoil does in the browser. It pulses
// while that is under way.
export function ChromeLogo({
  className,
  active = false,
}: {
  className?: string
  active?: boolean
}) {
  return (
    <img
      src="/chrome.svg"
      alt=""
      className={cn(
        'h-4 w-4 flex-none',
        active && 'animate-pulse motion-reduce:animate-none',
        className,
      )}
    />
  )
}
