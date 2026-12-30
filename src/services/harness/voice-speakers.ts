import type { HeardPart } from './types'

/** A stretch of a spoken turn that one person said. */
export interface SpokenPart {
  /** The speaker's number, from 1 in the order the voices were first heard. */
  speaker: number
  text: string
  /** Set for words the voice session took as not said to the assistant. */
  overheard?: true
}

// How the voice harness labels a speaker it tells apart. A number of more
// digits than a room holds people is no speaker's.
const SPEAKER_LABEL = /^Speaker (\d{1,3})$/
// What sets the words of two speakers apart in a spoken question's content.
const SPEAKER_BREAK = '\n\n'

const wordList = (text: string) => text.split(/\s+/u).filter(Boolean)

/**
 * A part of a turn as the voice session reports it, with the number of the
 * speaker its label names when the harness told that voice apart.
 */
export function heardPart(label: string | undefined, text: string): HeardPart {
  const numbered = label ? SPEAKER_LABEL.exec(label) : null
  return numbered ? { speaker: Number(numbered[1]), text } : { text }
}

/**
 * What a voice conversation heard and no run of the chat shows yet, as the
 * message it will be: its content, and who said each part of it.
 */
export interface Heard {
  content: string
  spoken: HeardPart[]
}

/**
 * What was heard, as the chat keeps it: what one voice said in a row is one
 * part, words whose speaker is not known go on with the part before them,
 * and the content is the parts' words. A conversation that tells no speakers
 * apart is one part, its turns a space apart. Words the session overheard
 * stay apart from the ones it did not.
 */
export function heardApart(parts: HeardPart[]): Heard {
  const spoken: HeardPart[] = []
  for (const part of parts) {
    const text = part.text.trim()
    if (!text) continue
    const last = spoken.at(-1)
    const overheard = part.overheard === true
    if (
      last &&
      (part.speaker === undefined || part.speaker === last.speaker) &&
      (last.overheard === true) === overheard
    )
      last.text += ` ${text}`
    else
      spoken.push({
        ...(part.speaker !== undefined && { speaker: part.speaker }),
        text,
        ...(overheard && { overheard }),
      })
  }
  return {
    content: spoken.map(({ text }) => text).join(SPEAKER_BREAK),
    spoken,
  }
}

/**
 * The parts left of what was heard once the words the chat already shows,
 * as its last question, are taken from their start. All of them are left
 * when the chat shows other words.
 */
export function partsAfter(parts: HeardPart[], shown: string): HeardPart[] {
  const said = wordList(shown)
  const rest: HeardPart[] = []
  let at = 0
  for (const part of parts) {
    const words = wordList(part.text)
    const taken = Math.min(words.length, said.length - at)
    if (words.slice(0, taken).some((word, index) => word !== said[at + index]))
      return parts
    at += taken
    if (taken < words.length)
      rest.push({ ...part, text: words.slice(taken).join(' ') })
  }
  return at < said.length ? parts : rest
}

/**
 * The parts of a spoken question that different people said, in order, or
 * null when it holds no words. A part of no known speaker goes on with the
 * one before it, and what one speaker said in a row is one part, unless the
 * voice session overheard only some of it.
 */
export function keptParts(spoken: HeardPart[]): SpokenPart[] | null {
  const parts: SpokenPart[] = []
  for (const part of spoken) {
    const text = part.text.trim()
    if (!text) continue
    const last = parts.at(-1)
    const speaker = part.speaker ?? last?.speaker ?? 1
    const overheard = part.overheard === true
    if (last?.speaker === speaker && (last.overheard === true) === overheard)
      last.text += ` ${text}`
    else parts.push({ speaker, text, ...(overheard && { overheard }) })
  }
  return parts.length > 0 ? parts : null
}

// The shades that set speakers apart, in the order they are given: blue,
// green and gray, and no other hue. Each names a fill in the web app's
// tailwind.css.
export const SPEAKER_SHADES = ['blue', 'green', 'gray'] as const

export type SpeakerShade = (typeof SPEAKER_SHADES)[number]

/**
 * The shade that sets a speaker's words apart, or undefined for the
 * conversation's first speaker, whose words look as typed ones do.
 */
export const speakerShade = (speaker: number): SpeakerShade | undefined =>
  speaker <= 1
    ? undefined
    : SPEAKER_SHADES[(speaker - 2) % SPEAKER_SHADES.length]
