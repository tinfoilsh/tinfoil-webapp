import { cn } from '@/components/ui/utils'
import type { useConnectors } from '@/hooks/use-connectors'
import { useToast } from '@/hooks/use-toast'
import {
  describeConnectorError,
  isConnected,
  toolPermission,
  toolPermissions,
} from '@/services/harness/connectors'
import type { Connector, ConnectorChanges } from '@/services/harness/types'
import {
  FloatingNode,
  FloatingTree,
  autoUpdate,
  flip,
  offset,
  safePolygon,
  shift,
  useDismiss,
  useFloating,
  useFloatingNodeId,
  useHover,
  useInteractions,
} from '@floating-ui/react'
import { SwitchTrack } from '@tinfoil/chat-ui/toggle-switch'
import {
  TfChevronLeft,
  TfChevronRight,
  TfDocument,
  TfExternalLink,
  TfMagnifyingGlass,
  TfPlugins,
} from '@tinfoilsh/tinfoil-icons'
import { TfPluginsAnimated } from '@tinfoilsh/tinfoil-icons/animated'
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { PiSpinner } from 'react-icons/pi'
import { ConnectorIcon } from './components/connector-icon'
import { CONSTANTS } from './constants'

const PANEL_GAP = 4
const VIEWPORT_MARGIN = 8
const COMPACT_MENU = `(max-width: ${CONSTANTS.MOBILE_BREAKPOINT - 1}px)`
const MENU_ROW =
  'flex min-w-0 items-center gap-3 px-3 py-2 text-left text-sm text-content-primary'
const PANEL =
  'fixed z-50 flex max-h-[min(24rem,calc(var(--app-height,100dvh)-1rem))] w-72 max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface-chat shadow-lg'

function watchWidth(notify: () => void) {
  const media = window.matchMedia(COMPACT_MENU)
  media.addEventListener('change', notify)
  return () => media.removeEventListener('change', notify)
}

const compactMenu = () => window.matchMedia(COMPACT_MENU).matches

function focusPanel(panel: HTMLElement | null) {
  panel
    ?.querySelector<HTMLElement>('input, select')
    ?.focus({ preventScroll: true })
}

function Submenu({
  label,
  compact,
  open,
  setOpen,
  toggle,
  children,
}: {
  label: string
  compact: boolean
  open: boolean
  setOpen: (open: boolean) => void
  toggle?: ReactNode
  children: ReactNode
}) {
  const id = useId()
  const nodeId = useFloatingNodeId()
  const trigger = useRef<HTMLButtonElement>(null)
  const focusTarget = useRef<'panel' | 'trigger' | null>(null)
  const role = toggle ? 'dialog' : 'menu'
  const { refs, context, floatingStyles } = useFloating({
    nodeId,
    open,
    onOpenChange: setOpen,
    strategy: 'fixed',
    placement: 'right-start',
    middleware: [
      offset(PANEL_GAP),
      flip({ padding: VIEWPORT_MARGIN, crossAxis: false }),
      shift({ padding: VIEWPORT_MARGIN, crossAxis: true }),
    ],
    whileElementsMounted: autoUpdate,
  })
  const hover = useHover(context, {
    enabled: !compact,
    mouseOnly: true,
    handleClose: safePolygon(),
  })
  const dismiss = useDismiss(context, { escapeKey: false })
  const { getReferenceProps, getFloatingProps } = useInteractions([
    hover,
    dismiss,
  ])
  useLayoutEffect(() => {
    if (open && focusTarget.current === 'panel')
      focusPanel(refs.floating.current)
    if (!open && focusTarget.current === 'trigger')
      trigger.current?.focus({ preventScroll: true })
    focusTarget.current = null
  }, [open, refs.floating])
  const enter = (focus: boolean) => {
    if (open) {
      if (focus) focusPanel(refs.floating.current)
    } else {
      if (focus) focusTarget.current = 'panel'
      setOpen(true)
    }
  }
  const back = () => {
    focusTarget.current = 'trigger'
    setOpen(false)
  }

  return (
    <FloatingNode id={nodeId}>
      <div
        ref={refs.setReference}
        className={cn(
          'flex items-center hover:bg-surface-chat-background',
          toggle && 'rounded-md',
          open && 'bg-surface-chat-background',
        )}
        {...getReferenceProps({
          onKeyDown(event) {
            if (event.key !== 'ArrowRight') return
            event.preventDefault()
            enter(true)
          },
        })}
      >
        {toggle}
        <button
          ref={trigger}
          type="button"
          role="menuitem"
          aria-label={label}
          aria-haspopup={role}
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onClick={(event) => enter(!compact || event.detail === 0)}
          className={cn(
            MENU_ROW,
            toggle
              ? 'self-stretch rounded-md px-2 hover:bg-surface-raised'
              : 'w-full',
          )}
        >
          {!toggle && (
            <>
              <TfPluginsAnimated
                className="h-5 w-5 text-content-secondary"
                aria-hidden
              />
              <span className="flex-1">{label}</span>
            </>
          )}
          <TfChevronRight className="h-4 w-4 text-content-muted" aria-hidden />
        </button>
      </div>
      {open &&
        createPortal(
          <div
            id={id}
            ref={refs.setFloating}
            role={role}
            aria-label={label}
            className={cn(
              PANEL,
              toggle && 'w-80',
              compact &&
                'inset-x-0 bottom-3 mx-auto w-96 pb-[env(safe-area-inset-bottom)] has-[[aria-expanded=true]]:hidden',
            )}
            style={compact ? undefined : floatingStyles}
            {...getFloatingProps({
              onKeyDown(event) {
                if (
                  event.key === 'Escape' ||
                  (event.key === 'ArrowLeft' &&
                    !(event.target instanceof HTMLInputElement))
                ) {
                  event.stopPropagation()
                  event.preventDefault()
                  back()
                } else if (toggle && event.key === 'Tab') {
                  const controls =
                    event.currentTarget.querySelectorAll('button, select')
                  const end = event.shiftKey
                    ? controls[0]
                    : controls[controls.length - 1]
                  if (event.target !== end) event.stopPropagation()
                } else if (toggle || event.key === 'ArrowRight') {
                  event.stopPropagation()
                }
              },
            })}
          >
            {(toggle || compact) && (
              <button
                type="button"
                role={toggle ? undefined : 'menuitem'}
                className={cn(
                  MENU_ROW,
                  'shrink-0 border-b border-border-subtle font-medium',
                )}
                onClick={back}
                aria-label={`Back from ${label}`}
              >
                <TfChevronLeft className="h-4 w-4 shrink-0" aria-hidden />
                <span className="truncate">{label}</span>
              </button>
            )}
            {children}
          </div>,
          document.body,
        )}
    </FloatingNode>
  )
}

