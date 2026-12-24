import { act, render } from '@testing-library/react'
import { blurInk, dithered } from '@tinfoil/chat-ui/dither'
import { VoiceBar } from '@tinfoil/chat-ui/voice-bar'
import { VOICE_CORDS_CONSTANTS, VoiceCords } from '@tinfoil/chat-ui/voice-cords'
import {
  bandDecibels,
  CORD_COUNT,
  followLevels,
  QUIETEST_VOICE_DB,
  voiceLevels,
} from '@tinfoil/chat-ui/voice-cords-model'
import { describe, expect, it, vi } from 'vitest'

const SAMPLE_RATE = 48_000
const LINES = 1024
// A line of the spectrum inside the lowest band, and one inside the highest.
const LOW_LINE = 5
const HIGH_LINE = 150
// How loud the loudest line of a reply is as it is played, and of a voice as
// a microphone opened as it is sends it, in decibels.
const REPLY_DB = -35
const MICROPHONE_DB = -62
// A voice too quiet to tell from a room by its sound alone.
const FAINT_DB = -80
const ROOM_NOISE_DB = -85

const spectrumWith = (lines: Record<number, number>) => {
  const spectrum = new Float32Array(LINES).fill(-Infinity)
  for (const [line, decibels] of Object.entries(lines))
    spectrum[Number(line)] = decibels
  return spectrum
}

// How far under its loudest band each band of a voice is, in decibels: loud
// in its low bands, less so in its high ones, and almost nothing in the last.
const VOICE_UNDER_LOUDEST_DB = [0, 6, 12, 18, 24, 30, 36, 48]
const voiceAt = (loudest: number) =>
  Float32Array.from(VOICE_UNDER_LOUDEST_DB, (under) => loudest - under)
const swingsOf = (
  bands: Float32Array,
  { loudest = QUIETEST_VOICE_DB, heard = false } = {},
) => {
  const levels = new Float32Array(CORD_COUNT)
  const next = voiceLevels(bands, loudest, heard, levels)
  return { levels: [...levels].map((level) => Number(level.toFixed(2))), next }
}

describe('the bands of a voice', () => {
  it.each([
    { line: LOW_LINE, band: 0 },
    { line: HIGH_LINE, band: CORD_COUNT - 1 },
  ])('a tone at line $line sounds band $band alone', ({ line, band }) => {
    const bands = bandDecibels(
      spectrumWith({ [line]: REPLY_DB }),
      SAMPLE_RATE,
      new Float32Array(CORD_COUNT),
    )

    expect([...bands]).toEqual(
      Array.from({ length: CORD_COUNT }, (_, index) =>
        index === band ? REPLY_DB : -Infinity,
      ),
    )
  })

  it("swings each cord by how near its band is to the voice's loudest, and none for a band far under it", () => {
    expect(swingsOf(voiceAt(REPLY_DB)).levels).toEqual([
      1, 0.86, 0.71, 0.57, 0.43, 0.29, 0.14, 0,
    ])
  })

  it('moves the cords as far for a voice a microphone sends quietly as for a reply played loud, where the conversation hears it', () => {
    expect(swingsOf(voiceAt(MICROPHONE_DB), { heard: true }).levels).toEqual(
      swingsOf(voiceAt(REPLY_DB)).levels,
    )
  })

  it("moves the cords the more the further a sound rises over the room's, and does not jump as it crosses it", () => {
    const ROOM_DB = -72.8
    const loudestSwing = (over: number) =>
      swingsOf(voiceAt(ROOM_DB + over)).levels[0]

    expect(loudestSwing(-0.1)).toBe(0)
    expect(loudestSwing(0.1)).toBeLessThan(0.02)
    expect(loudestSwing(6.6)).toBeCloseTo(0.46, 1)
    expect(loudestSwing(20)).toBe(1)
  })

  it('reads the noise of a room as silence, and keeps the loudest the voice has been', () => {
    const room = new Float32Array(CORD_COUNT).fill(ROOM_NOISE_DB)

    expect(swingsOf(room, { loudest: MICROPHONE_DB })).toEqual({
      levels: new Array(CORD_COUNT).fill(0),
      next: MICROPHONE_DB,
    })
  })

  it('takes a faint sound for a voice only where the conversation hears someone speak', () => {
    const faint = voiceAt(FAINT_DB)

    expect(swingsOf(faint).levels).toEqual(new Array(CORD_COUNT).fill(0))
    const heard = swingsOf(faint, { heard: true })
    // Against the quietest voice the cords are held to, not blown up to a
    // loud one.
    expect(heard.next).toBe(QUIETEST_VOICE_DB)
    expect(heard.levels.slice(0, 3)).toEqual([0.76, 0.62, 0.48])
    // Nor is the room, further under the voice than a voice is.
    expect(
      swingsOf(new Float32Array(CORD_COUNT).fill(-110), { heard: true }).levels,
    ).toEqual(new Array(CORD_COUNT).fill(0))
  })

  it('swings less for a quieter word after a loud one, and lets the loudest of late fall while the voice goes on', () => {
    const loud = swingsOf(voiceAt(REPLY_DB))
    const quieter = swingsOf(voiceAt(REPLY_DB - 21), { loudest: loud.next })

    expect(quieter.levels[0]).toBe(0.5)
    expect(quieter.next).toBeLessThan(loud.next)
    expect(quieter.next).toBeGreaterThan(REPLY_DB - 1)
  })

  it('follows a sound up faster than it lets it ring out', () => {
    const rising = Float32Array.of(0)
    const falling = Float32Array.of(1)

    followLevels(rising, Float32Array.of(1))
    followLevels(falling, Float32Array.of(0))

    const up = rising[0]
    const down = 1 - falling[0]
    expect(up).toBeGreaterThan(0)
    expect(down).toBeGreaterThan(0)
    expect(up).toBeGreaterThan(2 * down)
  })
})

