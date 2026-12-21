import {
  hasSecondVoice,
  heardWords,
  SPEAKER_SHADES,
  speakerLine,
  speakerShade,
  spokenParts,
} from '@/services/harness/voice-speakers'
import { describe, expect, it } from 'vitest'

describe('spokenParts', () => {
  it('gives each speaker their own part, joining what one said in a row', () => {
    expect(
      spokenParts(
        'Speaker 2: Hey. Are you still coming for dinner tonight?\n' +
          'Speaker 1: Yes, I will be there at 8.\n' +
          'Speaker 1: Should I bring some wine?',
      ),
    ).toEqual([
      { speaker: 2, text: 'Hey. Are you still coming for dinner tonight?' },
      {
        speaker: 1,
        text: 'Yes, I will be there at 8. Should I bring some wine?',
      },
    ])
  })

  it('gives a sentence split between two voices to the one who said most of it', () => {
    expect(
      spokenParts(
        'Speaker 2: Tinfoil.\nSpeaker 1: How far is\nSpeaker 2: Sydney from Canberra?',
      ),
    ).toEqual([
      { speaker: 2, text: 'Tinfoil. How far is Sydney from Canberra?' },
    ])
  })

  it('counts words, not letters, for who said most of a sentence', () => {
    expect(
      spokenParts(
        'Speaker 1: Is it far to\nSpeaker 2: Johannesburg international?',
      ),
    ).toEqual([
      { speaker: 1, text: 'Is it far to Johannesburg international?' },
    ])
  })

  it('leaves a whole sentence with its speaker when the next one is split', () => {
    expect(
      spokenParts(
        'Speaker 1: Hello there. I think\nSpeaker 2: we should really go now.\nSpeaker 2: Come on.',
      ),
    ).toEqual([
      { speaker: 1, text: 'Hello there.' },
      { speaker: 2, text: 'I think we should really go now. Come on.' },
    ])
  })

  it('keeps a number with a point in it whole', () => {
    expect(
      spokenParts(
        'Speaker 1: It costs 1.5 dollars. Is that\nSpeaker 2: fine with you now?',
      ),
    ).toEqual([
      { speaker: 1, text: 'It costs 1.5 dollars.' },
      { speaker: 2, text: 'Is that fine with you now?' },
    ])
  })

  it('reads a long run of marks that close nothing in one pass', () => {
    const marks = '!'.repeat(200_000)

    expect(spokenParts(`Speaker 1: ${marks}a`)).toEqual([
      { speaker: 1, text: `${marks}a` },
    ])
  })

  it('gives an evenly split sentence to the speaker before it', () => {
    expect(
      spokenParts('Speaker 1: Okay.\nSpeaker 2: one\nSpeaker 1: two'),
    ).toEqual([{ speaker: 1, text: 'Okay. one two' }])
  })

  it('keeps words that have no speaker yet with the part before them', () => {
    expect(spokenParts('Speaker 1: Hello.\nand then')).toEqual([
      { speaker: 1, text: 'Hello. and then' },
    ])
  })

  it('reads no speakers into a message that does not start with one', () => {
    expect(spokenParts('Speaker one said hi')).toBeNull()
    expect(spokenParts(`Speaker ${'9'.repeat(400)}: hi`)).toBeNull()
    expect(spokenParts('Notes\nSpeaker 2: hello there')).toBeNull()
    expect(spokenParts('')).toBeNull()
  })
})

describe('hasSecondVoice', () => {
  it('finds a second person who said a whole line', () => {
    expect(
      hasSecondVoice(
        'Speaker 1: What is the capital of Australia?\n' +
          'Speaker 2: Hey. Are you still coming for dinner tonight?',
      ),
    ).toBe(true)
  })

  it('does not take a few words inside one speaker sentence for a second person', () => {
    expect(
      hasSecondVoice(
        'Speaker 1: Could you\nSpeaker 2: tell me what time\nSpeaker 1: it is in Paris right now?',
      ),
    ).toBe(false)
  })

  it('waits for a fourth word in a row from another voice', () => {
    expect(hasSecondVoice('Speaker 1: I will go.\nSpeaker 2: Okay.')).toBe(
      false,
    )
    expect(
      hasSecondVoice('Speaker 1: I will go.\nSpeaker 2: See you tomorrow.'),
    ).toBe(false)
    expect(
      hasSecondVoice(
        'Speaker 1: I will go.\nSpeaker 2: See you there tomorrow.',
      ),
    ).toBe(true)
  })

  it('finds none in the words of one speaker', () => {
    expect(
      hasSecondVoice('Speaker 1: Tell me about the weather in Paris today.'),
    ).toBe(false)
  })
})

describe('speakerShade', () => {
  it('leaves the first speaker as typed words look', () => {
    expect(speakerShade(1)).toBeUndefined()
  })

  it('gives the speakers after the first a shade each, then starts over', () => {
    const given = SPEAKER_SHADES.map((_, at) => speakerShade(at + 2))
    expect(given).toEqual([...SPEAKER_SHADES])
    expect(speakerShade(SPEAKER_SHADES.length + 2)).toBe(SPEAKER_SHADES[0])
  })
})

describe('speakerLine', () => {
  it('writes a line that spokenParts reads back', () => {
    const lines = [
      speakerLine('Speaker 1', 'Good morning.'),
      speakerLine('Speaker 2', 'Good morning to you too.'),
      speakerLine(undefined, 'How are'),
    ].join('\n')
    expect(spokenParts(lines)).toEqual([
      { speaker: 1, text: 'Good morning.' },
      { speaker: 2, text: 'Good morning to you too. How are' },
    ])
  })
})

describe('heardWords', () => {
  it('keeps each turn on a line of its own, as the chat keeps them', () => {
    expect(
      heardWords([
        'Speaker 1: What is it?',
        'Speaker 2: I do not know.\nSpeaker 1: Then ask.',
        '',
        ' and ',
      ]),
    ).toBe(
      'Speaker 1: What is it?\nSpeaker 2: I do not know.\nSpeaker 1: Then ask.\nand',
    )
  })
})
