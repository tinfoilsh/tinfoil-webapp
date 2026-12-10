import { useEffect, useRef, useState } from 'react'

// Each frame shows the share of the hidden text that this much time would
// reveal, so the text shown follows a stream about this far behind it.
const CATCH_UP_MS = 200
// The longest run without a space that shows whole, as one word does. Text
// written without spaces, or a long link, shows a run of this length at a
// time.
const MAX_WORD_LENGTH = 32
const WHITESPACE = /\s/
const HIGH_SURROGATE_MIN = 0xd800
const HIGH_SURROGATE_MAX = 0xdbff

const isHighSurrogate = (code: number) =>
  code >= HIGH_SURROGATE_MIN && code <= HIGH_SURROGATE_MAX

// Where the word at an offset of the text ends, so a word shows whole and a
// character never shows in halves.
function wordEnd(text: string, offset: number): number {
  const space = text.slice(offset, offset + MAX_WORD_LENGTH).search(WHITESPACE)
  const end =
    space < 0 ? Math.min(text.length, offset + MAX_WORD_LENGTH) : offset + space
  return end < text.length && isHighSurrogate(text.charCodeAt(end - 1))
    ? end + 1
    : end
}

// How much of the text shows after a frame that took this long, from how
// much showed before it: at least the next word.
function reveal(text: string, shown: number, elapsed: number): number {
  const hidden = text.length - shown
  if (hidden <= 0) return text.length
  const share = Math.min(1, elapsed / CATCH_UP_MS)
  return wordEnd(text, shown + Math.max(1, Math.ceil(hidden * share)))
}

// The part of a streaming text to show, which follows the text a word at a
// time so text that arrives in bursts shows as a steady stream. A text shows
// whole as it mounts, as a finished reply does, and once it stops streaming
// goes on showing until all of it shows; it streams until then. A text that
// changes while it does not stream, as an edit does, shows at once.
export function useSmoothText(
  text: string,
  streaming: boolean,
): { text: string; streaming: boolean } {
  const [paced, setPaced] = useState(streaming)
  const [shown, setShown] = useState(text.length)
  const [previous, setPrevious] = useState(text)
  if (text !== previous) {
    setPrevious(text)
    // A change that does not go on from the text, while it no longer
    // streams, is an edit rather than the rest of the stream.
    if (!streaming && paced && !text.startsWith(previous)) setPaced(false)
  }
  if (streaming && !paced) setPaced(true)
  if (!streaming && paced && shown >= text.length) setPaced(false)
  if (!streaming && !paced && shown !== text.length) setShown(text.length)
  const latest = useRef(text)
  latest.current = text
  const behind = paced && shown < text.length

  useEffect(() => {
    if (!behind) return
    let previous: number | undefined
    let frame = requestAnimationFrame(function showMore(now) {
      const elapsed = previous === undefined ? 0 : now - previous
      previous = now
      setShown((current) => reveal(latest.current, current, elapsed))
      frame = requestAnimationFrame(showMore)
    })
    return () => cancelAnimationFrame(frame)
  }, [behind])

  return {
    text: behind ? text.slice(0, shown) : text,
    streaming: streaming || behind,
  }
}
