import { Favicon } from '@/components/ui/favicon'
import { cn } from '@/components/ui/utils'
import { useConnectorCatalog } from '@/hooks/use-connector-catalog'
import { SiExcalidraw, SiNotion } from 'react-icons/si'

// These catalog sites return no favicon or the hosting site's logo.
const BUNDLED_ICONS = new Map([
  ['notion', SiNotion],
  ['excalidraw-app-demo', SiExcalidraw],
])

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
  const catalog = useConnectorCatalog()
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
  if (!catalog) return initial
  const entry = catalog.byUrl.get(url)
  const Icon = entry && BUNDLED_ICONS.get(entry.id)
  if (Icon)
    return (
      <Icon
        aria-hidden="true"
        className={cn('shrink-0 text-content-primary', className)}
      />
    )
  return (
    <Favicon
      url={entry?.website ?? url}
      className={cn('shrink-0 rounded-sm', className)}
      placeholder={initial}
      fallback={initial}
    />
  )
}
