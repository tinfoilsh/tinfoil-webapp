import type { Element, ElementContent, Root, RootContent } from 'hast'

// Matches 6-digit (#RRGGBB) and 8-digit (#RRGGBBAA) hex color literals on
// token boundaries, avoiding issue numbers (#123), entity refs (&#004444),
// and identifiers with embedded hashes (foo#004444).
const HEX_COLOR_PATTERN =
  /(?<![0-9a-zA-Z_#&])#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![0-9a-zA-Z_#&])/g

const SKIPPED_ELEMENTS = new Set(['pre', 'svg', 'math', 'annotation', 'a'])
const KATEX_CLASS_NAME = 'katex'

const SWATCH_CLASS_NAMES = [
  'inline-block',
  'h-[0.75em]',
  'w-[0.75em]',
  'mr-[0.3em]',
  'rounded-[0.18em]',
  'align-[-0.08em]',
  'ring-1',
  'ring-inset',
  'ring-black/15',
  'dark:ring-white/20',
]

function isSkippedElement(element: Element): boolean {
  return (
    SKIPPED_ELEMENTS.has(element.tagName) ||
    (Array.isArray(element.properties.className) &&
      element.properties.className.includes(KATEX_CLASS_NAME))
  )
}

function createSwatch(hex: string): Element {
  return {
    type: 'element',
    tagName: 'span',
    properties: {
      ariaHidden: 'true',
      dataColorSwatch: hex,
      className: SWATCH_CLASS_NAMES,
      style: `background-color:${hex}`,
    },
    children: [],
  }
}

function splitHexColors(text: string): ElementContent[] {
  HEX_COLOR_PATTERN.lastIndex = 0
  let match = HEX_COLOR_PATTERN.exec(text)
  if (!match) {
    return [{ type: 'text', value: text }]
  }

  const nodes: ElementContent[] = []
  let cursor = 0

  while (match) {
    const start = match.index
    const hex = match[0]
    if (start > cursor) {
      nodes.push({ type: 'text', value: text.slice(cursor, start) })
    }
    nodes.push(createSwatch(hex))
    nodes.push({ type: 'text', value: hex })
    cursor = start + hex.length
    match = HEX_COLOR_PATTERN.exec(text)
  }

  if (cursor < text.length) {
    nodes.push({ type: 'text', value: text.slice(cursor) })
  }

  return nodes
}

function transform(content: ElementContent): ElementContent[] {
  if (content.type === 'text') {
    return splitHexColors(content.value)
  }
  if (content.type === 'element' && !isSkippedElement(content)) {
    content.children = content.children.flatMap(transform)
  }
  return [content]
}

// A rehype plugin that inserts a decorative color swatch before 6- and 8-digit
// hex color literals outside code blocks, math, and links.
export function rehypeColorSwatches() {
  return (tree: Root) => {
    tree.children = tree.children.flatMap<RootContent>((content) =>
      content.type === 'doctype' ? [content] : transform(content),
    )
  }
}