describe('the dither of a swing', () => {
  const TILE = 4
  const inked = (ink: number) => {
    const cells: string[] = []
    for (let row = 0; row < TILE; row++)
      for (let column = 0; column < TILE; column++)
        if (dithered(column, row, ink)) cells.push(`${column},${row}`)
    return cells
  }

  it('inks no cell for no tone, every cell for a full one, and a checker for half', () => {
    expect(inked(0)).toEqual([])
    expect(inked(1)).toHaveLength(TILE * TILE)
    expect(inked(0.5)).toEqual([
      '0,0',
      '2,0',
      '1,1',
      '3,1',
      '0,2',
      '2,2',
      '1,3',
      '3,3',
    ])
  })

  it('repeats its pattern from tile to tile', () => {
    expect(dithered(1 + TILE, 2 + 2 * TILE, 0.3)).toBe(dithered(1, 2, 0.3))
  })

  it('fades from the rest line to the end of the swing, and is darker for a wider swing', () => {
    expect(blurInk(0, 6, 1)).toBeGreaterThan(blurInk(3, 6, 1))
    expect(blurInk(3, 6, 1)).toBeGreaterThan(blurInk(6, 6, 1))
    expect(blurInk(7, 6, 1)).toBe(0)
    expect(blurInk(0, 6, 1)).toBeGreaterThan(blurInk(0, 6, 0.4))
  })
})

const CALLER = 'hsl(170 50% 40%)'
const ASSISTANT = 'hsl(0 0% 10%)'
const CELL_PX = VOICE_CORDS_CONSTANTS.VOICE_CORDS_CELL_PX

interface Cell {
  color: string
  column: number
  row: number
  columns: number
  rows: number
}

// happy-dom has no 2D canvas or layout: a fake context records the cells
// each frame fills, on a canvas of the size given.
function stubCanvas(width: number, height: number) {
  const cells: Cell[] = []
  const context = {
    fillStyle: '',
    globalAlpha: 1,
    clearRect: () => {
      cells.length = 0
    },
    fillRect(column: number, row: number, columns: number, rows: number) {
      cells.push({ color: context.fillStyle, column, row, columns, rows })
    },
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'clientWidth', 'get').mockReturnValue(
    width,
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'clientHeight', 'get').mockReturnValue(
    height,
  )
  vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    getPropertyValue: (name: string) =>
      name === '--highlight' ? ' 170 50% 40%' : ' 0 0% 10%',
  } as CSSStyleDeclaration)
  let paint!: FrameRequestCallback
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    paint = callback
    return 1
  })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
  return {
    cells,
    frames: (count: number, now = 0) =>
      act(() => {
        for (let frame = 0; frame < count; frame++) paint(now)
      }),
  }
}

