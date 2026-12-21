/** A stretch of a spoken turn that one person said. */
export interface SpokenPart {
  /** The speaker's number, from 1 in the order the voices were first heard. */
  speaker: number
  text: string
}

// How the voice harness names who said a line of a spoken turn, for the
// model that reads it and in the chat that keeps it: "Speaker 2: words". A
// number of more digits than a room holds people is no speaker's.
const SPEAKER_LINE = /^Speaker (\d{1,3}): (.*)$/
// What closes a sentence, and what may follow it before the next one.
const SENTENCE_CLOSERS = '.?!…'
const AFTER_A_CLOSER = `${SENTENCE_CLOSERS}"')]`
const SPACE = /\s/u

/**
 * How many words a voice other than the first has to say in a row before
 * the conversation counts as one of several people: the harness tells
 * voices apart word by word, and a word or two can go to the wrong one.
 */
const SECOND_VOICE_WORDS = 4

/** A line of a spoken turn as the voice harness writes it for its speaker. */
export const speakerLine = (speaker: string | undefined, text: string) =>
  speaker ? `${speaker}: ${text}` : text

/**
 * The turns heard since the last reply as the one message they are: each on
 * a line of its own, as the harness keeps them in the chat's copy.
 */
export const heardWords = (turns: string[]): string =>
  turns
    .map((turn) => turn.trim())
    .filter(Boolean)
    .join('\n')

const wordsOf = (text: string) => text.split(/\s+/u).filter(Boolean).length

/**
 * A text cut into its sentences, and whether each is closed: by a point or
 * the like that a space or the end of the text follows. A point inside a
 * word or a number, as in 1.5, closes nothing.
 */
function sentencesOf(text: string): { text: string; closed: boolean }[] {
  const sentences: { text: string; closed: boolean }[] = []
  let start = 0
  for (let at = 0; at < text.length; at++) {
    if (!SENTENCE_CLOSERS.includes(text[at])) continue
    let end = at + 1
    while (end < text.length && AFTER_A_CLOSER.includes(text[end])) end++
    if (end === text.length || SPACE.test(text[end])) {
      sentences.push({ text: text.slice(start, end).trim(), closed: true })
      start = end
    }
    at = end - 1
  }
  const rest = text.slice(start).trim()
  if (rest) sentences.push({ text: rest, closed: false })
  return sentences
}

/** Who said most words of a sentence, or the speaker before it on a tie. */
function mostSaid(pieces: SpokenPart[], before: number | undefined): number {
  const said = new Map<number, number>()
  for (const { speaker, text } of pieces)
    said.set(speaker, (said.get(speaker) ?? 0) + wordsOf(text))
  const most = Math.max(...said.values())
  const leading = [...said.keys()].filter(
    (speaker) => said.get(speaker) === most,
  )
  return before !== undefined && leading.includes(before) ? before : leading[0]
}

/**
 * Gives each sentence to one speaker. A short turn can come split in the
 * middle of a sentence: such a sentence goes whole to the speaker who said
 * most of its words, and the sentences around it stay whose they were.
 */
function settled(parts: SpokenPart[]): SpokenPart[] {
  const pieces = parts.flatMap(({ speaker, text }) =>
    sentencesOf(text).map((sentence) => ({ speaker, ...sentence })),
  )
  const whole: SpokenPart[] = []
  for (let at = 0; at < pieces.length;) {
    let end = at
    while (end < pieces.length - 1 && !pieces[end].closed) end++
    const sentence = pieces.slice(at, end + 1)
    const last = whole.at(-1)
    const speaker = mostSaid(sentence, last?.speaker)
    const text = sentence.map((piece) => piece.text).join(' ')
    if (last?.speaker === speaker) last.text += ` ${text}`
    else whole.push({ speaker, text })
    at = end + 1
  }
  return whole
}

/**
 * The parts of a spoken turn that different people said, in order, or null
 * for a message whose first line names no speaker. A line without a name
 * goes on with the part before it: the words being heard have none yet.
 */
export function spokenParts(content: string): SpokenPart[] | null {
  const parts: SpokenPart[] = []
  for (const line of content.split('\n')) {
    const named = SPEAKER_LINE.exec(line)
    const text = (named ? named[2] : line).trim()
    if (!text) continue
    const speaker = named ? Number(named[1]) : parts.at(-1)?.speaker
    if (speaker === undefined) return null
    parts.push({ speaker, text })
  }
  return parts.length > 0 ? settled(parts) : null
}

/** Whether a spoken turn holds a voice other than the conversation's first. */
export const hasSecondVoice = (content: string): boolean =>
  !!spokenParts(content)?.some(
    (part) => part.speaker > 1 && wordsOf(part.text) >= SECOND_VOICE_WORDS,
  )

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
