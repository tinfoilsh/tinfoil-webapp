import {
  hasSecondVoice,
  heardApart,
  heardInLines,
  heardPart,
  keptParts,
  partsAfter,
  SPEAKER_SHADES,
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
      hasSecondVoice([
        { speaker: 1, text: 'What is the capital of Australia?' },
        { speaker: 2, text: 'Hey. Are you still coming for dinner tonight?' },
      ]),
    ).toBe(true)
  })

  it('does not take a few words inside one speaker sentence for a second person', () => {
    expect(
      hasSecondVoice([
        { speaker: 1, text: 'Could you' },
        { speaker: 2, text: 'tell me what time' },
        { speaker: 1, text: 'it is in Paris right now?' },
      ]),
    ).toBe(false)
  })

  it('waits for a fourth word in a row from another voice', () => {
    const after = (text: string) => [
      { speaker: 1, text: 'I will go.' },
      { speaker: 2, text },
    ]
    expect(hasSecondVoice(after('Okay.'))).toBe(false)
    expect(hasSecondVoice(after('See you tomorrow.'))).toBe(false)
    expect(hasSecondVoice(after('See you there tomorrow.'))).toBe(true)
  })

  it('finds none in the words of one speaker, or of nobody yet', () => {
    const words = 'Tell me about the weather in Paris today.'
    expect(hasSecondVoice([{ speaker: 1, text: words }])).toBe(false)
    expect(hasSecondVoice([{ text: words }])).toBe(false)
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

describe('heardPart', () => {
  it('reads the number of a speaker the harness told apart, and of no other label', () => {
    expect(heardPart('Speaker 12', 'Hi')).toEqual({ speaker: 12, text: 'Hi' })
    for (const label of [
      undefined,
      '',
      'Ada',
      'Speaker two',
      'Speaker 2: x',
      `Speaker ${'9'.repeat(400)}`,
    ])
      expect(heardPart(label, 'Hi')).toEqual({ text: 'Hi' })
  })
})

describe('heardInLines', () => {
  it('writes each part on a line that spokenParts reads back', () => {
    const heard = heardInLines([
      heardPart('Speaker 1', 'Good morning.'),
      heardPart('Speaker 2', 'Good morning to you too.'),
      { text: ' ' },
      heardPart(undefined, ' How are '),
    ])
    expect(heard).toEqual({
      content:
        'Speaker 1: Good morning.\nSpeaker 2: Good morning to you too.\nHow are',
    })
    expect(spokenParts(heard.content)).toEqual([
      { speaker: 1, text: 'Good morning.' },
      { speaker: 2, text: 'Good morning to you too. How are' },
    ])
  })
})

describe('heardApart', () => {
  it('keeps what each voice said in a row as one part, and the words alone as the content', () => {
    expect(
      heardApart([
        { speaker: 1, text: 'Shall we go?' },
        { speaker: 2, text: ' Not this year. ' },
        { speaker: 2, text: 'Maybe the next.' },
        { text: '  ' },
        { text: 'Tin, how' },
      ]),
    ).toEqual({
      content: 'Shall we go?\n\nNot this year. Maybe the next. Tin, how',
      spoken: [
        { speaker: 1, text: 'Shall we go?' },
        { speaker: 2, text: 'Not this year. Maybe the next. Tin, how' },
      ],
    })
  })

  it('keeps words whose speaker is not known yet as a part of nobody', () => {
    expect(heardApart([{ text: 'What is' }])).toEqual({
      content: 'What is',
      spoken: [{ text: 'What is' }],
    })
    expect(heardApart([])).toEqual({ content: '', spoken: [] })
  })
})

describe('partsAfter', () => {
  const heard = [
    { speaker: 1, text: 'Shall we go?' },
    { speaker: 2, text: 'Not this year. Maybe the next.' },
  ]

  it('leaves what the chat does not show yet, however the chat breaks its lines', () => {
    expect(partsAfter(heard, 'Shall we go?\n\nNot this year.')).toEqual([
      { speaker: 2, text: 'Maybe the next.' },
    ])
    expect(partsAfter(heard, 'Shall we go?')).toEqual([heard[1]])
    expect(
      partsAfter(heard, 'Shall we go?\n\nNot this year. Maybe the next.'),
    ).toEqual([])
  })

  it('leaves everything when the chat shows other words, or more of them', () => {
    expect(partsAfter(heard, 'Shall we stay?')).toBe(heard)
    expect(
      partsAfter(
        heard,
        'Shall we go?\n\nNot this year. Maybe the next. Or never.',
      ),
    ).toBe(heard)
  })
})

describe('keptParts', () => {
  it('gives a part of no known speaker to the one before it, or to the first', () => {
    expect(
      keptParts([
        { text: 'Hello.' },
        { speaker: 2, text: 'Hi there.' },
        { text: 'How are you?' },
      ]),
    ).toEqual([
      { speaker: 1, text: 'Hello.' },
      { speaker: 2, text: 'Hi there. How are you?' },
    ])
  })

  it('gives a sentence split between two voices to the one who said most of it', () => {
    expect(
      keptParts([
        { speaker: 1, text: 'Tin, how far is Sydney' },
        { speaker: 2, text: 'from Canberra?' },
      ]),
    ).toEqual([{ speaker: 1, text: 'Tin, how far is Sydney from Canberra?' }])
  })

  it('holds nothing without words', () => {
    expect(keptParts([])).toBeNull()
    expect(keptParts([{ speaker: 2, text: ' ' }])).toBeNull()
  })
})
