/** Render SVG in an image context so its layout stays within the preview. */
import DOMPurify from 'isomorphic-dompurify'

const MAX_COPIED_ELEMENTS = 50_000

interface SvgPreviewProps {
  code: string
  className?: string
  imageClassName?: string
}

/**
 * Keeps each <use> that copies plain shapes, as charts do for letters and
 * markers. A copy of a copy multiplies at every level, so a short SVG could
 * freeze the page.
 */
function dropMultiplyingCopies(svg: Element) {
  const byId = new Map<string, Element>()
  for (const element of svg.querySelectorAll('[id]')) {
    if (!byId.has(element.id)) byId.set(element.id, element)
  }
  let copied = 0
  const dropped = [...svg.querySelectorAll('use')].filter((use) => {
    if (copied > MAX_COPIED_ELEMENTS) return true
    const links = [use.getAttribute('href'), use.getAttribute('xlink:href')]
    const [link, ...others] = links.filter((value) => value !== null)
    // Escapes and spaces could name an element this lookup misses.
    if (!link || others.length > 0 || !/^#[\w.:-]+$/.test(link)) return true
    const target = byId.get(link.slice(1))
    if (!target || target.matches('use') || target.querySelector('use')) {
      return true
    }
    copied += target.getElementsByTagName('*').length + 1
    return copied > MAX_COPIED_ELEMENTS
  })
  dropped.forEach((use) => use.remove())
}

export function SvgPreview({
  code,
  className,
  imageClassName,
}: SvgPreviewProps) {
  const svg = DOMPurify.sanitize(code, {
    USE_PROFILES: { svg: true, svgFilters: true },
    // Charts draw letters and shapes with <use>. In an <img> it runs no scripts
    // and loads nothing from outside.
    ADD_TAGS: ['style', 'use'],
    RETURN_DOM_FRAGMENT: true,
  })?.querySelector('svg')

  if (!svg) return null
  dropMultiplyingCopies(svg)
  const svgDocument = svg.ownerDocument.implementation.createDocument(null, '')
  svgDocument.appendChild(svgDocument.importNode(svg, true))

  return (
    <div className={className ?? 'flex w-full items-center justify-center'}>
      <img
        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgDocument.documentElement.outerHTML)}`}
        alt="SVG preview"
        className={imageClassName ?? 'h-auto max-h-[400px] w-full max-w-full'}
      />
    </div>
  )
}
