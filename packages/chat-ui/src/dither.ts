export const DITHER_CELL_PX = 3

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
export const BAYER_SIZE = BAYER_MATRIX.length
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
