// Validates that a harness-supplied destination URL uses HTTPS before rendering
// a link to it.
export function safeHttpsUrl(href?: string): string | undefined {
  if (!href) return undefined
  try {
    return new URL(href).protocol === 'https:' ? href : undefined
  } catch {
    return undefined
  }
}

// Where a job or a file too large for the chat's own Bunker can go.
export function OwnBunkerLink({ href }: { href: string }) {
  const safe = safeHttpsUrl(href)
  if (!safe) return null
  return (
    <a
      href={safe}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      className="underline underline-offset-2"
    >
      a Bunker of your own
    </a>
  )
}
