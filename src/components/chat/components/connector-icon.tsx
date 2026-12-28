import { Favicon } from '@/components/ui/favicon'
import { cn } from '@/components/ui/utils'
import { useConnectorCatalog } from '@/hooks/use-connector-catalog'
import { isGitHubConnector } from '@/services/harness/connectors'
import { FaGithub } from 'react-icons/fa'

// A connector's icon: its site's favicon, which the harness looks up, or
// the first letter of its name until then and when there is none.
export function ConnectorIcon({
  url,
  name,
  className = 'h-4 w-4',
}: {
  url: string
  name: string
  className?: string
}) {
  const { catalog } = useConnectorCatalog()
  if (isGitHubConnector(url)) {
    return (
      <FaGithub
        aria-hidden="true"
        className={cn('shrink-0 text-content-primary', className)}
      />
    )
  }
  const initial = (
    <span
      aria-hidden="true"
      className={cn(
        'flex shrink-0 items-center justify-center rounded-sm bg-surface-muted text-[10px] font-semibold uppercase text-content-secondary',
        className,
      )}
    >
      {name.trim().charAt(0)}
    </span>
  )
  // Wait for the site mapping so a failed or pending import never sends
  // a catalog plugin's MCP hostname to the favicon service.
  if (!catalog) return initial
  return (
    <Favicon
      url={catalog.websites.get(url) ?? url}
      className={cn('shrink-0 rounded-sm', className)}
      placeholder={initial}
      fallback={initial}
    />
  )
}
