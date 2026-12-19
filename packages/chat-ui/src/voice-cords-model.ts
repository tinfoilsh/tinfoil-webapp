// The cords of voice mode, their pure pieces. Each cord stands for a band of a
// voice and swings the way a string held at both ends does: in one bulge for
// the lowest band, in more and shorter ones for the higher bands. They are
// drawn on a coarse grid, a cell at a time, with the blur of their swing as an
// ordered dither. The component owns the canvas and the clock.

/** The edges of the bands, in hertz: from a low voice's pitch to the hiss of an s. */
export const CORD_BAND_EDGES_HZ = [
  90, 180, 300, 480, 760, 1200, 1900, 3000, 4800,
] as const

export const CORD_COUNT = CORD_BAND_EDGES_HZ.length - 1

/** The share of an analyser's range that counts as silence: a room is never quite still. */
const QUIET_LEVEL = 0.12

const BYTE_MAX = 255

/**
 * How loud each band is, from 0 to 1, in a spectrum as an `AnalyserNode`
 * gives it with `getByteFrequencyData`. A band is as loud as its loudest
 * line: a voice puts its harmonics in a few of them.
 */
export function bandLevels(
  spectrum: Uint8Array,
  sampleRate: number,
  into: Float32Array,
): Float32Array {
  const hertzPerLine = sampleRate / 2 / spectrum.length
  for (let band = 0; band < CORD_COUNT; band++) {
    const from = Math.min(
      spectrum.length - 1,
      Math.max(1, Math.round(CORD_BAND_EDGES_HZ[band] / hertzPerLine)),
    )
    const to = Math.min(
      spectrum.length,
      Math.max(
        from + 1,
        Math.round(CORD_BAND_EDGES_HZ[band + 1] / hertzPerLine),
      ),
    )
    let loudest = 0
    for (let line = from; line < to; line++) {
      loudest = Math.max(loudest, spectrum[line])
    }
    into[band] = Math.max(
      0,
      (loudest / BYTE_MAX - QUIET_LEVEL) / (1 - QUIET_LEVEL),
    )
  }
  return into
}

/**
 * A voice's cords swing against the loudest it has been of late, so that a
 * quiet voice moves them as far as a loud one. That loudest falls by
 * LOUDEST_FALL a frame, and is never taken to be under QUIETEST_VOICE: a
 * room's noise is not a voice.
 */
const LOUDEST_FALL = 0.997
const QUIETEST_VOICE = 0.25

/** Scales a voice's band levels against the loudest it has been of late, and returns that loudest for the next frame. */
export function againstLoudest(levels: Float32Array, loudest: number): number {
  let now = 0
  for (const level of levels) now = Math.max(now, level)
  const against = Math.max(now, loudest * LOUDEST_FALL, QUIETEST_VOICE)
  for (let band = 0; band < levels.length; band++) {
    levels[band] = levels[band] / against
  }
  return against
}

/** How fast a cord follows its band: up at once, so that a word shows, and down slowly, so that it rings out. */
const RISE = 0.5
const FALL = 0.08

/** Moves each cord's swing toward its band's level, by one frame. */
export function followLevels(swings: Float32Array, levels: Float32Array): void {
  for (let band = 0; band < swings.length; band++) {
    const level = levels[band] ?? 0
    const swing = swings[band]
    swings[band] = swing + (level > swing ? RISE : FALL) * (level - swing)
  }
}

/**
 * How far a cord can be from its rest line at `along` its length (0 to 1),
 * from 0 to 1 of its swing: the `cord`-th one (from 0) swings in `cord + 1`
 * bulges, and the higher ones less far, as on an instrument.
 */
export function cordReach(cord: number, along: number): number {
  const bulges = cord + 1
  return Math.abs(Math.sin(bulges * Math.PI * along)) / Math.sqrt(bulges)
}

/** Where a cord is at `along` its length, from -1 to 1 of its swing, at `phase` of its swing. */
export function cordOffset(cord: number, along: number, phase: number): number {
  const bulges = cord + 1
  return (
    (Math.sin(bulges * Math.PI * along) * Math.cos(phase)) / Math.sqrt(bulges)
  )
}

/** How many times a second a cord is seen to swing: slow enough to follow, the higher cords faster. */
export function cordSwingsPerSecond(cord: number): number {
  return 1.1 + 0.45 * cord
}

/**
 * The cells of one column that a cord fills on a grid: from the row it is in
 * to the row it is in at the column before, so that a cord that climbs
 * several rows between two columns stays in one piece. `rows` are the
 * cord's rows by column, as `cordRows` gives them.
 */
export function cordSpan(rows: Int16Array, column: number): [number, number] {
  const row = rows[column]
  if (column === 0) return [row, row]
  const before = rows[column - 1]
  if (before === row) return [row, row]
  // The step belongs to this column, up to the row beside the one before.
  return before < row ? [before + 1, row] : [row, before - 1]
}

/**
 * The row of each column that a cord is in, on a grid of `into.length`
 * columns by `gridRows` rows whose middle row is the cord at rest. `reach` is
 * how far the lowest cord swings at its loudest, as a share of the height.
 */
export function cordRows(
  cord: number,
  swing: number,
  phase: number,
  gridRows: number,
  reach: number,
  into: Int16Array,
): Int16Array {
  const middle = (gridRows - 1) / 2
  const last = Math.max(1, into.length - 1)
  for (let column = 0; column < into.length; column++) {
    const offset = cordOffset(cord, column / last, phase)
    const row = Math.round(middle + swing * reach * gridRows * offset)
    into[column] = Math.min(gridRows - 1, Math.max(0, row))
  }
  return into
}

/**
 * The ordered dither of the websites' newsprint texture: a cell is inked
 * when the ink it is given is over its place's threshold, so that a tone
 * shows as a pattern of whole cells.
 */
const BAYER_MATRIX = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
] as const
const BAYER_SIZE = BAYER_MATRIX.length
const BAYER_LEVELS = BAYER_SIZE * BAYER_SIZE

/** Whether the cell at `column`, `row` is inked for a tone of `ink`, from 0 (never) to 1 (always). */
export function dithered(column: number, row: number, ink: number): boolean {
  const threshold =
    (BAYER_MATRIX[row % BAYER_SIZE][column % BAYER_SIZE] + 0.5) / BAYER_LEVELS
  return ink > threshold
}

/** The most ink the blur of a cord's swing is given, at the cord's rest line and at its loudest. */
const BLUR_INK = 0.45

/**
 * The ink of a cell in the blur of a cord's swing: most at the cord's rest
 * line, none at the far end of its swing or beyond, and more the wider the
 * cord swings. `distance` and `width` are in rows: how far the cell is from
 * the rest line, and how far the cord swings in that column.
 */
export function blurInk(
  distance: number,
  width: number,
  swing: number,
): number {
  if (width <= 0 || distance > width) return 0
  return BLUR_INK * Math.min(1, swing) * (1 - distance / width)
}