// An analyser that hears a voice whose bands are this loud, by a line of
// each band.
const BAND_LINES = [5, 10, 16, 26, 41, 64, 102, 150]
const voiceOf = (bands: Float32Array | number) =>
  ({
    fftSize: 0,
    context: { sampleRate: SAMPLE_RATE },
    getFloatFrequencyData: (spectrum: Float32Array) => {
      spectrum.fill(-Infinity)
      if (typeof bands === 'number') spectrum[bands] = REPLY_DB
      else
        for (const [band, line] of BAND_LINES.entries())
          spectrum[line] = bands[band]
    },
  }) as unknown as AnalyserNode

// How far from the rest line the cells of a color reach, in rows.
const reachOf = (cells: Cell[], color: string, middle: number) =>
  Math.max(
    0,
    ...cells
      .filter((cell) => cell.color === color)
      .flatMap(({ row, rows }) => [
        Math.abs(row - middle),
        Math.abs(row + rows - 1 - middle),
      ]),
  )

describe('VoiceCords', () => {
  const HEIGHT = 300
  const MIDDLE = Math.round((HEIGHT / CELL_PX - 1) / 2)

  const QUARTER_PERIOD = VOICE_CORDS_CONSTANTS.REST_PERIOD_MS / 4
  it.each(['listening', 'hearing', 'thinking', 'speaking'] as const)(
    'keeps the dots moving without audio while %s',
    (status) => {
      const canvas = stubCanvas(120, HEIGHT)
      render(
        <VoiceBar
          status={status}
          analyser={() => undefined}
          onEnd={() => {}}
        />,
      )

      canvas.frames(60)
      const first = [...canvas.cells]
      const color =
        status === 'thinking' || status === 'speaking' ? ASSISTANT : CALLER
      expect(reachOf(first, color, MIDDLE)).toBeGreaterThan(1)
      canvas.frames(1, QUARTER_PERIOD)
      expect(canvas.cells).not.toEqual(first)
      expect(reachOf(canvas.cells, color, MIDDLE)).toBeGreaterThan(1)
      for (const frame of [first, canvas.cells]) {
        expect(
          frame.every(({ columns, rows }) => columns === 1 && rows === 1),
        ).toBe(true)
      }
    },
  )

  it('honors reduced motion while the microphone is silent', () => {
    const canvas = stubCanvas(120, HEIGHT)
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: true,
    } as MediaQueryList)
    render(<VoiceCords analyser={() => undefined} />)
    canvas.frames(1)
    const first = [...canvas.cells]
    expect(reachOf(first, CALLER, MIDDLE)).toBeGreaterThan(1)
    canvas.frames(1, QUARTER_PERIOD)
    expect(canvas.cells).toEqual(first)
  })

  it('tapers to empty space at both ends even when the canvas fits an odd number of rows', () => {
    const columns = 400
    const canvas = stubCanvas(columns * CELL_PX, 85 * CELL_PX)
    render(<VoiceCords analyser={() => undefined} />)
    canvas.frames(1)
    const ink = canvas.cells.map(({ column }) => column)
    expect(ink.length).toBeGreaterThan(0)
    expect(Math.min(...ink)).toBeGreaterThan(2)
    expect(Math.max(...ink)).toBeLessThan(columns - 3)
  })

  it('keeps a quiet listening pattern above the card and lets speech rise past it', () => {
    const canvas = stubCanvas(120, HEIGHT)
    const page = render(<VoiceCords analyser={() => undefined} />)
    canvas.frames(6)
    const quiet = reachOf(canvas.cells, CALLER, MIDDLE)
    expect(quiet).toBeGreaterThan(0)
    page.rerender(
      <VoiceCords
        analyser={(of) => (of === 'microphone' ? voiceOf(LOW_LINE) : undefined)}
      />,
    )
    canvas.frames(6)
    expect(reachOf(canvas.cells, CALLER, MIDDLE)).toBeGreaterThan(quiet)
    canvas.frames(60)
    const steady = [...canvas.cells]
    canvas.frames(1, QUARTER_PERIOD)
    expect(canvas.cells).not.toEqual(steady)
  })

  it('draws a voice that sounds as the blur of its swing alone: neither the line of the rest nor one of a cord', () => {
    const canvas = stubCanvas(120, HEIGHT)
    render(
      <VoiceCords
        analyser={(of) => (of === 'playback' ? voiceOf(LOW_LINE) : undefined)}
      />,
    )

    canvas.frames(6)

    expect(canvas.cells.length).toBeGreaterThan(100)
    expect(
      canvas.cells.filter(({ columns, rows }) => columns !== 1 || rows !== 1),
    ).toEqual([])
  })

  it('draws a voice the same after the assistant has thought as before', () => {
    const canvas = stubCanvas(120, HEIGHT)
    const voice = voiceOf(LOW_LINE)
    const cords = (thinking: boolean) => (
      <VoiceCords
        analyser={(of) => (of === 'microphone' ? voice : undefined)}
        thinking={thinking}
      />
    )
    const page = render(cords(false))
    canvas.frames(40)
    const before = canvas.cells.filter(({ color }) => color === CALLER)

    page.rerender(cords(true))
    canvas.frames(5)
    page.rerender(cords(false))
    canvas.frames(40)

    expect(before.length).toBeGreaterThan(100)
    expect(canvas.cells.filter(({ color }) => color === CALLER)).toEqual(before)
  })

  it('swings the cords of the voice that sounds, in its own color', () => {
    const canvas = stubCanvas(120, HEIGHT)
    render(
      <VoiceCords
        analyser={(of) => (of === 'microphone' ? voiceOf(LOW_LINE) : undefined)}
      />,
    )

    canvas.frames(6)

    expect(reachOf(canvas.cells, CALLER, MIDDLE)).toBeGreaterThan(20)
    expect(reachOf(canvas.cells, ASSISTANT, MIDDLE)).toBe(0)
  })

  it("swings the caller's cords as far as the assistant's, though the microphone sends its voice far more quietly", () => {
    const canvas = stubCanvas(120, HEIGHT)
    render(
      <VoiceCords
        analyser={(of) =>
          voiceOf(voiceAt(of === 'microphone' ? MICROPHONE_DB : REPLY_DB))
        }
        hearing
      />,
    )

    canvas.frames(6)

    const assistant = reachOf(canvas.cells, ASSISTANT, MIDDLE)
    expect(assistant).toBeGreaterThan(20)
    expect(reachOf(canvas.cells, CALLER, MIDDLE)).toBe(assistant)
  })

  it("moves the caller's cords for a faint voice once the conversation hears it", () => {
    const canvas = stubCanvas(120, HEIGHT)
    const microphone = voiceOf(voiceAt(FAINT_DB))
    const cords = (hearing: boolean) => (
      <VoiceCords
        analyser={(of) => (of === 'microphone' ? microphone : undefined)}
        hearing={hearing}
      />
    )
    const page = render(cords(false))
    canvas.frames(6)
    expect(reachOf(canvas.cells, CALLER, MIDDLE)).toBeLessThan(20)

    page.rerender(cords(true))
    canvas.frames(6)

    expect(reachOf(canvas.cells, CALLER, MIDDLE)).toBeGreaterThan(20)
  })

  it('sets how finely and how steadily it hears a voice, on an analyser of any size', () => {
    const canvas = stubCanvas(120, HEIGHT)
    const voice = voiceOf(LOW_LINE)
    render(<VoiceCords analyser={() => voice} />)

    canvas.frames(1)

    expect(voice).toMatchObject({
      fftSize: VOICE_CORDS_CONSTANTS.VOICE_CORDS_ANALYSER_LINES,
      smoothingTimeConstant:
        VOICE_CORDS_CONSTANTS.VOICE_CORDS_ANALYSER_SMOOTHING,
    })
  })

  it('stirs the assistant’s cords while it thinks', () => {
    const canvas = stubCanvas(120, HEIGHT)
    render(<VoiceCords analyser={() => undefined} thinking />)

    canvas.frames(6)

    expect(reachOf(canvas.cells, ASSISTANT, MIDDLE)).toBeGreaterThan(1)
    expect(reachOf(canvas.cells, CALLER, MIDDLE)).toBe(0)
  })
})
