import {
  hasSecondVoice,
  heardWords,
  speakerAccent,
  speakerLine,
  spokenParts,
} from '@/services/harness/voice-speakers'
import { ACCENTS } from '@tinfoil/chat-ui/accent'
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

  it('waits for more than a word or two from another voice', () => {
    expect(hasSecondVoice('Speaker 1: I will go.\nSpeaker 2: Okay.')).toBe(
      false,
    )
  })

  it('finds none in the words of one speaker', () => {
    expect(
      hasSecondVoice('Speaker 1: Tell me about the weather in Paris today.'),
    ).toBe(false)
  })
})

describe('speakerAccent', () => {
  it('leaves the first speaker as typed words look', () => {
    expect(speakerAccent(1, 'teal')).toBeUndefined()
  })

  it('gives every other speaker an accent that is not the page own', () => {
    for (const { id: own } of ACCENTS) {
      const given = [2, 3, 4, 5].map((speaker) => speakerAccent(speaker, own))
      expect(given).not.toContain(own)
      expect(new Set(given).size).toBe(ACCENTS.length - 1)
    }
  })

  it('starts over when there are more speakers than accents', () => {
    expect(speakerAccent(ACCENTS.length + 1, 'teal')).toBe(
      speakerAccent(2, 'teal'),
    )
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
  it('starts each turn that names its speakers on a line of its own', () => {
    expect(
      heardWords([
        'Speaker 1: What is it?',
        'Speaker 2: I do not know.\nSpeaker 1: Then ask.',
        ' and ',
      ]),
    ).toBe(
      'Speaker 1: What is it?\nSpeaker 2: I do not know.\nSpeaker 1: Then ask. and',
    )
  })

  it('keeps turns without speakers as one run of words', () => {
    expect(heardWords(['What is it?', '', 'And why'])).toBe(
      'What is it? And why',
    )
  })
})
