import { useEffect, useRef } from 'react'
import { cn } from './utils'
import {
  CORD_COUNT,
  againstLoudest,
  bandLevels,
  blurInk,
  cordReach,
  cordRows,
  cordSpan,
  cordSwingsPerSecond,
  dithered,
  followLevels,
} from './voice-cords-model'

/** One of the two voices of a spoken conversation: the caller's, as the microphone sends it, or the assistant's, as it is played. */
export type VoiceSide = 'microphone' | 'playback'

export const VOICE_CORDS_CONSTANTS = {
  // The side of a cell of the grid the cords are drawn on, in CSS pixels.
  VOICE_CORDS_CELL_PX: 3,
  // How an analyser is set to hear a voice: lines fine enough for a low
  // pitch, and a range from a quiet voice to a loud one.
  VOICE_CORDS_ANALYSER_LINES: 2048,
  VOICE_CORDS_ANALYSER_QUIETEST_DB: -80,
  VOICE_CORDS_ANALYSER_LOUDEST_DB: -20,
  VOICE_CORDS_ANALYSER_SMOOTHING: 0.7,
  // How far the lowest cord swings at its loudest, as a share of the height.
  VOICE_CORDS_REACH: 0.44,
  // A cord at rest is fainter than one that sounds, and the blur of its
  // swing fainter than the cord.
  VOICE_CORDS_REST_ALPHA: 0.45,
  VOICE_CORDS_SOUNDING_ALPHA: 1,
  VOICE_CORDS_BLUR_ALPHA: 0.4,
  // A cord that swings less than this has no blur drawn.
  VOICE_CORDS_BLUR_FROM_SWING: 0.04,
  // Cords start along their swing apart from each other, so that a chord
  // does not move as one.
  VOICE_CORDS_PHASE_APART: 1.9,
  // While the assistant thinks, its lowest cords stir a little.
  VOICE_CORDS_THINKING_CORDS: 3,
  VOICE_CORDS_THINKING_LEVEL: 0.16,
  VOICE_CORDS_THINKING_PERIOD_MS: 2600,
  // How often the colors are read again, for a theme or an accent that
  // changed.
  VOICE_CORDS_COLOR_PERIOD_MS: 1000,
} as const
const CONSTANTS = VOICE_CORDS_CONSTANTS

const MS_PER_SECOND = 1000

interface VoiceCordsProps {
  /** The analyser of a voice, once its audio is prepared. */
  analyser: (of: VoiceSide) => AnalyserNode | undefined
  /** The assistant is working on its reply. */
  thinking?: boolean
  className?: string
}

interface Cords {
  caller: Float32Array
  assistant: Float32Array
  /** The loudest each voice has been of late. */
  loudest: Record<VoiceSide, number>
  levels: Float32Array
  spectrum: Uint8Array<ArrayBuffer>
}

/**
 * The two voices of a spoken conversation as cords held at both ends, drawn
 * a cell at a time: the caller's in the accent color, the assistant's in the
 * color of text. A cord swings when its band of the voice sounds, with the
 * blur of its swing as a dither; at rest they all lie in one line.
 */
