import { VOICE_CHOICE } from '@/constants/storage-keys'
import {
  changedVoice,
  keepVoiceChoice,
  readVoiceChange,
  VOICE_OUTPUT,
  voiceChoice,
  type VoiceChoice,
} from '@/services/harness/voice'
import { beforeEach, describe, expect, it } from 'vitest'

const USUAL: VoiceChoice = {
  voice: VOICE_OUTPUT.voice,
  speed: VOICE_OUTPUT.speed,
}

beforeEach(() => localStorage.clear())

describe('the voice a reply asks for', () => {
  it('goes a step slower or faster each time, back to the usual pace on request, and never past its limits', () => {
    const slower = changedVoice(USUAL, { pace: 'slower' })
    const faster = changedVoice(USUAL, { pace: 'faster' })

    expect(slower.speed).toBeLessThan(USUAL.speed)
    expect(faster.speed).toBeGreaterThan(USUAL.speed)
    expect(changedVoice(slower, { pace: 'faster' }).speed).toBe(USUAL.speed)
    expect(changedVoice(faster, { pace: 'usual' })).toEqual(USUAL)

    const times = (pace: 'slower' | 'faster', count: number) => {
      let voice = USUAL
      for (let asked = 0; asked < count; asked++)
        voice = changedVoice(voice, { pace })
      return voice.speed
    }
    // However often it is asked, the voice stays one a person can follow.
    expect(times('slower', 20)).toBe(times('slower', 10))
    expect(times('slower', 20)).toBeGreaterThan(0.5)
    expect(times('faster', 20)).toBe(times('faster', 10))
    expect(times('faster', 20)).toBeLessThan(2)
  })

  it('switches between the male and the female voice, and keeps the pace', () => {
    const slower = changedVoice(USUAL, { pace: 'slower' })
    const female = changedVoice(slower, { voice: 'female' })

    expect(female.voice).not.toBe(USUAL.voice)
    expect(female.speed).toBe(slower.speed)
    expect(changedVoice(female, { voice: 'male' })).toEqual(slower)
  })

  it("reads a call's arguments, and nothing from what is not one", () => {
    expect(readVoiceChange('{"pace":"slower","voice":"female"}')).toEqual({
      pace: 'slower',
      voice: 'female',
    })
    expect(readVoiceChange('{"voice":"male"}')).toEqual({ voice: 'male' })
    for (const not of [
      '',
      '{"pace":',
      'null',
      '{}',
      '{"pace":"twice as fast"}',
      '{"voice":"robot"}',
    ])
      expect(readVoiceChange(not)).toBeNull()
  })
})

describe('the voice this device keeps', () => {
  it('is the usual one until the user asked for another, and then that one', () => {
    expect(voiceChoice()).toEqual(USUAL)

    const asked = changedVoice(USUAL, { pace: 'slower', voice: 'female' })
    keepVoiceChoice(asked)

    expect(voiceChoice()).toEqual(asked)
  })

  it.each([
    'not json',
    '{"voice":"someone else","speed":1}',
    '{"voice":"neutral_female","speed":9}',
    '{"voice":"neutral_female"}',
  ])(
    'is the usual one where what was kept is no voice it speaks with: %s',
    (kept) => {
      localStorage.setItem(VOICE_CHOICE, kept)

      expect(voiceChoice()).toEqual(USUAL)
    },
  )
})
