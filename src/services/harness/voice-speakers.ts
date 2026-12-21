import { ACCENTS, type Accent } from '@tinfoil/chat-ui/accent'

/** A stretch of a spoken turn that one person said. */
export interface SpokenPart {
  /** The speaker's number, from 1 in the order the voices were first heard. */
  speaker: number
  text: string
}

// How the voice harness names who said a line of a spoken turn, for the
// model that reads it and in the chat that keeps it: "Speaker 2: words".
const SPEAKER_LINE = /^Speaker (\d+): (.*)$/
const STARTS_WITH_SPEAKER = /^Speaker \d+: /
const SENTENCE_END = /[.?!…]["')\]]*$/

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
 * The turns heard since the last reply as the one message they are. A turn
 * whose speakers are named starts on a line of its own, as it does in the
 * chat's copy; words without a speaker go on where the ones before ended.
 */
export const heardWords = (turns: string[]): string =>
  turns
    .map((turn) => turn.trim())
    .filter(Boolean)
    .reduce(
      (all, turn) =>
        all
          ? `${all}${STARTS_WITH_SPEAKER.test(turn) ? '\n' : ' '}${turn}`
          : turn,
      '',
    )

const wordsOf = (text: string) => text.split(/\s+/u).filter(Boolean).length

/** Who said most of the run, or the speaker before it when nobody did. */
function mostSaid(run: SpokenPart[], before: number | undefined): number {
  const said = new Map<number, number>()
  for (const part of run)
    said.set(part.speaker, (said.get(part.speaker) ?? 0) + part.text.length)
  const most = Math.max(...said.values())
  const leading = [...said.keys()].filter(
    (speaker) => said.get(speaker) === most,
  )
  return before !== undefined && leading.includes(before) ? before : leading[0]
}

/**
 * Gives each sentence to one speaker. A short turn can come split in the
 * middle of a sentence: such a sentence goes whole to the speaker who said
 * most of it.
 */
function settled(parts: SpokenPart[]): SpokenPart[] {
  const whole: SpokenPart[] = []
  for (let at = 0; at < parts.length;) {
    let end = at
    while (end < parts.length - 1 && !SENTENCE_END.test(parts[end].text)) end++
    const run = parts.slice(at, end + 1)
    const last = whole.at(-1)
    const speaker = mostSaid(run, last?.speaker)
    const text = run.map((part) => part.text).join(' ')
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

/**
 * The accent that sets a speaker's words apart, or undefined for the
 * conversation's first speaker, whose words look as typed ones do. The
 * page's own accent stays the page's.
 */
export function speakerAccent(
  speaker: number,
  own: Accent,
): Accent | undefined {
  if (speaker <= 1) return undefined
  const others = ACCENTS.filter((accent) => accent.id !== own)
  return others[(speaker - 2) % others.length].id
}
