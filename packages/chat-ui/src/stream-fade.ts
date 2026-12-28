import type { Element, ElementContent, Root, RootContent } from 'hast'

// Fades a word in as it first shows. A word keeps its element while the text
// goes on, so only the words new to an update fade.
export const FADE_CLASS_NAMES = [
  'animate-stream-fade',
  'motion-reduce:animate-none',
]
// Elements that lay out their own text, whose text stays whole: a code
// block's highlighter reads its code, and math and SVG place each glyph.
const WHOLE_ELEMENTS = new Set(['pre', 'svg', 'math', 'annotation'])
const KATEX_CLASS_NAME = 'katex'
// A word and the space after it, so a link's underline never shows under
// the space before its next word has faded in.
export const WORD = /\S+\s*/g
export const LEADING_SPACE = /^\s*/

const keepsWhole = (element: Element) =>
  WHOLE_ELEMENTS.has(element.tagName) ||
  (Array.isArray(element.properties.className) &&
    element.properties.className.includes(KATEX_CLASS_NAME))

function fadeWords(text: string): ElementContent[] {
  const space = LEADING_SPACE.exec(text)?.[0] ?? ''
  const words: ElementContent[] = [...text.matchAll(WORD)].map(([word]) => ({
    type: 'element',
    tagName: 'span',
    properties: { className: FADE_CLASS_NAMES },
    children: [{ type: 'text', value: word }],
  }))
  return space ? [{ type: 'text', value: space }, ...words] : words
}

function fade(content: ElementContent): ElementContent[] {
  // Space alone stays as it is: a table drops the space between its cells,
  // and would not drop an element.
  if (content.type === 'text') {
    return content.value.trim() ? fadeWords(content.value) : [content]
  }
  if (content.type === 'element' && !keepsWhole(content)) {
    content.children = content.children.flatMap(fade)
  }
  return [content]
}

// A rehype plugin that wraps each word of a streaming text in an element that
// fades it in.
export function rehypeStreamFade() {
  return (tree: Root) => {
    tree.children = tree.children.flatMap<RootContent>((content) =>
      content.type === 'doctype' ? [content] : fade(content),
    )
  }
}
