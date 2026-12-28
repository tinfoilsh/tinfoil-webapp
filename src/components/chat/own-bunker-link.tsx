import { BUNKERS_URL } from '@/constants/external-links'

// Where a job or a file too large for the chat's own Bunker can go.
export function OwnBunkerLink() {
  return (
    <a
      href={BUNKERS_URL}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      className="underline underline-offset-2"
    >
      a Bunker of your own
    </a>
  )
}
