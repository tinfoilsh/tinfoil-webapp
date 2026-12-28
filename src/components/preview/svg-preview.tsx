/** Render SVG in an image context so its layout stays within the preview. */
import DOMPurify from 'isomorphic-dompurify'

interface SvgPreviewProps {
  code: string
  className?: string
  imageClassName?: string
}

/**
 * Charts place each letter and marker with <use>. A <use> inside something that
 * is itself copied multiplies at every level, so a short SVG could freeze the
 * page. Matching every element with a copied id, not only the first, leaves no
 * duplicate id to hide behind.
 */
function dropMultiplyingCopies(svg: Element) {
  const copiedIds = new Set<string>()
  const placed: Element[] = []
  for (const use of svg.querySelectorAll('use')) {
    const links = [
      use.getAttribute('href'),
      use.getAttribute('xlink:href'),
    ].filter((link) => link !== null)
    // A browser would decode escapes and trim spaces before matching an id.
    if (links.every((link) => /^#[\w.:-]+$/.test(link))) {
      links.forEach((link) => copiedIds.add(link.slice(1)))
      placed.push(use)
    } else {
      use.remove()
    }
  }
  for (const use of placed) {
    let parent = use.parentElement
    while (parent && !copiedIds.has(parent.id)) parent = parent.parentElement
    if (parent) use.remove()
  }
}

export function SvgPreview({
  code,
  className,
  imageClassName,
}: SvgPreviewProps) {
  const svg = DOMPurify.sanitize(code, {
    USE_PROFILES: { svg: true, svgFilters: true },
    // In an <img>, <use> runs no scripts and loads nothing from outside.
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
