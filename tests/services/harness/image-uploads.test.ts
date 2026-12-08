import { ROUTES } from '@/services/harness/protocol'
import type { FileGroup } from '@/services/harness/types'
import { expect, it, vi } from 'vitest'
import { client, signIn, testSession } from '../../harness-fixture'

// The images the harness takes: scaled down until the shorter side fits
// imageMaxSide and the longer imageMaxLongSide. A harness that names no
// imageMaxLongSide has the longer side fit imageMaxSide.
const IMAGES: FileGroup = {
  accept: ['.png'],
  maxBytes: 4096,
  imageMaxSide: 1536,
  imageMaxLongSide: 11616,
}
const { imageMaxLongSide: _, ...OLDER_HARNESS_IMAGES } = IMAGES

// Uploads a picked image the browser decodes at width by height. The canvas
// encodes the size it was drawn at, so the uploaded file names it.
async function uploadImage(group: FileGroup, [width, height]: number[]) {
  const api = signIn({
    cloud: true,
    session: {
      ...testSession,
      composer: { ...testSession.composer, attachments: [group] },
    },
  })
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:picked')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.stubGlobal(
    'Image',
    class {
      src = ''
      naturalWidth = width
      naturalHeight = height
      decode = async () => {}
    },
  )
  const drawImage = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillRect: vi.fn(),
    drawImage,
  } as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    callback,
  ) {
    callback(new Blob([`${this.width}x${this.height}`], { type: 'image/jpeg' }))
  })
  client.upload.mockResolvedValue({
    attachment: {
      id: 'att_page',
      kind: 'image',
      fileName: 'page.png',
      mimeType: 'image/jpeg',
    },
  })
  const picked = new File(['picked page'], 'page.png', { type: 'image/png' })
  await api.upload(ROUTES.attachmentUpload, picked)
  expect(URL.createObjectURL).toHaveBeenCalledExactlyOnceWith(picked)
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:picked')
  return {
    picked,
    uploaded: client.upload.mock.calls[0][1] as File,
    drawImage,
  }
}

it('uploads a long screenshot within both bounds as it was picked', async () => {
  const { picked, uploaded, drawImage } = await uploadImage(
    IMAGES,
    [1000, 8000],
  )

  expect(uploaded).toBe(picked)
  expect(drawImage).not.toHaveBeenCalled()
})

it.each([
  {
    image: 'a long image wider than the shorter bound',
    group: IMAGES,
    picked: [3000, 12000],
    uploaded: [1536, 6144],
  },
  {
    image: 'a long thin image past the longer bound',
    group: IMAGES,
    picked: [1500, 30000],
    uploaded: [580, 11616],
  },
  {
    image: 'a photo',
    group: IMAGES,
    picked: [4032, 3024],
    uploaded: [2048, 1536],
  },
  {
    image: 'a photo, for a harness without a longer bound',
    group: OLDER_HARNESS_IMAGES,
    picked: [4032, 3024],
    uploaded: [1536, 1152],
  },
  {
    image: 'a long screenshot, for a harness without a longer bound',
    group: OLDER_HARNESS_IMAGES,
    picked: [1000, 8000],
    uploaded: [192, 1536],
  },
])(
  'scales $image from $picked to $uploaded before it uploads',
  async ({ group, picked: size, uploaded: [width, height] }) => {
    const { uploaded, drawImage } = await uploadImage(group, size)

    expect(await uploaded.text()).toBe(`${width}x${height}`)
    expect(uploaded).toMatchObject({ name: 'page.png', type: 'image/jpeg' })
    expect(drawImage).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      0,
      0,
      width,
      height,
    )
  },
)
