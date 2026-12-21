import { useEffect, useRef } from 'react'
import { blurInk, DITHER_CELL_PX, dithered } from './dither'
import { cn } from './utils'
import {
  bandDecibels,
  CORD_COUNT,
  cordReach,
  followLevels,
  QUIETEST_VOICE_DB,
  voiceLevels,
} from './voice-cords-model'

/** One of the two voices of a spoken conversation: the caller's, as the microphone sends it, or the assistant's, as it is played. */
export type VoiceSide = 'microphone' | 'playback'

export const VOICE_CORDS_CONSTANTS = {
  // The side of a cell of the grid the cords are drawn on, in CSS pixels.
  VOICE_CORDS_CELL_PX: DITHER_CELL_PX,
  // How an analyser is set to hear a voice: lines fine enough for a low
  // pitch, and steady enough from one frame to the next.
  VOICE_CORDS_ANALYSER_LINES: 2048,
  VOICE_CORDS_ANALYSER_SMOOTHING: 0.7,
  // How far the lowest cord swings at its loudest, as a share of the height.
  VOICE_CORDS_REACH: 0.44,
  // The cords at rest are one faint line, which goes as a voice sounds: it
  // is gone once a cord swings this far.
  // The line defines the axis of the tapered dots. Only the dots are painted.
  VOICE_CORDS_REST_UNTIL_SWING: 0.6,
  VOICE_CORDS_BLUR_ALPHA: 0.4,
  // A cord that swings less than this has no blur drawn.
  VOICE_CORDS_BLUR_FROM_SWING: 0.04,
  // While the assistant thinks, its lowest cords stir a little.
  // All quiet states share this motion, including startup before audio is available.
  REST_VARIATION: 0.13,
  REST_PERIOD_MS: 2600,
  WAVE_DRIFT: 0.12,
  LISTENING_LEVELS: [0.34, 0.46, 0.4],
  ILLUSTRATION_LEVELS: [0.56, 0.94, 1, 0.84, 0.72],
  ILLUSTRATION_PERIOD_MS: 6000,
  ILLUSTRATION_VARIATION: 0.14,
  // How often the colors are read again, for a theme or an accent that
  // changed.
  VOICE_CORDS_COLOR_PERIOD_MS: 1000,
} as const
const CONSTANTS = VOICE_CORDS_CONSTANTS

interface VoiceCordsProps {
  /** The analyser of a voice, once its audio is prepared. */
  analyser: ((of: VoiceSide) => AnalyserNode | undefined) | 'illustration'
  /** The assistant is working on its reply. */
  thinking?: boolean
  /** The conversation hears the caller speak. */
  hearing?: boolean
  speaking?: boolean
  className?: string
}

interface Cords {
  caller: Float32Array
  assistant: Float32Array
  /** The loudest each voice has been of late, in decibels. */
  loudest: Record<VoiceSide, number>
  levels: Float32Array
  decibels: Float32Array
  spectrum: Float32Array<ArrayBuffer>
}

/**
 * The two voices of a spoken conversation as cords held at both ends, drawn
 * a cell at a time: the caller's in the accent color, the assistant's in the
 * color of text. A cord swings when its band of the voice sounds, and what
 * is drawn of it is the blur of its swing, as a dither; at rest they all lie
 * in one faint line. Both voices move their cords alike, however loud each
 * comes.
 */
