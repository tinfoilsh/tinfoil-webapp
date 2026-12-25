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

test('the voice pattern reacts behind an editable draft with a separate Stop button', async ({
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
          import { useRef, useState } from 'react'
          import { Composer } from '@tinfoil/chat-ui/composer'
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
          function Chat() {
            const [input, setInput] = useState('')
            return <Composer
              input={input}
              setInput={setInput}
              inputRef={useRef(null)}
              inputMinHeight="40px"
              busy
              hasMessages
              voiceActive
              onSubmit={() => { document.title = 'sent' }}
              trailingControls={<VoiceBar
                status="hearing"
                analyser={analyser}
                onEnd={() => { document.title = 'ended' }}
              />}
            />
          }
          createRoot(document.querySelector('main')).render(<Chat />)
        `,
      },
      define: { 'process.env': '{}' },
      jsx: 'automatic',
      bundle: true,
      write: false,
    }),
  ])
  await page.setContent(
    '<button id="speak">Speak</button><main style="max-width: 40rem; margin: 12rem auto; padding: 0 1rem"></main>',
  )
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addStyleTag({ content: styles.css })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const wave = page.locator('canvas')
  const opacity = await wave.evaluate((canvas) => {
    const [fade] = canvas.getAnimations()
    const duration = Number(fade.effect!.getTiming().duration)
    fade.pause()
    return [0, 0.5, 1].map((progress) => {
      fade.currentTime = duration * progress
      return Number(getComputedStyle(canvas).opacity)
    })
  })
  expect(opacity[0]).toBe(0)
  expect(opacity[1]).toBeGreaterThan(0)
  expect(opacity[1]).toBeLessThan(1)
  expect(opacity[2]).toBe(1)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  expect(await wave.evaluate((canvas) => canvas.getAnimations().length)).toBe(0)
  await expect(wave).toHaveCSS('opacity', '1')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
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
  await expect.poll(() => page.evaluate(reachOf, null)).toBeGreaterThan(2)
  const pattern = () =>
    page.evaluate(() => document.querySelector('canvas')!.toDataURL())
  const quiet = await pattern()
  await expect.poll(pattern).not.toBe(quiet)

  await page.getByRole('button', { name: 'Speak' }).click()

  await expect
    .poll(() => page.evaluate(reachOf, colors.caller))
    .toBeGreaterThan(20)
  expect(await page.evaluate(reachOf, colors.assistant)).toBeLessThanOrEqual(0)
  // The cords are the whole bar, and the bar is what ends the conversation.
  const bar = page.getByRole('button', { name: 'Stop voice conversation' })
  const draft = page.getByRole('textbox', { name: 'Message' })
  const [cords, button, input] = await Promise.all([
    page.locator('canvas').boundingBox(),
    bar.boundingBox(),
    draft.boundingBox(),
  ])
  expect(cords!.x).toBeLessThan(input!.x)
  expect(cords!.x + cords!.width).toBeGreaterThan(button!.x + button!.width)
  expect(cords!.y + cords!.height / 2).toBeLessThan(input!.y)
  expect(cords!.y + cords!.height).toBeGreaterThan(button!.y + button!.height)
  const behindCard = await draft.evaluate((textarea) => {
    const canvas = document.querySelector('canvas')!
    const { x, y, width, height } = textarea.getBoundingClientRect()
    // Include the decorative canvas in the browser's front-to-back hit test.
    canvas.style.pointerEvents = 'auto'
    const layers = document.elementsFromPoint(x + width / 2, y + height / 2)
    canvas.style.removeProperty('pointer-events')
    const card = layers.findIndex(
      (layer) =>
        layer !== textarea &&
        layer.contains(textarea) &&
        getComputedStyle(layer).backgroundColor.startsWith('rgb('),
    )
    return card >= 0 && layers.indexOf(canvas) > card
  })
  expect(behindCard).toBe(true)
  await expect(
    page.getByRole('button', { name: 'Stop generation' }),
  ).toBeHidden()
  await draft.click()
  await draft.fill('A written message\nwith a second line\nand a third')
  const [background, writing] = await Promise.all([
    page.locator('canvas').boundingBox(),
    draft.boundingBox(),
  ])
  expect(background!.y + background!.height / 2).toBeLessThan(writing!.y)
  const phone = { width: 375, height: 667 }
  await page.setViewportSize(phone)
  await expect(bar).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    phone.width,
  )
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
  await expect(page).not.toHaveTitle('ended')
  await bar.click()
  await expect(page).toHaveTitle('ended')
})
