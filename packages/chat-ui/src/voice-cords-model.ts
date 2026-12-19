// The cords of voice mode, their pure pieces. Each cord stands for a band of a
// voice and swings the way a string held at both ends does: in one bulge for
// the lowest band, in more and shorter ones for the higher bands. What is
// drawn of a cord is the blur of its swing, on a coarse grid, a cell at a
// time, as an ordered dither. The component owns the canvas.

/** The edges of the bands, in hertz: from a low voice's pitch to the hiss of an s. */
export const CORD_BAND_EDGES_HZ = [
  90, 180, 300, 480, 760, 1200, 1900, 3000, 4800,
] as const

export const CORD_COUNT = CORD_BAND_EDGES_HZ.length - 1

/**
 * How loud each band of a voice is, in decibels, in a spectrum as an
 * `AnalyserNode` gives it with `getFloatFrequencyData`. A band is as loud as
 * its loudest line: a voice puts its harmonics in a few of them.
 */
export function bandDecibels(
  spectrum: Float32Array,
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
    let loudest = -Infinity
    for (let line = from; line < to; line++) {
      loudest = Math.max(loudest, spectrum[line])
    }
    into[band] = loudest
  }
  return into
}

/**
 * A sound under ROOM_DB is taken for the room's, not for a voice, and moves
 * no cord: a room is never quite still. One that rises over it moves the
 * cords the more the further it is over it, and all the way from
 * ROOM_FADE_DB over it, so that a room's noise at that level does not make
 * them jump. Where the conversation says that someone speaks, a sound counts
 * as their voice when it is within HEARD_WITHIN_DB of the loudest that voice
 * has been of late: a microphone opened as it is sends a voice far more
 * quietly than a reply is played.
 */
const ROOM_DB = -72.8
const ROOM_FADE_DB = 13.2
const HEARD_WITHIN_DB = 30

/**
 * A voice's cords swing against the loudest the voice has been of late, so
 * that a quiet voice moves them as a loud one does: a band swings its cord
 * all the way when it is that loud, and not at all when it is SPAN_DB under
 * it. That loudest falls by LOUDEST_FALL_DB a frame while the voice sounds,
 * and is never taken to be under QUIETEST_VOICE_DB.
 */
const SPAN_DB = 42
const LOUDEST_FALL_DB = 0.05
export const QUIETEST_VOICE_DB = -70

/**
 * How far each cord swings for a voice, from 0 to 1, given how loud its
 * bands are now and the loudest the voice has been of late. `heard` is
 * whether the conversation says that this voice speaks. Returns that loudest
 * for the next frame.
 */
export function voiceLevels(
  decibels: Float32Array,
  loudest: number,
  heard: boolean,
  into: Float32Array,
): number {
  let now = -Infinity
  for (const band of decibels) now = Math.max(now, band)
  // How much of a voice the sound is taken to be, from 0 to 1.
  const voice =
    heard && now > loudest - HEARD_WITHIN_DB
      ? 1
      : Math.min(1, Math.max(0, (now - ROOM_DB) / ROOM_FADE_DB))
  if (voice === 0) {
    into.fill(0)
    return loudest
  }
  const against = Math.max(now, loudest - LOUDEST_FALL_DB, QUIETEST_VOICE_DB)
  for (let band = 0; band < into.length; band++) {
    into[band] =
      voice * Math.min(1, Math.max(0, 1 - (against - decibels[band]) / SPAN_DB))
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
