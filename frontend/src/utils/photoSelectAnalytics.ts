/**
 * Spec#161: 投稿画面で写真を弾いた回数を GA4 に送る。
 *
 * 写真を選ぶときに撮影日時が消えてしまうブラウザや端末があると、その人は投稿できない。
 * 問い合わせが来る前に気づけるよう、弾いた理由とファイルの形式を数える。
 * 写真・ファイル名・撮影日時の値は送らない。
 */
import type { PhotoRejectReason } from './extractExif'
import type { PhotoFile } from './photoFile'

/**
 * Spec#162: まとめて何枚も弾いたときは、理由とファイルの形式が同じ写真を1件にまとめ、枚数を入れて送る。
 */
export function trackPhotoSelectRejected(rejected: readonly { reason: PhotoRejectReason; file: PhotoFile }[]): void {
  // 広告ブロッカーなどで gtag がない場合は何もしない（aiPrefillAnalytics と同じ）
  if (typeof gtag !== 'function') return

  const groups = new Map<string, { reason: PhotoRejectReason; file_type: string; photo_count: number }>()
  for (const { reason, file } of rejected) {
    const fileType = file.type.replace('image/', '')
    const key = `${reason}:${fileType}`
    const group = groups.get(key) ?? { reason, file_type: fileType, photo_count: 0 }
    groups.set(key, { ...group, photo_count: group.photo_count + 1 })
  }
  groups.forEach((params) => gtag('event', 'photo_select_rejected', params))
}
