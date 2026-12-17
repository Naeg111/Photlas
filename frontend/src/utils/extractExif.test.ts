import { describe, it, expect, vi, beforeEach } from 'vitest'
import { extractExif, type ExifData } from './extractExif'

/**
 * EXIF情報自動抽出ユーティリティのテスト
 * Spec#41: EXIF情報の自動抽出（フロントエンド）
 */

// exifrのモック
vi.mock('exifr', () => ({
  default: {
    parse: vi.fn(),
  },
}))

import exifr from 'exifr'

const mockParse = vi.mocked(exifr.parse)

const TAKEN_AT_RAW = '2024:12:25 15:30:00'

/** 撮影日時のある写真として exifr の結果を返させ、読み取った EXIF を取り出す */
async function extractAccepted(raw: object, file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })): Promise<ExifData> {
  mockParse.mockResolvedValue({ DateTimeOriginal: TAKEN_AT_RAW, ...raw })
  const result = await extractExif(file)
  if (result.status !== 'accepted') throw new Error(`弾かれた: ${result.reason}`)
  return result.exif
}

describe('extractExif', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('EXIF情報の抽出', () => {
    it('should extract all EXIF fields from a JPEG file', async () => {
      const exif = await extractAccepted({
        OffsetTimeOriginal: '+09:00',
        latitude: 35.6762,
        longitude: 139.6503,
        Make: 'Canon',
        Model: 'Canon EOS R5',
        LensModel: 'RF24-70mm F2.8 L IS USM',
        FocalLengthIn35mmFormat: 50,
        FNumber: 2.8,
        ISO: 400,
        ExposureTime: 0.001,
        ImageWidth: 8192,
        ImageHeight: 5464,
      })

      expect(exif).toEqual({
        takenAt: '2024-12-25T15:30:00',
        takenAtOffsetMinutes: 540,
        latitude: 35.6762,
        longitude: 139.6503,
        cameraBody: 'Canon EOS R5',
        isSmartphone: false,
        cameraLens: 'RF24-70mm F2.8 L IS USM',
        focalLength35mm: 50,
        fValue: 'f/2.8',
        iso: 400,
        shutterSpeed: '1/1000',
        exposureTimeSeconds: 0.001,
        imageWidth: 8192,
        imageHeight: 5464,
      })
    })

    it('should return partial EXIF data when some fields are missing', async () => {
      const exif = await extractAccepted({ Make: 'Sony', Model: 'ILCE-7M4', FNumber: 4.0, ISO: 800 })

      expect(exif.cameraBody).toBe('Sony ILCE-7M4')
      expect(exif.fValue).toBe('f/4')
      expect(exif.iso).toBe(800)
      expect(exif.latitude).toBeUndefined()
      expect(exif.longitude).toBeUndefined()
      expect(exif.takenAtOffsetMinutes).toBeUndefined()
      expect(exif.shutterSpeed).toBeUndefined()
    })

    it('Spec#161 - 焦点距離の 0 は「不明」を表すため、読み取らない', async () => {
      expect((await extractAccepted({ FocalLengthIn35mmFormat: 0 })).focalLength35mm).toBeUndefined()
    })
  })

  describe('Spec#161: 投稿に使えない写真', () => {
    const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })

    it('EXIF がない写真は no_taken_at で弾く', async () => {
      mockParse.mockResolvedValue(undefined)

      expect(await extractExif(file)).toEqual({ status: 'rejected', reason: 'no_taken_at' })
    })

    it('読み取りが例外になった写真は broken_file で弾く', async () => {
      mockParse.mockRejectedValue(new Error('Unknown file format'))

      expect(await extractExif(file)).toEqual({ status: 'rejected', reason: 'broken_file' })
    })

    it('EXIF の一部が壊れていても、撮影日時を読めれば使える', async () => {
      expect((await extractAccepted({ errors: [new Error('broken')] })).takenAt).toBe('2024-12-25T15:30:00')
    })

    it('EXIF の一部が壊れていて、撮影日時が日時として読めない写真は no_taken_at で弾く', async () => {
      mockParse.mockResolvedValue({ DateTimeOriginal: '0000:00:00 00:00:00', errors: [new Error('broken')] })

      expect(await extractExif(file)).toEqual({ status: 'rejected', reason: 'no_taken_at' })
    })
  })

  describe('カメラ機種名の組み立て', () => {
    it.each([
      ['Model に Make が含まれていれば Model だけ', { Make: 'Canon', Model: 'Canon EOS R5' }, 'Canon EOS R5'],
      ['含まれていなければ Make と Model', { Make: 'Sony', Model: 'ILCE-7M4' }, 'Sony ILCE-7M4'],
      ['Make がなければ Model だけ', { Model: 'iPhone 15 Pro' }, 'iPhone 15 Pro'],
    ])('%s', async (_name, raw, expected) => {
      expect((await extractAccepted(raw)).cameraBody).toBe(expected)
    })
  })

  describe('シャッタースピードの変換', () => {
    it.each([
      [0.001, '1/1000'],
      [1 / 250, '1/250'],
      [2, '2"'],
      [1, '1"'],
    ])('%s 秒を %s にする', async (exposureTime, expected) => {
      expect((await extractAccepted({ ExposureTime: exposureTime })).shutterSpeed).toBe(expected)
    })
  })

  describe('F値の変換', () => {
    it.each([
      [2.8, 'f/2.8'],
      [4, 'f/4'],
    ])('%s を %s にする', async (fNumber, expected) => {
      expect((await extractAccepted({ FNumber: fNumber })).fValue).toBe(expected)
    })
  })

  describe('HEIC対応', () => {
    it('should extract EXIF from HEIC files', async () => {
      const file = new File(['test'], 'photo.heic', { type: 'image/heic' })

      const exif = await extractAccepted({ Make: 'Apple', Model: 'iPhone 15 Pro', FNumber: 1.78, ISO: 50 }, file)

      expect(exif.cameraBody).toBe('Apple iPhone 15 Pro')
      expect(exif.iso).toBe(50)
    })
  })
})
