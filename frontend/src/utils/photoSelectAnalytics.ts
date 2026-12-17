/**
 * Spec#161: 投稿画面で写真を弾いた回数を GA4 に送る。
 *
 * 写真を選ぶときに撮影日時が消えてしまうブラウザや端末があると、その人は投稿できない。
 * 問い合わせが来る前に気づけるよう、弾いた理由とファイルの形式を数える。
 * 写真・ファイル名・撮影日時の値は送らない。
 */
import type { PhotoRejectReason } from './extractExif'

/**
 * @param reason   弾いた理由
 * @param mimeType ファイルの MIME タイプ（例: image/jpeg）
 */
export function trackPhotoSelectRejected(reason: PhotoRejectReason, mimeType: string): void {
  // 広告ブロッカーなどで gtag がない場合は何もしない（aiPrefillAnalytics と同じ）
  if (typeof gtag !== 'function') return
  gtag('event', 'photo_select_rejected', { reason, file_type: mimeType.replace('image/', '') })
}
