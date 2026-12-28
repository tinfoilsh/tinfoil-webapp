import { expect, test } from '@playwright/test'
import { previewPage } from './preview-page'

// Half a CSS pixel accommodates fractional line-height rounding (e.g. 22.75px
// rounds to 23px for textarea scrollHeight).
const ALIGNMENT_TOLERANCE_PX = 0.5
const INPUT_MIN_HEIGHT_PX = 28
const WELCOME_INPUT_MIN_HEIGHT_PX = 36
const SMALL_TEXT_SCALE = 0.875

test('centers single-line text against the compact composer controls across text sizes', async ({
  page,
}) => {
  await previewPage(
    page,
    `
    import { createRoot } from 'react-dom/client'
    import { useRef, useState } from 'react'
    import { Composer, type ComposerHandle } from '@tinfoil/chat-ui/composer'

    function CompactComposer() {
      const [input, setInput] = useState('One line of text')
      const [hasMessages, setHasMessages] = useState(false)
      const [stacked, setStacked] = useState(false)
      const composerRef = useRef<ComposerHandle>(null)
      const inputRef = useRef<HTMLTextAreaElement>(null)
      return (
        <>
          <button type="button" onClick={() => setHasMessages(true)}>
            Start chat
          </button>
          <button type="button" onClick={() => composerRef.current?.resize()}>
            Resize
          </button>
          <button type="button" onClick={() => setStacked((value) => !value)}>
            Toggle stacked
          </button>
          <div data-chat-input-area>
            <Composer
              ref={composerRef}
              input={input}
              setInput={setInput}
              onSubmit={(e) => e.preventDefault()}
              busy={false}
              onCancel={() => {}}
              inputRef={inputRef}
              inputMinHeight={
                hasMessages
                  ? '${INPUT_MIN_HEIGHT_PX}px'
                  : '${WELCOME_INPUT_MIN_HEIGHT_PX}px'
              }
              hasMessages={hasMessages}
              stacked={stacked}
              leadingControls={
                <button
                  type="button"
                  aria-label="Input options"
                  className="flex h-7 w-7 items-center justify-center"
                >
                  +
                </button>
              }
            />
          </div>
        </>
      )
    }

    createRoot(document.querySelector('main')!).render(<CompactComposer />)
  `,
  )

  const draft = page.getByRole('textbox', { name: 'Message' })
  const plus = page.getByRole('button', { name: 'Input options' })
  const send = page.getByRole('button', { name: 'Send' })

  const measure = async () => {
    const [draftBox, plusBox, sendBox, lineHeight] = await Promise.all([
      draft.boundingBox(),
      plus.boundingBox(),
      send.boundingBox(),
      draft.evaluate((el) =>
        Number.parseFloat(getComputedStyle(el).lineHeight),
      ),
    ])
    const textMid = draftBox!.y + lineHeight / 2
    const plusMid = plusBox!.y + plusBox!.height / 2
    const sendMid = sendBox!.y + sendBox!.height / 2
    return {
      draftHeight: draftBox!.height,
      lineHeight,
      offsetFromPlus: Math.abs(textMid - plusMid),
      offsetFromSend: Math.abs(textMid - sendMid),
    }
  }

  // Welcome two-row layout keeps honoring its taller inputMinHeight.
  await expect
    .poll(async () => (await draft.boundingBox())!.height)
    .toBeGreaterThanOrEqual(WELCOME_INPUT_MIN_HEIGHT_PX)

  await page.getByRole('button', { name: 'Start chat' }).click()

  // Default chat text size (16px, 26px line height) must not clamp to 28px.
  await expect
    .poll(async () => {
      const m = await measure()
      return m.draftHeight === Math.round(m.lineHeight)
    })
    .toBe(true)
  const atDefault = await measure()
  expect(atDefault.draftHeight).toBe(Math.round(atDefault.lineHeight))
  expect(atDefault.offsetFromPlus).toBeLessThanOrEqual(ALIGNMENT_TOLERANCE_PX)
  expect(atDefault.offsetFromSend).toBeLessThanOrEqual(ALIGNMENT_TOLERANCE_PX)

  // Small chat text size (14px, 22.75px line height) stays centered too.
  await page.evaluate(
    () => (document.documentElement.dataset.chatTextSize = 'small'),
  )
  await page.getByRole('button', { name: 'Resize' }).click()
  await expect
    .poll(async () => (await measure()).draftHeight)
    .toBe(Math.round(atDefault.lineHeight * SMALL_TEXT_SCALE))

  const atSmall = await measure()
  expect(atSmall.offsetFromPlus).toBeLessThanOrEqual(ALIGNMENT_TOLERANCE_PX)
  expect(atSmall.offsetFromSend).toBeLessThanOrEqual(ALIGNMENT_TOLERANCE_PX)

  // Stacked two-row mode keeps honoring inputMinHeight.
  await page.getByRole('button', { name: 'Toggle stacked' }).click()
  await expect
    .poll(async () => (await draft.boundingBox())!.height)
    .toBeGreaterThanOrEqual(INPUT_MIN_HEIGHT_PX)
})

