import { afterEach, describe, it, expect } from 'vitest'
import { extractExif } from './extractExif'
import { buildExifJpeg, buildPlainJpeg } from '../test/exifImage'

/**
 * Spec#161: 本物の exifr に画像を読ませるテスト
 */
function jpegFile(bytes: Uint8Array): File {
  return new File([bytes as BlobPart], 'photo.jpg', { type: 'image/jpeg' })
}

describe('extractExif（本物の exifr）', () => {
  const originalTimeZone = process.env.TZ

  afterEach(() => {
    process.env.TZ = originalTimeZone
  })

  it('Spec#161 - 撮影日時・オフセット・GPS・撮影設定をまとめて読み取る', async () => {
    const result = await extractExif(
      jpegFile(buildExifJpeg({ dateTimeOriginal: '2025:11:11 14:30:00', offsetTimeOriginal: '+09:00' })),
    )

    expect(result).toEqual({
      status: 'accepted',
      exif: {
        takenAt: '2025-11-11T14:30:00',
        takenAtOffsetMinutes: 540,
        latitude: expect.closeTo(35.675, 5),
        longitude: expect.closeTo(139.75, 5),
        gpsAltitude: 120,
        cameraBody: 'Canon EOS R5',
        cameraLens: 'RF24-70mm F2.8',
        focalLength35mm: 50,
        fValue: 'f/2.8',
        iso: 400,
        shutterSpeed: '1/250',
        exposureTimeSeconds: 0.004,
        isSmartphone: false,
      },
    })
  })

  it('Spec#161 - 夏時間が始まる日の飛ばされる1時間に撮った写真でも、時刻がずれない', async () => {
    process.env.TZ = 'America/New_York'

    const result = await extractExif(jpegFile(buildExifJpeg({ dateTimeOriginal: '2025:03:09 02:30:00' })))

    expect(result).toMatchObject({ status: 'accepted', exif: { takenAt: '2025-03-09T02:30:00' } })
  })

  it('Spec#161 - 空白だけのオフセットは、撮影日時に影響せず、オフセットなしになる', async () => {
    const result = await extractExif(
      jpegFile(buildExifJpeg({ dateTimeOriginal: '2025:11:11 14:30:00', offsetTimeOriginal: '   :  ' })),
    )

    expect(result).toMatchObject({ status: 'accepted', exif: { takenAt: '2025-11-11T14:30:00' } })
    expect(result).not.toHaveProperty('exif.takenAtOffsetMinutes')
  })

  it.each([
    ['EXIF がない', buildPlainJpeg(), 'no_taken_at'],
    ['DateTimeOriginal がない', buildExifJpeg({}), 'no_taken_at'],
    ['DateTimeOriginal が 0 だけ', buildExifJpeg({ dateTimeOriginal: '0000:00:00 00:00:00' }), 'no_taken_at'],
    ['DateTimeOriginal が空白だけ', buildExifJpeg({ dateTimeOriginal: '    :  :     :  :  ' }), 'no_taken_at'],
    ['1990年より前', buildExifJpeg({ dateTimeOriginal: '1989:12:31 23:59:59' }), 'invalid_taken_at'],
    ['遠い未来', buildExifJpeg({ dateTimeOriginal: '2137:01:01 00:00:00' }), 'invalid_taken_at'],
    ['画像でない中身', new TextEncoder().encode('not an image'), 'broken_file'],
    [
      'EXIF が途中で切れている',
      buildExifJpeg({ dateTimeOriginal: '2025:11:11 14:30:00' }).slice(0, 60),
      'broken_file',
    ],
  ])('Spec#161 - %s写真は、理由をつけて弾く', async (_name, bytes, reason) => {
    expect(await extractExif(jpegFile(bytes))).toEqual({ status: 'rejected', reason })
  })
})
