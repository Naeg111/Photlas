import { describe, it, expect, vi, beforeEach } from 'vitest'
import { analyzedPhoto, readyDraft } from '../test/photoBatch'
import { analyzeDraft, EmptyAnalysisError } from './analyzeDraft'
import { resizeImageToBlobForAnalyze } from './cropImageToBlob'
import { analyzePhoto } from './photoAnalyzeApi'

/** Spec#162 3.5: 写真1枚の解析 */

vi.mock('./cropImageToBlob', () => ({ resizeImageToBlobForAnalyze: vi.fn() }))
vi.mock('./photoAnalyzeApi', () => ({ analyzePhoto: vi.fn() }))

describe('analyzeDraft', () => {
  const resized = new Blob(['resized'])
  const revokeObjectURL = vi.fn()

  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:original', revokeObjectURL }))
    vi.mocked(resizeImageToBlobForAnalyze).mockResolvedValue(resized)
    vi.mocked(analyzePhoto).mockResolvedValue(analyzedPhoto())
  })

  it('縮小した画像と、カテゴリーの推定に使う EXIF の値だけを送る（撮影位置は送らない）', async () => {
    const { signal } = new AbortController()
    const draft = readyDraft('a', {}, { focalLength35mm: 24, iso: 100, exposureTimeSeconds: 0.01, gpsAltitude: 120, latitude: 35, longitude: 139 })

    await expect(analyzeDraft(draft, signal)).resolves.toEqual(analyzedPhoto())

    expect(analyzePhoto).toHaveBeenCalledWith(resized, {
      signal,
      exif: {
        focalLength35mm: 24,
        iso: 100,
        exposureTimeSeconds: 0.01,
        dateTimeOriginal: '2025-11-11T14:30:00',
        gpsAltitude: 120,
      },
    })
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:original')
  })

  it('analyzeToken のない応答（Rekognition のエラー）は、失敗として扱う', async () => {
    vi.mocked(analyzePhoto).mockResolvedValue(analyzedPhoto({ analyzeToken: null }))
    await expect(analyzeDraft(readyDraft('a'), new AbortController().signal)).rejects.toBeInstanceOf(EmptyAnalysisError)
  })

  it('画像を縮小しているあいだに止めたら、送らない', async () => {
    const controller = new AbortController()
    vi.mocked(resizeImageToBlobForAnalyze).mockImplementation(async () => {
      controller.abort()
      return resized
    })
    await expect(analyzeDraft(readyDraft('a'), controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(analyzePhoto).not.toHaveBeenCalled()
  })
})