export function VoiceCords({
  analyser,
  thinking,
  hearing,
  speaking,
  className,
}: VoiceCordsProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const cordsRef = useRef<Cords | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return
    const cords = (cordsRef.current ??= {
      caller: new Float32Array(CORD_COUNT),
      assistant: new Float32Array(CORD_COUNT),
      loudest: {
        microphone: QUIETEST_VOICE_DB,
        playback: QUIETEST_VOICE_DB,
      },
      levels: new Float32Array(CORD_COUNT),
      decibels: new Float32Array(CORD_COUNT),
      spectrum: new Float32Array(CONSTANTS.VOICE_CORDS_ANALYSER_LINES / 2),
    })
    const colors = { caller: '', assistant: '', readAt: -Infinity }
    const tuned = new WeakSet<AnalyserNode>()
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const resting = new Float32Array(CONSTANTS.LISTENING_LEVELS.length)

    /** Moves a voice's cords toward what its analyser hears now. */
    const hear = (of: VoiceSide, swings: Float32Array, now: number) => {
      if (analyser === 'illustration') {
        if (of === 'microphone') {
          const phase = (2 * Math.PI * now) / CONSTANTS.ILLUSTRATION_PERIOD_MS
          CONSTANTS.ILLUSTRATION_LEVELS.forEach((level, index) => {
            swings[index] =
              level *
              (1 -
                CONSTANTS.ILLUSTRATION_VARIATION *
                  (1 + Math.sin(phase + index)))
          })
        }
        return
      }
      const node = analyser(of)
      cords.levels.fill(0)
      if (node) {
        if (!tuned.has(node)) {
          tuned.add(node)
          node.fftSize = CONSTANTS.VOICE_CORDS_ANALYSER_LINES
          node.smoothingTimeConstant = CONSTANTS.VOICE_CORDS_ANALYSER_SMOOTHING
        }
        node.getFloatFrequencyData(cords.spectrum)
        bandDecibels(cords.spectrum, node.context.sampleRate, cords.decibels)
        cords.loudest[of] = voiceLevels(
          cords.decibels,
          cords.loudest[of],
          of === 'microphone' && !!hearing,
          cords.levels,
        )
      }
      followLevels(swings, cords.levels)
    }

    let drift = 0
    const draw = (
      swings: Float32Array,
      color: string,
      columns: number,
      gridRows: number,
      opacity = 1,
    ) => {
      const middle = (gridRows - 1) / 2
      const last = Math.max(1, columns - 1)
      context.fillStyle = color
      context.globalAlpha =
        analyser === 'illustration'
          ? 1
          : CONSTANTS.VOICE_CORDS_BLUR_ALPHA * opacity
      for (let cord = 0; cord < swings.length; cord++) {
        const swing = swings[cord]
        if (swing <= CONSTANTS.VOICE_CORDS_BLUR_FROM_SWING) continue
        for (let column = 0; column < columns; column++) {
          const along = column / last
          // Keep both ends fixed as the peaks move, even for a steady tone.
          const width =
            swing *
            CONSTANTS.VOICE_CORDS_REACH *
            gridRows *
            cordReach(cord, along + drift * along * (1 - along))
          const from = Math.max(0, Math.ceil(middle - width))
          const to = Math.min(gridRows - 1, Math.floor(middle + width))
          for (let row = from; row <= to; row++) {
            const ink = blurInk(Math.abs(row - middle), width, swing)
            if (dithered(column, row, ink)) context.fillRect(column, row, 1, 1)
          }
        }
      }
    }

    /** The line the cords lie in at rest, fainter the further one swings. */
    const drawRest = (phase: number, columns: number, gridRows: number) => {
      if (analyser === 'illustration') return
      let widest = 0
      for (const swing of cords.caller) widest = Math.max(widest, swing)
      for (const swing of cords.assistant) widest = Math.max(widest, swing)
      const rest = 1 - widest / CONSTANTS.VOICE_CORDS_REST_UNTIL_SWING
      if (rest <= 0) return
      if (reducedMotion.matches) {
        // A quiet microphone leaves a still dither above the edge of the card.
        resting.set(CONSTANTS.LISTENING_LEVELS)
      } else {
        CONSTANTS.LISTENING_LEVELS.forEach((level, index) => {
          const offset = (2 * Math.PI * index) / resting.length
          resting[index] =
            level + CONSTANTS.REST_VARIATION * Math.sin(phase + offset)
        })
      }
      draw(
        resting,
        thinking || speaking ? colors.assistant : colors.caller,
        columns,
        gridRows,
        rest,
      )
    }

    let frame = 0
    const still = analyser === 'illustration' && reducedMotion.matches
    const render = (now: number) => {
      if (!still) frame = requestAnimationFrame(render)
      // One canvas pixel is one cell: the browser enlarges it without
      // smoothing, so the cells keep their edges.
      const columns = Math.max(
        1,
        Math.floor(canvas.clientWidth / CONSTANTS.VOICE_CORDS_CELL_PX),
      )
      // Align the center between rows. A sample exactly on the axis has
      // full ink even at the tapered ends, drawing a dotted horizontal line.
      const halfRows = Math.max(
        1,
        Math.round(canvas.clientHeight / (2 * CONSTANTS.VOICE_CORDS_CELL_PX)),
      )
      const gridRows = 2 * halfRows
      if (canvas.width !== columns || canvas.height !== gridRows) {
        canvas.width = columns
        canvas.height = gridRows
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
      const phase = (2 * Math.PI * now) / CONSTANTS.REST_PERIOD_MS
      drift =
        analyser === 'illustration' || reducedMotion.matches
          ? 0
          : CONSTANTS.WAVE_DRIFT * Math.sin(phase)
      drawRest(phase, columns, gridRows)
      draw(cords.assistant, colors.assistant, columns, gridRows)
      draw(cords.caller, colors.caller, columns, gridRows)
    }
    if (still) {
      const observer = new ResizeObserver(() => render(0))
      observer.observe(canvas)
      const theme = new MutationObserver(() => {
        colors.readAt = -Infinity
        render(0)
      })
      theme.observe(document.documentElement, {
        attributeFilter: ['class', 'data-theme', 'data-accent'],
      })
      return () => {
        observer.disconnect()
        theme.disconnect()
      }
    }
    frame = requestAnimationFrame(render)
    return () => cancelAnimationFrame(frame)
  }, [analyser, thinking, hearing, speaking])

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