export function VoiceCords({ analyser, thinking, className }: VoiceCordsProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const cordsRef = useRef<Cords | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return
    const cords = (cordsRef.current ??= {
      caller: new Float32Array(CORD_COUNT),
      assistant: new Float32Array(CORD_COUNT),
      loudest: { microphone: 0, playback: 0 },
      levels: new Float32Array(CORD_COUNT),
      spectrum: new Uint8Array(CONSTANTS.VOICE_CORDS_ANALYSER_LINES / 2),
    })
    const still =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const colors = { caller: '', assistant: '', readAt: -Infinity }
    const tuned = new WeakSet<AnalyserNode>()
    let rows = new Int16Array(0)

    /** Moves a voice's cords toward what its analyser hears now. */
    const hear = (of: VoiceSide, swings: Float32Array, now: number) => {
      const node = analyser(of)
      cords.levels.fill(0)
      if (node) {
        if (!tuned.has(node)) {
          tuned.add(node)
          node.fftSize = CONSTANTS.VOICE_CORDS_ANALYSER_LINES
          node.minDecibels = CONSTANTS.VOICE_CORDS_ANALYSER_QUIETEST_DB
          node.maxDecibels = CONSTANTS.VOICE_CORDS_ANALYSER_LOUDEST_DB
          node.smoothingTimeConstant = CONSTANTS.VOICE_CORDS_ANALYSER_SMOOTHING
        }
        node.getByteFrequencyData(cords.spectrum)
        bandLevels(cords.spectrum, node.context.sampleRate, cords.levels)
        cords.loudest[of] = againstLoudest(cords.levels, cords.loudest[of])
      }
      if (of === 'playback' && thinking) {
        for (
          let cord = 0;
          cord < CONSTANTS.VOICE_CORDS_THINKING_CORDS;
          cord++
        ) {
          const stir =
            0.5 +
            0.5 *
              Math.sin(
                (2 * Math.PI * now) / CONSTANTS.VOICE_CORDS_THINKING_PERIOD_MS +
                  cord,
              )
          cords.levels[cord] = Math.max(
            cords.levels[cord],
            CONSTANTS.VOICE_CORDS_THINKING_LEVEL * stir,
          )
        }
      }
      followLevels(swings, cords.levels)
    }

    const draw = (
      swings: Float32Array,
      color: string,
      now: number,
      columns: number,
      gridRows: number,
    ) => {
      const middle = (gridRows - 1) / 2
      const last = Math.max(1, columns - 1)
      context.fillStyle = color
      for (let cord = 0; cord < CORD_COUNT; cord++) {
        const swing = swings[cord]
        if (swing > CONSTANTS.VOICE_CORDS_BLUR_FROM_SWING) {
          context.globalAlpha = CONSTANTS.VOICE_CORDS_BLUR_ALPHA
          for (let column = 0; column < columns; column++) {
            const width =
              swing *
              CONSTANTS.VOICE_CORDS_REACH *
              gridRows *
              cordReach(cord, column / last)
            const from = Math.max(0, Math.ceil(middle - width))
            const to = Math.min(gridRows - 1, Math.floor(middle + width))
            for (let row = from; row <= to; row++) {
              const ink = blurInk(Math.abs(row - middle), width, swing)
              if (dithered(column, row, ink))
                context.fillRect(column, row, 1, 1)
            }
          }
        }
        const phase = still
          ? 0
          : (2 * Math.PI * cordSwingsPerSecond(cord) * now) / MS_PER_SECOND +
            cord * CONSTANTS.VOICE_CORDS_PHASE_APART
        cordRows(
          cord,
          swing,
          phase,
          gridRows,
          CONSTANTS.VOICE_CORDS_REACH,
          rows,
        )
        context.globalAlpha =
          CONSTANTS.VOICE_CORDS_REST_ALPHA +
          (CONSTANTS.VOICE_CORDS_SOUNDING_ALPHA -
            CONSTANTS.VOICE_CORDS_REST_ALPHA) *
            Math.min(1, 2 * swing)
        for (let column = 0; column < columns; column++) {
          const [top, bottom] = cordSpan(rows, column)
          context.fillRect(column, top, 1, bottom - top + 1)
        }
      }
    }

    let frame = 0
    const render = (now: number) => {
      frame = requestAnimationFrame(render)
      // One canvas pixel is one cell: the browser enlarges it without
      // smoothing, so the cells keep their edges.
      const columns = Math.max(
        1,
        Math.floor(canvas.clientWidth / CONSTANTS.VOICE_CORDS_CELL_PX),
      )
      const gridRows = Math.max(
        1,
        Math.floor(canvas.clientHeight / CONSTANTS.VOICE_CORDS_CELL_PX),
      )
      if (canvas.width !== columns || canvas.height !== gridRows) {
        canvas.width = columns
        canvas.height = gridRows
        rows = new Int16Array(columns)
      }
      if (now - colors.readAt > CONSTANTS.VOICE_CORDS_COLOR_PERIOD_MS) {
        const styles = getComputedStyle(canvas)
        colors.caller = `hsl(${styles.getPropertyValue('--highlight').trim()})`
        colors.assistant = `hsl(${styles.getPropertyValue('--content-primary').trim()})`
        colors.readAt = now
      }
      context.clearRect(0, 0, columns, gridRows)
      hear('microphone', cords.caller, now)
      hear('playback', cords.assistant, now)
      draw(cords.assistant, colors.assistant, now, columns, gridRows)
      draw(cords.caller, colors.caller, now, columns, gridRows)
    }
    frame = requestAnimationFrame(render)
    return () => cancelAnimationFrame(frame)
  }, [analyser, thinking])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={cn(
        'block h-full w-full [image-rendering:pixelated]',
        className,
      )}
    />
  )
}
