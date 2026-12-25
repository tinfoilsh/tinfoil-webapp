import {
  heardApart,
  heardPart,
  keptParts,
  partsAfter,
  SPEAKER_SHADES,
  speakerShade,
} from '@/services/harness/voice-speakers'
import { describe, expect, it } from 'vitest'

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

  it('keeps the turns of a conversation without speakers a space apart, as the harness does', () => {
    expect(
      heardApart([{ text: 'And the second? ' }, { text: 'Or the third' }]),
    ).toEqual({
      content: 'And the second? Or the third',
      spoken: [{ text: 'And the second? Or the third' }],
    })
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
  it('gives each speaker their own part, joining what one said in a row', () => {
    expect(
      keptParts([
        { speaker: 2, text: 'Hey. Are you still coming for dinner tonight?' },
        { speaker: 1, text: 'Yes, I will be there at 8.' },
        { speaker: 1, text: 'Should I bring some wine?' },
      ]),
    ).toEqual([
      { speaker: 2, text: 'Hey. Are you still coming for dinner tonight?' },
      {
        speaker: 1,
        text: 'Yes, I will be there at 8. Should I bring some wine?',
      },
    ])
  })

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
        { speaker: 2, text: 'Tinfoil.' },
        { speaker: 1, text: 'How far is' },
        { speaker: 2, text: 'Sydney from Canberra?' },
      ]),
    ).toEqual([
      { speaker: 2, text: 'Tinfoil. How far is Sydney from Canberra?' },
    ])
  })

  it('counts words, not letters, for who said most of a sentence', () => {
    expect(
      keptParts([
        { speaker: 1, text: 'Is it far to' },
        { speaker: 2, text: 'Johannesburg international?' },
      ]),
    ).toEqual([
      { speaker: 1, text: 'Is it far to Johannesburg international?' },
    ])
  })

  it('leaves a whole sentence with its speaker when the next one is split', () => {
    expect(
      keptParts([
        { speaker: 1, text: 'Hello there. I think' },
        { speaker: 2, text: 'we should really go now.' },
        { speaker: 2, text: 'Come on.' },
      ]),
    ).toEqual([
      { speaker: 1, text: 'Hello there.' },
      { speaker: 2, text: 'I think we should really go now. Come on.' },
    ])
  })

  it('keeps a number with a point in it whole', () => {
    expect(
      keptParts([
        { speaker: 1, text: 'It costs 1.5 dollars. Is that' },
        { speaker: 2, text: 'fine with you now?' },
      ]),
    ).toEqual([
      { speaker: 1, text: 'It costs 1.5 dollars.' },
      { speaker: 2, text: 'Is that fine with you now?' },
    ])
  })

  it('reads a long run of marks that close nothing in one pass', () => {
    const marks = '!'.repeat(200_000)

    expect(keptParts([{ speaker: 1, text: `${marks}a` }])).toEqual([
      { speaker: 1, text: `${marks}a` },
    ])
  })

  it('gives an evenly split sentence to the speaker before it', () => {
    expect(
      keptParts([
        { speaker: 1, text: 'Okay.' },
        { speaker: 2, text: 'one' },
        { speaker: 1, text: 'two' },
      ]),
    ).toEqual([{ speaker: 1, text: 'Okay. one two' }])
  })

  it('holds nothing without words', () => {
    expect(keptParts([])).toBeNull()
    expect(keptParts([{ speaker: 2, text: ' ' }])).toBeNull()
  })
})