test('moves the welcome voice button off the primary fill without a background transition flicker', async ({
  page,
}) => {
  await previewPage(
    page,
    `
    import { createRoot } from 'react-dom/client'
    import { useRef, useState } from 'react'
    import { Composer } from '@tinfoil/chat-ui/composer'
    import { VoiceButton } from '@tinfoil/chat-ui/voice-bar'

    function WelcomeComposer() {
      const [input, setInput] = useState('')
      return (
        <Composer
          input={input}
          setInput={setInput}
          onSubmit={(e) => e.preventDefault()}
          busy={false}
          onCancel={() => {}}
          inputRef={useRef<HTMLTextAreaElement>(null)}
          inputMinHeight="${WELCOME_INPUT_MIN_HEIGHT_PX}px"
          renderVoiceButton={(primary) => (
            <VoiceButton primary={primary} onStart={() => {}} />
          )}
        />
      )
    }

    createRoot(document.querySelector('main')!).render(<WelcomeComposer />)
  `,
  )

  const draft = page.getByRole('textbox', { name: 'Message' })
  const voice = page.getByRole('button', { name: 'Start voice conversation' })

  const primaryBg = await voice.evaluate(
    (el) => getComputedStyle(el).backgroundColor,
  )
  expect(primaryBg).not.toBe('rgba(0, 0, 0, 0)')

  await page.evaluate(() => {
    const win = window as Window & { __voiceTransitions?: string[] }
    win.__voiceTransitions = []
    document.addEventListener('transitionrun', (event) => {
      if (
        event.target instanceof HTMLElement &&
        event.target.getAttribute('aria-label') === 'Start voice conversation'
      ) {
        win.__voiceTransitions?.push(event.propertyName)
      }
    })
  })

  const waitFramesAndRead = () =>
    voice.evaluate(
      (el) =>
        new Promise<{ backgroundColor: string; transitions: string[] }>(
          (resolve) =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() =>
                resolve({
                  backgroundColor: getComputedStyle(el).backgroundColor,
                  transitions: [
                    ...((window as Window & { __voiceTransitions?: string[] })
                      .__voiceTransitions ?? []),
                  ],
                }),
              ),
            ),
        ),
    )

  await draft.fill('a')
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()

  const afterTyping = await waitFramesAndRead()
  expect(afterTyping.backgroundColor).toBe('rgba(0, 0, 0, 0)')
  expect(afterTyping.transitions).toEqual([])

  await draft.fill('')
  await expect(page.getByRole('button', { name: 'Send' })).toBeHidden()

  const afterClearing = await waitFramesAndRead()
  expect(afterClearing.backgroundColor).toBe(primaryBg)
  expect(afterClearing.transitions).toEqual([])
})
