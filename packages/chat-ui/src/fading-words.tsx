import { FADE_CLASS_NAMES, LEADING_SPACE, WORD } from './stream-fade'

const FADE_CLASS_NAME = FADE_CLASS_NAMES.join(' ')

/**
 * A plain text that is still being written, whose words fade in as they
 * first show, as the words of a streaming reply do. A word keeps its element
 * while the text goes on, so only the words new to an update fade.
 */
export function FadingWords({ text }: { text: string }) {
  return (
    <>
      {LEADING_SPACE.exec(text)?.[0]}
      {[...text.matchAll(WORD)].map(([word], index) => (
        <span key={index} className={FADE_CLASS_NAME}>
          {word}
        </span>
      ))}
    </>
  )
}
