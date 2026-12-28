import { expect, test } from '@playwright/test'
import { previewPage } from './preview-page'

test.use({ hasTouch: true })

test('reply image thumbnails stay the same size after opening and closing the lightbox on mobile', async ({
  page,
}) => {
  await page.setViewportSize({ width: 430, height: 932 })
  await previewPage(
    page,
    `
    import { createRoot } from 'react-dom/client'
    import { ImageGalleryProvider } from './src/components/chat/image-gallery-context'
    import { DocumentList } from './src/components/chat/renderers/components/DocumentList'

    function pngData(width, height, color) {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, width, height)
      return canvas
    }

    const thumbs = {
      att_landscape: pngData(256, 192, '#3b82f6').toDataURL('image/png').split(',')[1],
      att_portrait: pngData(192, 256, '#10b981').toDataURL('image/png').split(',')[1],
    }
    const fulls = {
      att_landscape: new Promise((resolve) =>
        pngData(1536, 1152, '#ef4444').toBlob(resolve, 'image/png'),
      ),
      att_portrait: new Promise((resolve) =>
        pngData(1152, 1536, '#f59e0b').toBlob(resolve, 'image/png'),
      ),
    }

    let releaseFull
    const fullReady = new Promise((resolve) => {
      releaseFull = resolve
    })
    window.releaseFullImages = () => releaseFull()

    const attachments = [
      {
        id: 'att_landscape',
        type: 'image',
        fileName: 'glitch_hero.png',
        mimeType: 'image/png',
        thumbnailBase64: thumbs.att_landscape,
      },
      {
        id: 'att_portrait',
        type: 'image',
        fileName: 'portrait.png',
        mimeType: 'image/png',
        thumbnailBase64: thumbs.att_portrait,
      },
    ]
    const messages = [
      {
        id: 'm1',
        role: 'assistant',
        content: 'Here are the images.',
        timestamp: new Date('2026-12-25T12:00:00Z'),
        attachments,
      },
    ]

    createRoot(document.querySelector('main')).render(
      <ImageGalleryProvider
        messages={messages}
        loadImage={async (attachment) => {
          await fullReady
          return fulls[attachment.id]
        }}
      >
        <DocumentList attachments={attachments} messageIndex={0} owner="reply" />
      </ImageGalleryProvider>,
    )
  `,
  )

  const landscapeButton = page.getByRole('button', {
    name: 'View image glitch_hero.png',
  })
  const landscapeImg = landscapeButton.getByRole('img', {
    name: 'glitch_hero.png',
  })
  const portraitButton = page.getByRole('button', {
    name: 'View image portrait.png',
  })
  const portraitImg = portraitButton.getByRole('img', { name: 'portrait.png' })

  await expect(landscapeImg).toBeVisible()
  await expect(portraitImg).toBeVisible()
  await expect
    .poll(() =>
      landscapeImg.evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(256)
  await expect
    .poll(() =>
      portraitImg.evaluate((img: HTMLImageElement) => img.naturalHeight),
    )
    .toBe(256)

  const beforeLandscape = await landscapeImg.boundingBox()
  const beforePortrait = await portraitImg.boundingBox()
  expect(beforeLandscape).not.toBeNull()
  expect(beforePortrait).not.toBeNull()

  await landscapeButton.tap()
  await page.evaluate(() => (window as any).releaseFullImages())

  const dialog = page.getByRole('region', { name: 'Photo gallery' })
  await expect(dialog).toBeVisible()
  await expect
    .poll(() =>
      dialog
        .locator('img[alt="glitch_hero.png"]')
        .first()
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(1536)

  await page.getByRole('button', { name: 'Close' }).tap()
  await expect(dialog).toBeHidden()

  await expect
    .poll(() =>
      landscapeImg.evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(1536)
  await expect
    .poll(() =>
      portraitImg.evaluate((img: HTMLImageElement) => img.naturalHeight),
    )
    .toBe(1536)

  const afterLandscape = await landscapeImg.boundingBox()
  const afterPortrait = await portraitImg.boundingBox()
  expect(afterLandscape).not.toBeNull()
  expect(afterPortrait).not.toBeNull()

  expect(
    Math.abs(afterLandscape!.width - beforeLandscape!.width),
  ).toBeLessThanOrEqual(1)
  expect(
    Math.abs(afterLandscape!.height - beforeLandscape!.height),
  ).toBeLessThanOrEqual(1)
  expect(
    Math.abs(afterPortrait!.width - beforePortrait!.width),
  ).toBeLessThanOrEqual(1)
  expect(
    Math.abs(afterPortrait!.height - beforePortrait!.height),
  ).toBeLessThanOrEqual(1)
})
