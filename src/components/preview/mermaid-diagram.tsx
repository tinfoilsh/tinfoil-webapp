import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { cn } from '@/components/ui/utils'
import { toast } from '@/hooks/use-toast'
import { saveDownload } from '@/utils/save-download'
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react'
import {
  TfCode,
  TfCopy,
  TfDownload,
  TfEye,
  TfHorizontalEllipsis,
  TfImage,
  TfSidebarClose,
  TfSidebarOpen,
} from '@tinfoilsh/tinfoil-icons'
import { Maximize2 } from 'lucide-react'
import { useState } from 'react'
import { MermaidPreview } from './mermaid-preview'

const PNG_TYPE = 'image/png'
const EXPORT_SCALE = 2
const MAX_EXPORT_EDGE = 4096
const MENU_GAP = 4
const TOOL_BUTTON =
  'flex h-9 w-9 items-center justify-center rounded-full text-content-muted transition-colors hover:bg-surface-muted hover:text-content-primary focus-visible:ring-2 focus-visible:ring-ring data-[open]:bg-surface-muted'
const MENU_ITEM =
  'flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-content-primary data-[focus]:bg-surface-muted'
const ZOOM_FACTOR = 2

async function diagramPng(src: string) {
  const image = new Image()
  image.src = src
  await image.decode()
  const { naturalWidth: width, naturalHeight: height } = image
  const scale = Math.min(
    EXPORT_SCALE,
    MAX_EXPORT_EDGE / Math.max(width, height),
  )
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(width * scale)
  canvas.height = Math.ceil(height * scale)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas unavailable')
  const styles = getComputedStyle(document.documentElement)
  context.fillStyle = `hsl(${styles.getPropertyValue('--surface-canvas')})`
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject()), PNG_TYPE),
  )
}

