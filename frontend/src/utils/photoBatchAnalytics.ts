/**
 * Spec#162 3.16: 複数枚の投稿の使われ方を、1回の投稿ごとに1件 GA4 へ送る。
 *
 * 1回の枚数・失敗の多さ・確認の段階が出る割合を見て、枚数の上限の値を見直す材料にする。
 */

export interface PhotoBatchResult {
  /** 送信を始めた時点の枚数（「投稿できない」写真も含む） */
  photoCount: number
  /** 投稿できた枚数 */
  successCount: number
  /** 解析した枚数 */
  analyzedCount: number
  /** 確認の段階を出したか */
  isConfirmShown: boolean
}

export function trackPhotoBatchResult(result: PhotoBatchResult): void {
  // 広告ブロッカーなどで gtag がない場合は何もしない（aiPrefillAnalytics と同じ）
  if (typeof gtag !== 'function') return
  gtag('event', 'photo_batch_result', {
    photo_count: result.photoCount,
    success_count: result.successCount,
    failed_count: result.photoCount - result.successCount,
    analyzed_count: result.analyzedCount,
    confirm_shown: result.isConfirmShown,
  })
}
