import type { ExifData, ExifReadResult } from '../utils/extractExif'

/**
 * Spec#161: 投稿に使える写真の読み取り結果を作るテスト用の補助関数。
 * 撮影日時のない写真は投稿できないため、指定しなくても撮影日時だけは入れる。
 */
export function acceptedExif(exif: Partial<ExifData> = {}): ExifReadResult {
  return { status: 'accepted', exif: { takenAt: '2024-12-25T15:30:00', ...exif } }
}
