import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createPhotoThumbnail } from './createPhotoThumbnail'

/** Spec#162 3.2: 一覧に出す縮小画像 */

const file = new File(['x'], 'a.jpg', { type: 'image/jpeg' })
const drawImage = vi.fn()
const close = vi.fn()

function stubBitmap(width: number, height: number) {
  const bitmap = { width, height, close }
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap))
  return bitmap
}

function stubCanvas(blob: Blob | null) {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => callback(blob))
}

describe('createPhotoThumbnail', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:thumbnail') }))
    stubCanvas(new Blob(['x'], { type: 'image/jpeg' }))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it.each([
    ['横長', [4000, 3000], [640, 480]],
    ['縦長', [3000, 4000], [480, 640]],
    ['極端に細長い（短い辺が0にならない）', [4000, 1], [640, 1]],
  ])('%sの写真は、縦横の比を保って長い辺を640pxに縮める', async (_label, [width, height], [toWidth, toHeight]) => {
    const bitmap = stubBitmap(width, height)
    expect(await createPhotoThumbnail(file)).toEqual({ url: 'blob:thumbnail', width: toWidth, height: toHeight })
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, toWidth, toHeight)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('640px以下の写真は、大きさを変えない', async () => {
    stubBitmap(300, 200)
    expect(await createPhotoThumbnail(file)).toMatchObject({ width: 300, height: 200 })
  })

  it('画像を開けない（壊れている・HEIC に対応していない）ときは、エラーにする', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('decode')))
    await expect(createPhotoThumbnail(file)).rejects.toThrow()
  })

  it('縮小画像を作れなかったときは、エラーにする', async () => {
    stubBitmap(300, 200)
    stubCanvas(null)
    await expect(createPhotoThumbnail(file)).rejects.toThrow()
  })

  it.each([
    ['描く準備ができない', () => vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)],
    ['描いている途中で失敗した', () => drawImage.mockImplementationOnce(() => { throw new Error('draw') })],
  ])('%sときも、開いた画像のメモリを解放する', async (_label, breakCanvas) => {
    stubBitmap(300, 200)
    breakCanvas()
    await expect(createPhotoThumbnail(file)).rejects.toThrow()
    expect(close).toHaveBeenCalledTimes(1)
  })
})
