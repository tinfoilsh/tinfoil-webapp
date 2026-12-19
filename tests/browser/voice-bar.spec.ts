import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'

// How far from the middle row the bar's canvas holds a color, or any ink
// when none is given, in rows: voices at rest are one line, and one that
// sounds reaches away from it. -1 when the canvas holds none.
const reachOf = (color: [number, number, number] | null) => {
  const TOLERANCE = 6
  const canvas = document.querySelector('canvas')!
  const { data, width, height } = canvas
    .getContext('2d')!
    .getImageData(0, 0, canvas.width, canvas.height)
  const middle = Math.round((height - 1) / 2)
  let reach = -1
  for (let row = 0; row < height; row++)
    for (let column = 0; column < width; column++) {
      const at = 4 * (row * width + column)
      if (
        data[at + 3] > 0 &&
        (color ?? []).every(
          (channel, index) => Math.abs(data[at + index] - channel) <= TOLERANCE,
        )
      )
        reach = Math.max(reach, Math.abs(row - middle))
    }
  return reach
}

test('the voice bar draws the voice that sounds as cords swinging in its color, and a touch on them ends the conversation', async ({
  page,
}) => {
  const from = resolve('src/styles/tailwind.css')
  const [styles, bundle] = await Promise.all([
    postcss([tailwindcss(resolve('tailwind.config.js'))]).process(
      await readFile(from, 'utf8'),
      { from },
    ),
    build({
      stdin: {
        resolveDir: process.cwd(),
        loader: 'tsx',
        contents: `
          import { createRoot } from 'react-dom/client'
          import { VoiceBar } from '@tinfoil/chat-ui/voice-bar'
          // A low voice on the microphone's side, once a click lets the
          // page make sound; the assistant stays silent.
          let microphone
          document.querySelector('#speak').addEventListener('click', () => {
            const audio = new AudioContext()
            const voice = new OscillatorNode(audio, { frequency: 130 })
            microphone = new AnalyserNode(audio)
            voice.connect(microphone)
            voice.start()
          })
          const analyser = (of) => (of === 'microphone' ? microphone : undefined)
          createRoot(document.querySelector('main')).render(
            <VoiceBar
              status="hearing"
              analyser={analyser}
              onEnd={() => { document.title = 'ended' }}
            />
          )
        `,
      },
      define: { 'process.env': '{}' },
      jsx: 'automatic',
      bundle: true,
      write: false,
    }),
  ])
  await page.setContent(
    '<button id="speak">Speak</button><main style="width: 40rem"></main>',
  )
  await page.addStyleTag({ content: styles.css })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const colors = await page.locator('canvas').evaluate((canvas) => {
    const rgbOf = (token: string): [number, number, number] => {
      const probe = document.createElement('canvas').getContext('2d')!
      probe.fillStyle = `hsl(${getComputedStyle(canvas).getPropertyValue(token)})`
      probe.fillRect(0, 0, 1, 1)
      const [red, green, blue] = probe.getImageData(0, 0, 1, 1).data
      return [red, green, blue]
    }
    return {
      caller: rgbOf('--highlight'),
      assistant: rgbOf('--content-primary'),
    }
  })

  // At rest both voices lie on the middle row.
  await expect.poll(() => page.evaluate(reachOf, null)).toBe(0)

  await page.getByRole('button', { name: 'Speak' }).click()

  await expect
    .poll(() => page.evaluate(reachOf, colors.caller))
    .toBeGreaterThan(2)
  expect(await page.evaluate(reachOf, colors.assistant)).toBeLessThanOrEqual(0)
  // The cords are the whole bar, and the bar is what ends the conversation.
  const bar = page.getByRole('button', { name: 'End voice conversation' })
  const [cords, button] = await Promise.all([
    page.locator('canvas').boundingBox(),
    bar.boundingBox(),
  ])
  expect(cords).toEqual(button)
  await page.locator('canvas').click()
  await expect(page).toHaveTitle('ended')
})