export function PluginsMenu({
  plugins,
  available,
  onManage,
}: {
  plugins: ReturnType<typeof useConnectors>
  available: boolean
  onManage: () => void
}) {
  const { connectors, list, listed, error } = plugins
  const { toast } = useToast()
  const compact = useSyncExternalStore(watchWidth, compactMenu, () => false)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [toolsFor, setToolsFor] = useState<string | null>(null)
  const [signingIn, setSigningIn] = useState<string | null>(null)
  const focusedSignIn = useRef<string | null>(null)
  const term = query.trim().toLowerCase()
  const matches = connectors.filter(({ name }) =>
    name.toLowerCase().includes(term),
  )
  const signIn = async (id: string) => {
    if (!available || signingIn !== null) return
    setSigningIn(id)
    try {
      await list.signIn(id)
    } catch (cause) {
      toast({
        title: 'Could not sign in to the plugin',
        description: describeConnectorError(cause),
        variant: 'destructive',
      })
    } finally {
      setSigningIn(null)
    }
  }
  const update = (id: string, changes: ConnectorChanges) => {
    if (!available || signingIn === id) return
    void list.update(id, changes).catch((cause) => {
      toast({
        title: 'Could not change the plugin',
        description: describeConnectorError(cause),
        variant: 'destructive',
      })
    })
  }

  return (
    <FloatingTree>
      <Submenu
        label={CONSTANTS.PLUGINS_LABEL}
        compact={compact}
        open={open}
        setOpen={(next) => {
          setOpen(next)
          if (!next) {
            focusedSignIn.current = null
            setQuery('')
            setToolsFor(null)
          }
        }}
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-border-subtle bg-surface-raised px-3 py-2.5 focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring">
          <TfMagnifyingGlass
            className="h-4 w-4 text-content-muted"
            aria-hidden
          />
          <input
            type="search"
            aria-label="Search plugins"
            placeholder="Search plugins"
            className="min-w-0 flex-1 bg-surface-raised text-base text-content-primary placeholder:text-content-muted focus:outline-none md:text-sm"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setToolsFor(null)
            }}
          />
        </div>
        <div
          className="min-h-0 overflow-y-auto overscroll-contain p-1"
          onScroll={() => setToolsFor(null)}
        >
          {!available && (
            <p className="px-3 py-2 text-xs text-content-muted">
              Plugins work only in chats saved to the cloud.
            </p>
          )}
          {available && !matches.length && (
            <p role="status" className="px-3 py-2 text-sm text-content-muted">
              {error ??
                (!listed
                  ? 'Loading plugins…'
                  : term
                    ? 'No matching plugins.'
                    : 'No plugins yet.')}
            </p>
          )}
          {matches.map((plugin) => {
            const connected = isConnected(plugin)
            const hasTools = available && connected && plugin.tools.length > 0
            const busy = signingIn === plugin.id
            const label = (
              <>
                <ConnectorIcon url={plugin.url} name={plugin.name} />
                <span className="min-w-0 flex-1 truncate" title={plugin.name}>
                  {plugin.name}
                </span>
              </>
            )
            const toggle = (
              <button
                key={plugin.id}
                ref={(button) => {
                  if (
                    button &&
                    connected &&
                    focusedSignIn.current === plugin.id
                  ) {
                    focusedSignIn.current = null
                    button.focus({ preventScroll: true })
                  }
                }}
                type="button"
                role="menuitemcheckbox"
                aria-label={plugin.name}
                aria-checked={plugin.enabled}
                aria-disabled={!available || busy}
                onClick={() => update(plugin.id, { enabled: !plugin.enabled })}
                className={cn(
                  MENU_ROW,
                  'rounded-md hover:bg-surface-chat-background aria-disabled:cursor-default aria-disabled:opacity-50',
                  connected ? 'w-full flex-1 pl-2' : 'shrink-0 p-1',
                  connected && (hasTools ? 'pr-1' : 'pr-9'),
                )}
              >
                {connected && label}
                <SwitchTrack checked={plugin.enabled} />
              </button>
            )
            if (!connected)
              return (
                <div key={plugin.id} className={cn(MENU_ROW, 'py-1 pl-2 pr-8')}>
                  {label}
                  <button
                    type="button"
                    role="menuitem"
                    aria-label={`Sign in to ${plugin.name}`}
                    aria-busy={busy}
                    aria-disabled={!available || signingIn !== null}
                    onFocus={() => {
                      focusedSignIn.current = plugin.id
                    }}
                    onBlur={() => {
                      focusedSignIn.current = null
                    }}
                    onClick={() => void signIn(plugin.id)}
                    className="relative inline-flex shrink-0 items-center justify-center rounded-md bg-primary px-2 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-ring active:bg-primary-active aria-disabled:cursor-default aria-disabled:opacity-50 md:py-1"
                  >
                    {busy && (
                      <PiSpinner
                        className="absolute h-3.5 w-3.5 animate-spin"
                        aria-hidden
                      />
                    )}
                    <span className={busy ? 'invisible' : undefined}>
                      Sign in
                    </span>
                  </button>
                  {toggle}
                </div>
              )
            if (!hasTools) return toggle
            return (
              <Submenu
                key={plugin.id}
                label={`${plugin.name} tools`}
                compact={compact}
                toggle={toggle}
                open={toolsFor === plugin.id}
                setOpen={(next) =>
                  setToolsFor((current) =>
                    next ? plugin.id : current === plugin.id ? null : current,
                  )
                }
              >
                <PluginTools plugin={plugin} update={update} />
              </Submenu>
            )
          })}
        </div>
        <button
          type="button"
          role="menuitem"
          aria-haspopup="dialog"
          onClick={onManage}
          className={cn(
            MENU_ROW,
            'shrink-0 rounded-b-xl border-t border-border-subtle hover:bg-surface-chat-background',
          )}
        >
          <TfPlugins className="h-5 w-5 text-content-secondary" aria-hidden />
          Add or manage plugins
          <TfExternalLink
            className="ml-auto h-4 w-4 text-content-muted"
            aria-hidden
          />
        </button>
      </Submenu>
    </FloatingTree>
  )
}

function PluginTools({
  plugin,
  update,
}: {
  plugin: Connector
  update: (id: string, changes: ConnectorChanges) => void
}) {
  return (
    <div className="min-h-0 overflow-y-auto overscroll-contain py-1">
      {plugin.tools.map((tool) => (
        <label key={tool.name} className={cn(MENU_ROW, 'gap-2')}>
          <TfDocument
            className="h-4 w-4 shrink-0 text-content-secondary"
            aria-hidden
          />
          <span
            className="min-w-0 flex-1 break-words"
            title={tool.description || tool.name}
          >
            {tool.title || tool.name}
          </span>
          <select
            aria-label={`Permission for ${tool.title || tool.name}`}
            className="rounded-md border border-border-subtle bg-surface-raised px-1 py-1 text-xs text-content-primary"
            value={toolPermission(plugin.url, tool)}
            onChange={(event) =>
              update(plugin.id, {
                tools: {
                  [tool.name]: toolPermission(
                    plugin.url,
                    tool,
                    event.target.value,
                  ),
                },
              })
            }
          >
            {toolPermissions(plugin.url, tool).map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  )
}