function ExpandDiagram({ image, title }: { image: string; title: string }) {
  const [zoomWidth, setZoomWidth] = useState<number>()
  return (
    <Dialog onOpenChange={() => setZoomWidth(undefined)}>
      <DialogTrigger aria-label="Expand diagram" className={TOOL_BUTTON}>
        <Maximize2 className="h-4 w-4" aria-hidden />
      </DialogTrigger>
      <DialogContent
        aria-describedby={undefined}
        className="flex h-[92dvh] w-[96vw] max-w-none flex-col overflow-hidden rounded-xl border-border-subtle bg-surface-canvas p-4 text-content-primary"
      >
        <DialogTitle className="truncate pr-8 font-system text-base">
          {title}
        </DialogTitle>
        <div className="min-h-0 flex-1 overflow-auto">
          <button
            type="button"
            aria-label={zoomWidth ? 'Fit diagram' : 'Zoom in'}
            onClick={({ currentTarget }) => {
              if (zoomWidth) {
                setZoomWidth(undefined)
                return
              }
              const { naturalWidth, naturalHeight } =
                currentTarget.querySelector('img')!
              if (!naturalWidth || !naturalHeight) return
              const fit = Math.min(
                currentTarget.clientWidth / naturalWidth,
                currentTarget.clientHeight / naturalHeight,
              )
              setZoomWidth(naturalWidth * Math.max(1, fit * ZOOM_FACTOR))
            }}
            className={cn(
              'flex h-full w-full items-center justify-center focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
              zoomWidth
                ? 'min-h-max min-w-max cursor-zoom-out'
                : 'cursor-zoom-in',
            )}
          >
            <img
              src={image}
              alt={title}
              style={{ width: zoomWidth }}
              className={
                zoomWidth
                  ? 'max-w-none shrink-0'
                  : 'h-full w-full object-contain'
              }
            />
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

interface MermaidDiagramProps {
  code: string
  isDarkMode: boolean
  title?: string
  filename?: string
  onToggleSidebar?: () => void
  isSelected?: boolean
}

export function MermaidDiagram({
  code,
  isDarkMode,
  title = 'Mermaid diagram',
  filename = 'diagram',
  onToggleSidebar,
  isSelected,
}: MermaidDiagramProps) {
  const [source, setSource] = useState(false)
  const [image, setImage] = useState<string | null>(null)
  const copy = async (src?: string) => {
    try {
      if (src) {
        // Safari requires the clipboard write to start within the click.
        await navigator.clipboard.write([
          new ClipboardItem({ [PNG_TYPE]: diagramPng(src) }),
        ])
      } else {
        await navigator.clipboard.writeText(code)
      }
      toast({ title: src ? 'Image copied' : 'Code copied' })
    } catch {
      toast({ title: 'Could not copy diagram', variant: 'destructive' })
    }
  }
  const downloadImage = async () => {
    if (!image) return
    try {
      saveDownload(await diagramPng(image), `${filename}.png`)
    } catch {
      toast({ title: 'Could not download image', variant: 'destructive' })
    }
  }
  const downloadSource = () =>
    saveDownload(
      new Blob([code], { type: 'text/plain;charset=utf-8' }),
      `${filename}.mmd`,
    )

  return (
    <figure
      aria-label={title}
      className="group/diagram not-prose relative my-3 min-w-0"
    >
      <div
        className={cn(
          'flex items-center justify-end gap-1',
          source
            ? 'rounded-t-xl bg-surface-muted px-2 pt-1'
            : 'z-10 group-focus-within/diagram:opacity-100 group-hover/diagram:opacity-100 has-[[data-open]]:opacity-100 [@media(hover:hover)]:absolute [@media(hover:hover)]:right-0 [@media(hover:hover)]:top-0 [@media(hover:hover)]:opacity-0',
        )}
      >
        {source && (
          <button
            type="button"
            onClick={() => setSource(false)}
            className="mr-auto flex items-center gap-2 rounded-lg px-2 py-1 text-sm text-content-secondary hover:text-content-primary"
          >
            <TfEye className="h-4 w-4" aria-hidden /> Show diagram
          </button>
        )}
        <Menu>
          <MenuButton aria-label="Diagram options" className={TOOL_BUTTON}>
            <TfHorizontalEllipsis className="h-5 w-5" aria-hidden />
          </MenuButton>
          <MenuItems
            anchor={{ to: 'bottom end', gap: MENU_GAP }}
            modal={false}
            className="z-50 min-w-44 rounded-2xl border border-border-subtle bg-surface-raised p-1.5 font-system shadow-lg focus:outline-none"
          >
            {!source && (
              <MenuItem>
                <button
                  type="button"
                  className={MENU_ITEM}
                  onClick={() => setSource(true)}
                >
                  <TfCode className="h-4 w-4" aria-hidden /> Show source
                </button>
              </MenuItem>
            )}
            <MenuItem>
              <button
                type="button"
                className={MENU_ITEM}
                onClick={() => void copy()}
              >
                <TfCopy className="h-4 w-4" aria-hidden /> Copy as code
              </button>
            </MenuItem>
            {!source && image && (
              <MenuItem>
                <button
                  type="button"
                  className={MENU_ITEM}
                  onClick={() => void copy(image)}
                >
                  <TfImage className="h-4 w-4" aria-hidden /> Copy as image
                </button>
              </MenuItem>
            )}
            <MenuItem>
              <button
                type="button"
                className={MENU_ITEM}
                onClick={source || !image ? downloadSource : downloadImage}
              >
                <TfDownload className="h-4 w-4" aria-hidden />
                {source || !image ? 'Download source' : 'Download image'}
              </button>
            </MenuItem>
            {onToggleSidebar && (
              <MenuItem>
                <button
                  type="button"
                  className={MENU_ITEM}
                  onClick={onToggleSidebar}
                >
                  {isSelected ? (
                    <TfSidebarClose className="h-4 w-4" aria-hidden />
                  ) : (
                    <TfSidebarOpen className="h-4 w-4" aria-hidden />
                  )}
                  {isSelected ? 'Close sidebar' : 'Open in sidebar'}
                </button>
              </MenuItem>
            )}
          </MenuItems>
        </Menu>
        {!source && image && <ExpandDiagram image={image} title={title} />}
      </div>
      {source && (
        <pre
          tabIndex={0}
          aria-label="Mermaid source"
          className="m-0 max-h-[70dvh] overflow-auto rounded-b-xl bg-surface-muted p-4 font-mono text-sm text-content-primary"
        >
          <code>{code}</code>
        </pre>
      )}
      <MermaidPreview
        code={code}
        isDarkMode={isDarkMode}
        onImage={setImage}
        className={source ? 'hidden' : 'w-full'}
      />
    </figure>
  )
}
