/** Render SVG in an image context so its layout stays within the preview. */
import DOMPurify from 'isomorphic-dompurify'

interface SvgPreviewProps {
  code: string
  className?: string
  imageClassName?: string
}

/**
 * Charts place each letter and marker with <use>. A <use> inside something that
 * is itself copied multiplies at every level, and a long chain of them is slow
 * too, so a short SVG could freeze the page. This checks every element with a
 * copied id, not only the first, so a duplicate id hides nothing.
 */
function dropRunawayCopies(svg: Element) {
  const copies = [...svg.querySelectorAll('use')].flatMap((use) => {
    const links = [
      use.getAttribute('href'),
      use.getAttribute('xlink:href'),
    ].filter((link) => link !== null)
    // A browser would decode escapes and trim spaces before matching an id.
    if (links.every((link) => /^#[\w.:-]+$/.test(link))) {
      return [{ use, linkedIds: links.map((link) => link.slice(1)) }]
    }
    use.remove()
    return []
  })
  const copiedIds = new Set(copies.flatMap(({ linkedIds }) => linkedIds))
  const copyIds = new Set(copies.map(({ use }) => use.id))
  for (const { use, linkedIds } of copies) {
    const linksChain =
      copiedIds.has(use.id) && linkedIds.some((id) => copyIds.has(id))
    let parent = use.parentElement
    while (parent && !copiedIds.has(parent.id)) parent = parent.parentElement
    if (linksChain || parent) use.remove()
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
  dropRunawayCopies(svg)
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
