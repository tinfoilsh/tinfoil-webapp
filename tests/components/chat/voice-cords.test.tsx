import { act, render } from '@testing-library/react'
import { VOICE_CORDS_CONSTANTS, VoiceCords } from '@tinfoil/chat-ui/voice-cords'
import {
  againstLoudest,
  bandLevels,
  blurInk,
  CORD_COUNT,
  cordRows,
  cordSpan,
  dithered,
  followLevels,
} from '@tinfoil/chat-ui/voice-cords-model'
import { describe, expect, it, vi } from 'vitest'

const SAMPLE_RATE = 48_000
const LINES = 1024
const FULL = 255
// A line of the spectrum inside the lowest band, and one inside the highest.
const LOW_LINE = 5
const HIGH_LINE = 150

const spectrumWith = (line: number, value = FULL) => {
  const spectrum = new Uint8Array(LINES)
  spectrum[line] = value
  return spectrum
}

describe('the bands of a voice', () => {
  it.each([
    { line: LOW_LINE, band: 0 },
    { line: HIGH_LINE, band: CORD_COUNT - 1 },
  ])('a tone at line $line sounds band $band alone', ({ line, band }) => {
    const levels = bandLevels(
      spectrumWith(line),
      SAMPLE_RATE,
      new Float32Array(CORD_COUNT),
    )

    expect([...levels].map((level, index) => [index, level])).toEqual(
      [...levels].map((_, index) => [index, index === band ? 1 : 0]),
    )
  })

  it('reads the noise of a room as silence', () => {
    const levels = bandLevels(
      new Uint8Array(LINES).fill(25),
      SAMPLE_RATE,
      new Float32Array(CORD_COUNT),
    )

    expect([...levels]).toEqual(new Array(CORD_COUNT).fill(0))
  })

  it('moves the cords as far for a quiet voice as for a loud one, but not for a faint sound', () => {
    const quiet = Float32Array.of(0.3, 0.15)
    const loud = Float32Array.of(1, 0.5)
    const faint = Float32Array.of(0.05, 0)

    const quietest = againstLoudest(quiet, 0.3)
    againstLoudest(loud, 1)
    againstLoudest(faint, 0)

    expect([...quiet]).toEqual([...loud])
    expect(quietest).toBeCloseTo(0.3)
    expect(faint[0]).toBeLessThan(0.5)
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

describe('a cord on the grid', () => {
  const ROWS = 21
  const MIDDLE = 10
  const REACH = 0.4
  const rowsOf = (cord: number, swing: number, columns = 41) =>
    cordRows(cord, swing, 0, ROWS, REACH, new Int16Array(columns))

  it('lies on the middle row at rest', () => {
    expect(new Set(rowsOf(0, 0))).toEqual(new Set([MIDDLE]))
  })

  it('is held at both ends and swings in one bulge more for each cord', () => {
    const lowest = rowsOf(0, 1)
    const second = rowsOf(1, 1)

    expect([lowest[0], lowest[20], lowest[40]]).toEqual([MIDDLE, 18, MIDDLE])
    // Two bulges: one to each side of the rest line, with a still point
    // between them.
    expect([second[0], second[10], second[20], second[30], second[40]]).toEqual(
      [MIDDLE, 16, MIDDLE, 4, MIDDLE],
    )
  })

  it('stays on the grid however loud its band', () => {
    const rows = rowsOf(0, 50)

    expect(Math.min(...rows)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...rows)).toBe(ROWS - 1)
  })

  it('stays in one piece where it climbs several rows between two columns', () => {
    const columns = 9
    const rows = cordRows(3, 1, 0, 61, REACH, new Int16Array(columns))
    const steps = [...rows].slice(1).map((row, at) => Math.abs(row - rows[at]))
    expect(Math.max(...steps)).toBeGreaterThan(1)

    for (let column = 1; column < columns; column++) {
      const [top, bottom] = cordSpan(rows, column)
      const before = rows[column - 1]
      expect(top).toBeLessThanOrEqual(rows[column])
      expect(bottom).toBeGreaterThanOrEqual(rows[column])
      // The span ends on the row beside the one the cord was in.
      expect(Math.min(Math.abs(top - before), Math.abs(bottom - before))).toBe(
        1,
      )
    }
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
    fillRect(column: number, row: number, _columns: number, rows: number) {
      cells.push({ color: context.fillStyle, column, row, rows })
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
    frames: (count: number) =>
      act(() => {
        for (let frame = 0; frame < count; frame++) paint(0)
      }),
  }
}

const voiceOf = (line: number) =>
  ({
    fftSize: 0,
    context: { sampleRate: SAMPLE_RATE },
    getByteFrequencyData: (spectrum: Uint8Array) => {
      spectrum.fill(0)
      spectrum[line] = FULL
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

  it('draws both voices at rest as one line of cells across the bar', () => {
    const canvas = stubCanvas(120, HEIGHT)
    render(<VoiceCords analyser={() => undefined} />)

    canvas.frames(3)

    expect(new Set(canvas.cells.map(({ row }) => row))).toEqual(
      new Set([MIDDLE]),
    )
    expect(new Set(canvas.cells.map(({ column }) => column)).size).toBe(
      120 / CELL_PX,
    )
    expect(new Set(canvas.cells.map(({ color }) => color))).toEqual(
      new Set([CALLER, ASSISTANT]),
    )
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

  it('sets the range it hears a voice in, on an analyser of any size', () => {
    const canvas = stubCanvas(120, HEIGHT)
    // The size an analyser has when it is made is the one the cords use.
    const voice = Object.assign(voiceOf(LOW_LINE), {
      fftSize: VOICE_CORDS_CONSTANTS.VOICE_CORDS_ANALYSER_LINES,
    })
    render(<VoiceCords analyser={() => voice} />)

    canvas.frames(1)

    expect(voice).toMatchObject({
      minDecibels: VOICE_CORDS_CONSTANTS.VOICE_CORDS_ANALYSER_QUIETEST_DB,
      maxDecibels: VOICE_CORDS_CONSTANTS.VOICE_CORDS_ANALYSER_LOUDEST_DB,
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
